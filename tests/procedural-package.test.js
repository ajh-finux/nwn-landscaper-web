// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { initialLayers, validateDocument } from '../procedural/model.js';
import { composeRegion, validateRegion } from '../procedural/region.js';
import { packageRegion, packageSources, verifyDetail, detailURL } from '../procedural/region-package.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const entry = (resref, coord, z) => ({ resref, name: resref, coord, ...(z === undefined ? {} : { vertical_datum_m: z }) });
const grid = areas => ({ format: 1, area_tiles: [32, 32], areas });
function source(resref, { nx = 129, ny = 65, spacing = 2.5, offset = 0, extras = true } = {}) {
    const width = (nx - 1) * spacing,
        height = (ny - 1) * spacing;
    const values = Array.from({ length: nx * ny }, (_, k) => offset + (k % nx) + Math.floor(k / nx) / 2);
    const elevation = { width: nx, height: ny, spacing, origin: [0, 0], values };
    const layers = initialLayers();
    layers.push({ id: 'extra', name: 'Extra', role: 'overlay', order: 12, visible: true, locked: false, opacity: 0.5, weight: 0.2 });
    const doc = {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers,
        warnings: ['Painted roads not inferred'],
        areas: [
            {
                id: resref,
                name: resref,
                width,
                height,
                source: { kind: 'landscaper-area', path: resref + '.json', sha256: sha('native:' + resref) },
                elevation,
                features: [
                    {
                        id: 'road',
                        kind: 'road',
                        layerId: 'roads',
                        geometry: {
                            type: 'LineString',
                            coordinates: [
                                [0, 0],
                                [width, height],
                            ],
                        },
                        properties: {
                            curve: {
                                radius: 2,
                                anchors: [
                                    { x: 0, y: 0 },
                                    { x: width, y: height, incoming: { x: -3, y: -4 } },
                                ],
                            },
                            extra: { spline: true },
                        },
                        provenance: {},
                    },
                    {
                        id: 'river',
                        kind: 'river',
                        layerId: 'water',
                        geometry: {
                            type: 'LineString',
                            coordinates: [
                                [1, 0],
                                [2, 3],
                            ],
                        },
                        properties: { width: 2 },
                        provenance: {},
                    },
                    {
                        id: 'thing',
                        kind: 'placeable',
                        layerId: 'objects',
                        geometry: { type: 'Point', coordinates: [1, 2] },
                        properties: {},
                        provenance: {},
                    },
                ],
                rasters: [
                    { ...elevation, id: 'water', kind: 'water', layerId: 'water', values: values.map((v, i) => (i % 3 ? null : v + 5)) },
                    { ...elevation, id: 'material', kind: 'material', layerId: 'base', values: values.map(() => 0) },
                ],
                extensions: extras
                    ? {
                          unknown: { fullGrid: values },
                          nativeImport: { descriptor: { huge: values }, files: { data: { path: 'opaque.f32', sha256: sha('native') } } },
                      }
                    : {},
            },
        ],
    };
    return { resref, doc, sha256: sha(JSON.stringify(doc)) };
}

function collect() {
    const details = new Map();
    return { details, onDetail: chunk => details.set(chunk.areaId, chunk.bytes) };
}

