// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    RegionLoader,
    validateStreaming,
    validateDetail,
    generationScope,
    generationSubset,
    packageURL,
    sha256,
} from '../js/region-loader.js';
import { generateRegion } from '../procedural/generate.js';
import { convertRoute } from '../procedural/route-spline.js';

const origin = 'https://maps.example';
const baseURL = origin + '/region/overview.json';
const source = 'a'.repeat(64);
const layer = (id, role) => ({ id, name: id, role, order: 0, visible: true, locked: role === 'base', opacity: 1, weight: 1 });
const layers = [layer('base', 'base'), layer('roads', 'overlay'), layer('water', 'overlay')];
const header = {
    format: 'finux-procedural-map',
    version: 1,
    units: 'm',
    axes: { x: 'east', y: 'north', origin: 'southwest' },
    layers,
    warnings: [],
};
const area = (id, coarse = false) => {
    const width = coarse ? 2 : 5;
    return {
        id,
        name: id,
        width: 4,
        height: 4,
        source: { kind: 'test', path: id, sha256: source },
        elevation: { width, height: width, spacing: 4 / (width - 1), origin: [0, 0], values: Array(width * width).fill(10) },
        features: [],
        rasters: [],
        extensions: coarse ? { proceduralDetail: { level: 'overview' } } : {},
    };
};
const road = (id, coordinates, enabled = true, kind = 'road') => ({
    id,
    kind,
    enabled,
    width: 0.5,
    layerId: kind === 'road' ? 'roads' : 'water',
    geometry: { type: 'LineString', coordinates },
    properties: {},
    provenance: {},
});
async function fixture() {
    const areaIndex = [],
        areas = [],
        sourceHashes = {},
        detailSources = {},
        chunks = new Map();
    for (let i = 0; i < 169; i++) {
        const id = 'a' + i,
            loaded = i < 6;
        areaIndex.push({
            areaId: id,
            name: id,
            resref: id,
            coord: [i % 13, Math.floor(i / 13)],
            placement: { x: (i % 13) * 4, y: Math.floor(i / 13) * 4, z: loaded ? 2 : null, rotation: 0 },
            width: 4,
            height: 4,
            availability: loaded ? 'loaded' : 'unconverted',
        });
        if (!loaded) continue;
        areas.push(area(id, true));
        sourceHashes[id] = source;
        const bytes = new TextEncoder().encode(JSON.stringify({ ...header, areas: [area(id)] }));
        const url = 'details/' + id + '.json';
        chunks.set(new URL(url, baseURL).href, bytes);
        detailSources[id] = { url, sha256: await sha256(bytes), bytes: bytes.length, sourceSha256: source };
    }
    const overview = {
        ...header,
        areas,
        region: {
            id: 'r',
            name: 'R',
            cellSize: [4, 4],
            areaIndex,
            sourceHashes,
            routes: [
                convertRoute(
                    road('r1', [
                        [1, 2, 13],
                        [7, 2, 13],
                    ]),
                ),
                road(
                    'ref',
                    [
                        [1, 1],
                        [7, 1],
                    ],
                    false,
                ),
            ],
            streaming: { version: 1, detailSources },
        },
    };
    return { overview, chunks };
}
const response = bytes => new Response(bytes);

test('169 index overview starts with no detail fetch; hash verified, deduplicated and LRU bounded', async () => {
    const { overview, chunks } = await fixture(),
        calls = [];
    const before = JSON.stringify(overview);
    const loader = new RegionLoader(overview, {
        origin,
        baseURL,
        fetcher: async (url, options) => {
            calls.push(url);
            assert.equal(options.redirect, 'error');
            return response(chunks.get(url));
        },
    });
    assert.equal(calls.length, 0);
    assert.equal(loader.display().region.routes, overview.region.routes);
    const one = loader.load('a0'),
        two = loader.load('a0');
    assert.equal(one, two);
    assert.equal((await one).elevation.width, 5);
    assert.equal(calls.length, 1);
    for (const id of ['a1', 'a2', 'a3']) await loader.load(id);
    loader.get('a0');
    await loader.load('a4');
    assert.equal(loader.cache.size, 4);
    assert.equal(loader.cache.has('a1'), false);
    assert.equal(loader.display().areas[1].elevation.width, 2);
    assert.equal(JSON.stringify(overview), before);
    assert.equal(loader.display().region.routes.length, 2);
});

test('wrong hash and byte length refuse cache, retry accepts exact bytes', async () => {
    const { overview, chunks } = await fixture();
    let corrupt = true,
        short = false;
    const loader = new RegionLoader(overview, {
        origin,
        baseURL,
        fetcher: async url => {
            const bytes = chunks.get(url).slice();
            if (short) return response(bytes.slice(1));
            if (corrupt) bytes[10] ^= 1;
            return response(bytes);
        },
    });
    await assert.rejects(loader.load('a0'), /SHA-256 mismatch/);
    assert.equal(loader.cache.size, 0);
    assert.match(loader.errors.get('a0'), /SHA-256/);
    corrupt = false;
    short = true;
    await assert.rejects(loader.load('a0'), /byte length/);
    short = false;
    await loader.load('a0');
    assert.equal(loader.errors.has('a0'), false);
});

test('stale detail response cannot populate cache even when fetch ignores abort', async () => {
    const { overview, chunks } = await fixture();
    let finish, signal;
    const loader = new RegionLoader(overview, {
        origin,
        baseURL,
        fetcher: (url, options) => {
            signal = options.signal;
            return new Promise(resolve => {
                finish = () => resolve(response(chunks.get(url)));
            });
        },
    });
    const pending = loader.load('a0');
    loader.retain(['a1']);
    assert.equal(signal.aborted, true);
    finish();
    await assert.rejects(pending, /Stale/);
    assert.equal(loader.cache.size, 0);
    assert.equal(loader.errors.size, 0);
});

