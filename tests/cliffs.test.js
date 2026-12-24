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
const { cliffChange, faceRise, ridgeEndRun, ROCK_FROM, validCliff } = await import('../js/cliffs.js');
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
/** A straight cliff west to east along y = 20, its left (north) side raised 4 m within 8 m, easing out over 3, smooth. */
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
    rough: 0,
    ...more,
});
const square = [
    { x: 10, y: 10 },
    { x: 30, y: 10 },
    { x: 30, y: 30 },
    { x: 10, y: 30 },
];

test('a cliff raises its left side: its face down from the line, its height out to the falloff, easing to nothing at its edge', () => {
    const a = flat();
    const r = applyCommand(a, cliff());
    assert.equal(r.curve, 1);
    assert.ok(r.heights, 'heights changed');
    near(h(a, 20, 20), 9, 'on the line');
    // (its face runs a metre out from the line: a quarter of its height; this sample within its toe's width of its foot, which
    // rises faster than an even slope's 6.5 m)
    near(h(a, 20, 20 - S), 5 + 4 * faceRise(1 - S, 1), 'a sample south of it, on the face');
    assert.ok(h(a, 20, 20 - S) > 6.6);
    near(h(a, 20, 20 - 2 * S), 5, 'its foot');
    near(h(a, 20, 24.375), 9, 'its full height out to the falloff');
    assert.ok(h(a, 20, 26.25) > 5 && h(a, 20, 26.25) < 9, 'easing in the falloff');
    near(h(a, 20, 28.125), 5, 'past its edge');
    for (const y of [5, 15, 19]) near(h(a, 20, y), 5, `the right side, y ${y}`);
    near(h(a, 3, 22), 5, 'before its start');
    near(h(a, 37, 22), 5, 'past its end');
    // (its ends ease over twice its height, whatever its falloff)
    assert.ok(h(a, 6, 22) > 5 && h(a, 6, 22) < h(a, 10, 22), 'easing in from its start');
    near(h(a, 13.125, 22), 9, 'full height twice its height in');
    const c = a.curves[0];
    assert.deepEqual(
        { id: c.id, featureKind: c.featureKind, side: c.side, width: c.width, height: c.height, falloff: c.falloff, rough: c.rough },
        { id: 1, featureKind: 'cliff', side: 'left', width: 8, height: 4, falloff: 3, rough: 0 },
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
    near(h(a, 20, 25), 5, 'both: its sheer edge a face, run out a metre past half the width');
    assert.ok(h(a, 20, 24.375) > 5 && h(a, 20, 24.375) < 9, 'both: on that face');
    assert.ok(h(a, 5.625, 20) > 5 && h(a, 5.625, 20) < 9, 'sheer: its ends still ease in');
    near(h(a, 13.125, 20), 9, 'sheer: full height twice its height in');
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
    // A sheer one: full height to the outline, its face a metre outside it.
    const b = flat();
    applyCommand(b, cliff({ anchors: square, closed: true, falloff: 0 }));
    const raised = Array.from(b.heights).filter(v => v !== 5);
    assert.ok(raised.filter(v => v === 9).length > 400);
    near(h(b, 20, 20), 9, 'sheer: the middle');
    near(h(b, 30, 20), 9, 'sheer: on the outline');
    // (its east edge bulges out to x 32.5 at y 20)
    assert.ok(h(b, 33, 20) > 5 && h(b, 33, 20) < 9, 'sheer: its face just outside');
    near(h(b, 34.375, 20), 5, 'sheer: past its face');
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

test('moving a cliff puts back the heights it left; a hand raise since stays, without the cliff under it; removing it gives the ground back', () => {
    const a = flat(),
        was = heights(a);
    applyCommand(a, cliff());
    // A hand raise on the cliff's top: the builder's from now on.
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1, strength: 1, points: [{ x: 15, y: 23, dt: 0.2 }] });
    const mine = h(a, 15, 23);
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
    near(h(a, 15, 23), mine - 4, 'the hand raise stays, the top under it comes down');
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

test('a cliff redrawn over ground smoothed since stands on that ground, not on itself; removed, it leaves no part of itself', () => {
    const a = flat(),
        top = () => Math.max(...a.heights);
    applyCommand(a, cliff({ height: 12 }));
    const tall = top();
    // Smoothed along its foot and face, and a strip of its top flattened to the ground.
    const points = [];
    for (let x = 4; x <= 36; x += 2) points.push({ x, y: 19, dt: 0.2 });
    applyCommand(a, { type: 'stroke', tool: 'smooth', radius: 4, strength: 1, points });
    applyCommand(a, { type: 'stroke', tool: 'flatten', radius: 1.5, strength: 1, flattenTo: 5, points: [{ x: 12, y: 24, dt: 3 }] });
    for (let n = 0; n < 3; n++) applyCommand(a, cliff({ id: 1, height: 12, rough: n / 2 }));
    assert.ok(top() < tall + 1, `${top()} m after redraws, ${tall} m before`);
    assert.ok(h(a, 12, 24) >= 5, 'no pit where it was flattened');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.ok(top() < 5 + 4, `${top()} m left`);
    assert.ok(Math.min(...a.heights) > 5 - 4);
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
        [{ rough: 2 }, /roughness/],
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
        texture: 'floorCobble',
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
        texture: 'floorCobble',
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

// The game draws the ground as a mesh with a vertex every 0.5 m (the engine's RENDER_STEP), each the samples' bilinear blend.
const MESH = 0.5,
    WALKABLE_NZ = 0.64;
/** Area `a`'s ground at (x, y) as the samples blend it. */
const blend = (a, x, y) => {
    const fx = x / S,
        fy = y / S,
        i = Math.min(a.nx - 2, Math.floor(fx)),
        j = Math.min(a.ny - 2, Math.floor(fy)),
        u = fx - i,
        v = fy - j,
        at = (p, q) => a.heights[q * a.nx + p];
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
};
/** The game mesh's ground at (x, y): its vertices blended, a cell split from its south-west corner to its north-east. */
const mesh = (a, x, y) => {
    const i = Math.floor(x / MESH),
        j = Math.floor(y / MESH),
        u = x / MESH - i,
        v = y / MESH - j,
        at = (p, q) => blend(a, p * MESH, q * MESH);
    const h00 = at(i, j),
        h11 = at(i + 1, j + 1);
    return u >= v ? h00 + (at(i + 1, j) - h00) * (u - v) + (h11 - h00) * v : h00 + (at(i, j + 1) - h00) * (v - u) + (h11 - h00) * u;
};
/** Along the line from `p` to `q`, every quarter metre in its middle: how far out on its `dir` side (1 left, -1 right) the game
 *  mesh's ground first falls below `level`. */
const edgeAlong = (a, p, q, dir, level) => {
    const len = Math.hypot(q.x - p.x, q.y - p.y),
        tx = (q.x - p.x) / len,
        ty = (q.y - p.y) / len,
        nx = -ty * dir,
        ny = tx * dir;
    const out = [];
    for (let s = len * 0.3; s <= len * 0.7; s += 0.25) {
        let d = -3;
        while (d < 3 && mesh(a, p.x + tx * s + nx * d, p.y + ty * s + ny * d) >= level) d += 0.01;
        out.push(d);
    }
    return out;
};
const spread = v => Math.max(...v) - Math.min(...v);
// (across a 60 m area, long enough for a 7 m cliff's ends to ease in and out and leave its middle at full height)
const diagonal = [
    { x: 5, y: 10 },
    { x: 55, y: 38 },
];
const wide = () => opened('clw', 6, 'flat', 5);

test('a cliff across the grid has a clean top edge and an even face on the game’s 0.5 m mesh', () => {
    const a = wide();
    applyCommand(a, cliff({ anchors: diagonal, height: 7, falloff: 4 }));
    // Its top, seen from below (the ground first under 0.9 of its height going out from its high side): a line, not a stair.
    const tops = edgeAlong(a, diagonal[0], diagonal[1], -1, 5 + 0.9 * 7);
    assert.ok(spread(tops) < 0.15, `the top edge wanders ${spread(tops).toFixed(3)} m`);
    // (a tenth up, within a sample of its foot where its toe rises: the game's path check found the ground beside it as easy)
    const feet = edgeAlong(a, diagonal[0], diagonal[1], -1, 5 + 0.1 * 7);
    assert.ok(spread(feet) < 0.3, `the foot wanders ${spread(feet).toFixed(3)} m`);
    // No triangle in the face's middle is gentle enough to walk (a pale patch of the ground's blend, up close).
    let gentle = 0,
        faces = 0;
    for (let y = 18; y < 32; y += MESH)
        for (let x = 20; x < 40; x += MESH) {
            const p = [
                [x, y],
                [x + MESH, y],
                [x + MESH, y + MESH],
                [x, y + MESH],
            ].map(([px, py]) => [px, py, blend(a, px, py)]);
            for (const t of [
                [p[0], p[1], p[2]],
                [p[0], p[2], p[3]],
            ]) {
                if (!t.every(c => c[2] > 5 + 0.15 * 7 && c[2] < 5 + 0.85 * 7)) continue;
                const ux = t[1][0] - t[0][0],
                    uy = t[1][1] - t[0][1],
                    uz = t[1][2] - t[0][2],
                    vx = t[2][0] - t[0][0],
                    vy = t[2][1] - t[0][1],
                    vz = t[2][2] - t[0][2];
                const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
                faces++;
                if (Math.abs(n[2]) / Math.hypot(...n) > WALKABLE_NZ) gentle++;
            }
        }
    assert.ok(faces > 20, `${faces} face triangles`);
    assert.equal(gentle, 0, `${gentle} of ${faces} triangles in the face are walkable`);
});

test('a painted cliff paints every corner of its face, and not the back behind its top', () => {
    const a = wide();
    applyCommand(a, cliff({ anchors: diagonal, height: 7, falloff: 4, texture: 'rock' }));
    const rock = a.palette.indexOf('rock'),
        { nx } = a;
    let steep = 0;
    for (let j = 0; j + 1 < a.ny; j++)
        for (let i = 0; i + 1 < nx; i++) {
            const q = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1],
                hs = q.map(k => a.heights[k]);
            if (Math.max(...hs) - Math.min(...hs) <= S * 1.5) continue;
            // (the face: within its run of the line; behind it, 4 m of falloff under 7 m, the back)
            const x = (i + 0.5) * S,
                y = (j + 0.5) * S,
                d = ((x - 5) * -28 + (y - 10) * 50) / Math.hypot(50, 28);
            if (Math.min(x - 5, 55 - x) < 15) continue;
            if (d < 1) {
                steep++;
                for (const k of q) assert.equal(a.materials[k], rock, `a corner of the face at ${x}, ${y}`);
            } else if (d > 2) assert.notEqual(a.materials[q[0]], rock, `the back at ${x}, ${y}`);
        }
    assert.ok(steep > 20, `${steep} steep cells`);
});

test('a line cliff with no falloff runs a slope back from its top, no steeper than 45 degrees, three times its height', () => {
    const a = flat();
    applyCommand(a, cliff({ height: 7, falloff: undefined }));
    assert.equal(a.curves[0].falloff, undefined, 'it keeps none: it follows its height');
    near(h(a, 20, 20), 12, 'its top at the line');
    assert.ok(h(a, 20, 30) > 8.5, 'still well up past the strip’s 8 m');
    assert.ok(h(a, 20, 39.375) - 5 < 0.2, 'nearly down to the ground 19 m behind');
    let most = 0;
    for (let y = 20 + S; y < 40 - S; y += S) most = Math.max(most, Math.abs(h(a, 20, y + S) - h(a, 20, y)) / S);
    assert.ok(most < 1, `its back at most ${most.toFixed(2)} (rise over run)`);
    // A falloff of 0 is still a sheer slab, and kept as given.
    const b = flat();
    applyCommand(b, cliff({ height: 7, falloff: 0 }));
    assert.equal(b.curves[0].falloff, 0);
    near(h(b, 20, 27.5), 12, 'sheer: full height out to its width');
});

test('a cliff runs on to the area’s edge rather than leave a sliver of ground against it', () => {
    const along = (y, more) =>
        cliff({
            anchors: [
                { x: 5, y },
                { x: 35, y },
            ],
            height: 7,
            ...more,
        });
    // Its back 2 m from the north edge (the area is 40 m): a steep back would leave a sliver; its top runs to the edge.
    let a = flat();
    applyCommand(a, along(34, { width: 4, falloff: 2 }));
    near(h(a, 20, 40), 12, 'a steep back: raised to the edge');
    near(h(a, 20, 39.375), 12, 'and just inside it');
    a = flat();
    applyCommand(a, along(30, { width: 4, falloff: 2 }));
    near(h(a, 20, 40), 5, 'a steep back with 6 m of ground behind it: left as drawn');
    // Its face looking north at the edge 3 m off: the ground below it runs to the edge too.
    a = flat();
    applyCommand(a, along(37, { side: 'right', width: 8 }));
    near(h(a, 20, 39.375), 12, 'in front of its face, against the edge: raised');
    near(h(a, 20, 36.25), 12, 'its top as drawn');
    // A gentle back, walkable, is left to run out past the edge as it does.
    a = flat();
    applyCommand(a, along(30, { width: 4, falloff: undefined }));
    assert.ok(h(a, 20, 40) < 12 && h(a, 20, 40) > 5, 'a gentle back crosses the edge, eased');
    // Away from the edge it is as drawn, and the band past the edge rises with it.
    a = flat();
    a.band.sync(a);
    applyCommand(a, along(34, { width: 4, falloff: 2 }));
    const b = a.band,
        o = b.offset;
    const bh = y => b.heights[Math.round((y + o) / S) * b.nx + Math.round((20 + o) / S)];
    assert.ok(bh(40.625) > 9.5, `the band just past it raised too: ${bh(40.625)}`);
    near(bh(42.5), 5, 'its back eased down past the edge');
});

test('a cliff drawn on past the area’s edge comes out whole: no prongs in front of its wall where the line crosses the edge', () => {
    // (each line crosses an edge or two well past 45 degrees; on its low side the ground stays from its foot on, to the edge)
    const lines = [
        [-30, 21, 0, 23, 20, 18, 40, 24, 70, 21],
        [-20, 5, 20, 20, 60, 35],
        [20, -30, 22, 0, 17, 20, 21, 40, 20, 70],
    ];
    const bounds = { w: 40, h: 40 },
        n = 40 / S + 1,
        band = 40,
        frames = [
            { x0: 0, y0: 0, nx: n, ny: n },
            { x0: -band * S, y0: -band * S, nx: n + 2 * band, ny: n + 2 * band },
        ];
    for (const xy of lines)
        for (const [side, falloff] of [
            ['left', 60],
            ['right', 60],
            ['left', 0],
            ['both', 0],
        ])
            for (const frame of frames) {
                const anchors = [];
                for (let q = 0; q < xy.length; q += 2) anchors.push({ x: xy[q], y: xy[q + 1] });
                const c = { id: 1, anchors, side, width: 6, height: 6, falloff, rough: 1 },
                    with_ = cliffChange(frame, c, bounds),
                    without = cliffChange(frame, c);
                // (without bounds there is no edge to run to: the wall as its line has it)
                for (const k of new Set([...with_.keys(), ...without.keys()])) {
                    const x = frame.x0 + (k % frame.nx) * S,
                        y = frame.y0 + Math.floor(k / frame.nx) * S;
                    assert.equal(with_.get(k), without.get(k), `${side} ${falloff}, line from ${xy[0]},${xy[1]}, at ${x},${y}`);
                }
            }
});

test('a cliff that runs along the area’s edge and then out over it fills the strip there, and no more past the edge', () => {
    // (its low side's strip is under 5 m from x 0 to 25; then it turns out over the south edge)
    const anchors = [
            { x: -20, y: 4 },
            { x: 20, y: 4 },
            { x: 32, y: 1 },
            { x: 60, y: -14 },
        ],
        frame = { x0: -25, y0: -25, nx: 145, ny: 145 },
        add = cliffChange(frame, { id: 1, anchors, side: 'left', width: 10, height: 6, falloff: 30, rough: 0 }, { w: 40, h: 40 }),
        at = (x, y) => add.get(Math.round((y + 25) / S) * frame.nx + Math.round((x + 25) / S)) ?? 0;
    near(at(10, 0), 6, 'the strip is raised to the edge');
    for (const [k, v] of add) {
        const x = frame.x0 + (k % frame.nx) * S,
            y = frame.y0 + Math.floor(k / frame.nx) * S;
        if (x > 0 && x < 30 && y < -2 * 1.875 - S) assert.fail(`raised ${v} m past the edge at ${x},${y}`);
    }
});

test('a cliff is rough by default, the same every time from its id, and its roughness turns down', () => {
    const tops = (more, id) => {
        const a = wide();
        // (another cliff first, far off: this one is cliff 2)
        if (id === 2)
            applyCommand(
                a,
                cliff({
                    anchors: [
                        { x: 2, y: 38 },
                        { x: 8, y: 38 },
                    ],
                    width: 1,
                    height: 1,
                }),
            );
        applyCommand(a, cliff({ anchors: diagonal, height: 7, falloff: 4, rough: undefined, ...more }));
        return [edgeAlong(a, diagonal[0], diagonal[1], -1, 5 + 0.9 * 7), heights(a)];
    };
    const [rough, h1] = tops({});
    const [again, h2] = tops({});
    assert.equal(h1, h2, 'the same heights every time');
    assert.deepEqual(rough, again);
    assert.ok(spread(rough) > 0.5 && spread(rough) < 1.3, `its top edge wanders ${spread(rough).toFixed(2)} m`);
    const [other] = tops({}, 2);
    assert.notDeepEqual(other, rough, 'another cliff (another id) wanders its own way');
    const [less] = tops({ rough: 0.25 });
    assert.ok(spread(less) < spread(rough) / 2, `turned down: ${spread(less).toFixed(2)} m`);
    // Its foot keeps to a line: walkable ground beside a wandering foot winds, and the game's paths balk at it.
    const a = wide();
    applyCommand(a, cliff({ anchors: diagonal, height: 7, falloff: 4, rough: undefined }));
    const feet = edgeAlong(a, diagonal[0], diagonal[1], -1, 5 + 0.1 * 7);
    assert.ok(spread(feet) < 0.35, `its foot wanders ${spread(feet).toFixed(2)} m`);
    // And its face is never gentler than a smooth one's, no wider than its whole run (a face leaning back left walkable slivers
    // on it; its toe brings a tenth of its height out nearer its foot).
    const tops07 = edgeAlong(a, diagonal[0], diagonal[1], -1, 5 + 0.9 * 7);
    const widest = Math.max(...feet.map((f, n) => f - tops07[n]));
    assert.ok(widest <= 1.75 + 0.1, `its face at most ${widest.toFixed(2)} m across between a tenth and nine tenths up`);
    const [smooth] = tops({ rough: 0 });
    assert.ok(spread(smooth) < 0.15, `turned off: ${spread(smooth).toFixed(2)} m`);
});

test('a cliff kept from before roughness (no `rough`) is laid again as it was drawn: sheer without a falloff, and smooth', () => {
    const frame = { x0: 0, y0: 0, nx: 65, ny: 65 },
        old = { id: 3, featureKind: 'cliff', anchors: diagonal, side: 'left', width: 8, height: 4 };
    const same = (p, q) => assert.deepEqual([...cliffChange(frame, p)], [...cliffChange(frame, q)]);
    same(old, { ...old, falloff: 0, rough: 0 });
    same({ ...old, falloff: 3 }, { ...old, falloff: 3, rough: 0 });
    // One drawn now keeps its roughness, so no falloff is its height's.
    const a = flat();
    applyCommand(a, cliff({ falloff: undefined, rough: undefined }));
    assert.equal(a.curves[0].rough, 1);
    assert.equal(a.curves[0].falloff, undefined);
});

test('a cliff dies into the slope at its ends: lower, its face lying back, grass where it is under a third of its height', () => {
    const a = wide();
    applyCommand(a, cliff({ anchors: diagonal, height: 7, falloff: 4, rough: undefined, texture: 'rock' }));
    const rock = a.palette.indexOf('rock'),
        len = Math.hypot(50, 28),
        tx = 50 / len,
        ty = 28 / len;
    let faces = 0;
    for (let s = 0; s <= len; s += 0.5) {
        const px = 5 + tx * s,
            py = 10 + ty * s;
        // (the cliff's height at its top here, over the flat 5 m ground)
        const up = h(a, px - ty * 0.5, py + tx * 0.5) - 5;
        let painted = false;
        for (let d = -4; d <= 1; d += 0.25) if (a.materials[k(a, px - ty * d, py + tx * d)] === rock) painted = true;
        if (up < 0.3 * 7) assert.ok(!painted, `no rock where it is ${up.toFixed(2)} m high, ${s.toFixed(1)} m along`);
        if (up > 0.9 * 7) {
            assert.ok(painted, `its face painted ${s.toFixed(1)} m along`);
            faces++;
        }
    }
    assert.ok(faces > 20);
    // Its top comes down along the line at about 37 degrees at its steepest (walkable, and grass; a little more read off the
    // nearest samples).
    let most = 0;
    for (let s = 0; s + 1 <= len; s += 0.25) {
        // (its crest: the highest sample across it here)
        const at = q => {
            let top = 0;
            for (let d = -1; d <= 6; d += 0.25) top = Math.max(top, h(a, 5 + tx * q - ty * d, 10 + ty * q + tx * d));
            return top;
        };
        most = Math.max(most, Math.abs(at(s + 1) - at(s)));
    }
    assert.ok(most < 0.9, `its top falls ${most.toFixed(2)} m a metre along at most`);
});

test('a closed cliff keeps its drawn outline by the area’s edge', () => {
    const a = flat();
    // (3 m from the east edge at x 40)
    const near37 = [
        { x: 25, y: 12 },
        { x: 37, y: 12 },
        { x: 37, y: 28 },
        { x: 25, y: 28 },
    ];
    applyCommand(a, cliff({ anchors: near37, closed: true, falloff: 0, side: undefined, width: undefined }));
    near(h(a, 31, 20), 9, 'its inside');
    // (its east side bulges out to about 38.5 m: its face a metre past that)
    for (const y of [16, 20, 24]) near(h(a, 40, y), 5, `the ground at the edge, y ${y}, as it was`);
});

test('every line cliff’s end is grass under 30% of its height, whatever its falloff, side or line across the grid', () => {
    // (along the grid facing west, as the in-game comparison cliff; across it; along the other axis, a ridge)
    const lines = [
        {
            anchors: [
                { x: 36, y: 8 },
                { x: 36, y: 52 },
            ],
            side: 'right',
        },
        {
            anchors: [
                { x: 8, y: 12 },
                { x: 48, y: 40 },
            ],
            side: 'left',
        },
        {
            anchors: [
                { x: 8, y: 30 },
                { x: 52, y: 30 },
            ],
            side: 'both',
        },
    ];
    const H = 7;
    for (const line of lines)
        for (const falloff of [0, 2, 4, undefined, 12])
            for (const rough of [0, 1]) {
                const a = wide(),
                    what = `${line.side} ${falloff} ${rough}`;
                applyCommand(a, cliff({ ...line, height: H, width: 4, falloff, rough, texture: 'rock' }));
                const rock = a.palette.indexOf('rock'),
                    [p, q] = line.anchors,
                    len = Math.hypot(q.x - p.x, q.y - p.y),
                    along = k => {
                        const i = k % a.nx;
                        return Math.round((((i * S - p.x) * (q.x - p.x) + (((k - i) / a.nx) * S - p.y) * (q.y - p.y)) / len) * 2);
                    };
                // (its crest a half metre at a time along it: the highest it rises there)
                const crest = new Map();
                for (let k = 0; k < a.heights.length; k++) crest.set(along(k), Math.max(crest.get(along(k)) ?? 0, a.heights[k] - 5));
                let faces = 0;
                for (let k = 0; k < a.heights.length; k++) {
                    if (a.materials[k] !== rock) continue;
                    const c = crest.get(along(k));
                    // (a third read as rock to the ground in the game; it now stops at about 40% on every line)
                    assert.ok(c >= 0.35 * H, `${what}: rock where it is ${c.toFixed(2)} m high`);
                    if (c > 0.95 * H) faces++;
                }
                // (a ridge's sides are faces where they are steep: a falloff under one and a half times its height)
                if (line.side !== 'both' || falloff < 1.5 * H) assert.ok(faces > 10, `${what}: its face painted (${faces})`);
            }
    assert.equal(ROCK_FROM, 0.4);
});

test('a cliff along the grid rises evenly from its foot: no gentler shelf a metre up its face (a pale line along it in the game)', () => {
    const deg = v => (Math.atan(v) * 180) / Math.PI;
    let rows = 0;
    // (every place the line can fall between two samples, smooth and rough)
    for (let off = 0; off < S; off += S / 5)
        for (const rough of [0, 1]) {
            const a = wide(),
                x0 = 30 + off;
            applyCommand(
                a,
                cliff({
                    anchors: [
                        { x: x0, y: 8 },
                        { x: x0, y: 52 },
                    ],
                    side: 'right',
                    width: 4,
                    height: 7,
                    falloff: 4,
                    rough,
                    texture: 'rock',
                }),
            );
            const rock = a.palette.indexOf('rock');
            for (let j = Math.round(26 / S); j <= Math.round(34 / S); j++) {
                const row = [];
                for (let i = Math.floor((x0 - 5) / S); i <= Math.ceil(x0 / S); i++) row.push(j * a.nx + i);
                const up = n => a.heights[row[n]] - 5,
                    first = row.findIndex((_, n) => up(n) > 0.05);
                // Its first sample off the ground is either under half a metre up, or as steep from the ground as the face above it.
                const shelf = deg((up(first + 1) - up(first)) / S) - deg((up(first) - up(first - 1)) / S);
                if (up(first) > 0.5)
                    assert.ok(
                        shelf < 6,
                        `${off.toFixed(3)} ${rough}: a shelf ${up(first).toFixed(2)} m up, ${shelf.toFixed(1)} degrees gentler`,
                    );
                // Painted from its foot up, no stripe of the ground's paint along it.
                for (let n = first - 1; up(n) < 6.5; n++)
                    assert.equal(a.materials[row[n]], rock, `${off.toFixed(3)} ${rough}: ${up(n)} m up`);
                rows++;
            }
        }
    assert.ok(rows > 100);
});

test('a ridge paints both its sides as faces wherever they are steep, whatever its falloff or its line across the grid', () => {
    const lines = [
        // (along the grid, across it, and the other axis)
        [
            { x: 30, y: 8 },
            { x: 30, y: 52 },
        ],
        [
            { x: 8, y: 12 },
            { x: 48, y: 40 },
        ],
        [
            { x: 8, y: 30.3 },
            { x: 52, y: 30.3 },
        ],
    ];
    const H = 7;
    for (const anchors of lines)
        for (const falloff of [0, 1, 2, 4, 6, 12, undefined])
            for (const rough of [0, 1]) {
                const a = wide(),
                    what = `${anchors[0].x},${anchors[0].y} ${falloff} ${rough}`;
                applyCommand(a, cliff({ anchors, side: 'both', width: 4, height: H, falloff, rough, texture: 'rock' }));
                const rock = a.palette.indexOf('rock'),
                    [p, q] = anchors,
                    len = Math.hypot(q.x - p.x, q.y - p.y),
                    tx = (q.x - p.x) / len,
                    ty = (q.y - p.y) / len;
                // Across its middle, at full height: its sides' steep ground painted on both sides, its gentle ground not.
                const sides = [0, 0];
                for (let s = len * 0.45; s <= len * 0.55; s += 0.5)
                    for (let d = -14; d <= 14; d += 0.25) {
                        const x = p.x + tx * s - ty * d,
                            y = p.y + ty * s + tx * d,
                            i = Math.round(x / S),
                            j = Math.round(y / S);
                        // (the steepest of the four cells round the sample)
                        let most = 0;
                        for (const [di, dj] of [
                            [-1, -1],
                            [0, -1],
                            [-1, 0],
                            [0, 0],
                        ]) {
                            const c = [
                                [i + di, j + dj],
                                [i + di + 1, j + dj],
                                [i + di, j + dj + 1],
                                [i + di + 1, j + dj + 1],
                            ].map(([u, v]) => a.heights[v * a.nx + u]);
                            most = Math.max(most, ...c.map(h0 => Math.max(...c.map(h1 => Math.abs(h1 - h0)))));
                        }
                        const painted = a.materials[j * a.nx + i] === rock;
                        // (clearly steeper than 45 degrees: a face)
                        if (most > 1.5 * S) {
                            assert.ok(painted, `${what}: steep ground unpainted ${d.toFixed(2)} m out`);
                            sides[d < 0 ? 0 : 1]++;
                        } else if (most < S * 0.7) assert.ok(!painted, `${what}: gentle ground painted ${d.toFixed(2)} m out`);
                    }
                // Steep sides (a falloff under one and a half times its height) are faces on both sides; a walkable ridge has none.
                if (falloff === undefined || falloff >= 1.5 * H) assert.deepEqual(sides, [0, 0], `${what}: no face`);
                else assert.ok(sides[0] > 5 && sides[1] > 5, `${what}: faces both sides ${sides}`);
                // Its ends: grass under 40% of its height, as a line cliff's.
                for (let k = 0; k < a.heights.length; k++)
                    if (a.materials[k] === rock) {
                        const i = k % a.nx,
                            s = (i * S - p.x) * tx + (((k - i) / a.nx) * S - p.y) * ty;
                        let crest = 0;
                        for (let d = -4; d <= 4; d += 0.25) crest = Math.max(crest, h(a, p.x + tx * s - ty * d, p.y + ty * s + tx * d) - 5);
                        assert.ok(crest >= 0.35 * H, `${what}: rock where it is ${crest.toFixed(2)} m high`);
                    }
            }
});

/** How much of sample `k` of area `a` is texture `t` (0 to 1): its paint, less what it blends into, or what it blends in. */
const share = (a, k, t) => {
    const m = a.materials[k],
        w = (a.blend[k] >> 8) / 255;
    return m === t ? 1 - w : (a.blend[k] & 255) === t ? w : 0;
};
/** A steep ridge 24 m long along the grid (the in-game scene's): 6 m high, 4 m wide, its sides falling over 2 m, smooth. */
const ridge = (more = {}) =>
    cliff({
        anchors: [
            { x: 30, y: 20 },
            { x: 30, y: 44 },
        ],
        side: 'both',
        width: 4,
        height: 6,
        falloff: 2,
        rough: 0,
        texture: 'rock',
        ...more,
    });

test('a steep ridge has a rounded crest, not a knife edge, its foot where it was, and a level top between its ends', () => {
    for (const rough of [0, 1]) {
        const a = wide();
        applyCommand(a, ridge({ rough }));
        // Across its middle: a sample either side of its top no more than a metre under it (its sides met in a line, 1.4 m
        // down a sample out), and its foot no further out than its width and a sample.
        let top = 30;
        for (let x = 24; x <= 36; x += S) if (h(a, x, 32) > h(a, top, 32)) top = x;
        for (const dx of [-S, S])
            assert.ok(h(a, top, 32) - h(a, top + dx, 32) <= 1, `rough ${rough}: ${(h(a, top, 32) - h(a, top + dx, 32)).toFixed(2)} m down`);
        for (let x = 24; x <= 36; x += S)
            if (Math.abs(x - 30) > 2 + S) assert.ok(h(a, x, 32) - 5 < 0.05, `rough ${rough}: raised ${(x - 30).toFixed(2)} m out`);
        // Along it: full height over a stretch, not rising to a peak in the middle (its ends took 12 m each of its 24).
        let level = 0;
        for (let y = 20; y <= 44; y += S) if (h(a, 30, y) - 5 >= 0.97 * 6) level++;
        assert.ok(level * S >= 4, `rough ${rough}: level for ${(level * S).toFixed(2)} m along its crest`);
    }
    assert.equal(ridgeEndRun(6), 9);
});

test('a steep ridge’s sides rise from a toe at their foot: no flat strip along it, whatever its line across the grid', () => {
    // (along the grid on a sample and between two, and across it)
    const lines = [
        [
            { x: 30, y: 20 },
            { x: 30, y: 44 },
        ],
        [
            { x: 30.3, y: 20 },
            { x: 30.3, y: 44 },
        ],
        [
            { x: 20, y: 20 },
            { x: 38, y: 38 },
        ],
    ];
    for (const anchors of lines)
        for (const falloff of [0, 2, 4]) {
            const a = wide(),
                what = `${anchors[0].x},${anchors[0].y} falloff ${falloff}`,
                grid = anchors[0].x === anchors[1].x;
            applyCommand(a, ridge({ anchors, falloff }));
            const [p, q] = anchors,
                len = Math.hypot(q.x - p.x, q.y - p.y),
                tx = (q.x - p.x) / len,
                ty = (q.y - p.y) / len;
            // Out from its middle along a grid row each way: the first sample off the ground is well up its side (a toe), not a
            // few centimetres up on ground the game draws as a strip of rock along its foot; along the grid, its steepest.
            for (let t = -2; t <= 2; t++) {
                const j = Math.round((p.y + ty * (len / 2 + t)) / S),
                    i0 = Math.round((p.x + tx * (len / 2 + t)) / S);
                for (const dir of [-1, 1]) {
                    let i = i0;
                    while (a.heights[j * a.nx + i + dir] - 5 > 1e-4) i += dir;
                    const first = a.heights[j * a.nx + i] - 5,
                        next = a.heights[j * a.nx + i - dir] - 5 - first;
                    // (across the grid its foot falls anywhere between two samples of a row: there, only not flat)
                    assert.ok(first >= (grid ? 0.6 : 0.3) * S, `${what}: ${first.toFixed(2)} m up its side's first sample (${dir})`);
                    if (grid) assert.ok(first >= 0.6 * next, `${what}: its toe ${first.toFixed(2)} m, then ${next.toFixed(2)} (${dir})`);
                }
            }
        }
});

test('a steep ridge’s ends lie back into a rounded nose, its rock thinning out, not a sharp-sided wedge', () => {
    const a = wide();
    applyCommand(a, ridge());
    // (how wide it stands above 10 cm at `y`)
    const across = y => {
        let n = 0;
        for (let x = 20; x <= 40; x += S) if (h(a, x, y) - 5 > 0.1) n++;
        return n * S;
    };
    const middle = across(32),
        // (where its end has brought its crest to about half its height)
        end = [21, 22, 23, 24].find(y => h(a, 30, y) - 5 >= 3) ?? 24;
    assert.ok(across(end) > middle + 1, `${across(end)} m across near its end, ${middle} m across its middle`);
    const rock = a.palette.indexOf('rock');
    let part = 0;
    for (let k = 0; k < a.heights.length; k++) {
        const s = share(a, k, rock);
        if (s > 0.05 && s < 0.95) part++;
    }
    assert.ok(part >= 8, `${part} samples part rock`);
});

test('a line cliff’s rock thins out over its ends, its foot first, rather than cut off square across its face', () => {
    for (const rough of [0, 1]) {
        const a = wide();
        // (the in-game comparison cliff: along the grid, facing west, 7 m high)
        applyCommand(
            a,
            cliff({
                anchors: [
                    { x: 36, y: 8 },
                    { x: 36, y: 44 },
                ],
                side: 'right',
                width: 4,
                height: 7,
                falloff: 4,
                rough,
                texture: 'rock',
            }),
        );
        const rock = a.palette.indexOf('rock');
        // Row by row up from its south end: the first row with any rock, the first all rock (no sample part rock), and whether
        // a row has more rock up its face than at its foot.
        let first = null,
            whole = null,
            taper = false;
        for (let j = Math.round(8 / S); j <= Math.round(26 / S); j++) {
            const shares = [];
            for (let x = 30; x <= 36.5; x += S) {
                const s = share(a, j * a.nx + Math.round(x / S), rock);
                if (s > 0.05) shares.push(s);
            }
            if (!shares.length) continue;
            first ??= j * S;
            if (whole === null && shares.every(s => s >= 0.95)) whole = j * S;
            if (shares.at(-1) > shares[0] + 0.2) taper = true;
        }
        assert.ok(first !== null && whole !== null, `rough ${rough}: rock on its face`);
        assert.ok(whole - first >= 1.5, `rough ${rough}: thinning out over ${(whole - first).toFixed(2)} m (${first} to ${whole})`);
        assert.ok(taper, `rough ${rough}: more rock up its face than at its foot as it thins`);
    }
});

test('a ridge raised on another cliff’s back slope stands its own height above the ground there, no more', () => {
    const a = wide();
    applyCommand(
        a,
        cliff({
            anchors: [
                { x: 4, y: 12 },
                { x: 56, y: 12 },
            ],
            side: 'left',
            width: 10,
            height: 7,
            falloff: undefined,
            rough: 1,
        }),
    );
    const before = Float32Array.from(a.heights);
    applyCommand(
        a,
        ridge({
            anchors: [
                { x: 20, y: 18 },
                { x: 32, y: 30 },
            ],
            width: 6,
            falloff: 4,
            rough: 1,
        }),
    );
    let most = 0,
        top = 0;
    for (let k = 0; k < a.heights.length; k++) {
        most = Math.max(most, a.heights[k] - before[k]);
        top = Math.max(top, a.heights[k]);
    }
    // (the in-game diagonal ridge's crest, 16 m, was 10.8 m of ground beneath it, the first cliff's back among it, and 5.6 m its own)
    assert.ok(most <= 6 * 1.05, `it added ${most.toFixed(2)} m`);
    assert.ok(top - 5 > 6.5, `on the slope its crest is ${(top - 5).toFixed(2)} m above the area's floor`);
});

test('a steep ridge’s low ends keep even sides: rounding its crest there steepened them past what the game’s paths walk round', () => {
    const a = wide();
    applyCommand(a, ridge());
    // (the row where its end has brought its crest to about 40% of its height: rounded, its steepest step was 0.45 m)
    const y = [20, 20.625, 21.25, 21.875, 22.5, 23.125, 23.75, 24.375, 25].find(y => h(a, 30, y) - 5 >= 2),
        crest = h(a, 30, y) - 5;
    assert.ok(crest < 2.7, `crest ${crest.toFixed(2)} m at y ${y}`);
    let most = 0;
    for (let x = 22; x < 38; x += S) most = Math.max(most, Math.abs(h(a, x + S, y) - h(a, x, y)));
    assert.ok(most <= 0.4, `its steepest step across ${most.toFixed(2)} m with its crest ${crest.toFixed(2)} m up`);
});

test('a steep ridge’s sides start with a steep first sample over its ends too, not a low one at its foot', () => {
    // (its ends lower it, so its foot moves out, falling between two samples of a row: one a few centimetres up the toe was a
    // second rock sample on the ground, a lip along the foot in the game)
    for (const x of [30, 30.3]) {
        const a = wide();
        applyCommand(
            a,
            ridge({
                anchors: [
                    { x, y: 20 },
                    { x, y: 44 },
                ],
                falloff: 2,
            }),
        );
        for (let y = 20; y <= 44; y += S) {
            if (h(a, x, y) - 5 < 2) continue;
            const j = Math.round(y / S);
            for (const dir of [-1, 1]) {
                let i = Math.round(x / S);
                while (a.heights[j * a.nx + i + dir] - 5 > 1e-4) i += dir;
                const first = a.heights[j * a.nx + i] - 5,
                    next = a.heights[j * a.nx + i - dir] - 5 - first;
                assert.ok(
                    first >= 0.6 * next,
                    `x ${x} y ${y}: its first sample ${first.toFixed(2)} m up, then ${next.toFixed(2)} (${dir})`,
                );
            }
        }
    }
});
