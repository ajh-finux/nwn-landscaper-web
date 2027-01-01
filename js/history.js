// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The area's edit history (nwn-landscaper's src/serve/history.rs keeps it, beside the area). Every edit done here is a step: who
// did it, when, a name and where (stepname.js), and its record, which is its command with what it found and left (revert.js).
// So any step can be taken back, whatever was done since and however long ago: undo reaches past the steps the area holds in
// memory and past a reload, and the History panel (historyui.js) takes back one step out of the middle.
//
// The list only ever grows. An undo or a redo is a line that names the steps it takes back or makes again; taking a step out
// of the middle is a step of its own, which names what it took back, and so can be taken back in turn (stepStates).
//
// The editor that made an edit sends its step: in a live session once the engine has put the edit in its order, so the record
// is of the change as it was there.

import { Area } from './area.js';
import { startCommand, endCommand } from './commands.js';
import { api, json } from './api.js';
import { carryChange, flip } from './revert.js';
import { curveCommand, curvesMoved } from './share.js';
import { boxOf, stepName } from './stepname.js';

/** How long after a step it is sent, so a quick run of them goes as one. */
const SEND_MS = 300;
/** How long until it is tried again when the engine didn't take it: nothing answered, or the workspace is full. */
const RETRY_MS = 5000;
const FULL_MS = 60000;
/** The most of one request (bytes), and the largest record kept: the engine takes 32 MB. */
const SEND_MAX = 16 << 20;
const RECORD_MAX = 30 << 20;
/** How many records read back are kept in memory. */
const CACHE = 24;

let made = 0;
const newId = () => `${Date.now().toString(36)}-${(made++).toString(36)}-${Math.floor(Math.random() * 46656).toString(36)}`;

/** Steps only the sitting that made them can take back: a tile swap changes the import on the engine too. */
const FIXED = new Set(['tileSwap']);

// --- Which steps stand ------------------------------------------------------------------------------------------------------

/** Whether `s` is a step, and not an undo's or a redo's line. */
export const isStep = s => !s.head.undo && !s.head.redo;

/**
 * Which of `steps` (the list, oldest first) the area still has: a Map from each step's id to `{ on, how, by, took }`: `on`; when
 * not, `how` (`undone`, or `removed` by step `by`); and for a step that took others back, `took`, their ids.
 */
export function stepStates(steps) {
    const out = new Map(),
        at = new Map(steps.map((s, k) => [s.id, k]));
    const set = (id, on, how, by = null) => {
        const s = out.get(id);
        if (!s || s.on === on) return;
        Object.assign(s, { on, how: on ? null : how, by: on ? null : by });
        // (a step that took others back, itself taken back, gives them back)
        for (const t of s.took) set(t, !on, 'removed', id);
    };
    for (const [k, s] of steps.entries()) {
        const h = s.head;
        if (h.undo) for (const id of h.undo) set(id, false, 'undone');
        else if (h.redo) for (const id of h.redo) set(id, true);
        else {
            let took = h.removes ?? [];
            // (gone back to right after step `backTo`: every step between)
            if (h.backTo !== undefined)
                took = steps
                    .slice((at.get(h.backTo) ?? -1) + 1, k)
                    .filter(x => isStep(x) && !x.head.fixed)
                    .map(x => x.id);
            took = took.filter(id => out.get(id)?.on);
            out.set(s.id, { on: true, how: null, by: null, took });
            for (const id of took) set(id, false, 'removed', s.id);
        }
    }
    return out;
}

/** The step undo takes back next, of those `mine(s)` says are one's own, or null. */
export function undoNext(steps, mine = () => true, states = stepStates(steps)) {
    return steps.findLast(s => isStep(s) && states.get(s.id)?.on && mine(s)) ?? null;
}

/** The step redo makes again next: the last one undone with nothing done since, or null. */
export function redoNext(steps, mine = () => true) {
    const back = [];
    for (const s of steps.filter(mine)) {
        if (s.head.undo) back.push(...s.head.undo);
        else if (s.head.redo) for (const id of s.head.redo) back.splice(back.lastIndexOf(id), back.includes(id) ? 1 : 0);
        else back.length = 0;
    }
    return steps.find(s => s.id === back.at(-1)) ?? null;
}

// --- Taking a step back -----------------------------------------------------------------------------------------------------

/** The command that takes back what record `r` (`{ cmd, change, curve }`) did to `area`, or makes it again (`again`). */
export function backCommand(area, r, again = false) {
    // (the curves are carried as one list: with any of them changed since, the list would stay and only the ground go back)
    if (r.curve && (!r.change || curvesMoved(area, r.change, !again))) return curveCommand(r.curve, !again);
    return { type: 'revert', ...(again ? flip(r.change) : r.change) };
}

