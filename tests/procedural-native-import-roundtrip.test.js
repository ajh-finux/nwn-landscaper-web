// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertArea } from '../procedural/model.js';
import { composeRegion } from '../procedural/region.js';
import { verifyForestReceipt } from '../procedural/native-import-receipts.js';
import {
    bindNativeImport,
    normalizeNativeDescriptor,
    prepareImportedRoundtrip,
    jsonBytes,
    sha256,
} from '../procedural/native-import-roundtrip.js';

const N = 49 * 49;
function fixture() {
    const inputs = [0, 1].map(i => {
        const alias = 'r000000' + i;
        const resref = 'hv_wg_' + (4 + i) + '_5';
        const datum = i ? 12 : 5,
            height = i ? 25 : 10;
        const h = {
            name: alias,
            tiles: 3,
            tilesY: 3,
            spacing: 0.625,
            width: 49,
            height: 49,
            imported: true,
            data: alias + '.f32',
            materials: alias + '.materials',
            palette: ['@import:' + alias],
            import: { name: alias },
            water: [],
            objects: [{ id: 7, model: '@import:' + alias + ':0000_1', x: 4, y: 5, z: height, bearing: 0.25, scale: 1 }],
            atmosphere: { fog: 'retained', density: 0.2 },
            shadow: null,
            settings: { vars: [{ name: 'FX_WORLD_Z0', type: 'float', value: datum }] },
            module: 'hrafnvik',
            kind: 'surface',
        };
        const grids = { heights: Buffer.alloc(N * 4), materials: Buffer.alloc(N) };
        for (let k = 0; k < N; k++) grids.heights.writeFloatLE(height, k * 4);
        const descriptorBytes = jsonBytes(h);
        const originals = {
            originals: [
                { key: 'Door List:0:door', kind: 'door', tag: 'door', x: 5, y: 6, z: height, bearing: 0 },
                { key: 'Placeable List:0:old', kind: 'placeable', tag: 'old', x: 7, y: 8, z: height, bearing: 0 },
            ],
        };
        const originalsBytes = jsonBytes(originals);
        const norm = normalizeNativeDescriptor(h, grids);
        const convertedBytes = jsonBytes(
            convertArea(norm.value, {
                path: 'exports/' + alias + '.json',
                sha256: sha256(descriptorBytes),
                nativeImport: norm.nativeImport,
                originals,
                originalsSource: { path: 'originals/' + alias + '.json', sha256: sha256(originalsBytes) },
            }),
        );
        const saved = { ...norm.value };
        for (const key of ['data', 'spacing', 'width', 'height', 'imported', 'import']) delete saved[key];
        saved.things = [{ id: 9, kind: 'door', x: 6, y: 5, bearing: 0, tag: 'front', targetArea: 'hv_wg_5_5', targetWaypoint: 'arrive' }];
        saved.groups = [{ id: 'house', name: 'House', members: ['object:7', 'thing:9'] }];
        saved.nextObjectId = 8;
        saved.nextThingId = 10;
        saved.originals = {
            removed: ['Placeable List:0:old'],
            moved: { 'Door List:0:door': { x: 7, y: 8 } },
            edited: { 'Door List:0:door': { tag: 'retained-original' } },
        };
        return {
            alias,
            resref,
            descriptorBytes,
            grids,
            originalsBytes,
            convertedBytes,
            savedBytes: i === 0 ? jsonBytes(saved) : undefined,
            sidecarFiles: ['obj_0000_1.json'],
        };
    });
    const grid = {
        format: 1,
        id: 'roundtrip-test',
        name: 'Roundtrip test',
        area_tiles: [3, 3],
        areas: inputs.map((a, i) => ({ resref: a.resref, name: a.alias, coord: [i, 0], vertical_datum_m: i ? 12 : 5 })),
    };
    const gridBytes = jsonBytes(grid);
    const region = composeRegion(
        grid,
        inputs.map(a => ({ resref: a.resref, doc: JSON.parse(a.convertedBytes), sha256: sha256(a.convertedBytes) })),
        { gridSha256: sha256(gridBytes) },
    );
    const editsBytes = jsonBytes({
        format: 'finux-region-edits',
        version: 1,
        regionId: grid.id,
        sourceHashes: region.region.sourceHashes,
        routes: [
            {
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
                provenance: { authoring: 'fixture' },
            },
        ],
    });
    return {
        inputs,
        gridBytes,
        editsBytes,
        roadMaterials: { 'road-global': 'cobble' },
        catalogIds: new Set(['cobble']),
        adapterContract: 'legacy-saved-hash-v1',
    };
}

