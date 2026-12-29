// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { canonicalLayersForDocument, validateDocument } from './model.js';
import { validateSpline } from './route-spline.js';
import { mergeAuthoringLayers, projectProceduralLayers, scopeAuthoringLayers } from '../js/authoring-layers.js';

const MAX_ENTRIES = 4096;
const EPS = 1e-7;
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const label = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 1024;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const pair = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
const coord = v => pair(v) && v.every(Number.isSafeInteger);
const positive = v => Number.isFinite(v) && v > 0;
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const close = (a, b) => Math.abs(a - b) <= EPS;
const copy = v => JSON.parse(JSON.stringify(v));

function check(ok, message) {
    if (!ok) throw new Error(message);
}

function validPlacement(p) {
    check(
        object(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.z === null || Number.isFinite(p.z)) && p.rotation === 0,
        'Invalid placement or unsupported rotation',
    );
}

export function localToWorld(placement, point) {
    validPlacement(placement);
    check(pair(point), 'Expected finite local XY');
    const result = [placement.x + point[0], placement.y + point[1]];
    check(pair(result), 'World coordinate overflow');
    return result;
}

export function worldToLocal(placement, point) {
    validPlacement(placement);
    check(pair(point), 'Expected finite world XY');
    const result = [point[0] - placement.x, point[1] - placement.y];
    check(pair(result), 'Local coordinate overflow');
    return result;
}

export function areaPlacement(doc, areaId) {
    const entry = doc.region?.areaIndex?.find(a => a.areaId === areaId);
    check(entry, 'Unknown region area: ' + areaId);
    validPlacement(entry.placement);
    return { ...entry.placement };
}

function bounds(entry) {
    const { x, y } = entry.placement;
    return { west: x, south: y, east: x + entry.width, north: y + entry.height };
}

export function regionBounds(doc, { loadedOnly = false } = {}) {
    const entries = doc.region.areaIndex.filter(a => !loadedOnly || a.availability === 'loaded');
    check(entries.length > 0, 'No matching region areas');
    return entries.reduce((b, a) => {
        const r = bounds(a);
        return {
            west: Math.min(b.west, r.west),
            south: Math.min(b.south, r.south),
            east: Math.max(b.east, r.east),
            north: Math.max(b.north, r.north),
        };
    }, bounds(entries[0]));
}

function validateIndex(entries, cellSize) {
    check(Array.isArray(entries) && entries.length > 0 && entries.length <= MAX_ENTRIES, 'Invalid area index');
    const ids = new Set();
    const resrefs = new Set();
    const cells = new Set();
    for (const e of entries) {
        check(
            object(e) &&
                label(e.areaId) &&
                label(e.resref) &&
                label(e.name) &&
                coord(e.coord) &&
                positive(e.width) &&
                positive(e.height) &&
                ['loaded', 'unconverted'].includes(e.availability),
            'Invalid area index entry',
        );
        check(
            !ids.has(e.areaId) && !resrefs.has(e.resref) && !cells.has(e.coord.join(',')),
            'Duplicate area identity or manifest placement: ' + e.resref,
        );
        ids.add(e.areaId);
        resrefs.add(e.resref);
        cells.add(e.coord.join(','));
        validPlacement(e.placement);
        check(
            e.placement.x === e.coord[0] * cellSize[0] && e.placement.y === e.coord[1] * cellSize[1],
            'Placement does not match manifest coordinate: ' + e.resref,
        );
        const b = bounds(e);
        check(Number.isFinite(b.east) && Number.isFinite(b.north) && b.east > b.west && b.north > b.south, 'Invalid area bounds');
        if (e.sha256 !== undefined) check(hash(e.sha256), 'Invalid source hash');
        if (e.dataRef !== undefined) check(label(e.dataRef), 'Invalid data reference');
    }
    for (let i = 0; i < entries.length; i++) {
        const a = bounds(entries[i]);
        for (let j = i + 1; j < entries.length; j++) {
            const b = bounds(entries[j]);
            check(
                Math.min(a.east, b.east) - Math.max(a.west, b.west) <= EPS ||
                    Math.min(a.north, b.north) - Math.max(a.south, b.south) <= EPS,
                'Overlapping area placements: ' + entries[i].resref + ' / ' + entries[j].resref,
            );
        }
    }
}

