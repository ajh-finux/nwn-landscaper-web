// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Copying ground heights and pasting them (groundcopy.js, commands.js groundPaste): a box, circle or lasso holds the samples it
// should; a hill copied and put down turned, mirrored, by its shape over the ground there or exactly, with a soft edge, as one
// undo step that changes only the patch's samples; the objects on it follow the ground; the same command makes the same ground.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, SPACING: S } = await import('../js/area.js');
const { applyCommand, movesGround, editBox } = await import('../js/commands.js');
const { groundShape, copyGround, patchJSON, turned, pastePlan, pasteCorner } = await import('../js/groundcopy.js');

/** A flat area of 4 by 4 tiles at 5 m, 65 samples each way, its heights made by `make(x, y)` when given. */
const fresh = make => {
    const a = Area.create('gc', 4, 'flat', 5);
    a.created = 'test';
    if (make) for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = make(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const at = (a, i, j) => a.heights[j * a.nx + i];
/** A round hill 4 m high at (10, 10), 6 m out, on ground `base(x, y)` (5 m by default). */
const hill = (x, y, base = () => 5) => base(x, y) + Math.max(0, 4 * (1 - Math.hypot(x - 10, y - 10) / 6));
const box = (x0, y0, x1, y1) => ({
    kind: 'box',
    points: [
        { x: x0, y: y0 },
        { x: x1, y: y1 },
    ],
});

test('a box, a circle and a lasso hold the samples inside them', () => {
    const a = fresh();
    const b = groundShape(a, box(1, 1, 4, 3));
    // (samples at 1.25..3.75 east and 1.25..2.5 north)
    assert.deepEqual([b.i0, b.j0, b.w, b.h], [2, 2, 5, 3]);
    assert.ok(b.mask.every(m => m === 1));
    const c = groundShape(a, {
        kind: 'circle',
        points: [
            { x: 10, y: 10 },
            { x: 12.5, y: 10 },
        ],
    });
    assert.deepEqual([c.i0, c.j0, c.w, c.h], [12, 12, 9, 9]);
    assert.equal(c.mask[0], 0, 'a circle leaves its box corners out');
    assert.equal(c.mask[4 * 9 + 4], 1, 'and holds its middle');
    const l = groundShape(a, {
        kind: 'lasso',
        points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 0, y: 10 },
        ],
    });
    // (a triangle: about half its box)
    const n = l.mask.reduce((s, m) => s + m, 0);
    assert.ok(n > 0.4 * l.w * l.h && n < 0.65 * l.w * l.h, `${n} of ${l.w * l.h}`);
    assert.equal(groundShape(a, box(1, 1, 1.2, 1.2)), null, 'a click holds no patch');
    assert.equal(groundShape(a, box(-10, -10, -5, -5)), null, 'off the area');
});

test('a turn and a mirror move each sample where a quarter turn anticlockwise puts it', () => {
    // 3 wide, 2 high: 0 1 2 along the south row, 3 4 5 along the north.
    const p = { w: 3, h: 2, heights: Float32Array.from([0, 1, 2, 3, 4, 5]) };
    const q = turned(p, 1);
    assert.deepEqual([q.w, q.h], [2, 3]);
    // The east side goes north: the south-east corner (2) is now the north-east one.
    assert.deepEqual([...q.heights], [3, 0, 4, 1, 5, 2]);
    assert.deepEqual([...turned(p, 2).heights], [5, 4, 3, 2, 1, 0]);
    assert.deepEqual([...turned(p, 4).heights], [...p.heights]);
    assert.deepEqual([...turned(p, -1).heights], [...turned(p, 3).heights]);
    assert.deepEqual([...turned(p, 0, true).heights], [2, 1, 0, 5, 4, 3]);
});

test('a hill copied and pasted turned keeps its shape at the new spot, as one undo step that changes only the patch', () => {
    const a = fresh(hill);
    const patch = copyGround(a, box(3, 3, 17, 17));
    a.heights.fill(5);
    // (the new spot is lower: the shape goes down at its level, not the hill's)
    for (let j = 0; j < a.ny; j++) for (let i = 30; i < a.nx; i++) a.heights[j * a.nx + i] = 2;
    const was = Float32Array.from(a.heights);
    const { i, j } = pasteCorner(patch.w, patch.h, 30, 25);
    const r = applyCommand(a, { type: 'groundPaste', patch: patchJSON(patch), i, j, turn: 1, mode: 'shape', fade: 0 });
    // The hill's middle (10, 10) went to the patch's middle, 4 m over the ground there.
    assert.ok(Math.abs(at(a, 48, 40) - 6) < 1e-5, `${at(a, 48, 40)}`);
    assert.ok(Math.abs(at(a, 48 + 4, 40) - (2 + 4 * (1 - 2.5 / 6))) < 1e-5, 'its slope as it was');
    assert.deepEqual(r.rect, { i0: i, i1: i + patch.h - 1, j0: j, j1: j + patch.w - 1 });
    for (let k = 0; k < a.heights.length; k++) {
        const u = k % a.nx,
            v = Math.floor(k / a.nx);
        if (u < r.rect.i0 || u > r.rect.i1 || v < r.rect.j0 || v > r.rect.j1) assert.equal(a.heights[k], was[k], `sample ${u}, ${v}`);
    }
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.heights, was, 'one undo takes it all back');
});

