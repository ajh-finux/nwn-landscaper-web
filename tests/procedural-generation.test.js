// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { generateRegion } from '../procedural/generate.js';
import { sampleRoute } from '../procedural/route-spline.js';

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

test('generation refuses varying section width or depth before changing original terrain', () => {
    const d = fixture();
    const road = d.region.routes[0];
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
        { id: 'road-section-b', startAnchorId: 'road-b', endAnchorId: 'road-c', properties: { width: 2, crown: 0.03 }, sources: [] },
    ];
    road.geometry = { type: 'LineString', coordinates: sampleRoute(road) };
    const beforeRoad = copy(d);
    assert.throws(() => generateRegion(d), /varying section width/);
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
    assert.throws(() => generateRegion(d), /varying section depth/);
    assert.deepEqual(d, beforeRiver);
});
