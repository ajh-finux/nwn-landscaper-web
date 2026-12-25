// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw's stream stepping down a slope by itself (streamsteps.js): where it steps, the levels and trench it comes to, a stream
// that needs no step, one drawn uphill or over a rise, a cliff, and its steps taken out again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { stepsOf, withoutSteps, firstGround, STEP_MIN, deepestCut, DEEP_CANAL } = await import('../js/streamsteps.js');
const { curvePath } = await import('../js/roads.js');
const { validStream } = await import('../js/streams.js');
const { fallColumns } = await import('../js/falls.js');

const S = 0.625;
const ground = f => {
    const a = Area.create('ss', 6, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return a;
};
const LINE = [
    { x: 5, y: 20 },
    { x: 55, y: 20 },
];
const SIZE = { width: 5, depth: 1, water: 0.8 };
const slope = x => 10 - 0.1 * x;
/** Cuts plan `p` into `a`; along its line, `{ water, cut }` each sample: its water's level (null: dry) and how deep it was cut. */
const cut = (a, p, more = {}) => {
    const was = a.heights.slice(),
        { anchors, level, depth, faces } = p;
    applyCommand(a, { type: 'curve', featureKind: 'stream', anchors, width: SIZE.width, level, depth, faces, ...more });
    return curvePath(anchors).map(q => {
        const k = Math.round(q.y / S) * a.nx + Math.round(q.x / S);
        return { water: Number.isNaN(a.waterLevel[k]) ? null : a.waterLevel[k], cut: was[k] - a.heights[k] };
    });
};
const wetShare = line => line.filter(p => p.water !== null).length / line.length;
/** The water levels in turn along the line. */
const turns = line => line.map(p => p.water).filter((w, k, v) => w !== null && w !== v.slice(0, k).findLast(u => u !== null));

test('down a slope it steps, each step a fall, its trench shallow and its water all along it', () => {
    const a = ground(slope),
        p = stepsOf(a, LINE, SIZE);
    assert.ok(p.levels.length >= 4 && p.levels.length <= 6, `${p.levels}`);
    for (let k = 1; k < p.levels.length; k++) assert.ok(p.levels[k - 1] - p.levels[k] >= STEP_MIN - 1e-6, `${p.levels}`);
    const line = cut(a, p);
    assert.deepEqual(turns(line), p.levels.map(Math.fround));
    assert.ok(Math.max(...line.map(q => q.cut)) < 2.6, 'a trench not much deeper than its bed');
    assert.ok(wetShare(line) > 0.9, `wet ${wetShare(line)}`);
    assert.ok(fallColumns(a).length > 0, 'water falls at its steps');
});

test('shallow water in a deep bed fills its sections too, not only their low ends', () => {
    const a = ground(slope),
        p = stepsOf(a, LINE, { ...SIZE, water: 0.25 });
    assert.equal(p.depth, 0.25);
    assert.ok(wetShare(cut(a, p)) > 0.9);
});

test('flat or gentle ground takes no step', () => {
    for (const f of [() => 5, x => 10 - 0.015 * x, x => 5 + 0.3 * Math.sin(x)]) assert.equal(stepsOf(ground(f), LINE, SIZE), null);
});

test('drawn uphill it steps down the same slope the other way', () => {
    const a = ground(slope),
        up = stepsOf(a, [...LINE].reverse(), SIZE),
        down = stepsOf(a, LINE, SIZE);
    assert.deepEqual([...up.levels].reverse(), down.levels);
    assert.equal(up.level, down.levels.at(-1), "the stream's own level is its first section's");
    assert.ok(wetShare(cut(a, up)) > 0.9);
});

test('past its lowest ground its water runs on level through a rise: it never climbs, nor breaks off', () => {
    const a = ground(x => (x < 40 ? slope(x) : 6 + 0.1 * (x - 40))),
        p = stepsOf(a, LINE, SIZE),
        line = cut(a, p);
    for (let k = 1; k < p.levels.length; k++) assert.ok(p.levels[k] < p.levels[k - 1]);
    assert.equal(line.at(-1).water, Math.fround(p.levels.at(-1)));
    assert.ok(wetShare(line) > 0.9);
});

test('a cliff is one step, at its top', () => {
    const a = ground(x => (x < 25 ? 12 : x > 27 ? 4 : 12 - 4 * (x - 25))),
        p = stepsOf(a, LINE, SIZE);
    assert.deepEqual(p.levels, [11.8, 3.8]);
    const { x } = p.anchors[1];
    assert.ok(x > 22 && x <= 25, `at ${x}`);
    // (a groove down its face; at its foot at most FACE, 2 m, deeper than a bed)
    const cuts = cut(a, p).map(q => q.cut);
    assert.ok(Math.max(...cuts) <= 3.1 && cuts.filter(c => c > 1.5).length < 8, `${cuts.map(c => c.toFixed(1))}`);
});

test('its steps keep its line and its sections; taken out, its points are as drawn', () => {
    const a = ground((x, y) => 14 - 0.12 * x + 0.03 * y),
        drawn = [
            { x: 5, y: 10 },
            { x: 25, y: 40, section: { width: 8, depth: 1.5 } },
            { x: 40, y: 20 },
            { x: 55, y: 45 },
        ],
        p = stepsOf(a, drawn, SIZE),
        path = curvePath(drawn);
    assert.ok(p.anchors.length > drawn.length);
    for (const q of curvePath(p.anchors)) assert.ok(Math.min(...path.map(o => Math.hypot(o.x - q.x, o.y - q.y))) < 0.2);
    const wide = p.anchors.findIndex(q => q.section?.width === 8);
    for (const q of p.anchors.slice(wide).filter(q => q.section)) assert.deepEqual([q.section.width, q.section.depth], [8, 1.5]);
    const back = withoutSteps(p.anchors);
    assert.deepEqual(
        back.map(q => [q.x, q.y, q.section]),
        drawn.map(q => [q.x, q.y, q.section]),
    );
    assert.deepEqual(stepsOf(a, p.anchors, SIZE).levels, p.levels, 'stepped again, the same');
});

test('at a step the fall drops between walls, from a shoal: its sheet ends in the ground, and starts at the lip', () => {
    const a = ground(slope),
        p = stepsOf(a, LINE, SIZE);
    cut(a, p);
    const at = (x, y) => a.heightAt(x, y);
    p.anchors.slice(1, -1).forEach((s, q) => {
        const cols = fallColumns(a).filter(c => c.start[0] > s.x - 1.5 && c.start[0] < s.x + 1.5),
            ys = cols.map(c => c.start[1]),
            top = p.levels[q];
        assert.ok(cols.length >= 5, `${cols.length} columns at ${s.x}`);
        for (const y of [Math.min(...ys) - S, Math.max(...ys) + S])
            assert.ok(at(s.x + 1.5, y) > top - 0.2, `a wall beside the fall at ${s.x}, ${y}: ${at(s.x + 1.5, y)} for ${top}`);
        for (const c of cols) assert.ok(at(...c.start) >= top - 0.5 - 1e-4, `a shoal at its lip: ${at(...c.start)} under ${top}`);
    });
});

test('sections made by hand are cut as they were: no walls, no shoal', () => {
    const [auto, hand] = [2.2, null].map(faces => {
        const a = ground(slope);
        cut(a, { ...stepsOf(a, LINE, { ...SIZE, water: 1 }), faces });
        return a;
    });
    assert.equal(hand.curves[0].faces, undefined);
    const x = hand.curves[0].anchors[1].x,
        deepest = a => Math.min(...[-1.25, -0.625, 0].map(d => a.heightAt(x + d, 20) - hand.curves[0].level));
    assert.ok(deepest(hand) < -0.9, `its bed runs on full depth to the lip: ${deepest(hand)}`);
    assert.notDeepEqual(auto.curves[0].bed, hand.curves[0].bed);
});

test('one undo takes it back; it saves and opens; cut again as it is, the same', () => {
    const a = ground(slope),
        before = a.heights.slice(),
        p = stepsOf(a, LINE, SIZE);
    cut(a, p);
    const s = a.curves[0],
        bed = structuredClone(s.bed);
    assert.equal(s.faces, 2.2);
    assert.ok(validStream(s, a.nx * a.ny, a.nx));
    const again = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(again.curves[0].anchors, s.anchors);
    assert.equal(again.curves[0].faces, 2.2);
    assert.equal(firstGround(a, s.anchors, SIZE.width, s), Math.round((p.level + 0.2) * 10) / 10, 'its first level comes back');
    // (a command that says nothing of its faces keeps them)
    cut(a, p, { id: s.id, faces: undefined });
    assert.deepEqual(a.curves[0].bed, bed);
    a.undo();
    a.undo();
    assert.equal(a.curves.length, 0);
    assert.deepEqual(a.heights, before);
});

test("faces is refused when it isn't a height", () => {
    const a = ground(slope),
        p = stepsOf(a, LINE, SIZE);
    for (const faces of [0, -1, 'x', 50]) assert.throws(() => cut(a, { ...p, faces }), /faces is how far/);
    assert.equal(a.curves.length, 0);
});

// Down into a dip from its first point, up over a long rise and down a little at its far end: the least cut flows back from there.
const dipThenRise = x => (x < 15 ? 9 - 0.3 * (x - 5) : x < 45 ? 6 + 0.2 * (x - 15) : 12 - 0.2 * (x - 45));

test('with fromFirst its water starts at its first point and runs on level through a rise, never flowing back', () => {
    const a = ground(dipThenRise),
        either = stepsOf(a, LINE, SIZE),
        first = stepsOf(a, LINE, { ...SIZE, fromFirst: true });
    assert.ok(either.levels[0] < either.levels.at(-1), `on its own it flows back: ${either.levels}`);
    assert.ok(first.levels.length >= 2, `${first.levels}`);
    for (let k = 1; k < first.levels.length; k++) assert.ok(first.levels[k] < first.levels[k - 1], `${first.levels}`);
    assert.ok(first.levels[0] < 9 && first.levels.at(-1) < 6, `from its start down to the dip: ${first.levels}`);
    assert.equal(first.level, first.levels[0], "the stream's own level is its first section's");
    const line = cut(a, first, { fromFirst: true });
    assert.equal(a.curves[0].fromFirst, true);
    assert.equal(line.at(-1).water, Math.fround(first.levels.at(-1)), 'its water reaches its far end, cut through the rise');
    assert.ok(wetShare(line) > 0.9, `wet ${wetShare(line)}`);
    assert.ok(Math.max(...line.map(q => q.cut)) > 5, 'a deep canal through the rise');
});

test('with fromFirst, drawn downhill it steps as it does on its own; drawn uphill it runs level', () => {
    const a = ground(slope);
    assert.deepEqual(stepsOf(a, LINE, { ...SIZE, fromFirst: true }).levels, stepsOf(a, LINE, SIZE).levels);
    assert.equal(stepsOf(a, [...LINE].reverse(), { ...SIZE, fromFirst: true }), null);
});

test('fromFirst saves with the stream, a cut that says nothing of it keeps it, and undo takes it back', () => {
    const a = ground(slope),
        p = stepsOf(a, LINE, SIZE);
    cut(a, p);
    const id = a.curves[0].id;
    assert.equal(a.curves[0].fromFirst, undefined);
    cut(a, p, { id, fromFirst: true });
    assert.equal(a.curves[0].fromFirst, true);
    assert.ok(validStream(a.curves[0], a.nx * a.ny, a.nx));
    assert.equal(Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON()))).curves[0].fromFirst, true);
    cut(a, p, { id });
    assert.equal(a.curves[0].fromFirst, true, 'kept');
    cut(a, p, { id, fromFirst: false });
    assert.equal(a.curves[0].fromFirst, undefined);
    a.undo();
    assert.equal(a.curves[0].fromFirst, true);
    a.redo();
    assert.equal(a.curves[0].fromFirst, undefined);
    assert.throws(() => cut(a, p, { id, fromFirst: 'yes' }), /fromFirst is true or false/);
});

test('deepestCut: the most any sample went down, raised ground not counted', () => {
    assert.equal(deepestCut(new Float32Array([5, 5, 5]), new Float32Array([5, 5, 5])), 0);
    assert.equal(deepestCut(new Float32Array([5, 12, 5]), new Float32Array([7, 4.5, 5])), 7.5);
    assert.ok(DEEP_CANAL > 0);
});
