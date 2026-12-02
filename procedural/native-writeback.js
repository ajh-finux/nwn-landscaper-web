// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Offline, lossless patch adapter for the existing Area.toJSON saved-area format.
// It deliberately writes no ARE/GIT, import descriptor, HAK, MOD or workspace files.
import { convertArea } from './model.js';
import { validateRegion } from './region.js';

const EPS = 1e-7;
const MAX_SAMPLES = 1048576;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function requireThat(ok, message) {
    if (!ok) throw new Error(message);
}

function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hash(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function close(a, b) {
    return Math.abs(a - b) <= EPS;
}

function equal(a, b) {
    if (Object.is(a, b)) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const ak = Object.keys(a).sort(),
        bk = Object.keys(b).sort();
    return ak.length === bk.length && ak.every((key, i) => key === bk[i] && equal(a[key], b[key]));
}

function decodeBase64(text, name) {
    requireThat(
        typeof text === 'string' &&
            text.length > 0 &&
            text.length % 4 === 0 &&
            /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text),
        name + ': invalid canonical base64',
    );
    const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
    const out = new Uint8Array((text.length / 4) * 3 - padding);
    let offset = 0;
    for (let i = 0; i < text.length; i += 4) {
        const a = B64.indexOf(text[i]),
            b = B64.indexOf(text[i + 1]);
        const c = text[i + 2] === '=' ? 0 : B64.indexOf(text[i + 2]);
        const d = text[i + 3] === '=' ? 0 : B64.indexOf(text[i + 3]);
        requireThat(a >= 0 && b >= 0 && c >= 0 && d >= 0, name + ': invalid base64 digit');
        const bits = (a << 18) | (b << 12) | (c << 6) | d;
        if (offset < out.length) out[offset++] = bits >>> 16;
        if (offset < out.length) out[offset++] = bits >>> 8;
        if (offset < out.length) out[offset++] = bits;
        if (i + 4 === text.length) {
            requireThat(padding !== 2 || (b & 15) === 0, name + ': noncanonical base64 padding');
            requireThat(padding !== 1 || (c & 3) === 0, name + ': noncanonical base64 padding');
        }
    }
    return out;
}

function encodeBase64(bytes) {
    const parts = [];
    for (let start = 0; start < bytes.length; start += 3 * 8192) {
        const end = Math.min(bytes.length, start + 3 * 8192);
        let text = '';
        for (let i = start; i < end; i += 3) {
            const a = bytes[i],
                hasB = i + 1 < bytes.length,
                hasC = i + 2 < bytes.length;
            const b = hasB ? bytes[i + 1] : 0,
                c = hasC ? bytes[i + 2] : 0;
            const n = (a << 16) | (b << 8) | c;
            text += B64[(n >>> 18) & 63] + B64[(n >>> 12) & 63] + (hasB ? B64[(n >>> 6) & 63] : '=') + (hasC ? B64[n & 63] : '=');
        }
        parts.push(text);
    }
    return parts.join('');
}

function skipWhitespace(text, at) {
    while (at < text.length && /\s/.test(text[at])) at++;
    return at;
}

function stringEnd(text, at) {
    requireThat(text[at] === '"', 'Expected JSON string');
    for (let i = at + 1; i < text.length; i++) {
        if (text[i] === '\\') {
            i++;
            continue;
        }
        if (text[i] === '"') return i + 1;
    }
    throw new Error('Unterminated JSON string');
}

function valueEnd(text, at) {
    const first = text[at];
    if (first === '"') return stringEnd(text, at);
    if (first === '{' || first === '[') {
        const stack = [first === '{' ? '}' : ']'];
        let quoted = false;
        for (let i = at + 1; i < text.length; i++) {
            const ch = text[i];
            if (quoted) {
                if (ch === '\\') i++;
                else if (ch === '"') quoted = false;
                continue;
            }
            if (ch === '"') quoted = true;
            else if (ch === '{') stack.push('}');
            else if (ch === '[') stack.push(']');
            else if (ch === '}' || ch === ']') {
                requireThat(stack.pop() === ch, 'Malformed JSON nesting');
                if (!stack.length) return i + 1;
            }
        }
        throw new Error('Unterminated JSON value');
    }
    let i = at;
    while (i < text.length && text[i] !== ',' && text[i] !== '}' && text[i] !== ']') i++;
    while (i > at && /\s/.test(text[i - 1])) i--;
    requireThat(i > at, 'Empty JSON value');
    return i;
}

