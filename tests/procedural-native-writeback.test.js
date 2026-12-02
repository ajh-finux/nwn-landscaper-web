// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertArea } from '../procedural/model.js';
import { composeRegion } from '../procedural/region.js';
import { generateRegion } from '../procedural/generate.js';
import { prepareNativeWriteback } from '../procedural/native-writeback.js';

const NX = 49;
const NY = 49;
const COUNT = NX * NY;
const sha = text => createHash('sha256').update(text).digest('hex');
const f32Bytes = values => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((v, i) => {
        bytes.writeFloatLE(v, i * 4);
    });
    return bytes;
};
const b64 = bytes => Buffer.from(bytes).toString('base64');
const readF32 = text => {
    const bytes = Buffer.from(text, 'base64');
    return Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
};

function savedArea(name, datum, height, blendAt = null) {
    const heights = f32Bytes(Array(COUNT).fill(height));
    const materials = Buffer.alloc(COUNT);
    let blend;
    if (blendAt !== null) {
        const bytes = Buffer.alloc(COUNT * 2);
        bytes.writeUInt16LE((64 << 8) | 1, blendAt * 2);
        blend = b64(bytes);
    }
    return {
        name,
        tiles: 3,
        tilesY: 3,
        heights: b64(heights),
        materials: b64(materials),
        ...(blend ? { blend } : {}),
        palette: ['@import:oldtown', 'cobble'],
        chasm: null,
        water: [],
        atmosphere: { fog: 'retained', density: 0.2 },
        shadow: null,
        objects: [{ id: 7, model: '@import:oldtown:oak', x: 4, y: 5, z: height, bearing: 0.25, scale: 1, custom: { retained: true } }],
        things: [{ id: 9, kind: 'door', x: 6, y: 5, bearing: 0, tag: 'front-door', targetArea: 'b', targetWaypoint: 'arrive' }],
        paintCurves: [
            {
                id: 'courtyard',
                closed: true,
                fill: true,
                anchors: [
                    { x: 3, y: 3 },
                    { x: 9, y: 3 },
                    { x: 6, y: 9 },
                ],
                texture: 'cobble',
            },
        ],
        originals: {
            removed: ['Placeable List:2'],
            moved: { 'Placeable List:1': { x: 7, y: 8 } },
            edited: { 'Placeable List:1': { tag: 'retained-original' } },
        },
        groups: [{ id: 'house', name: 'House', members: ['object:7', 'thing:9'] }],
        settings: { areaSetting: 'preserve-exactly', encounterMode: 'custom' },
        module: 'hrafnvik',
        entrances: [{ id: 3, tag: 'main', x: 6, y: 5 }],
        nextObjectId: 8,
        nextThingId: 10,
        underlay: { source: 'original-reference', image: 'north-bank.png', sha256: 'd'.repeat(64) },
        FX_WORLD_Z0: datum,
        created: '2026-11-30T00:00:00Z',
        kind: 'surface',
    };
}

function buildFixture({ blendAt = null, sourceKind = 'landscaper-area', layerWeight = 1 } = {}) {
    const inputs = [
        { resref: 'a', name: 'native_a', coord: [0, 0], datum: 5, height: 10 },
        { resref: 'b', name: 'native_b', coord: [1, 0], datum: 12, height: 25 },
    ];
    const sources = [];
    const bindings = [];
    for (const [i, input] of inputs.entries()) {
        const saved = savedArea(input.name, input.datum, input.height, blendAt === null ? null : (blendAt[i] ?? null));
        const text = `${JSON.stringify(saved, null, 2)}\n`;
        const digest = sha(text);
        const converted = convertArea(saved, { path: `${input.name}.json`, sha256: digest });
        if (sourceKind !== 'landscaper-area') converted.areas[0].source.kind = sourceKind;
        sources.push({ resref: input.resref, doc: converted, sha256: digest, dataRef: `${input.name}.json` });
        bindings.push({
            areaId: input.resref,
            path: `/source/${input.name}.json`,
            text,
            sha256: digest,
            byteLength: Buffer.byteLength(text),
        });
    }
    const grid = {
        format: 1,
        id: 'writeback-test',
        name: 'Writeback test',
        area_tiles: [3, 3],
        areas: [
            ...inputs.map(({ resref, name, coord, datum }) => ({ resref, name, coord, vertical_datum_m: datum })),
            { resref: 'unconverted', name: 'Unconverted placeholder', coord: [2, 0] },
        ],
    };
    const region = composeRegion(grid, sources, { gridSha256: 'e'.repeat(64) });
    region.region.routes.push({
        id: 'road-global',
        kind: 'road',
        layerId: 'roads',
        enabled: true,
        width: 2,
        geometry: {
            type: 'LineString',
            coordinates: [
                [2, 15, 30],
                [58, 15, 30],
            ],
        },
        properties: { crown: 0.03 },
        provenance: { authoring: 'test fixture' },
    });
    region.layers.find(l => l.id === 'roads').weight = layerWeight;
    const generated = generateRegion(region);
    return { region, generated, bindings };
}

