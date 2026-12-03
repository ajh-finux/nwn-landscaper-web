// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's cliffs (cliffs.js) through the `curve` command: one side of a line raised with a step at the line and easing
// out at its edge and ends, both sides, a plateau inside a closed outline, what a cliff owns (moving or removing it brings
// back only heights nobody changed since), its painted face, the band past the edge, refusals, undo, saving and canvases. An
// area saved before cliffs (tests/fixtures/draw-before-cliffs.json) opens and saves as it was.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './browser.js';

const { Area, SPACING } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { cliffChange, validCliff } = await import('../js/cliffs.js');
const { CanvasArea } = await import('../js/canvas.js');

const S = SPACING;
const saved = new Map();
const opened = (...made) => {
    const key = made.join();
    if (!saved.has(key)) saved.set(key, JSON.stringify(Area.create(...made).toJSON()));
    return Area.fromJSON(JSON.parse(saved.get(key)));
};
const flat = () => opened('cl', 4, 'flat', 5);
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const h = (a, x, y) => a.heights[k(a, x, y)];
const json = a => JSON.stringify(a.toJSON());
/** The area as undo brings it back: its counters only go up. */
const state = a => {
    const o = a.toJSON();
    delete o.nextCurveId;
    return JSON.stringify(o);
};
const heights = a => JSON.stringify(Array.from(a.heights));
const near = (v, want, msg) => assert.ok(Math.abs(v - want) < 1e-4, `${msg}: ${v}, not ${want}`);
/** A straight cliff west to east along y = 20, its left (north) side raised 4 m within 8 m, easing out over 3. */
const cliff = (more = {}) => ({
    type: 'curve',
    featureKind: 'cliff',
    anchors: [
        { x: 5, y: 20 },
        { x: 35, y: 20 },
    ],
    side: 'left',
    width: 8,
    height: 4,
    falloff: 3,
    ...more,
});
const square = [
    { x: 10, y: 10 },
    { x: 30, y: 10 },
    { x: 30, y: 30 },
    { x: 10, y: 30 },
];

test('a cliff raises its left side: a step at the line, its height out to the falloff, easing to nothing at its edge', () => {
    const a = flat();
    const r = applyCommand(a, cliff());
    assert.equal(r.curve, 1);
    assert.ok(r.heights, 'heights changed');
    near(h(a, 20, 20), 9, 'on the line');
    near(h(a, 20, 20 - S), 5, 'a sample south of it');
    near(h(a, 20, 24.375), 9, 'its full height out to the falloff');
    assert.ok(h(a, 20, 26.25) > 5 && h(a, 20, 26.25) < 9, 'easing in the falloff');
    near(h(a, 20, 28.125), 5, 'past its edge');
    for (const y of [5, 15, 19]) near(h(a, 20, y), 5, `the right side, y ${y}`);
    near(h(a, 3, 22), 5, 'before its start');
    near(h(a, 37, 22), 5, 'past its end');
    assert.ok(h(a, 6, 22) > 5 && h(a, 6, 22) < h(a, 10, 22), 'easing in from its start over the falloff');
    near(h(a, 10, 22), 9, 'full height a falloff in');
    const c = a.curves[0];
    assert.deepEqual(
        { id: c.id, featureKind: c.featureKind, side: c.side, width: c.width, height: c.height, falloff: c.falloff },
        { id: 1, featureKind: 'cliff', side: 'left', width: 8, height: 4, falloff: 3 },
    );
    assert.ok(c.heights.runs.length > 10, 'it owns the heights it changed');
    assert.equal(c.runs, undefined, 'no paint');
});

test('right, both sides, a sheer cliff (no falloff) and one below zero', () => {
    let a = flat();
    applyCommand(a, cliff({ side: 'right' }));
    near(h(a, 20, 16), 9, 'right: south raised');
    near(h(a, 20, 24), 5, 'right: north left');
    a = flat();
    applyCommand(a, cliff({ side: 'both', falloff: 0 }));
    near(h(a, 20, 16.25), 9, 'both: half the width south');
    near(h(a, 20, 23.75), 9, 'both: half north');
    near(h(a, 20, 25), 5, 'both: past half the width');
    near(h(a, 5.625, 20), 9, 'sheer: full height at its very start');
    a = flat();
    applyCommand(a, cliff({ height: -2 }));
    near(h(a, 20, 22), 3, 'below zero lowers');
    near(h(a, 20, 18), 5, 'the other side stays');
});

