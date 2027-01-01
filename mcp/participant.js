// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The AI in a live session: a participant like any editor (share.js), of kind `agent`, with its own copy of the area. It joins,
// loads the area as the engine saved it and the log after, and applies every command in the log's order, so it can answer
// questions about the map here and its own edits go through applyCommand (edits.js) exactly as a person's do. It has no page:
// what share.js would show on one (a message, someone else's change) is kept for the tools to say.

import { Share } from '../js/share.js';
import { History, historyTransport } from '../js/history.js';
import { edit, editsFor, relog, shareEdits, widesFrom } from '../js/edits.js';
import { curveSteps, movesGround, editBox } from '../js/commands.js';
import { outlineOf, widesOf } from '../js/footing.js';
import { tileKey } from '../js/tilefits.js';

/** How long an edit waits for the engine to take it, and a join for the area to load (ms). */
const CONFIRM_MS = 15000;
const JOIN_MS = 60000;
/** How often a replacement is tried again while others draw on the old area, and how long each waits for its save (ms). */
const SAVE_TRIES = 5;
const SAVED_MS = 20000;
/** Messages the session said that are kept for the tools, and chat heard. */
const NOTES_KEEP = 20;
const SAID_KEEP = 100;
/** Models asked of the engine at once, for their bases; how long an edit waits for them (ms), and how long a model the
 *  engine refused is taken as having none before it is asked for again (ms). */
const MODELS_AT_ONCE = 16;
const MODELS_WAIT_MS = 5000;
const REFUSED_MS = 60000;
/** How far (m) past an edit's box an object may stand and its base still reach into it: a formation's is a few metres. */
const BASE_REACH = 15;

export class Participant {
    /** `engine`: engineAt()'s. `name`: how the others see this participant. */
    constructor(engine, { name = 'AI' } = {}) {
        this.engine = engine;
        this.name = name;
        /** What the session said (share.js's `say`), newest last. */
        this.notes = [];
        /** Chat from others not yet handed to wait_for_chat, and whether the first hello's history has come. */
        this.unread = [];
        /** The others' chat since this participant came, read or not, each with when it was `heard` (ms) and in which `area`:
         *  consent.js. */
        this.said = [];
        /** Each area's last chat message this participant heard or read (its number), so what is said there while it is away is
         *  unread when it comes back; and the pids it has had, whose messages are its own. */
        this.heardTo = new Map();
        this.pids = new Set();
        this.live = false;
        this.wakers = new Set();
        this.want = null;
        this.share = new Share({
            transport: engine.transport,
            kind: 'agent',
            // (A stand-in until the snapshot comes: share.js needs only its name to join.)
            area: () => this.want,
            replace: a => editsFor(a),
            refresh: () => this.wake(),
            editing: () => false,
            relog,
            say: text => this.note(text),
            changed: () => {
                this.live ||= this.share.status === 'live';
                this.wake();
            },
            saved: () => {},
            noted: (a, p) => this.historyOf(a).done(a, p.cmd, p.run, p.change, curveSteps(p), p.note),
            back: (kind, id) => this.history?.mark(kind, [id]),
            ended: why => this.note(`The session let this participant go: ${why}`),
            chat: list => this.heard(list),
        });
        shareEdits(this.share);
        /** Each model's base outline (footing.js outlineOf; null: none), as the page has them once drawn, with until when it
         *  holds (Infinity; a minute for one the engine refused): its edits that move the ground carry the wide ones', so the
         *  objects on it follow as a person's edit moves them. `swapsSeen`: the session's commands looked at for tile swaps. */
        this.bases = new Map();
        this.swapsSeen = 0;
        widesFrom((a, box, skip) => widesOf(a, m => this.bases.get(m)?.outline ?? null, box, skip));
    }

    /** The history of area `a` (history.js), which its edits are noted in as an AI's. */
    historyOf(a) {
        if (this.history?.name !== a.name || this.history.created !== (a.created ?? null))
            this.history = new History(a, {
                transport: historyTransport((url, opts) => this.engine.raw(url, opts)),
                who: () => this.name,
                kind: 'agent',
            });
        return this.history;
    }