function writeback(fixture, roadMaterials = { 'road-global': 'cobble' }, bindings = fixture.bindings) {
    return prepareNativeWriteback(fixture.region, fixture.generated, bindings, { roadMaterials });
}

test('two-area road writeback patches only native-local heights and explicit existing palette materials', () => {
    const fixture = buildFixture();
    const before = fixture.bindings.map(b => b.text);
    const result = writeback(fixture);
    assert.equal(result.files.length, 2);
    assert.deepEqual(
        fixture.bindings.map(b => b.text),
        before,
    );
    assert.deepEqual(
        result.files.map(f => f.fileName),
        ['native_a.json', 'native_b.json'],
    );
    assert.equal(result.manifest.format, 'finux-native-writeback');
    assert.equal(result.manifest.kind, 'offline-staged-editable-area-json');
    assert.equal(result.manifest.areas.length, 2);
    assert.deepEqual(result.manifest.sourceHashes, fixture.region.region.sourceHashes);
    assert.deepEqual(result.manifest.roadMaterials, { 'road-global': 'cobble' });
    assert.match(result.manifest.frameRule, /already native-local/);
    assert.equal(result.manifest.sourceSeams[0].maxAbsDeltaM, 22);
    assert.equal(result.manifest.previewSeamConflicts[0].beforeMaxDifference, 22);
    assert.equal(result.manifest.previewSeamConflicts[0].afterMaxDifference, 22);

    const expected = [
        { index: 24 * NX + (NX - 1), native: 25.03, physical: 30.03, datum: 5 },
        { index: 24 * NX, native: 18.03, physical: 30.03, datum: 12 },
    ];
    for (let i = 0; i < result.files.length; i++) {
        const file = result.files[i],
            original = JSON.parse(fixture.bindings[i].text),
            staged = JSON.parse(file.text);
        for (const key of Object.keys(original)) {
            if (key !== 'heights' && key !== 'materials') assert.deepEqual(staged[key], original[key], `changed field ${key}`);
        }
        const heights = readF32(staged.heights);
        const sourceHeights = readF32(original.heights);
        const materials = Buffer.from(staged.materials, 'base64');
        const sourceMaterials = Buffer.from(original.materials, 'base64');
        assert.ok(Math.abs(heights[expected[i].index] - expected[i].native) < 1e-5);
        assert.ok(Math.abs(heights[expected[i].index] + expected[i].datum - expected[i].physical) < 1e-5);
        assert.equal(materials[expected[i].index], 1);
        const summary = result.manifest.areas.find(a => a.areaId === file.areaId);
        const heightChanged = new Set(summary.elevationChanges.map(change => change.index));
        const materialChanged = new Set(summary.materialChanges.map(change => change.index));
        for (let k = 0; k < COUNT; k++) {
            if (!heightChanged.has(k)) assert.equal(heights[k], sourceHeights[k], `unlisted height sample ${k}`);
            if (!materialChanged.has(k)) assert.equal(materials[k], sourceMaterials[k], `unlisted material sample ${k}`);
        }
        assert.equal(heights[0], i === 0 ? 10 : 25);
        assert.equal(materials[0], 0);
        assert.ok(summary.elevationChanges.length > 0);
        assert.ok(summary.materialChanges.length > 0);
        assert.equal(summary.changedSampleCount, new Set([...heightChanged, ...materialChanged]).size);
        assert.equal(summary.datumM, expected[i].datum);
        assert.equal(summary.water.changed, false);
        assert.equal(summary.water.generatedSamples, 0);
    }
    // The unconverted third cell does not block a road whose corridor stays inside the two assigned loaded areas.
    assert.equal(fixture.generated.report.routes.find(r => r.id === 'road-global').status, 'generated');
    assert.equal(fixture.generated.report.affectedAreas.length, 2);
});