test('a closed cliff raises a plateau inside its outline, rising over the falloff inward', () => {
    const a = flat();
    applyCommand(a, cliff({ anchors: square, closed: true, side: undefined, width: undefined, falloff: 2 }));
    const c = a.curves[0];
    assert.equal(c.closed, true);
    assert.equal(c.side, undefined);
    near(h(a, 20, 20), 9, 'the middle');
    near(h(a, 5, 20), 5, 'outside');
    near(h(a, 36, 36), 5, 'outside, past a corner');
    // (round its anchors the outline is smooth: its north edge bulges out to y 32.5 at x 20)
    const edge = h(a, 20, 32.5 - 3 * S);
    assert.ok(edge > 5 && edge < 9, 'rising from the outline');
    // The outline is smooth through its anchors, so it bulges round them: inside its anchors' square, at least.
    for (const [x, y] of [
        [12.5, 12.5],
        [27.5, 27.5],
        [12.5, 27.5],
    ])
        near(h(a, x, y), 9, `inside at ${x}, ${y}`);
    // A sheer one: no slope at all.
    const b = flat();
    applyCommand(b, cliff({ anchors: square, closed: true, falloff: 0 }));
    const inside = Array.from(b.heights).filter(v => v !== 5);
    assert.ok(inside.length > 400 && inside.every(v => v === 9));
});

test('cliffChange is the same on any frame: the area, or a part of the band round it', () => {
    const c = cliff();
    const area = cliffChange({ x0: 0, y0: 0, nx: 65, ny: 65 }, c);
    const off = cliffChange({ x0: -5, y0: -5, nx: 73, ny: 73 }, c);
    for (const [key, v] of area) {
        const i = key % 65,
            j = (key - i) / 65;
        assert.equal(off.get((j + 8) * 73 + i + 8), v);
    }
    assert.equal(area.size, off.size);
});

test('moving a cliff puts back the heights it left; a height changed by hand since stays; removing it gives the ground back', () => {
    const a = flat(),
        was = heights(a);
    applyCommand(a, cliff());
    // A hand raise on the cliff's top: the builder's from now on.
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1, strength: 1, points: [{ x: 30, y: 22, dt: 0.2 }] });
    const mine = h(a, 30, 22);
    assert.ok(mine > 9);
    applyCommand(
        a,
        cliff({
            id: 1,
            anchors: [
                { x: 5, y: 30 },
                { x: 35, y: 30 },
            ],
        }),
    );
    near(h(a, 20, 22), 5, 'the old top comes down');
    near(h(a, 20, 32), 9, 'the new one is up');
    assert.equal(h(a, 30, 22), mine, 'the hand raise stays');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    near(h(a, 20, 32), 5, 'removed: down');
    assert.equal(a.curves.length, 0);
    // Without the hand edit, everything is as it was.
    const b = flat();
    applyCommand(b, cliff());
    applyCommand(b, cliff({ id: 1, side: 'both', closed: false, height: 3 }));
    applyCommand(b, { type: 'curveRemove', id: 1 });
    assert.equal(heights(b), was);
});

test('undo and redo take a cliff back and bring it again', () => {
    const a = flat(),
        was = state(a);
    applyCommand(a, cliff());
    const drawn = state(a);
    applyCommand(a, { type: 'undo' });
    assert.equal(state(a), was);
    applyCommand(a, { type: 'redo' });
    assert.equal(state(a), drawn);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    applyCommand(a, { type: 'undo' });
    assert.equal(state(a), drawn);
});

test("a painted cliff paints its steep face only, and moving it gives the ground's paint back", () => {
    const a = flat(),
        paint = () => JSON.stringify([Array.from(a.materials), Array.from(a.blend)]),
        was = paint();
    applyCommand(a, cliff({ texture: 'rock', falloff: 6 }));
    const rock = a.palette.indexOf('rock');
    assert.ok(rock >= 0);
    const tex = (x, y) => a.materials[k(a, x, y)];
    assert.equal(tex(20, 20), rock, 'the top of the step');
    assert.equal(tex(20, 20 - S), rock, 'the foot of the step');
    assert.notEqual(tex(20, 22), rock, 'the flat top');
    assert.notEqual(tex(20, 26), rock, 'the gentle slope (4 m over 6)');
    assert.ok(a.curves[0].runs.length > 0);
    applyCommand(
        a,
        cliff({
            id: 1,
            anchors: [
                { x: 5, y: 30 },
                { x: 35, y: 30 },
            ],
            texture: 'rock',
        }),
    );
    assert.notEqual(tex(20, 20), rock, 'the old face is bare again');
    assert.equal(tex(20, 30), rock);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(paint(), was);
});

