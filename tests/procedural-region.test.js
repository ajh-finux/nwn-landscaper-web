// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { initialLayers, validateDocument } from '../procedural/model.js';
import { composeRegion, validateRegion, areaPlacement, regionBounds, localToWorld, worldToLocal } from '../procedural/region.js';

const sha = value => createHash('sha256').update(value).digest('hex');
const grid = (entries, extensions = []) => ({ format: 1, area_tiles: [32, 32], areas: entries, extensions });
const entry = (resref, coord, vertical_datum_m) => ({
    resref,
    name: resref,
    coord,
    ...(vertical_datum_m === undefined ? {} : { vertical_datum_m }),
});
function source(resref, { width = 320, height = 320, spacing = 160, h = 0, metadata = {}, id = resref } = {}) {
    const nx = width / spacing + 1,
        ny = height / spacing + 1;
    const elevation = { width: nx, height: ny, spacing, origin: [0, 0], values: Array(nx * ny).fill(h) };
    const doc = {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers: initialLayers(),
        areas: [
            {
                id,
                name: id,
                width,
                height,
                source: { kind: 'landscaper-area', path: resref + '.json', sha256: sha('native:' + resref) },
                elevation,
                features: [
                    {
                        id: 'thing:1',
                        kind: 'placeable',
                        layerId: 'objects',
                        geometry: { type: 'Point', coordinates: [1, 2] },
                        properties: { id: 1 },
                        provenance: { collection: 'things', index: 0 },
                    },
                    {
                        id: 'curve:road',
                        kind: 'road',
                        layerId: 'roads',
                        geometry: {
                            type: 'LineString',
                            coordinates: [
                                [0, 0],
                                [width, height],
                            ],
                        },
                        properties: { curve: { id: 'road', radius: 2 } },
                        provenance: { collection: 'paintCurves', displayOnly: true },
                    },
                    {
                        id: 'curve:outline',
                        kind: 'paint-outline',
                        layerId: 'roads',
                        geometry: {
                            type: 'LineString',
                            coordinates: [
                                [0, 0],
                                [1, 1],
                                [0, 0],
                            ],
                        },
                        properties: { curve: { radius: 1 } },
                        provenance: {},
                    },
                ],
                rasters: [{ ...elevation, id: 'water', kind: 'water', layerId: 'water', values: Array(nx * ny).fill(null) }],
                extensions: { sourceMetadata: metadata, palette: ['grass'], groups: [] },
            },
        ],
        warnings: ['Painted road intent not inferred'],
    };
    return { resref, doc, sha256: sha(JSON.stringify(doc)) };
}

