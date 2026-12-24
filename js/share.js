// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Share live: several editors on one area at once, through the engine's live session (nwn-landscaper's
// docs/DESIGN-shared-editing.md). Each edit is a command (commands.js), applied here at once and sent when it is done (a drag on
// release); the engine puts everyone's commands in one order and sends them to every editor, and every editor applies them in
// that order. Own commands not yet back from the engine are pending: when someone else's comes first, the pending ones are
// taken back (each is one undo step), theirs is applied, and the pending ones are applied again on top, so every editor ends
// with the same area. The engine saves what one editor uploads now and then; each editor's own autosave is off meanwhile.
//
// Undo takes back your own last change, whatever others did since: a `revert` command that carries what that change found and
// left, applied by every editor at its place in the log where the area still holds what you left (revert.js).
//
// The session also has a chat, on the same stream: plain text to everyone in it, never part of the area, its log or its undo.
//
// The page reaches the engine through a transport (shareTransport, over api()); the tests give a fake one, and the MCP server
// (mcp/) its own, as it joins as a participant of its own kind (`agent`).

import { Area, UNDO_STEPS } from './area.js';
import { startCommand, endCommand, takesStep, revertSet, counters, setCounters, changeOf, curveDefinition } from './commands.js';
import { CARRY_MAX, canonical, carrySize, flip } from './revert.js';
import { api, json } from './api.js';

export { canonical };

/** A stream with nothing on it for this long is taken as dropped (the engine pings every 5 s). */
const QUIET_MS = 12000;
/** How often an editor tells the engine it is still there: a computer gone to sleep or off the network keeps its stream open, as
 *  far as the engine can tell, for many minutes, and would stay in the list of people (session.rs AWAY). */
const HERE_MS = 20000;
/** How long the area must stay as it is before its fingerprint is reported, which lets the engine ask for a save. */
const REPORT_MS = 1000;

/** Chat messages kept here, as the engine keeps them. */
const CHAT_KEEP = 200;

/** The area's fingerprint: two 32-bit FNV-1a hashes (16 hex digits) of its JSON with every object's keys sorted, leaving out
 *  what each editor keeps for itself (its last export). Every editor computes the same for the same area. */
export function fingerprint(area) {
    const o = area.toJSON();
    delete o.export;
    delete o.lastExport;
    const text = canonical(o);
    let a = 0x811c9dc5,
        b = 0x050c5d1f;
    for (let k = 0; k < text.length; k++) {
        const c = text.charCodeAt(k);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 15);
    }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** A command's id: unique to this editor (the engine dedupes a retry by participant and id). */
let opCount = 0;
const newOp = () => `${Date.now().toString(36)}-${(opCount++).toString(36)}`;

/** A rectangle of samples (i0..i1, j0..j1) grown by `b` (either may be null). */
function union(a, b) {
    if (!b) return a;
    if (!a) return { i0: b.i0, i1: b.i1, j0: b.j0, j1: b.j1 };
    return { i0: Math.min(a.i0, b.i0), i1: Math.max(a.i1, b.i1), j0: Math.min(a.j0, b.j0), j1: Math.max(a.j1, b.j1) };
}

/** What to redraw of area `a` (`{ rect, heights, entrances, shadow }`, as undo's lastChange): `change` grown by `out`, what
 *  command `cmd` changed. */
export function redrawOf(a, change, out, cmd) {
    const c = change ?? { rect: null, heights: null, entrances: [], shadow: true };
    const all = { i0: 0, i1: a.nx - 1, j0: 0, j1: a.ny - 1 };
    const everything =
        cmd.type === 'heights' ||
        (cmd.type === 'set' && cmd.changes.some(x => x.path[0] === 'clearance')) ||
        (cmd.type === 'revert' && (!!cmd.fields?.clearance || !!cmd.fields?.roof)) ||
        cmd.type === 'descent' ||
        cmd.type === 'roof';
    const r = everything ? all : union(union(out?.rect ?? null, out?.wet ?? null), out?.heights ?? null);
    c.rect = union(c.rect, r);
    c.heights = union(c.heights, r);
    c.entrances = [...new Set([...c.entrances, ...a.entrances, ...(out?.entrances ?? [])])];
    return c;
}

