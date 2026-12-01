// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { ROAD_MATERIAL } = await import('../js/authoring-generation.js');

const area = () => Area.create('generation', 4, 'flat', 0);
const spline = (kind, id, y, base = null, version = 'v1', generate = true) => ({
    type: 'brush',
    tool: 'paint',
    radius: 2,
    strength: 1,
    curve: {
        id,
        base,
        version,
        authoringOnly: true,
        featureKind: kind,
        layerId: kind === 'road' ? 'roads' : 'water',
        anchors: [
            { x: 5, y },
            { x: 20, y },
        ],
        profile: { width: 4, height: kind === 'stream' ? 1 : 0, ...(kind === 'stream' ? { waterMode: 'source', waterLevel: 0 } : {}) },
        ...(generate ? { generate: true } : {}),
    },
});
const remove = (id, base) => ({ type: 'brush', tool: 'paint', curve: { id, base, version: 'deleted', action: 'delete' } });
const save = a => JSON.parse(JSON.stringify(a.toJSON({ exactObjects: true })));
const reopen = a => Area.fromJSON(save(a));
const k = (a, x, y) => {
    const { i, j } = a.sampleAt(x, y);
    return j * a.nx + i;
};
const material = (a, x, y) => a.palette[a.materials[k(a, x, y)]];
function pair(a = area()) {
    const host = new CanvasDocument(a),
        guest = new CanvasDocument(reopen(a));
    return {
        host,
        guest,
        apply(c) {
            const result = host.apply(c);
            assert.equal(result.changed, true);
            guest.patch(result.patch);
            assert.deepEqual(save(guest.area), save(host.area));
        },
    };
}
function rejected(doc, c, pattern) {
    const before = save(doc.area);
    const undo = doc.area.undoStack.length,
        redo = doc.area.redoStack.length;
    assert.throws(() => doc.apply(c), pattern);
    assert.deepEqual(save(doc.area), before);
    assert.equal(doc.area.undoStack.length, undo);
    assert.equal(doc.area.redoStack.length, redo);
}
test('explicit road generation bakes native material, retains design membership and restores underlay', () => {
    const a = area(),
        p = pair(a),
        before = save(a);
    p.apply(spline('road', 'r', 5, null, 'design', false));
    assert.equal(material(a, 10, 5), a.palette[0]);
    assert.equal(a.paintCurves[0].generation, undefined);
    p.apply(spline('road', 'r', 5, 'design'));
    assert.equal(material(a, 10, 5), ROAD_MATERIAL);
    assert.equal(a.paintCurves[0].authoringOnly, true);
    assert.equal(a.authoringLayers.assignments.find(x => x.id === 'r').layerId, 'roads');
    const built = save(a);
    p.apply({ type: 'undo' });
    assert.equal(material(a, 10, 5), a.palette[0]);
    p.apply({ type: 'redo' });
    assert.deepEqual(save(a), built);
    p.apply(spline('road', 'r', 15, 'v1', 'v2', false));
    assert.equal(material(a, 10, 5), a.palette[0]);
    assert.equal(material(a, 10, 15), ROAD_MATERIAL);
    p.apply(remove('r', 'v2'));
    assert.deepEqual(save(a).materials, before.materials);
    assert.equal(a.paintCurves.length, 0);
});
test('generated road retains manual paint, including a same-colour stroke after reopen', () => {
    const a = area(),
        doc = new CanvasDocument(a);
    doc.apply(spline('road', 'r', 5));
    for (const [x, texture] of [
        [10, ROAD_MATERIAL],
        [15, 'grassMedium'],
    ])
        doc.apply({ type: 'brush', tool: 'paint', texture, radius: 0.625, strength: 1, points: [{ x, y: 5, dt: 0.1 }] });
    const restored = pair(reopen(a));
    restored.apply(remove('r', 'v1'));
    assert.equal(material(restored.host.area, 10, 5), ROAD_MATERIAL);
    assert.equal(material(restored.host.area, 15, 5), 'grassMedium');
    assert.equal(material(restored.host.area, 7.5, 5), 'grassMedium');
});
for (const hill of [false, true])
    test('bounded native stream bed and water, move/delete/undo/reopen: hill=' + hill, () => {
        const a = area();
        if (hill) for (let i = 0; i < a.heights.length; i++) a.heights[i] = (i % a.nx) * 0.01;
        a.floodWater();
        const original = a.heights.slice(),
            p = pair(a);
        p.apply(spline('stream', 's', 5));
        const center = k(a, 10, 5);
        assert(a.heights[center] < original[center] - 0.5);
        assert(Number.isFinite(a.waterLevel[center]));
        assert(Number.isNaN(a.waterLevel[k(a, 10, 10)]));
        assert(a.water.every(b => b.bounds && b.authoringCurveId === 's' && Number.isInteger(b.id) && b.id > 0));
        assert.equal(new Set(a.water.map(b => b.id)).size, a.water.length);
        const saved = save(a);
        p.apply({ type: 'undo' });
        assert.deepEqual(a.heights, original);
        assert.equal(a.water.length, 0);
        p.apply({ type: 'redo' });
        assert.deepEqual(save(a), saved);
        const q = pair(reopen(a));
        q.apply(spline('stream', 's', 15, 'v1', 'v2'));
        assert.equal(q.host.area.heights[center], original[center]);
        assert(Number.isNaN(q.host.area.waterLevel[center]));
        q.apply(remove('s', 'v2'));
        assert.deepEqual(q.host.area.heights, original);
        assert.equal(q.host.area.water.length, 0);
    });
