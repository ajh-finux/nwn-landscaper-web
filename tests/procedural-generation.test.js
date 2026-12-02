// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { generateRegion } from '../procedural/generate.js';
import { sampleRoute } from '../procedural/route-spline.js';
import { joinRoutes, splitRouteAtAnchor } from '../procedural/route-sections.js';
import { terrainSegments, forestModels } from '../procedural/terrain-sections.js';
import { convertArea } from '../procedural/model.js';

const H = 'a'.repeat(64);
const K = 'b'.repeat(64);
const N = 'c'.repeat(64);
const layer = (id, role = 'overlay') => ({ id, name: id, role, order: 0, visible: true, locked: role === 'base', opacity: 1, weight: 1 });
function area(id, native) {
    return {
        id,
        name: id,
        width: 4,
        height: 2,
        source: { kind: 'test', path: id, sha256: N },
        elevation: { width: 5, height: 3, spacing: 1, origin: [0, 0], values: Array(15).fill(native) },
        features: [
            {
                id: id + ':object:1',
                kind: 'placeable',
                layerId: 'objects',
                geometry: { type: 'Point', coordinates: [1, 1] },
                properties: { originalFeatureId: 'object:1' },
                provenance: { collection: 'objects' },
            },
        ],
        rasters: [
            {
                id: 'materials',
                kind: 'material',
                layerId: 'base',
                width: 5,
                height: 3,
                spacing: 1,
                origin: [0, 0],
                values: Array(15).fill(2),
            },
        ],
        extensions: { groups: [{ id: 'g', members: ['object:1', 'object:2'] }], sourceMetadata: { preserved: true } },
    };
}
function entry(id, gx, datum, sha256) {
    return {
        areaId: id,
        resref: id,
        name: id,
        coord: [gx, 0],
        placement: { x: gx * 4, y: 0, z: datum, rotation: 0 },
        width: 4,
        height: 2,
        availability: sha256 ? 'loaded' : 'unconverted',
        ...(sha256 ? { sha256 } : {}),
    };
}
function route(
    id = 'road',
    kind = 'road',
    coords = [
        [-3, 1, 20],
        [3, 1, 20],
    ],
) {
    return {
        id,
        kind,
        layerId: kind === 'road' ? 'roads' : 'water',
        enabled: true,
        width: 1,
        geometry: { type: 'LineString', coordinates: coords },
        properties: {},
        provenance: {},
    };
}
function fixture() {
    return {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers: [layer('base', 'base'), layer('roads'), layer('water'), layer('objects'), layer('summer', 'seasonal')],
        areas: [area('a', 10), area('b', 25)],
        warnings: ['source warning'],
        region: {
            id: 'region',
            name: 'Region',
            cellSize: [4, 2],
            sourceHashes: { a: H, b: K },
            areaIndex: [entry('a', -1, 5, H), entry('b', 0, 12, K), entry('unconverted', 1, null)],
            routes: [route()],
            seams: [{ status: 'compared', maxAbsDeltaM: 22 }],
        },
    };
}
const edit = (d, routes) => ({
    format: 'finux-region-edits',
    version: 1,
    regionId: d.region.id,
    sourceHashes: { ...d.region.sourceHashes },
    routes,
});
const copy = d => JSON.parse(JSON.stringify(d));
function freeze(d) {
    if (d && typeof d === 'object') {
        Object.values(d).forEach(freeze);
        Object.freeze(d);
    }
    return d;
}
const physical = (d, a, k) => d.areas[a].elevation.values[k] + d.region.areaIndex[a].placement.z;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b);