// Locate only top-level JSON fields. Replacing their value spans preserves every
// other byte: settings, objects, doors, IDs, curves, originals and references.
function topLevelRanges(text) {
    requireThat(text.charCodeAt(0) !== 0xfeff, 'UTF-8 BOM is not supported for byte-preserving saved-area patches');
    const parsed = JSON.parse(text);
    requireThat(object(parsed), 'Saved area must be a JSON object');
    const ranges = new Map();
    let at = skipWhitespace(text, 0);
    requireThat(text[at++] === '{', 'Saved area must be a JSON object');
    while (true) {
        at = skipWhitespace(text, at);
        if (text[at] === '}') {
            at++;
            break;
        }
        const keyEnd = stringEnd(text, at);
        const key = JSON.parse(text.slice(at, keyEnd));
        requireThat(!ranges.has(key), 'Duplicate top-level JSON key: ' + key);
        at = skipWhitespace(text, keyEnd);
        requireThat(text[at++] === ':', 'Malformed saved-area JSON object');
        const start = skipWhitespace(text, at);
        const end = valueEnd(text, start);
        ranges.set(key, { start, end });
        at = skipWhitespace(text, end);
        if (text[at] === ',') {
            at++;
            continue;
        }
        requireThat(text[at] === '}', 'Malformed saved-area JSON object');
        at++;
        break;
    }
    requireThat(skipWhitespace(text, at) === text.length, 'Trailing content after saved-area JSON');
    return { parsed, ranges };
}

function patchTopLevel(text, replacements) {
    const { parsed, ranges } = topLevelRanges(text);
    const edits = [];
    for (const [key, value] of Object.entries(replacements)) {
        const range = ranges.get(key);
        requireThat(range, 'Missing saved-area field: ' + key);
        edits.push({ ...range, text: JSON.stringify(value) });
    }
    edits.sort((a, b) => b.start - a.start);
    let output = text;
    for (const edit of edits) output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
    const after = JSON.parse(output);
    for (const key of Object.keys(parsed)) {
        if (!Object.hasOwn(replacements, key)) requireThat(equal(parsed[key], after[key]), 'Unchanged source field was altered: ' + key);
    }
    return output;
}

function worldDatumEvidence(area) {
    const values = [];
    function visit(value, depth = 0) {
        if (depth > 32 || value === null || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            for (const item of value) visit(item, depth + 1);
            return;
        }
        for (const [key, child] of Object.entries(value)) {
            if (key === 'FX_WORLD_Z0') {
                const v = object(child) ? (child.value ?? child.Value) : child;
                values.push(v);
            } else if (child && typeof child === 'object') visit(child, depth + 1);
        }
        if (value.name === 'FX_WORLD_Z0' || value.Name === 'FX_WORLD_Z0') values.push(value.value ?? value.Value);
    }
    visit(area.extensions?.sourceMetadata);
    return values;
}

function validateFrame(area, entry) {
    const datum = entry?.placement?.z;
    requireThat(Number.isFinite(datum), 'Unassigned physical datum: ' + entry?.areaId);
    requireThat(
        entry.frame?.source === 'manifest.vertical_datum_m' && entry.frame?.confidence === 'provisional',
        'Missing explicit manifest frame provenance: ' + entry.areaId,
    );
    if (entry.frame.nativeDatum !== null && entry.frame.nativeDatum !== undefined) {
        requireThat(
            Number.isFinite(entry.frame.nativeDatum) && close(entry.frame.nativeDatum, datum),
            'Recorded native datum disagrees with assigned frame: ' + entry.areaId,
        );
    }
    const evidence = worldDatumEvidence(area);
    requireThat(
        evidence.every(v => Number.isFinite(v) && close(v, datum)),
        'Native FX_WORLD_Z0 contradicts assigned datum: ' + entry.areaId,
    );
    return datum;
}