/**
 * The live session of one area, in one editor. `hooks`:
 * - `transport`: shareTransport()'s, or the tests' fake;
 * - `area()`: the area open; `replace(a)`: opens area `a` in its place (a resync: the same area as the engine saved it);
 * - `refresh(change)`: redraws after someone else's commands (`{ rect, heights, entrances, shadow }`, as undo's lastChange);
 * - `editing()`: whether a drag is under way (someone else's commands wait for its end);
 * - `relog(cmds)`: the commands applied since the area was opened, in order (edits.js relog);
 * - `say(text)`, `changed()` (the session's state or people changed), `saved(name, version)` (the engine saved the area);
 * - `ended(why)`: the engine let this editor go for good (an invite revoked or run out, on a team server); sharing has
 *   stopped, and the page says why;
 * - `worked(pid, cmd, out)`: participant `pid`'s command `cmd` was applied, and what it changed (whereabouts.js);
 * - `chat(messages)`: chat messages new to this editor, oldest first ({ no, at, by, kind, pid, text });
 * - `kind`: what this participant is, `agent` for an AI (the MCP server); a person's editor gives none.
 */
export class Share {
    constructor(hooks) {
        this.h = hooks;
        /** Counts the sessions begun and ended here: a join or a load whose answer comes after its session ended (stopped, or
         *  started again) is dropped. */
        this.run = 0;
        this.off();
    }

    off() {
        this.run++;
        // (a stream left open would keep this editor in the session's list for as long as the page is)
        this.stream?.close();
        clearTimeout(this.quiet);
        clearTimeout(this.reportTimer);
        clearTimeout(this.hereTimer);
        this.hereTimer = null;
        this.area = null;
        this.status = 'off';
        this.pid = null;
        this.session = '';
        this.name = '';
        /** The last command applied from the log, and the last save's. */
        this.seq = 0;
        this.saved = 0;
        this.version = null;
        /** Own commands not yet back from the engine: { op, cmd, run, was (id counters before), seq (once accepted), change (what
         *  it changed where it was last applied: revert.js), undo (an undo or redo's: its `entry`, and whether an undo) }. */
        this.pending = [];
        this.sending = null;
        /** Someone else's commands (and own echoes) that came during a drag. */
        this.waiting = [];
        /** Own changes undo and redo take back and make again, the latest last: { seq, change, size }, `change` null when
         *  too big to carry (`size` bytes). They carry what they need, so they outlast a load of the area again. */
        this.undos = [];
        this.redos = [];
        this.people = [];
        /** The commands applied since the area was opened (its log, for ?debug's replay). */
        this.applied = [];
        this.stream = null;
        this.quiet = null;
        this.retry = 0;
        this.reported = -1;
        this.reportTimer = null;
        /** The session's chat as this editor heard it, oldest first. */
        this.chat = [];
    }

    /** Whether area `a` is the one shared. */
    has(a) {
        return !!a && a === this.area && this.status !== 'off';
    }

    /** Whether edits must wait: not connected, or loading the area again. */
    blocked() {
        return this.status !== 'off' && this.status !== 'live';
    }

    /** Joins the session of the area open as `name` (a display name; a team server uses the sign-in name). Started
     *  again (the page joins by itself as Share is pressed, maybe under another name), the latest join goes on and the place the
     *  one before had is left, or this editor would be listed twice. */
    async start(name) {
        const a = this.h.area();
        if (!a) return false;
        if (this.has(a) && this.status === 'live' && this.name === name) return true;
        const { area: old, pid } = this;
        this.off();
        if (pid) this.gone(old.name, pid);
        const { run } = this;
        this.area = a;
        this.name = name;
        this.status = 'joining';
        this.h.changed?.();
        const r = await this.h.transport.join(a.name, name, this.h.kind);
        if (run !== this.run) {
            // (stopped, or started again, while joining: the place the engine gave this one is left)
            if (r.status === 200) this.gone(a.name, r.body.pid);
            return false;
        }
        if (r.status !== 200) {
            this.off();
            this.h.changed?.();
            const err = new Error(r.body?.error || `the engine answered ${r.status}`);
            err.ended = !!r.body?.ended;
            throw err;
        }
        this.pid = r.body.pid;
        this.session = r.body.session;
        this.people = r.body.presence?.participants ?? [];
        await this.resync();
        return true;
    }