test('replace writes the patch exactly; shape adds its rise over its own edge, a slope taken out', () => {
    // Copied off a slope rising 0.2 m a metre east, with a 3 m bump on it.
    const slope = (x, y) => 5 + 0.2 * x + (Math.hypot(x - 10, y - 10) < 2 ? 3 : 0);
    const a = fresh(slope);
    const patch = copyGround(a, box(5, 5, 15, 15));
    const exact = fresh();
    applyCommand(exact, { type: 'groundPaste', patch: patchJSON(patch), i: 8, j: 8, mode: 'exact', fade: 0 });
    assert.ok(Math.abs(at(exact, 16, 16) - at(a, 16, 16)) < 1e-6, 'the same heights at the same place');
    assert.ok(Math.abs(at(exact, 8, 16) - (5 + 0.2 * 5)) < 1e-5);
    const shape = fresh(() => 1);
    applyCommand(shape, { type: 'groundPaste', patch: patchJSON(patch), i: 8, j: 8, mode: 'shape', fade: 0 });
    assert.ok(Math.abs(at(shape, 8, 16) - 1) < 1e-4, `its edge at the ground's level: ${at(shape, 8, 16)}`);
    assert.ok(Math.abs(at(shape, 24, 16) - 1) < 1e-4, `the slope taken out: ${at(shape, 24, 16)}`);
    assert.ok(Math.abs(at(shape, 16, 16) - 4) < 1e-4, `the bump kept: ${at(shape, 16, 16)}`);
});

test('the soft edge eases the patch in from its edge', () => {
    const a = fresh(() => 9);
    const patch = copyGround(a, box(0, 0, 20, 20));
    const b = fresh();
    applyCommand(b, { type: 'groundPaste', patch: patchJSON(patch), i: 10, j: 10, mode: 'exact', fade: 3 });
    const edge = at(b, 10, 20),
        mid = at(b, 26, 26);
    assert.ok(edge > 5 && edge < 5.6, `its edge mostly the ground's: ${edge}`);
    assert.equal(mid, 9, 'whole 3 m in');
    assert.ok(at(b, 11, 20) > edge && at(b, 13, 20) > at(b, 11, 20) && at(b, 15, 20) < 9 + 1e-9, 'rising in between');
    assert.deepEqual(pastePlan({ patch: patchJSON(patch), fade: 0 }).weight.slice(0, 3), Float64Array.from([1, 1, 1]));
});

test('objects on the patch follow the ground; those off it stay; undo puts them back', () => {
    const a = fresh(hill);
    const patch = copyGround(a, box(3, 3, 17, 17));
    a.heights.fill(5);
    applyCommand(a, {
        type: 'add',
        list: 'objects',
        values: [
            { id: 1, model: 'tree', appearance: 1, x: 30, y: 25, z: 5, bearing: 0, scale: 1, solid: false, baked: true },
            { id: 2, model: 'tree', appearance: 1, x: 5, y: 35, z: 5, bearing: 0, scale: 1, solid: false, baked: true },
        ],
    });
    const { i, j } = pasteCorner(patch.w, patch.h, 30, 25);
    const cmd = { type: 'groundPaste', patch: patchJSON(patch), i, j, mode: 'shape', fade: 2 };
    assert.ok(movesGround(cmd));
    assert.deepEqual(editBox(cmd), { x0: i * S, y0: j * S, x1: (i + patch.w - 1) * S, y1: (j + patch.h - 1) * S });
    const r = applyCommand(a, cmd);
    const z = id => a.objects.find(o => o.id === id).z;
    assert.ok(Math.abs(z(1) - 9) < 1e-4, `on the hill's top: ${z(1)}`);
    assert.equal(z(2), 5);
    assert.deepEqual(
        r.objects.map(o => o.id),
        [1],
    );
    applyCommand(a, { type: 'undo' });
    assert.equal(z(1), 5);
});

test('the same paste makes the same ground from its JSON; a bad one is refused and takes no undo step', () => {
    const a = fresh(hill);
    const patch = copyGround(a, {
        kind: 'lasso',
        points: [
            { x: 4, y: 4 },
            { x: 16, y: 5 },
            { x: 12, y: 16 },
        ],
    });
    const cmd = { type: 'groundPaste', patch: patchJSON(patch), i: 30, j: 20, turn: 3, mirror: true, mode: 'shape', fade: 2.5 };
    const b = fresh(),
        c = fresh();
    applyCommand(b, cmd);
    applyCommand(c, JSON.parse(JSON.stringify(cmd)));
    assert.deepEqual(b.heights, c.heights);
    assert.ok(
        b.heights.some(z => z !== 5),
        'it changed the ground',
    );
    const steps = b.undoStack.length;
    for (const bad of [
        { ...cmd, i: 1.5 },
        { ...cmd, i: 200 },
        { ...cmd, mode: 'paint' },
        { ...cmd, fade: 11 },
        { ...cmd, patch: { ...cmd.patch, w: cmd.patch.w + 1 } },
        { ...cmd, patch: { w: 2, h: 2, heights: patchJSON({ heights: new Float32Array(4).fill(Number.NaN) }).heights } },
    ])
        assert.throws(() => applyCommand(b, bad), /ground paste|patch/);
    assert.equal(b.undoStack.length, steps);
});