/** What a curveBack of curve record `c` is kept with, to take it back in turn. */
export const flipCurve = c => ({ id: c.id, b: c.a, a: c.b, atB: c.atA, atA: c.atB, rest: c.rest ? flip(c.rest) : null });

const copyOf = a => Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));

/** What `cmd` (backCommand's) would do to `area`, which stays as it is: `{ done, kept }`, how much goes back and how much stays as
 *  later steps left it. */
export function tryBack(area, cmd) {
    const copy = copyOf(area),
        run = startCommand(copy, cmd),
        { done = 0, kept = 0 } = run.result ?? {};
    endCommand(copy, run);
    return { done, kept };
}

/** One command that takes back all of `records` (the latest step's first), or null when nothing of them is left. `kept`: how much
 *  stays as it is. */
export function backAll(area, records) {
    const now = copyOf(area),
        then = copyOf(area);
    let kept = 0;
    for (const r of records) {
        const run = startCommand(then, backCommand(then, r));
        kept += run.result?.kept ?? 0;
        endCommand(then, run);
    }
    const grids = a => ({
        h: a.heights,
        m: a.materials,
        b: a.blend,
        ch: a.chasm ?? new Uint8Array(a.heights.length),
        cv: a.cover ?? new Uint8Array(a.heights.length),
    });
    then.settle(null);
    const change = carryChange(now, {
        grids: grids(then),
        band: then.band && now.band ? { h: then.band.heights, m: then.band.materials, b: then.band.blend } : null,
        meta: then.undoBase.meta,
    });
    return change && { cmd: { type: 'revert', ...change }, kept };
}

// --- Keeping it -------------------------------------------------------------------------------------------------------------