test('determinism, immutable source, reset, physical datums and untouched 22m seam', () => {
    const d = freeze(fixture());
    const before = copy(d);
    const first = generateRegion(d);
    assert.deepEqual(first, generateRegion(d));
    assert.deepEqual(d, before);
    close(physical(first.document, 0, 9), 20.03);
    close(physical(first.document, 1, 5), 20.03);
    assert.equal(first.document.areas[0].elevation.values[0], 10);
    assert.equal(first.document.areas[1].elevation.values[0], 25);
    close(first.report.seamConflicts[0].beforeMaxDifference, 22);
    close(first.report.seamConflicts[0].afterMaxDifference, 22);
    assert.equal(first.report.seamConflicts[0].changedSamples, 1);
    assert.equal(first.document.areas[0].rasters[1].provenance.parentRouteId, 'road');
    assert.equal(first.report.affectedAreas.length, 2);
    assert.throws(() => generateRegion(first.document), /original region/);
    const reset = generateRegion(d, edit(d, []));
    assert.deepEqual(reset.document.areas, d.areas);
    assert.equal(reset.report.elevationChanges.samples, 0);
    assert.deepEqual(generateRegion(d), first);
});

test('source IDs, features, rasters, groups, metadata and hashes remain intact', () => {
    const d = fixture();
    const { document, report } = generateRegion(d);
    for (let i = 0; i < d.areas.length; i++) {
        const a = d.areas[i],
            b = document.areas[i];
        for (const key of ['id', 'name', 'source', 'features', 'extensions']) assert.deepEqual(b[key], a[key]);
        assert.deepEqual(b.rasters[0], a.rasters[0]);
    }
    assert.deepEqual(document.region.areaIndex, d.region.areaIndex);
    assert.deepEqual(document.region.sourceHashes, d.region.sourceHashes);
    assert.deepEqual({ ...report.sourceHashes }, d.region.sourceHashes);
    assert.deepEqual(report.sourceSeams, d.region.seams);
});

test('derived profile and explicit river depth produce matching native-local water and physical bed', () => {
    const d = fixture();
    d.region.routes = [
        route('river', 'river', [
            [-3, 1],
            [3, 1],
        ]),
    ];
    d.region.routes[0].properties.depth = 2;
    const { document } = generateRegion(d);
    close(physical(document, 0, 9), 24);
    close(physical(document, 1, 5), 24);
    const a = document.areas[0].rasters[1],
        b = document.areas[1].rasters[1];
    assert.equal(a.kind, 'water');
    close(a.values[9] + 5, 26);
    close(b.values[5] + 12, 26);
    assert.equal(a.values[0], null);
    assert.ok(document.areas.every(v => v.elevation.values.every(Number.isFinite)));
});

test('edits require converted source hashes, not native descriptor hashes', () => {
    const d = fixture();
    const e = edit(d, [
        route('changed', 'road', [
            [-3, 1, 30],
            [-1, 1, 30],
        ]),
    ]);
    const { document } = generateRegion(d, e);
    assert.equal(document.region.routes[0].id, 'changed');
    assert.deepEqual(document.areas[1], d.areas[1]);
    assert.throws(() => generateRegion(d, { ...e, sourceHashes: { a: N, b: N } }), /source hashes/);
    assert.throws(() => generateRegion(d, { ...e, regionId: 'other' }), /source hashes/);
    assert.throws(() => generateRegion(d, { ...e, sourceHashes: { a: H, b: K, extra: H } }), /source hashes/);
    d.region.sourceHashes.a = K;
    assert.throws(() => generateRegion(d), /Converted source hash/);
});

test('invalid route references, duplicate IDs, rotation and nonfinite input fail', () => {
    const d = fixture();
    const r = route();
    assert.throws(() => generateRegion(d, edit(d, [{ ...r, layerId: 'missing' }])), /route or layer/);
    assert.throws(() => generateRegion(d, edit(d, [r, r])), /route or layer/);
    assert.throws(() => generateRegion(d, edit(d, [{ ...r, provenance: { areaId: 'a', sourceSha256: N } }])), /source reference/);
    d.region.areaIndex[0].placement.rotation = 90;
    assert.throws(() => generateRegion(d), /rotation/);
    d.region.areaIndex[0].placement.rotation = 0;
    d.areas[0].elevation.values[0] = Infinity;
    assert.throws(() => generateRegion(d), /finite/);
});

