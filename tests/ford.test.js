// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A levelled road with `ford` (roads.js fordProfile, stack.js, commands.js `curve`): across a stream it dips through it under
// the water instead of standing over it as a causeway, whichever of the two was drawn first; over a dry bed it lies on the bed,
// over a pool at wading depth. Changed, undone and redone, and saved and reloaded at any step, it gives the same area.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { validCurves, FORD_WATER, FORD_RAMP } = await import('../js/roads.js');
const { fingerprint } = await import('../js/share.js');

const S = 0.625;
/** A valley along y = 20 running down to the east, its sides rising 0.5 m a metre (roadstreams.test.js's). */
const valley = (tiles = 4) => {
    const a = Area.create('fd', tiles, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 6 - 0.05 * i * S + 0.5 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const reload = a => Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const grids = a => JSON.stringify([Array.from(a.heights), Array.from(a.materials), Array.from(a.blend), Array.from(a.surfaceLevel)]);
/** As grids, the paint by its textures' names: drawn in another order, the palette numbers them in another order. */
const named = a =>
    JSON.stringify([
        Array.from(a.heights),
        Array.from(a.materials, m => a.palette[m]),
        Array.from(a.blend, b => (b >> 8 ? `${a.palette[b & 255]} ${b >> 8}` : 0)),
        Array.from(a.surfaceLevel),
    ]);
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
const road = (more = {}) => ({
    type: 'curve',
    featureKind: 'road',
    anchors: [
        { x: 20, y: 5 },
        { x: 20, y: 35 },
    ],
    width: 4,
    texture: 'floorCobble',
    fade: 1,
    level: true,
    ford: true,
    ...more,
});
/** Whether every sample along the stream's line from x0 to x1 holds its water at `level`. */
const wetAlong = (a, x0, x1, level = 4) => {
    for (let x = x0; x <= x1; x += S) if (a.surfaceLevel[k(a, x, 20)] !== Math.fround(level)) return false;
    return true;
};

test('a ford dips under the water and the water runs over it, the same whichever is drawn first', () => {
    const a = valley();
    applyCommand(a, stream());
    applyCommand(a, road());
    const b = valley();
    applyCommand(b, road());
    applyCommand(b, stream());
    assert.deepEqual(
        b.curves.map(c => [c.id, c.featureKind]),
        [
            [2, 'stream'],
            [1, 'road'],
        ],
        'the stream drawn later goes under the ford',
    );
    assert.equal(named(a), named(b), 'the same heights, paint and water either way');
    // The road at wading depth under the water, the stream's water running across it.
    const mid = a.heights[k(a, 20, 20)];
    assert.ok(Math.abs(mid - (4 - FORD_WATER)) < 0.01, `the road ${FORD_WATER} m under the water: ${mid}`);
    assert.ok(wetAlong(a, 8, 32), 'the water runs on over the road');
    assert.equal(a.textureAt(20, 20), 'floorCobble', "the road's paint goes on under the water");
    // A causeway, by contrast, dams it.
    const c = valley();
    applyCommand(c, stream());
    applyCommand(c, road({ ford: undefined }));
    assert.ok(c.heights[k(c, 20, 20)] > 5, 'a causeway stands over the water');
    assert.ok(!wetAlong(c, 8, 32), 'and the water stops at it');
    // Its ramps no steeper than 1 in FORD_RAMP where it dips below the causeway's level on dry ground; at the water's edge, where
    // the bank stays at the water, a short step still walked.
    let ramp = 0,
        edge = 0;
    for (let y = 8; y < 32; y += S) {
        const p = k(a, 20, y),
            q = k(a, 20, y + S);
        if (!(a.heights[p] < c.heights[p] - 0.01 && a.heights[q] < c.heights[q] - 0.01)) continue;
        const slope = Math.abs(a.heights[q] - a.heights[p]) / S;
        if (a.surfaceLevel[p] >= 0 || a.surfaceLevel[q] >= 0) edge = Math.max(edge, slope);
        else ramp = Math.max(ramp, slope);
    }
    assert.ok(ramp > 0 && ramp <= 1 / FORD_RAMP + 0.01, `ramps 1 in ${FORD_RAMP}: ${ramp}`);
    assert.ok(edge < 0.5, `the step into the water walked: ${edge}`);
    // Off the bed it never lies below the water, so none runs out along it.
    for (const body of a.water) assert.ok(body.level === Math.fround(4));
});

test('a ford over a dry stream lies on its bed; it holds no water', () => {
    const a = valley();
    applyCommand(a, stream({ level: undefined, depth: 1.5 }));
    const bed = a.heights[k(a, 20, 20)];
    applyCommand(a, road());
    assert.ok(Math.abs(a.heights[k(a, 20, 20)] - bed) < 0.05, `on the bed: ${a.heights[k(a, 20, 20)]} vs ${bed}`);
    assert.ok(a.surfaceLevel.every(Number.isNaN), 'no water');
    const b = valley();
    applyCommand(b, road());
    applyCommand(b, stream({ level: undefined, depth: 1.5 }));
    assert.equal(named(a), named(b), 'the same either way round');
});

test("the water over a ford keeps the stream's own outline, and the bed beside it no steep face", () => {
    const alone = valley();
    applyCommand(alone, stream());
    const a = valley();
    applyCommand(a, stream());
    applyCommand(a, road());
    let extra = 0;
    for (let q = 0; q < a.surfaceLevel.length; q++) if (a.surfaceLevel[q] >= 0 && !(alone.surfaceLevel[q] >= 0)) extra++;
    assert.equal(extra, 0, 'no water where the stream alone had none: the banks beside the dip stay at the water');
    // Beside the road in a wading bed its sides ease out, not a fill face (whose steep side showed the bed's paint as a wall).
    let steep = 0;
    for (let y = 18; y <= 22; y += S)
        for (let x = 21; x < 26; x += S) {
            const p = k(a, x, y);
            if (a.surfaceLevel[p] >= 0) steep = Math.max(steep, Math.abs(a.heights[k(a, x + S, y)] - a.heights[p]) / S);
        }
    assert.ok(steep < 0.6, `no face beside it in the bed: ${steep}`);
});

test('the ground a ford keeps above the water stands clear of it, not level with it, so its edge runs on across the road', () => {
    // Square across and slanting across: no dry ground the road lowered lies at the water's level (a film the game draws over).
    for (const s of [
        stream(),
        stream({
            anchors: [
                { x: 5, y: 21.5 },
                { x: 35, y: 18.5 },
            ],
        }),
    ]) {
        const alone = valley();
        applyCommand(alone, s);
        const a = valley();
        applyCommand(a, s);
        applyCommand(a, road());
        let flat = 0;
        for (let q = 0; q < a.heights.length; q++)
            if (!(a.surfaceLevel[q] >= 0) && a.heights[q] < alone.heights[q] && a.heights[q] - 4 < 0.02) flat++;
        assert.equal(flat, 0, `dry samples lowered to the water's level: ${flat}`);
    }
});

test("a stream slanting across a ford: its water's edge runs on across the road, as the stream's own, with no step at it", () => {
    // Where the water's edge crosses each column x of samples (interpolated), coming from `from` towards `to` (y).
    const edge = (a, x, from, to) => {
        const i = Math.round(x / S),
            step = from < to ? 1 : -1;
        for (let j = Math.round(from / S); j !== Math.round(to / S); j += step) {
            const h0 = a.heights[j * a.nx + i],
                h1 = a.heights[(j + step) * a.nx + i];
            if (h0 >= 4 && h1 < 4) return (j + (step * (h0 - 4)) / (h0 - h1)) * S;
        }
        return Number.NaN;
    };
    for (const depth of [0.6, 1]) {
        const s = stream({
            anchors: [
                { x: 5, y: 21.5 },
                { x: 35, y: 18.5 },
            ],
            depth,
        });
        const alone = valley();
        applyCommand(alone, s);
        const a = valley();
        applyCommand(a, s);
        applyCommand(a, road());
        for (const [from, to] of [
            [14, 20],
            [26, 20],
        ]) {
            let prev = null;
            for (let x = 15; x <= 25; x += S) {
                const at = edge(a, x, from, to);
                assert.ok(Math.abs(at - edge(alone, x, from, to)) < 0.3, `x ${x}: the edge at ${at}, the stream's own near`);
                if (prev !== null) assert.ok(Math.abs(at - prev) < 0.3, `x ${x}: a step of ${Math.abs(at - prev)} from the last column`);
                prev = at;
            }
        }
    }
});

test("a dry ford follows its bed's fall along the stream: no lip where the bed meets it", () => {
    const a = valley();
    applyCommand(a, stream({ level: undefined, depth: 1.5 }));
    applyCommand(a, road());
    let lip = 0;
    for (let x = 15; x < 25; x += S) lip = Math.max(lip, Math.abs(a.heights[k(a, x + S, 20)] - a.heights[k(a, x, 20)]));
    // The valley falls 0.03 m a sample along the stream: a level road across it stood 0.125 m proud of the bed below it.
    assert.ok(lip < 0.06, `the bed runs on over the road along the stream: steepest step ${lip}`);
});

test("a causeway's faces in the bed take the road's paint, follow the stream when it moves, and give the bed's back", () => {
    const fresh = (...cmds) => {
        const v = valley();
        for (const c of cmds) applyCommand(v, c);
        return v;
    };
    const alone = fresh(stream()),
        a = fresh(stream(), road({ ford: undefined })),
        bed = new Set(a.curves[0].bed.map(e => e[0]));
    let faces = 0;
    for (const q of bed) {
        // (past its width: within it, its soft edge blends over the bed as anywhere)
        if (!(a.heights[q] > alone.heights[q] + 0.05) || Math.abs((q % a.nx) * S - 20) <= 2) continue;
        assert.equal(a.palette[a.materials[q]], 'floorCobble', `sample ${q}, raised in the bed: the road's paint`);
        faces++;
    }
    assert.ok(faces > 10, `faces past the road's width painted: ${faces}`);
    // Moved under it, the faces are where the stream now is, as if drawn so; the road removed, the bed's paint is back.
    const across = [
        { x: 8, y: 21.5 },
        { x: 34, y: 19 },
    ];
    applyCommand(a, stream({ id: 1, anchors: across }));
    assert.equal(named(a), named(fresh(stream({ anchors: across }), road({ ford: undefined }))));
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.equal(named(a), named(fresh(stream({ anchors: across }))));
    // A ford's sides ease in a wading bed: no faces, so the bed beside it keeps its own paint.
    const f = fresh(stream(), road());
    assert.equal(f.textureAt(23.5, 20), 'sand');
});

test("a stream bending across a causeway keeps its water to the faces' foot on both sides (the in-game check's R2)", () => {
    const a = valley();
    applyCommand(
        a,
        stream({
            anchors: [
                { x: 5, y: 19 },
                { x: 18, y: 19.5 },
                { x: 35, y: 22 },
            ],
            depth: 1,
            level: 4,
        }),
    );
    applyCommand(a, road({ ford: undefined }));
    // Every sample of its bed under its level holds water: none cut off dry beside the faces.
    for (const [q] of a.curves[0].bed)
        if (a.heights[q] < Math.fround(4) - 0.01) assert.equal(a.surfaceLevel[q], Math.fround(4), `sample ${q} under the level, wet`);
});

test('a ford over a pool deeper than wading fills it to wading depth under the road only', () => {
    const pool = stream({
        anchors: [
            { x: 5, y: 20 },
            { x: 20, y: 20, section: { width: 6, depth: 2.5, ease: 2 } },
            { x: 35, y: 20 },
        ],
    });
    const a = valley();
    applyCommand(a, pool);
    const deep = a.heights[k(a, 24, 20)];
    assert.ok(4 - deep > 2, `a pool: ${deep}`);
    applyCommand(a, road());
    assert.ok(Math.abs(a.heights[k(a, 20, 20)] - (4 - FORD_WATER)) < 0.01, 'the road at wading depth');
    assert.equal(a.heights[k(a, 28, 20)], deep, 'the pool beside it as deep as it was');
    assert.ok(wetAlong(a, 8, 32), 'the water over it all');
    const b = valley();
    applyCommand(b, road());
    applyCommand(b, pool);
    assert.equal(named(a), named(b), 'the same either way round');
});

test('a ford changed: made a ford, the stream moved under it, undone and redone, each removed', () => {
    const fresh = (...cmds) => {
        const v = valley();
        for (const c of cmds) applyCommand(v, c);
        return v;
    };
    const a = valley();
    applyCommand(a, stream());
    applyCommand(a, road({ ford: undefined }));
    const causeway = fingerprint(a);
    // The causeway made a ford: as if drawn one.
    applyCommand(a, road({ id: 2 }));
    assert.equal(grids(a), grids(fresh(stream(), road())));
    const ford = fingerprint(a);
    // The stream moved along under it, its end now short of the road: the road lies on the ground there again.
    const short = [
        { x: 24, y: 20 },
        { x: 35, y: 20 },
    ];
    applyCommand(a, stream({ id: 1, anchors: short }));
    assert.equal(grids(a), grids(fresh(stream({ anchors: short }), road())));
    // And back across, further along.
    const across = [
        { x: 8, y: 21 },
        { x: 34, y: 19 },
    ];
    applyCommand(a, stream({ id: 1, anchors: across }));
    assert.equal(grids(a), grids(fresh(stream({ anchors: across }), road())));
    const moved = fingerprint(a);
    // Undone back to the causeway, then redone.
    a.undo();
    a.undo();
    assert.equal(fingerprint(a), ford);
    a.undo();
    assert.equal(fingerprint(a), causeway);
    a.redo();
    a.redo();
    a.redo();
    assert.equal(fingerprint(a), moved);
    // Each removed, either way round: the other as if drawn alone, then the valley.
    for (const [first, alone] of [
        [2, stream({ anchors: across })],
        [1, road()],
    ]) {
        const b = reload(a);
        applyCommand(b, { type: 'curveRemove', id: first });
        assert.equal(named(b), named(fresh(alone)), `removed ${first}`);
        applyCommand(b, { type: 'curveRemove', id: 3 - first });
        assert.equal(named(b), named(valley()), `then ${3 - first}`);
    }
});

test('a save and reload after every command, or after any one, gives the same area as none', () => {
    const LOG = [
        stream(),
        road(),
        stream({
            id: 1,
            anchors: [
                { x: 6, y: 20 },
                { x: 20, y: 20, section: { width: 5, depth: 2 } },
                { x: 34, y: 20 },
            ],
        }),
        road({ id: 2, ford: undefined }),
        road({ id: 2, width: 6, mix: { textures: [{ id: 'dirt', weight: 1 }], patch: 2, soft: false, seed: 3 }, texture: undefined }),
        { type: 'stroke', tool: 'raise', radius: 2, strength: 1, points: [{ x: 26, y: 12, dt: 0.3 }] },
        road({
            anchors: [
                { x: 30, y: 6 },
                { x: 31, y: 34 },
            ],
            width: 3,
        }),
        { type: 'curveRemove', id: 1 },
        stream({ level: undefined, depth: 1 }),
    ];
    const prints = [];
    const a = valley();
    for (const cmd of LOG) {
        applyCommand(a, cmd);
        prints.push(fingerprint(a));
        assert.equal(fingerprint(reload(a)), fingerprint(a), `${cmd.type} ${cmd.featureKind ?? cmd.tool}: as its save reads back`);
    }
    assert.equal(new Set(prints).size, prints.length, 'every command changed the area');
    let b = valley();
    for (const [n, cmd] of LOG.entries()) {
        applyCommand(b, cmd);
        assert.equal(fingerprint(b), prints[n], `step ${n}, reloaded after each`);
        b = reload(b);
    }
    for (let at = 0; at < LOG.length - 1; at++) {
        let c = valley();
        for (const [n, cmd] of LOG.entries()) {
            applyCommand(c, cmd);
            if (n === at) c = reload(c);
            if (n > at) assert.equal(fingerprint(c), prints[n], `reloaded after step ${at}: step ${n}`);
        }
    }
});

test('a ford is a levelled road: refused without a level; an old road opens as it was, a saved ford without a level not kept', () => {
    const a = valley();
    applyCommand(a, stream());
    const before = grids(a);
    assert.throws(() => applyCommand(a, road({ level: undefined })), /a ford is a levelled road/);
    assert.throws(() => applyCommand(a, road({ ford: 'yes' })), /ford is true or false/);
    assert.equal(grids(a), before, 'nothing changed');
    applyCommand(a, road({ ford: undefined }));
    const saved = JSON.parse(JSON.stringify(a.toJSON()));
    assert.ok(!('ford' in saved.curves[1]), 'a road without a ford saves as before');
    const n = a.nx * a.ny;
    assert.ok(validCurves(saved.curves, n, a.band ? a.band.nx * a.band.ny : 0));
    for (const bad of [{ ford: true, level: undefined }, { ford: false }, { ford: 1 }]) {
        const c = { ...saved.curves[1], ...bad };
        assert.ok(!validCurves([saved.curves[0], c], n, a.band ? a.band.nx * a.band.ny : 0), JSON.stringify(bad));
    }
});
