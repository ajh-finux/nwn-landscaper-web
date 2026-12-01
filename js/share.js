// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Share live: several editors on one area at once, through the engine's live session (nwn-landscaper's
// docs/DESIGN-shared-editing.md). Each edit is a command (commands.js), applied here at once and sent when it is done (a drag on
// release); the engine puts everyone's commands in one order and sends them to every editor, and every editor applies them in
// that order. Own commands not yet back from the engine are pending: when someone else's comes first, the pending ones are
// taken back (each is one undo step), theirs is applied, and the pending ones are applied again on top, so every editor ends
// with the same area. The engine saves what one editor uploads now and then; each editor's own autosave is off meanwhile.
//
// The page reaches the engine through a transport (shareTransport, over api()); the tests give a fake one.

import { Area, UNDO_STEPS } from './area.js';
import { startCommand, endCommand, takesStep, revertSet, counters, setCounters } from './commands.js';
import { api, json } from './api.js';

/** A stream with nothing on it for this long is taken as dropped (the engine pings every 5 s). */
const QUIET_MS = 12000;
/** How long the area must stay as it is before its fingerprint is reported, which lets the engine ask for a save. */
const REPORT_MS = 1000;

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

/** `v` as JSON with every object's keys sorted, so the same data reads the same whatever order its keys were written in. */
export function canonical(v) {
    return JSON.stringify(v, (_, x) =>
        x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x,
    );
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

/**
 * The live session of one area, in one editor. `hooks`:
 * - `transport`: shareTransport()'s, or the tests' fake;
 * - `area()`: the area open; `replace(a)`: opens area `a` in its place (a resync: the same area as the engine saved it);
 * - `refresh(change)`: redraws after someone else's commands (`{ rect, heights, entrances, shadow }`, as undo's lastChange);
 * - `editing()`: whether a drag is under way (someone else's commands wait for its end);
 * - `relog(cmds)`: the commands applied since the area was opened, in order (edits.js relog);
 * - `say(text)`, `changed()` (the session's state or people changed), `saved(name, version)` (the engine saved the area);
 * - `ended(why)`: the engine let this editor go for good (an invite revoked or run out, on a team server); sharing has
 *   stopped, and the page says why.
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
        this.area = null;
        this.status = 'off';
        this.pid = null;
        this.session = '';
        this.name = '';
        /** The last command applied from the log, and the last save's. */
        this.seq = 0;
        this.saved = 0;
        this.version = null;
        /** Own commands not yet back from the engine: { op, cmd, run, was (id counters before), seq (once accepted) }. */
        this.pending = [];
        this.sending = null;
        /** Someone else's commands (and own echoes) that came during a drag. */
        this.waiting = [];
        /** Own undo or redo on its way (not applied until it comes back in the log's order). */
        this.undoing = null;
        /** Which commands each editor's undo and redo would take back: { seq, pid } for each step, as the area's undo has them. */
        this.undoSteps = [];
        this.redoSteps = [];
        this.people = [];
        this.floor = 0;
        /** The commands applied since the area was opened (its log, for ?debug's replay). */
        this.applied = [];
        this.stream = null;
        this.quiet = null;
        this.retry = 0;
        this.reported = -1;
        this.reportTimer = null;
    }

    /** Whether area `a` is the one shared. */
    has(a) {
        return !!a && a === this.area && this.status !== 'off';
    }

    /** Whether edits must wait: not connected, loading the area again, or an undo on its way. */
    blocked() {
        return this.status !== 'off' && (this.status !== 'live' || !!this.undoing);
    }

    /** Joins the session of the area open as `name` (a display name; a team server uses the sign-in name). */
    async start(name) {
        const a = this.h.area();
        if (!a) return false;
        this.off();
        const { run } = this;
        this.area = a;
        this.name = name;
        this.status = 'joining';
        this.h.changed?.();
        const r = await this.h.transport.join(a.name, name);
        if (run !== this.run) {
            // (stopped, or started again, while joining: the place the engine gave this one is left)
            if (r.status === 200) this.h.transport.leave(a.name, r.body.pid).catch(() => {});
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

    /** Leaves the session: what this editor has that the engine hasn't saved is saved first, and autosave takes over again. */
    async stop() {
        if (this.status === 'off') return;
        const a = this.area;
        if (this.status === 'live' && !this.pending.length && !this.undoing && this.seq > this.saved) await this.upload(this.seq);
        this.stream?.close();
        clearTimeout(this.quiet);
        clearTimeout(this.reportTimer);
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
        this.undoSteps = [];
        this.redoSteps = [];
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
            return { op: p.op, cmd: run.cmd, run, was };
        });
        this.relog();
    }

    /** Opens the event stream from the last command applied. `fresh`: the area was loaded again, so this editor's undo
     *  history begins here. */
    listen(fresh = false) {
        this.stream?.close();
        const q = `after=${this.seq}&session=${encodeURIComponent(this.session)}&name=${encodeURIComponent(this.name)}${fresh ? '&fresh=1' : ''}`;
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
            this.floor = data.presence?.floor ?? this.floor;
            this.status = 'live';
            this.h.changed?.();
            this.send();
            this.settleSoon();
        } else if (name === 'command') this.command(data);
        else if (name === 'presence') {
            this.people = data.participants;
            this.floor = data.floor;
            this.h.changed?.();
        } else if (name === 'saved') {
            this.saved = data.seq;
            this.version = data.version;
            this.h.saved?.(this.area.name, data.version);
        } else if (name === 'resync') {
            this.h.say?.("This editor's area differed from the others': loading it again from the engine.");
            this.resync();
        } else if (name === 'reload') this.reload(data.why);
        else if (name === 'removed') this.ended(data.why);
        else if (name === 'closed' || name === 'error') this.dropped(data);
    }

    /** The stream dropped, or the engine can't be reached: edits wait, and the stream is opened again from where it was. */
    dropped(data) {
        if (this.status === 'off' || this.status === 'syncing') return;
        if (data?.body?.ended) return this.ended(data.body.error);
        if (data?.status === 409 && data.body?.rejoin) return this.reload(data.body.error);
        this.stream?.close();
        this.stream = null;
        clearTimeout(this.quiet);
        if (this.status !== 'offline') {
            this.status = 'offline';
            this.h.changed?.();
        }
        const wait = Math.min(8000, 1000 * 2 ** this.retry++);
        setTimeout(() => {
            if (this.status === 'offline') this.listen();
        }, wait);
    }

    /** The session this editor knew is gone (the engine restarted it afresh): join again and load the area. Commands the
     *  old session took are in its save; those it never took are sent again. */
    async reload(why) {
        this.h.say?.(`${why ?? 'The live session restarted'}: loading the area again.`);
        this.pending = this.pending.filter(p => p.seq === undefined);
        const { run } = this;
        const name = this.area.name;
        const r = await this.h.transport.join(name, this.name);
        if (run !== this.run) {
            if (r.status === 200) this.h.transport.leave(name, r.body.pid).catch(() => {});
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
        this.stream?.close();
        clearTimeout(this.quiet);
        clearTimeout(this.reportTimer);
        this.off();
        this.h.changed?.();
        if (this.h.ended) this.h.ended(why);
        else this.h.say?.(`Live sharing stopped: ${why}`);
    }

    /** The session can't go on: sharing stops (the area stays as it is here). */
    lost(why) {
        this.h.say?.(`Live sharing stopped: ${why}`);
        this.stream?.close();
        clearTimeout(this.quiet);
        this.off();
        this.h.changed?.();
    }

    // --- Own edits -----------------------------------------------------------------------------------------------------------

    /** A command applied here (edits.js): it is pending, and sent. `was`: the id counters before it. */
    done(a, run, was) {
        if (a !== this.area) return;
        this.pending.push({ op: newOp(), cmd: run.cmd, run, was });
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
        this.h.say?.(`That change wasn't shared, and is taken back: ${why}`);
        this.send();
    }

    /** Undo and redo while shared: only one's own latest change, as a command in the session's order. The area changes when it
     *  comes back. Returns what edit() would (`done` false: nothing changed yet). */
    undoRedo(_a, cmd) {
        const undo = cmd.type === 'undo';
        const word = undo ? 'Undo' : 'Redo';
        if (this.blocked() || this.pending.length || this.h.editing?.()) {
            this.h.say?.(`${word} waits until your last change has reached the others.`);
            return { done: false };
        }
        const top = (undo ? this.undoSteps : this.redoSteps).at(-1);
        if (!top) return { done: false };
        if (top.pid !== this.pid) {
            const who = this.people.find(p => p.pid === top.pid)?.by ?? 'someone else';
            this.h.say?.(`${word} while sharing takes ${undo ? 'back' : 'again'} only your own latest change: the latest is ${who}'s.`);
            return { done: false };
        }
        if (top.seq <= this.floor) {
            this.h.say?.(`${word} can't reach that change: someone joined the session after it.`);
            return { done: false };
        }
        const op = newOp();
        this.undoing = op;
        this.h.changed?.();
        this.h.transport
            .command(this.area.name, this.pid, { op, cmd: { type: cmd.type }, if_last: this.seq })
            .catch(() => ({ status: 503, body: {} }))
            .then(r => {
                if (this.undoing !== op) return;
                if (r.status === 200) return; // (applied when it comes back in the log)
                this.undoing = null;
                this.h.changed?.();
                this.h.say?.(
                    r.status === 409 && r.body?.head !== undefined
                        ? `Nothing was ${undo ? 'undone' : 'redone'}: someone changed the area just before.`
                        : `Nothing was ${undo ? 'undone' : 'redone'}: ${r.body?.error || 'the engine did not answer'}.`,
                );
            });
        return { done: false };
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
            this.confirmed(e, p.cmd);
            if (this.sending === p) this.sending = null;
            this.send();
        } else if (mine && e.op === this.undoing) {
            this.undoing = null;
            this.h.refresh?.(this.foreign(e));
            this.h.changed?.();
        } else if (mine && this.pending.some(p => p.op === e.op)) {
            // (Can't happen as commands are sent one at a time; if it did, the area is loaded again.)
            this.resync();
            return;
        } else this.h.refresh?.(this.foreign(e));
        this.settleSoon();
    }

    /** Applies someone else's command `e` before the pending ones: they are taken back, it is applied, they are applied again.
     *  Returns what changed, for the view. */
    foreign(e) {
        const a = this.area;
        let change = this.rollback(0);
        const run = startCommand(a, e.cmd);
        const out = { ...run.result, ...endCommand(a, run) };
        change = this.grow(change, out, e.cmd);
        this.confirmed(e, run.cmd);
        return this.reapply(0, change);
    }

    /** Command `e` (as applied, `cmd`) is in the log's order here: the undo steps follow it as the area's own undo does. */
    confirmed(e, cmd) {
        this.seq = e.seq;
        this.applied.push(cmd);
        if (cmd.type === 'undo') {
            const s = this.undoSteps.pop();
            if (s) this.redoSteps.push(s);
        } else if (cmd.type === 'redo') {
            const s = this.redoSteps.pop();
            if (s) this.undoSteps.push(s);
        } else if (takesStep(cmd)) {
            this.undoSteps.push({ seq: e.seq, pid: e.pid });
            if (this.undoSteps.length > UNDO_STEPS) this.undoSteps.shift();
            this.redoSteps = [];
        }
        this.relog();
    }

    /** Takes back the pending commands from `from` on, last first. Returns what changed. */
    rollback(from) {
        const a = this.area;
        let change = null;
        for (let k = this.pending.length - 1; k >= from; k--) {
            const p = this.pending[k];
            if (takesStep(p.cmd)) {
                a.undo();
                change = this.grow(change, a.lastChange, p.cmd);
            } else {
                revertSet(a, p.run);
                change = this.grow(change, null, p.cmd);
            }
            setCounters(a, p.was);
        }
        return change;
    }

    /** Applies the pending commands from `from` on again, in order. Returns `change` grown by what they changed. */
    reapply(from, change) {
        const a = this.area;
        for (let k = from; k < this.pending.length; k++) {
            const p = this.pending[k];
            p.was = counters(a);
            p.run = startCommand(a, p.cmd);
            change = this.grow(change, { ...p.run.result, ...endCommand(a, p.run) }, p.cmd);
        }
        return change;
    }

    /** `change` grown by `out` (what a command or an undo changed) for command `cmd`. */
    grow(change, out, cmd) {
        const a = this.area;
        const c = change ?? { rect: null, heights: null, entrances: [], shadow: true };
        const all = { i0: 0, i1: a.nx - 1, j0: 0, j1: a.ny - 1 };
        const everything =
            cmd.type === 'heights' || (cmd.type === 'set' && cmd.changes.some(x => x.path[0] === 'clearance')) || cmd.type === 'descent';
        const r = everything ? all : union(union(out?.rect ?? null, out?.wet ?? null), out?.heights ?? null);
        c.rect = union(c.rect, r);
        c.heights = union(c.heights, r);
        c.entrances = [...new Set([...c.entrances, ...a.entrances, ...(out?.entrances ?? [])])];
        return c;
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
        return this.status === 'live' && !this.pending.length && !this.undoing && !this.waiting.length && !this.h.editing?.();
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
        join: (area, name) => post(`/api/session/join?${q(area)}`, { name }),
        // (keepalive: a leave sent as the page goes still reaches the engine)
        leave: (area, pid) => post(`/api/session/leave?${q(area, pid)}`, {}, { keepalive: true }),
        command: (area, pid, body) => post(`/api/session/command?${q(area, pid)}`, body),
        report: (area, pid, body) => post(`/api/session/report?${q(area, pid)}`, body),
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

/** Reads the Server-Sent Events at `url` (through api(), which adds the header an EventSource can't), calling `on(name, data)`
 *  for each, then `on('closed')` when the stream ends, or `on('error', { status, body })` when it is refused. */
async function readEvents(url, signal, on) {
    let res;
    try {
        res = await api(url, { signal, headers: { Accept: 'text/event-stream' } });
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
