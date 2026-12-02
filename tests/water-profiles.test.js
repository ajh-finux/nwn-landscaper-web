// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { generateShape } = await import('../js/paint-curve.js');
const { defaultDrawProfile } = await import('../js/draw-tools.js');
const { lakeDepthAt, lakeDepthPlan, depthFraction, coastDepthAt, coastDepths, waterDepthSection } = await import('../js/terrain-paint.js');
const { prepareAuthoringGeneration } = await import('../js/authoring-generation.js');
const { waterHandles, roadSpines } = await import('../js/select-spines.js');

const area = () => Area.create('profiles', 4, 'flat');
const save = a => JSON.parse(JSON.stringify(a.toJSON({ exactObjects: true })));
const k = (a, x, y) => {
    const { i, j } = a.sampleAt(x, y);
    return j * a.nx + i;
};
const mat = (a, x, y) => a.palette[a.materials[k(a, x, y)]];
const north = [
    { x: 15, y: 5 },
    { x: 15, y: 20 },
];
const rect = (x0 = 5, y0 = 5, x1 = 20, y1 = 20) => generateShape('rectangle', { x: x0, y: y0 }, { x: x1, y: y1 }, 4);
const lake = (preset, extra = {}) => ({ ...defaultDrawProfile('lake'), depthPreset: preset, height: 8, bankWidth: 5, ...extra });
const coast = (extra = {}) => ({ ...defaultDrawProfile('coastline'), width: 5, bankWidth: 2.5, height: 6, ...extra });
const nearly = (actual, expected, eps = 1e-6) => assert(Math.abs(actual - expected) <= eps, actual + ' != ' + expected);
function command(kind, anchors, profile, extra = {}) {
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
            generate: true,
            featureKind: kind,
            anchors,
            profile,
            ...(kind === 'lake' ? { fill: true } : {}),
            ...extra,
        },
    };
}
function pair(a = area()) {
    const host = new CanvasDocument(a),
        guest = new CanvasDocument(Area.fromJSON(save(a)));
    return {
        a,
        host,
        guest,
        apply(c) {
            const result = host.apply(c);
            assert.equal(result.changed, true);
            guest.patch(result.patch);
            assert.deepEqual(save(guest.area), save(a));
        },
    };
}
function reject(p, c, pattern) {
    const before = save(p.a),
        undo = p.a.undoStack.length,
        redo = p.a.redoStack.length;
    assert.throws(() => p.host.apply(c), pattern);
    assert.deepEqual(save(p.a), before);
    assert.equal(p.a.undoStack.length, undo);
    assert.equal(p.a.redoStack.length, redo);
}
const remove = (base = 'v1') => ({ type: 'brush', tool: 'paint', curve: { id: 'feature', base, version: 'removed', action: 'delete' } });
const paint = (p, x, y, texture) =>
    p.apply({
        type: 'brush',
        tool: 'paint',
        texture,
        radius: 0.625,
        strength: 1,
        points: [{ x, y, dt: 0.1 }],
    });