test('local upload, path traversal, wrong area/frame and layers fail closed', async () => {
    const { overview } = await fixture();
    const local = new RegionLoader(overview, { origin });
    await assert.rejects(local.load('a0'), /no package base URL/);
    assert.throws(() => packageURL('https://other.example/overview.json', origin), /same-origin/);
    const altered = JSON.parse(JSON.stringify(overview));
    altered.region.streaming.detailSources.a0.url = 'details/../a0.json';
    assert.throws(() => validateStreaming(altered), /manifest entry/);
    assert.throws(() => validateDetail(overview, 'a0', { ...header, areas: [area('a1')] }), /identity/);
    const bad = area('a0');
    bad.extensions.sourceMetadata = { FX_WORLD_Z0: 3 };
    assert.throws(() => validateDetail(overview, 'a0', { ...header, areas: [bad] }), /datum mismatch/);
    assert.throws(() => validateDetail(overview, 'a0', { ...header, layers: layers.slice(0, 2), areas: [area('a0')] }), /layers mismatch/);
});

test('selected corridor loads only two original grids and generation preserves authoring hashes', async () => {
    const { overview, chunks } = await fixture(),
        calls = [];
    const loader = new RegionLoader(overview, {
        origin,
        baseURL,
        fetcher: async url => {
            calls.push(url);
            return response(chunks.get(url));
        },
    });
    const scope = generationScope(overview, overview.region.routes, 'r1');
    assert.deepEqual(scope.ids, ['a0', 'a1']);
    loader.pin(scope.ids);
    const full = [];
    for (const id of scope.ids) full.push(await loader.load(id));
    const base = generationSubset(overview, scope, full);
    assert.equal(calls.length, 2);
    assert.throws(() => generateRegion(overview), /overview/);
    const result = generateRegion(base);
    assert.equal(result.report.affectedAreas.length, 2);
    assert.equal(result.document.region.routes[0].properties.spline.type, 'cubic-bezier');
    assert.equal(base.areas[0].elevation.values[0], 10);
    assert.deepEqual(overview.region.sourceHashes, Object.fromEntries(Array.from({ length: 6 }, (_, i) => ['a' + i, source])));
    loader.unpin();
    assert.equal(loader.display(result.document.areas).region.routes, overview.region.routes);
    assert.equal(loader.display().areas[0].elevation.values[12], 10);
});

test('disjoint active routes are allowed; overlapping road/river and unknown terrain refuse before fetch', async () => {
    const { overview } = await fixture();
    const routes = overview.region.routes;
    assert.doesNotThrow(() => generationScope(overview, [routes[0], { ...routes[1], enabled: true }], 'r1'));
    assert.throws(
        () =>
            generationScope(
                overview,
                [
                    routes[0],
                    road(
                        'river',
                        [
                            [3, 1],
                            [3, 3],
                        ],
                        true,
                        'river',
                    ),
                ],
                'r1',
            ),
        /bridge policy/,
    );
    assert.throws(
        () =>
            generationScope(
                overview,
                [
                    road('long', [
                        [1, 2],
                        [30, 2],
                    ]),
                ],
                'long',
            ),
        /Missing original terrain/,
    );
    assert.throws(() => generationScope(overview, routes, 'ref'), /enabled/);
});

test('default native fetch retains its global receiver for detail requests', async t => {
    const { overview, chunks } = await fixture();
    let called = 0;
    t.mock.method(globalThis, 'fetch', async function (url, options) {
        assert.equal(this, globalThis);
        assert.equal(options.redirect, 'error');
        called++;
        return response(chunks.get(url));
    });
    const loader = new RegionLoader(overview, { origin, baseURL });
    assert.equal((await loader.load('a0')).id, 'a0');
    assert.equal(called, 1);
});

test('streaming corridor includes neighbouring detail for the widest section', async () => {
    const { overview } = await fixture();
    const route = overview.region.routes[0];
    route.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { id: 'scope-a', x: 1, y: 2, z: 13, outgoing: { x: 1, y: 0 } },
            { id: 'scope-b', x: 4, y: 2, z: 13, incoming: { x: -1, y: 0 }, outgoing: { x: 1, y: 0 } },
            { id: 'scope-c', x: 7, y: 2, z: 13, incoming: { x: -1, y: 0 } },
        ],
    };
    route.properties.sections = [
        { id: 'scope-section-a', startAnchorId: 'scope-a', endAnchorId: 'scope-b', properties: { width: 0.5, crown: 0.03 }, sources: [] },
        { id: 'scope-section-b', startAnchorId: 'scope-b', endAnchorId: 'scope-c', properties: { width: 2.5, crown: 0.03 }, sources: [] },
    ];
    const scope = generationScope(overview, [route], route.id);
    assert.deepEqual(scope.ids, ['a0', 'a1', 'a2']);
});

test('streaming forest pins verified exemplar detail outside the placement corridor', async () => {
    const { overview } = await fixture();
    const route = overview.region.routes[0];
    route.kind = 'forest-edge';
    route.properties.terrainGeneration = { version: 1, modelKey: JSON.stringify(['a5', 'tree-source']), spacing: 2 };
    const scope = generationScope(overview, [route], route.id);
    assert.deepEqual(scope.ids, ['a0', 'a1', 'a5']);
    route.properties.terrainGeneration.modelKey = JSON.stringify(['a7', 'missing']);
    assert.throws(() => generationScope(overview, [route], route.id), /source detail is unavailable/);
});