test('two native areas regenerate from exact binary custody, retaining aliases, edits, groups, and physical seams', () => {
    const f = fixture();
    const source = f.inputs.map(a => sha256(a.descriptorBytes));
    const r = prepareImportedRoundtrip(f);
    assert.equal(r.patched.files.length, 2);
    for (let i = 0; i < 2; i++) {
        const b = r.bindings[i],
            out = JSON.parse(r.patched.files.find(x => x.areaId === b.resref).text);
        assert.equal(out.name, b.alias);
        assert.equal(out.imported, undefined);
        assert.equal(out.data, undefined);
        assert.deepEqual(out.palette, ['@import:' + b.alias, 'cobble']);
        for (const key of ['objects', 'things', 'originals', 'groups', 'settings', 'nextObjectId', 'nextThingId'])
            assert.deepEqual(out[key], b.saved[key]);
        const sample = 24 * 49 + (i === 0 ? 48 : 0);
        const heights = Buffer.from(out.heights, 'base64');
        assert.ok(Math.abs(heights.readFloatLE(sample * 4) + (i ? 12 : 5) - 30.03) < 1e-5);
        assert.equal(Buffer.from(out.materials, 'base64')[sample], 1);
        assert.equal(heights.readFloatLE(0), i ? 25 : 10);
        assert.equal(r.provenance.nativeConvertedHashes[b.resref], sha256(f.inputs[i].convertedBytes));
        assert.notEqual(b.savedSha256, b.convertedSha256);
    }
    assert.deepEqual(
        f.inputs.map(a => sha256(a.descriptorBytes)),
        source,
    );
    assert.equal(r.bindings[0].saved.originals.removed[0], 'Placeable List:0:old');
    assert.deepEqual(r.bindings[0].saved.groups[0].members, ['object:7', 'thing:9']);
});

test('native binding rejects changed binary, converted and original bytes, missing model and material', () => {
    const f = fixture(),
        a = f.inputs[0];
    const bind = b => bindNativeImport(b, ['cobble'], f.catalogIds);
    const badGrid = Buffer.from(a.grids.heights);
    badGrid.writeFloatLE(99, 0);
    assert.throws(() => bind({ ...a, grids: { ...a.grids, heights: badGrid } }), /exact reconstruction/);
    const doc = JSON.parse(a.convertedBytes);
    doc.areas[0].elevation.values[0] += 1;
    assert.throws(() => bind({ ...a, convertedBytes: jsonBytes(doc) }), /exact reconstruction/);
    assert.throws(() => bind({ ...a, originalsBytes: jsonBytes({ originals: [] }) }), /source hash mismatch/);
    assert.throws(() => bind({ ...a, sidecarFiles: [] }), /model payload/);
    assert.throws(() => bindNativeImport(a, ['unknown'], f.catalogIds), /exact staged texture/);
    const grid = JSON.parse(f.gridBytes);
    grid.areas[0].vertical_datum_m = 900;
    assert.throws(() => prepareImportedRoundtrip({ ...f, gridBytes: jsonBytes(grid) }), /FX_WORLD_Z0|datum/);
});