    /** Gives up place `pid` in the session of area `name`. */
    gone(name, pid) {
        this.h.transport.leave(name, pid).catch(() => {});
    }

    /** Tells the engine now and then that this editor is there (HERE_MS), until the session ends here. An engine without the
     *  route isn't asked again. */
    here() {
        if (!this.h.transport.here || this.hereTimer !== null) return;
        const { run } = this;
        const beat = async () => {
            const r = this.status === 'live' ? await this.h.transport.here(this.area.name, this.pid).catch(() => null) : null;
            if (run === this.run && r?.status !== 405) this.hereTimer = setTimeout(beat, HERE_MS);
        };
        this.hereTimer = setTimeout(beat, 0);
    }

    /** Leaves the session: what this editor has that the engine hasn't saved is saved first, and autosave takes over again. */
    async stop() {
        if (this.status === 'off') return;
        const a = this.area;
        if (this.status === 'live' && !this.pending.length && this.seq > this.saved) await this.upload(this.seq);
        const { pid } = this;
        this.off();
        this.h.changed?.();
        if (pid) await this.h.transport.leave(a.name, pid).catch(() => {});
    }

    /** Loads the area as the engine last saved it and the log from there: to join, when told this editor differs, or after the
     *  session restarted. Own commands not yet confirmed are applied again on top and sent again (a retry is deduped). */
    async resync() {
        const { run } = this;
        this.status = 'syncing';
        this.stream?.close();
        this.stream = null;
        this.h.changed?.();
        const snap = await this.h.transport.snapshot(this.area.name);
        if (run !== this.run) return;
        if (snap.status !== 200) {
            if (snap.body?.ended) this.ended(snap.body.error);
            else this.lost(snap.body?.error || `the engine answered ${snap.status}`);
            return;
        }
        const keep = this.pending.filter(p => p.seq === undefined || snap.session === this.session);
        const a = Area.fromJSON(snap.area);
        this.area = a;
        this.session = snap.session;
        this.seq = this.saved = snap.seq;
        this.version = snap.version;
        // (another session's log has the same numbers again: a report of one is not of the other)
        this.reported = -1;
        this.applied = [];
        this.waiting = [];
        this.sending = null;
        // (The stream is asked for before the area is drawn, which on a slow machine takes seconds: the engine drops a
        // participant who joined and opened no stream within 5 s. Its events are handled once this has run.)
        this.listen(true);
        this.h.replace(a);
        this.pending = keep.map(p => {
            const was = counters(a);
            const run = startCommand(a, p.cmd);
            endCommand(a, run);
            return { op: p.op, cmd: run.cmd, run, was, undo: p.undo, change: p.undo ? null : changeOf(a, run) };
        });
        this.relog();
    }

    /** Opens the event stream from the last command applied. `fresh`: the area was loaded again, so this editor's undo
     *  history begins here. */
    listen(fresh = false) {
        this.stream?.close();
        const kind = this.h.kind ? `&kind=${encodeURIComponent(this.h.kind)}` : '';
        const q = `after=${this.seq}&session=${encodeURIComponent(this.session)}&name=${encodeURIComponent(this.name)}${kind}${fresh ? '&fresh=1' : ''}`;
        const stream = this.h.transport.events(this.area.name, this.pid, q, (name, data) => {
            if (this.stream === stream) this.event(name, data);
        });
        this.stream = stream;
        this.awake();
    }

    /** The stream said something: it is alive. */
    awake() {
        clearTimeout(this.quiet);
        this.quiet = setTimeout(() => this.dropped(), QUIET_MS);
    }

    /** One event from the stream. */
    event(name, data) {
        if (this.status === 'off') return;
        this.awake();
        if (name === 'hello') {
            this.retry = 0;
            this.people = data.presence?.participants ?? this.people;
            // (the history first: what was said before this editor was live)
            this.heard(data.chat ?? []);
            this.status = 'live';
            this.h.changed?.();
            this.here();
            this.send();
            this.settleSoon();
        } else if (name === 'command') this.command(data);
        else if (name === 'chat') this.heard([data]);
        else if (name === 'presence') {
            this.people = data.participants;
            this.h.changed?.();
        } else if (name === 'saved') {
            this.saved = data.seq;
            this.version = data.version;
            this.h.saved?.(this.area.name, data.version);
        } else if (name === 'resync') {
            this.h.say?.("This editor's area differed from the others': loading it again from the engine.");
            this.resync();
        } else if (name === 'reload') this.reload(data.why, data.replaced);
        else if (name === 'removed') this.ended(data.why);
        else if (name === 'closed' || name === 'error') this.dropped(data);
    }