test('disabled routes and layers and fractional terrain influence', () => {
    const d = fixture();
    d.layers[1].weight = 0;
    assert.deepEqual(generateRegion(d).document.areas, d.areas);
    d.layers[1].weight = 1;
    d.layers[1].visible = false;
    assert.deepEqual(generateRegion(d).document.areas, d.areas);
    d.layers[1].visible = true;
    d.region.routes[0].enabled = false;
    assert.deepEqual(generateRegion(d).document.areas, d.areas);
    d.region.routes[0].enabled = true;
    d.layers[1].weight = 0.5;
    const { document } = generateRegion(d);
    close(physical(document, 0, 9), (15 + 20.03) / 2);
});

test('road/river crossings and original water reject affected route without partial writes', () => {
    const d = fixture();
    d.region.routes.push(
        route('river', 'river', [
            [-2, 0.5, 15],
            [-2, 1.5, 15],
        ]),
    );
    const crossing = generateRegion(d);
    assert.equal(crossing.report.unsupportedFeatures.length, 2);
    assert.deepEqual(crossing.document.areas, d.areas);
    d.region.routes.pop();
    const wet = Array(15).fill(null);
    wet[6] = 14;
    d.areas[0].rasters.push({ ...d.areas[0].rasters[0], id: 'original-water', kind: 'water', layerId: 'water', values: wet });
    const water = generateRegion(d);
    assert.match(water.report.unsupportedFeatures[0].reason, /original water/);
    assert.deepEqual(water.document.areas, d.areas);
});

test('unknown datum and unconverted placeholders block only affected routes', () => {
    const d = fixture();
    d.region.areaIndex[1].placement.z = null;
    const unsupported = generateRegion(d);
    assert.deepEqual(unsupported.document.areas, d.areas);
    assert.match(unsupported.report.unsupportedFeatures[0].reason, /datum/);
    const inside = generateRegion(
        d,
        edit(d, [
            route('inside', 'road', [
                [-3, 1, 20],
                [-1, 1, 20],
            ]),
        ]),
    );
    assert.equal(inside.report.routes[0].status, 'generated');
    d.region.areaIndex[1].placement.z = 12;
    const absent = generateRegion(
        d,
        edit(d, [
            route('out', 'road', [
                [2, 1, 20],
                [5, 1, 20],
            ]),
        ]),
    );
    assert.deepEqual(absent.document.areas, d.areas);
    assert.match(absent.report.unsupportedFeatures[0].reason, /Missing base/);
    d.areas[0].extensions.sourceMetadata.FX_WORLD_Z0 = 99;
    assert.throws(() => generateRegion(d), /FX_WORLD_Z0/);
});

test('route order does not change generated terrain or derived raster order', () => {
    const d = fixture();
    const r = route('a', 'road', [
        [-3, 1, 22],
        [3, 1, 22],
    ]);
    d.region.routes.push(r);
    const first = generateRegion(d);
    d.region.routes.reverse();
    const second = generateRegion(d);
    assert.deepEqual(first.document.areas, second.document.areas);
    assert.deepEqual(first.report, second.report);
});

