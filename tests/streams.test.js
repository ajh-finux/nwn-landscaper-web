// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's streams (streams.js) through the `curve` command: the bed's shape, dry or with water at one level held in its
// bed, what a stream owns (changing or removing it brings back only ground nobody changed since), what is refused before
// anything changes, undo, saving and replaying.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, WET_DEPTH } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { bedDepth, cutStream, STREAM_SAMPLES_MAX } = await import('../js/streams.js');

const S = 0.625;
/** A 4-tile area sloping down to the east, 10 m at x = 0, 0.1 m lower each metre; `f(x, y)` instead when given. */
const slope = (f = x => 10 - 0.1 * x, tiles = 4) => {
    const a = Area.create('st', tiles, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const h = (a, x, y) => a.heights[k(a, x, y)];
const json = a => JSON.stringify(a.toJSON());
/** A straight stream west to east along y = 20. */
const across = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    anchors: [
        { x: 5, y: 20 },
        { x: 35, y: 20 },
    ],
    width: 5,
    depth: 1,
    ...more,
});
const lower = (x, y, r = 2) => ({ type: 'stroke', tool: 'lower', radius: r, strength: 1, points: [{ x, y, dt: 0.2 }] });

test('a dry stream cuts a parabolic bed into the ground at each sample, nothing past its banks, the ground only going down', () => {
    const a = slope(),
        was = a.heights.slice();
    const r = applyCommand(a, across());
    assert.equal(r.curve, 1);
    assert.ok(r.rect);
    for (const [x, d] of [
        [10, 0],
        [20, 1.25],
        [30, 2.5],
    ]) {
        const g = was[k(a, x, 20 + d)];
        assert.ok(Math.abs(h(a, x, 20 + d) - (g - bedDepth(d, 5, 1))) < 1e-5, `x ${x}, ${d} m off the line`);
    }
    assert.ok(Math.abs(h(a, 20, 20) - (was[k(a, 20, 20)] - 1)) < 1e-5, 'its depth at the line');
    assert.equal(h(a, 20, 20 + 3.125), was[k(a, 20, 23.125)], 'past the bank');
    assert.equal(h(a, 2, 20), was[k(a, 2, 20)], 'before its start');
    for (let n = 0; n < was.length; n++) assert.ok(a.heights[n] <= was[n]);
    assert.equal(a.water.length, 0, 'a dry bed makes no water');
    const c = a.curves[0];
    assert.deepEqual(
        { id: c.id, featureKind: c.featureKind, width: c.width, depth: c.depth, water: c.water, level: c.level },
        { id: 1, featureKind: 'stream', width: 5, depth: 1, water: [], level: undefined },
    );
    assert.ok(c.bed.length > 200 && c.bed.every(([n, under, owned]) => owned === a.heights[n] && under === was[n]));
});