function validateSourceArea(area, entry, sourceText, sourceHash, layers) {
    requireThat(
        area.source?.kind === 'landscaper-area' && !area.extensions?.nativeImport,
        'Only a saved Area.toJSON source is supported; native import descriptors require their original sidecar custody',
    );
    requireThat(
        hash(sourceHash) &&
            sourceHash === area.source.sha256 &&
            sourceHash === area.extensions.regionSource?.convertedSha256 &&
            sourceHash === entry.sha256,
        'Stale or mismatched original source hash: ' + entry.areaId,
    );
    requireThat(
        !area.extensions?.proceduralDetail?.approximate && area.extensions?.proceduralDetail?.level !== 'overview',
        'Approximate overview data cannot be written back: ' + entry.areaId,
    );
    const datum = validateFrame(area, entry);
    const { parsed: saved } = topLevelRanges(sourceText);
    requireThat(
        saved.imported !== true && saved.data === undefined && saved.spacing === undefined,
        'Native import descriptor/overview header is not a saved editable area JSON',
    );
    const originalName = area.extensions.regionSource?.originalAreaId ?? area.id;
    requireThat(
        saved.name === originalName && /^[a-z0-9_]{1,9}$/.test(saved.name),
        'Saved-area identity does not match converted source: ' + entry.areaId,
    );
    const tilesY = saved.tilesY ?? saved.tiles;
    requireThat(
        Number.isSafeInteger(saved.tiles) &&
            saved.tiles >= 3 &&
            saved.tiles <= 32 &&
            Number.isSafeInteger(tilesY) &&
            tilesY >= 3 &&
            tilesY <= 32 &&
            area.width === saved.tiles * 10 &&
            area.height === tilesY * 10,
        'Saved-area dimensions do not match source area: ' + entry.areaId,
    );
    const nx = saved.tiles * 16 + 1,
        ny = tilesY * 16 + 1,
        count = nx * ny;
    requireThat(
        count <= MAX_SAMPLES &&
            area.elevation?.width === nx &&
            area.elevation?.height === ny &&
            area.elevation?.spacing === 0.625 &&
            area.elevation?.origin?.[0] === 0 &&
            area.elevation?.origin?.[1] === 0 &&
            area.elevation.values?.length === count,
        'Saved-area grid dimensions/spacing mismatch: ' + entry.areaId,
    );
    requireThat(
        entry.width === area.width &&
            entry.height === area.height &&
            area.width === (nx - 1) * area.elevation.spacing &&
            area.height === (ny - 1) * area.elevation.spacing,
        'Region placement dimensions do not match saved grid: ' + entry.areaId,
    );
    const converted = convertArea(saved, { path: area.source.path, sha256: sourceHash, layers }).areas[0];
    requireThat(
        converted.width === area.width &&
            converted.height === area.height &&
            equal(converted.elevation, area.elevation) &&
            equal(converted.rasters, area.rasters),
        'Original converted elevation/material/blend/chasm/water grids do not match the saved-area source: ' + entry.areaId,
    );
    for (const key of ['palette', 'water', 'sourceMetadata', 'originals', 'groups', 'unknownRecords']) {
        requireThat(
            equal(converted.extensions[key], area.extensions[key]),
            'Original converted source metadata differs in ' + key + ': ' + entry.areaId,
        );
    }
    const heightBytes = decodeBase64(saved.heights, 'heights');
    const materialBytes = decodeBase64(saved.materials, 'materials');
    requireThat(
        heightBytes.length === count * 4 && materialBytes.length === count,
        'Saved-area binary grid length mismatch: ' + entry.areaId,
    );
    const heightView = new DataView(heightBytes.buffer, heightBytes.byteOffset, heightBytes.byteLength);
    const baseHeights = new Float32Array(count);
    for (let k = 0; k < count; k++) {
        const v = heightView.getFloat32(k * 4, true);
        requireThat(
            Number.isFinite(v) && Object.is(v, Math.fround(area.elevation.values[k])),
            'Original height samples do not match converted source at ' + entry.areaId + ':' + k,
        );
        baseHeights[k] = v;
    }
    requireThat(
        Array.isArray(saved.palette) &&
            saved.palette.length > 0 &&
            saved.palette.length <= 256 &&
            saved.palette.every(v => typeof v === 'string' && v.length > 0) &&
            new Set(saved.palette).size === saved.palette.length &&
            equal(saved.palette, area.extensions.palette),
        'Palette is missing, duplicated or differs from converted source: ' + entry.areaId,
    );
    const materialRaster = area.rasters.find(r => r.id === 'materials' && r.kind === 'material');
    requireThat(
        materialRaster &&
            materialRaster.width === nx &&
            materialRaster.height === ny &&
            materialRaster.spacing === 0.625 &&
            equal(materialRaster.origin, [0, 0]) &&
            materialRaster.values.length === count,
        'Converted material raster is unavailable: ' + entry.areaId,
    );
    for (let k = 0; k < count; k++) {
        requireThat(
            materialBytes[k] < saved.palette.length && materialRaster.values[k] === materialBytes[k],
            'Original material samples do not match converted source at ' + entry.areaId + ':' + k,
        );
    }
    let blendBytes = new Uint8Array(count * 2);
    if (saved.blend !== undefined && saved.blend !== null && saved.blend !== '') {
        blendBytes = decodeBase64(saved.blend, 'blend');
        requireThat(blendBytes.length === count * 2, 'Blend grid length mismatch: ' + entry.areaId);
    }
    const blendView = new DataView(blendBytes.buffer, blendBytes.byteOffset, blendBytes.byteLength);
    return { saved, datum, nx, ny, count, heightBytes, heightView, baseHeights, materialBytes, blendView };
}

