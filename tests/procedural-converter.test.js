// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { convertArea, effectiveLayerOpacity, initialLayers, validateDocument } from '../procedural/model.js';

const nx = 17;
const ny = 33;
const count = nx * ny;
const options = { path: 'rect.json', sha256: 'a'.repeat(64) };
const pack = a => Buffer.from(a).toString('base64');
function fixture() {
    const bytes = Buffer.alloc(count * 4);
    for (let k = 0; k < count; k++) bytes.writeFloatLE((k % 17) - 8 + Math.floor(k / 17) / 4, 4 * k);
    const materials = Buffer.alloc(count);
    materials[1] = 1;
    const blend = Buffer.alloc(count * 2);
    blend[2] = 0;
    blend[3] = 64;
    const chasm = Buffer.alloc(count);
    chasm[1] = 1;
    return {
        name: 'rect',
        tiles: 1,
        tilesY: 2,
        heights: pack(bytes),
        palette: ['grassMedium', 'cobble'],
        materials: pack(materials),
        blend: pack(blend),
        chasm: pack(chasm),
        water: [{ i: 0, j: 0, level: -7, bounds: [0, 0, 2, 2] }],
        objects: [{ id: 7, model: 'fx_house', x: 2, y: 4, z: -1, bearing: 0.3, extra: { keep: true } }],
        things: [{ id: 7, kind: 'door', x: 2, y: 3, bearing: 0.3 }],
        paintCurves: [
            {
                id: 'road-1',
                version: 'v1',
                anchors: [
                    { x: 1, y: 1, outgoing: { x: 2, y: 3 } },
                    { x: 8, y: 10 },
                ],
                radius: 1,
                strength: 1,
                texture: 'cobble',
                runs: [[0, 1, 0, 1]],
            },
        ],
        originals: {
            removed: ['Placeable List:2'],
            moved: { 'Placeable List:1': { x: 7, y: 8, bearing: 1 } },
            edited: { 'Placeable List:1': { tag: 'changed', fields: { remove: null, new: 3 } } },
        },
        groups: [{ id: 'g', name: 'House', members: ['object:7', 'thing:7', 'original:Placeable List:1'] }],
        futureMetadata: { opaque: [null, 3, { nested: true }] },
    };
}
const originals = {
    originals: [
        { key: 'Placeable List:1', kind: 'placeable', x: 3, y: 4, bearing: 0, tag: 'old', fields: { keep: 2, remove: 1 } },
        { key: 'Placeable List:2', kind: 'placeable', x: 1, y: 1 },
    ],
};

test('rectangular LE heights, exact rows, fractional material evidence and water surface', () => {
    const source = fixture();
    const a = convertArea(source, options).areas[0];
    assert.deepEqual([a.width, a.height, a.elevation.width, a.elevation.height, a.elevation.spacing], [10, 20, nx, ny, 0.625]);
    assert.deepEqual(a.elevation.origin, [0, 0]);
    for (let k = 0; k < count; k++) assert.equal(a.elevation.values[k], (k % 17) - 8 + Math.floor(k / 17) / 4);
    const raster = id => a.rasters.find(r => r.id === id).values;
    assert.equal(raster('materials')[1], 1);
    assert.equal(raster('blend-index')[1], 0);
    assert.equal(raster('blend-weight')[1], 64 / 255);
    assert.equal(raster('water')[0], -7);
    assert.equal(raster('water')[1], null); // chasm
    assert.equal(raster('water')[nx], -7);
    assert.equal(raster('water')[3 * nx], null); // outside bounds
    assert.equal(raster('water')[2], null); // higher terrain
});