test('varying section widths, crowns and depths generate from immutable original terrain', () => {
    const d = fixture();
    const road = d.region.routes[0];
    // The wider second section must not touch the fixture's missing neighbour.
    d.region.areaIndex.pop();
    road.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { id: 'road-a', x: -3, y: 1, z: 20, outgoing: { x: 1, y: 0 } },
            { id: 'road-b', x: 0, y: 1, z: 20, incoming: { x: -1, y: 0 }, outgoing: { x: 1, y: 0 } },
            { id: 'road-c', x: 3, y: 1, z: 20, incoming: { x: -1, y: 0 } },
        ],
    };
    road.properties.sections = [
        { id: 'road-section-a', startAnchorId: 'road-a', endAnchorId: 'road-b', properties: { width: 1, crown: 0.03 }, sources: [] },
        { id: 'road-section-b', startAnchorId: 'road-b', endAnchorId: 'road-c', properties: { width: 2, crown: 0.2 }, sources: [] },
    ];
    road.geometry = { type: 'LineString', coordinates: sampleRoute(road) };
    const beforeRoad = copy(d);
    const roadResult = generateRegion(d).document;
    close(physical(roadResult, 0, 6), 20.03);
    close(physical(roadResult, 1, 6), 20.2);
    const mask = roadResult.areas[1].rasters.find(r => r.kind === 'road-coverage');
    assert.equal(mask.values[1], 1);
    assert.equal(roadResult.areas[0].rasters.find(r => r.kind === 'road-coverage').values[1], null);
    // Both sides of the physical seam select the same anchor-attached section.
    close(physical(roadResult, 0, 9), physical(roadResult, 1, 5));
    const split = splitRouteAtAnchor(road, 1, 'road-second');
    const splitResult = generateRegion(d, edit(d, [split.first, split.second])).document;
    assert.deepEqual(
        splitResult.areas.map(a => a.elevation.values),
        roadResult.areas.map(a => a.elevation.values),
    );
    assert.deepEqual(d, beforeRoad);

    d.region.routes = [
        route('river', 'river', [
            [-3, 1, 20],
            [0, 1, 20],
            [3, 1, 20],
        ]),
    ];
    const river = d.region.routes[0];
    river.properties.depth = 2;
    river.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { id: 'river-a', x: -3, y: 1, z: 20, outgoing: { x: 1, y: 0 } },
            { id: 'river-b', x: 0, y: 1, z: 20, incoming: { x: -1, y: 0 }, outgoing: { x: 1, y: 0 } },
            { id: 'river-c', x: 3, y: 1, z: 20, incoming: { x: -1, y: 0 } },
        ],
    };
    river.properties.sections = [
        { id: 'river-section-a', startAnchorId: 'river-a', endAnchorId: 'river-b', properties: { width: 1, depth: 2 }, sources: [] },
        { id: 'river-section-b', startAnchorId: 'river-b', endAnchorId: 'river-c', properties: { width: 1, depth: 3 }, sources: [] },
    ];
    river.geometry = { type: 'LineString', coordinates: sampleRoute(river) };
    const beforeRiver = copy(d);
    const riverResult = generateRegion(d).document;
    close(physical(riverResult, 0, 6), 18);
    close(physical(riverResult, 1, 6), 17);
    assert.deepEqual(d, beforeRiver);
});

test('cliff generation changes only the specified side and preserves source and reset', () => {
    const d = fixture();
    const r = route('cliff', 'cliff', [
        [-3, 1],
        [2, 1],
    ]);
    for (const a of d.areas) a.features[0].geometry.coordinates = [1, 0];
    r.width = 1;
    r.properties = { height: 4, falloff: 0, side: 'left', terrainGeneration: { version: 1 } };
    d.region.routes = [r];
    const before = copy(d);
    const result = generateRegion(d);
    assert.equal(result.report.routes[0].status, 'generated');
    assert.equal(result.document.areas[0].elevation.values[1], 10);
    assert.equal(result.document.areas[0].elevation.values[11], 14);
    assert.ok(result.document.areas[0].rasters.some(r => r.kind === 'cliff-coverage'));
    assert.deepEqual(d, before);
    assert.deepEqual(generateRegion(d), result);
    const disabled = generateRegion(d, edit(d, [{ ...r, enabled: false }]));
    assert.deepEqual(disabled.document.areas, before.areas);
    // A door or other original point on the raised side is protected.
    d.areas[0].features[0].geometry.coordinates = [1, 2];
    const blocked = generateRegion(d);
    assert.match(blocked.report.unsupportedFeatures[0].reason, /existing placement/);
    assert.deepEqual(blocked.document.areas, d.areas);
});

