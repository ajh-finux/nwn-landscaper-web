// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The area's edit history (history.js): every edit noted with a record that takes it back, whatever came after; undo past the
// steps the area holds and after a reload; one step taken out of the middle, and put back; going back to a step; the names; and
// the sending, against a fake engine that keeps lines as nwn-landscaper's src/serve/history.rs does.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, UNDO_STEPS } = await import('../js/area.js');
const { edit, editBack, editsFor, historyOf } = await import('../js/edits.js');
const { backAll, backCommand, flipCurve, History, redoNext, stepStates, tryBack, undoNext } = await import('../js/history.js');
const { overlaps } = await import('../js/revert.js');
const { whereIn } = await import('../js/stepname.js');

/** The engine's side, in memory. */
class Engine {
    constructor() {
        this.lines = [];
        this.status = 200;
        this.posts = 0;
    }

    transport() {
        const told = after => {
            const from = this.lines.findLastIndex(l => l.id === after) + 1;
            return { steps: this.lines.slice(from).map(({ text, ...l }) => l), from, bytes: 100 };
        };
        return {
            list: async (_, after) => ({ status: 200, body: told(after) }),
            step: async (_, id) => {
                const l = this.lines.find(x => x.id === id);
                return l?.text ? { status: 200, body: JSON.parse(l.text) } : { status: 404, body: {} };
            },
            add: async (_, text, after) => {
                this.posts++;
                if (this.status !== 200) return { status: this.status, body: { error: 'no' } };
                const b = JSON.parse(text);
                for (const s of b.steps) {
                    if (this.lines.some(l => l.id === s.id)) continue;
                    const record = s.record === undefined ? null : JSON.stringify(s.record);
                    this.lines.push({ id: s.id, at: 1, by: b.by, kept: record !== null, head: s.head, text: record });
                }
                return { status: 200, body: after ? told(after) : {} };
            },
            fold: async (_, id) => {
                for (const l of this.lines.slice(
                    0,
                    this.lines.findIndex(x => x.id === id),
                ))
                    Object.assign(l, { kept: false, text: null });
                return { status: 200, body: {} };
            },
        };
    }
}

const text = a => JSON.stringify(a.toJSON());
const stroke = (tool, x, y, more = {}) => ({
    type: 'stroke',
    tool,
    radius: 4,
    strength: 0.5,
    points: [{ x, y, dt: 0.3 }],
    ...more,
});
const road = (anchors, more = {}) => ({
    type: 'curve',
    featureKind: 'road',
    width: 4,
    texture: 'dirt',
    anchors,
    level: true,
    ...more,
});

function begin(engine = new Engine()) {
    const a = new Area('hist', 4);
    a.created = 'c1';
    const h = new History(a, { transport: engine.transport(), who: () => 'Ann' });
    editsFor(a);
    historyOf(h);
    return { a, h, engine };
}

/** The area as the engine saved it, opened afresh with its history read, as after a reload. */
async function reopen({ a, h, engine }) {
    await h.flush();
    const b = Area.fromJSON(JSON.parse(text(a)));
    const k = new History(b, { transport: engine.transport(), who: () => 'Ann' });
    await k.load();
    editsFor(b);
    historyOf(k);
    return { a: b, h: k, engine };
}

/** Undo or redo as the page does it (app.js undoRedo, historyui.js undoFurther). */
async function go(s, kind) {
    if (edit(s.a, { type: kind }).done) return true;
    const x = kind === 'undo' ? undoNext(s.h.steps) : redoNext(s.h.steps);
    if (!x) return false;
    const again = kind === 'redo';
    editBack(s.a, backCommand(s.a, await s.h.record(x.id), again), x.id, again);
    return true;
}

test('every edit is a step with a name and a place, and undo and redo mark it', async () => {
    const s = begin();
    edit(s.a, stroke('raise', 20, 37));
    edit(s.a, { type: 'set', changes: [{ path: ['shadow'], value: 0.4 }] });
    const [raise, set] = s.h.steps;
    assert.equal(raise.head.name, 'Raise, 4 m brush, near the north edge');
    assert.ok(raise.head.box.x0 < 20 && raise.head.box.x1 > 20);
    assert.equal(set.head.name, 'Shadows');
    assert.equal(set.head.box, undefined);
    edit(s.a, { type: 'undo' });
    edit(s.a, { type: 'undo' });
    assert.deepEqual(
        [...stepStates(s.h.steps).values()].map(x => x.how),
        ['undone', 'undone'],
    );
    edit(s.a, { type: 'redo' });
    assert.deepEqual(
        [...stepStates(s.h.steps).values()].map(x => x.on),
        [true, false],
    );
    // An edit that changes nothing is no step.
    const n = s.h.steps.length;
    edit(s.a, { type: 'set', changes: [{ path: ['shadow'], value: s.a.shadow }] });
    assert.equal(s.h.steps.length, n);
});

