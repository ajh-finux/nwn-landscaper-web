// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { validateDocument } from './model.js';
import { composeRegion, regionalAuthoringLayers, validateRegion } from './region.js';
import { mergeAuthoringLayers, projectProceduralLayers } from '../js/authoring-layers.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const isHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const encode = value => Buffer.from(JSON.stringify(value) + '\n', 'utf8');
const copy = value => JSON.parse(JSON.stringify(value));
const own = (value, key) => Object.hasOwn(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pick = (value, keys) => Object.fromEntries(keys.filter(k => own(value, k)).map(k => [k, value[k]]));
const omit = (value, keys) => Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const headerKeys = ['format', 'version', 'units', 'axes', 'layers', 'warnings', 'authoringLayers'];
const regionKeys = ['id', 'name', 'cellSize', 'areaIndex', 'routes', 'gridSha256', 'sourceHashes', 'physicalElevationRange', 'seams'];
const areaKeys = ['id', 'name', 'width', 'height', 'source', 'elevation', 'features', 'rasters', 'extensions'];
const gridKeys = ['width', 'height', 'spacing', 'origin', 'values'];

function check(ok, message) {
    if (!ok) throw new Error(message);
}

export function checkMaxSide(maxSide) {
    check(Number.isSafeInteger(maxSide) && maxSide >= 2 && maxSide <= 257, 'max-side must be an integer from 2 to 257');
    return maxSide;
}

// Separate namespaces prevent collisions and unsafe path components.
export function detailURL(id) {
    check(typeof id === 'string' && id.length > 0, 'Invalid area ID');
    const name = /^[a-z0-9_-]{1,80}$/.test(id) ? 'a-' + id : 'h-' + hash(JSON.stringify(id));
    return 'details/' + name + '.json';
}

function gcd(a, b) {
    while (b) [a, b] = [b, a % b];
    return a;
}

// One integer stride divides both interval counts; never distort an aspect
// ratio, invent heights, interpolate dry water or move an endpoint.
function sampleGrid(grid, maxSide, extraKeys = []) {
    const nx = grid.width - 1,
        ny = grid.height - 1;
    const minimum = Math.max(1, Math.ceil(Math.max(nx, ny) / (maxSide - 1)));
    const divisor = gcd(nx, ny) || 1;
    let stride = minimum;
    for (; stride <= divisor; stride++) {
        if (divisor % stride !== 0) continue;
        const spacing = grid.spacing * stride;
        if ((nx / stride) * spacing === nx * grid.spacing && (ny / stride) * spacing === ny * grid.spacing) break;
    }
    check(stride <= divisor, 'Cannot preserve square spacing and exact endpoints at requested max-side');
    const width = nx / stride + 1,
        height = ny / stride + 1;
    const values = [];
    for (let y = 0; y < grid.height; y += stride) for (let x = 0; x < grid.width; x += stride) values.push(grid.values[y * grid.width + x]);
    return {
        grid: { ...pick(grid, extraKeys), width, height, spacing: grid.spacing * stride, origin: [...grid.origin], values },
        sampling: {
            stride,
            sourceWidth: grid.width,
            sourceHeight: grid.height,
            sourceSpacing: grid.spacing,
            width,
            height,
            spacing: grid.spacing * stride,
            omittedMetadataKeys: Object.keys(omit(grid, [...gridKeys, ...extraKeys])),
        },
    };
}

function sourceHash(region, entry, area) {
    check(object(region.sourceHashes) && own(region.sourceHashes, entry.areaId), 'Missing converted source hash: ' + entry.areaId);
    const sha = region.sourceHashes[entry.areaId];
    check(isHash(sha) && entry.sha256 === sha, 'Changed converted source hash: ' + entry.areaId);
    if (area && own(area.extensions, 'regionSource')) {
        check(area.extensions.regionSource?.convertedSha256 === sha, 'Changed area source provenance: ' + entry.areaId);
    }
    return sha;
}

function overviewArea(area, maxSide) {
    check(!own(area.extensions, 'proceduralDetail'), 'Already packaged area: ' + area.id);
    const elevation = sampleGrid(area.elevation, maxSide);
    const rasters = [],
        waterSampling = [];
    for (const raster of area.rasters) {
        if (raster.kind !== 'water') continue;
        const sampled = sampleGrid(raster, maxSide, ['id', 'kind', 'layerId']);
        rasters.push(sampled.grid);
        waterSampling.push({ id: raster.id, ...sampled.sampling });
    }
    const features = area.features.filter(
        f => f.kind === 'road' || f.kind === 'river' || f.properties.authoringOnly === true || f.properties.featureKind !== undefined,
    );
    const extensions = {};
    const omittedProvenanceKeys = [];
    function provenance(record, keys, path) {
        if (!object(record)) return undefined;
        omittedProvenanceKeys.push(...Object.keys(omit(record, keys)).map(k => path.concat(k)));
        return pick(record, keys);
    }
    for (const [key, keys] of [
        ['regionSource', ['originalAreaId', 'originalAreaName', 'convertedSha256']],
        ['originalsSource', ['path', 'sha256']],
    ]) {
        const record = provenance(area.extensions[key], keys, [key]);
        if (record) extensions[key] = record;
    }
    if (object(area.extensions.nativeImport?.files)) {
        const files = {};
        for (const [key, record] of Object.entries(area.extensions.nativeImport.files)) {
            const path = ['nativeImport', 'files', key];
            // Only converter file identities, not arbitrary additional payloads.
            if (!object(record) || typeof record.path !== 'string' || !isHash(record.sha256)) {
                omittedProvenanceKeys.push(path);
                continue;
            }
            Object.defineProperty(files, key, {
                value: provenance(record, ['path', 'sha256'], path),
                enumerable: true,
            });
        }
        extensions.nativeImport = { files };
    }
    extensions.proceduralDetail = {
        level: 'overview',
        approximate: true,
        method: 'endpoint-preserving-point-decimation',
        maxSide,
        elevation: elevation.sampling,
        water: waterSampling,
        counts: {
            features: area.features.length,
            overviewFeatures: features.length,
            detailOnlyFeatures: area.features.length - features.length,
            rasters: area.rasters.length,
            overviewRasters: rasters.length,
            detailOnlyRasters: area.rasters.length - rasters.length,
        },
        omittedAreaKeys: Object.keys(omit(area, areaKeys)),
        omittedExtensionKeys: Object.keys(omit(area.extensions, Object.keys(extensions))),
        omittedNativeImportKeys: object(area.extensions.nativeImport) ? Object.keys(omit(area.extensions.nativeImport, ['files'])) : [],
        omittedSourceKeys: Object.keys(omit(area.source, ['kind', 'path', 'sha256'])),
        omittedProvenanceKeys,
    };
    return copy({
        ...pick(area, ['id', 'name', 'width', 'height']),
        source: pick(area.source, ['kind', 'path', 'sha256']),
        elevation: elevation.grid,
        features,
        rasters,
        extensions,
    });
}

function newState(maxSide, onDetail) {
    checkMaxSide(maxSide);
    check(typeof onDetail === 'function', 'Expected detail callback');
    return {
        maxSide,
        onDetail,
        detailSources: Object.create(null),
        urls: new Set(),
        featureIds: new Set(),
        stats: { detailBytes: 0, fullElevationSamples: 0, overviewElevationSamples: 0, fullWaterSamples: 0, overviewWaterSamples: 0 },
    };
}

function reduceArea(state, area) {
    for (const f of area.features) {
        check(!state.featureIds.has(f.id), 'Duplicate regional feature ID: ' + f.id);
        state.featureIds.add(f.id);
    }
    const small = overviewArea(area, state.maxSide);
    state.stats.fullElevationSamples += area.elevation.values.length;
    state.stats.overviewElevationSamples += small.elevation.values.length;
    for (const raster of area.rasters) if (raster.kind === 'water') state.stats.fullWaterSamples += raster.values.length;
    for (const raster of small.rasters) state.stats.overviewWaterSamples += raster.values.length;
    return small;
}

// The overview owns global metadata. Standalone details retain global layer
// definitions and only their own area-local records / lifted route assignments.
function detailHeader(header, area) {
    if (!header.authoringLayers) return header;
    const state = header.authoringLayers;
    const routeIds = new Set(area.features.map(f => f.properties.parentRouteId).filter(id => id !== undefined));
    const { sourceAreas, ...extensions } = state.extensions;
    if (sourceAreas && Object.hasOwn(sourceAreas, area.id)) extensions.sourceAreas = { [area.id]: sourceAreas[area.id] };
    return {
        ...header,
        authoringLayers: {
            ...state,
            assignments: state.assignments.filter(
                a => a.areaId === area.id || (a.areaId === undefined && a.collection === 'routes' && routeIds.has(a.id)),
            ),
            images: state.images.filter(i => i.areaId === area.id),
            extensions,
        },
    };
}
function emitDetail(state, header, area, sha, packageMetadata) {
    const detail = { ...detailHeader(header, area), areas: [area], ...(packageMetadata ? { packageMetadata } : {}) };
    validateDocument(detail);
    const url = detailURL(area.id);
    check(!state.urls.has(url) && !own(state.detailSources, area.id), 'Duplicate detail');
    state.urls.add(url);
    const bytes = encode(detail);
    const record = { url, sha256: hash(bytes), bytes: bytes.length, sourceSha256: sha };
    state.detailSources[area.id] = record;
    state.stats.detailBytes += bytes.length;
    state.onDetail({ areaId: area.id, url, bytes, record: { ...record } });
}

function finish(state, header, region, areas, omissions) {
    const overview = copy({
        ...header,
        areas,
        region: {
            ...pick(region, regionKeys),
            streaming: { version: 1, detailSources: state.detailSources, ...(omissions ? { omissions } : {}) },
        },
    });
    validateRegion(overview);
    const overviewBytes = encode(overview);
    return {
        overview,
        overviewBytes,
        receipt: {
            version: 1,
            regionId: region.id,
            maxSide: state.maxSide,
            areaCount: region.areaIndex.length,
            detailCount: areas.length,
            routeCount: region.routes.length,
            overviewBytes: overviewBytes.length,
            overviewSha256: hash(overviewBytes),
            ...state.stats,
        },
    };
}

// Monolithic input is validated in per-area chunks (the shared whole-document
// validator has a 16M JSON-value cap). The finished root is validated normally.
export function packageRegion(doc, { maxSide = 65, onDetail = () => {} } = {}) {
    const state = newState(maxSide, onDetail);
    check(object(doc) && object(doc.region) && !own(doc.region, 'streaming'), 'Expected an unpackaged regional document');
    const region = doc.region;
    check(Array.isArray(doc.areas) && doc.areas.length > 0 && doc.areas.length <= 4096, 'Invalid loaded areas');
    check(Array.isArray(region.areaIndex) && region.areaIndex.length <= 4096, 'Invalid area index');
    const header = pick(doc, headerKeys);
    const entries = new Map(region.areaIndex.map(e => [e.areaId, e]));
    const loaded = region.areaIndex.filter(e => e.availability === 'loaded');
    check(
        loaded.length === doc.areas.length && object(region.sourceHashes) && Object.keys(region.sourceHashes).length === loaded.length,
        'Loaded areas and source hash map disagree',
    );
    const root = omit(doc, [...headerKeys, 'areas', 'region']);
    const regionExtra = omit(region, regionKeys);
    const hasMetadata = Object.keys(root).length + Object.keys(regionExtra).length > 0;
    const ordered = [...doc.areas].sort((a, b) => order(a.id, b.id));
    const small = new Map();
    for (const area of ordered) {
        const entry = entries.get(area.id);
        check(entry?.availability === 'loaded' && !small.has(area.id), 'Unknown or duplicate loaded area: ' + area.id);
        validateDocument({ ...detailHeader(header, area), areas: [area] });
        check(area.width === entry.width && area.height === entry.height, 'Area dimensions mismatch: ' + area.id);
        const sha = sourceHash(region, entry, area);
        small.set(area.id, reduceArea(state, area));
        emitDetail(state, header, area, sha, hasMetadata && area === ordered[0] ? { root, region: regionExtra } : undefined);
    }
    return finish(
        state,
        header,
        region,
        doc.areas.map(a => small.get(a.id)),
        {
            rootKeys: Object.keys(root),
            regionKeys: Object.keys(regionExtra),
            metadataDetailAreaId: hasMetadata ? ordered[0].id : null,
        },
    );
}

function equivalent(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => own(b, k) && equivalent(a[k], b[k]));
}