test('forest uses only verified source model, deterministic editable placements and density', () => {
    const d = fixture();
    d.areas[0].features[0].properties = { model: 'fixture_tree', appearance: 42, solid: true, scale: 1 };
    const r = route('forest', 'forest-edge', [
        [-3, 1],
        [3, 1],
    ]);
    r.width = 1.5;
    r.properties = {
        density: 1,
        blocking: true,
        terrainGeneration: { version: 1, modelKey: JSON.stringify(['a', 'a:object:1']), spacing: 0.625 },
    };
    d.region.routes = [r];
    const before = copy(d);
    const result = generateRegion(d);
    const placements = result.document.areas.flatMap(a => a.features.filter(f => f.provenance.owner === 'procedural-generation'));
    assert.ok(placements.length > 0);
    assert.ok(
        placements.every(
            f =>
                f.kind === 'placeable' &&
                f.properties.model === 'fixture_tree' &&
                f.properties.appearance === 42 &&
                f.properties.solid &&
                !f.properties.baked &&
                f.properties.placementIntent,
        ),
    );
    assert.equal(new Set(placements.map(f => f.id)).size, placements.length);
    assert.deepEqual(
        result.document.areas.map(a => a.elevation),
        d.areas.map(a => a.elevation),
    );
    assert.deepEqual(generateRegion(d), result);
    assert.deepEqual(d, before);
    r.properties.density = 0;
    assert.deepEqual(generateRegion(d).document.areas, before.areas);
    r.properties.density = 1;
    delete d.areas[0].features[0].properties.appearance;
    assert.match(generateRegion(d).report.unsupportedFeatures[0].reason, /appearance row/);
    d.areas[0].features[0].properties.appearance = 42;
    r.properties.terrainGeneration.modelKey = 'missing';
    assert.match(generateRegion(d).report.unsupportedFeatures[0].reason, /verified source placeable/);
});

test('joined sections retain geometry and per-section widths in all four endpoint orientations', () => {
    const routePart = (id, coords, width, crown) => ({
        ...route(id, 'road', coords),
        width,
        properties: { crown },
    });
    for (const aEnd of ['start', 'end'])
        for (const bEnd of ['start', 'end']) {
            const a = routePart(
                'left',
                aEnd === 'end'
                    ? [
                          [-3, 1, 20],
                          [0, 1, 20],
                      ]
                    : [
                          [0, 1, 20],
                          [-3, 1, 20],
                      ],
                1,
                0.1,
            );
            const b = routePart(
                'right',
                bEnd === 'start'
                    ? [
                          [0, 1, 20],
                          [2, 1, 20],
                      ]
                    : [
                          [2, 1, 20],
                          [0, 1, 20],
                      ],
                2,
                0.3,
            );
            const merged = joinRoutes(a, b, { aEnd, bEnd }).route;
            const segments = terrainSegments(merged);
            assert.equal(segments[0].profile.width, 1);
            assert.equal(segments.at(-1).profile.width, 2);
            const d = fixture();
            d.region.routes = [merged];
            const result = generateRegion(d).document;
            close(physical(result, 0, 7), 20.1);
            close(physical(result, 1, 6), 20.3);
        }
});

test('filled cliff interior is generated, outside remains unchanged, invalid outline rejects', () => {
    const d = fixture();
    d.areas[0].features[0].geometry.coordinates = [0, 0];
    d.areas[1].features[0].geometry.coordinates = [3, 0];
    const r = route('plateau', 'cliff', [
        [-2, 0.1],
        [2, 0.1],
        [2, 1.9],
        [-2, 1.9],
    ]);
    r.width = 0.1;
    r.properties = { height: 5, falloff: 0, terrainGeneration: { version: 1, filled: true } };
    d.region.routes = [r];
    const result = generateRegion(d);
    assert.equal(result.report.routes[0].status, 'generated');
    assert.equal(result.document.areas[0].elevation.values[8], 15);
    assert.equal(result.document.areas[1].elevation.values[6], 30);
    assert.equal(result.document.areas[0].elevation.values[0], 10);
    r.geometry.coordinates = [
        [-2, 0.1],
        [2, 1.9],
        [-2, 1.9],
        [2, 0.1],
    ];
    assert.throws(() => generateRegion(d), /self-intersects|no area/);
});