test('undo goes past the steps the area holds, back to the start, and redo all the way again', async () => {
    const s = begin(),
        start = text(s.a),
        n = UNDO_STEPS + 6;
    for (let k = 0; k < n; k++) edit(s.a, stroke(k % 2 ? 'raise' : 'lower', 6 + (k % 5) * 6, 8 + (k % 4) * 7));
    const end = text(s.a);
    let back = 0;
    while (await go(s, 'undo')) back++;
    assert.equal(back, n);
    assert.equal(text(s.a), start);
    let on = 0;
    while (await go(s, 'redo')) on++;
    assert.equal(on, n);
    assert.equal(text(s.a), end);
});

test('undo and redo go on after a reload, and an edit ends what redo could do', async () => {
    let s = begin();
    const start = text(s.a);
    edit(s.a, stroke('raise', 12, 12));
    edit(s.a, stroke('paint', 20, 20, { texture: 'dirt', radius: 3 }));
    edit(s.a, stroke('raise', 25, 25));
    const end = text(s.a);
    edit(s.a, { type: 'undo' });
    s = await reopen(s);
    assert.ok(await go(s, 'redo'));
    assert.equal(text(s.a), end);
    s = await reopen(s);
    for (let k = 0; k < 3; k++) assert.ok(await go(s, 'undo'));
    assert.equal(text(s.a), start);
    assert.equal(await go(s, 'undo'), false);
    await go(s, 'redo');
    edit(s.a, stroke('lower', 8, 30));
    assert.equal(await go(s, 'redo'), false);
});

test('a step taken out of the middle leaves the rest, and goes back in', async () => {
    const s = begin();
    edit(s.a, stroke('raise', 10, 10));
    const raised = s.h.steps.at(-1);
    edit(s.a, stroke('raise', 30, 30));
    edit(s.a, stroke('smooth', 13, 10, { radius: 2 }));
    const before = text(s.a),
        at = (x, y) => s.a.heightAt(x, y);
    const [far, near] = [at(30, 30), at(13, 10)];
    const rec = await s.h.record(raised.id),
        cmd = backCommand(s.a, rec);
    const t = tryBack(s.a, cmd);
    assert.ok(t.done > 0 && t.kept > 0, 'some goes back, what was smoothed stays');
    assert.equal(text(s.a), before, 'trying it changes nothing');
    edit(s.a, cmd, { removes: [raised.id], name: 'Took back' });
    assert.equal(at(8, 10), 0);
    assert.deepEqual([at(30, 30), at(13, 10)], [far, near]);
    const took = s.h.steps.at(-1),
        states = stepStates(s.h.steps);
    assert.deepEqual([states.get(raised.id).on, states.get(raised.id).by, states.get(took.id).on], [false, took.id, true]);
    // Taking that back in turn puts it back; so does undo.
    const again = backCommand(s.a, await s.h.record(took.id));
    edit(s.a, again, { removes: [took.id] });
    assert.equal(text(s.a), before);
    assert.equal(stepStates(s.h.steps).get(raised.id).on, true);
    edit(s.a, { type: 'undo' });
    assert.equal(stepStates(s.h.steps).get(raised.id).on, false);
});

test('a road is taken back though others were drawn over it since, and its ground with it', async () => {
    const s = begin();
    edit(
        s.a,
        road([
            { x: 4, y: 10 },
            { x: 36, y: 10 },
        ]),
    );
    const first = s.h.steps.at(-1);
    assert.match(first.head.name, /^Road 1, 2 points/);
    edit(
        s.a,
        road([
            { x: 20, y: 4 },
            { x: 20, y: 36 },
        ]),
    );
    const rec = await s.h.record(first.id),
        cmd = backCommand(s.a, rec);
    assert.equal(cmd.type, 'curveBack');
    edit(s.a, cmd, { removes: [first.id], curve: flipCurve(rec.curve) });
    assert.deepEqual(
        s.a.curves.map(c => c.id),
        [2],
    );
    const took = s.h.steps.at(-1);
    edit(s.a, stroke('raise', 30, 30));
    edit(
        s.a,
        road([
            { x: 30, y: 4 },
            { x: 30, y: 36 },
        ]),
    );
    edit(s.a, backCommand(s.a, await s.h.record(took.id)), { removes: [took.id] });
    assert.deepEqual(s.a.curves.map(c => c.id).sort(), [1, 2, 3]);
});

