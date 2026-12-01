// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The AI in a live session: a participant like any editor (share.js), of kind `agent`, with its own copy of the area. It joins,
// loads the area as the engine saved it and the log after, and applies every command in the log's order, so it can answer
// questions about the map here and its own edits go through applyCommand (edits.js) exactly as a person's do. It has no page:
// what share.js would show on one (a message, someone else's change) is kept for the tools to say.

import { Share } from '../js/share.js';
import { edit, editsFor, relog, shareEdits } from '../js/edits.js';

/** How long an edit waits for the engine to take it, and a join for the area to load (ms). */
const CONFIRM_MS = 15000;
const JOIN_MS = 60000;
/** Messages the session said that are kept for the tools, and chat heard. */
const NOTES_KEEP = 20;

export class Participant {
    /** `engine`: engineAt()'s. `name`: how the others see this participant. */
    constructor(engine, { name = 'AI' } = {}) {
        this.engine = engine;
        this.name = name;
        /** What the session said (share.js's `say`), newest last. */
        this.notes = [];
        /** Chat from others not yet handed to wait_for_chat, and whether the first hello's history has come. */
        this.unread = [];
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
            ended: why => this.note(`The session let this participant go: ${why}`),
            chat: list => this.heard(list),
        });
        shareEdits(this.share);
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
        this.unread = [];
        try {
            await this.share.start(this.name);
        } catch (err) {
            return { error: err.message };
        }
        if (!(await this.until(() => this.share.status === 'live' || this.share.status === 'off', JOIN_MS)) || !this.area)
            return { error: this.notes.at(-1) ?? `the area ${name} didn't load` };
        return {};
    }

    async leave() {
        await this.share.stop();
    }

    /** Chat from the stream: a hello's history before this participant is live is read already; later, others' is unread. */
    heard(list) {
        if (!this.live) return;
        for (const m of list) if (m.pid !== this.share.pid) this.unread.push(m);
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
