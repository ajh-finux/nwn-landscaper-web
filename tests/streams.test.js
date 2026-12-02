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
const { bedDepth, STREAM_SAMPLES_MAX } = await import('../js/streams.js');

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
    // Water running off the area's edge.
    refused(
        valley(),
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
    // Into a pond.
    const p = valley();
    applyCommand(p, { type: 'waterAdd', i: Math.round(30 / S), j: Math.round(20 / S), level: 5 });
    assert.ok(p.water.length && !Number.isNaN(p.waterLevel[k(p, 30, 20)]));
    refused(
        p,
        across({
            anchors: [
                { x: 25, y: 10 },
                { x: 25, y: 30 },
            ],
        }),
        /other water/,
    );
    // Dry beside it, but cut so deep it would drain into the bed.
    refused(
        p,
        across({
            anchors: [
                { x: 10, y: 20 },
                { x: 18, y: 20 },
            ],
            depth: 3,
        }),
        /other water/,
    );
    // Through another stream.
    const s = valley();
    applyCommand(s, across());
    refused(
        s,
        across({
            anchors: [
                { x: 20, y: 10 },
                { x: 20, y: 34 },
            ],
        }),
        /crosses stream 1/,
    );
    // Indoors.
    const cave = Area.create('cv', 4, 'cave', 0);
    assert.throws(() => applyCommand(cave, across()), /outdoors/);
    assert.ok(STREAM_SAMPLES_MAX >= 12000);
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
    // A damaged record isn't taken.
    const bad = JSON.parse(json(a));
    bad.curves[0].bed[0][0] = -1;
    assert.deepEqual(Area.fromJSON(bad).curves, []);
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
