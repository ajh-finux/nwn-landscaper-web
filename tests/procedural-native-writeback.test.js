// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertArea } from '../procedural/model.js';
import { composeRegion } from '../procedural/region.js';
import { generateRegion } from '../procedural/generate.js';
import { prepareNativeWriteback } from '../procedural/native-writeback.js';
import './importmap.js';
const { Area, WET_DEPTH } = await import('../js/area.js');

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

function buildFixture({
    blendAt = null,
    sourceKind = 'landscaper-area',
    layerWeight = 1,
    routeKind = 'road',
    existingWater = false,
    waterOverlap = false,
    paintOwnership = false,
    forestExemplar = false,
} = {}) {
    const inputs = [
        { resref: 'a', name: 'native_a', coord: [0, 0], datum: 5, height: 10 },
        { resref: 'b', name: 'native_b', coord: [1, 0], datum: 12, height: 25 },
    ];
    const sources = [];
    const bindings = [];
    for (const [i, input] of inputs.entries()) {
        const saved = savedArea(input.name, input.datum, input.height, blendAt === null ? null : (blendAt[i] ?? null));
        if (existingWater || waterOverlap) {
            const j = waterOverlap ? 24 : 3;
            saved.water.push({ id: 20, i: 3, j, level: input.height + 0.75, bounds: [2, j, 4, j + 1], opaque: { source: 'manual' } });
        }
        if (paintOwnership) saved.paintCurves[0].runs = [[24 * NX + 10, 1, 0, 1]];
        if (forestExemplar === true) Object.assign(saved.objects[0], { model: 'tree_oak', appearance: 42, solid: true, baked: false });
        let originalBinding = {};
        if (forestExemplar === 'original' && i === 0) {
            saved.originals = { removed: [], moved: {}, edited: {} };
            // Same schema as the coordinator's actual /api/originals projection.
            // This isolated fixture does not assert custody of a real GIT/UTP.
            const originals = {
                originals: [
                    {
                        key: 'Placeable List:0:qa_editable_tree',
                        kind: 'placeable',
                        resref: 'plc_tree',
                        model: 'plc_m08',
                        preview: { model: 'plc_m08', appearance: 100, source: 'instance appearance in imported hak/TLK context' },
                        x: 6,
                        y: 6,
                        z: 2,
                        bearing: 0.5,
                        fields: { Static: 0, Useable: 1 },
                        vars: [],
                    },
                ],
            };
            const originalsText = JSON.stringify(originals);
            originalBinding = {
                originals,
                originalsText,
                originalsSource: { path: 'captured-a-originals.json', sha256: sha(originalsText) },
            };
        }
        const text = `${JSON.stringify(saved, null, 2)}\n`;
        const digest = sha(text);
        const converted = convertArea(saved, {
            path: `${input.name}.json`,
            sha256: digest,
            ...(originalBinding.originals
                ? { originals: originalBinding.originals, originalsSource: originalBinding.originalsSource }
                : {}),
        });
        if (sourceKind !== 'landscaper-area') converted.areas[0].source.kind = sourceKind;
        const convertedSha256 = forestExemplar === 'original' ? sha(JSON.stringify(converted)) : digest;
        sources.push({ resref: input.resref, doc: converted, sha256: convertedSha256, dataRef: `${input.name}.json` });
        bindings.push({
            areaId: input.resref,
            path: `/source/${input.name}.json`,
            text,
            sha256: digest,
            byteLength: Buffer.byteLength(text),
            convertedSha256,
            ...originalBinding,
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
        id: routeKind === 'road' ? 'road-global' : 'river-global',
        kind: routeKind,
        layerId: routeKind === 'road' ? 'roads' : 'water',
        enabled: true,
        width: 2,
        geometry: {
            type: 'LineString',
            coordinates: [
                [2, 15, 30],
                [58, 15, 30],
            ],
        },
        properties: routeKind === 'road' ? { crown: 0.03 } : { depth: 1 },
        provenance: { authoring: 'test fixture' },
    });
    region.layers.find(l => l.id === (routeKind === 'road' ? 'roads' : 'water')).weight = layerWeight;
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

test('fractional road influence and out-of-corridor height changes are refused', () => {
    const fractional = buildFixture({ layerWeight: 0.5 });
    assert.throws(() => writeback(fractional), /Fractional road coverage/i);

    const changed = buildFixture();
    const outside = changed.generated.document.areas[0].elevation.values;
    outside[0] += 1;
    assert.throws(() => writeback(changed), /outside explicit road coverage/i);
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

function writeWater(fixture, waterMaterials = { 'river-global': 'cobble' }) {
    return prepareNativeWriteback(fixture.region, fixture.generated, fixture.bindings, { waterMaterials });
}

function surfaceAt(area, k) {
    return Number.isFinite(area.surfaceLevel[k]) ? area.surfaceLevel[k] : null;
}

function assertNativeWater(fixture, result) {
    for (const file of result.files) {
        const original = JSON.parse(fixture.bindings.find(b => b.areaId === file.areaId).text);
        const output = JSON.parse(file.text);
        const sourceArea = Area.fromJSON(original),
            native = Area.fromJSON(output);
        const generated = fixture.generated.document.areas.find(a => a.id === file.areaId);
        const raster = generated.rasters.find(r => r.provenance?.parentRouteId === 'river-global' && r.kind === 'water');
        const summary = result.manifest.areas.find(a => a.areaId === file.areaId);
        for (const key of Object.keys(original)) {
            if (!['heights', 'materials', 'water'].includes(key)) assert.deepEqual(output[key], original[key], key);
        }
        assert.deepEqual(output.water.slice(0, original.water.length), original.water);
        assert.deepEqual(native.water, output.water);
        assert.deepEqual(Area.fromJSON(native.toJSON()).water, native.water);
        for (let k = 0; k < COUNT; k++) {
            const expected = raster.values[k] === null ? surfaceAt(sourceArea, k) : Math.fround(raster.values[k]);
            assert.equal(surfaceAt(native, k), expected, file.areaId + ':' + k);
            const wet = expected !== null && expected - native.heights[k] >= WET_DEPTH;
            assert.equal(Number.isFinite(native.waterLevel[k]), wet, 'native walkable-water threshold');
            assert.equal(native.heights[k], Math.fround(generated.elevation.values[k]));
        }
        const bodies = native.water.slice(original.water.length);
        assert.equal(bodies.length, summary.water.generatedBodyCount);
        assert.equal(new Set(native.water.map(b => b.id)).size, native.water.length);
        for (const b of bodies) {
            assert.equal(b.proceduralWater.routeId, 'river-global');
            assert.equal(b.proceduralWater.areaId, file.areaId);
            assert.equal(b.proceduralWater.sourceSha256, file.sourceSha256);
            assert.equal(b.level + summary.datumM, 30);
            assert.equal(b.level, Math.fround(b.level));
            assert.ok(Array.isArray(b.bounds) && b.bounds.length === 4);
        }
    }
}

test('generated river writes native-local water exactly once across two physical datums and preserves manual water', () => {
    const fixture = buildFixture({ routeKind: 'river', existingWater: true, blendAt: [0, 0] });
    const original = fixture.bindings.map(b => b.text);
    const result = writeWater(fixture);
    assert.equal(result.files.length, 2);
    assertNativeWater(fixture, result);
    for (const summary of result.manifest.areas) {
        assert.ok(summary.water.changed && summary.water.generatedSamples > 0 && summary.water.generatedBodyCount > 0);
        assert.equal(summary.water.sourceBodyCount, 1);
        assert.ok(summary.materialChanges.length > 0);
    }
    assert.deepEqual(writeWater(fixture), result);
    assert.deepEqual(
        fixture.bindings.map(b => b.text),
        original,
    );
});

test('legacy fractional river preview writes a dry bed where the blended bed remains above the flow level', () => {
    const fixture = buildFixture({ routeKind: 'river', existingWater: true, layerWeight: 0.5 });
    const result = writeWater(fixture);
    assertNativeWater(fixture, result);
    const dry = result.manifest.areas.find(a => a.areaId === 'b');
    assert.ok(dry.water.bedSamples > 0);
    assert.equal(dry.water.generatedSamples, 0);
    assert.equal(dry.water.generatedBodyCount, 0);
    assert.equal(dry.water.changed, false);
    assert.ok(dry.elevationChanges.length && dry.materialChanges.length);
    assert.deepEqual(JSON.parse(result.files.find(f => f.areaId === 'b').text).water, JSON.parse(fixture.bindings[1].text).water);
});

test('section-varying river stages the exact typed bed footprint, including dry samples', () => {
    const fixture = buildFixture({ routeKind: 'river', existingWater: true, layerWeight: 0.5 });
    const route = fixture.region.region.routes.find(r => r.id === 'river-global');
    // The 4m-wide section must end clear of the unconverted cell at x=60.
    route.geometry = {
        type: 'LineString',
        coordinates: [
            [2, 15, 30],
            [30, 15, 30],
            [55, 15, 30],
        ],
    };
    route.properties = {
        ...route.properties,
        spline: {
            type: 'cubic-bezier',
            anchors: [
                { id: 'bed-a', x: 2, y: 15, z: 30, outgoing: { x: 9, y: 0 } },
                { id: 'bed-b', x: 30, y: 15, z: 30, incoming: { x: -9, y: 0 }, outgoing: { x: 9, y: 0 } },
                { id: 'bed-c', x: 55, y: 15, z: 30, incoming: { x: -8, y: 0 } },
            ],
        },
        sections: [
            { id: 'bed-section-a', startAnchorId: 'bed-a', endAnchorId: 'bed-b', properties: { width: 2, depth: 1 } },
            { id: 'bed-section-b', startAnchorId: 'bed-b', endAnchorId: 'bed-c', properties: { width: 4, depth: 3 } },
        ],
    };
    fixture.generated = generateRegion(fixture.region);
    assert.deepEqual(fixture.generated.report.unsupportedFeatures, []);
    assert.equal(fixture.generated.report.routes.find(r => r.id === route.id)?.status, 'generated');
    const result = writeWater(fixture);
    assertNativeWater(fixture, result);
    let wet = 0,
        dry = 0;
    for (const file of result.files) {
        const source = JSON.parse(fixture.bindings.find(b => b.areaId === file.areaId).text);
        const staged = JSON.parse(file.text);
        const preview = fixture.generated.document.areas.find(a => a.id === file.areaId);
        const bed = preview.rasters.find(r => r.kind === 'water-bed-coverage' && r.provenance?.parentRouteId === route.id);
        const surface = preview.rasters.find(r => r.kind === 'water' && r.provenance?.parentRouteId === route.id);
        assert.ok(bed && surface);
        const report = fixture.generated.report.routes.find(r => r.id === route.id).areas.find(a => a.areaId === file.areaId);
        const summary = result.manifest.areas.find(a => a.areaId === file.areaId);
        assert.equal(bed.values.filter(v => v === 1).length, report.samples);
        assert.equal(summary.water.bedSamples, report.samples);
        const oldMaterials = Buffer.from(source.materials, 'base64');
        const newMaterials = Buffer.from(staged.materials, 'base64');
        const oldHeights = readF32(source.heights);
        const newHeights = readF32(staged.heights);
        for (let k = 0; k < COUNT; k++) {
            if (bed.values[k] === 1) {
                assert.equal(newMaterials[k], source.palette.indexOf('cobble'));
                if (surface.values[k] === null) dry++;
                else wet++;
            } else {
                assert.equal(surface.values[k], null);
                assert.equal(newHeights[k], oldHeights[k]);
                assert.equal(newMaterials[k], oldMaterials[k]);
            }
        }
    }
    assert.ok(wet > 0 && dry > 0);
    assert.deepEqual(writeWater(fixture), result);
    // Corrupt an otherwise valid mask without altering the route report.
    const bed = fixture.generated.document.areas[1].rasters.find(r => r.kind === 'water-bed-coverage');
    const k = bed.values.findIndex(v => v === 1);
    bed.values[k] = null;
    assert.throws(() => writeWater(fixture), /coverage disagrees with generation report/i);
});

test('water mapping, ownership, conflicting water and invalid levels fail closed', () => {
    const fixture = buildFixture({ routeKind: 'river' });
    assert.throws(() => writeWater(fixture, {}), /material mapping/i);
    assert.throws(() => writeWater(fixture, { 'river-global': 'missing' }), /existing palette/i);
    assert.throws(() => writeWater(buildFixture({ routeKind: 'river', blendAt: [24 * NX + 10, null] })), /active blend ownership/i);
    assert.throws(() => writeWater(buildFixture({ routeKind: 'river', paintOwnership: true })), /paint ownership/i);
    assert.throws(() => writeWater(buildFixture({ routeKind: 'river', waterOverlap: true })), /existing water/i);
    const raster = fixture.generated.document.areas[0].rasters.find(r => r.provenance?.parentRouteId === 'river-global');
    const k = raster.values.findIndex(v => v !== null);
    raster.values[k] = fixture.generated.document.areas[0].elevation.values[k];
    assert.throws(() => writeWater(fixture), /water surface|water level/i);
});

test('water CLI atomically stages real two-area output, deterministic repeat, dry reset and refusal', async () => {
    const fixture = buildFixture({ routeKind: 'river', existingWater: true });
    const dir = await mkdtemp(join(tmpdir(), 'finux-water-writeback-'));
    try {
        const regionPath = join(dir, 'region.json'),
            previewPath = join(dir, 'preview.json'),
            reportPath = join(dir, 'report.json'),
            materialsPath = join(dir, 'water-materials.json');
        const sourceA = join(dir, 'native_a.json'),
            sourceB = join(dir, 'native_b.json');
        const cli = fileURLToPath(new URL('../procedural/native-writeback.mjs', import.meta.url));
        await writeFile(sourceA, fixture.bindings[0].text);
        await writeFile(sourceB, fixture.bindings[1].text);
        async function inputs(f) {
            await writeFile(regionPath, JSON.stringify(f.region));
            await writeFile(previewPath, JSON.stringify(f.generated.document));
            await writeFile(reportPath, JSON.stringify(f.generated.report));
            await writeFile(materialsPath, JSON.stringify({ 'river-global': 'cobble' }));
        }
        const run = out =>
            spawnSync(
                process.execPath,
                [
                    cli,
                    regionPath,
                    previewPath,
                    reportPath,
                    '--source',
                    'a=' + sourceA,
                    '--source',
                    'b=' + sourceB,
                    '--water-materials',
                    materialsPath,
                    '--out',
                    out,
                ],
                { encoding: 'utf8' },
            );
        await inputs(fixture);
        const first = join(dir, 'wet'),
            repeat = join(dir, 'repeat'),
            reset = join(dir, 'reset'),
            invalid = join(dir, 'invalid');
        for (const out of [first, repeat]) {
            const r = run(out);
            assert.equal(r.status, 0, r.stderr);
            assert.deepEqual((await readdir(out)).sort(), ['native_a.json', 'native_b.json', 'writeback.json']);
        }
        for (const name of ['native_a.json', 'native_b.json', 'writeback.json'])
            assert.equal(await readFile(join(first, name), 'utf8'), await readFile(join(repeat, name), 'utf8'));
        const pure = writeWater(fixture);
        for (const file of pure.files) assert.equal(await readFile(join(first, file.fileName), 'utf8'), file.text);
        assertNativeWater(fixture, pure);
        assert.notEqual(run(first).status, 0);
        const dry = buildFixture({ routeKind: 'river', existingWater: true, layerWeight: 0.5 });
        await inputs(dry);
        const r = run(reset);
        assert.equal(r.status, 0, r.stderr);
        assert.deepEqual(
            JSON.parse(await readFile(join(reset, 'native_b.json'), 'utf8')).water,
            JSON.parse(fixture.bindings[1].text).water,
        );
        await writeFile(materialsPath, JSON.stringify({ 'river-global': 'bad' }));
        assert.notEqual(run(invalid).status, 0);
        assert.ok(!(await readdir(dir)).includes('invalid'));
        assert.ok(!(await readdir(dir)).some(n => n.includes('.staging-') || n.includes('.writeback-lock')));
        assert.equal(await readFile(sourceA, 'utf8'), fixture.bindings[0].text);
        assert.equal(await readFile(sourceB, 'utf8'), fixture.bindings[1].text);
        assert.equal(await readFile(join(first, 'native_a.json'), 'utf8'), pure.files.find(f => f.areaId === 'a').text);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

function forestCliffFixture({ forest = true, cliff = true, importedOriginal = false } = {}) {
    const fixture = buildFixture({ forestExemplar: importedOriginal ? 'original' : true, existingWater: true, blendAt: [0, 0] });
    const exemplar = fixture.region.areas[0].features.find(f => f.provenance.collection === (importedOriginal ? 'original' : 'object'));
    assert.ok(exemplar);
    const config = { version: 1 };
    fixture.region.region.routes = [
        ...(cliff
            ? [
                  {
                      id: 'cliff-global',
                      kind: 'cliff',
                      layerId: 'roads',
                      enabled: true,
                      width: 4,
                      geometry: {
                          type: 'LineString',
                          coordinates: [
                              [4, 13],
                              [55, 13],
                          ],
                      },
                      properties: { height: 3, falloff: 1, side: 'both', terrainGeneration: config },
                      provenance: { authoring: 'cliff fixture' },
                  },
              ]
            : []),
        ...(forest
            ? [
                  {
                      id: 'forest-global',
                      kind: 'forest-edge',
                      layerId: 'objects',
                      enabled: true,
                      width: 4,
                      geometry: {
                          type: 'LineString',
                          coordinates: [
                              [4, 24],
                              [55, 24],
                          ],
                      },
                      properties: {
                          density: 1,
                          blocking: true,
                          side: 'both',
                          terrainGeneration: {
                              ...config,
                              modelKey: JSON.stringify(['a', exemplar.id]),
                              spacing: 3,
                          },
                      },
                      provenance: { authoring: 'forest fixture' },
                  },
              ]
            : []),
    ];
    // Actual peer generator, not a mocked raster or fabricated placement.
    fixture.generated = generateRegion(fixture.region);
    for (const route of fixture.region.region.routes)
        assert.equal(
            fixture.generated.report.routes.find(r => r.id === route.id)?.status,
            'generated',
            JSON.stringify(fixture.generated.report.unsupportedFeatures),
        );
    const modelKey = JSON.stringify(['a', exemplar.id]);
    // Synthetic receipt for the test catalog; real receipts are captured from
    // the target engine and blueprint resource by the networked coordinator.
    const model = importedOriginal ? 'plc_m08' : 'tree_oak',
        appearance = importedOriginal ? 100 : 42,
        blueprint = importedOriginal ? 'plc_tree' : 'test_oak';
    fixture.forestBlueprints = forest
        ? {
              [modelKey]: {
                  version: 1,
                  sourceSha256: fixture.region.region.sourceHashes.a,
                  model,
                  appearance,
                  blueprint,
                  evidence: {
                      target: 'isolated-test-catalog',
                      blueprint: { resref: blueprint, source: 'game' },
                      blueprintModel: { resref: blueprint, kind: 'placeable', model },
                      placeable: { model, row: appearance, source: 'game' },
                      blueprintAppearance: appearance,
                      blueprintSha256: 'c'.repeat(64),
                  },
              },
          }
        : {};
    return fixture;
}

const writeForestCliff = fixture =>
    prepareNativeWriteback(fixture.region, fixture.generated, fixture.bindings, { forestBlueprints: fixture.forestBlueprints });

function checkForestCliff(fixture, result) {
    assert.equal(result.files.length, 2);
    for (const file of result.files) {
        const original = JSON.parse(fixture.bindings.find(b => b.areaId === file.areaId).text);
        const staged = JSON.parse(file.text);
        const preview = fixture.generated.document.areas.find(a => a.id === file.areaId);
        const summary = result.manifest.areas.find(a => a.areaId === file.areaId);
        const cliff = preview.rasters.find(r => r.kind === 'cliff-coverage');
        const points = preview.features.filter(f => f.provenance?.owner === 'procedural-generation');
        assert.deepEqual(staged.objects, original.objects);
        assert.equal(staged.nextObjectId, original.nextObjectId);
        assert.deepEqual(staged.things.slice(0, original.things.length), original.things);
        for (const key of Object.keys(original))
            if (!['things', 'nextThingId', 'heights'].includes(key)) assert.deepEqual(staged[key], original[key], key);
        const native = Area.fromJSON(staged);
        assert.equal(native.nextThingId, original.nextThingId + points.length);
        assert.equal(native.things.length, original.things.length + points.length);
        const reopened = Area.fromJSON(native.toJSON());
        assert.deepEqual(reopened.things, native.things);
        assert.equal(reopened.nextThingId, native.nextThingId);
        const ids = new Set(original.things.map(o => o.id));
        for (const [i, thing] of native.things.slice(original.things.length).entries()) {
            assert.equal(thing.id, original.nextThingId + i);
            assert.ok(!ids.has(thing.id));
            ids.add(thing.id);
            assert.equal(thing.kind, 'placeable');
            assert.equal(thing.blueprint, Object.values(fixture.forestBlueprints)[0].blueprint);
            assert.deepEqual(thing.fields, { Static: 0, Useable: 1 });
            assert.equal(thing.fields.Appearance, undefined);
            assert.equal(thing.proceduralForest.blockingIntent, true);
            assert.equal(thing.proceduralForest.sourceSha256, file.sourceSha256);
            const feature = points.find(f => f.id === thing.proceduralForest.featureId);
            assert.ok(feature);
            for (const key of ['x', 'y', 'z', 'bearing']) assert.equal(thing[key], feature.properties[key]);
            assert.equal(thing.proceduralForest.modelSource.convertedSha256, fixture.region.region.sourceHashes.a);
            assert.equal(summary.forest.identityMap.find(v => v.featureId === feature.id).nativeThingId, thing.id);
        }
        if (points.length) assert.equal(summary.forest.generatedPlacements, points.length);
        const before = readF32(original.heights);
        for (let k = 0; k < COUNT; k++) {
            assert.equal(native.heights[k], Math.fround(preview.elevation.values[k]));
            if (!cliff || cliff.values[k] === null) assert.equal(native.heights[k], before[k]);
        }
        if (cliff) assert.ok(summary.cliff.changedSamples > 0);
        assert.equal(staged.materials, original.materials);
        assert.equal(staged.blend, original.blend);
        assert.deepEqual(staged.water, original.water);
    }
}

test('actual forest/cliff generator stages editable native things and explicit cliff terrain, preserving source arrays', () => {
    const fixture = forestCliffFixture();
    const original = fixture.bindings.map(b => b.text);
    const result = writeForestCliff(fixture);
    checkForestCliff(fixture, result);
    assert.deepEqual(writeForestCliff(fixture), result);
    assert.deepEqual(
        fixture.bindings.map(b => b.text),
        original,
    );
    const forestOnly = forestCliffFixture({ cliff: false });
    checkForestCliff(forestOnly, writeForestCliff(forestOnly));
    const cliffOnly = forestCliffFixture({ forest: false });
    checkForestCliff(cliffOnly, writeForestCliff(cliffOnly));
});

test('forest/cliff provenance, appearance, collision evidence and out-of-mask changes are refused', () => {
    const fixture = forestCliffFixture();
    const points = fixture.generated.document.areas[0].features.filter(f => f.provenance?.owner === 'procedural-generation');
    const f = points[0];
    const p = f.properties;
    const originalAppearance = p.appearance;
    assert.throws(() => prepareNativeWriteback(fixture.region, fixture.generated, fixture.bindings), /blueprint mapping required/i);
    const receipt = Object.values(fixture.forestBlueprints)[0];
    receipt.evidence.blueprintAppearance = 99;
    assert.throws(() => writeForestCliff(fixture), /blueprint appearance/i);
    receipt.evidence.blueprintAppearance = 42;
    p.appearance = 999;
    assert.throws(() => writeForestCliff(fixture), /verified model|appearance/i);
    p.appearance = originalAppearance;
    f.provenance.modelSource.convertedSha256 = 'f'.repeat(64);
    assert.throws(() => writeForestCliff(fixture), /stale forest model/i);
    f.provenance.modelSource.convertedSha256 = fixture.region.region.sourceHashes.a;
    p.baked = true;
    assert.throws(() => writeForestCliff(fixture), /movable placement/i);
    p.baked = false;
    const oldPoint = { id: f.id, x: p.x, y: p.y, z: p.z, geometry: f.geometry };
    // An exact lattice point within the source tree's 3m clearance, with a
    // self-consistent stable ID and local Z, must still be refused.
    f.id = 'generated:forest:forest-global:1:1';
    p.x = 4.5;
    p.y = 4.5;
    p.z = fixture.region.areas[0].elevation.values[0];
    f.geometry = { type: 'Point', coordinates: [p.x, p.y] };
    assert.throws(() => writeForestCliff(fixture), /source point\/outline clearance/i);
    Object.assign(p, { x: oldPoint.x, y: oldPoint.y, z: oldPoint.z });
    f.id = oldPoint.id;
    f.geometry = oldPoint.geometry;
    const area = fixture.generated.document.areas[0];
    const original = area.elevation.values[0];
    area.elevation.values[0] += 1;
    assert.throws(() => writeForestCliff(fixture), /outside explicit/i);
    area.elevation.values[0] = original;
    const originalFeature = area.features.find(f => f.provenance.collection === 'object');
    originalFeature.properties.x += 1;
    assert.throws(() => writeForestCliff(fixture), /original feature/i);
    originalFeature.properties.x -= 1;
    const stale = fixture.bindings.map(b => ({ ...b }));
    stale[0].sha256 = 'f'.repeat(64);
    assert.throws(
        () => prepareNativeWriteback(fixture.region, fixture.generated, stale, { forestBlueprints: fixture.forestBlueprints }),
        /stale/i,
    );
});

test('imported original tree resref and captured instance preview produce actual native Thing blueprint intent', () => {
    const fixture = forestCliffFixture({ importedOriginal: true });
    const result = writeForestCliff(fixture);
    checkForestCliff(fixture, result);
    assert.notEqual(fixture.region.region.sourceHashes.a, fixture.bindings[0].sha256);
    for (const file of result.files) {
        const source = JSON.parse(fixture.bindings.find(b => b.areaId === file.areaId).text);
        const staged = JSON.parse(file.text);
        const generated = staged.things.slice(source.things.length);
        assert.ok(generated.length > 0);
        assert.deepEqual(staged.originals, source.originals);
        for (const thing of generated) {
            assert.equal(thing.blueprint, 'plc_tree');
            assert.deepEqual(thing.fields, { Static: 0, Useable: 1 });
            const exemplar = thing.proceduralForest.modelSource;
            assert.equal(exemplar.collection, 'original');
            assert.equal(exemplar.blueprintSource, 'original-template-resref');
            assert.equal(exemplar.originalKey, 'Placeable List:0:qa_editable_tree');
            assert.equal(exemplar.preview.model, 'plc_m08');
            assert.equal(exemplar.preview.appearance, 100);
            assert.equal(exemplar.originalsSha256, fixture.bindings[0].originalsSource.sha256);
            assert.equal(exemplar.sourceSha256, fixture.bindings[0].sha256);
            assert.equal(exemplar.convertedSha256, fixture.region.region.sourceHashes.a);
        }
    }
    assert.deepEqual(writeForestCliff(fixture), result);
    const withoutSidecar = fixture.bindings.map(b => {
        const { originals: _o, originalsText: _t, originalsSource: _s, ...binding } = b;
        return binding;
    });
    assert.throws(
        () => prepareNativeWriteback(fixture.region, fixture.generated, withoutSidecar, { forestBlueprints: fixture.forestBlueprints }),
        /original placement sidecar custody/i,
    );
    const receipt = Object.values(fixture.forestBlueprints)[0];
    receipt.blueprint = 'unrelated_tree';
    receipt.evidence.blueprint.resref = 'unrelated_tree';
    receipt.evidence.blueprintModel.resref = 'unrelated_tree';
    assert.throws(() => writeForestCliff(fixture), /blueprint mapping required/i);
    receipt.blueprint = 'plc_tree';
    receipt.evidence.blueprint.resref = 'plc_tree';
    receipt.evidence.blueprintModel.resref = 'plc_tree';
    const generated = fixture.generated.document.areas[0].features.find(f => f.provenance?.owner === 'procedural-generation');
    generated.provenance.modelSource.originalsSha256 = 'f'.repeat(64);
    assert.throws(() => writeForestCliff(fixture), /imported original forest blueprint\/preview evidence/i);
});

test('real forest/cliff CLI stages two areas, preserves originals, repeats deterministically and resets from originals', async () => {
    const fixture = forestCliffFixture();
    const pure = writeForestCliff(fixture);
    const dir = await mkdtemp(join(tmpdir(), 'finux-forest-cliff-writeback-'));
    try {
        const regionPath = join(dir, 'region.json'),
            previewPath = join(dir, 'preview.json'),
            reportPath = join(dir, 'report.json');
        const sourceA = join(dir, 'native_a.json'),
            sourceB = join(dir, 'native_b.json'),
            blueprintPath = join(dir, 'forest-blueprints.json');
        const cli = fileURLToPath(new URL('../procedural/native-writeback.mjs', import.meta.url));
        await writeFile(sourceA, fixture.bindings[0].text);
        await writeFile(sourceB, fixture.bindings[1].text);
        async function inputs(f) {
            await writeFile(regionPath, JSON.stringify(f.region));
            await writeFile(previewPath, JSON.stringify(f.generated.document));
            await writeFile(reportPath, JSON.stringify(f.generated.report));
            await writeFile(blueprintPath, JSON.stringify(f.forestBlueprints));
        }
        const run = out =>
            spawnSync(
                process.execPath,
                [
                    cli,
                    regionPath,
                    previewPath,
                    reportPath,
                    '--source',
                    'a=' + sourceA,
                    '--source',
                    'b=' + sourceB,
                    '--forest-blueprints',
                    blueprintPath,
                    '--out',
                    out,
                ],
                { encoding: 'utf8' },
            );
        await inputs(fixture);
        const first = join(dir, 'first'),
            repeat = join(dir, 'repeat'),
            reset = join(dir, 'reset'),
            invalid = join(dir, 'invalid');
        for (const out of [first, repeat]) {
            const r = run(out);
            assert.equal(r.status, 0, r.stderr);
            assert.deepEqual((await readdir(out)).sort(), ['native_a.json', 'native_b.json', 'writeback.json']);
        }
        for (const name of ['native_a.json', 'native_b.json', 'writeback.json'])
            assert.equal(await readFile(join(first, name), 'utf8'), await readFile(join(repeat, name), 'utf8'));
        for (const file of pure.files) assert.equal(await readFile(join(first, file.fileName), 'utf8'), file.text);
        const forestDisabled = forestCliffFixture({ forest: false });
        await inputs(forestDisabled);
        const r = run(reset);
        assert.equal(r.status, 0, r.stderr);
        const original = JSON.parse(fixture.bindings[0].text);
        const resetArea = JSON.parse(await readFile(join(reset, 'native_a.json'), 'utf8'));
        assert.deepEqual(resetArea.objects, original.objects);
        assert.equal(resetArea.nextObjectId, original.nextObjectId);
        assert.deepEqual(resetArea.things, original.things);
        assert.equal(resetArea.nextThingId, original.nextThingId);
        await inputs(fixture);
        const bad = fixture.generated.document.areas[0].features.find(f => f.provenance?.owner === 'procedural-generation');
        bad.provenance.modelSource.sourceSha256 = 'f'.repeat(64);
        await writeFile(previewPath, JSON.stringify(fixture.generated.document));
        assert.notEqual(run(invalid).status, 0);
        assert.ok(!(await readdir(dir)).includes('invalid'));
        assert.ok(!(await readdir(dir)).some(n => n.includes('.staging-') || n.includes('.writeback-lock')));
        assert.equal(await readFile(sourceA, 'utf8'), fixture.bindings[0].text);
        assert.equal(await readFile(sourceB, 'utf8'), fixture.bindings[1].text);
        assert.equal(await readFile(join(first, 'native_a.json'), 'utf8'), pure.files[0].text);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