    /** The stream dropped, or the engine can't be reached: edits wait, and the stream is opened again from where it was. */
    dropped(data) {
        if (this.status === 'off' || this.status === 'syncing') return;
        if (data?.body?.ended) return this.ended(data.body.error);
        if (data?.status === 409 && data.body?.rejoin) return this.reload(data.body.error, data.body.replaced);
        this.stream?.close();
        this.stream = null;
        clearTimeout(this.quiet);
        if (this.status !== 'offline') {
            this.status = 'offline';
            this.h.changed?.();
        }
        const wait = 1000 * (1 << Math.min(this.retry++, 3));
        setTimeout(() => {
            if (this.status === 'offline') this.listen();
        }, wait);
    }

    /** The session this editor knew is gone (the engine restarted it afresh): join again and load the area. Commands the
     *  old session took are in its save; those it never took are sent again. `replaced`: a new area took this one's place, and
     *  what was done here belongs to the old one: none of it is sent, and undo doesn't reach back to it. */
    async reload(why, replaced = false) {
        this.h.say?.(`${why ?? 'The live session restarted'}: loading ${replaced ? 'it' : 'the area again'}.`);
        this.pending = replaced ? [] : this.pending.filter(p => p.seq === undefined);
        if (replaced) {
            this.undos = [];
            this.redos = [];
        }
        const { run } = this;
        const name = this.area.name;
        // (the place it had, when the session still has it: else this editor is listed twice until the engine finds it gone)
        this.gone(name, this.pid);
        const r = await this.h.transport.join(name, this.name, this.h.kind);
        if (run !== this.run) {
            if (r.status === 200) this.gone(name, r.body.pid);
            return;
        }
        if (r.body?.ended) return this.ended(r.body.error);
        if (r.status !== 200) return this.lost(r.body?.error || `the engine answered ${r.status}`);
        this.pid = r.body.pid;
        this.session = r.body.session;
        await this.resync();
    }

    /** The engine let this editor go for good (`why`: an invite revoked or run out): sharing stops, and nothing is uploaded or
     *  sent again, since the engine would refuse it. The page (`ended` hook) says why; without one, the status line. */
    ended(why) {
        if (this.status === 'off') return;
        this.off();
        this.h.changed?.();
        if (this.h.ended) this.h.ended(why);
        else this.h.say?.(`Live sharing stopped: ${why}`);
    }

    /** The session can't go on: sharing stops (the area stays as it is here). */
    lost(why) {
        this.h.say?.(`Live sharing stopped: ${why}`);
        const { area, pid } = this;
        this.off();
        if (pid) this.gone(area.name, pid);
        this.h.changed?.();
    }

    // --- Chat --------------------------------------------------------------------------------------------------------------

    /** Chat messages from the stream (a hello's history, or one as it is said): those not heard yet are kept and passed on. */
    heard(list) {
        const last = this.chat.at(-1)?.no ?? -1;
        const fresh = list.filter(m => Number.isFinite(m?.no) && m.no > last && typeof m.text === 'string');
        if (!fresh.length) return;
        this.chat.push(...fresh);
        if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
        this.h.chat?.(fresh);
    }

    /** Says `text` to everyone in the session. Resolves to `{ no }`, or `{ error }` when it wasn't sent. */
    async say(text) {
        if (this.status !== 'live') return { error: 'not connected to the live session' };
        let r;
        try {
            r = await this.h.transport.chat(this.area.name, this.pid, { text });
        } catch {
            return { error: "the engine can't be reached" };
        }
        if (r.body?.ended) {
            this.ended(r.body.error);
            return { error: r.body.error };
        }
        return r.status === 200 ? { no: r.body.no } : { error: r.body?.error || `the engine answered ${r.status}` };
    }

    // --- Own edits -----------------------------------------------------------------------------------------------------------