// Integration fixtures require the generator and water/forest worker returns.
// Use the real catalog IDs, with small stage-only stand-in image bytes.
function extendedFixture(mode) {
    const f = fixture();
    f.adapterContract = 'converted-hash-v2';
    f.catalogIds = new Set(['floorCobble', 'dirtGravel']);
    const edits = JSON.parse(f.editsBytes);
    f.roadMaterials = {};
    if (mode === 'mixed' || mode === 'mixed-with-override') {
        f.roadMaterials = { 'road-global': 'floorCobble' };
        edits.routes.push({
            id: 'river-global',
            kind: 'river',
            layerId: 'water',
            enabled: true,
            width: 2,
            geometry: {
                type: 'LineString',
                coordinates: [
                    [2, 24, 28],
                    [58, 24, 28],
                ],
            },
            properties: { depth: 2, ...(mode === 'mixed' ? { bedMaterial: 'dirtGravel' } : {}) },
            provenance: {},
        });
        if (mode === 'mixed-with-override') f.waterMaterials = { 'river-global': 'dirtGravel' };
    } else if (mode === 'cliff') {
        edits.routes = [
            {
                id: 'cliff',
                kind: 'cliff',
                layerId: 'roads',
                enabled: true,
                width: 2,
                geometry: {
                    type: 'LineString',
                    coordinates: [
                        [2, 23],
                        [58, 23],
                    ],
                },
                properties: { height: 3, falloff: 0, side: 'both', terrainGeneration: { version: 1 } },
                provenance: {},
            },
        ];
    } else if (mode === 'forest' || mode === 'all-four') {
        const a = f.inputs[0];
        const saved = JSON.parse(a.savedBytes);
        // Explicit native Thing, with no guessed model or appearance.
        saved.things.push({ id: 10, kind: 'placeable', blueprint: 'plc_tree', x: 3, y: 3, bearing: 0, tag: 'source_tree', fields: {} });
        saved.nextThingId = 11;
        a.savedBytes = jsonBytes(saved);
        const source = bindNativeImport(a, [], f.catalogIds);
        const key = JSON.stringify([a.resref, encodeURIComponent(a.resref) + ':' + encodeURIComponent('thing:10')]);
        f.forestBlueprints = {
            [key]: {
                version: 1,
                sourceSha256: source.convertedSha256,
                model: 'fixture_tree',
                appearance: 42,
                blueprint: 'plc_tree',
                evidence: {
                    blueprint: { resref: 'plc_tree', source: 'game' },
                    blueprintModel: { resref: 'plc_tree', kind: 'placeable', model: 'fixture_tree' },
                    placeable: { model: 'fixture_tree', row: 42, source: 'synthetic fixture' },
                    blueprintSha256: 'a'.repeat(64),
                    target: 'synthetic fixture',
                    blueprintAppearance: 42,
                },
            },
        };
        edits.routes = [
            {
                id: 'forest',
                kind: 'forest-edge',
                layerId: 'roads',
                enabled: true,
                width: 3,
                geometry: {
                    type: 'LineString',
                    coordinates: [
                        [35, 22],
                        [55, 22],
                    ],
                },
                properties: { density: 1, blocking: true, terrainGeneration: { version: 1, modelKey: key, spacing: 2 } },
                provenance: {},
            },
        ];
    } else throw new Error('Unknown integration fixture');
    if (mode === 'all-four') {
        const forest = edits.routes[0];
        // Separate corridors: existing original placements remain untouched.
        forest.geometry.coordinates = [
            [42, 8],
            [55, 8],
        ];
        const mixed = extendedFixture('mixed-with-override');
        f.roadMaterials = mixed.roadMaterials;
        f.waterMaterials = mixed.waterMaterials;
        edits.routes = [
            ...JSON.parse(mixed.editsBytes).routes,
            {
                id: 'cliff',
                kind: 'cliff',
                layerId: 'roads',
                enabled: true,
                width: 2,
                geometry: {
                    type: 'LineString',
                    coordinates: [
                        [2, 19],
                        [58, 19],
                    ],
                },
                properties: { height: 3, falloff: 0, side: 'both', terrainGeneration: { version: 1 } },
                provenance: {},
            },
            forest,
        ];
    }
    f.editsBytes = jsonBytes(edits);
    return f;
}