test('saved-area patch preserves imports, doors, IDs, overrides, curves, settings and underlay provenance', () => {
    const fixture = buildFixture();
    const result = writeback(fixture);
    for (const file of result.files) {
        const original = JSON.parse(fixture.bindings.find(b => b.areaId === file.areaId).text);
        const staged = JSON.parse(file.text);
        for (const key of [
            'palette',
            'objects',
            'things',
            'originals',
            'groups',
            'paintCurves',
            'settings',
            'module',
            'entrances',
            'nextObjectId',
            'nextThingId',
            'underlay',
            'FX_WORLD_Z0',
            'water',
            'chasm',
            'atmosphere',
        ]) {
            assert.deepEqual(staged[key], original[key], `${key} must be preserved`);
        }
        assert.equal(staged.objects[0].model, '@import:oldtown:oak');
        assert.equal(staged.things[0].kind, 'door');
        assert.equal(staged.things[0].targetWaypoint, 'arrive');
    }
});

test('stale or mismatched source bytes, identity and datum evidence are refused', () => {
    const fixture = buildFixture();
    const stale = fixture.bindings.map(b => ({ ...b }));
    stale[0].sha256 = 'f'.repeat(64);
    assert.throws(() => writeback(fixture, { 'road-global': 'cobble' }, stale), /source hash|stale/i);
    const wrongName = fixture.bindings.map(b => ({ ...b, text: b.text.replace('"name": "native_a"', '"name": "other_a"') }));
    assert.throws(() => writeback(fixture, { 'road-global': 'cobble' }, wrongName), /source hash|identity/i);
    const wrongDatum = buildFixture();
    wrongDatum.region.areas[0].extensions.sourceMetadata.FX_WORLD_Z0 = 99;
    assert.throws(() => writeback(wrongDatum), /FX_WORLD_Z0|datum/i);
});

test('missing, ambiguous or blended material mapping is refused rather than approximated', () => {
    const fixture = buildFixture();
    assert.throws(() => writeback(fixture, {}), /material map|mapping|required/i);
    assert.throws(() => writeback(fixture, { 'road-global': 'missing-texture' }), /existing palette/i);
    const blended = buildFixture({ blendAt: [24 * NX + 20, null] });
    assert.throws(() => writeback(blended), /active blend ownership/i);
});

test('fractional road influence, out-of-corridor height changes and river outputs are refused', () => {
    const fractional = buildFixture({ layerWeight: 0.5 });
    assert.throws(() => writeback(fractional), /Fractional road coverage/i);

    const changed = buildFixture();
    const outside = changed.generated.document.areas[0].elevation.values;
    outside[0] += 1;
    assert.throws(() => writeback(changed), /outside explicit road coverage/i);

    const river = buildFixture();
    river.region.region.routes = [
        {
            id: 'river-global',
            kind: 'river',
            layerId: 'water',
            enabled: true,
            width: 2,
            geometry: {
                type: 'LineString',
                coordinates: [
                    [2, 15, 30],
                    [58, 15, 30],
                ],
            },
            properties: { depth: 1 },
            provenance: {},
        },
    ];
    river.generated = generateRegion(river.region);
    assert.throws(() => writeback(river, { 'river-global': 'cobble' }), /Only generated road routes/i);
});