    /** A command applied here (edits.js): it is pending, and sent. `was`: the id counters before it. A new change of one's own
     *  ends what redo could make again, as without sharing. */
    done(a, run, was) {
        if (a !== this.area) return;
        this.pending.push({ op: newOp(), cmd: run.cmd, run, was, change: changeOf(a, run) });
        this.redos = [];
        this.relog();
        this.send();
        this.flushWaiting();
    }

    /** A drag ended without a command (cancelled): what waited for it is applied. */
    cancelled(a) {
        if (a === this.area) this.flushWaiting();
    }

    /** Sends the first pending command not yet sent, one at a time, so the engine takes them in the order they were made. */
    async send() {
        if (this.sending || this.status !== 'live') return;
        const p = this.pending.find(x => x.seq === undefined);
        if (!p) return;
        this.sending = p;
        let r;
        try {
            r = await this.h.transport.command(this.area.name, this.pid, { op: p.op, cmd: p.cmd });
        } catch {
            r = { status: 503, body: {} };
        }
        if (this.sending !== p) return;
        this.sending = null;
        if (r.status === 200) {
            p.seq = r.body.seq;
            this.send();
        } else if (r.body?.ended) this.ended(r.body.error);
        else if (r.status === 409 && r.body?.rejoin) this.dropped({ status: 409, body: r.body });
        else if (r.status === 503 && r.body?.full) setTimeout(() => this.send(), 2000);
        else if (r.status >= 500 || r.status === 0) this.dropped();
        else this.refused(p, r.body?.error || `the engine answered ${r.status}`);
    }

    /** The engine refused pending command `p`: it is taken back here, and the ones after it stay. */
    refused(p, why) {
        const at = this.pending.indexOf(p);
        if (at < 0) return;
        const change = this.rollback(at);
        this.pending.splice(at, 1);
        this.reapply(at, change);
        this.relog();
        this.h.refresh?.(change);
        if (p.undo) {
            // (the change goes back where it was: undo or redo can try it again)
            const { entry, undo } = p.undo,
                [from, to] = undo ? [this.undos, this.redos] : [this.redos, this.undos];
            if (to.includes(entry)) to.splice(to.indexOf(entry), 1);
            from.push(entry);
        }
        this.h.say?.(`That ${p.undo ? (p.undo.undo ? 'undo' : 'redo') : 'change'} wasn't shared, and is taken back: ${why}`);
        this.send();
    }

    /**
     * Undo and redo while shared: your own last change taken back (or made again), whatever others changed since, as a `revert`
     * command that carries it (revert.js). It is applied here at once and sent like any edit; where someone else has changed
     * part of it since, that part stays as they left it. Returns what edit() would.
     */
    undoRedo(a, cmd) {
        const undo = cmd.type === 'undo';
        const word = undo ? 'Undo' : 'Redo';
        // (an undo or redo of a change still on its way would carry what it did before the others' that may come first)
        if (this.blocked() || this.pending.some(p => !p.undo) || this.h.editing?.()) {
            this.h.say?.(`${word} waits until your last change has reached the others.`);
            return { done: false };
        }
        const [from, to] = undo ? [this.undos, this.redos] : [this.redos, this.undos];
        const entry = from.at(-1);
        if (!entry) return { done: false };
        // (the curves are carried as one list: with any of them changed since, or the ground of one, the list would stay as it is
        // and only the ground go back)
        if (entry.curve && (!entry.change || curvesMoved(a, entry.change, undo))) return this.curveStep(a, entry, undo, from, to);
        if (!entry.change) {
            from.pop();
            const mb = (entry.size / (1 << 20)).toFixed(1);
            this.h.say?.(
                `Your last change is too big to ${undo ? 'undo' : 'redo'} while sharing (${mb} MB; 2 MB at most), so it stays. ${word} goes on to the one before.`,
            );
            return { done: false };
        }
        from.pop();
        to.push(entry);
        const was = counters(a);
        const run = startCommand(a, { type: 'revert', ...(undo ? entry.change : flip(entry.change)) });
        const out = { ...run.result, ...endCommand(a, run) };
        a.lastChange = redrawOf(this.area, null, out, run.cmd);
        this.pending.push({ op: newOp(), cmd: run.cmd, run, was, undo: { entry, undo } });
        this.relog();
        this.send();
        return { done: true };
    }