test('converted-hash-v2 stages disjoint road and river with exact floorCobble and dirtGravel mappings', () => {
    for (const mode of ['mixed', 'mixed-with-override']) {
        const f = extendedFixture(mode);
        const r = prepareImportedRoundtrip(f);
        assert.equal(r.patched.files.length, 2);
        assert.deepEqual(r.patched.manifest.sourceHashes, r.provenance.canonicalConvertedHashes);
        assert.deepEqual(r.patched.manifest.waterMaterials, { 'river-global': 'dirtGravel' });
        for (const a of r.bindings) {
            const staged = JSON.parse(r.patched.files.find(v => v.areaId === a.resref).text);
            assert.deepEqual(staged.palette, ['@import:' + a.alias, 'dirtGravel', 'floorCobble']);
            assert.ok(staged.water.some(w => w.proceduralWater));
            const receipt = r.patched.manifest.areas.find(v => v.areaId === a.resref);
            assert.ok(receipt.materialChanges.some(v => v.afterTexture === 'floorCobble'));
            assert.ok(receipt.materialChanges.some(v => v.afterTexture === 'dirtGravel'));
            assert.equal(receipt.sourceSha256, a.savedSha256);
            assert.notEqual(a.savedSha256, a.convertedSha256);
        }
        assert.throws(() => prepareImportedRoundtrip({ ...f, catalogIds: new Set(['floorCobble']) }), /exact staged texture/);
    }
});

test('converted-hash-v2 stages cliff-only terrain with original placements and palette retained', () => {
    const r = prepareImportedRoundtrip(extendedFixture('cliff'));
    assert.equal(r.patched.files.length, 2);
    for (const a of r.bindings) {
        const staged = JSON.parse(r.patched.files.find(v => v.areaId === a.resref).text);
        assert.equal(staged.materials, a.saved.materials);
        assert.deepEqual(staged.objects, a.saved.objects);
        assert.deepEqual(staged.things, a.saved.things);
        assert.ok(r.patched.manifest.areas.find(v => v.areaId === a.resref).cliff.changedSamples > 0);
    }
});

test('converted-hash-v2 forest-only native Things use an untouched saved Thing exemplar and reject tampered receipts', () => {
    const f = extendedFixture('forest');
    const r = prepareImportedRoundtrip(f);
    assert.equal(r.patched.files.length, 1);
    assert.deepEqual(r.patched.manifest.forestEvidenceAreaIds, [f.inputs[0].resref]);
    const b = r.bindings[1],
        staged = JSON.parse(r.patched.files[0].text);
    const receipt = r.patched.manifest.areas[0].forest;
    assert.ok(receipt.generatedPlacements > 0);
    assert.equal(staged.heights, b.saved.heights);
    assert.equal(staged.materials, b.saved.materials);
    assert.deepEqual(staged.objects, b.saved.objects);
    assert.deepEqual(staged.things.slice(0, b.saved.things.length), b.saved.things);
    assert.ok(staged.things.every(t => t.blueprint === 'plc_tree'));
    assert.equal(staged.nextThingId, b.saved.nextThingId + receipt.generatedPlacements);
    const args = {
        before: b.saved,
        after: staged,
        receipt,
        preview: r.generated.document.areas.find(a => a.id === b.resref),
        regionId: r.region.region.id,
        areaId: b.resref,
        sourceSha256: b.savedSha256,
        forestBlueprints: r.patched.manifest.forestBlueprints,
    };
    verifyForestReceipt(args);
    const bad = structuredClone(staged);
    bad.things[0].blueprint = 'different';
    assert.throws(() => verifyForestReceipt({ ...args, after: bad }), /differs from ownership receipt/);
    assert.throws(() => verifyForestReceipt({ ...args, after: { ...staged, nextThingId: staged.nextThingId + 1 } }), /allocation mismatch/);
    assert.throws(() => verifyForestReceipt({ ...args, receipt: undefined }), /Missing forest receipt/);
    assert.throws(() => prepareImportedRoundtrip({ ...f, forestBlueprints: {} }), /blueprint mapping/);
});