export function validateRegion(doc) {
    validateDocument(doc);
    const r = doc.region;
    check(object(r) && label(r.id) && label(r.name) && pair(r.cellSize) && r.cellSize.every(positive), 'Invalid region header');
    validateIndex(r.areaIndex, r.cellSize);
    const areas = new Map(doc.areas.map(a => [a.id, a]));
    const ids = new Set();
    for (const e of r.areaIndex) {
        const a = areas.get(e.areaId);
        check((e.availability === 'loaded') === !!a, 'Area availability mismatch: ' + e.areaId);
        if (a) {
            check(a.width === e.width && a.height === e.height, 'Area dimensions mismatch: ' + e.areaId);
            for (const f of a.features) {
                check(!ids.has(f.id), 'Duplicate regional feature ID: ' + f.id);
                ids.add(f.id);
            }
            areas.delete(e.areaId);
        }
    }
    check(areas.size === 0, 'Loaded area missing from index');
    const layers = new Set(doc.layers.map(l => l.id));
    const routes = new Set();
    check(Array.isArray(r.routes) && r.routes.length <= 1048576, 'Invalid routes');
    for (const route of r.routes) {
        check(
            object(route) &&
                label(route.id) &&
                !routes.has(route.id) &&
                label(route.kind) &&
                layers.has(route.layerId) &&
                typeof route.enabled === 'boolean' &&
                positive(route.width) &&
                object(route.properties) &&
                object(route.provenance) &&
                route.geometry?.type === 'LineString' &&
                Array.isArray(route.geometry.coordinates) &&
                route.geometry.coordinates.length >= 2 &&
                route.geometry.coordinates.every(p => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every(Number.isFinite)),
            'Invalid or duplicate region route',
        );
        routes.add(route.id);
    }
    return doc;
}

// Source metadata is not guaranteed to contain native ARE locals. Inspect only
// area metadata/descriptor, not individual objects' similarly named variables.
function frameValues(area, key) {
    const found = [];
    function walk(v, depth) {
        if (depth > 32 || !v || typeof v !== 'object') return;
        if (Object.hasOwn(v, key)) found.push(v[key]);
        if (v.name === key || v.Name === key) found.push(v.value ?? v.Value);
        for (const child of Object.values(v)) walk(child, depth + 1);
    }
    walk(area.extensions.sourceMetadata, 0);
    walk(area.extensions.nativeImport?.descriptor, 0);
    return found.map(v => {
        const value = object(v) ? (v.value ?? v.Value) : v;
        check(Number.isFinite(value), 'Invalid native ' + key + ' metadata');
        return value;
    });
}

function frame(entry, area, warnings) {
    const z = entry.vertical_datum_m ?? null;
    check(z === null || Number.isFinite(z), 'Invalid vertical datum: ' + entry.resref);
    const observed = area ? frameValues(area, 'FX_WORLD_Z0') : [];
    if (area) {
        for (const [key, expected] of [
            ['FX_WORLD_GX', entry.coord[0]],
            ['FX_WORLD_GY', entry.coord[1]],
        ]) {
            check(
                frameValues(area, key).every(v => v === expected),
                'Contradictory ' + key + ': ' + entry.resref,
            );
        }
    }
    check(
        observed.every(v => close(v, observed[0])),
        'Conflicting native datums: ' + entry.resref,
    );
    check(z === null || observed.every(v => close(v, z)), 'Native FX_WORLD_Z0 disagrees with manifest: ' + entry.resref);
    if (area && z === null) warnings.push(entry.resref + ': physical datum unassigned; native heights are not comparable');
    return {
        z,
        frame: {
            source: z === null ? 'unassigned' : 'manifest.vertical_datum_m',
            confidence: z === null ? 'unassigned' : 'provisional',
            nativeDatum: observed[0] ?? null,
            ...(observed.length && z === null ? { note: 'Native datum recorded but not assigned in manifest' } : {}),
        },
    };
}

function equivalent(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const ak = Object.keys(a).sort();
    const bk = Object.keys(b).sort();
    return ak.length === bk.length && ak.every((k, i) => k === bk[i] && equivalent(a[k], b[k]));
}

function namespace(areaId, id) {
    return encodeURIComponent(areaId) + ':' + encodeURIComponent(id);
}