function areaFields(area) {
    const { elevation, rasters, ...rest } = area;
    return rest;
}

function makeAreaPatch(base, preview, entry, source, routes, materialByRoute) {
    requireThat(equal(areaFields(base), areaFields(preview)), 'Preview changed non-terrain area data: ' + entry.areaId);
    requireThat(
        preview.elevation.width === base.elevation.width &&
            preview.elevation.height === base.elevation.height &&
            preview.elevation.spacing === base.elevation.spacing &&
            equal(preview.elevation.origin, base.elevation.origin) &&
            Array.isArray(preview.elevation.values) &&
            preview.elevation.values.length === source.count &&
            preview.elevation.values.every(Number.isFinite),
        'Preview elevation metadata/samples invalid: ' + entry.areaId,
    );
    const originals = new Map(base.rasters.map(r => [r.id, r]));
    const generated = [];
    for (const raster of preview.rasters) {
        if (originals.has(raster.id)) {
            requireThat(equal(originals.get(raster.id), raster), 'Preview modified original raster: ' + entry.areaId + ':' + raster.id);
            originals.delete(raster.id);
            continue;
        }
        requireThat(
            raster.kind === 'road-coverage' &&
                raster.provenance?.owner === 'procedural-generation' &&
                raster.provenance.revision === 1 &&
                typeof raster.provenance.parentRouteId === 'string',
            'Unsupported generated raster in preview: ' + entry.areaId + ':' + raster.id,
        );
        const route = routes.get(raster.provenance.parentRouteId);
        requireThat(
            route &&
                route.kind === 'road' &&
                route.layerId === raster.layerId &&
                raster.width === source.nx &&
                raster.height === source.ny &&
                raster.spacing === 0.625 &&
                equal(raster.origin, [0, 0]) &&
                raster.values?.length === source.count,
            'Generated road raster does not match an authoritative road route: ' + raster.id,
        );
        requireThat(raster.id === 'generated:road:' + route.id, 'Unexpected generated raster identity: ' + raster.id);
        generated.push({ raster, route });
    }
    requireThat(originals.size === 0, 'Preview dropped an original raster: ' + entry.areaId);
    requireThat(generated.length > 0, 'No generated road coverage for affected area: ' + entry.areaId);
    if (preview.elevation.generation) {
        requireThat(
            preview.elevation.generation.owner === 'procedural-generation' &&
                preview.elevation.generation.revision === 1 &&
                generated.every(g => preview.elevation.generation.parentRouteIds?.includes(g.route.id)),
            'Generated elevation ownership metadata mismatch: ' + entry.areaId,
        );
    } else throw new Error('Generated elevation ownership metadata missing: ' + entry.areaId);

    const heightBytes = source.heightBytes.slice();
    const heightView = new DataView(heightBytes.buffer, heightBytes.byteOffset, heightBytes.byteLength);
    const materialBytes = source.materialBytes.slice();
    const coverageRoutes = Array.from({ length: source.count }, () => []);
    for (const { raster, route } of generated) {
        for (let k = 0; k < source.count; k++) {
            const v = raster.values[k];
            if (v === null) continue;
            requireThat(v === 1, 'Fractional road coverage cannot be represented as native material paint: ' + route.id);
            coverageRoutes[k].push(route.id);
        }
    }
    const elevationChanges = [],
        materialChanges = [],
        changed = new Set();
    const targetMaterials = new Int16Array(source.count).fill(-1);
    const materialOwners = Array.from({ length: source.count }, () => []);
    for (const { route } of generated) {
        const texture = materialByRoute[route.id];
        requireThat(typeof texture === 'string' && texture.length > 0, 'Explicit road material mapping required for route: ' + route.id);
        const matches = source.saved.palette.map((name, index) => (name === texture ? index : -1)).filter(index => index >= 0);
        requireThat(
            matches.length === 1,
            'Road material must match exactly one existing palette entry in ' + entry.areaId + ': ' + texture,
        );
        const materialIndex = matches[0];
        const raster = generated.find(g => g.route.id === route.id).raster;
        for (let k = 0; k < source.count; k++) {
            if (raster.values[k] === null) continue;
            if (targetMaterials[k] !== -1 && targetMaterials[k] !== materialIndex) {
                throw new Error('Overlapping road routes request conflicting materials at ' + entry.areaId + ':' + k);
            }
            targetMaterials[k] = materialIndex;
            materialOwners[k].push(route.id);
        }
    }
    for (let k = 0; k < source.count; k++) {
        const beforeNative = source.baseHeights[k];
        const afterNative = Math.fround(preview.elevation.values[k]);
        requireThat(Number.isFinite(afterNative), 'Generated native-local height is non-finite: ' + entry.areaId + ':' + k);
        if (!Object.is(beforeNative, afterNative)) {
            requireThat(
                coverageRoutes[k].length > 0,
                'Preview changed elevation outside explicit road coverage: ' + entry.areaId + ':' + k,
            );
            heightView.setFloat32(k * 4, afterNative, true);
            const x = entry.placement.x + (k % source.nx) * 0.625;
            const y = entry.placement.y + Math.floor(k / source.nx) * 0.625;
            elevationChanges.push({
                index: k,
                localXY: [(k % source.nx) * 0.625, Math.floor(k / source.nx) * 0.625],
                worldXY: [x, y],
                beforeNative,
                afterNative,
                beforePhysical: beforeNative + source.datum,
                afterPhysical: afterNative + source.datum,
                routeIds: [...coverageRoutes[k]].sort(),
            });
            changed.add(k);
        }
        const materialIndex = targetMaterials[k];
        if (materialIndex >= 0 && materialBytes[k] !== materialIndex) {
            const blend = source.blendView.getUint16(k * 2, true);
            requireThat(blend === 0, 'Cannot replace a painted sample with active blend ownership: ' + entry.areaId + ':' + k);
            const before = materialBytes[k];
            materialBytes[k] = materialIndex;
            const x = entry.placement.x + (k % source.nx) * 0.625;
            const y = entry.placement.y + Math.floor(k / source.nx) * 0.625;
            materialChanges.push({
                index: k,
                localXY: [(k % source.nx) * 0.625, Math.floor(k / source.nx) * 0.625],
                worldXY: [x, y],
                beforeIndex: before,
                afterIndex: materialIndex,
                beforeTexture: source.saved.palette[before],
                afterTexture: source.saved.palette[materialIndex],
                routeIds: [...materialOwners[k]].sort(),
            });
            changed.add(k);
        }
    }
    requireThat(changed.size > 0, 'No native height or material samples changed for ' + entry.areaId);
    const replacements = {};
    if (elevationChanges.length) replacements.heights = encodeBase64(heightBytes);
    if (materialChanges.length) replacements.materials = encodeBase64(materialBytes);
    const text = patchTopLevel(source.text, replacements);
    const reparsed = JSON.parse(text);
    const writtenHeights = decodeBase64(reparsed.heights, 'written heights');
    const writtenMaterials = decodeBase64(reparsed.materials, 'written materials');
    requireThat(
        writtenHeights.length === source.count * 4 && writtenMaterials.length === source.count,
        'Staged output grid length mismatch: ' + entry.areaId,
    );
    const writtenHeightView = new DataView(writtenHeights.buffer, writtenHeights.byteOffset, writtenHeights.byteLength);
    for (let k = 0; k < source.count; k++) {
        requireThat(
            Object.is(writtenHeightView.getFloat32(k * 4, true), Math.fround(preview.elevation.values[k])),
            'Staged output height verification failed: ' + entry.areaId + ':' + k,
        );
        requireThat(writtenMaterials[k] === materialBytes[k], 'Staged output material verification failed: ' + entry.areaId + ':' + k);
    }
    requireThat(source.saved.name !== 'writeback', 'Reserved staging output filename: writeback.json');
    return {
        areaId: entry.areaId,
        resref: entry.resref,
        sourceName: source.saved.name,
        sourcePath: source.binding.path,
        sourceSha256: source.binding.sha256,
        fileName: source.saved.name + '.json',
        text,
        datumM: source.datum,
        frame: { source: entry.frame.source, confidence: entry.frame.confidence, nativeDatum: entry.frame.nativeDatum ?? null },
        dimensions: { width: base.elevation.width, height: base.elevation.height, spacing: base.elevation.spacing },
        routeIds: generated.map(g => g.route.id).sort(),
        elevationChanges,
        materialChanges,
        water: {
            sourceBodyCount: Array.isArray(source.saved.water) ? source.saved.water.length : 0,
            changed: false,
            generatedSamples: 0,
            policy: 'preserved unchanged; generated water writeback is unsupported',
        },
        changedSampleCount: changed.size,
        sourceBytes: source.binding.byteLength ?? source.text.length,
    };
}

