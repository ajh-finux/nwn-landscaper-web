// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Resize canvas (canvas.js resized, roads.js curvesResized, canvassave.js resizeCanvas): everything keeps its place on the
// ground; grown and taken in again, the canvas is as it was; a curve drawn before still puts its ground back after.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const { CanvasArea } = await import('../js/canvas.js');
const { resizeCanvas } = await import('../js/canvassave.js');
const { applyCommand } = await import('../js/commands.js');
const { validCurves } = await import('../js/roads.js');
const { lostText } = await import('../js/canvasresize.js');

const S = 0.625,
    side = (west = 0, east = 0, south = 0, north = 0) => ({ west, east, south, north }),
    k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S),
    grids = a => [a.heights, a.materials, a.blend].map(g => [...g].join()).join('|'),
    line = (...p) => p.map(([x, y]) => ({ x, y }));

/** A canvas of 12 by 12 tiles, its ground different everywhere, with a piece in its middle. */
function canvas() {
    const c = CanvasArea.create('rsz', 12, 'flat', 5);
    for (let n = 0; n < c.heights.length; n++)
        c.heights[n] = 5 + 0.3 * Math.sin((n % c.nx) * 0.05) + 0.2 * Math.cos(Math.floor(n / c.nx) * 0.07);
    c.canvas.pieces = [{ id: 1, name: 'rsz01', x: 4, y: 4, w: 4, h: 4 }];
    c.canvas.pieceNextId = 2;
    c.floodWater();
    return c;
}
const road = (anchors, more = {}) => ({ type: 'curve', featureKind: 'road', anchors, width: 6, texture: 'dirt', level: true, ...more });
const lake = (cx, cy, r, more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    shape: 'lake',
    anchors: line([cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]),
    depth: 2,
    bank: 4,
    level: 4.2,
    ...more,
});

test('everything keeps its place on the ground, and the pieces, lights and lists move with the corner', () => {
    const c = canvas();
    c.objects = [{ id: 1, model: 'tree', x: 5, y: 7, z: 3, bearing: 0, scale: 1, solid: true, baked: true }];
    c.things = [{ id: 1, kind: 'trigger', x: 10, y: 10, bearing: 0, outline: [[8, 8], [12, 8], [12, 12]] }]; // biome-ignore format: a point a line is no clearer
    c.entrances = [{ id: 1, x: 20, y: 20, dir: 0, width: 4, depth: 4, floor: 0 }];
    c.ambience = [{ kind: 'fireflies', x: 15, y: 16, z: 2 }];
    c.lights = Array.from({ length: 144 }, (_, n) => [n % 32, 0]);
    c.canvas.tagPrefix = 'old';
    c.created = 'abc';
    const before = JSON.stringify(c.header()),
        ground = grids(c);
    const { canvas: d, lost } = c.resized(side(3, 5, 2, 0));
    assert.equal(JSON.stringify(c.header()), before, 'the canvas it came from is left as it was');
    assert.equal(grids(c), ground);
    assert.deepEqual([d.tiles, d.tilesY], [20, 14]);
    assert.deepEqual([d.canvas.pieces[0].x, d.canvas.pieces[0].y, d.canvas.pieces[0].w], [7, 6, 4]);
    assert.deepEqual([d.created, d.canvas.tagPrefix, d.canvas.pieceNextId], ['abc', 'old', 2]);
    assert.deepEqual([d.objects[0].x, d.objects[0].y, d.entrances[0].x, d.ambience[0].y], [35, 27, 50, 36]);
    assert.deepEqual(d.things[0].outline[2], [42, 32]);
    assert.deepEqual(d.lights[(2 + 1) * 20 + 3 + 1], [13, 0]);
    for (const [x, y] of [[0, 0], [33.75, 71.25], [120, 120]]) assert.equal(d.heights[k(d, x + 30, y + 20)], c.heights[k(c, x, y)]); // biome-ignore format: as above
    assert.equal(d.heights[k(d, 0, 50)], c.heights[k(c, 0, 30)], 'the edge carried out');
    assert.equal(d.heights[k(d, 200, 0)], c.heights[k(c, 120, 0)]);
    assert.deepEqual(lostText(lost), []);
});