    /** Undo or redo of Draw curve change `entry` too big to carry (curveSteps): a curveBack, as an edit of its own, sent as
     *  any is. `from` and `to`: the undo and redo lists, this way round. */
    curveStep(a, entry, undo, from, to) {
        const cmd = curveCommand(entry.curve, undo),
            was = counters(a);
        let run;
        try {
            run = startCommand(a, cmd);
        } catch (e) {
            from.pop();
            this.h.say?.(`Nothing was ${undo ? 'undone' : 'redone'}: ${e.message}. ${undo ? 'Undo' : 'Redo'} goes on to the one before.`);
            return { done: false };
        }
        from.pop();
        to.push(entry);
        const out = { ...run.result, ...endCommand(a, run) };
        a.lastChange = redrawOf(this.area, null, out, run.cmd);
        this.pending.push({ op: newOp(), cmd: run.cmd, run, was, undo: { entry, undo } });
        this.relog();
        this.send();
        return { done: true };
    }

    // --- The log's commands --------------------------------------------------------------------------------------------------

    /** A command from the log: own (confirmed), or someone else's (applied before the pending ones). */
    command(e) {
        if (e.seq <= this.seq) return; // (a resumed stream's overlap)
        if (this.h.editing?.()) {
            this.waiting.push(e);
            return;
        }
        this.take(e);
    }

    /** Applies the commands that waited for a drag to end. */
    flushWaiting() {
        if (this.h.editing?.()) return;
        const w = this.waiting;
        this.waiting = [];
        for (const e of w) if (e.seq > this.seq) this.take(e);
    }

    take(e) {
        const mine = e.pid === this.pid;
        if (mine && this.pending[0]?.op === e.op) {
            const p = this.pending.shift();
            // (its echo can come before the engine's answer to it)
            p.seq ??= e.seq;
            this.confirmed(e, p.cmd);
            this.mine(e, p);
            if (this.sending === p) this.sending = null;
            this.send();
        } else if (mine && this.pending.some(p => p.op === e.op)) {
            // (Can't happen as commands are sent one at a time; if it did, the area is loaded again.)
            this.resync();
            return;
        } else {
            // (applied whether or not anything is drawn: `refresh?.(this.foreign(e))` would skip it without a refresh hook)
            const change = this.foreign(e);
            this.h.refresh?.(change);
        }
        this.settleSoon();
    }

    /** Applies someone else's command `e` before the pending ones: they are taken back, it is applied, they are applied again.
     *  Returns what changed, for the view. */
    foreign(e) {
        const a = this.area;
        let change = this.rollback(0);
        const run = startCommand(a, e.cmd);
        const out = { ...run.result, ...endCommand(a, run) };
        change = redrawOf(this.area, change, out, e.cmd);
        this.h.worked?.(e.pid, run.cmd, out);
        this.confirmed(e, run.cmd);
        return this.reapply(0, change);
    }

    /** Command `e` (as applied, `cmd`) is in the log's order here. */
    confirmed(e, cmd) {
        this.seq = e.seq;
        this.applied.push(cmd);
        this.relog();
    }

    /** Own pending command `p` came back as `e`: a change is one undo can take back (what it changed was found where it was
     *  last applied, which is its place in the log, as everything before it came first); an undo or redo says what of it
     *  stayed as someone else left it. */
    mine(e, p) {
        if (p.undo) {
            const r = p.run.result;
            const word = p.undo.undo ? 'undone' : 'redone';
            if (r?.kept && !r.done) this.h.say?.(`Nothing was ${word}: others have changed all of it since.`);
            else if (r?.kept)
                this.h.say?.(
                    `Partly ${word}: ${r.kept} ${r.kept === 1 ? 'part others changed since stays' : 'parts others changed since stay'} as they left it.`,
                );
            return;
        }
        if (!p.change) return;
        const size = carrySize(p.change),
            entry = { seq: e.seq, change: size <= CARRY_MAX ? p.change : null, size };
        // (a Draw curve too big to carry, a coast across the area: taken back and made again by commands instead)
        entry.curve = curveSteps(p);
        this.undos.push(entry);
        if (this.undos.length > UNDO_STEPS) this.undos.shift();
    }