test('a stream with a level is cut below it as a canal and holds water at that level only in its bed', () => {
    // A valley along y = 20 running down to the east, its sides rising 0.5 m a metre.
    const a = slope((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
    const r = applyCommand(a, across({ level: 4, depth: 0.6, width: 3 }));
    assert.ok(r.wet, 'its water shows');
    const c = a.curves[0];
    assert.equal(c.level, 4);
    assert.ok(c.water.length >= 3, 'a body for each tile it crosses');
    // Each body is held to a rectangle within one tile.
    for (const b of a.water) {
        const [i0, j0, i1, j1] = b.bounds;
        assert.equal(Math.floor(i0 / 16), Math.floor(i1 / 16));
        assert.equal(Math.floor(j0 / 16), Math.floor(j1 / 16));
        assert.equal(b.level, c.level);
    }
    // Water over exactly the bed's samples under the level (the shallows dry), none outside it.
    const bed = new Map(c.bed.map(([n, , owned]) => [n, owned]));
    for (let n = 0; n < a.heights.length; n++) {
        const l = a.waterLevel[n],
            owned = bed.get(n);
        if (owned !== undefined && c.level - owned >= WET_DEPTH) assert.equal(l, c.level, `sample ${n} wet`);
        else if (owned === undefined) assert.ok(Number.isNaN(l), `sample ${n} outside the bed dry`);
    }
    // Cut to the level less the depth where the ground was higher; never raised where it was lower.
    for (const [, under, owned] of c.bed) assert.ok(owned <= under && owned >= Math.min(under, c.level - 0.6) - 1e-5);
    assert.ok(Math.abs(h(a, 10, 20) - (c.level - 0.6)) < 1e-5, 'upstream, cut to the level');
});

test("a stream is refused, changing nothing and taking no undo step, where it can't be made", () => {
    const valley = () => slope((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
    const refused = (a, cmd, why) => {
        applyCommand(a, lower(30, 30));
        applyCommand(a, { type: 'undo' });
        const before = json(a),
            steps = a.undoStack.length;
        assert.throws(() => applyCommand(a, cmd), why);
        assert.equal(json(a), before, 'nothing changed');
        assert.equal(a.undoStack.length, steps, 'no step');
        assert.equal(a.redoStack.length, 1, 'Redo kept');
    };
    refused(valley(), across({ width: 1 }), /1.25 to 30 m wide/);
    refused(valley(), across({ depth: 11 }), /0.25 to 10 m deep/);
    refused(valley(), across({ anchors: [{ x: 5, y: 20 }] }), /anchors/);
    refused(
        valley(),
        across({
            anchors: [
                { x: 5, y: 20 },
                { x: 5, y: 20 },
            ],
        }),
        /two different points/,
    );
    refused(valley(), across({ featureKind: 'river' }), /no such curve/);
    refused(valley(), across({ id: 7 }), /no stream 7/);
    // Water over the valley's sides: it would spill.
    refused(valley(), across({ level: 7, width: 3 }), /spill/);
    // Water too low to show anywhere.
    refused(valley(), across({ level: -20, width: 3 }), /canyon/);
    // Water running off a canvas's edge: it has no band to run on into (in an area it runs on out: streamedge.test.js).
    const canvas = valley();
    canvas.band = null;
    refused(
        canvas,
        across({
            level: 4,
            width: 3,
            anchors: [
                { x: 5, y: 20 },
                { x: 40, y: 20 },
            ],
        }),
        /edge/,
    );
    // Too big.
    refused(
        slope(undefined, 8),
        across({
            width: 30,
            anchors: [
                { x: 0, y: 0 },
                { x: 80, y: 80 },
                { x: 0, y: 80 },
                { x: 80, y: 0 },
            ],
        }),
        /shorter pieces/,
    );
    // Across a chasm.
    const c = valley();
    applyCommand(c, { type: 'stroke', tool: 'chasm', radius: 2, fill: false, points: [{ x: 20, y: 20 }] });
    refused(c, across(), /chasm/);
    // (into a pond, or through another stream: they join, joins.test.js)
    // A coast in a cave: it runs into the land round the area, and a cave has none.
    const cave = Area.create('cv', 4, 'cave', 0);
    assert.throws(
        () =>
            applyCommand(cave, {
                ...across(),
                shape: 'coast',
                anchors: [
                    { x: 20, y: 0 },
                    { x: 20, y: 40 },
                ],
                sea: 'east',
            }),
        /a cave has none/,
    );
    assert.ok(STREAM_SAMPLES_MAX >= 12000);
});

test('in a cave, a stream or a lake is cut into the floor, holds water there and leaves the rock as it was', () => {
    for (const shape of [null, 'lake']) {
        const a = Area.create('cv', 4, 'cave', 0);
        applyCommand(a, { type: 'room', from: { x: 4, y: 12 }, to: { x: 24, y: 28 }, texture: 'woodOld' });
        const floor = h(a, 14, 20),
            rock = a.heights.map((_, k) => a.void(k % a.nx, Math.floor(k / a.nx))),
            was = a.heights.slice();
        // (running from the room on into the rock, the lake's square half in it)
        const spec = shape
            ? {
                  type: 'curve',
                  featureKind: 'stream',
                  shape,
                  anchors: [
                      { x: 10, y: 15 },
                      { x: 34, y: 15 },
                      { x: 34, y: 25 },
                      { x: 10, y: 25 },
                  ],
                  depth: 1,
                  bank: 2,
                  level: floor - 0.1,
              }
            : across({
                  anchors: [
                      { x: 8, y: 20 },
                      { x: 36, y: 20 },
                  ],
                  width: 3,
                  depth: 0.6,
                  level: floor - 0.1,
              });
        applyCommand(a, spec);
        assert.ok(h(a, 14, 20) < floor - 0.5, `${shape ?? 'stream'}: its bed cut into the floor`);
        assert.equal(a.waterLevel[k(a, 14, 20)], Math.fround(floor - 0.1));
        for (let k = 0; k < was.length; k++) if (rock[k]) assert.equal(a.heights[k], was[k], `${shape ?? 'stream'}: rock at ${k} kept`);
    }
});

test('changing a stream brings back the ground it left, but not ground changed by hand since; nor is a new bed cut there', () => {
    const a = slope(),
        was = a.heights.slice();
    applyCommand(a, across());
    // The builder lowers the bed at x = 30.
    applyCommand(a, lower(30, 20, 1));
    const dug = h(a, 30, 20);
    assert.ok(dug < was[k(a, 30, 20)] - 1.01);
    assert.ok(
        a.curves[0].bed.some(e => e[3] === 0),
        'the samples changed by hand are the builder’s',
    );
    // Moved north at its west end only: refused while its new bed would lie over the dug samples.
    assert.throws(
        () =>
            applyCommand(
                a,
                across({
                    id: 1,
                    anchors: [
                        { x: 5, y: 26 },
                        { x: 35, y: 20 },
                    ],
                }),
            ),
        /changed by hand/,
    );
    // Moved well north: its old bed comes back, the dug samples stay dug.
    const r = applyCommand(
        a,
        across({
            id: 1,
            anchors: [
                { x: 5, y: 30 },
                { x: 35, y: 30 },
            ],
        }),
    );
    assert.equal(r.curve, 1);
    assert.equal(a.curves.length, 1);
    assert.equal(h(a, 10, 20), was[k(a, 10, 20)], 'old bed back');
    assert.equal(h(a, 30, 20), dug, 'dug by hand: kept');
    assert.ok(Math.abs(h(a, 20, 30) - (was[k(a, 20, 30)] - 1)) < 1e-5, 'cut anew');
    // Undo puts it back where it was, Redo moves it again.
    applyCommand(a, { type: 'undo' });
    assert.ok(Math.abs(h(a, 10, 20) - (was[k(a, 10, 20)] - 1)) < 1e-5);
    assert.equal(h(a, 20, 30), was[k(a, 20, 30)]);
    applyCommand(a, { type: 'redo' });
    assert.equal(h(a, 10, 20), was[k(a, 10, 20)]);
    // Removed: all its ground back.
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.curves.length, 0);
    for (let n = 0; n < was.length; n++) if (n !== k(a, 30, 20) && a.heights[n] !== was[n]) assert.ok(Math.abs(n % a.nx) * S > 27);
    assert.equal(h(a, 20, 30), was[k(a, 20, 30)]);
});

test("a stream's water goes with it; the Water tool leaves it alone", () => {
    const a = slope((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
    applyCommand(a, { type: 'waterAdd', i: Math.round(30 / S), j: Math.round(5 / S), level: 9 });
    const pond = a.water[0];
    applyCommand(a, across({ level: 4, depth: 0.6, width: 3 }));
    const body = a.water.findIndex(b => b !== pond);
    assert.throws(() => applyCommand(a, { type: 'waterLevel', body, level: 9 }), /stream's/);
    assert.throws(() => applyCommand(a, { type: 'waterDrain', body }), /stream's/);
    applyCommand(a, { type: 'waterLevel', body: 0, level: 8 });
    // Dry now: its water gone, the pond kept.
    applyCommand(a, across({ id: 1, depth: 0.6, width: 3 }));
    assert.deepEqual(
        a.water.map(b => b.id),
        [pond.id],
    );
    assert.deepEqual(a.curves[0].water, []);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.deepEqual(
        a.water.map(b => b.id),
        [pond.id],
    );
});

test('streams save and open with the area, and the same commands make the same area; an area without any saves as before', () => {
    const a = slope();
    assert.equal('curves' in a.toJSON(), false);
    assert.equal('nextCurveId' in a.toJSON(), false);
    const b = slope();
    const cmds = [
        across(),
        lower(30, 20, 1),
        across({
            anchors: [
                { x: 5, y: 32 },
                { x: 20, y: 36 },
                { x: 35, y: 32 },
            ],
            level: 4,
            depth: 2,
        }),
        across({
            id: 1,
            anchors: [
                { x: 5, y: 10 },
                { x: 35, y: 12 },
            ],
        }),
        { type: 'undo' },
        { type: 'curveRemove', id: 2 },
        { type: 'undo' },
    ];
    for (const c of cmds) {
        try {
            applyCommand(a, c);
        } catch (e) {
            assert.fail(`${c.type}: ${e.message}`);
        }
        applyCommand(b, c);
    }
    assert.equal(json(a), json(b));
    assert.equal(a.curves.length, 2);
    const o = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(o), json(a));
    assert.deepEqual(o.curves, a.curves);
    assert.equal(o.nextCurveId, 3);
    // A damaged record isn't taken; the others are, and the open says so.
    const bad = JSON.parse(json(a));
    bad.curves[0].bed[0][0] = -1;
    const opened = Area.fromJSON(bad);
    assert.deepEqual(opened.curves, a.curves.slice(1));
    assert.match(opened.openNotes[0], /^1 of its Draw curves couldn't be read/);
});

test("a live session's undo of a stream gives the area back, and its redo the stream again", async () => {
    const { startCommand, endCommand, changeOf } = await import('../js/commands.js');
    const { flip } = await import('../js/revert.js');
    const content = a => JSON.stringify({ ...a.toJSON(), nextCurveId: 0 });
    for (const cmd of [across(), across({ level: 4, depth: 0.6, width: 3 })]) {
        const a = slope((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
        const before = content(a);
        const run = startCommand(a, cmd);
        endCommand(a, run);
        const c = JSON.parse(JSON.stringify(changeOf(a, run)));
        const after = content(a);
        applyCommand(a, { type: 'revert', ...c });
        assert.equal(content(a), before, 'undone');
        applyCommand(a, { type: 'revert', ...flip(c) });
        assert.equal(content(a), after, 'redone');
    }
});

test('a road and a stream cross: the road owns the paint, the stream the heights, and each goes without the other', () => {
    const a = slope(),
        was = a.heights.slice(),
        grass = a.materials[k(a, 20, 20)];
    const road = {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20, y: 5 },
            { x: 20, y: 35 },
        ],
        width: 4,
        texture: 'dirt',
    };
    applyCommand(a, across());
    applyCommand(a, road);
    applyCommand(a, { type: 'stroke', tool: 'paint', radius: 2, strength: 1, texture: 'sand', softness: 0, points: [{ x: 30, y: 20 }] });
    assert.equal(a.textureAt(20, 20), 'dirt');
    assert.ok(h(a, 20, 20) < was[k(a, 20, 20)] - 0.99);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(h(a, 20, 20), was[k(a, 20, 20)], 'the stream gone: its ground back');
    assert.equal(a.textureAt(20, 20), 'dirt', 'the road stays');
    applyCommand(a, across());
    assert.throws(() => applyCommand(a, { ...road, id: 3, featureKind: 'road' }), /no road 3/);
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.equal(a.materials[k(a, 20, 10)], grass, 'the road gone: its paint back');
    assert.ok(h(a, 20, 20) < was[k(a, 20, 20)] - 0.99, 'the stream stays');
    const o = Area.fromJSON(JSON.parse(json(a)));
    assert.deepEqual(o.curves, a.curves);
});

// --- Bed paint ---------------------------------------------------------------------------------------------------------------

const ground = a => JSON.stringify([Array.from(a.materials), Array.from(a.blend)]);
const sandRock = {
    textures: [
        { id: 'sand', weight: 1 },
        { id: 'rock', weight: 1 },
    ],
    patch: 2,
    soft: false,
    seed: 3,
};
/** A valley along y = 20 running down to the east, its sides rising 0.5 m a metre: a wet stream at 4 m keeps to its bed. */
const valley = () => slope((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
const wet = (more = {}) => across({ level: 4, depth: 0.6, width: 3, ...more });

test('a stream paints its bed only when given a texture or a mix, dry or wet, cutting the same bed as without', () => {
    for (const [make, base] of [
        [slope, across],
        [valley, wet],
    ]) {
        const plain = make(),
            painted = make(),
            mixed = make(),
            clean = ground(plain);
        applyCommand(plain, base());
        assert.equal(ground(plain), clean, 'no paint by default');
        assert.equal(plain.curves[0].runs, undefined);
        applyCommand(painted, base({ texture: 'sand' }));
        applyCommand(mixed, base({ mix: sandRock }));
        // (the paint is the bed's own: its heights and water are as the unpainted stream's)
        for (const b of [painted, mixed]) {
            assert.deepEqual(Array.from(b.heights), Array.from(plain.heights));
            assert.deepEqual(b.water, plain.water);
        }
        const w = plain.curves[0].width;
        for (const x of [10, 20, 30]) {
            assert.equal(painted.textureAt(x, 20), 'sand', `on its line at x ${x}`);
            assert.equal(painted.textureAt(x, 20 + w / 2 - 0.3), 'sand', 'to its banks');
            assert.notEqual(painted.textureAt(x, 20 + w / 2 + 0.7), 'sand', 'not past them');
        }
        const on = [6, 9, 12, 15, 18, 21, 24, 27, 30, 33].map(x => mixed.textureAt(x, 20));
        assert.ok(on.includes('sand') && on.includes('rock') && on.every(t => t === 'sand' || t === 'rock'), on.join());
        assert.equal(painted.curves[0].texture, 'sand');
        assert.ok(painted.curves[0].runs.length > 0);
        applyCommand(painted, { type: 'curveRemove', id: 1 });
        applyCommand(mixed, { type: 'curveRemove', id: 1 });
        assert.equal(ground(painted), clean, 'removed: its paint is gone');
        assert.equal(ground(mixed), clean);
    }
});

test("a stream's bed paint moves with it, comes off with No paint, and its soft edge comes off as cleanly", () => {
    const a = slope(),
        clean = ground(a);
    applyCommand(a, across({ texture: 'sand', fade: 1 }));
    const c = a.curves[0];
    assert.equal(c.fade, 1);
    // Soft: its edge a share of sand over the grass, its core pinned sand.
    const edge = k(a, 20, 22.5 - 0.625),
        core = k(a, 20, 20);
    assert.ok(a.blend[edge] >= 256 && a.blend[edge] >>> 8 < 255, 'a soft edge');
    assert.equal(a.textureAt(20, 20), 'sand');
    assert.equal(a.blend[core] >>> 8, 255, 'its core pinned');
    applyCommand(
        a,
        across({
            id: 1,
            texture: 'sand',
            anchors: [
                { x: 5, y: 10 },
                { x: 35, y: 10 },
            ],
        }),
    );
    assert.notEqual(a.textureAt(20, 20), 'sand', 'moved: the old bed has its ground back');
    assert.equal(a.textureAt(20, 10), 'sand');
    assert.equal(a.curves[0].fade, undefined, 'a hard edge again');
    applyCommand(
        a,
        across({
            id: 1,
            anchors: [
                { x: 5, y: 10 },
                { x: 35, y: 10 },
            ],
        }),
    );
    assert.equal(ground(a), clean, 'No paint: its paint all gone');
    assert.equal(a.curves[0].runs, undefined);
});

test("paint laid over a stream's bed, the same texture too, is the builder's when it moves or goes", () => {
    const a = slope();
    const grass = a.textureAt(20, 20);
    applyCommand(a, across({ texture: 'sand' }));
    applyCommand(a, { type: 'stroke', tool: 'paint', radius: 1.5, strength: 1, texture: 'sand', softness: 0, points: [{ x: 10, y: 20 }] });
    applyCommand(a, {
        type: 'shapePaint',
        texture: 'rock',
        fade: 0,
        points: [
            { x: 26, y: 17 },
            { x: 30, y: 17 },
            { x: 30, y: 23 },
            { x: 26, y: 23 },
        ],
    });
    applyCommand(
        a,
        across({
            id: 1,
            texture: 'dirt',
            anchors: [
                { x: 5, y: 10 },
                { x: 35, y: 10 },
            ],
        }),
    );
    assert.equal(a.textureAt(10, 20), 'sand', 'brushed the same texture: kept');
    assert.equal(a.textureAt(28, 20), 'rock', 'filled: kept');
    assert.equal(a.textureAt(20, 20), grass, 'the rest of the old bed: its ground back');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.textureAt(10, 20), 'sand');
    assert.equal(a.textureAt(20, 10), grass);
});

test('a road over a painted stream: each lifts to what lay under it, and Ctrl+Z puts paint and bed back', async () => {
    const { startCommand, endCommand, changeOf } = await import('../js/commands.js');
    const { flip } = await import('../js/revert.js');
    const a = valley(),
        clean = ground(a),
        grass = a.textureAt(20, 10);
    const road = {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20, y: 5 },
            { x: 20, y: 35 },
        ],
        width: 2,
        texture: 'dirt',
    };
    applyCommand(a, wet({ mix: sandRock, fade: 0.5 }));
    const stream = ground(a);
    applyCommand(a, road);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.textureAt(20, 20), 'dirt', 'the road over the stream stays');
    assert.ok(['sand', 'rock'].includes(a.textureAt(25, 20)) === false, 'the rest of the bed: its ground back');
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.equal(ground(a), clean);
    assert.equal(a.textureAt(20, 10), grass);
    // Undone and redone in a live session, paint and all.
    const b = valley(),
        content = x => JSON.stringify({ ...x.toJSON(), nextCurveId: 0 });
    const before = content(b);
    const run = startCommand(b, wet({ texture: 'sand', fade: 0.5 }));
    endCommand(b, run);
    const ch = JSON.parse(JSON.stringify(changeOf(b, run)));
    const after = content(b);
    applyCommand(b, { type: 'revert', ...ch });
    assert.equal(content(b), before, 'undone');
    applyCommand(b, { type: 'revert', ...flip(ch) });
    assert.equal(content(b), after, 'redone');
    applyCommand(b, { type: 'undo' });
    assert.equal(content(b), before, 'Ctrl+Z');
    assert.notEqual(stream, clean);
});

test('a painted stream saves and opens again; a stream or road saved before bed paint opens unchanged', () => {
    const a = valley();
    applyCommand(a, wet({ texture: 'sand', fade: 1 }));
    applyCommand(
        a,
        across({
            mix: sandRock,
            anchors: [
                { x: 5, y: 34 },
                { x: 35, y: 34 },
            ],
        }),
    );
    const o = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(o), json(a));
    assert.deepEqual(o.curves, a.curves);
    applyCommand(o, { type: 'curveRemove', id: 1 });
    assert.notEqual(o.textureAt(20, 20), 'sand');
    // Saved before: a stream with no paint fields, and a road's five-number runs.
    const old = valley();
    applyCommand(old, wet());
    applyCommand(old, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 5, y: 34 },
            { x: 35, y: 34 },
        ],
        width: 3,
        texture: 'dirt',
    });
    const text = json(old);
    assert.ok(!text.includes('"fade"') && !text.includes('"mix"'));
    const back = Area.fromJSON(JSON.parse(text));
    assert.equal(json(back), text);
    assert.ok(back.curves[1].runs.every(r => r.length === 5));
    // A damaged one isn't taken, the rest are: paint runs without paint, or a bad soft edge.
    for (const spoil of [c => (c.runs = [[1, 2, 0, 0, 0]]), c => (c.fade = -1)]) {
        const bad = JSON.parse(text);
        spoil(bad.curves[0]);
        assert.deepEqual(Area.fromJSON(bad).curves, back.curves.slice(1));
    }
});

test("a stream's paint is refused when it can't be laid, changing nothing", () => {
    const a = slope(),
        before = json(a);
    assert.throws(() => applyCommand(a, across({ texture: '' })), /texture or a mix/);
    assert.throws(() => applyCommand(a, across({ mix: { ...sandRock, textures: [] } })), /texture or a mix/);
    assert.throws(() => applyCommand(a, across({ texture: 'sand', fade: 3 })), /soft edge/);
    assert.equal(json(a), before);
    a.palette.push(...Array.from({ length: 255 - a.palette.length }, (_, n) => `t${n}`));
    const full = json(a);
    assert.throws(() => applyCommand(a, across({ texture: 'sand' })), /no room/);
    assert.equal(json(a), full);
});

test("a wet stream's banks slope from its water up to the ground, owned and given back as its bed is", async () => {
    const { BANK_SLOPE } = await import('../js/streams.js');
    const a = valley(),
        was = a.heights.slice();
    applyCommand(a, wet());
    const r = 1.5;
    for (const x of [8, 12, 20]) {
        let last = h(a, x, 20);
        for (let j = Math.round(20 / S) + 1; j * S < 30; j++) {
            const y = j * S,
                d = y - 20;
            if (d <= r) {
                last = h(a, x, y);
                continue;
            }
            const want = Math.min(was[k(a, x, y)], Math.fround(4 + (d - r) * BANK_SLOPE));
            assert.ok(Math.abs(h(a, x, y) - want) < 1e-5, `x ${x}, y ${y}: ${h(a, x, y)} not ${want}`);
            assert.ok(h(a, x, y) - last <= BANK_SLOPE * S + 1e-4, `no wall at x ${x}, y ${y}`);
            last = h(a, x, y);
        }
        assert.equal(h(a, x, 29), was[k(a, x, 29)], 'past where the bank meets the ground: untouched');
    }
    // The bank is the stream's: a sample of it changed by hand is the builder's, left as they made it when the stream is cut
    // anew or removed; the rest comes back.
    const cut = a.heights.slice();
    applyCommand(a, lower(12, 23.2, 0.6));
    const mine = [];
    for (let n = 0; n < cut.length; n++) if (a.heights[n] !== cut[n]) mine.push([n, a.heights[n]]);
    assert.ok(
        mine.some(([n]) => Math.abs(Math.floor(n / a.nx) * S - 20) > r + 0.1),
        'the brush changed the bank',
    );
    applyCommand(a, wet({ id: 1 }));
    for (const [n, v] of mine) assert.equal(a.heights[n], v);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    const hand = new Set(mine.map(([n]) => n));
    for (let n = 0; n < was.length; n++) assert.equal(a.heights[n], hand.has(n) ? mine.find(m => m[0] === n)[1] : was[n], `sample ${n}`);
    // A dry stream has no banks past its width.
    const d = valley();
    applyCommand(d, across({ width: 3, depth: 0.6 }));
    assert.equal(h(d, 12, 20 + r + S), was[k(d, 12, 20 + r + S)]);
    applyCommand(d, { type: 'curveRemove', id: 1 });
    assert.deepEqual(Array.from(d.heights), Array.from(was));
});

test("a dry stream across a hillside eases its uphill bank: it leaves no walkable ground unwalkable; one saved before doesn't", () => {
    // (0.9 m a metre up to the north: walkable, but the bed's own 45 degrees at its bank added to it is not)
    const blocked = a => {
        let n = 0;
        for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (!a.walkable(i, j)) n++;
        return n;
    };
    const hill = () => slope((_x, y) => 5 + 0.9 * y);
    assert.equal(blocked(hill()), 0);
    const a = hill(),
        was = a.heights.slice();
    applyCommand(a, across({ width: 4 }));
    assert.equal(a.curves[0].walk, true, 'a stream drawn now eases its banks');
    assert.equal(blocked(a), 0);
    assert.ok(was[k(a, 20, 20)] - h(a, 20, 20) > 0.5, `still a bed at its line (${was[k(a, 20, 20)] - h(a, 20, 20)} m)`);
    for (let n = 0; n < a.heights.length; n++) assert.ok(a.heights[n] <= was[n], 'the ground only goes down');
    // (cut as before this change: the line through its bank too steep to walk)
    const old = hill();
    cutStream(old, { anchors: across().anchors, width: 4, depth: 1 });
    assert.ok(blocked(old) > 0, 'an older stream, without walk, keeps the bed it was cut with');
    // (a narrow, deep ditch is as steep as its own shape makes it, as on flat ground)
    const ditch = slope(() => 5);
    applyCommand(ditch, across({ width: 2, depth: 2 }));
    const flat = slope(() => 5);
    cutStream(flat, { anchors: across().anchors, width: 2, depth: 2 });
    assert.deepEqual([...ditch.heights], [...flat.heights], 'on flat ground the bed is cut as before');
});

test('a stream with a section at its own level steps down at a cliff: two waters, a lip holding the upper, a groove down the face', () => {
    // A valley along y = 20 with a cliff across it: 10 m west of x = 20, 3 m east of x = 22.
    const cliff = x => (x < 20 ? 10 : x < 22 ? 10 - 3.5 * (x - 20) : 3);
    const a = slope((x, y) => cliff(x) + 0.5 * Math.abs(y - 20));
    const anchors = [
        { x: 5, y: 20 },
        { x: 20, y: 20, section: { level: 2.5 } },
        { x: 35, y: 20 },
    ];
    const r = applyCommand(a, across({ anchors, level: 9.5, depth: 1, width: 3 }));
    assert.ok(r.wet);
    const c = a.curves[0];
    assert.deepEqual(
        [...new Set(a.water.map(b => b.level))].sort((x, y) => x - y),
        [2.5, 9.5],
        'water at both levels',
    );
    assert.equal(a.waterLevel[k(a, 10, 20)], 9.5, 'the upper water above the cliff');
    assert.equal(a.waterLevel[k(a, 30, 20)], 2.5, 'the lower water below it');
    // The lip: the first sample past the step stands over the upper water, so it holds.
    assert.ok(h(a, 20, 20) >= 9.5, `the lip at ${h(a, 20, 20)}`);
    assert.ok(Number.isNaN(a.waterLevel[k(a, 20.625, 20)]) && Number.isNaN(a.waterLevel[k(a, 21.25, 20)]), 'the face dry');
    // Down the face a groove its depth deep, not a canyon to the lower water.
    for (const x of [20.625, 21.25]) assert.ok(Math.abs(h(a, x, 20) - (cliff(x) - 1)) < 1e-4, `groove at ${x}: ${h(a, x, 20)}`);
    // Saved and opened again, unchanged; removed, the ground comes back.
    const b = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(b), json(a));
    applyCommand(a, { type: 'curveRemove', id: c.id });
    assert.equal(a.water.length, 0);
    assert.ok(Math.abs(h(a, 21.25, 20) - cliff(21.25)) < 1e-4);
});