test('grown on every side and taken in again, the canvas is as it was: ground, curves, water', () => {
    const c = canvas();
    // A road running off two edges, a lake, a cliff, a dry stream to the edge.
    applyCommand(c, road(line([0, 30], [60, 34], [120, 28])));
    applyCommand(c, lake(60, 90, 10));
    applyCommand(c, { type: 'curve', featureKind: 'cliff', anchors: line([20, 60], [100, 62]), side: 'left', width: 10, height: 4 });
    applyCommand(c, { type: 'curve', featureKind: 'stream', anchors: line([90, 80], [90, 120]), width: 4, depth: 1 });
    c.floodWater();
    assert.equal(c.curves.length, 4);
    const { canvas: big } = c.resized(side(2, 3, 4, 5));
    assert.equal(big.curves.length, 4);
    assert.ok(validCurves(big.curves, big.nx * big.ny, 0, big.nx));
    const { canvas: back, lost } = big.resized(side(-2, -3, -4, -5));
    assert.deepEqual(lostText(lost), []);
    assert.equal(grids(back), grids(c));
    assert.deepEqual(back.curves, c.curves);
    assert.deepEqual(back.water, c.water);
    assert.deepEqual(back.header(), c.header());
    assert.deepEqual([...back.surfaceLevel], [...c.surfaceLevel]);
    // Its header reads back whole.
    const read = CanvasArea.fromHeader({ header: JSON.parse(JSON.stringify(big.header())), version: 'v', blocks: {} }, {});
    assert.deepEqual(read.curves, big.curves);
});

test('a curve drawn before puts its ground back after, over the room added too', () => {
    for (const cmd of [
        road(line([0, 30], [60, 34], [120, 28])),
        lake(60, 90, 10),
        {
            type: 'curve',
            featureKind: 'stream',
            shape: 'coast',
            anchors: line([100, 0], [96, 60], [100, 120]),
            sea: 'right',
            width: 30,
            bank: 5,
            depth: 3,
            level: 4.2,
        },
    ]) {
        // biome-ignore format: one command a line
        const c = canvas();
        applyCommand(c, cmd);
        for (const s of [side(3, 4, 2, 5), side(0, 3, -2, 0)]) {
            const { canvas: d } = c.resized(s),
                bare = canvas();
            // (the texture the curve brought stays in the palette)
            bare.palette = [...d.palette];
            applyCommand(d, { type: 'curveRemove', id: 1 });
            assert.equal(grids(d), grids(bare.resized(s).canvas), `${cmd.shape ?? cmd.featureKind} ${JSON.stringify(s)}`);
            assert.equal(d.water.length, 0);
        }
    }
});

test("a coast's sea goes on over the room past the edge it reached", () => {
    const c = canvas();
    applyCommand(c, { type: 'curve', featureKind: 'stream', shape: 'coast', anchors: line([100, 0], [96, 60], [100, 120]), sea: 'right', width: 30, bank: 5, depth: 3, level: 4.2 }); // biome-ignore format: one command
    c.floodWater();
    assert.ok(!Number.isNaN(c.surfaceLevel[k(c, 120, 60)]), 'the sea reaches the edge');
    const { canvas: d } = c.resized(side(0, 4, 0, 3));
    for (const [x, y] of [[125, 60], [160, 60], [160, 0], [160, 150]]) assert.ok(Math.abs(d.surfaceLevel[k(d, x, y)] - 4.2) < 1e-5, `${x}, ${y}`); // biome-ignore format: as above
    assert.ok(Number.isNaN(d.surfaceLevel[k(d, 40, 60)]), 'and not the land');
});