// Retain only edge samples for the exact physical seam diagnostics of the
// direct-source mode. No interior full-resolution grid survives a first pass.
function edges(area, entry) {
    const g = area.elevation;
    const line = (n, start, at) => ({
        start,
        spacing: g.spacing,
        values: Array.from({ length: n }, (_, i) => g.values[at(i)] + (entry.placement.z ?? 0)),
    });
    return {
        w: line(g.height, entry.placement.y, i => i * g.width),
        e: line(g.height, entry.placement.y, i => i * g.width + g.width - 1),
        s: line(g.width, entry.placement.x, i => i),
        n: line(g.width, entry.placement.x, i => (g.height - 1) * g.width + i),
    };
}

function compareSeams(entries, edgeById, warnings) {
    const byCell = new Map(entries.map(e => [e.coord.join(','), e]));
    const seams = [];
    const close = (a, b) => Math.abs(a - b) <= 1e-7;
    const end = e => e.start + (e.values.length - 1) * e.spacing;
    const value = (e, p) => {
        const t = Math.max(0, Math.min(e.values.length - 1, (p - e.start) / e.spacing));
        const i = Math.floor(t);
        const a = e.values[i];
        return i === e.values.length - 1 ? a : a + (e.values[i + 1] - a) * (t - i);
    };
    for (const a of entries) {
        if (a.availability !== 'loaded') continue;
        for (const [dx, dy, axis, high, low] of [
            [1, 0, 'x', 'e', 'w'],
            [0, 1, 'y', 'n', 's'],
        ]) {
            const b = byCell.get([a.coord[0] + dx, a.coord[1] + dy].join(','));
            if (b?.availability !== 'loaded') continue;
            const ea = edgeById.get(a.areaId)[high],
                eb = edgeById.get(b.areaId)[low];
            const boundaryA = axis === 'x' ? a.placement.x + a.width : a.placement.y + a.height;
            const boundaryB = axis === 'x' ? b.placement.x : b.placement.y;
            const name = a.resref + ' / ' + b.resref;
            const record = { areas: [a.areaId, b.areaId], axis };
            if (!close(boundaryA, boundaryB) || !close(ea.start, eb.start) || !close(end(ea), end(eb)))
                warnings.push(name + ': actual area boundaries do not fully align');
            const from = Math.max(ea.start, eb.start),
                to = Math.min(end(ea), end(eb));
            if (!close(boundaryA, boundaryB)) record.status = 'gap';
            else if (to <= from) record.status = 'no-shared-edge';
            else if (a.placement.z === null || b.placement.z === null) {
                record.status = 'unknown-datum';
                warnings.push(name + ': cannot compare physical seam with unassigned datum');
            } else {
                if (!close(ea.spacing, eb.spacing)) warnings.push(name + ': boundary grid spacings differ');
                const points = new Set([from, to]);
                for (const e of [ea, eb])
                    for (let i = 0; i < e.values.length; i++) {
                        const p = e.start + i * e.spacing;
                        if (p >= from && p <= to) points.add(p);
                    }
                let max = 0,
                    sum = 0;
                for (const p of points) {
                    const delta = Math.abs(value(ea, p) - value(eb, p));
                    max = Math.max(max, delta);
                    sum += delta;
                }
                Object.assign(record, { status: 'compared', samples: points.size, maxAbsDeltaM: max, meanAbsDeltaM: sum / points.size });
                if (max > 1e-7) warnings.push(name + ': physical elevation seam max ' + max.toFixed(3) + ' m (unchanged)');
            }
            seams.push(record);
        }
    }
    return seams;
}