test('filled forest covers interior, remains deterministic and uses only native object evidence', () => {
    const d = fixture();
    d.areas[0].features[0].properties = { model: 'fixture_tree', appearance: 42 }; // native save omits true/one defaults
    d.areas[0].features[0].geometry.coordinates = [0, 0];
    d.areas[1].features[0].geometry.coordinates = [3, 0];
    const r = route('wood', 'forest-edge', [
        [-2, 0.1],
        [2, 0.1],
        [2, 1.9],
        [-2, 1.9],
    ]);
    r.width = 0.1;
    r.properties = {
        density: 1,
        blocking: true,
        terrainGeneration: { version: 1, filled: true, modelKey: JSON.stringify(['a', 'a:object:1']), spacing: 0.625 },
    };
    d.region.routes = [r];
    const result = generateRegion(d);
    const points = result.document.areas.flatMap((a, i) =>
        a.features
            .filter(f => f.provenance.owner === 'procedural-generation')
            .map(f => ({
                x: f.properties.x + d.region.areaIndex[i].placement.x,
                y: f.properties.y,
                z: f.properties.z,
                solid: f.properties.solid,
                scale: f.properties.scale,
            })),
    );
    assert.ok(points.length > 0);
    assert.ok(points.every(p => p.x > -2 && p.x < 2 && p.y > 0.1 && p.y < 1.9 && p.solid && p.scale === 1));
    assert.ok(points.some(p => p.x < 0 && p.z === 10));
    assert.ok(points.some(p => p.x > 0 && p.z === 25));
    assert.deepEqual(generateRegion(d), result);
    const sparse = generateRegion(d, edit(d, [{ ...r, properties: { ...r.properties, density: 0.4 } }]));
    const allIds = new Set(result.document.areas.flatMap(a => a.features.map(f => f.id)));
    assert.ok(sparse.document.areas.flatMap(a => a.features).every(f => allIds.has(f.id)));
    assert.throws(() => generateRegion(result.document), /original region/);
});