test('the area goes back to right after a step, as one step', async () => {
    const s = begin();
    edit(s.a, stroke('raise', 10, 10));
    edit(s.a, { type: 'add', list: 'objects', values: [{ id: 1, model: 'rock', x: 20, y: 20, z: 5, bearing: 0, scale: 1 }] });
    const here = s.h.steps.at(-1),
        then = text(s.a);
    assert.match(here.head.name, /^Placed 1 object, in the middle$/);
    edit(s.a, stroke('raise', 12, 10));
    edit(s.a, stroke('paint', 20, 20, { texture: 'dirt', radius: 3 }));
    edit(s.a, { type: 'set', changes: [{ path: ['objects', { id: 1 }, 'x'], value: 24 }] });
    const end = text(s.a),
        after = s.h.steps.slice(2);
    const recs = await Promise.all(after.map(x => s.h.record(x.id)));
    const r = backAll(s.a, recs.reverse());
    assert.equal(text(s.a), end, 'working it out changes nothing');
    edit(s.a, r.cmd, { backTo: here.id, name: 'Went back' });
    assert.equal(text(s.a), then);
    const states = stepStates(s.h.steps);
    assert.deepEqual(
        after.map(x => states.get(x.id).how),
        ['removed', 'removed', 'removed'],
    );
    edit(s.a, { type: 'undo' });
    assert.equal(text(s.a), end);
    assert.ok(after.every(x => stepStates(s.h.steps).get(x.id).on));
});

test('a setting made part of the step before is undone with it', () => {
    const s = begin();
    edit(s.a, stroke('raise', 10, 10));
    edit(s.a, { type: 'set', step: false, changes: [{ path: ['clearance'], value: 4 }] });
    edit(s.a, { type: 'undo' });
    assert.ok([...stepStates(s.h.steps).values()].every(x => !x.on));
});

test('two changes overlap where they changed the same samples or the same record', async () => {
    const s = begin();
    edit(s.a, stroke('raise', 10, 10));
    edit(s.a, stroke('raise', 13, 10));
    edit(s.a, stroke('raise', 30, 30));
    edit(s.a, stroke('paint', 10, 10, { texture: 'dirt', radius: 3 }));
    edit(s.a, { type: 'set', changes: [{ path: ['shadow'], value: 0.4 }] });
    edit(s.a, { type: 'set', changes: [{ path: ['shadow'], value: 0.2 }] });
    const c = (await Promise.all(s.h.steps.map(x => s.h.record(x.id)))).map(r => r.change);
    assert.deepEqual([overlaps(c[0], c[1]), overlaps(c[0], c[2]), overlaps(c[0], c[3]), overlaps(c[4], c[5])], [true, false, false, true]);
});

test('steps wait while the engine is away and go once each, in order; the workspace full is said once', async () => {
    const said = [];
    const s = begin();
    s.h.h.say = t => said.push(t);
    s.engine.status = 503;
    edit(s.a, stroke('raise', 10, 10));
    edit(s.a, stroke('raise', 20, 10));
    await s.h.flush();
    s.engine.status = 413;
    await s.h.flush();
    await s.h.flush();
    assert.deepEqual([s.engine.lines.length, s.h.steps.length, said.length], [0, 2, 1]);
    s.engine.status = 200;
    await s.h.load();
    await s.h.flush();
    edit(s.a, stroke('raise', 30, 10));
    await s.h.flush();
    assert.deepEqual([s.engine.lines.length, s.h.steps.length, s.h.queue.length], [3, 3, 0]);
    // Another area has the name now: nothing of this one is kept any more.
    s.engine.status = 409;
    edit(s.a, stroke('raise', 30, 10));
    await s.h.flush();
    assert.equal(s.h.has(s.a), false);
    clearTimeout(s.h.timer);
});

test('folded steps are listed without their records', async () => {
    const s = begin();
    for (const x of [10, 20, 30]) edit(s.a, stroke('raise', x, 10));
    const ids = s.h.steps.map(x => x.id);
    assert.equal(await s.h.fold(ids[2]), null);
    assert.deepEqual(
        s.h.steps.map(x => x.kept),
        [false, false, true],
    );
    assert.equal(await s.h.record(ids[0]), null);
    assert.ok(await s.h.record(ids[2]));
});

test('a place is said by the part of the area it is in', () => {
    const a = new Area('w', 4),
        at = (x0, y0, x1, y1) => whereIn(a, { x0, y0, x1, y1 });
    assert.equal(at(18, 18, 22, 22), 'in the middle');
    assert.equal(at(1, 1, 5, 5), 'in the south-west');
    assert.equal(at(18, 1, 22, 5), 'near the south edge');
    assert.equal(at(0, 0, 40, 40), '');
    assert.equal(whereIn(a, null), '');
});