/**
 * Prepare offline staged saved-area JSON. No file access or writes occur here.
 *
 * bindings: [{ areaId, path, text, sha256 }], where sha256 is over the exact
 * UTF-8 source-file bytes. roadMaterials maps each generated route ID to an
 * exact texture name already present in each affected area's palette.
 */
export function prepareNativeWriteback(regionDoc, generated, bindings, { roadMaterials } = {}) {
    validateRegion(regionDoc);
    requireThat(
        !regionDoc.generation && !regionDoc.region.streaming,
        'Original full-detail region required; generated/overview bases are refused',
    );
    const region = regionDoc.region;
    requireThat(
        object(region.sourceHashes) && Array.isArray(bindings) && object(roadMaterials),
        'Source bindings and explicit road material map are required',
    );
    const loadedIds = regionDoc.areas.map(a => a.id).sort();
    const sourceIds = Object.keys(region.sourceHashes).sort();
    requireThat(equal(loadedIds, sourceIds), 'Region sourceHashes must exactly cover loaded source areas');
    const baseAreas = new Map(regionDoc.areas.map(a => [a.id, a]));
    const index = new Map(region.areaIndex.map(e => [e.areaId, e]));
    const previewDoc = generated?.document;
    const report = generated?.report;
    validateRegion(previewDoc);
    requireThat(
        object(report) &&
            report.format === 'finux-procedural-generation-report' &&
            report.version === 1 &&
            report.regionId === region.id &&
            equal(report.sourceHashes, region.sourceHashes),
        'Generated report does not match original region/source hashes',
    );
    requireThat(
        previewDoc.generation?.kind === 'procedural-preview' &&
            previewDoc.generation?.owner === 'procedural-generation' &&
            previewDoc.generation?.regionId === region.id &&
            equal(previewDoc.generation.sourceHashes, region.sourceHashes),
        'Generated preview provenance does not match original region',
    );
    requireThat(
        equal(previewDoc.region.areaIndex, region.areaIndex) && equal(previewDoc.region.sourceHashes, region.sourceHashes),
        'Generated preview changed region source placement or hashes',
    );
    requireThat(Array.isArray(report.routes) && Array.isArray(report.unsupportedFeatures), 'Generated report is incomplete');
    const routes = new Map(previewDoc.region.routes.map(r => [r.id, r]));
    const generatedRoutes = new Set();
    for (const item of report.routes) {
        if (item.status === 'generated') {
            const route = routes.get(item.id);
            requireThat(route && route.kind === 'road', 'Only generated road routes can be written back: ' + item.id);
            generatedRoutes.add(item.id);
        }
    }
    requireThat(generatedRoutes.size > 0, 'No generated road route to write back');
    for (const item of report.unsupportedFeatures) {
        requireThat(!generatedRoutes.has(item.routeId), 'Generated route also has unsupported output: ' + item.routeId);
    }
    const mappingKeys = Object.keys(roadMaterials).sort();
    requireThat(equal(mappingKeys, [...generatedRoutes].sort()), 'Road material map must specify exactly every generated road route');
    const coverage = new Map();
    const coverageRoutes = new Set();
    for (const base of regionDoc.areas) {
        const preview = previewDoc.areas.find(a => a.id === base.id);
        requireThat(preview, 'Generated preview dropped area: ' + base.id);
        const entry = index.get(base.id);
        requireThat(entry?.availability === 'loaded', 'Missing loaded source area: ' + base.id);
        const generatedRasters = preview.rasters.filter(r => r.provenance?.owner === 'procedural-generation');
        for (const raster of generatedRasters) {
            requireThat(raster.kind === 'road-coverage', 'Generated river/water or other raster cannot be written back: ' + base.id);
            const routeId = raster.provenance?.parentRouteId;
            requireThat(generatedRoutes.has(routeId), 'Generated raster has no supported route report: ' + raster.id);
        }
        const routeIds = new Set(generatedRasters.map(r => r.provenance.parentRouteId));
        if (routeIds.size) {
            coverage.set(base.id, routeIds);
            for (const routeId of routeIds) coverageRoutes.add(routeId);
        }
    }
    requireThat(coverage.size > 0, 'No generated road raster coverage');
    requireThat(
        equal([...coverageRoutes].sort(), [...generatedRoutes].sort()),
        'Generated route report and per-area road coverage do not agree',
    );
    requireThat(bindings.length === coverage.size, 'Provide one exact original saved-area binding for every affected area and no extras');
    const bindingMap = new Map();
    for (const binding of bindings) {
        requireThat(
            object(binding) &&
                typeof binding.areaId === 'string' &&
                !bindingMap.has(binding.areaId) &&
                typeof binding.path === 'string' &&
                binding.path.length > 0 &&
                typeof binding.text === 'string' &&
                hash(binding.sha256),
            'Invalid or duplicate saved-area source binding',
        );
        bindingMap.set(binding.areaId, binding);
    }
    requireThat(
        equal([...bindingMap.keys()].sort(), [...coverage.keys()].sort()),
        'Saved-area source bindings do not match generated affected areas',
    );
    const files = [];
    const manifestAreas = [];
    for (const areaId of [...coverage.keys()].sort()) {
        const base = baseAreas.get(areaId),
            preview = previewDoc.areas.find(a => a.id === areaId);
        const entry = index.get(areaId),
            binding = bindingMap.get(areaId);
        requireThat(base.source?.kind === 'landscaper-area', 'Only saved-area JSON sources are supported: ' + areaId);
        requireThat(binding.sha256 === region.sourceHashes[areaId], 'Original saved-area bytes are stale: ' + areaId);
        const datum = validateFrame(base, entry);
        const source = validateSourceArea(base, entry, binding.text, binding.sha256, regionDoc.layers);
        source.text = binding.text;
        source.binding = binding;
        source.datum = datum;
        const patch = makeAreaPatch(base, preview, entry, source, routes, roadMaterials);
        files.push({ areaId, fileName: patch.fileName, text: patch.text, sourceSha256: patch.sourceSha256 });
        const { text: _text, ...summary } = patch;
        manifestAreas.push(summary);
    }
    requireThat(files.length > 0 && manifestAreas.some(a => a.changedSampleCount > 0), 'No changed staged outputs');
    const manifest = {
        format: 'finux-native-writeback',
        version: 1,
        kind: 'offline-staged-editable-area-json',
        regionId: region.id,
        sourceHashes: { ...region.sourceHashes },
        gridSha256: region.gridSha256 ?? null,
        generation: { kind: previewDoc.generation.kind, revision: previewDoc.generation.revision ?? null },
        frameRule:
            'PhysicalZ = nativeZ + datum; preview elevation values are already native-local and are copied without another datum adjustment',
        roadMaterials: { ...roadMaterials },
        waterPolicy: 'Original water definitions and metadata are preserved byte-for-byte; generated river/water writeback is rejected',
        unsupportedFeatures: report.unsupportedFeatures,
        sourceSeams: region.seams ?? [],
        previewSeamConflicts: report.seamConflicts ?? [],
        areas: manifestAreas,
        outputFiles: files.map(f => ({ areaId: f.areaId, fileName: f.fileName, sourceSha256: f.sourceSha256 })),
    };
    return { files, manifest };
}