function lift(area, entry, routes, warnings) {
    for (const f of area.features) {
        const originalId = f.id;
        f.id = namespace(entry.areaId, originalId);
        check(
            !Object.hasOwn(f.properties, 'originalFeatureId') && !Object.hasOwn(f.properties, 'parentRouteId'),
            'Reserved regional feature property already present: ' + originalId,
        );
        f.properties.originalFeatureId = originalId;
        // Modern Draw streams are already reflected in the saved source
        // terrain/water. Their sampled linework is evidence, not a new
        // enabled regional route or a request to carve the bed again.
        if (f.provenance.displayOnly === true && f.provenance.nativeDrawCurve === true) continue;
        // Converter road lines are explicit saved open paint curves. Never use
        // painted raster evidence, polygons or closed outlines as route intent.
        const curve = f.properties.curve;
        // Native fence geometry and member ownership stay in the source area.
        if (curve?.featureKind === 'palisade') continue;
        const explicitDesign =
            f.provenance.collection === 'paintCurves' && (curve?.authoringOnly === true || curve?.featureKind !== undefined);
        const supported = ['road', 'river'].includes(f.kind);
        if ((!supported && !explicitDesign) || f.geometry.type !== 'LineString' || curve?.closed === true || curve?.fill === true) continue;
        let designOnly = curve?.authoringOnly === true || !supported;
        const savedWidth = f.properties.width ?? curve?.width ?? (positive(curve?.radius) ? 2 * curve.radius : undefined);
        const width = positive(savedWidth) ? savedWidth : designOnly ? 1 : undefined;
        if (!positive(width)) {
            warnings.push(entry.resref + ': explicit line ' + originalId + ' has no valid width; kept local only');
            continue;
        }
        let spline;
        if (explicitDesign && Array.isArray(curve?.anchors)) {
            try {
                spline = validateSpline({
                    type: 'cubic-bezier',
                    anchors: curve.anchors.map(p => {
                        const [x, y] = localToWorld(entry.placement, [p.x, p.y]);
                        const out = { x, y };
                        for (const key of ['incoming', 'outgoing']) if (p[key] != null) out[key] = copy(p[key]);
                        return out;
                    }),
                });
            } catch (error) {
                // Preserve the exact sampled line and original source record,
                // rather than manufacturing replacement controls or generating.
                designOnly = true;
                warnings.push(entry.resref + ': design line ' + originalId + ' retained without editable spline: ' + error.message);
            }
        }
        const routeId = 'route:' + f.id;
        routes.push({
            id: routeId,
            kind: f.kind,
            layerId: f.layerId,
            enabled: !designOnly,
            width,
            geometry: { type: 'LineString', coordinates: f.geometry.coordinates.map(p => localToWorld(entry.placement, p)) },
            properties: {
                ...copy(f.properties),
                ...(designOnly ? { authoringOnly: true } : {}),
                ...(!positive(savedWidth) ? { displayWidthDefault: true } : {}),
                ...(spline === undefined ? {} : { spline }),
            },
            provenance: { ...copy(f.provenance), areaId: entry.areaId, originalFeatureId: originalId, sourceSha256: entry.sha256 },
        });
        f.properties.parentRouteId = routeId;
    }
}

// Compare the actual shared edge in physical metres. If spacings differ,
// evaluate the piecewise-linear edge at the union of sample positions.
function edgeSamples(area, entry, axis, high) {
    const g = area.elevation;
    const n = axis === 'x' ? g.height : g.width;
    const start = axis === 'x' ? entry.placement.y : entry.placement.x;
    return {
        start,
        spacing: g.spacing,
        n,
        value(i) {
            const k = axis === 'x' ? i * g.width + (high ? g.width - 1 : 0) : (high ? g.height - 1 : 0) * g.width + i;
            return g.values[k] + entry.placement.z;
        },
    };
}

function edgeValue(edge, p) {
    const t = Math.max(0, Math.min(edge.n - 1, (p - edge.start) / edge.spacing));
    const i = Math.floor(t);
    const a = edge.value(i);
    return i === edge.n - 1 ? a : a + (edge.value(i + 1) - a) * (t - i);
}