/** The engine's history routes, through api(). */
export function historyTransport(send = api) {
    const q = area => `area=${encodeURIComponent(area)}`;
    const answer = async res => ({ status: res.status, body: await json(res) });
    return {
        list: async (area, after) => answer(await send(`/api/history?${q(area)}${after ? `&after=${after}` : ''}`)),
        step: async (area, id) => answer(await send(`/api/history/step?${q(area)}&id=${id}`)),
        add: async (area, text, after, last) =>
            answer(
                await send(`/api/history?${q(area)}${after ? `&after=${after}` : ''}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: text,
                    // (sent as the page goes, when it is small enough to outlive it)
                    ...(last && text.length < 60000 && { keepalive: true }),
                }),
            ),
        fold: async (area, id) => answer(await send(`/api/history/fold?${q(area)}&before=${id}`, { method: 'POST' })),
    };
}

/**
 * The history of one area, in one editor. `hooks`:
 * - `transport`: historyTransport()'s, or the tests' fake;
 * - `who()`: the name this editor's steps go by on one's own machine (a team server uses the sign-in name);
 * - `kind`: `agent` for an AI (the MCP server); a person's editor gives none;
 * - `changed()`: the list changed;
 * - `say(text)`: what the builder should know (the workspace is full).
 */
export class History {
    constructor(area, hooks) {
        this.area = area;
        this.name = area.name;
        this.created = area.created ?? null;
        this.h = hooks;
        /** The engine's list, once read (`loaded`), and its size on disk. */
        this.kept = [];
        this.loaded = false;
        this.bytes = 0;
        /** Steps not yet taken by the engine: `{ id, at, by, head, text }` (`text`: the record as JSON, null for none). */
        this.queue = [];
        this.timer = null;
        this.sending = null;
        /** Whether the engine keeps none for this area (an older engine, or another area has its name now). */
        this.off = false;
        this.cache = new Map();
    }

    /** Whether this is the history of area `a`, and it is kept. */
    has(a) {
        return !this.off && a === this.area;
    }

    /** Every step, oldest first: the engine's, then those on their way. */
    get steps() {
        return [...this.kept, ...this.queue];
    }

    /**
     * Notes command `cmd`, done to `area` (its `run`), which changed `change` (commands.js changeOf), as a step. `curve`: how a
     * Draw curve too big to carry goes back (share.js curveSteps). `note`: what a step that takes others back says: `{ removes }`
     * or `{ backTo }`, and its `name`. Returns its id, or null when it changed nothing.
     */
    done(area, cmd, run, change, curve = null, note = {}) {
        if (this.off || (!change && !curve)) return null;
        const box = boxOf(area, change),
            { name, removes, backTo } = note;
        const head = { name: (name ?? stepName(area, cmd, run, change, box)).slice(0, 200), type: cmd.type };
        if (box) head.box = box;
        if (removes) head.removes = removes;
        if (backTo !== undefined) head.backTo = backTo;
        if (FIXED.has(cmd.type)) head.fixed = true;
        if (this.h.kind) head.kind = this.h.kind;
        let text = JSON.stringify({ cmd, change: change ?? null, ...(curve && { curve }) });
        if (text.length > RECORD_MAX) text = null;
        return this.add(head, text);
    }

    /** Notes an undo or a redo (`kind`) of steps `ids`. */
    mark(kind, ids) {
        if (!this.off && ids?.length) this.add({ [kind]: ids }, null);
    }

    add(head, text) {
        const s = { id: newId(), at: Date.now(), by: this.h.who?.() ?? '', head, text, kept: text !== null, waiting: true };
        this.queue.push(s);
        this.later(SEND_MS);
        this.h.changed?.();
        return s.id;
    }

    later(ms) {
        if (this.timer !== null) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            this.flush();
        }, ms);
    }

    /** Sends what waits, one request at a time. `last`: the page is going. Resolves once the engine has taken it all, or not. */
    async flush(last = false) {
        if (this.sending) return this.sending;
        this.sending = this.send(last).finally(() => {
            this.sending = null;
        });
        return this.sending;
    }

    /** Sends what waits a last time and asks no more: an engine that is gone would otherwise be asked for ever. */
    async close() {
        await this.flush();
        this.off = true;
        clearTimeout(this.timer);
        this.timer = null;
    }

    async send(last) {
        while (this.queue.length && !this.off) {
            const batch = [];
            let size = 0;
            for (const s of this.queue) {
                size += (s.text?.length ?? 0) + 512;
                if (batch.length && size > SEND_MAX) break;
                batch.push(s);
            }
            const parts = batch.map(
                s => `{"id":"${s.id}","head":${JSON.stringify(s.head)}${s.text === null ? '' : `,"record":${s.text}`}}`,
            );
            const body = `{"by":${JSON.stringify(this.h.who?.() ?? '')},"created":${JSON.stringify(this.created)},"steps":[${parts.join(',')}]}`;
            const after = this.loaded ? this.kept.at(-1)?.id : null;
            let r;
            try {
                r = await this.h.transport.add(this.name, body, after, last);
            } catch {
                r = { status: 0, body: {} };
            }
            if (r.status !== 200) {
                this.refused(r, batch);
                return;
            }
            this.queue.splice(0, batch.length);
            for (const s of batch) if (s.text !== null) this.remember(s.id, s.text);
            if (after) this.take(r.body);
            // (an empty list has no step to ask after: read again)
            else if (this.loaded) await this.load();
            this.told = false;
            this.h.changed?.();
        }
    }

    refused(r, batch) {
        // (another area has the name now, or an engine from before there was a history)
        if (r.status === 409 || r.status === 405) {
            this.off = true;
            this.queue = [];
        } else if (r.status === 400) {
            console.warn(`the history refused ${batch.length} steps: ${r.body?.error}`);
            this.queue.splice(0, batch.length);
        } else if (r.status === 413) {
            if (!this.told) this.h.say?.(`The edit history isn't kept for now: ${r.body?.error}. Area, History can fold its oldest steps.`);
            this.told = true;
            this.later(FULL_MS);
        } else this.later(RETRY_MS);
        this.h.changed?.();
    }

    /** The engine's answer `{ steps, from, bytes }` put at the end of the list, or in its place from `from` on. */
    take(body) {
        if (!Array.isArray(body?.steps)) return;
        this.kept = [...this.kept.slice(0, body.from ?? 0), ...body.steps];
        this.bytes = body.bytes ?? this.bytes;
        const had = new Set(body.steps.map(s => s.id));
        this.queue = this.queue.filter(s => !had.has(s.id));
    }

    /** Reads the list from the engine, or what it has more than this editor. Whether it could. */
    async load() {
        if (this.off) return false;
        const after = this.loaded ? this.kept.at(-1)?.id : null;
        const r = await this.h.transport.list(this.name, after).catch(() => null);
        if (r?.status !== 200) return this.loaded;
        this.take(r.body);
        this.loaded = true;
        this.h.changed?.();
        return true;
    }

    /** Step `id`'s record, `{ cmd, change, curve }`, or null when it isn't kept. */
    async record(id) {
        const text = this.queue.find(s => s.id === id)?.text ?? this.cache.get(id);
        if (!text) {
            const r = await this.h.transport.step(this.name, id).catch(() => null);
            if (r?.status !== 200) return null;
            return r.body;
        }
        return JSON.parse(text);
    }

    remember(id, text) {
        if (text.length > 1 << 20) return;
        this.cache.set(id, text);
        if (this.cache.size > CACHE) this.cache.delete(this.cache.keys().next().value);
    }

    /** Drops the records of the steps before step `id`. The engine's words when it refused, else null. */
    async fold(id) {
        await this.flush();
        const r = await this.h.transport.fold(this.name, id).catch(() => null);
        if (r?.status !== 200) return r?.body?.error ?? "the engine can't be reached";
        this.cache.clear();
        this.kept = [];
        this.loaded = false;
        await this.load();
        return null;
    }
}