test("a stepped stream is refused where its lower water can't hold back the upper, and a dry stream's section has no level", () => {
    const a = slope((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
    const anchors = level => [
        { x: 5, y: 20 },
        { x: 20, y: 20, section: { level } },
        { x: 35, y: 20 },
    ];
    // (the ground at the step is under the upper water: nothing to hold it)
    assert.throws(() => applyCommand(a, across({ anchors: anchors(3), level: 5.6, depth: 0.6, width: 3 })), /step/);
    assert.throws(() => applyCommand(a, across({ anchors: anchors(3) })), /dry stream's sections/);
    assert.equal(a.curves.length, 0);
});

test('ground changed by hand where two streams overlap is the builder’s in both: kept when the one on top is taken away', () => {
    const a = slope();
    applyCommand(a, across());
    applyCommand(
        a,
        across({
            anchors: [
                { x: 20, y: 5 },
                { x: 20, y: 35 },
            ],
        }),
    );
    const [low, top] = a.curves,
        at = k(a, 20, 20);
    assert.ok(low.bed.some(e => e[0] === at) && top.bed.some(e => e[0] === at), 'both own where they cross');
    applyCommand(a, lower(20, 20, 1));
    const dug = h(a, 20, 20);
    // (another edit, as releaseStreams runs after any)
    applyCommand(a, { type: 'layer', action: 'create', id: 'w', name: 'W' });
    for (const c of a.curves) assert.equal(c.bed.find(e => e[0] === at)?.[3], 0, `stream ${c.id}: the builder’s there`);
    applyCommand(a, { type: 'curveRemove', id: top.id });
    assert.equal(h(a, 20, 20), dug, 'kept when the stream on top goes');
    // (the one under it changed there is refused, as any stream whose bed would lie over the builder's ground: nothing cut)
    assert.throws(() => applyCommand(a, { ...across({ depth: 1.5 }), id: low.id }), /changed by hand/);
    assert.equal(h(a, 20, 20), dug, 'and when the one under it would change');
});
