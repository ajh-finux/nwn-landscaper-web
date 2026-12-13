// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A tile swap (tilefits.js and its command): the tile's heights, pieces and water replaced and nothing else, one undo step that
// keeps the swap for the engine across undo and redo, a replay making the same area, and the steps round the tiles that fit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, toBase64 } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { importName, pieceOf, stepFrom, tileKey } = await import('../js/tilefits.js');

/** An imported 3 by 3 tile area: the ground picture as palette 0, tile (1, 1)'s fixed part and a tree, a tree of (0, 0), the
 *  builder's own rock on (1, 1), and (1, 1)'s pond. */
function imported0() {
    const a = Area.create('imp', 3, 'flat', 2);
    a.palette = ['@import:imp'];
    a.materials.fill(0);
    const o = (id, model, x, y) => ({ id, model, x, y, z: 2, bearing: 0, scale: 1, solid: true, baked: true });
    a.objects = [
        o(1, '@import:imp:0101', 15, 15),
        o(2, '@import:imp:0101_0', 13, 12),
        o(3, '@import:imp:0000_0', 4, 4),
        o(4, 'rock01', 16, 17),
    ];
    a.nextObjectId = 5;
    a.water = [{ i: 24, j: 24, level: 1.5, bounds: [20, 20, 28, 28], id: 1 }];
    a.floodWater();
    return a;
}
const made = JSON.stringify(imported0().toJSON());
const imported = () => Area.fromJSON(JSON.parse(made));
/** The area as saved, but the id counter (undo leaves it: an id is never given twice). */
const json = a => JSON.stringify({ ...a.toJSON(), nextObjectId: 0 });

/** The engine's answer for tile (1, 1): its 16 by 16 samples at 3 m, one thing, no water. */
function answer() {
    const h = new Float32Array(16 * 16).fill(3);
    return {
        type: 'tileSwap',
        import: 'imp',
        tx: 1,
        ty: 1,
        from: { id: 10, orientation: 0, height: 0 },
        to: { id: 11, orientation: 1, height: 0 },
        rect: { i0: 16, i1: 31, j0: 16, j1: 31 },
        heights: toBase64(new Uint8Array(h.buffer)),
        objects: [{ model: '@import:imp:0101_0', x: 18, y: 14, z: 3, bearing: 0, scale: 1, solid: true, baked: true }],
        water: [],
    };
}

test('a tile’s pieces are its fixed part and the things standing on it, of its own import', () => {
    assert.equal(tileKey(3, 12), '0312');
    assert.ok(pieceOf('@import:imp:0312', 'imp', '0312'));
    assert.ok(pieceOf('@import:imp:0312_4', 'imp', '0312'));
    assert.ok(!pieceOf('@import:imp:03120', 'imp', '0312'));
    assert.ok(!pieceOf('@import:other:0312', 'imp', '0312'));
    assert.equal(importName({ palette: ['grass', '@import:imp'] }), 'imp');
    assert.equal(importName({ palette: ['grass'] }), null);
});

test('a swap replaces the tile’s heights, pieces and water and leaves the rest', () => {
    const a = imported();
    const before = json(a);
    const r = applyCommand(a, answer());
    assert.equal(a.heights[20 * a.nx + 20], 3, 'its ground is the new tile’s');
    assert.equal(a.heights[32 * a.nx + 32], 2, 'its neighbour’s isn’t');
    assert.equal(a.heights[16 * a.nx + 15], 2);
    assert.deepEqual(
        a.objects.map(o => [o.id, o.model]),
        [
            [3, '@import:imp:0000_0'],
            [4, 'rock01'],
            [5, '@import:imp:0101_0'],
        ],
    );
    assert.equal(a.objects.find(o => o.id === 4).z, 3, 'the builder’s rock stands on the new ground');
    assert.deepEqual(a.water, [], 'its pond went with it');
    assert.deepEqual(
        r.added.map(o => o.id),
        [5],
    );
    assert.deepEqual(
        r.removed.map(o => o.id),
        [1, 2],
    );
    assert.ok(a.undo());
    assert.equal(json(a), before, 'one undo takes it back whole');
});

test('undo and redo carry the swap, so the editor can ask the engine for the tile first', () => {
    const a = imported();
    applyCommand(a, answer());
    a.undoStack.at(-1).tileSwap = { import: 'imp', tx: 1, ty: 1, from: answer().from, to: answer().to };
    a.undo();
    assert.equal(a.redoStack.at(-1).tileSwap?.to.id, 11);
    a.redo();
    assert.equal(a.undoStack.at(-1).tileSwap?.from.id, 10);
    assert.equal(a.heights[20 * a.nx + 20], 3);
});

test('a replay of the command makes the same area', () => {
    const a = imported(),
        b = imported();
    applyCommand(a, answer());
    applyCommand(b, JSON.parse(JSON.stringify(answer())));
    assert.equal(JSON.stringify(a.toJSON()), JSON.stringify(b.toJSON()));
});

test('a swap the area can’t take is refused', () => {
    const a = imported();
    assert.throws(() => applyCommand(a, { ...answer(), import: 'other' }), /wasn't imported/);
    assert.throws(() => applyCommand(a, { ...answer(), tx: 3 }), /no such tile/);
    assert.throws(() => applyCommand(a, { ...answer(), rect: { i0: 40, i1: 60, j0: 0, j1: 4 } }), /out of the area/);
    assert.throws(() => applyCommand(a, { ...answer(), heights: toBase64(new Uint8Array(8)) }), /another size/);
});

test('Back and Next go round the tiles that fit', () => {
    const fits = [
        { id: 1, orientation: 0, height: 0 },
        { id: 4, orientation: 2, height: 0 },
        { id: 7, orientation: 0, height: 1 },
    ];
    assert.equal(stepFrom(fits, fits[0], 1).id, 4);
    assert.equal(stepFrom(fits, fits[2], 1).id, 1);
    assert.equal(stepFrom(fits, fits[0], -1).id, 7);
    assert.equal(stepFrom([], fits[0], 1), null);
});
