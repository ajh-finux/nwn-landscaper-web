// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { terrainSamples, depthFraction, lakeDepths } = await import('../js/terrain-paint.js');
const { generateShape, filledSamples } = await import('../js/paint-curve.js');
const { defaultDrawProfile, depthPointsFor, createDrawProfiles } = await import('../js/draw-tools.js');
const { stateOf, curveLayer } = await import('../js/authoring-tools.js');
const { prepareAuthoringGeneration } = await import('../js/authoring-generation.js');

const area = () => Area.create('terrain', 4, 'flat');
const sample = (a, x, y) => {
    const { i, j } = a.sampleAt(x, y);
    return j * a.nx + i;
};
const at = (a, x, y) => a.palette[a.materials[sample(a, x, y)]];
const save = a => JSON.parse(JSON.stringify(a.toJSON({ exactObjects: true })));
const reopen = a => Area.fromJSON(save(a));
const north = [
    { x: 15, y: 5 },
    { x: 15, y: 20 },
];
const rectangle = a => generateShape('rectangle', { x: 5, y: 5 }, { x: 20, y: 20 }, 4);
function command(kind, anchors, profile, options = {}) {
    return {
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        curve: {
            id: 'feature',
            base: null,
            version: 'v1',
            authoringOnly: true,
            featureKind: kind,
            anchors,
            profile: { ...defaultDrawProfile(kind), ...profile },
            ...options,
        },
    };
}
const remove = (id = 'feature', base = 'v1') => ({
    type: 'brush',
    tool: 'paint',
    curve: { id, base, version: 'removed', action: 'delete' },
});
function pair(a = area()) {
    const host = new CanvasDocument(a),
        guest = new CanvasDocument(reopen(a));
    return {
        a,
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
function rejected(p, c, pattern) {
    const before = save(p.a),
        undo = p.a.undoStack.length,
        redo = p.a.redoStack.length;
    assert.throws(() => p.host.apply(c), pattern);
    assert.deepEqual(save(p.a), before);
    assert.equal(p.a.undoStack.length, undo);
    assert.equal(p.a.redoStack.length, redo);
}
function stroke(p, x, y, texture) {
    p.apply({ type: 'brush', tool: 'paint', radius: 0.625, strength: 1, texture, points: [{ x, y, dt: 0.1 }] });
}
test('northbound full-width strips, centre default, reverse orientation, curve and clipping', () => {
    const a = area(),
        get = (anchors, paintPlacement, width = 5) =>
            terrainSamples(a, { anchors, profile: { width, ...(paintPlacement ? { paintPlacement } : {}) } });
    const west = get(north, 'left'),
        east = get(north, 'right'),
        centre = get(north);
    assert(west.has(sample(a, 10, 12.5)));
    assert(!west.has(sample(a, 9.375, 12.5)));
    assert(!west.has(sample(a, 17.5, 12.5)));
    assert(east.has(sample(a, 20, 12.5)));
    assert(!east.has(sample(a, 12.5, 12.5)));
    assert(centre.has(sample(a, 12.5, 12.5)));
    assert(!centre.has(sample(a, 11.875, 12.5)));
    assert.deepEqual(get([...north].reverse(), 'left'), east);
    const curved = [
        { x: 5, y: 5 },
        { x: 10, y: 15 },
        { x: 20, y: 20 },
    ];
    const left = get(curved, 'left', 2),
        right = get(curved, 'right', 2);
    assert(left.size > 10 && right.size > 10);
    assert.notDeepEqual(left, right);
    const edge = get(
        [
            { x: 0, y: 5 },
            { x: 0, y: 20 },
        ],
        'left',
        4,
    );
    assert([...edge].every(k => k % a.nx === 0 && k >= 0 && k < a.materials.length));
});
test('terrain paint is atomic; profile, custom layers, preview, saved placement, manual ownership and No paint', () => {
    const p = pair(),
        base = save(p.a);
    const c = command('forest-edge', north, {
        width: 5,
        paintPlacement: 'left',
        paintMaterial: 'dirt',
        density: 0.92,
        blocking: true,
        side: 'right',
    });
    const plan = prepareAuthoringGeneration(p.a, null, { ...c.curve, profile: c.curve.profile });
    assert.deepEqual(save(p.a), base);
    p.apply(c);
    assert(plan.paintSamples.size > 10);
    assert([...plan.paintSamples].every(k => p.a.palette[p.a.materials[k]] === 'dirt'));
    assert.equal(curveLayer(p.a, p.a.paintCurves[0]).id, 'terrain-features');
    assert.equal(p.a.paintCurves[0].profile.side, 'right');
    assert.equal(p.a.paintCurves[0].profile.density, 0.92);
    const built = save(p.a);
    p.apply({ type: 'undo' });
    assert.equal(
        stateOf(p.a).layers.some(l => l.id === 'terrain-features'),
        false,
    );
    assert.deepEqual(save(p.a), base);
    p.apply({ type: 'redo' });
    assert.deepEqual(save(p.a), built);
    stroke(p, 12.5, 12.5, 'dirt'); // same colour relinquishes the sample
    stroke(p, 12.5, 17.5, 'cobble');
    const q = pair(reopen(p.a));
    q.apply(command('forest-edge', north, { ...p.a.paintCurves[0].profile, paintPlacement: 'right' }, { base: 'v1', version: 'v2' }));
    assert.equal(at(q.a, 12.5, 12.5), 'dirt');
    assert.equal(at(q.a, 12.5, 17.5), 'cobble');
    assert.equal(at(q.a, 10, 12.5), q.a.palette[0]);
    assert.equal(at(q.a, 17.5, 12.5), 'dirt');
    q.apply(command('forest-edge', north, { ...q.a.paintCurves[0].profile, paintMaterial: null }, { base: 'v2', version: 'v3' }));
    assert.equal(q.a.paintCurves[0].generation, undefined);
    assert.equal(at(q.a, 17.5, 12.5), q.a.palette[0]);
    assert.equal(at(q.a, 12.5, 12.5), 'dirt');
    q.apply({ type: 'properties', layerOperation: { type: 'add', layer: { id: 'old-cliffs', name: 'Old cliffs', kind: 'vector' } } });
    q.apply(command('cliff', north, {}, { id: 'old', layerId: 'old-cliffs' }));
    assert.equal(curveLayer(q.a, q.a.paintCurves.at(-1)).id, 'old-cliffs');
    assert.equal(q.a.paintCurves.at(-1).generation, undefined);
});
test('filled forest regions use the actual interior, not a directional strip', () => {
    const p = pair(),
        anchors = rectangle(p.a);
    const c = command(
        'forest-edge',
        anchors,
        { width: 0.1, paintPlacement: 'right', paintMaterial: 'dirt', density: 1, blocking: true },
        { fill: true },
    );
    const expected = filledSamples(p.a, anchors);
    p.apply(c);
    assert([...expected].every(k => p.a.palette[p.a.materials[k]] === 'dirt'));
    assert.equal(at(p.a, 12.5, 12.5), 'dirt');
    assert.equal(at(p.a, 25, 25), p.a.palette[0]);
    assert.equal(p.a.paintCurves[0].profile.paintPlacement, 'right');
    assert.equal(p.a.paintCurves[0].profile.density, 1);
    p.apply(remove());
    assert(p.a.materials.every(v => v === 0));
});
test('unknown placement, locked base and destination, stale or overlapping edits are atomic', () => {
    const p = pair();
    rejected(p, command('cliff', north, { paintPlacement: 'up', paintMaterial: 'dirt' }), /Invalid terrain paint/);
    rejected(p, command('cliff', north, { width: Infinity, paintMaterial: 'dirt' }), /Invalid profile width/);
    p.apply(command('cliff', north, { paintMaterial: 'dirt' }));
    rejected(p, command('cliff', north, { paintMaterial: 'dirt' }, { id: 'second' }), /crosses/);
    rejected(p, command('cliff', north, { paintMaterial: 'dirt' }), /stale/);
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'terrain-features', patch: { locked: true } } });
    rejected(p, remove(), /locked/);
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'terrain-features', patch: { locked: false } } });
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'base', patch: { locked: true } } });
    rejected(p, remove(), /locked/);
    p.host.readOnly = true;
    rejected(p, remove(), /read-only/);
});
for (const fixture of ['stream', 'legacy lake', 'default bell lake'])
    test(fixture + ' dry and explicit source, painted bed, host/guest, undo and save/reopen', () => {
        const kind = fixture === 'stream' ? 'stream' : 'lake';
        const legacy = fixture === 'legacy lake',
            bell = fixture === 'default bell lake';
        const p = pair(),
            anchors = kind === 'lake' ? rectangle(p.a) : north;
        const shape = kind === 'lake' ? { fill: true } : {};
        const c = command(
            kind,
            anchors,
            { height: 2, bankWidth: 2, bedMaterial: 'dirt', ...(legacy ? { depthPreset: 'bowl' } : {}) },
            { ...shape, generate: true },
        );
        const initial = save(p.a),
            point = sample(p.a, bell ? 12.5 : 15, 12.5);
        p.apply(c);
        assert.equal(p.a.water.length, 0);
        assert(Number.isNaN(p.a.waterLevel[point]));
        // Legacy bowl reaches its full depth by 2 m from shore. The new
        // default bell reaches full depth at the deepest sampled interior
        // (12.5, 12.5), not the old sample (15, 12.5).
        if (kind === 'lake') {
            assert.equal(p.a.paintCurves[0].profile.depthPreset, legacy ? 'bowl' : 'bell-v1');
            assert.equal(p.a.heights[point], 3);
            // R=7.5 m, d=5 m, B=2 m; t=2/3 and the bell's u=101/135.
            const shoulder = bell ? Math.fround(4 + Math.cos((Math.PI * 101) / 135)) : 3;
            assert.equal(p.a.heights[sample(p.a, 15, 12.5)], shoulder);
        } else assert(p.a.heights[point] < 3.1);
        assert.equal(at(p.a, 15, 12.5), 'dirt');
        const dry = save(p.a);
        p.apply({ type: 'undo' });
        assert.deepEqual(save(p.a), initial);
        p.apply({ type: 'redo' });
        assert.deepEqual(save(p.a), dry);
        stroke(p, 15, 12.5, 'dirt');
        stroke(p, 15, 15, 'cobble');
        const q = pair(reopen(p.a));
        const profile = { ...q.a.paintCurves[0].profile, waterMode: 'source', waterLevel: 5 };
        q.apply(command(kind, anchors, profile, { ...shape, base: 'v1', version: 'v2', generate: true }));
        assert(q.a.water.length > 0 && q.a.water.every(b => b.level === 5 && b.authoringCurveId === 'feature' && b.bounds));
        assert.equal(q.a.waterLevel[point], 5);
        if (bell) {
            assert.equal(q.a.heights[point], 3);
            assert.equal(q.a.heights[sample(q.a, 15, 12.5)], Math.fround(4 + Math.cos((Math.PI * 101) / 135)));
        }
        const wet = save(q.a);
        q.apply({ type: 'undo' });
        assert.equal(q.a.water.length, 0);
        q.apply({ type: 'redo' });
        assert.deepEqual(save(q.a), wet);
        const moved = anchors.map(p => ({ ...p, x: p.x + 15 }));
        q.apply(command(kind, moved, { ...profile, waterMode: 'dry' }, { ...shape, base: 'v2', version: 'v3', generate: true }));
        assert.equal(q.a.water.length, 0);
        assert.equal(q.a.heights[point], 5);
        assert.equal(at(q.a, 15, 12.5), 'dirt');
        assert.equal(at(q.a, 15, 15), 'cobble');
        q.apply(remove('feature', 'v3'));
        assert(q.a.heights.every(h => h === 5));
        assert.equal(at(q.a, 15, 12.5), 'dirt');
        assert.equal(at(q.a, 15, 15), 'cobble');
    });
