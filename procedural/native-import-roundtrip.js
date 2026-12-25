// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Node-only bridge. Source binding, generation, and native writeback are separate
// authorities. The original converter and guarded adapter remain unchanged.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { convertArea } from './model.js';
import { composeRegion } from './region.js';
import { elevationSavePlacements } from './elevation-import.js';
import { generateRegion } from './generate.js';
import { prepareNativeWriteback } from './native-writeback.js';
import { requiredImportBindings, verifyForestReceipt } from './native-import-receipts.js';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const jsonBytes = value => Buffer.from(JSON.stringify(value) + '\n');
export const aliasOK = value => typeof value === 'string' && /^[a-z0-9_]{1,9}$/.test(value);
export const resrefOK = value => typeof value === 'string' && /^[a-z0-9_]{1,16}$/.test(value);
export const hashOK = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function requireThat(ok, message) {
    if (!ok) throw new Error(message);
}
function object(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function same(a, b, message) {
    requireThat(isDeepStrictEqual(a, b), message);
}
export function parseJSON(bytes, label) {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    requireThat(text.charCodeAt(0) !== 0xfeff, label + ': BOM is not supported');
    return JSON.parse(text);
}
function gridCount(h) {
    const y = h.tilesY ?? h.tiles;
    requireThat(
        Number.isInteger(h.tiles) && h.tiles >= 3 && h.tiles <= 32 && Number.isInteger(y) && y >= 3 && y <= 32,
        'Native area dimensions must be 3–32 tiles',
    );
    return (h.tiles * 16 + 1) * (y * 16 + 1);
}
function inlineGrid(bytes, n, label) {
    requireThat(Buffer.isBuffer(bytes) && bytes.length === n, label + ': wrong byte length');
    return bytes.toString('base64');
}

// Reproduce convert.mjs's native descriptor normalization, including its
// provenance. Unlike that CLI, require importer-owned exact sibling names.
export function normalizeNativeDescriptor(h, grids) {
    requireThat(
        object(h) &&
            aliasOK(h.name) &&
            h.imported === true &&
            h.heights === undefined &&
            h.spacing === 0.625 &&
            h.width === h.tiles * 16 + 1 &&
            h.height === (h.tilesY ?? h.tiles) * 16 + 1 &&
            (h.halo == null || h.halo === 0),
        'Expected original unhaloed native import descriptor',
    );
    const n = gridCount(h);
    const files = {};
    const sibling = (key, field, ext, size) => {
        requireThat(h[field] === h.name + ext, 'Invalid native sibling: ' + field);
        const bytes = grids[key];
        const encoded = inlineGrid(bytes, size, field);
        files[key] = { path: h[field], sha256: sha256(bytes) };
        return encoded;
    };
    const value = { ...structuredClone(h), heights: sibling('heights', 'data', '.f32', n * 4) };
    if (Array.isArray(h.editorThings)) value.things = structuredClone(h.editorThings);
    value.materials = sibling('materials', 'materials', '.materials', n);
    if (h.blend != null) value.blend = sibling('blend', 'blend', '.blend', n * 2);
    else requireThat(grids.blend === undefined, 'Unexpected blend sibling');
    if (Array.isArray(h.chasm)) {
        const mask = Buffer.alloc(n);
        let end = 0;
        for (const run of h.chasm) {
            requireThat(
                Array.isArray(run) &&
                    run.length === 2 &&
                    run.every(Number.isSafeInteger) &&
                    run[0] >= end &&
                    run[1] > 0 &&
                    run[0] + run[1] <= n,
                'Invalid native chasm run',
            );
            end = run[0] + run[1];
            mask.fill(1, run[0], end);
        }
        value.chasm = mask.toString('base64');
    }
    return { value, nativeImport: { descriptor: structuredClone(h), files } };
}

function checkIds(rows, next, label) {
    requireThat(Array.isArray(rows), label + ': expected array');
    const ids = new Set();
    let max = 0;
    for (const row of rows) {
        requireThat(
            Number.isSafeInteger(row.id) && row.id > 0 && row.id < 4294967295 && !ids.has(row.id),
            label + ': missing, duplicate or invalid stable ID',
        );
        ids.add(row.id);
        max = Math.max(max, row.id);
    }
    requireThat(next === undefined || (Number.isSafeInteger(next) && next > max && next <= 4294967295), label + ': invalid next ID');
    return next ?? max + 1;
}

function checkAliases(saved, alias) {
    requireThat(
        Array.isArray(saved.palette) && saved.palette.includes('@import:' + alias) && new Set(saved.palette).size === saved.palette.length,
        'Original import palette alias missing or duplicated',
    );
    for (const id of [...saved.palette, ...(saved.objects ?? []).map(o => o.model)]) {
        if (typeof id === 'string' && id.startsWith('@import:')) {
            requireThat(id.split(':')[1] === alias, 'Foreign import alias requires its own native custody: ' + id);
        }
    }
}

// Every supplied byte digest is verified by the custody reader before this call.
// Verify that the converted file is actually derived from these exact bytes,
// not merely an approximation carrying a plausible source hash.
export function bindNativeImport(input, requestedMaterials, catalogIds) {
    const { alias, resref, module, descriptorBytes, grids, originalsBytes, convertedBytes, savedBytes, sidecarFiles } = input;
    requireThat(aliasOK(alias) && resrefOK(resref), 'Invalid source alias/resref');
    const h = parseJSON(descriptorBytes, alias + ' descriptor');
    requireThat(h.name === alias && (h.resref == null || h.resref === resref), 'Descriptor identity mismatch');
    const normalized = normalizeNativeDescriptor(h, grids);
    const originals = parseJSON(originalsBytes, alias + ' originals');
    requireThat(object(originals) && Array.isArray(originals.originals), 'Expected exact /api/originals response');
    const oldDoc = parseJSON(convertedBytes, alias + ' converted');
    const old = oldDoc.areas?.[0];
    requireThat(
        oldDoc.areas?.length === 1 &&
            old?.source?.kind === 'landscaper-native-import' &&
            old.source.sha256 === sha256(descriptorBytes) &&
            old.extensions?.originalsSource?.sha256 === sha256(originalsBytes),
        'Converted native source hash mismatch',
    );
    const reconstructed = convertArea(normalized.value, {
        path: old.source.path,
        sha256: sha256(descriptorBytes),
        nativeImport: normalized.nativeImport,
        originals,
        originalsSource: old.extensions.originalsSource,
    });
    same(reconstructed, oldDoc, 'Converted native document is not an exact reconstruction: ' + alias);

    let saved = savedBytes ? parseJSON(savedBytes, alias + ' saved') : structuredClone(normalized.value);
    requireThat(
        saved.name === alias &&
            saved.tiles === h.tiles &&
            (saved.tilesY ?? saved.tiles) === (h.tilesY ?? h.tiles) &&
            (saved.resref == null || saved.resref === resref),
        'Saved revision identity/dimensions differ from import',
    );
    if (savedBytes) {
        requireThat(
            saved.data === undefined && saved.spacing === undefined && saved.imported !== true,
            'Saved revision is not canonical editor JSON',
        );
        requireThat(
            saved.editorThings === undefined || isDeepStrictEqual(saved.things, saved.editorThings),
            'Ambiguous saved things/editorThings',
        );
    } else {
        // These describe the binary header, not the editor's inline grids.
        for (const key of ['data', 'spacing', 'width', 'height', 'halo', 'imported', 'import', 'editorThings']) delete saved[key];
        saved.objects ??= [];
        saved.things ??= [];
        saved.originals ??= { removed: [], moved: {}, edited: {} };
        saved.water ??= [];
        saved.module ??= module ?? alias;
        // Match Area.fromJSON/giveWaterIds: keep all existing IDs, allocate
        // only for original importer bodies with no ID.
        let top = saved.water.reduce((n, w) => Math.max(n, Number.isInteger(w.id) ? w.id : 0), 0);
        for (const w of saved.water) if (w.id === undefined) w.id = ++top;
        saved.nextObjectId = checkIds(saved.objects, saved.nextObjectId, 'objects');
        saved.nextThingId = checkIds(saved.things, saved.nextThingId, 'things');
    }
    requireThat(object(saved.atmosphere) && object(saved.settings), 'Missing native settings or atmosphere');
    requireThat(saved.module === undefined || resrefOK(saved.module), 'Unsafe module name');
    if (module !== undefined)
        requireThat(resrefOK(module) && saved.module === module, 'Explicit module binding conflicts with native or saved identity');
    checkIds(saved.objects ?? [], saved.nextObjectId, 'objects');
    checkIds(saved.things ?? [], saved.nextThingId, 'things');
    checkAliases(saved, alias);
    const n = gridCount(saved);
    requireThat(
        typeof saved.materials === 'string' && Buffer.from(saved.materials, 'base64').length === n,
        'Explicit native material grid required',
    );
    const originalKeys = new Set(originals.originals.map(o => o.key));
    for (const key of [
        ...(saved.originals?.removed ?? []),
        ...Object.keys(saved.originals?.moved ?? {}),
        ...Object.keys(saved.originals?.edited ?? {}),
    ]) {
        requireThat(originalKeys.has(key), 'Original override does not bind to captured source: ' + key);
    }
    const available = new Set(sidecarFiles);
    for (const o of saved.objects ?? []) {
        const prefix = '@import:' + alias + ':';
        if (typeof o.model === 'string' && o.model.startsWith(prefix)) {
            const key = o.model.slice(prefix.length);
            requireThat(
                /^[A-Za-z0-9_-]+$/.test(key) && available.has('obj_' + key + '.json'),
                'Missing original model payload: ' + o.model,
            );
        }
    }
    const addedMaterials = [];
    for (const texture of [...new Set(requestedMaterials)].sort()) {
        if (saved.palette.includes(texture)) continue;
        requireThat(
            catalogIds.has(texture) && !texture.startsWith('@import:') && saved.palette.length < 256,
            'No exact staged texture for road or water material: ' + texture,
        );
        saved.palette.push(texture);
        addedMaterials.push(texture);
    }
    // No texture-ID substitution; all original indices and all source
    // object/thing/original records remain in their original order.
    const text = jsonBytes(saved).toString('utf8');
    const savedSha256 = sha256(text);
    const doc = convertArea(saved, {
        path: 'canonical/' + alias + '.json',
        sha256: savedSha256,
        originals,
        originalsSource: old.extensions.originalsSource,
    });
    const convertedSha256 = sha256(jsonBytes(doc));
    return {
        alias,
        resref,
        saved,
        text,
        doc,
        oldDoc,
        originals,
        originalsBytes,
        savedSha256,
        convertedSha256,
        nativeConvertedSha256: sha256(convertedBytes),
        provenance: {
            alias,
            resref,
            module: saved.module ?? alias,
            descriptorSha256: sha256(descriptorBytes),
            binaryGrids: normalized.nativeImport.files,
            originalsSha256: sha256(originalsBytes),
            nativeConvertedSha256: sha256(convertedBytes),
            previousSavedSha256: savedBytes ? sha256(savedBytes) : null,
            canonicalSavedSha256: savedSha256,
            canonicalConvertedSha256: convertedSha256,
            addedMaterials,
        },
    };
}

function sourceMap(bindings, native) {
    return bindings.map(b => ({
        resref: b.resref,
        doc: native ? b.oldDoc : b.doc,
        sha256: native ? b.nativeConvertedSha256 : b.convertedSha256,
    }));
}

// Rebind only provenance hashes for a verified native -> canonical conversion.
// An existing source-backed route must still refer to the same saved curve.
function rebindEdits(edits, oldRegion, newRegion) {
    if (edits == null) return null;
    requireThat(
        edits.format === 'finux-region-edits' && edits.version === 1 && edits.regionId === oldRegion.region.id,
        'Invalid native region edits',
    );
    same(edits.sourceHashes, oldRegion.region.sourceHashes, 'Edits are not bound to captured native converted bytes');
    const out = structuredClone(edits);
    out.sourceHashes = { ...newRegion.region.sourceHashes };
    for (const route of out.routes) {
        const p = route.provenance;
        if (p?.sourceSha256 === undefined) continue;
        requireThat(
            Object.hasOwn(oldRegion.region.sourceHashes, p.areaId) && p.sourceSha256 === oldRegion.region.sourceHashes[p.areaId],
            'Stale route provenance',
        );
        const prior = oldRegion.region.routes.find(r => r.id === route.id);
        const next = newRegion.region.routes.find(r => r.id === route.id);
        if (prior || next) {
            requireThat(prior && next, 'Source curve disappeared during canonical binding: ' + route.id);
            const comparable = r => {
                const v = structuredClone(r);
                delete v.provenance.sourceSha256;
                return v;
            };
            same(comparable(prior), comparable(next), 'Source curve changed before regeneration: ' + route.id);
        }
        p.sourceSha256 = newRegion.region.sourceHashes[p.areaId];
    }
    return out;
}

// The pinned v1 adapter conflates two different hash namespaces. Supply its
// explicit saved-binding projection only AFTER real converted-byte validation.
// Neither the original nor the canonical region/preview is rewritten on disk.
// The manifest records both namespaces and this compatibility decision.
function legacyProjection(region, generated, bindings) {
    const hashes = Object.fromEntries(bindings.map(b => [b.resref, b.savedSha256]));
    const rewrite = doc => {
        doc.region.sourceHashes = { ...hashes };
        for (const e of doc.region.areaIndex) if (e.availability === 'loaded') e.sha256 = hashes[e.areaId];
        for (const a of doc.areas) a.extensions.regionSource.convertedSha256 = hashes[a.id];
        for (const r of doc.region.routes) {
            if (r.provenance?.sourceSha256 !== undefined) r.provenance.sourceSha256 = hashes[r.provenance.areaId];
        }
        if (doc.generation) doc.generation.sourceHashes = { ...hashes };
    };
    const base = structuredClone(region);
    const result = structuredClone(generated);
    rewrite(base);
    rewrite(result.document);
    result.report.sourceHashes = { ...hashes };
    return { base, result };
}

// Rebind a captured blueprint receipt only from its actual original
// converted hash and matching exemplar. Never invent a blueprint receipt.
function rebindBlueprints(mappings, nativeRegion, initialRegion, region, bindings, originalBindings) {
    const out = {};
    for (const [key, mapping] of Object.entries(mappings)) {
        const pair = JSON.parse(key);
        requireThat(Array.isArray(pair) && pair.length === 2 && object(mapping), 'Invalid forest model key/receipt');
        const [areaId, featureId] = pair;
        const b = bindings.find(v => v.resref === areaId);
        const initial = originalBindings.find(v => v.resref === areaId);
        const feature = doc => doc.areas.find(a => a.id === areaId)?.features.find(f => f.id === featureId);
        const canonical = feature(region);
        const p = canonical?.properties;
        const q = canonical?.provenance;
        requireThat(
            b && initial && canonical?.kind === 'placeable' && canonical.geometry?.type === 'Point' && q?.owner !== 'procedural-generation',
            'Missing original forest exemplar',
        );
        // A saved Thing may carry only an explicit blueprint. Its actual
        // model/appearance are supplied by the independent native receipt;
        // never infer them from a similar model or invent an appearance row.
        const explicitBlueprint = ['thing', 'things'].includes(q.collection)
            ? p.blueprint
            : ['original', 'originals'].includes(q.collection)
              ? q.source?.resref
              : undefined;
        const model = p.model ?? p.preview?.model;
        const appearance = p.appearance ?? p.preview?.appearance;
        requireThat(
            resrefOK(mapping.blueprint) &&
                typeof mapping.model === 'string' &&
                Number.isInteger(mapping.appearance) &&
                mapping.appearance >= 0 &&
                mapping.appearance <= 65535 &&
                (explicitBlueprint === undefined || explicitBlueprint === mapping.blueprint) &&
                (model === undefined ? resrefOK(explicitBlueprint) : model === mapping.model) &&
                (appearance === undefined ? resrefOK(explicitBlueprint) : appearance === mapping.appearance),
            'Forest exemplar does not match blueprint receipt',
        );
        if (mapping.sourceSha256 === b.nativeConvertedSha256) {
            same(feature(nativeRegion), canonical, 'Forest exemplar changed since native receipt');
        } else if (mapping.sourceSha256 === initial.convertedSha256) {
            same(feature(initialRegion), canonical, 'Forest exemplar changed during palette binding');
        } else {
            requireThat(mapping.sourceSha256 === b.convertedSha256, 'Stale forest blueprint receipt');
        }
        out[key] = { ...structuredClone(mapping), sourceSha256: b.convertedSha256 };
    }
    return out;
}

function requestedTextures(roadMaterials, waterMaterials, routes) {
    const textures = new Set(Object.values(roadMaterials));
    for (const v of Object.values(waterMaterials)) if (v !== null) textures.add(v);
    for (const route of routes.filter(r => r.enabled && ['river', 'stream', 'lake', 'coastline'].includes(r.kind))) {
        const p = route.properties;
        const material = Object.hasOwn(waterMaterials, route.id) ? waterMaterials[route.id] : p.bedMaterial;
        // The generator may refuse a route for unrelated reasons. The adapter
        // remains authoritative for which generated routes require mapping.
        if (material === undefined) continue;
        requireThat(material === null || (typeof material === 'string' && material.length > 0), 'Invalid river bed material');
        requireThat(
            (p.sections ?? []).every(v => v.properties?.bedMaterial === undefined || v.properties.bedMaterial === material),
            'Conflicting section bed materials: ' + route.id,
        );
        if (material !== null) textures.add(material);
    }
    return [...textures];
}

export function prepareImportedRoundtrip({
    inputs,
    gridBytes,
    editsBytes,
    roadMaterials = {},
    waterMaterials = {},
    forestBlueprints = {},
    catalogIds,
    adapterContract,
}) {
    requireThat(
        Array.isArray(inputs) &&
            inputs.length > 0 &&
            inputs.length <= 64 &&
            new Set(inputs.map(i => i.alias)).size === inputs.length &&
            new Set(inputs.map(i => i.resref)).size === inputs.length,
        'Duplicate or missing native area bindings',
    );
    requireThat(
        object(roadMaterials) && Object.values(roadMaterials).every(v => typeof v === 'string'),
        'Explicit road-material mapping required',
    );
    requireThat(
        adapterContract === 'legacy-saved-hash-v1' || adapterContract === 'converted-hash-v2',
        'Select the verified adapter hash contract explicitly',
    );
    requireThat(
        object(waterMaterials) && Object.values(waterMaterials).every(v => v === null || (typeof v === 'string' && v.length > 0)),
        'Explicit water material map must contain texture IDs or null',
    );
    requireThat(object(forestBlueprints), 'Invalid forest blueprint map');
    const capturedEdits = editsBytes ? parseJSON(editsBytes, 'region edits') : null;
    // First reconstruct the exact originals and compose their original routes.
    // Then append only declared materials, without changing existing indices.
    const originalBindings = inputs.map(i => bindNativeImport(i, [], catalogIds));
    const grid = parseJSON(gridBytes, 'world grid');
    const gridSha256 = sha256(gridBytes);
    const nativeRegion = composeRegion(grid, sourceMap(originalBindings, true), { gridSha256 });
    const initialRegion = composeRegion(grid, sourceMap(originalBindings, false), { gridSha256 });
    if (capturedEdits?.elevationImport) {
        requireThat(
            !Object.keys(roadMaterials).length && !Object.keys(waterMaterials).length && !Object.keys(forestBlueprints).length,
            'Elevation-only staging cannot change route materials or forest blueprints',
        );
    }
    const textures = capturedEdits?.elevationImport
        ? []
        : requestedTextures(roadMaterials, waterMaterials, capturedEdits?.routes ?? initialRegion.region.routes);
    const bindings = textures.length ? inputs.map(i => bindNativeImport(i, textures, catalogIds)) : originalBindings;
    const region = composeRegion(grid, sourceMap(bindings, false), { gridSha256 });
    // Require actual native source frame evidence, not a guessed placement.
    for (const e of region.region.areaIndex.filter(e => e.availability === 'loaded')) {
        requireThat(
            Number.isFinite(e.placement.z) && e.frame.nativeDatum === e.placement.z,
            'No matching native FX_WORLD_Z0 evidence: ' + e.areaId,
        );
        const old = nativeRegion.region.areaIndex.find(a => a.areaId === e.areaId);
        same(e.placement, old.placement, 'Native frame changed during canonical binding');
        same(e.frame, old.frame, 'Native datum provenance changed');
    }
    const edits = rebindEdits(capturedEdits, nativeRegion, region);
    const canonicalBlueprints = rebindBlueprints(forestBlueprints, nativeRegion, initialRegion, region, bindings, originalBindings);
    const generated = generateRegion(region, edits);
    const { affected, required } = requiredImportBindings(region, generated);
    const adapterBindings = bindings
        .filter(b => required.has(b.resref))
        .map(b => ({
            areaId: b.resref,
            path: 'canonical/' + b.alias + '.json',
            text: b.text,
            sha256: b.savedSha256,
            byteLength: Buffer.byteLength(b.text),
            convertedSha256: b.convertedSha256,
            originals: b.originals,
            originalsSource: b.doc.areas[0].extensions.originalsSource,
            originalsText: b.originalsBytes.toString('utf8'),
        }));
    const { base, result } =
        adapterContract === 'legacy-saved-hash-v1' ? legacyProjection(region, generated, bindings) : { base: region, result: generated };
    const adapterBlueprints = structuredClone(canonicalBlueprints);
    if (adapterContract === 'legacy-saved-hash-v1') {
        for (const [key, mapping] of Object.entries(adapterBlueprints)) {
            const [areaId] = JSON.parse(key);
            mapping.sourceSha256 = base.region.sourceHashes[areaId];
        }
        for (const a of result.document.areas)
            for (const feature of a.features) {
                const m = feature.provenance?.modelSource;
                if (feature.provenance?.owner === 'procedural-generation' && m) m.convertedSha256 = base.region.sourceHashes[m.areaId];
            }
    }
    const patched = prepareNativeWriteback(base, result, adapterBindings, {
        roadMaterials,
        waterMaterials,
        forestBlueprints: adapterBlueprints,
    });
    same(patched.files.map(f => f.areaId).sort(), [...affected].sort(), 'Adapter output area set differs from owned generation');
    same(patched.manifest.areas.map(a => a.areaId).sort(), [...affected].sort(), 'Adapter receipt area set mismatch');
    same(patched.manifest.sourceHashes, base.region.sourceHashes, 'Adapter source receipt mismatch');
    for (const file of patched.files) {
        const b = bindings.find(b => b.resref === file.areaId);
        requireThat(b && file.fileName === b.alias + '.json', 'Adapter changed editor alias');
        const after = JSON.parse(file.text);
        const summary = patched.manifest.areas.find(a => a.areaId === file.areaId);
        requireThat(summary.sourceSha256 === b.savedSha256 && file.sourceSha256 === b.savedSha256, 'Adapter saved-byte receipt mismatch');
        const elevationPatch = summary.elevationImport ? elevationSavePlacements(b.saved, summary.elevationImport.moves) : null;
        if (elevationPatch) {
            requireThat(result.document.generation?.elevationImport !== undefined, 'Unexpected elevation placement receipt');
            for (const key of ['objects', 'things', 'originals'])
                same(
                    after[key],
                    Object.hasOwn(elevationPatch, key) ? elevationPatch[key] : b.saved[key],
                    'Elevation adapter changed unreceipted placement field: ' + key,
                );
            same(after.nextThingId, b.saved.nextThingId, 'Elevation adapter changed Things allocation');
        } else
            verifyForestReceipt({
                before: b.saved,
                after,
                receipt: summary.forest,
                preview: result.document.areas.find(a => a.id === file.areaId),
                regionId: region.region.id,
                areaId: file.areaId,
                sourceSha256: b.savedSha256,
                forestBlueprints: adapterBlueprints,
            });
        // The guarded adapter owns terrain/water channels. Explicitly retain
        // all other source metadata, including IDs and original edits.
        for (const key of new Set([...Object.keys(b.saved), ...Object.keys(after)])) {
            if (elevationPatch && Object.hasOwn(elevationPatch, key)) continue;
            if (['heights', 'materials', 'blend', 'water', 'nextWaterId', 'things', 'nextThingId'].includes(key)) continue;
            same(after[key], b.saved[key], 'Adapter changed non-terrain field: ' + key);
        }
    }
    return {
        bindings,
        region,
        generated,
        patched,
        provenance: {
            format: 'finux-native-import-roundtrip',
            version: 1,
            adapterContract,
            nativeConvertedHashes: nativeRegion.region.sourceHashes,
            canonicalConvertedHashes: region.region.sourceHashes,
            canonicalSavedHashes: Object.fromEntries(bindings.map(b => [b.resref, b.savedSha256])),
            adapterSourceHashes: patched.manifest.sourceHashes,
            gridSha256,
            editsSha256: editsBytes ? sha256(editsBytes) : null,
            sources: bindings.map(b => b.provenance),
            forestBlueprints: structuredClone(forestBlueprints),
            writeback: patched.manifest,
        },
    };
}