function seam(a, b, aa, bb, axis, warnings) {
    const ab = bounds(a),
        ba = bounds(b);
    const hi = axis === 'x' ? 'east' : 'north';
    const lo = axis === 'x' ? 'west' : 'south';
    const lateralLo = axis === 'x' ? 'south' : 'west';
    const lateralHi = axis === 'x' ? 'north' : 'east';
    const name = a.resref + ' / ' + b.resref;
    if (!close(ab[hi], ba[lo]) || !close(ab[lateralLo], ba[lateralLo]) || !close(ab[lateralHi], ba[lateralHi])) {
        warnings.push(name + ': actual area boundaries do not fully align');
    }
    if (!close(ab[hi], ba[lo])) return { areas: [a.areaId, b.areaId], axis, status: 'gap' };
    const from = Math.max(ab[lateralLo], ba[lateralLo]);
    const to = Math.min(ab[lateralHi], ba[lateralHi]);
    if (to <= from) return { areas: [a.areaId, b.areaId], axis, status: 'no-shared-edge' };
    if (a.placement.z === null || b.placement.z === null) {
        warnings.push(name + ': cannot compare physical seam with unassigned datum');
        return { areas: [a.areaId, b.areaId], axis, status: 'unknown-datum' };
    }
    const ea = edgeSamples(aa, a, axis, true),
        eb = edgeSamples(bb, b, axis, false);
    if (!close(ea.spacing, eb.spacing)) warnings.push(name + ': boundary grid spacings differ');
    const points = new Set([from, to]);
    for (const e of [ea, eb])
        for (let i = 0; i < e.n; i++) {
            const p = e.start + i * e.spacing;
            if (p >= from && p <= to) points.add(p);
        }
    let maxAbsDeltaM = 0;
    let sum = 0;
    for (const p of points) {
        const d = Math.abs(edgeValue(ea, p) - edgeValue(eb, p));
        maxAbsDeltaM = Math.max(maxAbsDeltaM, d);
        sum += d;
    }
    if (maxAbsDeltaM > EPS) warnings.push(name + ': physical elevation seam max ' + maxAbsDeltaM.toFixed(3) + ' m (unchanged)');
    return { areas: [a.areaId, b.areaId], axis, status: 'compared', samples: points.size, maxAbsDeltaM, meanAbsDeltaM: sum / points.size };
}

// Also used by incremental packaging when old and new converted sources
// are mixed. No terrain grids are retained by this metadata adapter.
export function regionalAuthoringLayers(sourceDoc, area, entry, routes) {
    const src = sourceDoc.areas[0];
    const state = scopeAuthoringLayers(canonicalLayersForDocument(sourceDoc), src.id, entry.areaId);
    if (sourceDoc.authoringLayers === undefined)
        for (const f of area.features) {
            const p = f.provenance;
            const collection = {
                object: 'objects',
                objects: 'objects',
                thing: 'things',
                things: 'things',
                original: 'originals',
                originals: 'originals',
                paintCurves: 'paintCurves',
            }[p.collection];
            const originalId =
                p.originalId ??
                (collection === 'paintCurves' ? f.properties.curve?.id : collection === 'originals' ? p.key : f.properties.id);
            if (collection && originalId != null)
                state.assignments.push({ collection, id: originalId, areaId: entry.areaId, layerId: f.layerId });
        }
    for (const route of routes) state.assignments.push({ collection: 'routes', id: route.id, layerId: route.layerId });
    return state;
}

