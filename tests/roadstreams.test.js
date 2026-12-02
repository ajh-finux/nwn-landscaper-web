// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Roads and streams together (roads.js, streams.js, commands.js `curve`): a levelled, soft road over a wet stream with a
// painted bed, each moved, the road levelling over the stream wherever it runs; every tool's paint taken from a stream's bed as from a road; a height
// tool over both; streams on a canvas.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { CanvasArea } = await import('../js/canvas.js');

const S = 0.625;
/** A valley along y = 20 running down to the east, its sides rising 0.5 m a metre: a wet stream at 4 m keeps to its bed. */
const valley = (tiles = 4) => {
    const a = Area.create('rs', tiles, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 6 - 0.05 * i * S + 0.5 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const grids = a => JSON.stringify([Array.from(a.heights), Array.from(a.materials), Array.from(a.blend), Array.from(a.surfaceLevel)]);
const stream = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    anchors: [
        { x: 5, y: 20 },
        { x: 35, y: 20 },
    ],
    width: 3,
    depth: 0.6,
    level: 4,
    texture: 'sand',
    fade: 0.5,
    ...more,
});
const road = (x, more = {}) => ({
    type: 'curve',
    featureKind: 'road',
    anchors: [
        { x, y: 5 },
        { x, y: 35 },
    ],
    width: 4,
    texture: 'cobble',
    fade: 1,
    level: true,
    ...more,
});

test('a levelled soft road across a wet painted stream: moving either leaves the other as it was', () => {
    const a = valley();
    applyCommand(a, stream());
    const withStream = grids(a),
        bed = structuredClone(a.curves[0].bed),
        water = structuredClone(a.water);
    applyCommand(a, road(20));
    assert.equal(a.textureAt(20, 20), 'cobble', 'the road lies over the bed');
    assert.notEqual(grids(a), withStream);
    // The road taken away: the stream's bed, paint and water exactly as it left them.
    applyCommand(
        a,
        road(20, {
            id: 2,
            anchors: [
                { x: 12, y: 30 },
                { x: 28, y: 36 },
            ],
        }),
    );
    const ref = valley();
    applyCommand(ref, stream());
    applyCommand(
        ref,
        road(20, {
            anchors: [
                { x: 12, y: 30 },
                { x: 28, y: 36 },
            ],
        }),
    );
    assert.equal(grids(a), grids(ref), 'as if the road had been drawn there');
    assert.deepEqual(a.curves[0].bed, bed);
    // (its shoulder eases into the bed beside it, so the water is the stream's over the ground it leaves, as if drawn there)
    assert.deepEqual(a.water, ref.water);
    assert.notDeepEqual(a.water, water);
    // Back across, then the stream moved along under it: the stream keeps its place under the road, which levels over the
    // ground as the stream now leaves it, as if the two had been drawn so.
    applyCommand(a, road(20, { id: 2 }));
    const moved = [
        { x: 18, y: 20 },
        { x: 35, y: 20 },
    ];
    applyCommand(a, stream({ id: 1, anchors: moved }));
    assert.deepEqual(
        a.curves.map(c => c.id),
        [1, 2],
        'the stream under the road still',
    );
    const fresh = valley();
    applyCommand(fresh, stream({ anchors: moved }));
    applyCommand(fresh, road(20));
    assert.equal(grids(a), grids(fresh));
    assert.ok(a.surfaceLevel[k(a, 30, 20)] === Math.fround(4), 'holding its water');
    assert.ok(!(a.surfaceLevel[k(a, 10, 20)] >= 4), 'none left where it was');
    // Both gone, either way round: the valley as it was, no water.
    for (const order of [
        [2, 1],
        [1, 2],
    ]) {
        const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
        for (const id of order) applyCommand(b, { type: 'curveRemove', id });
        assert.equal(grids(b), grids(valley()), `removed ${order}`);
        assert.ok(b.surfaceLevel.every(Number.isNaN), 'no water');
    }
});

test("a road's level is the ground's; a stream's level is its water's, never levelling under it", () => {
    const a = valley(),
        b = valley();
    applyCommand(a, stream());
    applyCommand(b, stream({ texture: undefined, fade: undefined }));
    assert.equal(JSON.stringify(Array.from(a.heights)), JSON.stringify(Array.from(b.heights)), 'the same bed, painted or not');
    assert.equal(a.curves[0].heights, undefined);
    assert.equal(a.curves[0].bandRuns, undefined, "a stream's paint stays in the area");
});