test('equal-size sections: steep drop, smooth symmetric bell, independently capped central plateau', () => {
    const steep = lake('steep-bank-v1'),
        bell = lake('bell-v1'),
        capped = lake('capped-bell-v1', { capDepth: 2.5 });
    nearly(lakeDepthAt(steep, 0, 5), 0);
    assert(lakeDepthAt(steep, 0.5, 5) > 4);
    nearly(lakeDepthAt(steep, 0.9, 5), 8);
    assert(lakeDepthAt(bell, 0.5, 5) < 0.25);
    nearly(lakeDepthAt(bell, 2.5, 5), 4);
    nearly(lakeDepthAt(bell, 5, 5), 8);
    nearly(lakeDepthAt(capped, 2.5, 5), 2.5);
    nearly(lakeDepthAt(capped, 5, 5), 2.5);
    nearly(lakeDepthAt(capped, 0.5, 5), lakeDepthAt(bell, 0.5, 5));
    assert(lakeDepthAt(bell, 4, 5) < 8);
    // A wide uncapped bell still has no artificial flat centre.
    assert(lakeDepthAt(bell, 5, 10) < 8);
    assert(lakeDepthAt(bell, 9, 10) > lakeDepthAt(bell, 5, 10));
    for (const profile of [steep, bell, capped]) {
        const section = waterDepthSection('lake', profile, 5);
        assert.equal(section.width, 10);
        for (let i = 0; i < section.samples.length; i++) nearly(section.samples[i][1], section.samples.at(-1 - i)[1]);
    }
});
test('narrow sampled basins reach natural or capped depth; old distance/width remains exact; large regions reject', () => {
    const a = area(),
        anchors = rect(10, 5, 12.5, 20);
    for (const [preset, expected] of [
        ['steep-bank-v1', 8],
        ['bell-v1', 8],
        ['capped-bell-v1', 2.5],
    ]) {
        const profile = lake(preset, { bankWidth: 15, ...(preset === 'capped-bell-v1' ? { capDepth: 2.5 } : {}) });
        const plan = lakeDepthPlan(a, { anchors, profile });
        nearly(plan.reach, 1.25);
        nearly(Math.max(...plan.depths.values()), expected);
        nearly(plan.depths.get(k(a, 10, 10)), 0);
    }
    const points = [
        [0, 0],
        [0.5, 0.1],
        [1, 1],
    ];
    const legacy = lake('bowl', { bankWidth: 15, depthPoints: points });
    const plan = lakeDepthPlan(a, { anchors, profile: legacy });
    nearly(plan.depths.get(k(a, 11.25, 10)), 8 * depthFraction(points, 1.25 / 15));
    const big = Area.create('large', 16, 'flat');
    assert.throws(() => lakeDepthPlan(big, { anchors: rect(5, 5, 95, 95), profile: lake('bell-v1') }), /too large/);
});
test('directed shoreline only cuts its sea side, preserves shoreline and butt ends, clips without rescaling', () => {
    const a = area(),
        left = coastDepths(a, { anchors: north, profile: coast() });
    const right = coastDepths(a, { anchors: north, profile: coast({ seaSide: 'right' }) });
    const reverse = coastDepths(a, { anchors: [...north].reverse(), profile: coast() });
    assert.equal(reverse.size, right.size);
    for (const [sample, depth] of right) nearly(reverse.get(sample), depth);
    nearly(left.get(k(a, 12.5, 12.5)), 1.2);
    nearly(left.get(k(a, 10, 12.5)), 6);
    assert(left.get(k(a, 14.375, 12.5)) < left.get(k(a, 12.5, 12.5)));
    for (const point of [
        [15, 12.5],
        [16.25, 12.5],
        [12.5, 4.375],
        [12.5, 20.625],
        [9.375, 12.5],
    ])
        assert(!left.has(k(a, ...point)));
    const edge = coastDepths(a, {
        anchors: [
            { x: 1.25, y: 5 },
            { x: 1.25, y: 20 },
        ],
        profile: coast(),
    });
    nearly(edge.get(k(a, 0, 12.5)), coastDepthAt(coast(), 1.25));
    assert([...edge.keys()].every(i => i >= 0 && i < a.heights.length && i % a.nx < 2));
    const curved = coastDepths(a, {
        anchors: [
            { x: 15, y: 5 },
            { x: 17.5, y: 12.5 },
            { x: 15, y: 20 },
        ],
        profile: coast({ width: 2.5, bankWidth: 1.25 }),
    });
    assert(curved.size > 10);
    const section = waterDepthSection('coastline', coast());
    nearly(section.samples[0][1], 6);
    nearly(section.samples.at(-1)[1], 0);
});
test('legacy custom points and owned terrain persist exactly until explicit preset selection; one undo/redo', () => {
    const p = pair(),
        points = [
            [0, 0],
            [0.25, 0.08],
            [0.6, 0.4],
            [1, 1],
        ],
        profile = lake('bowl', { depthPoints: points });
    p.apply(command('lake', rect(), profile));
    const old = save(p.a),
        q = pair(Area.fromJSON(old));
    assert.deepEqual(save(q.a), old);
    assert.deepEqual(q.a.paintCurves[0].profile.depthPoints, points);
    q.apply(command('lake', rect(), { ...profile, height: 8 }, { base: 'v1', version: 'v2' }));
    assert.deepEqual(q.a.paintCurves[0].profile.depthPoints, points);
    assert.deepEqual(q.a.heights, p.a.heights);
    const before = save(q.a),
        undo = q.a.undoStack.length;
    q.apply(command('lake', rect(), lake('capped-bell-v1', { capDepth: 2.5 }), { base: 'v2', version: 'v3' }));
    assert.equal(q.a.undoStack.length, undo + 1);
    assert.equal(q.a.paintCurves[0].profile.depthPreset, 'capped-bell-v1');
    assert.equal(q.a.paintCurves[0].profile.capDepth, 2.5);
    assert(!Object.hasOwn(q.a.paintCurves[0].profile, 'depthPoints'));
    nearly(q.a.heights[k(q.a, 12.5, 12.5)], 2.5);
    const changed = save(q.a);
    q.apply({ type: 'undo' });
    assert.deepEqual(save(q.a), before);
    q.apply({ type: 'redo' });
    assert.deepEqual(save(q.a), changed);
    assert.deepEqual(save(Area.fromJSON(changed)), changed);
});
test('coastline native ownership, read-only preview, source, selection, manual paint and reversal', () => {
    const p = pair(),
        profile = coast({ bedMaterial: 'dirt' }),
        c = command('coastline', north, profile);
    const before = save(p.a),
        preview = prepareAuthoringGeneration(p.a, null, c.curve);
    assert.deepEqual(save(p.a), before);
    assert(preview.paintSamples.has(k(p.a, 12.5, 12.5)));
    assert(!preview.paintSamples.has(k(p.a, 15, 12.5)));
    p.apply(c);
    nearly(p.a.heights[k(p.a, 10, 12.5)], -1);
    nearly(p.a.heights[k(p.a, 15, 12.5)], 5);
    nearly(p.a.heights[k(p.a, 16.25, 12.5)], 5);
    assert.equal(mat(p.a, 12.5, 12.5), 'dirt');
    assert.equal(p.a.water.length, 0);
    const dry = save(p.a);
    p.apply({ type: 'undo' });
    assert.deepEqual(save(p.a), before);
    p.apply({ type: 'redo' });
    assert.deepEqual(save(p.a), dry);
    const q = pair(Area.fromJSON(dry));
    q.apply(command('coastline', north, { ...profile, waterMode: 'source', waterLevel: 5 }, { base: 'v1', version: 'v2' }));
    assert(q.a.water.length && q.a.water.every(b => b.level === 5 && b.bounds && b.authoringCurveId === 'feature'));
    nearly(q.a.waterLevel[k(q.a, 10, 12.5)], 5);
    assert(Number.isNaN(q.a.waterLevel[k(q.a, 16.25, 12.5)]));
    const ctx = { area: () => q.a };
    assert.equal(waterHandles(ctx)().length, 0);
    assert.equal(roadSpines(ctx, {})().filter(e => e.id === 'road:feature').length, 1);
    // Same-colour strokes release paint ownership even while the bed remains.
    paint(q, 12.5, 12.5, 'dirt');
    paint(q, 12.5, 15, 'cobble');
    q.apply(command('coastline', [...north].reverse(), profile, { base: 'v2', version: 'v3' }));
    assert.equal(q.a.water.length, 0);
    nearly(q.a.heights[k(q.a, 12.5, 12.5)], 5);
    nearly(q.a.heights[k(q.a, 20, 12.5)], -1);
    assert.equal(mat(q.a, 12.5, 12.5), 'dirt');
    assert.equal(mat(q.a, 12.5, 15), 'cobble');
    q.apply(remove('v3'));
    assert(q.a.heights.every(h => h === 5));
    assert.equal(mat(q.a, 12.5, 12.5), 'dirt');
    assert.equal(mat(q.a, 12.5, 15), 'cobble');
});
test('invalid parameters, crossing coastline, explicit spills/edge, locks, stale and manual height conflicts reject atomically', () => {
    const p = pair();
    for (const profile of [coast({ seaSide: 'both' }), coast({ bankWidth: 5 }), coast({ width: Infinity }), coast({ height: NaN })])
        reject(p, command('coastline', north, profile), /Invalid|Coastline/);
    reject(p, command('lake', rect(), lake('unknown')), /Invalid lake depth preset/);
    reject(p, command('lake', rect(), lake('capped-bell-v1', { capDepth: Infinity })), /Invalid capped/);
    reject(p, command('lake', rect(), lake('bell-v1', { bankWidth: NaN })), /Invalid bank width/);
    reject(p, command('coastline', north, coast(), { closed: true }), /remain open/);
    const crossing = [
        { x: 5, y: 5 },
        { x: 20, y: 20 },
        { x: 5, y: 20 },
        { x: 20, y: 5 },
    ].map(p => ({ ...p, incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 } }));
    reject(p, command('coastline', crossing, coast()), /crosses or touches itself/);
    reject(p, command('coastline', north, coast({ waterMode: 'source', waterLevel: 6 })), /spill/);
    reject(
        p,
        command(
            'coastline',
            [
                { x: 1.25, y: 5 },
                { x: 1.25, y: 20 },
            ],
            coast({ waterMode: 'source', waterLevel: 5 }),
        ),
        /area edge/,
    );
    p.apply(command('coastline', north, coast()));
    reject(p, command('coastline', north, coast(), { id: 'second' }), /crosses/);
    reject(p, command('coastline', north, coast()), /stale/);
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'water', patch: { locked: true } } });
    reject(p, remove(), /locked/);
    p.apply({ type: 'properties', layerOperation: { type: 'update', id: 'water', patch: { locked: false } } });
    p.apply({ type: 'brush', tool: 'raise', radius: 1, strength: 1, points: [{ x: 12.5, y: 12.5, dt: 0.1 }] });
    const manual = p.a.heights[k(p.a, 12.5, 12.5)];
    reject(p, command('coastline', north, coast(), { base: 'v1', version: 'v2' }), /Manual terrain/);
    p.apply(remove());
    nearly(p.a.heights[k(p.a, 12.5, 12.5)], manual);
});