export function composeRegion(grid, sources, { gridSha256 } = {}) {
    check(
        object(grid) &&
            grid.format === 1 &&
            coord(grid.area_tiles) &&
            grid.area_tiles.every(positive) &&
            Array.isArray(grid.areas) &&
            (grid.extensions === undefined || Array.isArray(grid.extensions)),
        'Invalid world grid manifest',
    );
    check(Array.isArray(sources) && sources.length > 0 && sources.length <= MAX_ENTRIES, 'No converted areas');
    const cellSize = grid.area_tiles.map(n => n * 10);
    const manifest = [...grid.areas, ...(grid.extensions ?? [])];
    check(manifest.length > 0 && manifest.length <= MAX_ENTRIES, 'Invalid manifest size');
    const entries = manifest
        .map(m => {
            check(object(m) && label(m.resref) && label(m.name) && coord(m.coord), 'Invalid manifest entry');
            check(m.rotation === undefined || m.rotation === 0, 'Unsupported rotation: ' + m.resref);
            const { z, frame: provenance } = frame(m, null, []);
            return {
                areaId: m.resref,
                resref: m.resref,
                name: m.name,
                coord: [...m.coord],
                placement: { x: m.coord[0] * cellSize[0], y: m.coord[1] * cellSize[1], z, rotation: 0 },
                width: cellSize[0],
                height: cellSize[1],
                availability: 'unconverted',
                frame: provenance,
            };
        })
        .sort((a, b) => order(a.resref, b.resref));
    validateIndex(entries, cellSize);
    const byRef = new Map(entries.map(e => [e.resref, e]));
    const manifestByRef = new Map(manifest.map(m => [m.resref, m]));
    const byCell = new Map(entries.map(e => [e.coord.join(','), e]));
    const layers = new Map(),
        areas = new Map(),
        routes = [],
        warnings = [];
    const canonicalParts = [];
    const canonical = sources.some(s => s.doc?.authoringLayers !== undefined);
    const sourceHashes = new Set(),
        nativeHashes = new Set();
    for (const s of [...sources].sort((a, b) => order(a.resref, b.resref))) {
        const e = byRef.get(s.resref);
        check(
            e && e.availability === 'unconverted' && hash(s.sha256) && !sourceHashes.has(s.sha256),
            'Unknown, duplicate or invalid source binding: ' + s.resref,
        );
        validateDocument(s.doc);
        check(!s.doc.region && s.doc.areas.length === 1, 'Expected a single converted area: ' + s.resref);
        const src = s.doc.areas[0];
        check(!nativeHashes.has(src.source.sha256), 'Same native source bound more than once');
        check(!byRef.has(src.id) || src.id === s.resref, 'Contradictory converted area identity: ' + src.id);
        for (const meta of [src.extensions.sourceMetadata, src.extensions.nativeImport?.descriptor]) {
            if (meta?.resref != null) check(meta.resref === s.resref, 'Contradictory source resref: ' + s.resref);
        }
        nativeHashes.add(src.source.sha256);
        sourceHashes.add(s.sha256);
        const a = copy(src);
        check(!Object.hasOwn(a.extensions, 'regionSource'), 'Reserved regionSource extension');
        a.extensions.regionSource = { originalAreaId: a.id, originalAreaName: a.name, convertedSha256: s.sha256 };
        a.id = e.areaId;
        e.width = a.width;
        e.height = a.height;
        e.availability = 'loaded';
        e.sha256 = s.sha256;
        if (s.dataRef !== undefined) e.dataRef = s.dataRef;
        const f = frame(manifestByRef.get(s.resref), a, warnings);
        e.placement.z = f.z;
        e.frame = f.frame;
        if (e.width !== cellSize[0] || e.height !== cellSize[1]) {
            warnings.push(e.resref + ': loaded dimensions differ from manifest cell size; not resized');
        }
        if (!canonical)
            for (const l of s.doc.layers) {
                check(!layers.has(l.id) || equivalent(layers.get(l.id), l), 'Conflicting layer ID: ' + l.id);
                if (!layers.has(l.id)) layers.set(l.id, copy(l));
            }
        for (const w of s.doc.warnings) warnings.push(e.resref + ': ' + w);
        const start = routes.length;
        lift(a, e, routes, warnings);
        if (canonical) {
            canonicalParts.push(regionalAuthoringLayers(s.doc, a, e, routes.slice(start)));
        }
        areas.set(e.areaId, a);
    }
    validateIndex(entries, cellSize);
    const seams = [];
    let min = Infinity,
        max = -Infinity;
    for (const e of entries.filter(e => e.availability === 'loaded')) {
        const a = areas.get(e.areaId);
        if (e.placement.z !== null)
            for (const h of a.elevation.values) {
                const z = h + e.placement.z;
                min = Math.min(min, z);
                max = Math.max(max, z);
            }
        for (const [dx, dy, axis] of [
            [1, 0, 'x'],
            [0, 1, 'y'],
        ]) {
            const b = byCell.get([e.coord[0] + dx, e.coord[1] + dy].join(','));
            if (b?.availability === 'loaded') seams.push(seam(e, b, a, areas.get(b.areaId), axis, warnings));
        }
    }
    const id = grid.regionId ?? grid.id ?? 'demo-region';
    const authoringLayers = canonical ? mergeAuthoringLayers(canonicalParts) : undefined;
    const doc = {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers: canonical
            ? projectProceduralLayers(authoringLayers)
            : [...layers.values()].sort((a, b) => a.order - b.order || order(a.id, b.id)),
        ...(canonical ? { authoringLayers } : {}),
        areas: [...areas.values()],
        warnings,
        region: {
            id,
            name: grid.name ?? 'Demo region',
            cellSize,
            areaIndex: entries,
            routes,
            ...(gridSha256 === undefined ? {} : { gridSha256 }),
            sourceHashes: Object.fromEntries(entries.filter(e => e.availability === 'loaded').map(e => [e.areaId, e.sha256])),
            physicalElevationRange: min === Infinity ? null : { min, max },
            seams,
        },
    };
    check(gridSha256 === undefined || hash(gridSha256), 'Invalid manifest hash');
    return validateRegion(doc);
}