    /** Takes back the pending commands from `from` on, last first. Returns what changed. */
    rollback(from) {
        const a = this.area;
        let change = null;
        for (let k = this.pending.length - 1; k >= from; k--) {
            const p = this.pending[k];
            if (takesStep(p.cmd)) {
                a.undo();
                change = redrawOf(this.area, change, a.lastChange, p.cmd);
            } else {
                revertSet(a, p.run);
                change = redrawOf(this.area, change, null, p.cmd);
            }
            setCounters(a, p.was);
        }
        return change;
    }

    /** Applies the pending commands from `from` on again, in order, each finding what it changes there anew. Returns `change`
     *  grown by what they changed. */
    reapply(from, change) {
        const a = this.area;
        for (let k = from; k < this.pending.length; k++) {
            const p = this.pending[k];
            p.was = counters(a);
            p.run = startCommand(a, p.cmd);
            change = redrawOf(this.area, change, { ...p.run.result, ...endCommand(a, p.run) }, p.cmd);
            if (!p.undo) p.change = changeOf(a, p.run);
        }
        return change;
    }

    relog() {
        this.h.relog?.([...this.applied, ...this.pending.map(p => p.cmd)]);
    }

    // --- Saving --------------------------------------------------------------------------------------------------------------

    /** Once the area has stayed as the log has it for a moment (nothing pending, no drag), its fingerprint goes to the engine,
     *  which may ask this editor for a snapshot to save, or say it differs from the save. */
    settleSoon() {
        clearTimeout(this.reportTimer);
        this.reportTimer = setTimeout(() => this.report(), REPORT_MS);
    }

    /** Whether the area here is the log's at `seq`, with nothing of this editor's on top. */
    settled() {
        return this.status === 'live' && !this.pending.length && !this.waiting.length && !this.h.editing?.();
    }

    async report() {
        if (!this.settled()) {
            if (this.status === 'live') this.settleSoon();
            return;
        }
        if (this.reported === this.seq) return;
        const { seq, run } = this;
        this.reported = seq;
        const r = await this.h.transport.report(this.area.name, this.pid, { seq, fingerprint: fingerprint(this.area) });
        if (run !== this.run) return;
        if (r.body?.ended) return this.ended(r.body.error);
        if (r.status !== 200) {
            this.reported = -1;
            return;
        }
        if (r.body.resync) {
            this.h.say?.("This editor's area differed from the one the engine saved: loading it again.");
            await this.resync();
        } else if (r.body.upload && this.settled() && this.seq === seq) await this.upload(seq);
    }

    /** Uploads the area as it is at command `seq` for the engine to save. */
    async upload(seq) {
        const { name } = this.area;
        const text = JSON.stringify(this.area.toJSON());
        const r = await this.h.transport.upload(name, this.pid, seq, fingerprint(this.area), text);
        if (r.status === 200) {
            this.saved = Math.max(this.saved, r.body.saved);
            this.version = r.body.version;
            this.h.saved?.(name, r.body.version);
        }
        return r.status === 200;
    }
}

/**
 * How undo and redo put back own Draw curve command `p` (applied: its `run`) when what it changed is too big for one command
 * to carry (a coast's sea across the area): `{ id, b, a, atB, atA, rest }`, the curve's definition before and after
 * (curveDefinition; null where there was none), its place in the curves before and after, and the rest of the change (its
 * layers and groups, as carried). curveCommand makes a curveBack of it, a few hundred bytes, which every editor lays over
 * the area as it has it, and which goes back as a carried change does: never over what others changed since. null for any
 * other command, or a curve without a stack (a forest's edge, a waterfall).
 */
function curveSteps(p) {
    const { cmd, run } = p,
        st = run.state;
    if ((cmd.type !== 'curve' && cmd.type !== 'curveRemove') || !st.plan) return null;
    const id = st.old?.id ?? st.id,
        made = cmd.type === 'curve' ? st.plan.curves.find(c => c.id === id) : null,
        records = {};
    for (const f of ['layers', 'groups']) if (p.change?.records?.[f]) records[f] = p.change.records[f];
    const rest = Object.keys(records).length ? { records } : {};
    return {
        id,
        b: st.old ? curveDefinition(st.old) : null,
        a: made ? curveDefinition(made) : null,
        atB: st.at ?? null,
        atA: made ? st.plan.curves.indexOf(made) : null,
        rest: rest.records ? rest : null,
    };
}