test('generic flat layers, fractional visibility and bad references', () => {
    const layers = initialLayers();
    assert.deepEqual(
        layers.map(l => l.weight),
        [1, 1, 1, 1, 0, 0, 0, 0],
    );
    const start = layers.length;
    for (let i = 0; i < 6; i++)
        layers.push({
            id: 'extra' + i,
            name: 'Extra ' + i,
            role: 'overlay',
            order: start + i,
            visible: true,
            locked: false,
            opacity: 0.8,
            weight: 0.25,
        });
    assert.equal(effectiveLayerOpacity(layers[start]), 0.2);
    assert.equal(effectiveLayerOpacity({ ...layers[start], visible: false }), 0);
    const doc = convertArea(fixture(), { ...options, layers });
    assert.equal(doc.layers.length, start + 6);
    doc.layers.push({ ...doc.layers[start] });
    assert.throws(() => validateDocument(doc), /duplicate ID/);
    doc.layers.pop();
    doc.areas[0].features[0].layerId = 'missing';
    assert.throws(() => validateDocument(doc), /layer reference/);
});

test('source identity, original overrides, groups, exact curves and unknown metadata', () => {
    const source = fixture();
    const before = JSON.stringify(source);
    const opts = { ...options, originals };
    const doc = convertArea(source, opts);
    assert.deepEqual(doc, convertArea(source, opts));
    assert.equal(JSON.stringify(source), before);
    const a = doc.areas[0];
    const byId = id => a.features.find(f => f.id === id);
    assert.deepEqual(byId('object:7').geometry, { type: 'Point', coordinates: [2, 4] });
    assert.equal(byId('object:7').properties.bearing, 0.3);
    assert.equal(byId('thing:7').properties.kind, 'door');
    const o = byId('original:Placeable List:1');
    assert.deepEqual(o.geometry.coordinates, [7, 8]);
    assert.equal(o.properties.bearing, 1);
    assert.deepEqual(o.properties.fields, { keep: 2, new: 3 });
    assert.equal(o.properties.tag, 'changed');
    assert.equal(byId('original:Placeable List:2'), undefined);
    assert.deepEqual(a.extensions.originals, source.originals);
    assert.deepEqual(a.extensions.groups, source.groups);
    assert.deepEqual(a.extensions.sourceMetadata.futureMetadata, source.futureMetadata);
    assert.ok(doc.warnings.some(w => w.includes('futureMetadata')));
    const road = byId('curve:road-1');
    assert.deepEqual(road.properties.curve, source.paintCurves[0]);
    assert.equal(road.geometry.type, 'LineString');
    assert.deepEqual(road.geometry.coordinates[0], [1, 1]);
    assert.deepEqual(road.geometry.coordinates.at(-1), [8, 10]);
    assert.ok(road.geometry.coordinates.length > 2);
    assert.ok(!doc.warnings.some(w => w.includes('unresolved member')));
    a.extensions.groups[0].members.pop();
    byId('object:7').properties.extra.keep = false;
    assert.equal(JSON.stringify(source), before);
});

test('unavailable source originals and dangling group members are explicit', () => {
    const doc = convertArea(fixture(), options);
    assert.ok(doc.warnings.some(w => w.includes('not supplied')));
    assert.ok(doc.warnings.some(w => w.includes('Original source record unavailable: Placeable List:1')));
    assert.ok(doc.warnings.some(w => w.includes('unresolved member original:Placeable List:1')));
    assert.deepEqual(doc.areas[0].extensions.originals, fixture().originals);
});

test('malformed source is rejected instead of repaired or truncated', () => {
    const invalid = [
        [{ tiles: 0 }, /tile dimensions/],
        [{ tilesY: 100000 }, /sample limit/],
        [{ heights: 'AAAA' }, /packed grid length/],
        [{ materials: pack(Buffer.alloc(count, 9)) }, /palette index/],
        [{ blend: 'AAAA' }, /packed grid length/],
        [{ water: [{ i: 0, j: 0, level: 1, bounds: [0, 0, 99, 99] }] }, /bounds outside/],
        [
            {
                objects: [
                    { id: 1, x: 0, y: 0 },
                    { id: 1, x: 1, y: 1 },
                ],
            },
            /duplicate ID/,
        ],
        [{ things: [{ id: 1, x: Infinity, y: 0 }] }, /non-finite/],
    ];
    for (const [change, error] of invalid) assert.throws(() => convertArea({ ...fixture(), ...change }, options), error);
    const bytes = Buffer.alloc(count * 4);
    bytes.writeFloatLE(NaN, 0);
    assert.throws(() => convertArea({ ...fixture(), heights: pack(bytes) }, options), /non-finite sample/);
});

