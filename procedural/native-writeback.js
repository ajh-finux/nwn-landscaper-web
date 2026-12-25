// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Offline, lossless patch adapter for the existing Area.toJSON saved-area format.
// It deliberately writes no ARE/GIT, import descriptor, HAK, MOD or workspace files.
import { generateRegion } from './generate.js';
import { importElevationArea, elevationSavePlacements } from './elevation-import.js';
import { convertArea } from './model.js';
import { validateRegion } from './region.js';
import { waterKind, validGeneratedRaster, waterFootprint, prepareNativeWater } from './native-water.js';
import {
    forestKind,
    cliffKind,
    placementBounds,
    forestEvidenceAreas,
    validateForestPlacements,
    prepareNativeForest,
} from './native-forest.js';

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

function validateSourceArea(area, entry, binding, layers) {
    const sourceText = binding.text,
        sourceHash = binding.sha256;
    const convertedHash = entry.sha256;
    requireThat(
        area.source?.kind === 'landscaper-area' && !area.extensions?.nativeImport,
        'Only a saved Area.toJSON source is supported; native import descriptors require their original sidecar custody',
    );
    requireThat(
        hash(sourceHash) &&
            sourceHash === area.source.sha256 &&
            hash(convertedHash) &&
            convertedHash === area.extensions.regionSource?.convertedSha256 &&
            (convertedHash === sourceHash || convertedHash === binding.convertedSha256),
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
    const options = { path: area.source.path, sha256: sourceHash, layers };
    // The import bridge verifies exact raw descriptor/GIT/sidecar bytes before
    // canonicalizing the save. Consume its separately bound originals receipt,
    // not a projection reconstructed from the editable overrides.
    const originalSource = area.extensions.originalsSource;
    if (area.extensions.originalPlacements !== undefined || originalSource !== undefined) {
        requireThat(
            object(originalSource) &&
                hash(originalSource.sha256) &&
                equal(originalSource, binding.originalsSource) &&
                typeof binding.originalsText === 'string' &&
                equal(JSON.parse(binding.originalsText), binding.originals) &&
                equal(binding.originals, area.extensions.originalPlacements),
            'Missing or mismatched verified original placement sidecar custody: ' + entry.areaId,
        );
        options.originals = binding.originals;
        options.originalsSource = originalSource;
    } else
        requireThat(
            binding.originals === undefined && binding.originalsSource === undefined && binding.originalsText === undefined,
            'Unexpected original placement sidecar: ' + entry.areaId,
        );
    const converted = convertArea(saved, options).areas[0];
    requireThat(
        converted.width === area.width &&
            converted.height === area.height &&
            equal(converted.elevation, area.elevation) &&
            equal(converted.rasters, area.rasters),
        'Original converted elevation/material/blend/chasm/water grids do not match the saved-area source: ' + entry.areaId,
    );
    for (const key of [
        'palette',
        'water',
        'sourceMetadata',
        'originals',
        'groups',
        'unknownRecords',
        'originalPlacements',
        'originalsSource',
    ]) {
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
    const chasm = saved.chasm == null ? null : decodeBase64(saved.chasm, 'chasm');
    requireThat(!chasm || chasm.length === count, 'Native chasm grid mismatch');
    requireThat(Array.isArray(saved.water), 'Saved area requires a native water body list');
    return {
        saved,
        datum,
        nx,
        ny,
        count,
        heightBytes,
        heightView,
        baseHeights,
        materialBytes,
        blendView,
        chasm,
        converted,
        convertedSha256: convertedHash,
        originals: options.originals,
        originalsSource: options.originalsSource,
    };
}

// Retain the existing raster guard for roads/water. Cliffs use a typed
// coverage mask with no native material intent.
function validateStageRaster(raster, route, nx, ny, layers) {
    if (!cliffKind(route?.kind)) return validGeneratedRaster(raster, route, nx, ny);
    const weight = layers.get(route.layerId)?.weight;
    requireThat(
        raster.kind === 'cliff-coverage' &&
            raster.id === 'generated:cliff:' + route.id &&
            raster.layerId === route.layerId &&
            raster.provenance?.owner === 'procedural-generation' &&
            raster.provenance.revision === 1 &&
            raster.provenance.parentRouteId === route.id &&
            raster.width === nx &&
            raster.height === ny &&
            raster.spacing === 0.625 &&
            equal(raster.origin, [0, 0]) &&
            Array.isArray(raster.values) &&
            raster.values.length === nx * ny &&
            Number.isFinite(weight) &&
            weight > 0 &&
            weight <= 1,
        'Invalid generated cliff coverage: ' + raster.id,
    );
}

// Ensure the point/outline evidence used for clearance is complete relative
// to the verified native input, not just a mutable procedural preview.
function verifyPlacementEvidence(base, source) {
    const native = source.converted;
    const originals = new Map(native.features.filter(f => placementBounds(f.geometry)).map(f => [f.id, f]));
    for (const feature of base.features.filter(f => placementBounds(f.geometry))) {
        const id = feature.properties.originalFeatureId;
        const original = originals.get(id);
        requireThat(
            original && equal(original.geometry, feature.geometry) && equal(original.provenance, feature.provenance),
            'Source point/outline evidence differs from saved area: ' + feature.id,
        );
        const { originalFeatureId: _id, parentRouteId: _route, ...properties } = feature.properties;
        requireThat(equal(original.properties, properties), 'Source placement properties differ: ' + feature.id);
        originals.delete(id);
    }
    requireThat(originals.size === 0, 'Region omits saved point/outline evidence: ' + base.id);
}

function areaFields(area) {
    const { elevation, rasters, features, ...rest } = area;
    return rest;
}

function makeAreaPatch(base, preview, entry, source, routes, roadMaterials, waterMaterials, routeReports, regionId, placements, layers) {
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
    const rasterGroups = new Map();
    for (const raster of preview.rasters) {
        if (originals.has(raster.id)) {
            requireThat(equal(originals.get(raster.id), raster), 'Preview modified original raster: ' + entry.areaId + ':' + raster.id);
            originals.delete(raster.id);
            continue;
        }
        const route = routes.get(raster.provenance?.parentRouteId);
        validateStageRaster(raster, route, source.nx, source.ny, layers);
        requireThat(routeReports.has(route.id), 'Generated raster without generated route report: ' + raster.id);
        if (!rasterGroups.has(route.id)) rasterGroups.set(route.id, { route, rasters: [] });
        rasterGroups.get(route.id).rasters.push(raster);
    }
    requireThat(originals.size === 0, 'Preview dropped an original raster: ' + entry.areaId);
    requireThat(rasterGroups.size > 0 || placements.length > 0, 'No generated coverage or placements for affected area: ' + entry.areaId);
    const generated = [...rasterGroups.values()].sort((a, b) => a.route.id.localeCompare(b.route.id));
    const ownerIds = preview.elevation.generation?.parentRouteIds;
    if (rasterGroups.size)
        requireThat(
            preview.elevation.generation?.owner === 'procedural-generation' &&
                [1, 2].includes(preview.elevation.generation.revision) &&
                Array.isArray(ownerIds) &&
                equal([...new Set(ownerIds)].sort(), [...rasterGroups.keys()].sort()),
            'Generated elevation ownership metadata mismatch: ' + entry.areaId,
        );

    const heightBytes = source.heightBytes.slice();
    const heightView = new DataView(heightBytes.buffer, heightBytes.byteOffset, heightBytes.byteLength);
    const materialBytes = source.materialBytes.slice();
    const coverageRoutes = Array.from({ length: source.count }, () => []);
    const covered = new Uint8Array(source.count);
    const waterCovered = new Uint8Array(source.count);
    const roadCovered = new Uint8Array(source.count);
    const cliffCovered = new Uint8Array(source.count);
    const footprints = [];
    const elevationChanges = [],
        materialChanges = [],
        changed = new Set();
    const targetMaterials = new Int16Array(source.count).fill(-1);
    const materialOwners = Array.from({ length: source.count }, () => []);
    for (const { route, rasters } of generated) {
        const areaReport = routeReports.get(route.id).areas?.find(a => a.areaId === entry.areaId);
        requireThat(
            Number.isSafeInteger(areaReport?.samples) && areaReport.samples > 0,
            'Missing route coverage report for ' + route.id + ' / ' + entry.areaId,
        );
        let mask;
        if (route.kind === 'road') {
            requireThat(rasters.length === 1 && rasters[0].kind === 'road-coverage', 'Expected one road coverage raster');
            mask = Uint8Array.from(rasters[0].values, v => {
                requireThat(v === null || v === 1, 'Fractional road coverage cannot be represented as native material paint: ' + route.id);
                return v === 1 ? 1 : 0;
            });
            requireThat(mask.reduce((n, v) => n + v, 0) === areaReport.samples, 'Road coverage disagrees with report: ' + route.id);
        } else if (cliffKind(route.kind)) {
            requireThat(rasters.length === 1 && rasters[0].kind === 'cliff-coverage', 'Expected one cliff coverage raster');
            const weight = layers.get(route.layerId)?.weight;
            mask = Uint8Array.from(rasters[0].values, v => {
                requireThat(v === null || v === weight, 'Cliff coverage differs from layer weight: ' + route.id);
                return v === null ? 0 : 1;
            });
            requireThat(mask.reduce((n, v) => n + v, 0) === areaReport.samples, 'Cliff coverage disagrees with report: ' + route.id);
        } else {
            const footprint = waterFootprint(route, rasters, entry, source.nx, source.ny, areaReport.samples);
            footprints.push(footprint);
            mask = footprint.mask;
        }
        const texture = cliffKind(route.kind) ? null : route.kind === 'road' ? roadMaterials[route.id] : waterMaterials[route.id];
        requireThat(
            (route.kind !== 'road' && texture === null) || (typeof texture === 'string' && texture.length > 0),
            'Explicit ' + (route.kind === 'road' ? 'road' : 'water bed') + ' material mapping required for route: ' + route.id,
        );
        const materialIndex = texture === null ? -1 : source.saved.palette.indexOf(texture);
        requireThat(
            texture === null || materialIndex >= 0,
            (route.kind === 'road' ? 'Road' : 'Water bed') +
                ' material must match exactly one existing palette entry in ' +
                entry.areaId +
                ': ' +
                texture,
        );
        for (let k = 0; k < source.count; k++) {
            if (!mask[k]) continue;
            requireThat(!source.chasm?.[k], 'Generated feature crosses a native chasm: ' + entry.areaId + ':' + k);
            if (route.kind === 'road') {
                requireThat(
                    !waterCovered[k] && !cliffCovered[k],
                    'Road/water or cliff overlap requires an explicit policy: ' + entry.areaId + ':' + k,
                );
                roadCovered[k] = 1;
            } else if (cliffKind(route.kind)) {
                requireThat(!covered[k], 'Cliff overlaps another generated terrain feature: ' + entry.areaId + ':' + k);
                cliffCovered[k] = 1;
                const delta = preview.elevation.values[k] - source.baseHeights[k];
                const maxHeight = Math.max(
                    route.properties.height ?? 4,
                    ...(route.properties.sections ?? []).map(v => v.properties.height ?? 4),
                );
                requireThat(
                    Number.isFinite(maxHeight) &&
                        maxHeight >= 0 &&
                        maxHeight <= 100 &&
                        delta >= -EPS &&
                        delta <= maxHeight * layers.get(route.layerId).weight + EPS,
                    'Cliff elevation exceeds configured raise profile: ' + route.id + ':' + k,
                );
            } else {
                requireThat(
                    !roadCovered[k] && !waterCovered[k] && !cliffCovered[k],
                    'Overlapping water/road or water courses require an explicit policy: ' + entry.areaId + ':' + k,
                );
                waterCovered[k] = 1;
            }
            covered[k] = 1;
            coverageRoutes[k].push(route.id);
            if (materialIndex < 0) continue;
            requireThat(
                targetMaterials[k] < 0 || targetMaterials[k] === materialIndex,
                'Overlapping routes request conflicting materials at ' + entry.areaId + ':' + k,
            );
            targetMaterials[k] = materialIndex;
            materialOwners[k].push(route.id);
        }
    }
    // Existing saved curves carry compare-and-restore paint/height ownership.
    // Refuse a water stage that would silently steal or invalidate that ownership.
    for (const curve of footprints.length || cliffCovered.some(Boolean) ? (source.saved.paintCurves ?? []) : []) {
        for (const run of curve.runs ?? []) {
            const [start, length, under] = run;
            requireThat(
                Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= 0 && length > 0 && start + length <= source.count,
                'Invalid existing paint ownership range',
            );
            if (under === -1) continue;
            for (let k = start; k < start + length; k++)
                requireThat(!waterCovered[k], 'Generated water intersects existing paint ownership: ' + entry.areaId + ':' + k);
        }
        for (const [k] of curve.generation?.heights ?? [])
            requireThat(
                !waterCovered[k] && !cliffCovered[k],
                'Generated terrain intersects existing generated height ownership: ' + entry.areaId + ':' + k,
            );
    }
    // Cliffs cannot silently raise the ground beneath a source object, door,
    // or trigger/encounter outline. Match the generator's conservative bounds.
    if (cliffCovered.some(Boolean)) {
        let work = 0;
        for (const feature of base.features) {
            const b = placementBounds(feature.geometry);
            if (!b) continue;
            for (let j = Math.max(0, Math.floor(b.south / 0.625)); j <= Math.min(source.ny - 1, Math.ceil(b.north / 0.625)); j++)
                for (let i = Math.max(0, Math.floor(b.west / 0.625)); i <= Math.min(source.nx - 1, Math.ceil(b.east / 0.625)); i++) {
                    requireThat(++work <= 32000000, 'Cliff placement verification exceeds work limit');
                    const k = j * source.nx + i;
                    requireThat(
                        !cliffCovered[k] || Math.abs(preview.elevation.values[k] - source.baseHeights[k]) <= EPS,
                        'Cliff intersects an existing placement or outline: ' + entry.areaId,
                    );
                }
        }
    }
    for (const placement of placements) {
        const p = placement.feature.properties;
        const x = p.x / 0.625,
            y = p.y / 0.625;
        for (const j of [Math.floor(y), Math.ceil(y)])
            for (const i of [Math.floor(x), Math.ceil(x)])
                requireThat(!covered[j * source.nx + i], 'Forest placement overlaps generated terrain: ' + placement.feature.id);
    }
    requireThat(
        ![...(source.saved.objects ?? []), ...(source.saved.things ?? [])].some(o => o.proceduralForest),
        'Generated forest cannot be reused as an original source; reset to immutable original',
    );
    const forest = placements.length
        ? prepareNativeForest({
              saved: source.saved,
              placements,
              regionId,
              areaId: entry.areaId,
              sourceSha256: source.binding.sha256,
          })
        : null;
    const nativeHeights = Float32Array.from(preview.elevation.values);
    const water = prepareNativeWater({
        regionId,
        areaId: entry.areaId,
        sourceSha256: source.binding.sha256,
        datum: source.datum,
        nx: source.nx,
        ny: source.ny,
        baseHeights: source.baseHeights,
        heights: nativeHeights,
        chasm: source.chasm,
        sourceBodies: source.saved.water,
        footprints,
        covered,
    });
    for (let k = 0; k < source.count; k++) {
        const beforeNative = source.baseHeights[k];
        const afterNative = Math.fround(preview.elevation.values[k]);
        requireThat(Number.isFinite(afterNative), 'Generated native-local height is non-finite: ' + entry.areaId + ':' + k);
        if (!Object.is(beforeNative, afterNative)) {
            requireThat(
                coverageRoutes[k].length > 0,
                'Preview changed elevation outside explicit road coverage, water bed coverage or cliff coverage: ' + entry.areaId + ':' + k,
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
        if (materialIndex >= 0 && waterCovered[k]) {
            requireThat(
                source.blendView.getUint16(k * 2, true) === 0,
                'Cannot paint a water bed sample with active blend ownership: ' + entry.areaId + ':' + k,
            );
        }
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
    requireThat(
        changed.size > 0 || water.summary.changed || forest,
        'No native height, material, water or placement changes for ' + entry.areaId,
    );
    const replacements = {};
    if (elevationChanges.length) replacements.heights = encodeBase64(heightBytes);
    if (materialChanges.length) replacements.materials = encodeBase64(materialBytes);
    if (water.summary.changed) replacements.water = water.bodies;
    if (forest) {
        replacements.things = forest.things;
        replacements.nextThingId = forest.nextThingId;
    }
    const text = patchTopLevel(source.text, replacements);
    const reparsed = JSON.parse(text);
    requireThat(equal(reparsed.water, water.bodies), 'Staged native water records differ: ' + entry.areaId);
    if (forest)
        requireThat(
            equal(reparsed.things, forest.things) && reparsed.nextThingId === forest.nextThingId,
            'Staged native forest things or allocation counter differ: ' + entry.areaId,
        );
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
        convertedSha256: source.convertedSha256,
        fileName: source.saved.name + '.json',
        text,
        datumM: source.datum,
        frame: { source: entry.frame.source, confidence: entry.frame.confidence, nativeDatum: entry.frame.nativeDatum ?? null },
        dimensions: { width: base.elevation.width, height: base.elevation.height, spacing: base.elevation.spacing },
        routeIds: [...new Set([...generated.map(g => g.route.id), ...placements.map(p => p.route.id)])].sort(),
        elevationChanges,
        materialChanges,
        water: water.summary,
        ...(forest ? { forest: forest.summary } : {}),
        cliff: {
            coveredSamples: cliffCovered.reduce((n, v) => n + v, 0),
            changedSamples: elevationChanges.filter(c => cliffCovered[c.index]).length,
        },
        changedSampleCount: changed.size,
        sourceBytes: source.binding.byteLength ?? source.text.length,
    };
}

// Separate explicitly selected base-terrain pass. Use the same original-byte,
// converted-source, placement-evidence and lossless top-level patch guards as
// the route adapter. Recompute from the original; never trust preview values.
function prepareElevationWriteback(regionDoc, generated, bindings, maps) {
    const { document: preview, report } = generated;
    const input = preview.generation.elevationImport;
    requireThat(
        Object.values(maps).every(m => Object.keys(m).length === 0),
        'Elevation import cannot be combined with route material/forest generation',
    );
    const edits = {
        format: 'finux-region-edits',
        version: 1,
        regionId: regionDoc.region.id,
        sourceHashes: regionDoc.region.sourceHashes,
        routes: preview.region.routes,
        ...(preview.authoringLayers ? { authoringLayers: preview.authoringLayers } : {}),
        elevationImport: input,
    };
    const expected = generateRegion(regionDoc, edits);
    requireThat(
        equal(expected.document, preview) && equal(expected.report, report),
        'Elevation preview/report differs from deterministic source recomputation',
    );
    const ids = report.affectedAreas.map(a => a.areaId).sort();
    requireThat(
        ids.length > 0 && bindings.length === ids.length && equal(bindings.map(b => b.areaId).sort(), ids),
        'Provide exactly one source binding per affected elevation area',
    );
    const files = [],
        areas = [];
    for (const areaId of ids) {
        const base = regionDoc.areas.find(a => a.id === areaId);
        const entry = regionDoc.region.areaIndex.find(e => e.areaId === areaId);
        const binding = bindings.find(b => b.areaId === areaId);
        requireThat(
            entry.placement.z !== null,
            'Native writeback requires verified manifest datum; explicitly resolved preview offset must first be reconciled: ' + areaId,
        );
        requireThat(
            binding && typeof binding.text === 'string' && typeof binding.path === 'string' && binding.path.length > 0,
            'Invalid original saved-area binding: ' + areaId,
        );
        const source = validateSourceArea(base, entry, binding, regionDoc.layers);
        verifyPlacementEvidence(base, source);
        const result = importElevationArea(base, entry, input);
        const heights = source.heightBytes.slice();
        const view = new DataView(heights.buffer, heights.byteOffset, heights.byteLength);
        for (let k = 0; k < source.count; k++) view.setFloat32(k * 4, result.area.elevation.values[k], true);
        const replacements = { heights: encodeBase64(heights), ...elevationSavePlacements(source.saved, result.moves) };
        const text = patchTopLevel(binding.text, replacements);
        const after = JSON.parse(text);
        const converted = convertArea(after, {
            path: base.source.path,
            sha256: binding.sha256,
            layers: regionDoc.layers,
            ...(source.originals !== undefined ? { originals: source.originals, originalsSource: source.originalsSource } : {}),
        }).areas[0];
        requireThat(equal(converted.elevation.values, result.area.elevation.values), 'Elevation stage height readback mismatch: ' + areaId);
        const moved = new Map(result.moves.map(m => [m.identity, m]));
        for (const feature of converted.features) {
            const m = moved.get(feature.id);
            if (!m) continue;
            requireThat(
                feature.properties.x === m.x &&
                    feature.properties.y === m.y &&
                    feature.properties.z === m.afterZ &&
                    (feature.properties.bearing ?? 0) === m.bearing,
                'Elevation stage placement readback mismatch: ' + feature.id,
            );
            moved.delete(feature.id);
        }
        requireThat(moved.size === 0, 'Elevation stage omitted a moved placement');
        requireThat(source.saved.name !== 'writeback', 'Reserved staging output filename');
        const fileName = source.saved.name + '.json';
        files.push({ areaId, fileName, text, sourceSha256: binding.sha256 });
        areas.push({
            ...result.summary,
            resref: entry.resref,
            sourceName: source.saved.name,
            sourcePath: binding.path,
            sourceSha256: binding.sha256,
            convertedSha256: source.convertedSha256,
            fileName,
            datumM: source.datum,
            changedSampleCount: result.summary.changedSamples,
            routeIds: [],
            water: { changed: false, reviewRequired: result.summary.waterReview },
            elevationImport: { moves: result.moves, source: input.source },
        });
    }
    requireThat(new Set(files.map(f => f.fileName)).size === files.length, 'Staged native filenames collide');
    return {
        files,
        manifest: {
            format: 'finux-native-writeback',
            version: 1,
            kind: 'offline-staged-editable-area-json',
            regionId: regionDoc.region.id,
            sourceHashes: { ...regionDoc.region.sourceHashes },
            gridSha256: regionDoc.region.gridSha256 ?? null,
            generation: { kind: preview.generation.kind, revision: preview.generation.revision },
            frameRule: 'PhysicalZ = nativeZ + verified manifest datum',
            elevationImport: input,
            roadMaterials: {},
            waterMaterials: {},
            forestBlueprints: {},
            forestEvidenceAreaIds: [],
            waterPolicy: report.elevationImport.waterPolicy,
            unsupportedFeatures: [],
            sourceSeams: regionDoc.region.seams ?? [],
            previewSeamConflicts: report.seamConflicts,
            areas,
            outputFiles: files.map(({ areaId, fileName, sourceSha256 }) => ({ areaId, fileName, sourceSha256 })),
        },
    };
}

/**
 * Prepare offline staged saved-area JSON. No file access or writes occur here.
 *
 * bindings: [{ areaId, path, text, sha256 }], where sha256 is over the exact
 * UTF-8 source-file bytes. roadMaterials maps each generated route ID to an
 * exact texture name already present in each affected area's palette.
 * Forest additionally requires original bindings for the model exemplar and
 * neighboring clearance evidence, even when those areas receive no output.
 * Forest/cliff have no material mapping: forest appends editable Things;
 * cliff changes only covered heights. All outputs use this same transaction.
 */
export function prepareNativeWriteback(
    regionDoc,
    generated,
    bindings,
    { roadMaterials = {}, waterMaterials = {}, forestBlueprints = {} } = {},
) {
    validateRegion(regionDoc);
    requireThat(
        !regionDoc.generation && !regionDoc.region.streaming,
        'Original full-detail region required; generated/overview bases are refused',
    );
    const region = regionDoc.region;
    requireThat(
        object(region.sourceHashes) &&
            Array.isArray(bindings) &&
            object(roadMaterials) &&
            object(waterMaterials) &&
            object(forestBlueprints),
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
    if (previewDoc.generation.elevationImport !== undefined)
        return prepareElevationWriteback(regionDoc, generated, bindings, { roadMaterials, waterMaterials, forestBlueprints });
    requireThat(
        equal(previewDoc.region.areaIndex, region.areaIndex) && equal(previewDoc.region.sourceHashes, region.sourceHashes),
        'Generated preview changed region source placement or hashes',
    );
    requireThat(Array.isArray(report.routes) && Array.isArray(report.unsupportedFeatures), 'Generated report is incomplete');
    const routes = new Map(previewDoc.region.routes.map(r => [r.id, r]));
    const layers = new Map(previewDoc.layers.map(layer => [layer.id, layer]));
    const generatedRoutes = new Set(),
        routeReports = new Map(),
        reportedIds = new Set();
    const roadIds = [],
        waterIds = [];
    for (const item of report.routes) {
        requireThat(typeof item.id === 'string' && !reportedIds.has(item.id), 'Duplicate or invalid generation route report: ' + item.id);
        reportedIds.add(item.id);
        if (item.status !== 'generated') continue;
        const route = routes.get(item.id);
        requireThat(
            route && route.enabled && (route.kind === 'road' || waterKind(route.kind) || cliffKind(route.kind) || forestKind(route.kind)),
            'Only generated road, water, cliff and forest routes can be written back: ' + item.id,
        );
        requireThat(
            Array.isArray(item.areas) && item.areas.length > 0 && new Set(item.areas.map(a => a.areaId)).size === item.areas.length,
            'Invalid route area report: ' + item.id,
        );
        generatedRoutes.add(item.id);
        routeReports.set(item.id, item);
        if (route.kind === 'road') roadIds.push(item.id);
        else if (waterKind(route.kind)) waterIds.push(item.id);
        else {
            const layer = layers.get(route.layerId);
            requireThat(
                route.properties.terrainGeneration?.version === 1 &&
                    layer &&
                    (previewDoc.authoringLayers ? layer.enabled : (layer.enabled ?? layer.visible)) &&
                    layer.weight > 0,
                'Forest/cliff route lacks explicit enabled generation configuration',
            );
        }
    }
    requireThat(generatedRoutes.size > 0, 'No generated road route, water, forest or cliff route to write back');
    for (const item of report.unsupportedFeatures) {
        requireThat(!generatedRoutes.has(item.routeId), 'Generated route also has unsupported output: ' + item.routeId);
        // Never publish part of a crossing or otherwise failed water generation.
        const unsupported = routes.get(item.routeId);
        if (unsupported?.enabled && waterKind(unsupported.kind) && !unsupported.authoringOnly && !unsupported.properties?.authoringOnly)
            throw new Error('Unsupported water flow or footprint: ' + item.reason);
        if (
            unsupported?.enabled &&
            (cliffKind(unsupported.kind) || forestKind(unsupported.kind)) &&
            unsupported.properties.terrainGeneration?.version === 1
        )
            throw new Error('Unsupported forest/cliff generation: ' + item.reason);
        if (/bridge|road\/river corridor overlap|road\/water|terrain feature corridor overlap/i.test(item.reason ?? ''))
            throw new Error('Unsafe road/water overlap: ' + item.reason);
    }
    requireThat(
        equal(Object.keys(roadMaterials).sort(), roadIds.sort()),
        'Road material map must specify exactly every generated road route',
    );
    requireThat(
        Object.keys(waterMaterials).every(id => waterIds.includes(id)),
        'Water material map names a non-generated water route',
    );
    const resolvedWaterMaterials = Object.create(null);
    for (const id of waterIds) {
        const route = routes.get(id),
            props = route.properties;
        const material = Object.hasOwn(waterMaterials, id) ? waterMaterials[id] : props.bedMaterial;
        requireThat(
            material === null || (typeof material === 'string' && material.length > 0),
            'Explicit water bed material mapping (or null to keep source paint) required for route: ' + id,
        );
        const sectionMaterials = (props.sections ?? []).map(section => section.properties?.bedMaterial).filter(v => v !== undefined);
        requireThat(
            sectionMaterials.every(v => v === material),
            'Varying section bed materials require an explicit material raster; refusing to flatten: ' + id,
        );
        resolvedWaterMaterials[id] = material;
    }
    requireThat(equal(previewDoc.areas.map(a => a.id).sort(), loadedIds), 'Generated preview changed loaded area identities');
    const coverage = new Map(),
        coverageRoutes = new Set(),
        forestFeatures = [];
    for (const base of regionDoc.areas) {
        const preview = previewDoc.areas.find(a => a.id === base.id);
        requireThat(preview, 'Generated preview dropped area: ' + base.id);
        const entry = index.get(base.id);
        requireThat(entry?.availability === 'loaded', 'Missing loaded source area: ' + base.id);
        const generatedRasters = preview.rasters.filter(r => r.provenance?.owner === 'procedural-generation');
        for (const raster of generatedRasters) {
            const route = routes.get(raster.provenance?.parentRouteId);
            requireThat(generatedRoutes.has(route?.id), 'Generated raster has no supported route report: ' + raster.id);
            validateStageRaster(raster, route, base.elevation.width, base.elevation.height, layers);
        }
        const originalFeatures = new Map(base.features.map(f => [f.id, f]));
        const generatedFeatures = [];
        for (const feature of preview.features) {
            if (originalFeatures.has(feature.id)) {
                requireThat(equal(originalFeatures.get(feature.id), feature), 'Preview changed original feature: ' + feature.id);
                originalFeatures.delete(feature.id);
                continue;
            }
            const route = routes.get(feature.provenance?.parentRouteId);
            requireThat(
                feature.provenance?.owner === 'procedural-generation' && generatedRoutes.has(route?.id) && forestKind(route.kind),
                'Unsupported generated feature: ' + feature.id,
            );
            generatedFeatures.push({ areaId: base.id, feature, route });
        }
        requireThat(originalFeatures.size === 0, 'Preview dropped original features: ' + base.id);
        forestFeatures.push(...generatedFeatures);
        const routeIds = new Set([...generatedRasters.map(r => r.provenance.parentRouteId), ...generatedFeatures.map(f => f.route.id)]);
        for (const id of routeIds)
            if (forestKind(routes.get(id).kind)) {
                const expected = routeReports.get(id).areas.find(a => a.areaId === base.id);
                requireThat(
                    expected?.samples === 0 && expected.placements === generatedFeatures.filter(f => f.route.id === id).length,
                    'Forest placement count disagrees with report: ' + id,
                );
            }
        for (const id of routeIds)
            requireThat(
                routeReports.get(id).areas.some(a => a.areaId === base.id),
                'Unexpected generated area: ' + id + ' / ' + base.id,
            );
        if (routeIds.size) {
            coverage.set(base.id, routeIds);
            for (const routeId of routeIds) coverageRoutes.add(routeId);
        } else requireThat(equal(base, preview), 'Preview changed an area without generated coverage: ' + base.id);
    }
    requireThat(coverage.size > 0, 'No generated terrain coverage or forest placements');
    requireThat(
        equal([...coverageRoutes].sort(), [...generatedRoutes].sort()),
        'Generated route report and per-area coverage do not agree',
    );
    for (const [id, item] of routeReports)
        for (const area of item.areas)
            requireThat(coverage.get(area.areaId)?.has(id), 'Reported route area lacks generated raster coverage: ' + id);
    if (Array.isArray(report.affectedAreas)) {
        requireThat(
            equal(report.affectedAreas.map(a => a.areaId).sort(), [...coverage.keys()].sort()),
            'Affected-area report differs from generated coverage',
        );
        for (const a of report.affectedAreas) {
            requireThat(
                Array.isArray(a.parentRouteIds) && equal([...new Set(a.parentRouteIds)].sort(), [...coverage.get(a.areaId)].sort()),
                'Affected-area route ownership mismatch: ' + a.areaId,
            );
            const placements = forestFeatures.filter(f => f.areaId === a.areaId).length;
            requireThat((a.generatedPlacements ?? 0) === placements, 'Affected-area placement count mismatch: ' + a.areaId);
        }
    }
    const required = new Set([...coverage.keys(), ...forestEvidenceAreas(regionDoc, forestFeatures)]);
    requireThat(
        bindings.length === required.size,
        'Provide one exact original saved-area binding for every affected and forest evidence area and no extras',
    );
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
        equal([...bindingMap.keys()].sort(), [...required].sort()),
        'Saved-area source bindings do not match generated affected areas',
    );
    const validatedSources = new Map();
    for (const areaId of [...required].sort()) {
        const base = baseAreas.get(areaId);
        const entry = index.get(areaId),
            binding = bindingMap.get(areaId);
        requireThat(base.source?.kind === 'landscaper-area', 'Only saved-area JSON sources are supported: ' + areaId);
        requireThat(
            binding.sha256 === base.source.sha256 &&
                (binding.sha256 === region.sourceHashes[areaId] || binding.convertedSha256 === region.sourceHashes[areaId]),
            'Original saved-area or converted bytes are stale: ' + areaId,
        );
        const datum = validateFrame(base, entry);
        const source = validateSourceArea(base, entry, binding, regionDoc.layers);
        source.text = binding.text;
        source.binding = binding;
        source.datum = datum;
        validatedSources.set(areaId, source);
        if (forestFeatures.length || [...(coverage.get(areaId) ?? [])].some(id => cliffKind(routes.get(id).kind)))
            verifyPlacementEvidence(base, source);
    }
    const forestByArea = validateForestPlacements(regionDoc, forestFeatures, validatedSources, forestBlueprints);
    const files = [],
        manifestAreas = [];
    for (const areaId of [...coverage.keys()].sort()) {
        const base = baseAreas.get(areaId),
            preview = previewDoc.areas.find(a => a.id === areaId);
        const entry = index.get(areaId),
            source = validatedSources.get(areaId);
        const patch = makeAreaPatch(
            base,
            preview,
            entry,
            source,
            routes,
            roadMaterials,
            resolvedWaterMaterials,
            routeReports,
            region.id,
            forestByArea.get(areaId) ?? [],
            layers,
        );
        files.push({ areaId, fileName: patch.fileName, text: patch.text, sourceSha256: patch.sourceSha256 });
        const { text: _text, ...summary } = patch;
        manifestAreas.push(summary);
    }
    requireThat(new Set(files.map(f => f.fileName)).size === files.length, 'Staged native filenames collide');
    requireThat(
        files.length > 0 && manifestAreas.some(a => a.changedSampleCount > 0 || a.water.changed || a.forest?.generatedPlacements > 0),
        'No changed staged outputs',
    );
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
        waterMaterials: { ...resolvedWaterMaterials },
        forestBlueprints: JSON.parse(JSON.stringify(forestBlueprints)),
        forestEvidenceAreaIds: [...required].filter(id => !coverage.has(id)).sort(),
        forestPolicy: 'Native editable Things placeables with verified blueprint receipts; no native collision or impassability guarantee',
        cliffPolicy: 'Elevation changes confined to explicit coverage; source materials unchanged',
        waterPolicy: 'Native-local bounded generated bodies; existing water flood preserved; regenerate from immutable original sources',
        unsupportedFeatures: report.unsupportedFeatures,
        sourceSeams: region.seams ?? [],
        previewSeamConflicts: report.seamConflicts ?? [],
        areas: manifestAreas,
        outputFiles: files.map(f => ({ areaId: f.areaId, fileName: f.fileName, sourceSha256: f.sourceSha256 })),
    };
    return { files, manifest };
}