/** Whether area `a`'s curves are no longer the list change `c` carries as what it left (`undo`) or found. */
function curvesMoved(a, c, undo) {
    const p = c.fields?.curves;
    return !!p?.a && canonical(JSON.parse(JSON.stringify(a.curves))) !== canonical(undo ? p.a : p.b);
}

/** The curveBack undo (`undo`) or redo of curve change `c` (curveSteps's) sends. */
function curveCommand(c, undo) {
    const rest = c.rest && (undo ? c.rest : flip(c.rest));
    return undo
        ? { type: 'curveBack', id: c.id, b: c.b, a: c.a, at: c.atB, ...(rest && { rest }) }
        : { type: 'curveBack', id: c.id, b: c.a, a: c.b, at: c.atA, ...(rest && { rest }) };
}

/** The transport over the engine's live-session routes, through api(). */
export function shareTransport() {
    const q = (area, pid) => `area=${encodeURIComponent(area)}${pid ? `&pid=${encodeURIComponent(pid)}` : ''}`;
    const post = async (url, body, opts = {}) => {
        const res = await api(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            ...opts,
        });
        return { status: res.status, body: await json(res) };
    };
    return {
        status: async area => {
            const res = await api(`/api/session?${q(area)}`);
            return res.ok ? json(res) : { active: false };
        },
        join: (area, name, kind) => post(`/api/session/join?${q(area)}`, kind ? { name, kind } : { name }),
        // (keepalive: a leave sent as the page goes still reaches the engine)
        leave: (area, pid) => post(`/api/session/leave?${q(area, pid)}`, {}, { keepalive: true }),
        here: (area, pid) => post(`/api/session/here?${q(area, pid)}`, {}),
        command: (area, pid, body) => post(`/api/session/command?${q(area, pid)}`, body),
        report: (area, pid, body) => post(`/api/session/report?${q(area, pid)}`, body),
        chat: (area, pid, body) => post(`/api/session/chat?${q(area, pid)}`, body),
        async snapshot(area) {
            const res = await api(`/api/session/snapshot?${q(area)}`);
            if (!res.ok) return { status: res.status, body: await json(res) };
            return {
                status: 200,
                area: await res.json(),
                seq: Number(res.headers.get('X-Landscaper-Seq') ?? 0),
                version: res.headers.get('X-Landscaper-Version'),
                session: res.headers.get('X-Landscaper-Session') ?? '',
            };
        },
        async upload(area, pid, seq, fp, text) {
            const res = await api(`/api/session/snapshot?${q(area, pid)}&seq=${seq}&fingerprint=${fp}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: text,
            });
            return { status: res.status, body: await json(res) };
        },
        events(area, pid, query, on) {
            const ctl = new AbortController();
            readEvents(`/api/session/events?${q(area, pid)}&${query}`, ctl.signal, on);
            return { close: () => ctl.abort() };
        },
    };
}

/** Reads the Server-Sent Events at `url` (through api(), which adds the header an EventSource can't; the MCP server gives its
 *  own `send`), calling `on(name, data)` for each, then `on('closed')` when the stream ends, or `on('error', { status, body })`
 *  when it is refused. */
export async function readEvents(url, signal, on, send = api) {
    let res;
    try {
        res = await send(url, { signal, headers: { Accept: 'text/event-stream' } });
    } catch {
        if (!signal.aborted) on('closed', {});
        return;
    }
    if (signal.aborted) return;
    if (!res.ok || !res.body) {
        on('error', { status: res.status, body: await json(res) });
        return;
    }
    const reader = res.body.getReader();
    const text = new TextDecoder();
    let buf = '';
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += text.decode(value, { stream: true });
            let end = buf.indexOf('\n\n');
            while (end >= 0) {
                const block = buf.slice(0, end);
                buf = buf.slice(end + 2);
                let name = 'message',
                    data = '';
                for (const line of block.split('\n')) {
                    if (line.startsWith('event: ')) name = line.slice(7);
                    else if (line.startsWith('data: ')) data += line.slice(6);
                }
                if (data) on(name, JSON.parse(data));
                end = buf.indexOf('\n\n');
            }
        }
    } catch {
        /* dropped: said below */
    }
    if (!signal.aborted) on('closed', {});
}