test('CLI hashes exact source bytes, is deterministic and refuses existing paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'finux-procedural-'));
    try {
        const input = join(dir, 'in.json');
        const sidecar = join(dir, 'originals.json');
        const out = join(dir, 'out.json');
        const again = join(dir, 'again.json');
        const alias = join(dir, 'alias.json');
        const originalText = JSON.stringify(fixture()) + '\n';
        await writeFile(input, originalText);
        await writeFile(sidecar, JSON.stringify(originals));
        const cli = fileURLToPath(new URL('../procedural/convert.mjs', import.meta.url));
        const run = destination =>
            spawnSync(process.execPath, [cli, input, '--out', destination, '--originals', sidecar], { encoding: 'utf8' });
        for (const destination of [out, again]) {
            const result = run(destination);
            assert.equal(result.status, 0, result.stderr);
        }
        const raw = await readFile(out, 'utf8');
        assert.equal(raw, await readFile(again, 'utf8'));
        assert.equal(JSON.parse(raw).areas[0].source.sha256, createHash('sha256').update(originalText).digest('hex'));
        assert.notEqual(run(input).status, 0);
        assert.notEqual(run(sidecar).status, 0);
        assert.notEqual(run(out).status, 0);
        await link(input, alias);
        assert.notEqual(run(alias).status, 0);
        assert.equal(await readFile(input, 'utf8'), originalText);
        assert.equal(await readFile(out, 'utf8'), raw);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('native import descriptor uses bounded sibling grids and hashes each dependency', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'finux-native-import-'));
    try {
        const input = join(dir, 'wildnorth.json');
        const out = join(dir, 'native-out.json');
        const cli = fileURLToPath(new URL('../procedural/convert.mjs', import.meta.url));
        const bytes = Buffer.alloc(count * 4);
        bytes.writeFloatLE(-3.25, 0);
        bytes.writeFloatLE(4.5, (count - 1) * 4);
        const paint = Buffer.alloc(count);
        paint[count - 1] = 1;
        const header = {
            name: 'wildnorth',
            tiles: 1,
            tilesY: 2,
            spacing: 0.625,
            width: nx,
            height: ny,
            data: 'wildnorth.f32',
            materials: 'wildnorth.materials',
            palette: ['@import:wildnorth', 'grassMedium'],
            imported: true,
            import: { tileset: 'riv45', pictures: 'wildnorth.import' },
            objects: [],
            water: [{ i: 0, j: 0, level: -1, bounds: [0, 0, 1, 1] }],
        };
        await writeFile(join(dir, header.data), bytes);
        await writeFile(join(dir, header.materials), paint);
        await writeFile(input, JSON.stringify(header));
        const run = destination => spawnSync(process.execPath, [cli, input, '--out', destination], { encoding: 'utf8' });
        const result = run(out);
        assert.equal(result.status, 0, result.stderr);
        const raw = await readFile(out, 'utf8');
        assert.equal(run(join(dir, 'again.json')).status, 0);
        assert.equal(await readFile(join(dir, 'again.json'), 'utf8'), raw);
        const a = JSON.parse(raw).areas[0];
        assert.equal(a.source.kind, 'landscaper-native-import');
        assert.equal(a.elevation.values[0], -3.25);
        assert.equal(a.elevation.values.at(-1), 4.5);
        assert.equal(a.rasters.find(r => r.kind === 'material').values.at(-1), 1);
        assert.deepEqual(a.extensions.nativeImport.descriptor, header);
        assert.equal(a.extensions.nativeImport.files.heights.sha256, createHash('sha256').update(bytes).digest('hex'));
        assert.equal(a.extensions.nativeImport.files.materials.sha256, createHash('sha256').update(paint).digest('hex'));
        for (const change of [
            { data: '../outside.f32' },
            { width: 999 },
            { data: 'wildnorth.materials' },
            { data: 'https://example.org/a' },
        ]) {
            await writeFile(input, JSON.stringify({ ...header, ...change }));
            assert.notEqual(run(join(dir, 'bad.json')).status, 0);
        }
        await writeFile(input, JSON.stringify(header));
        await writeFile(join(dir, header.data), bytes.subarray(0, -1));
        assert.notEqual(run(join(dir, 'bad.json')).status, 0);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('unknown placement records and explicit outlines are retained', () => {
    const source = fixture();
    source.things.push({ id: 8, kind: 'future-kind', custom: { value: 1 } });
    source.things.push({
        id: 9,
        kind: 'trigger',
        x: 1,
        y: 1,
        outline: [
            [1, 1],
            [3, 1],
            [3, 3],
        ],
    });
    const doc = convertArea(source, options);
    const a = doc.areas[0];
    assert.deepEqual(a.extensions.unknownRecords[0].record, source.things.at(-2));
    assert.ok(doc.warnings.some(w => w.includes('Unknown placement kind')));
    assert.deepEqual(a.features.find(f => f.id === 'thing:9').geometry, {
        type: 'Polygon',
        coordinates: [
            [
                [1, 1],
                [3, 1],
                [3, 3],
                [1, 1],
            ],
        ],
    });
});

test('display water and sampled road agree with pinned editor routines', async () => {
    await import('./importmap.js');
    const { Area } = await import('../js/area.js');
    const { sampleCurve } = await import('../js/paint-curve.js');
    const source = fixture();
    const converted = convertArea(source, options).areas[0];
    const area = new Area(
        source.name,
        source.tiles,
        Float32Array.from(converted.elevation.values),
        undefined,
        source.palette,
        source.tilesY,
    );
    area.chasm = Uint8Array.from(Buffer.from(source.chasm, 'base64'));
    area.water = source.water;
    area.floodWater();
    assert.deepEqual(
        converted.rasters.find(r => r.kind === 'water').values,
        Array.from(area.surfaceLevel, v => (Number.isFinite(v) ? v : null)),
    );
    const line = converted.features.find(f => f.id === 'curve:road-1').geometry.coordinates;
    const expected = sampleCurve(source.paintCurves[0].anchors, 0.625, area);
    assert.equal(line.length, expected.length);
    for (let k = 0; k < line.length; k++) assert.ok(Math.hypot(line[k][0] - expected[k].x, line[k][1] - expected[k].y) < 1e-9);
});

test('independent converter overlays and optional caller layers', () => {
    const doc = convertArea(fixture(), { ...options, originals });
    const a = doc.areas[0];
    assert.deepEqual(
        doc.layers.map(l => l.id),
        ['base', 'water', 'roads', 'objects', 'spring', 'summer', 'autumn', 'winter'],
    );
    assert.equal(a.rasters.find(r => r.kind === 'water').layerId, 'water');
    assert.ok(a.rasters.filter(r => r.kind !== 'water').every(r => r.layerId === 'base'));
    assert.equal(a.features.find(f => f.kind === 'road').layerId, 'roads');
    assert.ok(a.features.filter(f => f.kind !== 'road').every(f => f.layerId === 'objects'));
    const layer = id => doc.layers.find(l => l.id === id);
    layer('water').visible = false;
    assert.equal(effectiveLayerOpacity(layer('water')), 0);
    for (const id of ['base', 'roads', 'objects']) assert.equal(effectiveLayerOpacity(layer(id)), 1);
    assert.equal(validateDocument(doc), doc);
    const custom = [
        initialLayers()[0],
        { id: 'custom', name: 'Custom', role: 'overlay', order: 10, visible: true, locked: false, opacity: 0.7, weight: 0.4 },
    ];
    const customBefore = JSON.stringify(custom);
    const converted = convertArea(fixture(), { ...options, layers: custom });
    assert.equal(JSON.stringify(custom), customBefore);
    assert.deepEqual(converted.layers.slice(0, 2), custom);
    assert.deepEqual(
        converted.layers.slice(2).map(l => l.id),
        ['water', 'roads', 'objects'],
    );
    const hidden = initialLayers().map(l => (l.id === 'water' ? { ...l, visible: false, weight: 0.3 } : l));
    assert.deepEqual(convertArea(fixture(), { ...options, layers: hidden }).layers, hidden);
});