test('composed rectangular overview retains exact extents, datums, routes, layers and detail records', () => {
    const g = grid([entry('a', [-1, 0], 12), entry('b', [0, 0]), entry('pending', [1, 0], 0)]);
    const doc = composeRegion(g, [source('a'), source('b')]);
    doc.region.routes[0].properties.authoringSpline = {
        handles: [
            [-2, 0],
            [3, 7],
        ],
        kind: 'bezier',
    };
    doc.region.routes[0].arbitrary = { preserve: ['everything'] };
    doc.unknownRoot = { values: Array(1000).fill(1) };
    doc.region.unknownRegion = { values: Array(1000).fill(2) };
    doc.areas[0].extensions.regionSource.unrecognizedGrid = Array(1000).fill(3);
    doc.areas[0].extensions.nativeImport.files.data.unrecognizedGrid = Array(1000).fill(4);
    const before = JSON.stringify(doc);
    const c = collect();
    const result = packageRegion(doc, c);
    const o = result.overview;
    assert.equal(JSON.stringify(doc), before);
    assert.equal(validateRegion(o), o);
    assert.deepEqual(o.region.routes, doc.region.routes);
    assert.deepEqual(o.region.areaIndex, doc.region.areaIndex);
    assert.deepEqual(o.region.sourceHashes, doc.region.sourceHashes);
    assert.deepEqual(o.region.physicalElevationRange, doc.region.physicalElevationRange);
    assert.deepEqual(o.layers, doc.layers);
    assert.equal(o.region.streaming.version, 1);
    assert.equal(o.region.areaIndex[0].placement.x, -320);
    assert.equal(o.region.areaIndex[1].placement.z, null);
    const a = o.areas[0],
        original = doc.areas[0];
    assert.equal(a.elevation.width, 65);
    assert.equal(a.elevation.height, 33);
    assert.equal(a.elevation.spacing, 5);
    assert.equal(a.elevation.values.at(-1), original.elevation.values.at(-1));
    assert.equal(a.rasters[0].values.at(-1), original.rasters[0].values.at(-1));
    assert.equal(a.rasters[0].values[1], null);
    assert.equal(a.features.length, 2);
    assert.equal(a.extensions.proceduralDetail.level, 'overview');
    assert.equal(a.extensions.proceduralDetail.counts.detailOnlyFeatures, 1);
    assert.equal(a.extensions.proceduralDetail.counts.detailOnlyRasters, 1);
    assert.equal(a.extensions.unknown, undefined);
    assert.equal(a.extensions.nativeImport.descriptor, undefined);
    assert.equal(a.extensions.regionSource.unrecognizedGrid, undefined);
    assert.equal(a.extensions.nativeImport.files.data.unrecognizedGrid, undefined);
    assert.deepEqual(a.extensions.proceduralDetail.omittedProvenanceKeys, [
        ['regionSource', 'unrecognizedGrid'],
        ['nativeImport', 'files', 'data', 'unrecognizedGrid'],
    ]);
    assert.equal(o.unknownRoot, undefined);
    assert.equal(o.region.unknownRegion, undefined);
    const detail = verifyDetail(c.details.get('a'), o, 'a');
    assert.deepEqual(detail.areas, [original]);
    assert.deepEqual(detail.layers, doc.layers);
    assert.deepEqual(detail.warnings, doc.warnings);
    assert.deepEqual(detail.packageMetadata, {
        root: { unknownRoot: doc.unknownRoot },
        region: { unknownRegion: doc.region.unknownRegion },
    });
    assert.equal(detail.region, undefined);
    assert.equal(validateDocument(detail), detail);
    const record = o.region.streaming.detailSources.a;
    assert.equal(record.sha256, sha(c.details.get('a')));
    assert.equal(record.bytes, c.details.get('a').length);
    assert.equal(record.sourceSha256, doc.region.sourceHashes.a);
    assert.notEqual(record.sha256, record.sourceSha256);
    assert.deepEqual(result.overviewBytes, packageRegion(doc).overviewBytes);
    assert.throws(() => verifyDetail(Buffer.from('changed'), o, 'a'), /SHA-256/);
    o.region.sourceHashes.a = sha('changed');
    assert.throws(() => verifyDetail(c.details.get('a'), o, 'a'), /Changed/);
    doc.region.sourceHashes.a = sha('changed');
    assert.throws(() => packageRegion(doc), /Changed/);
});

test('direct sources match ordinary composition including exact seam diagnostics, with reread guard', () => {
    const g = grid([entry('b', [0, 0], 0), entry('a', [-1, 0], 12), entry('c', [1, 0])]);
    const sources = [source('b', { offset: 10 }), source('a'), source('c')];
    const expected = composeRegion(g, sources);
    const c = collect(),
        reads = [];
    const run = (bindings, readSource) => packageSources(g, bindings, { ...c, readSource });
    const result = run(sources, s => {
        reads.push(s.resref);
        return s;
    });
    assert.deepEqual(reads, ['a', 'b', 'c', 'a', 'b', 'c']);
    assert.deepEqual(result.overview.region.areaIndex, expected.region.areaIndex);
    assert.deepEqual(result.overview.region.routes, expected.region.routes);
    assert.deepEqual(result.overview.region.seams, expected.region.seams);
    assert.deepEqual(result.overview.region.physicalElevationRange, expected.region.physicalElevationRange);
    assert.deepEqual(result.overview.warnings, expected.warnings);
    assert.deepEqual(result.overviewBytes, run([...sources].reverse(), s => s).overviewBytes);
    for (const area of expected.areas) assert.deepEqual(verifyDetail(c.details.get(area.id), result.overview, area.id).areas, [area]);
    let count = 0;
    assert.throws(() => run(sources, s => (++count > sources.length ? { ...s, sha256: sha('changed') } : s)), /between passes/);
    const changed = source('b');
    changed.doc.layers[0].opacity = 0.2;
    assert.throws(() => run([sources[1], changed], s => s), /Conflicting layer/);
});