test('a cliff past the area’s edge raises the band there too, and is lifted from it', () => {
    const a = flat();
    a.band.sync(a);
    const before = Array.from(a.band.heights);
    applyCommand(
        a,
        cliff({
            anchors: [
                { x: 20, y: 20 },
                { x: -20, y: 20 },
            ],
            side: 'right',
            falloff: 0,
        }),
    );
    const b = a.band,
        o = b.offset,
        bk = (x, y) => Math.round((y + o) / S) * b.nx + Math.round((x + o) / S);
    assert.ok(a.curves[0].bandHeights, 'it owns band heights');
    assert.ok(Math.abs(b.heights[bk(-10, 22)] - 9) < 0.01, 'the band raised past the west edge');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    a.band.sync(a);
    assert.deepEqual(Array.from(a.band.heights), before);
});

test('a cliff that can’t be made is refused and changes nothing', () => {
    const a = flat(),
        was = json(a);
    for (const [bad, why] of [
        [{ width: 0.5 }, /1 to 100 m wide/],
        [{ height: 0 }, /high/],
        [{ height: 80 }, /high/],
        [{ falloff: -1 }, /falloff/],
        [{ side: 'up' }, /side/],
        [
            {
                closed: true,
                anchors: [
                    { x: 1, y: 1 },
                    { x: 9, y: 9 },
                ],
            },
            /3 anchors/,
        ],
        [{ texture: '' }, /paint/],
        [{ id: 7 }, /no cliff 7/],
        [
            {
                anchors: [
                    { x: 5, y: 20 },
                    { x: 20, y: 20, section: { width: 12 } },
                    { x: 35, y: 20 },
                ],
            },
            /a cliff has no sections/,
        ],
    ])
        assert.throws(() => applyCommand(a, cliff(bad)), why, JSON.stringify(bad));
    assert.equal(json(a), was);
    const cave = opened('clc', 2, 'cave', 5);
    assert.throws(
        () =>
            applyCommand(
                cave,
                cliff({
                    anchors: [
                        { x: 2, y: 5 },
                        { x: 15, y: 5 },
                    ],
                }),
            ),
        /outdoors/,
    );
});

test('a saved cliff with a section on a point is not a cliff the area keeps', () => {
    const a = flat();
    applyCommand(a, cliff());
    const c = { ...a.curves[0], anchors: [a.curves[0].anchors[0], { x: 20, y: 20, section: {} }, a.curves[0].anchors[1]] };
    assert.equal(validCliff(a.curves[0], a.heights.length), true);
    assert.equal(validCliff(c, a.heights.length), false);
});

test('a cliff saves, opens and replays the same', () => {
    const cmds = [cliff({ texture: 'rock' }), cliff({ anchors: square, closed: true, falloff: 1 })];
    const a = flat(),
        b = flat();
    for (const c of cmds) applyCommand(a, c);
    for (const c of cmds) applyCommand(b, JSON.parse(JSON.stringify(c)));
    assert.equal(json(a), json(b), 'the same commands make the same area');
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(back.curves.length, 2);
    assert.equal(json(back), json(a));
    applyCommand(back, { type: 'curveRemove', id: 2 });
    applyCommand(back, { type: 'curveRemove', id: 1 });
    assert.equal(heights(back), heights(flat()));
});

test('a cliff on a canvas made from an area, removed there, gives its ground back', () => {
    const a = flat();
    applyCommand(a, cliff());
    const c = CanvasArea.fromArea(a, 'clcv', 6),
        ref = CanvasArea.fromArea(flat(), 'clcv', 6);
    assert.equal(c.curves[0].featureKind, 'cliff');
    applyCommand(c, { type: 'curveRemove', id: 1 });
    assert.equal(heights(c), heights(ref));
    applyCommand(
        c,
        cliff({
            anchors: [
                { x: 70, y: 70 },
                { x: 110, y: 70 },
            ],
        }),
    );
    const hd = JSON.parse(JSON.stringify(c.header()));
    assert.deepEqual(CanvasArea.fromHeader({ header: hd, version: 'v', blocks: {} }, {}).curves, c.curves);
});