test('all four generation types share one native import transaction without losing original records', () => {
    const f = extendedFixture('all-four');
    const r = prepareImportedRoundtrip(f);
    assert.equal(r.patched.files.length, 2);
    assert.deepEqual(r.generated.report.unsupportedFeatures, []);
    assert.deepEqual(
        r.generated.report.routes
            .filter(v => v.status === 'generated')
            .map(v => v.id)
            .sort(),
        ['cliff', 'forest', 'river-global', 'road-global'],
    );
    assert.deepEqual(r.patched.manifest.sourceHashes, r.provenance.canonicalConvertedHashes);
    for (const b of r.bindings) {
        const staged = JSON.parse(r.patched.files.find(v => v.areaId === b.resref).text);
        const receipt = r.patched.manifest.areas.find(v => v.areaId === b.resref);
        assert.ok(receipt.cliff.changedSamples > 0);
        assert.ok(receipt.water.generatedBodyCount > 0);
        assert.ok(receipt.materialChanges.some(v => v.afterTexture === 'floorCobble'));
        assert.ok(receipt.materialChanges.some(v => v.afterTexture === 'dirtGravel'));
        assert.deepEqual(staged.objects, b.saved.objects);
        assert.deepEqual(staged.things.slice(0, b.saved.things.length), b.saved.things);
        assert.deepEqual(staged.originals, b.saved.originals);
        assert.deepEqual(staged.groups, b.saved.groups);
        assert.equal(staged.nextObjectId, b.saved.nextObjectId);
        assert.equal(staged.nextThingId, b.saved.nextThingId + (receipt.forest?.generatedPlacements ?? 0));
        assert.equal(receipt.sourceSha256, b.savedSha256);
        assert.equal(receipt.convertedSha256, b.convertedSha256);
    }
    const forest = r.patched.manifest.areas.find(v => v.areaId === f.inputs[1].resref).forest;
    assert.ok(forest.generatedPlacements > 0);
    const key = Object.keys(f.forestBlueprints)[0];
    assert.notEqual(f.forestBlueprints[key].sourceSha256, r.bindings[0].convertedSha256);
    assert.equal(r.patched.manifest.forestBlueprints[key].sourceSha256, r.bindings[0].convertedSha256);
});