test('manifest coordinates, including opaque Hrafnvik IDs and negative extensions, are authoritative', () => {
    const g = grid(
        [
            entry('hv_wg_4_8', [4, 6], 12),
            entry('hv_wg_4_5', [4, 5], 5),
            entry('hv_wg_5_5', [5, 5], 12),
            entry('finux_hrafnvik', [4, 4], 12),
        ],
        [entry('opaque', [-2, -3])],
    );
    const s = [source('hv_wg_4_5', { id: 'wildnorth', h: 17 }), source('hv_wg_4_8'), source('hv_wg_5_5')];
    const before = JSON.stringify([g, s]);
    const d = composeRegion(g, s);
    assert.equal(JSON.stringify([g, s]), before);
    assert.deepEqual(d, composeRegion({ ...g, areas: [...g.areas].reverse() }, [...s].reverse()));
    assert.equal(validateRegion(d), d);
    assert.equal(validateDocument(d), d);
    assert.deepEqual(areaPlacement(d, 'hv_wg_4_8'), { x: 1280, y: 1920, z: 12, rotation: 0 });
    assert.deepEqual(areaPlacement(d, 'opaque'), { x: -640, y: -960, z: null, rotation: 0 });
    assert.deepEqual(regionBounds(d), { west: -640, south: -960, east: 1920, north: 2240 });
    assert.deepEqual(regionBounds(d, { loadedOnly: true }), { west: 1280, south: 1600, east: 1920, north: 2240 });
    assert.equal(d.areas.length, 3);
    assert.equal(d.region.areaIndex.filter(a => a.availability === 'unconverted').length, 2);
    assert.equal(d.areas.find(a => a.id === 'hv_wg_4_5').extensions.regionSource.originalAreaId, 'wildnorth');
    assert.equal(new Set(d.areas.flatMap(a => a.features.map(f => f.id))).size, 9);
    assert.equal(d.region.routes.length, 3);
    const a = d.areas.find(a => a.id === 'hv_wg_4_5');
    const f = a.features.find(f => f.kind === 'road');
    const route = d.region.routes.find(r => r.id === f.properties.parentRouteId);
    assert.equal(f.properties.originalFeatureId, 'curve:road');
    assert.deepEqual(route.geometry.coordinates, [
        [1280, 1600],
        [1600, 1920],
    ]);
    assert.equal(route.width, 4);
    assert.deepEqual(a.elevation, s[0].doc.areas[0].elevation);
    assert.deepEqual(a.rasters, s[0].doc.areas[0].rasters);
    assert.deepEqual(d.region.physicalElevationRange, { min: 12, max: 22 });
    assert.ok(d.warnings.some(w => w.includes('physical elevation seam max 10.000 m')));
    assert.equal(d.region.seams.length, 2);
    a.features[0].properties.id = 99;
    assert.equal(s[0].doc.areas[0].features[0].properties.id, 1);
});

test('rectangular footprint and XY round trip; gaps remain visible, no resizing', () => {
    const g = grid([entry('a', [-1, 0], 0), entry('b', [0, 0], 0)]);
    const d = composeRegion(g, [source('a', { width: 160 }), source('b')]);
    const p = areaPlacement(d, 'a');
    assert.deepEqual(worldToLocal(p, localToWorld(p, [17.5, 25.25])), [17.5, 25.25]);
    assert.equal(d.region.areaIndex[0].width, 160);
    assert.equal(d.region.seams[0].status, 'gap');
    assert.ok(d.warnings.some(w => w.includes('boundaries do not fully align')));
    assert.throws(() => localToWorld({ ...p, rotation: 90 }, [0, 0]), /rotation/);
});

test('physical alignment uses explicit datum, distinguishes unknown, rejects native disagreement', () => {
    const g = grid([entry('a', [0, 0], 5), entry('b', [1, 0], 12), entry('c', [2, 0])]);
    const a = source('a', { h: 7, metadata: { vars: [{ name: 'FX_WORLD_Z0', value: 5 }] } });
    const b = source('b');
    const c = source('c', { h: 1000, metadata: { FX_WORLD_Z0: 22 } });
    const d = composeRegion(g, [a, b, c]);
    assert.equal(d.region.seams[0].maxAbsDeltaM, 0);
    assert.equal(d.region.seams[1].status, 'unknown-datum');
    assert.equal(areaPlacement(d, 'c').z, null);
    assert.equal(d.region.areaIndex[2].frame.nativeDatum, 22);
    assert.deepEqual(d.region.physicalElevationRange, { min: 12, max: 12 });
    assert.throws(() => composeRegion(g, [source('a', { metadata: { FX_WORLD_Z0: 6 } })]), /disagrees/);
    assert.throws(() => composeRegion(g, [source('a', { metadata: { FX_WORLD_GX: 1 } })]), /Contradictory/);
    const large = composeRegion(g, [source('a', { h: 29 }), b]);
    assert.equal(large.region.seams[0].maxAbsDeltaM, 22);
    assert.ok(large.warnings.some(w => w.includes('22.000 m')));
});