test('taking a side in leaves out what lies past it, and says what', () => {
    const c = canvas();
    const at = (id, x, y) => ({ id, model: 'tree', x, y, z: 0, bearing: 0, scale: 1, solid: true, baked: true });
    c.objects = [at(1, 5, 60), at(2, 60, 60), at(3, 10, 60)];
    applyCommand(c, road(line([0, 30], [60, 34], [120, 28])));
    applyCommand(c, lake(60, 14, 10));
    applyCommand(c, road(line([2, 100], [6, 110]), { width: 2 }));
    const { canvas: d, lost } = c.resized(side(-1, 0, -1, 0));
    assert.deepEqual(d.objects.map(o => [o.id, o.x]), [[2, 50], [3, 0]]); // biome-ignore format: as above
    assert.equal(lost.objects, 1);
    assert.deepEqual([lost.gone, lost.letGo], [['road 3'], ['lake 2']]);
    assert.deepEqual(d.curves.map(r => r.id), [1]); // biome-ignore format: as above
    assert.deepEqual(lostText(lost).length, 2);
    // The lake let go of keeps its ground and its water.
    d.floodWater();
    c.floodWater();
    assert.equal(d.heights[k(d, 50, 6)], c.heights[k(c, 60, 16)]);
    assert.equal(d.surfaceLevel[k(d, 50, 6)], c.surfaceLevel[k(c, 60, 16)]);
    assert.ok(d.surfaceLevel[k(d, 50, 6)] > 4);
});

test('water the new edge splits is filled in each part left, and its first keeps the id', () => {
    const c = canvas();
    // A U of water: two arms joined at the south.
    const dig = (x0, x1, y0, y1) => {
        for (let y = y0; y <= y1; y += S) for (let x = x0; x <= x1; x += S) c.heights[k(c, x, y)] = 2;
    };
    dig(20, 30, 5, 60);
    dig(80, 90, 5, 60);
    dig(20, 90, 5, 15);
    c.water = [{ id: 1, i: 72, j: 16, level: 4 }];
    c.floodWater();
    const { canvas: d } = c.resized(side(0, 0, -3, 0));
    assert.deepEqual(d.water.map(w => w.id), [1, 2]); // biome-ignore format: as above
    for (const x of [25, 85]) assert.equal(d.surfaceLevel[k(d, x, 10)], 4);
    assert.ok(Number.isNaN(d.surfaceLevel[k(d, 55, 10)]));
});

test('refused: through a piece, past 128 tiles, under 3, nothing to change, half a tile', () => {
    const c = canvas();
    assert.match(c.whyNotResize(side(-5)), /cut into rsz01/);
    assert.match(c.whyNotResize(side(0, -5)), /cut into rsz01/);
    assert.equal(c.whyNotResize(side(-4, -4, -4, -4)), null);
    assert.match(c.whyNotResize(side(117)), /3 to 128/);
    assert.match(c.whyNotResize(side()), /Nothing to change/);
    assert.match(c.whyNotResize(side(0.5)), /whole number/);
    c.canvas.pieces = [];
    assert.match(c.whyNotResize(side(-10)), /3 to 128/);
    assert.throws(() => c.resized(side(-10)), /3 to 128/);
});

test('the engine is sent the whole canvas and what this tab holds of the old one, flat blocks left out', async () => {
    const c = CanvasArea.create('rsz', 32, 'flat', 5);
    c.heights[10] = 7;
    c.canvas.version = 'h1';
    c.canvas.versions = new Map([['b00_00', 'v1']]);
    let sent = null;
    engine.routes.set('POST /api/canvas-resize', (_u, opts) => {
        sent = JSON.parse(opts.body);
        return [{ saved: 1, version: 'h2', blocks: { b00_00: 'v2' } }];
    });
    const { canvas: d } = c.resized(side(0, 16));
    await resizeCanvas(c, d);
    assert.deepEqual([sent.base, sent.versions, sent.header.tiles, sent.header.tilesY], ['h1', { b00_00: 'v1' }, 48, 32]);
    assert.deepEqual(sent.blocks.map(b => [b.block, b.base]), [['b00_00', 'none']]); // biome-ignore format: as above
    assert.deepEqual([d.canvas.version, d.canvas.versions.get('b00_00'), d.saveBody()], ['h2', 'v2', null]);
    // Refused: the reason, and an engine without the route.
    engine.routes.set('POST /api/canvas-resize', () => [{ error: 'saved from another tab' }, 409]);
    await assert.rejects(resizeCanvas(c, c.resized(side(0, 16)).canvas), /another tab/);
    engine.routes.set('POST /api/canvas-resize', () => [{}, 404]);
    await assert.rejects(resizeCanvas(c, c.resized(side(0, 16)).canvas), /too old/);
});