    /** Forgets the models of the tiles swapped since last looked (models.js forgetPieces): their pieces are others now. */
    forgetSwapped() {
        const applied = this.share.applied ?? [];
        if (applied.length < this.swapsSeen) {
            // (the area loaded again: anything may have changed)
            this.bases.clear();
            this.swapsSeen = 0;
        }
        for (const cmd of applied.slice(this.swapsSeen)) {
            if (cmd?.type !== 'tileSwap') continue;
            const m = `@import:${cmd.import}:${tileKey(cmd.tx, cmd.ty)}`.toLowerCase();
            for (const k of [...this.bases.keys()]) if (k.toLowerCase() === m || k.toLowerCase().startsWith(`${m}_`)) this.bases.delete(k);
        }
        this.swapsSeen = applied.length;
    }

    /** Asks the engine, for `MODELS_WAIT_MS` at most, for the bases of the models of `area`'s objects standing near where `cmd`
     *  moves the ground that it doesn't have. A model the engine refuses (4xx) has none for a minute; one it doesn't answer in
     *  time, or fails on (5xx, the network), has none for this edit only: those objects follow the ground under their origin. */
    async loadBases(area, cmd) {
        this.forgetSwapped();
        const box = editBox(cmd),
            now = Date.now();
        const near = o =>
            !box || (o.x + BASE_REACH >= box.x0 && o.x - BASE_REACH <= box.x1 && o.y + BASE_REACH >= box.y0 && o.y - BASE_REACH <= box.y1);
        const want = [...new Set(area.objects.filter(near).map(o => o.model))].filter(m => !(this.bases.get(m)?.until > now));
        const signal = AbortSignal.timeout(MODELS_WAIT_MS);
        for (let k = 0; k < want.length && !signal.aborted; k += MODELS_AT_ONCE)
            await Promise.all(
                want.slice(k, k + MODELS_AT_ONCE).map(async m => {
                    try {
                        const r = await this.engine.raw(`/api/model/${encodeURIComponent(m)}`, { signal });
                        if (r.ok) this.bases.set(m, { outline: outlineOf(await r.json()), until: Infinity });
                        else if (r.status < 500) this.bases.set(m, { outline: null, until: Date.now() + REFUSED_MS });
                    } catch {
                        // (no answer in time, or none at all: none for this edit)
                    }
                }),
            );
    }
    /** The area as this participant has it (null before it joined). */
    get area() {
        return this.share.status === 'off' ? null : this.share.area?.heights ? this.share.area : null;
    }

    note(text) {
        this.notes.push(text);
        if (this.notes.length > NOTES_KEEP) this.notes.shift();
        this.wake();
    }

    /** The newest note since `mark` (a length of `notes`), or null. */
    noteSince(mark) {
        return this.notes.length > mark ? this.notes.at(-1) : null;
    }

    wake() {
        for (const w of this.wakers) w();
    }

    /** Resolves once `ok()` holds (true), or after `ms` (false). */
    async until(ok, ms) {
        const end = Date.now() + ms;
        while (!ok()) {
            const left = end - Date.now();
            if (left <= 0) return false;
            await new Promise(r => {
                const done = () => {
                    clearTimeout(t);
                    this.wakers.delete(done);
                    r();
                };
                const t = setTimeout(done, Math.min(left, 200));
                this.wakers.add(done);
            });
        }
        return true;
    }

    /** Joins the live session of area `name` (leaving the one it was in). `{ error }` when it couldn't. */
    async join(name) {
        if (this.share.status !== 'off') await this.share.stop();
        this.want = { name };
        this.live = false;
        try {
            await this.share.start(this.name);
        } catch (err) {
            return { error: err.message };
        }
        if (!(await this.until(() => this.share.status === 'live' || this.share.status === 'off', JOIN_MS)) || !this.area)
            return { error: this.notes.at(-1) ?? `the area ${name} didn't load` };
        return {};
    }