test('lake presets, shoreline distance, source spill rejection and legacy ownership', () => {
    const a = area(),
        anchors = rectangle(a);
    for (const preset of ['bowl', 'shelf', 'flat']) {
        const points = depthPointsFor(preset);
        assert.equal(depthFraction(points, 0), 0);
        assert.equal(depthFraction(points, 1), 1);
        const depths = lakeDepths(a, { anchors, profile: { height: 3, bankWidth: 4, depthPoints: points } });
        assert.equal(depths.get(sample(a, 5, 5)), 0);
        assert.equal(depths.get(sample(a, 12.5, 12.5)), 3);
    }
    const prefs = createDrawProfiles(),
        profile = { ...defaultDrawProfile('lake'), depthPreset: 'bowl', depthPoints: depthPointsFor('bowl') };
    prefs.remember('lake', profile);
    const copy = prefs.get('lake');
    copy.depthPoints[1][1] = 1;
    assert.notDeepEqual(copy.depthPoints, prefs.get('lake').depthPoints);
    const p = pair(a);
    rejected(p, command('lake', anchors, { waterMode: 'source', waterLevel: 6 }, { fill: true, generate: true }), /spill/);
    rejected(
        p,
        command(
            'lake',
            anchors,
            {
                depthPoints: [
                    [0, 0],
                    [0, 1],
                    [1, 1],
                ],
            },
            { fill: true, generate: true },
        ),
        /control points/,
    );
    p.apply(command('stream', north, { waterMode: 'source', waterLevel: 5 }, { generate: true }));
    const legacy = save(p.a);
    delete legacy.paintCurves[0].profile.waterMode;
    delete legacy.paintCurves[0].profile.waterLevel;
    delete legacy.paintCurves[0].profile.bedMaterial;
    const q = pair(Area.fromJSON(legacy));
    assert.deepEqual(q.a.water, legacy.water);
    q.apply(remove());
    assert(q.a.heights.every(h => h === 5));
    assert.equal(q.a.water.length, 0);
});