test('section-varying river reports a binary bed footprint even where fractional influence leaves it dry', () => {
    const d = fixture();
    d.region.areaIndex.pop();
    d.layers.find(l => l.id === 'water').weight = 0.5;
    const r = route('variable-bed', 'river', [
        [-3, 1, 20],
        [0, 1, 20],
        [3, 1, 20],
    ]);
    r.properties = {
        spline: {
            type: 'cubic-bezier',
            anchors: [
                { id: 'bed-a', x: -3, y: 1, z: 20, outgoing: { x: 1, y: 0 } },
                { id: 'bed-b', x: 0, y: 1, z: 20, incoming: { x: -1, y: 0 }, outgoing: { x: 1, y: 0 } },
                { id: 'bed-c', x: 3, y: 1, z: 20, incoming: { x: -1, y: 0 } },
            ],
        },
        sections: [
            { id: 'bed-section-a', startAnchorId: 'bed-a', endAnchorId: 'bed-b', properties: { width: 1, depth: 2 } },
            { id: 'bed-section-b', startAnchorId: 'bed-b', endAnchorId: 'bed-c', properties: { width: 2, depth: 3 } },
        ],
    };
    r.geometry = { type: 'LineString', coordinates: sampleRoute(r) };
    d.region.routes = [r];
    const before = copy(d);
    freeze(d);
    const result = generateRegion(d);
    const reported = result.report.routes.find(item => item.id === r.id);
    assert.equal(reported.status, 'generated');
    assert.equal(reported.areas.length, 2);
    let dryChanged = 0;
    let wet = 0;
    for (const { areaId, samples } of reported.areas) {
        const source = d.areas.find(a => a.id === areaId);
        const a = result.document.areas.find(a => a.id === areaId);
        const datum = d.region.areaIndex.find(e => e.areaId === areaId).placement.z;
        const surface = a.rasters.find(v => v.id === 'generated:river:' + r.id);
        const bed = a.rasters.find(v => v.id === 'generated:water-bed:' + r.id);
        assert.equal(surface.kind, 'water');
        assert.equal(bed.kind, 'water-bed-coverage');
        for (const key of ['width', 'height', 'spacing', 'origin', 'layerId', 'provenance']) assert.deepEqual(bed[key], surface[key]);
        assert.deepEqual(bed.provenance, { parentRouteId: r.id, owner: 'procedural-generation', revision: 1 });
        assert.ok(bed.values.every(v => v === 1 || v === null));
        assert.equal(bed.values.filter(v => v === 1).length, samples);
        assert.deepEqual(a.elevation.generation.parentRouteIds, [r.id]);
        for (let k = 0; k < bed.values.length; k++) {
            if (bed.values[k] === null) {
                assert.equal(surface.values[k], null);
                assert.equal(a.elevation.values[k], source.elevation.values[k]);
            } else if (surface.values[k] !== null) {
                wet++;
                close(surface.values[k] + datum, 20);
            } else if (a.elevation.values[k] !== source.elevation.values[k]) {
                dryChanged++;
            }
        }
    }
    assert.ok(wet > 0);
    assert.ok(dryChanged > 0);
    assert.equal(result.document.areas[0].rasters.find(v => v.kind === 'water-bed-coverage').values[1], null);
    assert.equal(result.document.areas[1].rasters.find(v => v.kind === 'water-bed-coverage').values[1], 1);
    assert.deepEqual(d, before);
    assert.deepEqual(generateRegion(d), result);
});

// Original API shape observed in the native editable tree fixture. The
// converter preserves the exact API record and original template provenance.
function blueprintForestFixture(original) {
    const d = fixture();
    const tree = {
        key: 'Placeable List:0:qa_editable_tree',
        kind: 'placeable',
        resref: 'plc_tree',
        model: 'plc_m08',
        preview: { model: 'plc_m08', appearance: 100, source: 'instance appearance in imported hak/TLK context' },
        x: 1,
        y: 1,
        z: 2,
        bearing: 0.5,
        fields: { Static: 0, Useable: 1, Plot: 1 },
        vars: [],
    };
    // Exercise the actual converter, using a small valid saved area rather
    // than manufacturing converted provenance by hand.
    const thing = {
        id: 7,
        kind: 'placeable',
        blueprint: 'plc_tree',
        x: 1,
        y: 1,
        z: 2,
        bearing: 0.5,
        tag: 'qa_editable_tree',
        fields: { Static: 0, Useable: 1 },
        vars: [],
    };
    const input = { name: 'a', tiles: 1, heights: 'A'.repeat(0), things: original ? [] : [thing] };
    const packed = new Uint8Array(17 * 17 * 4);
    // Canonical base64 of zero bytes, no Node/browser-specific globals.
    input.heights =
        'A'.repeat(Math.floor(packed.length / 3) * 4) + (packed.length % 3 === 1 ? 'AA==' : packed.length % 3 === 2 ? 'AAA=' : '');
    const converted = convertArea(input, {
        path: 'fixture.area.json',
        sha256: N,
        ...(original ? { originals: { originals: [tree] }, originalsSource: { path: 'fixture.originals.json', sha256: H } } : {}),
    }).areas[0];
    const f = converted.features.find(v => v.kind === 'placeable');
    d.areas[0].features = [f];
    d.areas[0].extensions = { ...d.areas[0].extensions, ...converted.extensions };
    const r = route('blueprint-forest', 'forest-edge', [
        [-3, 1],
        [3, 1],
    ]);
    r.width = 1.5;
    r.properties = { density: 1, blocking: true, terrainGeneration: { version: 1, modelKey: JSON.stringify(['a', f.id]), spacing: 0.625 } };
    d.region.routes = [r];
    return { d, f, r };
}