const CLI = fileURLToPath(new URL('../procedural/native-import-roundtrip.mjs', import.meta.url));
function cli(...args) {
    return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
}
async function put(root, rel, bytes) {
    const p = join(root, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, bytes);
}
async function writeCapture(f, root) {
    await put(
        root,
        'plan.json',
        jsonBytes({
            format: 'finux-native-import-plan',
            version: 1,
            areas: f.inputs.map(a => ({ alias: a.alias, resref: a.resref, saved: Boolean(a.savedBytes) })),
            roadMaterials: f.roadMaterials,
            waterMaterials: f.waterMaterials,
            forestBlueprints: f.forestBlueprints,
            adapterContract: f.adapterContract,
        }),
    );
    await put(root, 'grid.json', f.gridBytes);
    await put(root, 'edits.json', f.editsBytes);
    await put(
        root,
        'resources/data/textures/catalog.json',
        jsonBytes({ textures: [...f.catalogIds].map(id => ({ id, render: id + '.png' })) }),
    );
    for (const id of f.catalogIds) await put(root, 'resources/data/textures/' + id + '.png', 'stage-only texture fixture');
    for (const a of f.inputs) {
        const base = 'exports/' + a.alias,
            side = base + '.import/';
        await put(root, base + '.json', a.descriptorBytes);
        await put(root, base + '.f32', a.grids.heights);
        await put(root, base + '.materials', a.grids.materials);
        await put(root, 'originals/' + a.alias + '.json', a.originalsBytes);
        await put(root, 'converted/' + a.alias + '.json', a.convertedBytes);
        if (a.savedBytes) await put(root, 'areas/' + a.alias + '.json', a.savedBytes);
        await put(root, side + 'source.json', jsonBytes({ area: a.resref }));
        await put(root, side + 'haks.json', jsonBytes([]));
        // These placeholders test file custody, not native GFF/image validity.
        for (const p of ['area.are', 'area.git', 'keep.json', 'legacy-tiles.json', 'obj_0000_1.json'])
            await put(root, side + p, 'stage-only ' + p);
        for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) await put(root, side + '0' + x + '0' + y + '.png', 'tile fixture');
    }
}

test('CLI stages both editable areas atomically and rejects existing output, stale custody and symlinks', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'finux-import-'));
    try {
        const f = fixture(),
            root = join(tmp, 'capture'),
            custody = join(tmp, 'custody.json'),
            out = join(tmp, 'out');
        await writeCapture(f, root);
        const cap = cli('capture', root, '--out', custody);
        assert.equal(cap.status, 0, cap.stderr);
        const staged = cli('stage', root, '--custody', custody, '--out', out);
        assert.equal(staged.status, 0, staged.stderr);
        const report = JSON.parse(await readFile(join(out, 'roundtrip.json')));
        assert.equal(report.nativeStatus, 'not-run');
        assert.equal(report.editableOutputs.length, 2);
        for (const a of f.inputs) {
            const rel = 'exports/' + a.alias + '.import/area.git';
            assert.deepEqual(await readFile(join(out, 'profile/data/landscaper', rel)), await readFile(join(root, rel)));
            assert.deepEqual(await readFile(join(root, 'exports/' + a.alias + '.json')), a.descriptorBytes);
        }
        assert.notEqual(cli('stage', root, '--custody', custody, '--out', out).status, 0);
        await put(root, 'exports/r0000000.import/area.git', 'changed');
        const stale = join(tmp, 'stale');
        assert.notEqual(cli('stage', root, '--custody', custody, '--out', stale).status, 0);
        await assert.rejects(stat(stale), { code: 'ENOENT' });
        await symlink(join(root, 'grid.json'), join(root, 'exports/r0000000.import/escape'));
        assert.notEqual(cli('capture', root, '--out', join(tmp, 'linked.json')).status, 0);
    } finally {
        await rm(tmp, { recursive: true, force: true });
    }
});