// Two bounded passes over sources: first merge only lightweight overviews,
// metadata and edges, then verify each reread and emit standalone full chunks.
// readSource(binding) returns {resref, doc, sha256, dataRef?}; bindings contain
// resref and caller-owned input identity. Neither callback is asynchronous.
export function packageSources(grid, bindings, { gridSha256, maxSide = 65, readSource, onDetail = () => {} } = {}) {
    const state = newState(maxSide, onDetail);
    check(
        typeof readSource === 'function' && Array.isArray(bindings) && bindings.length > 0 && bindings.length <= 4096,
        'Invalid source bindings',
    );
    const ordered = [...bindings].sort((a, b) => order(a.resref, b.resref));
    check(new Set(ordered.map(b => b.resref)).size === ordered.length, 'Duplicate source binding');
    const layers = new Map(),
        small = [],
        routes = [],
        warnings = [],
        loaded = new Map(),
        edgeById = new Map();
    const nativeHashes = new Set(),
        hashes = new Set();
    const canonicalParts = [];
    let hasCanonical = false,
        legacyConflict = null,
        canonicalError = null;
    let region,
        header,
        min = Infinity,
        max = -Infinity;
    for (const binding of ordered) {
        const source = readSource(binding);
        check(source.resref === binding.resref, 'Source binding changed');
        const doc = composeRegion(grid, [source], { gridSha256 });
        const area = doc.areas[0];
        const entry = doc.region.areaIndex.find(e => e.areaId === area.id);
        const sha = sourceHash(doc.region, entry, area);
        check(!hashes.has(sha) && !nativeHashes.has(area.source.sha256), 'Duplicate native or converted source');
        hashes.add(sha);
        nativeHashes.add(area.source.sha256);
        if (!region) {
            region = pick(doc.region, ['id', 'name', 'cellSize', 'areaIndex', 'gridSha256']);
            header = pick(doc, ['format', 'version', 'units', 'axes']);
        }
        hasCanonical ||= doc.authoringLayers !== undefined;
        if (doc.authoringLayers) canonicalParts.push(doc.authoringLayers);
        else {
            try {
                canonicalParts.push(regionalAuthoringLayers(source.doc, area, entry, doc.region.routes));
            } catch (error) {
                canonicalError ??= error;
            }
        }
        for (const layer of doc.layers) {
            if (layers.has(layer.id) && !equivalent(layers.get(layer.id), layer)) legacyConflict ??= layer.id;
            if (!layers.has(layer.id)) layers.set(layer.id, layer);
        }
        warnings.push(...doc.warnings);
        routes.push(...doc.region.routes);
        loaded.set(area.id, entry);
        edgeById.set(area.id, edges(area, entry));
        const preview = reduceArea(state, area);
        preview.extensions.proceduralDetail.omittedConvertedRootKeys = Object.keys(omit(source.doc, [...headerKeys, 'areas']));
        small.push(preview);
        const range = doc.region.physicalElevationRange;
        if (range) {
            min = Math.min(min, range.min);
            max = Math.max(max, range.max);
        }
    }
    region.areaIndex = region.areaIndex.map(e => loaded.get(e.areaId) ?? e);
    region.sourceHashes = Object.fromEntries(region.areaIndex.filter(e => e.availability === 'loaded').map(e => [e.areaId, e.sha256]));
    region.routes = routes;
    region.physicalElevationRange = min === Infinity ? null : { min, max };
    region.seams = compareSeams(region.areaIndex, edgeById, warnings);
    if (hasCanonical) {
        if (canonicalError) throw canonicalError;
        header.authoringLayers = mergeAuthoringLayers(canonicalParts);
        header.layers = projectProceduralLayers(header.authoringLayers);
    } else {
        check(legacyConflict === null, 'Conflicting layer ID: ' + legacyConflict);
        header.layers = [...layers.values()].sort((a, b) => a.order - b.order || order(a.id, b.id));
    }
    header.warnings = warnings;
    validateRegion({ ...header, areas: small, region });
    for (const binding of ordered) {
        const source = readSource(binding);
        check(
            source.resref === binding.resref &&
                own(region.sourceHashes, binding.resref) &&
                source.sha256 === region.sourceHashes[binding.resref],
            'Changed converted source between passes: ' + binding.resref,
        );
        const area = composeRegion(grid, [source], { gridSha256 }).areas[0];
        const sha = sourceHash(region, loaded.get(area.id), area);
        const extra = omit(source.doc, [...headerKeys, 'areas']);
        emitDetail(state, header, area, sha, Object.keys(extra).length ? { convertedRoot: extra } : undefined);
    }
    return finish(state, header, region, small);
}

export function verifyDetail(bytes, overview, areaId) {
    const region = overview.region,
        streaming = region?.streaming;
    check(streaming?.version === 1 && object(streaming.detailSources) && own(streaming.detailSources, areaId), 'Unknown detail source');
    const record = streaming.detailSources[areaId];
    const entry = region.areaIndex.find(e => e.areaId === areaId && e.availability === 'loaded');
    check(entry && record.url === detailURL(areaId) && record.sourceSha256 === sourceHash(region, entry), 'Changed detail source');
    const data = Buffer.from(bytes);
    check(data.length === record.bytes && hash(data) === record.sha256, 'Detail bytes or SHA-256 mismatch');
    const detail = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
    validateDocument(detail);
    check(!own(detail, 'region') && detail.areas.length === 1, 'Expected standalone detail');
    const area = detail.areas[0];
    check(
        area.id === areaId && area.width === entry.width && area.height === entry.height && !own(area.extensions, 'proceduralDetail'),
        'Detail area identity or extent mismatch',
    );
    sourceHash(region, entry, area);
    return detail;
}