test('an area saved before cliffs opens and saves as it was, its road and stream untouched by a cliff beside them', () => {
    const text = JSON.stringify(JSON.parse(readFileSync(new URL('./fixtures/draw-before-cliffs.json', import.meta.url), 'utf8')));
    const a = Area.fromJSON(JSON.parse(text));
    const j = () => {
        const o = a.toJSON();
        delete o.band;
        return JSON.stringify(o);
    };
    assert.equal(j(), text, 'opens and saves the same');
    const before = JSON.stringify(a.curves);
    applyCommand(
        a,
        cliff({
            anchors: [
                { x: 2, y: 18 },
                { x: 18, y: 18 },
            ],
            width: 1.5,
            falloff: 0,
        }),
    );
    assert.equal(JSON.stringify(a.curves.slice(0, 2)), before);
    applyCommand(a, { type: 'curveRemove', id: 3 });
    assert.equal(j(), text.replace('"nextCurveId":3', '"nextCurveId":4'), 'and with the cliff gone, as it was (its id not given again)');
});

test('a cliff is a layer in the height stack: over a levelled road it raises it, and removed gives the road back', () => {
    const road = {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 5, y: 20 },
            { x: 35, y: 20 },
        ],
        width: 4,
        texture: 'cobble',
        level: true,
    };
    const a = flat();
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 6, strength: 1, points: [{ x: 20, y: 22, dt: 0.5 }] });
    applyCommand(a, road);
    const withRoad = heights(a);
    applyCommand(
        a,
        cliff({
            anchors: [
                { x: 5, y: 12 },
                { x: 35, y: 12 },
            ],
            width: 14,
            falloff: 0,
        }),
    );
    near(h(a, 20, 20), JSON.parse(withRoad)[k(a, 20, 20)] + 4, 'the road raised with the ground under it');
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.equal(heights(a), withRoad, 'the cliff gone, the road as it was');
});

test('a road levelled over a cliff is laid again when the cliff moves or goes, over the ground beneath it now', () => {
    const road = {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20, y: 5 },
            { x: 20, y: 35 },
        ],
        width: 4,
        texture: 'cobble',
        level: true,
    };
    // The road alone, for comparison.
    const ref = flat();
    applyCommand(
        ref,
        cliff({
            anchors: [
                { x: 5, y: 30 },
                { x: 35, y: 30 },
            ],
        }),
    );
    applyCommand(ref, road);
    const a = flat();
    applyCommand(a, cliff());
    applyCommand(a, road);
    const over = h(a, 20, 22);
    assert.ok(over > 5.1 && over < 9, `the road ramps over the cliff: ${over}`);
    // The cliff moved north: the road (drawn over it) is laid again over the ground as it is now.
    applyCommand(
        a,
        cliff({
            id: 1,
            anchors: [
                { x: 5, y: 30 },
                { x: 35, y: 30 },
            ],
        }),
    );
    assert.deepEqual(
        a.curves.map(c => c.featureKind),
        ['cliff', 'road'],
        'a cliff changed keeps its place: the road stays over it',
    );
    // (along the road, as if the cliff had been drawn there first; its shoulders keep the samples they had)
    for (let y = 5; y <= 35; y += 0.625) for (const x of [18.75, 20, 21.25]) near(h(a, x, y), h(ref, x, y), `the road at ${x}, ${y}`);
    near(h(a, 20, 22), 5, 'the old cliff’s ground is flat again under the road');
    // Gone: the road over flat ground.
    const bare = flat();
    applyCommand(bare, road);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(heights(a), heights(bare));
});

test('a dry stream cut across a cliff cuts into it, and the cliff removed leaves the bed in flat ground', () => {
    const stream = {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 20, y: 5 },
            { x: 20, y: 35 },
        ],
        width: 3,
        depth: 1,
    };
    const a = flat();
    applyCommand(a, cliff({ falloff: 0 }));
    applyCommand(a, stream);
    near(h(a, 20, 24), 8, 'cut 1 m into the top');
    near(h(a, 20, 10), 4, 'and 1 m into the ground below');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    near(h(a, 20, 24), 4, 'the bed stays, in the ground beneath');
    near(h(a, 25, 24), 5, 'beside it, the ground');
});