test('forest accepts a saved Thing blueprint and preserves explicit source fields without inventing model or row', () => {
    const { d, f } = blueprintForestFixture(false);
    const before = copy(d);
    const source = forestModels(d.areas)[0];
    assert.equal(source.blueprint, 'plc_tree');
    assert.equal(source.blueprintSource, 'saved-thing-blueprint');
    assert.equal(source.originalId, 7);
    assert.deepEqual(source.fields, f.properties.fields);
    assert.equal(source.model, undefined);
    const result = generateRegion(d);
    const placements = result.document.areas.flatMap(a => a.features.filter(v => v.provenance.owner === 'procedural-generation'));
    assert.ok(placements.length > 0);
    assert.ok(
        placements.every(
            v => v.properties.blueprint === 'plc_tree' && v.properties.model === undefined && v.properties.appearance === undefined,
        ),
    );
    for (const v of placements) {
        assert.deepEqual(v.properties.fields, { Static: 0, Useable: 1 });
        assert.deepEqual(v.provenance.modelSource, { ...source, convertedSha256: H });
    }
    assert.deepEqual(d, before);
    assert.deepEqual(generateRegion(d), result);
    delete f.properties.blueprint;
    assert.match(generateRegion(d).report.unsupportedFeatures[0].reason, /explicit blueprint evidence/);
    f.properties.blueprint = 'plc_tree';
    f.properties.resref = 'another_tree';
    assert.equal(forestModels(d.areas).length, 0);
});

test('forest accepts the real imported original template and preview evidence, rejects missing or contradictory identity', () => {
    const { d, f } = blueprintForestFixture(true);
    const before = copy(d);
    const source = forestModels(d.areas)[0];
    assert.equal(source.blueprint, 'plc_tree');
    assert.equal(source.blueprintSource, 'original-template-resref');
    assert.equal(source.originalKey, 'Placeable List:0:qa_editable_tree');
    assert.equal(source.model, 'plc_m08');
    assert.equal(source.appearance, 100);
    assert.equal(source.originalsSha256, H);
    assert.deepEqual(source.preview, f.properties.preview);
    assert.deepEqual(source.fields, f.properties.fields);
    assert.deepEqual(source.originalFields, f.provenance.source.fields);
    const result = generateRegion(d);
    const placements = result.document.areas.flatMap(a => a.features.filter(v => v.provenance.owner === 'procedural-generation'));
    assert.ok(placements.length > 0);
    for (const v of placements) {
        assert.equal(v.properties.blueprint, 'plc_tree');
        assert.equal(v.properties.model, 'plc_m08');
        assert.equal(v.properties.appearance, 100);
        assert.deepEqual(v.properties.fields, { Static: 0, Useable: 1 });
        assert.deepEqual(v.provenance.modelSource, { ...source, convertedSha256: H });
    }
    assert.deepEqual(d, before);
    for (const mutate of [
        v => {
            delete v.properties.resref;
        },
        v => {
            v.properties.blueprint = 'different';
        },
        v => {
            v.properties.preview.appearance = 101;
        },
        v => {
            delete v.provenance.source;
        },
        v => {
            v.properties.preview.error = 'unresolved import context';
        },
    ]) {
        const invalid = copy(d);
        mutate(invalid.areas[0].features[0]);
        assert.equal(forestModels(invalid.areas).length, 0);
        assert.match(generateRegion(invalid).report.unsupportedFeatures[0].reason, /explicit blueprint evidence/);
    }
    const missing = copy(d);
    delete missing.areas[0].extensions.originalPlacements;
    assert.equal(forestModels(missing.areas).length, 0);
    const ambiguous = copy(d);
    ambiguous.areas[0].extensions.originalPlacements.originals.push(copy(f.provenance.source));
    assert.equal(forestModels(ambiguous.areas).length, 0);
});