test("every tool that paints over a stream's bed takes it from the stream, as from a road", () => {
    const cases = {
        'a soft stroke': {
            type: 'stroke',
            tool: 'paint',
            radius: 1.5,
            strength: 1,
            texture: 'sand',
            softness: 0.5,
            points: [{ x: 20, y: 20 }],
        },
        'a mix stroke': {
            type: 'stroke',
            tool: 'paint',
            radius: 1.5,
            strength: 1,
            mix: { textures: [{ id: 'sand', weight: 1 }], patch: 2, soft: false, seed: 1 },
            points: [{ x: 20, y: 20 }],
        },
        'a soft shape': {
            type: 'shapePaint',
            texture: 'sand',
            fade: 0.5,
            points: [
                { x: 18, y: 18 },
                { x: 22, y: 18 },
                { x: 22, y: 22 },
                { x: 18, y: 22 },
            ],
        },
    };
    for (const [name, cmd] of Object.entries(cases)) {
        const a = valley(),
            grass = a.textureAt(10, 20);
        applyCommand(a, stream({ level: undefined }));
        applyCommand(a, cmd);
        applyCommand(a, { type: 'curveRemove', id: 1 });
        assert.equal(a.textureAt(20, 20), 'sand', `${name}: stays the builder's`);
        assert.equal(a.textureAt(10, 20), grass, `${name}: the rest of the bed goes`);
    }
});

test('a height tool over a levelled road on a stream takes the heights from both, each its own way', () => {
    const a = valley();
    applyCommand(a, stream({ level: undefined }));
    applyCommand(a, road(20));
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1.5, strength: 1, points: [{ x: 20, y: 20, dt: 0.3 }] });
    const q = k(a, 20, 20),
        raised = a.heights[q];
    assert.ok(!a.curves[1].heights?.runs.some(([f, n]) => q >= f && q < f + n), 'the road let it go');
    assert.equal(a.curves[0].bed.find(e => e[0] === q)?.[3], 0, 'the stream let it go');
    applyCommand(a, { type: 'curveRemove', id: 2 });
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.heights[q], raised, 'the builder keeps it');
});

test('streams on a canvas: carried over from the area, removed and drawn there, kept in its header', () => {
    const a = valley();
    applyCommand(a, stream());
    const c = CanvasArea.fromArea(a, 'stcv', 6),
        off = 60;
    assert.equal(c.curves.length, 1);
    const s = c.curves[0];
    assert.equal(s.bed.length, a.curves[0].bed.length);
    assert.equal(s.bed[0][0], k(c, ...[a.curves[0].bed[0][0] % a.nx, Math.floor(a.curves[0].bed[0][0] / a.nx)].map(v => v * S + off)));
    assert.ok(c.surfaceLevel[k(c, 20 + off, 20 + off)] === Math.fround(4), 'its water there');
    assert.equal(c.textureAt(20 + off, 20 + off), 'sand');
    const ref = CanvasArea.fromArea(valley(), 'stcv', 6);
    applyCommand(c, { type: 'curveRemove', id: 1 });
    assert.equal(grids(c), grids(ref), 'removed: the canvas as if it never was');
    // Drawn on the canvas, kept in its header, opened again.
    const r = applyCommand(
        c,
        stream({
            anchors: [
                { x: 5 + off, y: 20 + off },
                { x: 35 + off, y: 20 + off },
            ],
        }),
    );
    assert.ok(r.curve);
    assert.ok(c.surfaceLevel[k(c, 20 + off, 20 + off)] === Math.fround(4));
    const back = CanvasArea.fromHeader({ header: JSON.parse(JSON.stringify(c.header())), version: 'v', blocks: {} }, {});
    assert.deepEqual(back.curves, c.curves);
    assert.deepEqual(back.water, c.water);
});

test('a stream nudged under a levelled road drawn over it stays under it: the road levels over its new bed', () => {
    const a = valley();
    applyCommand(a, stream({ level: undefined }));
    applyCommand(a, road(20));
    const nudged = [
        { x: 5, y: 20.5 },
        { x: 35, y: 20.5 },
    ];
    applyCommand(a, stream({ level: undefined, id: 1, anchors: nudged }));
    const ref = valley();
    applyCommand(ref, stream({ level: undefined, anchors: nudged }));
    applyCommand(ref, road(20));
    assert.equal(grids(a), grids(ref), 'as if drawn so');
    // Drawn anew after the road, a stream lies on top of it and cuts through it.
    applyCommand(a, { type: 'curveRemove', id: 1 });
    applyCommand(a, stream({ level: undefined, anchors: nudged }));
    assert.ok(a.heights[k(a, 20, 20.5)] < a.heights[k(a, 20, 26)] - 0.5, 'the new bed cut through the road');
});

test("another edit while a levelled road lies over a stream leaves the stream's bed its own: the road gone and the stream moved, the valley is back", () => {
    const a = valley();
    applyCommand(a, stream({ level: undefined }));
    applyCommand(a, road(20));
    applyCommand(a, { type: 'stroke', tool: 'paint', radius: 1, strength: 1, texture: 'dirt', softness: 0, points: [{ x: 35, y: 35 }] });
    assert.ok(
        a.curves[0].bed.every(e => e[3] !== 0),
        'the road over it is not a hand change',
    );
    applyCommand(
        a,
        road(20, {
            id: 2,
            anchors: [
                { x: 60, y: 5 },
                { x: 60, y: 35 },
            ],
        }),
    );
    applyCommand(
        a,
        stream({
            level: undefined,
            id: 1,
            anchors: [
                { x: 5, y: 32 },
                { x: 35, y: 32 },
            ],
        }),
    );
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(JSON.stringify(Array.from(a.heights)), JSON.stringify(Array.from(valley().heights)));
});