test('different edge sample spacings compare the same physical edge without modifying grids', () => {
    const g = grid([entry('a', [0, 0], 5), entry('b', [0, 1], 12)]);
    const a = source('a', { h: 7 }),
        b = source('b', { spacing: 80 });
    const d = composeRegion(g, [b, a]);
    assert.equal(d.region.seams[0].samples, 5);
    assert.equal(d.region.seams[0].maxAbsDeltaM, 0);
    assert.ok(d.warnings.some(w => w.includes('spacings differ')));
});

test('duplicate placements, overlaps, unsupported rotation, conflicting layers and bindings rejected', () => {
    const g = grid([entry('a', [0, 0]), entry('b', [1, 0])]);
    const a = source('a'),
        b = source('b');
    assert.throws(() => composeRegion(grid([entry('a', [0, 0]), entry('b', [0, 0])]), [a]), /Duplicate/);
    assert.throws(() => composeRegion(grid([entry('a', [0, 0]), entry('a', [1, 0])]), [a]), /Duplicate/);
    assert.throws(() => composeRegion(g, [source('a', { width: 480 })]), /Overlapping/);
    assert.throws(() => composeRegion(grid([{ ...entry('a', [0, 0]), rotation: 90 }]), [a]), /rotation/);
    assert.throws(() => composeRegion(g, [a, a]), /duplicate/);
    assert.throws(() => composeRegion(g, [source('z')]), /Unknown/);
    assert.throws(() => composeRegion(g, [source('a', { id: 'b' })]), /Contradictory/);
    b.doc.layers.find(l => l.id === 'roads').opacity = 0.5;
    assert.throws(() => composeRegion(g, [a, b]), /Conflicting layer/);
    a.doc.layers.find(l => l.id === 'roads').opacity = 0.5;
    b.doc.layers.push({ id: 'extra', name: 'Extra', role: 'overlay', order: 9, visible: true, locked: false, opacity: 0.3, weight: 0.6 });
    const d = composeRegion(g, [a, b]);
    assert.equal(d.layers.length, 9);
    assert.equal(d.layers.find(l => l.id === 'extra').weight, 0.6);
    d.region.areaIndex[0].placement.x = 17;
    assert.throws(() => validateRegion(d), /manifest coordinate/);
});

test('CLI deterministic exact hashes, exclusive output, no source modifications', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'procedural-region-'));
    try {
        const cli = fileURLToPath(new URL('../procedural/compose.mjs', import.meta.url));
        const g = join(dir, 'grid.json'),
            a = join(dir, 'a.json'),
            b = join(dir, 'b.json');
        const out = join(dir, 'out.json'),
            other = join(dir, 'other.json');
        const gridBytes = JSON.stringify(grid([entry('a', [0, 0], 0), entry('b', [1, 0], 0)]));
        const aBytes = JSON.stringify(source('a').doc) + '\n';
        await writeFile(g, gridBytes);
        await writeFile(a, aBytes);
        await writeFile(b, JSON.stringify(source('b').doc));
        const run = (paths, output) => spawnSync(process.execPath, [cli, '--grid', g, ...paths, '--out', output], { encoding: 'utf8' });
        const paths = ['--area', 'a=' + a, '--area', 'b=' + b];
        const first = run(paths, out);
        assert.equal(first.status, 0, first.stderr);
        const second = run(['--area', 'b=' + b, '--area', 'a=' + a], other);
        assert.equal(second.status, 0, second.stderr);
        const output = await readFile(out, 'utf8');
        assert.equal(output, await readFile(other, 'utf8'));
        const d = JSON.parse(output);
        assert.equal(d.region.gridSha256, sha(gridBytes));
        assert.equal(d.region.sourceHashes.a, sha(aBytes));
        assert.notEqual(run(paths, out).status, 0);
        assert.notEqual(run(paths, a).status, 0);
        assert.equal(await readFile(a, 'utf8'), aBytes);
        assert.equal(await readFile(out, 'utf8'), output);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
