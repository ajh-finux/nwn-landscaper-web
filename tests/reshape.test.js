// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';

const { Area, SPACING } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { reshapeHandle } = await import('../js/reshape-handle.js');
const { Scene } = await import('three');
const from = { x: 20, y: 20 },
    to = { x: 20, y: 23.75 };
const command = tool => ({ type: 'brush', tool, from, to, radius: 10, revision: 1 });
const at = (a, x, y) => Math.round(y / SPACING) * a.nx + Math.round(x / SPACING);

function road() {
    const a = Area.create('reshape', 4, 'flat');
    const texture = a.materialIndex('cobble');
    for (let i = 0; i < a.nx; i++) a.materials[32 * a.nx + i] = texture;
    return a;
}

test('pulls one painted strip, pins its ends, syncs the guest and can undo the entire drag', () => {
    const a = road();
    a.materials[at(a, 20, 15)] = 1; // unrelated, disconnected cobble
    const before = a.toJSON(),
        host = new CanvasDocument(a),
        guest = new CanvasDocument(Area.fromJSON(before));
    const moved = host.apply(command('pullRoad'));
    assert(moved.changed);
    assert.equal(a.materials[at(a, 20, 20)], 0);
    assert.equal(a.materials[at(a, 20, 23.75)], 1);
    assert.equal(a.materials[at(a, 20, 15)], 1);
    assert.equal(a.materials[at(a, 30, 20)], 1);
    assert.deepEqual(a.toJSON().heights, before.heights);
    guest.patch(moved.patch);
    assert.deepEqual(guest.area.toJSON(), a.toJSON());
    guest.patch(host.apply({ type: 'undo' }).patch);
    assert.deepEqual(a.toJSON(), before);
    assert.deepEqual(guest.area.toJSON(), before);
});
test('rejects baked textures, third-party paint and saved curve footprints without modifying the map', () => {
    for (const reason of ['baked', 'other paint', 'saved curve']) {
        const a = road();
        if (reason === 'baked') a.palette[1] = '@import:rural';
        if (reason === 'other paint') a.materials[at(a, 20, 23.75)] = a.materialIndex('doorstep');
        if (reason === 'saved curve') a.paintCurves = [{ runs: [[at(a, 20, 20), 1, 0]] }];
        const before = a.toJSON();
        assert.throws(() => new CanvasDocument(a).apply(command('pullRoad')));
        assert.deepEqual(a.toJSON(), before);
        assert.equal(a.undoStack.length, 0);
    }
});
function stream() {
    const a = Area.create('stream', 4, 'flat', 5);
    for (let i = 0; i < a.nx; i++) for (let j = 30; j <= 34; j++) a.heights[j * a.nx + i] = 0;
    a.water = [{ i: 32, j: 32, level: 2, id: 7 }];
    a.floodWater();
    return a;
}
test('pulls an existing channel and seed together while its level, distant banks and paint survive', () => {
    const a = stream(),
        host = new CanvasDocument(a),
        before = structuredClone(a.toJSON()),
        guest = new CanvasDocument(Area.fromJSON(before));
    const moved = host.apply(command('pullStream'));
    assert(moved.changed);
    assert.equal(a.depth(32, 32), 0);
    assert.equal(a.depth(32, 38), 2);
    assert.equal(a.depth(4, 32), 2);
    assert.equal(a.heights[at(a, 20, 15)], 5);
    assert.equal(a.toJSON().materials, before.materials);
    assert.deepEqual(a.water, [{ i: 32, j: 38, level: 2, id: 7 }]);
    assert.deepEqual(Area.fromJSON(structuredClone(a.toJSON())).water, a.water);
    guest.patch(moved.patch);
    assert.deepEqual(guest.area.toJSON(), a.toJSON());
    host.apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), before);
});
test('refuses dry, over-boundary or overlapping water without consuming undo', () => {
    for (const reason of ['dry', 'crossing bounds', 'other body']) {
        const a = stream();
        if (reason === 'dry') a.water = [];
        if (reason === 'crossing bounds') a.water[0].bounds = [24, 16, 40, 48];
        if (reason === 'other body') a.water.push({ i: 10, j: 32, level: 1, id: 8 });
        const before = a.toJSON();
        assert.throws(() => new CanvasDocument(a).apply(command('pullStream')));
        assert.equal(a.undoStack.length, 0);
        assert.deepEqual(a.toJSON(), before);
    }
});
test('drag shows a bounded handle and sends only the final edit; cancellation discards the preview', () => {
    const a = road(),
        scene = new Scene(),
        sent = [];
    const handle = reshapeHandle({ area: () => a, tool: () => 'pullRoad', view: { scene } }, c => sent.push(c));
    handle.down(from, 'pullRoad', 10, 4);
    handle.move({ x: 20, y: 40 });
    assert.equal(scene.children.length, 1);
    assert.equal(sent.length, 0);
    handle.up();
    assert.deepEqual(sent, [{ type: 'brush', tool: 'pullRoad', from, to: { x: 20, y: 25 }, radius: 10, revision: 4 }]);
    handle.down(from, 'pullRoad', 10, 4);
    handle.clear();
    handle.up();
    assert.equal(sent.length, 1);
    assert.equal(scene.children.length, 0);
});

test('an imported channel bends within one tile while the shared seam and neighbouring tile remain identical', () => {
    const a = stream();
    a.water = [
        { i: 12, j: 32, level: 2, bounds: [0, 20, 16, 44], id: 7 },
        { i: 20, j: 32, level: 2, bounds: [16, 20, 32, 44], id: 8 },
    ];
    a.floodWater();
    const before = a.sharedSnapshot(),
        neighbour = a.flood(a.water[1]);
    const ctx = { area: () => a, tool: () => 'pullStream', view: { scene: new Scene() } };
    const sent = [];
    const handle = reshapeHandle(ctx, c => sent.push(c));
    handle.down({ x: 5, y: 20 }, 'pullStream', 10, 1);
    handle.move({ x: 5, y: 25 });
    handle.up();
    assert.equal(sent[0].radius, 5);
    const doc = new CanvasDocument(a);
    assert.equal(doc.apply(sent[0]).changed, true);
    assert(a.depth(8, 36) > 0);
    assert.equal(a.depth(8, 32), 0);
    assert.deepEqual(a.water[1], before.meta.water[1]);
    assert.deepEqual(
        a.water.map(w => w.bounds),
        before.meta.water.map(w => w.bounds),
    );
    assert.deepEqual(a.flood(a.water[1]), neighbour);
    for (let j = 0; j < a.ny; j++) for (let i = 16; i < a.nx; i++) assert.equal(a.heights[j * a.nx + i], before.h[j * a.nx + i]);
    assert.deepEqual(a.materials, before.m);
    assert.deepEqual(a.blend, before.b);
});