test('safe filenames and impossible square lattice fail explicitly', () => {
    assert.match(detailURL('../A/../x'), /^details\/h-[a-f0-9]{64}\.json$/);
    assert.notEqual(detailURL('A'), detailURL('a'));
    const g = grid([entry('a', [0, 0], 0)]);
    const doc = composeRegion(g, [source('a', { nx: 8, ny: 6, spacing: 10 })]);
    assert.throws(() => packageRegion(doc, { maxSide: 4 }), /square spacing/);
    assert.throws(() => packageRegion(doc, { maxSide: 1 }), /max-side/);
});

test('169 loaded areas, full grids produced one at a time, lightweight root', () => {
    const bindings = Array.from({ length: 169 }, (_, i) => ({ resref: 'cell-' + i, coord: [(i % 13) - 6, Math.floor(i / 13) - 6] }));
    const g = grid(bindings.map(b => entry(b.resref, b.coord, 0)));
    let chunks = 0,
        detailBytes = 0;
    const result = packageSources(g, bindings, {
        maxSide: 33,
        readSource: b => source(b.resref, { nx: 257, ny: 257, spacing: 1.25, extras: false }),
        onDetail: ({ bytes }) => {
            chunks++;
            detailBytes += bytes.length;
        },
    });
    assert.equal(chunks, 169);
    assert.equal(result.overview.areas.length, 169);
    assert.equal(result.overview.region.areaIndex.length, 169);
    assert.equal(result.overview.region.routes.length, 338);
    assert.equal(result.receipt.fullElevationSamples, 169 * 257 ** 2);
    assert.equal(result.receipt.overviewElevationSamples, 169 * 33 ** 2);
    assert.equal(result.receipt.detailBytes, detailBytes);
    assert.ok(result.overviewBytes.length < detailBytes / 10);
    assert.ok(result.overview.areas.every(a => a.elevation.values.length === 33 ** 2 && a.rasters.length === 1));
});

test('CLI exact deterministic files, direct and composed mode, exclusive path and symlink refusal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'procedural-package-'));
    try {
        const cli = fileURLToPath(new URL('../procedural/package-region.mjs', import.meta.url));
        const a = source('a'),
            b = source('b');
        const g = grid([entry('a', [-1, 0], 0), entry('b', [0, 0])]);
        const ap = join(dir, 'a.json'),
            bp = join(dir, 'b.json'),
            gp = join(dir, 'grid.json'),
            cp = join(dir, 'region.json');
        const aBytes = JSON.stringify(a.doc),
            bBytes = JSON.stringify(b.doc);
        await writeFile(ap, aBytes);
        await writeFile(bp, bBytes);
        await writeFile(gp, JSON.stringify(g));
        await writeFile(cp, JSON.stringify(composeRegion(g, [a, b])));
        const out = join(dir, 'out'),
            other = join(dir, 'other'),
            composed = join(dir, 'composed');
        const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
        const args = ['--grid', gp, '--area', 'a=' + ap, '--area', 'b=' + bp];
        const first = run([...args, '--out', out]);
        assert.equal(first.status, 0, first.stderr);
        const second = run(['--grid', gp, '--area', 'b=' + bp, '--area', 'a=' + ap, '--out', other]);
        assert.equal(second.status, 0, second.stderr);
        const third = run([cp, '--out', composed]);
        assert.equal(third.status, 0, third.stderr);
        const root = await readFile(join(out, 'overview.json'));
        assert.deepEqual(root, await readFile(join(other, 'overview.json')));
        assert.deepEqual(await readFile(join(out, 'receipt.json')), await readFile(join(other, 'receipt.json')));
        const o = JSON.parse(root);
        for (const id of ['a', 'b']) {
            const url = o.region.streaming.detailSources[id].url;
            const detail = await readFile(join(out, url));
            assert.deepEqual(detail, await readFile(join(other, url)));
            assert.equal(verifyDetail(detail, o, id).areas[0].id, id);
        }
        assert.notEqual(run([...args, '--out', out]).status, 0);
        assert.notEqual(run([cp, '--out', ap]).status, 0);
        const link = join(dir, 'link');
        await symlink(ap, link);
        assert.notEqual(run([link, '--out', join(dir, 'bad')]).status, 0);
        const parent = join(dir, 'parent'),
            alias = join(dir, 'alias');
        await mkdir(parent);
        await symlink(parent, alias, 'dir');
        assert.notEqual(run([cp, '--out', join(alias, 'bad')]).status, 0);
        assert.equal(await readFile(ap, 'utf8'), aBytes);
        assert.deepEqual(root, await readFile(join(out, 'overview.json')));
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