test('native import descriptors, overview data and source hash mismatches are refused', () => {
    const imported = buildFixture({ sourceKind: 'landscaper-native-import' });
    assert.throws(() => writeback(imported), /saved-area JSON sources/i);

    const overview = buildFixture();
    for (const a of overview.region.areas) a.extensions.proceduralDetail = { level: 'overview', approximate: true };
    for (const a of overview.generated.document.areas) a.extensions.proceduralDetail = { level: 'overview', approximate: true };
    assert.throws(() => writeback(overview), /overview/i);

    const mismatch = buildFixture();
    const unassigned = mismatch.region.region.areaIndex.find(entry => entry.areaId === 'b');
    unassigned.placement.z = null;
    unassigned.frame = { source: 'unassigned', confidence: 'unassigned', nativeDatum: 12 };
    mismatch.generated = generateRegion(mismatch.region);
    assert.throws(() => writeback(mismatch), /generated road route|datum/i);
});

test('byte-preserving patcher refuses BOM and duplicate top-level keys', () => {
    const fixture = buildFixture();
    const bom = fixture.bindings.map(b => ({ ...b }));
    bom[0].text = `\uFEFF${bom[0].text}`;
    assert.throws(() => writeback(fixture, { 'road-global': 'cobble' }, bom), /BOM/i);
    const duplicate = fixture.bindings.map(b => ({ ...b }));
    duplicate[0].text = duplicate[0].text.replace('"name": "native_a",', '"name": "native_a", "name": "native_a",');
    assert.throws(() => writeback(fixture, { 'road-global': 'cobble' }, duplicate), /Duplicate top-level/i);
});

test('CLI publishes the complete staged set atomically and refuses symlinks and existing output', async () => {
    const fixture = buildFixture();
    const dir = await mkdtemp(join(tmpdir(), 'finux-native-writeback-'));
    try {
        const regionPath = join(dir, 'region.json'),
            previewPath = join(dir, 'preview.json');
        const reportPath = join(dir, 'report.json'),
            materialsPath = join(dir, 'road-materials.json');
        const sourceA = join(dir, 'native_a.json'),
            sourceB = join(dir, 'native_b.json');
        const out = join(dir, 'staged');
        await writeFile(regionPath, JSON.stringify(fixture.region));
        await writeFile(previewPath, JSON.stringify(fixture.generated.document));
        await writeFile(reportPath, JSON.stringify(fixture.generated.report));
        await writeFile(materialsPath, JSON.stringify({ 'road-global': 'cobble' }));
        await writeFile(sourceA, fixture.bindings[0].text);
        await writeFile(sourceB, fixture.bindings[1].text);
        const cli = fileURLToPath(new URL('../procedural/native-writeback.mjs', import.meta.url));
        const run = (destination, sourceAPath = sourceA) =>
            spawnSync(
                process.execPath,
                [
                    cli,
                    regionPath,
                    previewPath,
                    reportPath,
                    '--source',
                    `a=${sourceAPath}`,
                    '--source',
                    `b=${sourceB}`,
                    '--road-materials',
                    materialsPath,
                    '--out',
                    destination,
                ],
                { encoding: 'utf8' },
            );
        const result = run(out);
        assert.equal(result.status, 0, result.stderr);
        const manifest = JSON.parse(await readFile(join(out, 'writeback.json'), 'utf8'));
        assert.equal(manifest.outputFiles.length, 2);
        assert.ok(manifest.outputFiles.every(f => /^[a-f0-9]{64}$/.test(f.sha256)));
        assert.ok(JSON.parse(await readFile(join(out, 'native_a.json'), 'utf8')).heights);
        assert.ok(JSON.parse(await readFile(join(out, 'native_b.json'), 'utf8')).materials);
        assert.notEqual(run(out).status, 0);
        const alias = join(dir, 'alias-a.json');
        await symlink(sourceA, alias);
        const refused = run(join(dir, 'symlink-output'), alias);
        assert.notEqual(refused.status, 0);
        assert.equal(await readFile(sourceA, 'utf8'), fixture.bindings[0].text);
        assert.equal(await readFile(sourceB, 'utf8'), fixture.bindings[1].text);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
