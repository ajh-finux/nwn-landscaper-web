// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Turn and Mirror (turn.js): a turned texture is a palette entry of its own, read back from its id, drawn from its
// texture's pixels turned as the export turns its copy, painted, undone and saved as any texture, and counted among the area's
// 255.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { TURN, TURNS, turnedId, turnOf, turnPixels, turnTransform, turnWords } = await import('../js/turn.js');
const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { missingTextures, swapped } = await import('../js/missing.js');
const { TextureLibrary } = await import('../js/textures.js');

test('a turn and a mirror make an id of their own that reads back, and none leaves the id as it is', () => {
    assert.equal(TURN, '~');
    assert.deepEqual(TURNS, [0, 90, 180, 270]);
    assert.equal(turnedId('rootyRoad'), 'rootyRoad');
    assert.equal(turnedId('rootyRoad', 0, false), 'rootyRoad');
    assert.equal(turnedId('rootyRoad', 90), 'rootyRoad~90');
    assert.equal(turnedId('rootyRoad', 0, true), 'rootyRoad~m');
    assert.equal(turnedId('rootyRoad', 270, true), 'rootyRoad~270m');
    assert.equal(turnedId('rootyRoad', 45), 'rootyRoad', 'no free angles');
    for (const d of TURNS)
        for (const m of [false, true]) assert.deepEqual(turnOf(turnedId('rootyRoad', d, m)), { id: 'rootyRoad', degrees: d, mirror: m });
    // An older area's ids, and ids that only look turned, are themselves.
    for (const id of ['grassMedium', 'rootyRoad~45', 'rootyRoad~', '~90', '@import:bay~90', 'rootyRoad~0'])
        assert.deepEqual(turnOf(id), { id, degrees: 0, mirror: false }, id);
    assert.equal(turnWords(0, false), '');
    assert.equal(turnWords(90, true), 'mirrored, turned 90°');
    assert.equal(turnTransform(0, false), '');
    assert.equal(turnTransform(180, true), 'rotate(180deg) scaleX(-1)');
});

/** A 4 by 4 picture (top row first) whose pixel (x, y) has red 10x + y. */
function grid() {
    const px = new Uint8ClampedArray(4 * 4 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) px.set([10 * x + y, 0, 0, 255], (y * 4 + x) * 4);
    return px;
}
const red = (px, x, y) => px[(y * 4 + x) * 4];

test('pixels turn clockwise as seen from above, after their mirror, as the export turns its copy', () => {
    const px = grid();
    assert.deepEqual(turnPixels(px, 4, 0, false), px);
    // North (the top row) goes east: the north-west corner to the north-east, the north-east to the south-east.
    const q = turnPixels(px, 4, 90, false);
    assert.equal(red(q, 3, 0), red(px, 0, 0));
    assert.equal(red(q, 3, 3), red(px, 3, 0));
    const half = turnPixels(px, 4, 180, false);
    assert.equal(red(half, 0, 0), red(px, 3, 3));
    const three = turnPixels(px, 4, 270, false);
    assert.equal(red(three, 0, 3), red(px, 0, 0), 'north goes west');
    // Mirrored: west and east swap; mirrored and turned is the mirror turned.
    const m = turnPixels(px, 4, 0, true);
    assert.equal(red(m, 0, 0), red(px, 3, 0));
    assert.deepEqual(turnPixels(px, 4, 90, true), turnPixels(m, 4, 90, false));
    assert.deepEqual(turnPixels(turnPixels(q, 4, 90, false), 4, 180, false), px, 'four quarter turns');
});

test("the library finds a turned texture's entry, and its layer is its texture's pixels turned", async () => {
    const lib = new TextureLibrary();
    lib.byId = new (Object.getPrototypeOf(lib.byId).constructor)([
        ['rootyRoad', { id: 'rootyRoad', name: 'Rooty road', category: 'Earth' }],
    ]);
    assert.equal(lib.byId.get('rootyRoad~90m').name, 'Rooty road');
    assert.ok(lib.byId.has('rootyRoad~180'));
    assert.ok(!lib.byId.has('sandFine~90'));
    const LAYER = 512;
    const plain = new Uint8ClampedArray(LAYER * LAYER * 4).map((_, k) => k % 251);
    lib.pixels.set('rootyRoad', Promise.resolve(plain));
    assert.deepEqual(await lib.layerPixels('rootyRoad~90m'), turnPixels(plain, LAYER, 90, true));
});

const flat = () => Area.create('tt', 4, 'flat', 5);
const line = (x0, x1, y) => Array.from({ length: 6 }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / 5, y, dt: 0.1 }));
const paint = (texture, y) => ({ type: 'stroke', tool: 'paint', radius: 3, strength: 1, softness: 0, texture, points: line(4, 30, y) });

test('a turned texture paints, undoes, redoes and saves as a texture of its own; an older save reads as before', () => {
    const a = flat();
    applyCommand(a, paint('rootyRoad', 10));
    applyCommand(a, paint('rootyRoad~90', 20));
    applyCommand(a, paint('rootyRoad~90m', 30));
    assert.deepEqual(a.palette.slice(-3), ['rootyRoad', 'rootyRoad~90', 'rootyRoad~90m']);
    assert.equal(a.textureAt(15, 20), 'rootyRoad~90');
    const saved = JSON.parse(JSON.stringify(a.toJSON()));
    const back = Area.fromJSON(saved);
    assert.equal(back.textureAt(15, 30), 'rootyRoad~90m');
    assert.equal(back.textureAt(15, 10), 'rootyRoad');
    a.undo();
    assert.notEqual(a.textureAt(15, 30), 'rootyRoad~90m', 'undone');
    a.redo();
    assert.equal(a.textureAt(15, 30), 'rootyRoad~90m', 'redone');
});

test('each turn counts among the 255 textures, and the 256th is refused', () => {
    const a = flat();
    a.palette = Array.from({ length: 254 }, (_, k) => `t${k}`);
    assert.ok(a.canPaint('rootyRoad~90'));
    applyCommand(a, paint('rootyRoad~90', 10));
    assert.equal(a.palette.length, 255);
    assert.ok(a.canPaint('rootyRoad~90'), 'one it has');
    assert.ok(!a.canPaint('rootyRoad~180'), 'another turn is another texture');
    assert.ok(!a.canPaint('rootyRoad'));
});

test("a missing texture's turns count as it, and a swap keeps each one's turn", () => {
    const palette = ['grassMedium', 'oldRoad', 'oldRoad~90', 'oldRoad~m'];
    const missing = missingTextures(palette, [0, 1, 2, 2, 3], id => id === 'grassMedium');
    assert.deepEqual(missing, [{ id: 'oldRoad', share: 0.8 }]);
    assert.deepEqual(swapped(palette, 'oldRoad', 'rootyRoad'), ['grassMedium', 'rootyRoad', 'rootyRoad~90', 'rootyRoad~m']);
});