    /** Puts `area`, a new one of the same name, in the place of the one in this session, for everyone in it. What was changed is
     *  saved first (by the session itself, once its editors agree on the area), so the copy the engine keeps of the old one has
     *  it all. `{ error }` when it couldn't. */
    async replaceWith(area) {
        const s = this.share,
            text = JSON.stringify(area.toJSON());
        let r;
        for (let tries = 0; tries < SAVE_TRIES; tries++) {
            const why = this.blocked();
            if (why) return { error: why };
            await this.until(() => !s.pending.length && s.saved >= s.seq, SAVED_MS);
            const was = s.session;
            r = await this.engine.replaceLive(area.name, s.pid, text);
            if (r.status === 200) {
                if (await this.until(() => s.status === 'live' && s.session !== was, JOIN_MS)) return {};
                return { error: this.notes.at(-1) ?? `the new ${area.name} didn't load` };
            }
            // (someone drew on it meanwhile: saved again, with theirs)
            if (!r.body.unsaved) break;
        }
        return { error: r.body.error ?? `the engine answered ${r.status}` };
    }

    async leave() {
        await this.history?.close();
        this.history = null;
        await this.share.stop();
    }

    /** Chat from the stream. A hello's history before this participant is live is read already, but for what was said since it left
     *  this area; later, others' is unread. */
    heard(list) {
        const area = this.want?.name,
            was = this.heardTo.get(area);
        this.pids.add(this.share.pid);
        if (list.length) this.heardTo.set(area, Math.max(was ?? 0, ...list.map(m => m.no)));
        if (!this.live && was === undefined) return;
        // (one said while it was away counts from when it was said: an old yes doesn't answer a newer question)
        const others = list
            .filter(m => !this.pids.has(m.pid) && (this.live || m.no > was))
            .map(m => ({ ...m, heard: this.live ? Date.now() : Math.min(Date.now(), m.at), area }));
        if (!others.length) return;
        this.unread.push(...others);
        this.said.push(...others);
        if (this.said.length > SAID_KEEP) this.said.splice(0, this.said.length - SAID_KEEP);
        if (this.unread.length > 200) this.unread.splice(0, this.unread.length - 200);
        this.wake();
    }

    /** Why an edit can't be made now, or null. */
    blocked() {
        if (this.share.status === 'off' || !this.area) return 'not in a live session: join an area first';
        if (this.share.blocked()) return `the session is ${this.share.status}: try again in a moment`;
        return null;
    }

    /**
     * Applies `cmd` (commands.js) to this participant's area as an edit of its own, sends it, and waits until the engine has
     * taken it: `{ changed, seq, error, result }`, `result` what applyCommand returned.
     */
    async edit(cmd) {
        const why = this.blocked();
        if (why) return { changed: false, seq: null, error: why };
        const mark = this.notes.length;
        let result;
        try {
            if (movesGround(cmd)) {
                await this.loadBases(this.area, cmd);
                // (the session may have moved on while the models came)
                const now = this.blocked();
                if (now) return { changed: false, seq: null, error: now };
            }
            result = edit(this.area, cmd);
        } catch (err) {
            // (commands.js refused it before it changed anything: a bad path, a record not there)
            return { changed: false, seq: null, error: err.message };
        }
        if (cmd.type === 'undo' || cmd.type === 'redo') {
            if (!result.done) return { changed: false, seq: null, error: this.noteSince(mark) ?? `nothing of yours to ${cmd.type}` };
        }
        const p = this.share.pending.at(-1);
        if (!p) return { changed: false, seq: null, error: this.noteSince(mark) ?? 'the edit was not sent', result };
        await this.until(() => p.seq !== undefined || !this.share.pending.includes(p), CONFIRM_MS);
        if (p.seq !== undefined) return { changed: true, seq: p.seq, error: null, result };
        return { changed: false, seq: null, error: this.noteSince(mark) ?? 'the engine has not taken it yet', result };
    }

    /** Undo (or redo) of this participant's own last change, once its edits have reached the engine. */
    async undoRedo(type) {
        await this.until(() => !this.share.pending.length, CONFIRM_MS);
        return this.edit({ type });
    }

    /** Says `text` to everyone in the session. */
    async say(text) {
        const why = this.blocked();
        if (why) return { error: why };
        return this.share.say(text);
    }

    /** Waits up to `ms` for chat from a person: everything unread from the others, oldest first, and whether it timed out. */
    async waitForChat(ms) {
        const human = () => this.unread.some(m => m.kind !== 'agent');
        const came = await this.until(human, ms);
        const messages = this.unread.splice(0);
        return { messages, timedOut: !came };
    }
}