test('stage CLI publishes mixed road/river, cliff and forest-only results with final adapter receipts', async () => {
    for (const mode of ['mixed-with-override', 'cliff', 'forest', 'all-four']) {
        const tmp = await mkdtemp(join(tmpdir(), 'finux-import-integration-'));
        try {
            const f = extendedFixture(mode),
                root = join(tmp, 'capture'),
                custody = join(tmp, 'custody.json'),
                out = join(tmp, 'out');
            await writeCapture(f, root);
            const cap = cli('capture', root, '--out', custody);
            assert.equal(cap.status, 0, cap.stderr);
            const staged = cli('stage', root, '--custody', custody, '--out', out);
            assert.equal(staged.status, 0, staged.stderr);
            const report = JSON.parse(await readFile(join(out, 'roundtrip.json')));
            assert.equal(report.nativeStatus, 'not-run');
            assert.equal(report.adapterContract, 'converted-hash-v2');
            assert.deepEqual(report.adapterSourceHashes, report.canonicalConvertedHashes);
            if (mode === 'forest') {
                assert.equal(report.writeback.areas.length, 1);
                assert.ok(report.writeback.areas[0].forest.generatedPlacements > 0);
            } else {
                assert.equal(report.writeback.areas.length, 2);
                assert.ok(
                    report.writeback.areas.every(a => (mode === 'cliff' ? a.cliff.changedSamples > 0 : a.water.generatedBodyCount > 0)),
                );
                if (mode === 'all-four') {
                    assert.ok(report.writeback.areas.every(a => a.cliff.changedSamples > 0));
                    assert.ok(report.writeback.areas.some(a => a.forest?.generatedPlacements > 0));
                }
            }
            for (const a of f.inputs) {
                const rel = 'exports/' + a.alias + '.import/area.git';
                assert.deepEqual(await readFile(join(out, 'profile/data/landscaper', rel)), await readFile(join(root, rel)));
                assert.deepEqual(await readFile(join(root, 'exports/' + a.alias + '.json')), a.descriptorBytes);
            }
        } finally {
            await rm(tmp, { recursive: true, force: true });
        }
    }
});

test('failed native child or post-export verification preserves unpublished diagnostics and source custody', {
    skip: process.platform === 'win32',
}, async () => {
    // Real CLI staging and child execution, but deliberately no native assets.
    // Exit 17 models a native exporter failure; exit 0 without its required
    // report models a failed acceptance check after the child returned.
    for (const status of [17, 0]) {
        const tmp = await mkdtemp(join(tmpdir(), 'finux-import-failure-'));
        try {
            const f = fixture(),
                root = join(tmp, 'capture'),
                custody = join(tmp, 'custody.json'),
                out = join(tmp, 'out');
            await writeCapture(f, root);
            const engine = join(tmp, 'fake-engine'),
                game = join(tmp, 'fake-game');
            await mkdir(game);
            await writeFile(
                engine,
                '#!/bin/sh\nprintf "native diagnostic stdout\\n"\nprintf "native diagnostic stderr\\n" >&2\nexit ' + status + '\n',
                { mode: 0o700 },
            );
            const cap = cli('capture', root, '--out', custody);
            assert.equal(cap.status, 0, cap.stderr);
            const staged = cli('stage', root, '--custody', custody, '--out', out, '--engine', engine, '--game', game);
            assert.notEqual(staged.status, 0);
            assert.match(staged.stderr, /Unpublished native failure evidence retained:/);
            await assert.rejects(stat(out), { code: 'ENOENT' });
            await assert.rejects(stat(out + '.lock'), { code: 'ENOENT' });
            const failed = (await readdir(tmp)).filter(v => v.startsWith('.native-import-'));
            assert.equal(failed.length, 1);
            const evidence = join(tmp, failed[0]);
            const receipt = JSON.parse(await readFile(join(evidence, 'failure.json')));
            assert.equal(receipt.status, 'failed-unpublished');
            assert.equal(receipt.requestedOutput, out);
            assert.equal(receipt.custodySha256, sha256(await readFile(custody)));
            assert.ok(receipt.error.length > 0);
            const log = await readFile(join(evidence, 'evidence/native-' + f.inputs[0].alias + '.log'), 'utf8');
            assert.match(log, /native diagnostic stdout/);
            assert.match(log, /native diagnostic stderr/);
            await assert.rejects(stat(join(evidence, 'roundtrip.json')), { code: 'ENOENT' });
            for (const a of f.inputs) {
                assert.deepEqual(await readFile(join(root, 'exports/' + a.alias + '.json')), a.descriptorBytes);
                assert.deepEqual(await readFile(join(root, 'exports/' + a.alias + '.f32')), a.grids.heights);
                assert.deepEqual(await readFile(join(root, 'exports/' + a.alias + '.materials')), a.grids.materials);
            }
        } finally {
            await rm(tmp, { recursive: true, force: true });
        }
    }
});