test('stream deletion preserves subsequent manual height; regen over changed bed rejects atomically', () => {
    const a = area(),
        p = pair(a),
        center = k(a, 10, 5);
    p.apply(spline('stream', 's', 5));
    p.apply({ type: 'brush', tool: 'raise', radius: 0.625, strength: 1, points: [{ x: 10, y: 5, dt: 0.1 }] });
    const manual = a.heights[center];
    assert.equal(a.paintCurves[0].generation.heights.find(sample => sample[0] === center)[3], false);
    rejected(p.host, spline('stream', 's', 5, 'v1', 'v2'), /Manual terrain/);
    p.apply(remove('s', 'v1'));
    assert.equal(a.heights[center], manual);
    assert.equal(a.water.length, 0);
});
test('crossings, stale identities, nonfinite profiles, base locks, and read-only reject atomically', () => {
    const a = area(),
        p = pair(a);
    p.apply(spline('road', 'r', 5));
    rejected(p.host, spline('stream', 's', 5), /crosses/);
    rejected(p.host, spline('road', 'r', 15), /stale/);
    const bad = spline('stream', 's', 15);
    bad.curve.profile.height = Infinity;
    rejected(p.host, bad, /Invalid/);
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'base', patch: { locked: true } } });
    rejected(p.host, remove('r', 'v1'), /locked/);
    rejected(p.host, spline('stream', 's', 15), /locked/);
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'base', patch: { locked: false } } });
    p.host.readOnly = true;
    rejected(p.host, spline('stream', 's', 15), /read-only/);
});
test('existing water is not drained or enlarged by generated stream', () => {
    const a = area(),
        doc = new CanvasDocument(a);
    doc.apply({ type: 'water', action: 'set', x: 10, y: 5, level: a.heightAt(10, 5) + 1 });
    rejected(doc, spline('stream', 's', 5), /existing water/);
});

test('independent generated features survive deletion and legacy water commands cannot detach owned seeds', () => {
    const a = area(),
        p = pair(a);
    p.apply(spline('road', 'r', 5));
    p.apply(spline('stream', 's', 15));
    rejected(p.host, { type: 'water', action: 'remove', x: 10, y: 15 }, /saved stream spline/);
    rejected(
        p.host,
        { type: 'brush', tool: 'pullStream', from: { x: 10, y: 15 }, to: { x: 10, y: 15.5 }, radius: 2 },
        /saved stream spline/,
    );
    p.apply(remove('r', 'v1'));
    assert(Number.isFinite(a.waterLevel[k(a, 10, 15)]));
    assert.equal(a.paintCurves[0].id, 's');
});
test('zero-length and full-palette generation fail before any undo, palette or curve change', () => {
    const a = area(),
        doc = new CanvasDocument(a);
    const zero = spline('road', 'r', 5);
    zero.curve.anchors[1] = { ...zero.curve.anchors[0] };
    rejected(doc, zero, /nonzero-length/);
    a.palette = Array.from({ length: 255 }, (_, i) => 'texture' + i);
    rejected(doc, spline('road', 'r', 5), /palette entry/);
});

test('water IDs survive legacy load, unchanged footprint regeneration, shared patch, delete and undo', () => {
    const a = area();
    // An independent source outside the stream: a dry seed is sufficient to
    // exercise ID reservation without manufacturing water outside the bed.
    a.water = [{ i: 60, j: 60, level: -1, id: 23 }];
    const p = pair(a);
    p.apply(spline('stream', 's', 5));
    const built = save(a);
    const owned = a.water.filter(b => b.authoringCurveId === 's');
    assert.ok(owned.length);
    assert.ok(owned.every(b => b.id > 23));
    assert.equal(new Set(a.water.map(b => b.id)).size, a.water.length);
    assert.deepEqual(save(reopen(a)), built);
    // An older Finux save held the same ownership geometry without water IDs.
    const legacy = structuredClone(built);
    for (const b of legacy.water) if (b.authoringCurveId) delete b.id;
    const restored = Area.fromJSON(legacy);
    assert.deepEqual(restored.water, a.water);
    assert.deepEqual(restored.paintCurves, a.paintCurves);
    assert.ok(
        legacy.water.some(b => b.authoringCurveId && !('id' in b)),
        'load did not mutate input',
    );
    const q = pair(restored);
    const levelChange = spline('stream', 's', 5, 'v1', 'v2');
    levelChange.curve.profile.bedMaterial = 'dirt';
    q.apply(levelChange);
    assert.deepEqual(restored.water, a.water, 'same footprint retains all IDs');
    const edited = save(restored);
    q.apply(remove('s', 'v2'));
    assert.deepEqual(restored.water, [built.water[0]]);
    q.apply({ type: 'undo' });
    assert.deepEqual(save(restored), edited);
    q.apply({ type: 'redo' });
    assert.deepEqual(restored.water, [built.water[0]]);
});
