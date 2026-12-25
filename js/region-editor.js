// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// Browser-independent regional viewer and route editing helpers.
import { validateSpline, moveRouteControl, convertRoute, translateRoute } from '../procedural/route-spline.js';
import {
    validateRouteSections,
    joinRoutes,
    splitRouteAtAnchor,
    splitRouteAtPoint,
    addPropertyBreakAtAnchor,
    addPropertyBreakAtPoint,
    setSectionProperties,
} from '../procedural/route-sections.js';
import {
    createAuthoringLayers,
    validateAuthoringLayers,
    layerFor,
    applyLayerOperation,
    projectProceduralLayers,
} from './authoring-layers.js';
import { validateElevationImport, requireElevationReview } from '../procedural/elevation-import.js';
export const ROUTE_KINDS = ['road', 'river', 'forest-edge', 'cliff', 'custom'];
const finite = Number.isFinite;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const name = v => typeof v === 'string' && v.length > 0;
const point = v => Array.isArray(v) && [2, 3].includes(v.length) && v.every(finite);
const copy = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const check = (ok, message) => {
    if (!ok) throw new Error(message);
};
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b) => Math.abs(a - b) < 1e-6;

export function validateRoutes(doc, routes) {
    check(Array.isArray(routes), 'Region routes must be an array');
    const ids = new Set();
    for (const r of routes) {
        check(object(r) && name(r.id) && !ids.has(r.id), 'Missing or duplicate route identity');
        ids.add(r.id);
        check(
            ROUTE_KINDS.includes(r.kind) &&
                doc.layers.some(l => l.id === r.layerId) &&
                typeof r.enabled === 'boolean' &&
                finite(r.width) &&
                r.width > 0 &&
                r.geometry?.type === 'LineString' &&
                Array.isArray(r.geometry.coordinates) &&
                r.geometry.coordinates.length >= 2 &&
                r.geometry.coordinates.every(point) &&
                object(r.properties) &&
                object(r.provenance),
            'Invalid route ' + r.id,
        );
        if (r.properties.spline !== undefined) validateSpline(r.properties.spline);
        validateRouteSections(r);
        const p = r.properties;
        for (const k of ['falloff', 'height', 'density']) {
            if (p[k] !== undefined) check(finite(p[k]) && p[k] >= 0, 'Invalid route profile: ' + k);
        }
        if (p.side !== undefined) check(['left', 'right', 'both'].includes(p.side), 'Invalid route side');
        if (p.blocking !== undefined) check(typeof p.blocking === 'boolean', 'Invalid route blocking');
        if (r.properties.depth !== undefined) check(finite(r.properties.depth) && r.properties.depth > 0, 'Invalid river depth');
    }
    return routes;
}

export function validateRegionView(doc) {
    const r = doc.region;
    if (r === undefined) return null;
    check(
        object(r) &&
            name(r.id) &&
            name(r.name) &&
            Array.isArray(r.cellSize) &&
            r.cellSize.length === 2 &&
            r.cellSize.every(n => finite(n) && n > 0) &&
            Array.isArray(r.areaIndex) &&
            r.areaIndex.length > 0 &&
            r.areaIndex.length <= 4096,
        'Invalid region metadata',
    );
    const ids = new Set(),
        cells = new Set(),
        resrefs = new Set();
    for (const e of r.areaIndex) {
        check(
            object(e) &&
                name(e.areaId) &&
                name(e.name) &&
                name(e.resref) &&
                !ids.has(e.areaId) &&
                !resrefs.has(e.resref) &&
                Array.isArray(e.coord) &&
                e.coord.length === 2 &&
                e.coord.every(Number.isSafeInteger),
            'Invalid or duplicate area index',
        );
        ids.add(e.areaId);
        resrefs.add(e.resref);
        const key = e.coord.join(',');
        check(!cells.has(key), 'Duplicate region cell ' + key);
        cells.add(key);
        const p = e.placement;
        check(object(p) && p.rotation === 0, 'Unsupported region rotation');
        check(
            finite(p.x) &&
                finite(p.y) &&
                (p.z === null || finite(p.z)) &&
                near(p.x, e.coord[0] * r.cellSize[0]) &&
                near(p.y, e.coord[1] * r.cellSize[1]) &&
                finite(e.width) &&
                e.width > 0 &&
                finite(e.height) &&
                e.height > 0 &&
                finite(p.x + e.width) &&
                finite(p.y + e.height),
            'Invalid region placement or datum: ' + e.areaId,
        );
        const a = doc.areas.find(a => a.id === e.areaId);
        check(
            ['loaded', 'unconverted'].includes(e.availability) &&
                (e.availability === 'loaded' ? a && a.width === e.width && a.height === e.height : !a),
            'Area/index mismatch: ' + e.areaId,
        );
    }
    check(
        doc.areas.every(a => ids.has(a.id)),
        'Loaded area missing from region index',
    );
    for (let i = 0; i < r.areaIndex.length; i++)
        for (let j = i + 1; j < r.areaIndex.length; j++) {
            const a = placementBounds(r.areaIndex[i]),
                b = placementBounds(r.areaIndex[j]);
            check(
                Math.min(a.east, b.east) - Math.max(a.west, b.west) <= 1e-7 ||
                    Math.min(a.north, b.north) - Math.max(a.south, b.south) <= 1e-7,
                'Overlapping region placements',
            );
        }
    sourceHashes(doc);
    validateRoutes(doc, r.routes);
    return r;
}

export function localToRegion(p, xy) {
    return [xy[0] + p.x, xy[1] + p.y];
}
export function regionToLocal(p, xy) {
    return [xy[0] - p.x, xy[1] - p.y];
}
export function placementBounds(e) {
    return { west: e.placement.x, south: e.placement.y, east: e.placement.x + e.width, north: e.placement.y + e.height };
}
export function boundsFor(entries) {
    if (!entries.length) return null;
    const result = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
    for (const e of entries) {
        const b = placementBounds(e);
        result.west = Math.min(result.west, b.west);
        result.south = Math.min(result.south, b.south);
        result.east = Math.max(result.east, b.east);
        result.north = Math.max(result.north, b.north);
    }
    return result;
}
export function intersects(a, b) {
    return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
}
export function physicalRange(doc) {
    let min = Infinity,
        max = -Infinity;
    for (const e of doc.region.areaIndex) {
        if (e.placement.z === null) continue;
        const g = doc.areas.find(a => a.id === e.areaId)?.elevation;
        if (!g) continue;
        for (const v of g.values) {
            const z = v + e.placement.z;
            check(finite(z), 'Physical elevation overflow');
            min = Math.min(min, z);
            max = Math.max(max, z);
        }
    }
    return min === Infinity ? null : { min, max };
}

// Read explicit metadata only, never infer zero or reinterpret resref digits.
export function datumWarnings(doc) {
    const warnings = [];
    for (const e of doc.region.areaIndex.filter(e => e.availability === 'loaded')) {
        const a = doc.areas.find(a => a.id === e.areaId);
        const datum = e.placement.z;
        if (datum === null) warnings.push(e.name + ': unassigned physical datum; elevation hidden.');
        const walk = (v, depth = 0) => {
            if ((!object(v) && !Array.isArray(v)) || depth > 8) return;
            if (v.name === 'FX_WORLD_Z0' || v.Name === 'FX_WORLD_Z0') inspect(v.value ?? v.Value);
            for (const [key, value] of Object.entries(v)) {
                if (key === 'FX_WORLD_Z0') inspect(object(value) ? (value.value ?? value.Value) : value);
                else if (object(value) || Array.isArray(value)) walk(value, depth + 1);
            }
        };
        const inspect = v => {
            if (v === undefined) return;
            if (!finite(v) || datum === null || !near(v, datum))
                warnings.push(e.name + ': FX_WORLD_Z0 ' + String(v) + ' disagrees with recorded datum ' + String(datum));
        };
        walk(a.source);
        walk(a.extensions?.sourceMetadata);
        walk(a.extensions?.nativeImport?.descriptor);
        if (e.frame?.nativeDatum != null) inspect(e.frame.nativeDatum);
    }
    return [...new Set(warnings)];
}

// Compare overlapping shared edges using bilinear samples in native-local grids.
// Sample the finer grid spacing, including both ends, without modifying either grid.
export function sampleElevationLocal(g, x, y) {
    const u = (x - g.origin[0]) / g.spacing,
        v = (y - g.origin[1]) / g.spacing;
    if (u < -1e-6 || v < -1e-6 || u > g.width - 1 + 1e-6 || v > g.height - 1 + 1e-6) return null;
    const a = Math.max(0, Math.min(g.width - 1, u)),
        b = Math.max(0, Math.min(g.height - 1, v));
    const i = Math.floor(a),
        j = Math.floor(b),
        k = Math.min(i + 1, g.width - 1),
        l = Math.min(j + 1, g.height - 1);
    const f = a - i,
        h = b - j;
    return (
        (g.values[j * g.width + i] * (1 - f) + g.values[j * g.width + k] * f) * (1 - h) +
        (g.values[l * g.width + i] * (1 - f) + g.values[l * g.width + k] * f) * h
    );
}
export function seamReport(doc) {
    const entries = doc.region.areaIndex.filter(e => e.availability === 'loaded');
    const result = [];
    for (let i = 0; i < entries.length; i++)
        for (let j = i + 1; j < entries.length; j++) {
            const a = entries[i],
                b = entries[j],
                aa = placementBounds(a),
                bb = placementBounds(b);
            const vertical = near(aa.east, bb.west) || near(bb.east, aa.west);
            const horizontal = near(aa.north, bb.south) || near(bb.north, aa.south);
            if (!vertical && !horizontal) continue;
            const start = vertical ? Math.max(aa.south, bb.south) : Math.max(aa.west, bb.west);
            const end = vertical ? Math.min(aa.north, bb.north) : Math.min(aa.east, bb.east);
            if (end <= start) continue;
            const g = doc.areas.find(x => x.id === a.areaId)?.elevation,
                h = doc.areas.find(x => x.id === b.areaId)?.elevation;
            const edge = vertical ? Math.max(aa.west, bb.west) : Math.max(aa.south, bb.south);
            const row = { areas: [a.areaId, b.areaId], maxDifference: null, samples: 0 };
            result.push(row);
            if (!g || !h || a.placement.z === null || b.placement.z === null) continue;
            const n = Math.min(16384, Math.max(1, Math.ceil((end - start) / Math.min(g.spacing, h.spacing))));
            for (let k = 0; k <= n; k++) {
                const t = start + ((end - start) * k) / n,
                    xy = vertical ? [edge, t] : [t, edge];
                const x = sampleElevationLocal(g, ...regionToLocal(a.placement, xy)),
                    y = sampleElevationLocal(h, ...regionToLocal(b.placement, xy));
                if (x === null || y === null) continue;
                const d = Math.abs(x + a.placement.z - y - b.placement.z);
                row.maxDifference = Math.max(row.maxDifference ?? 0, d);
                row.samples++;
            }
        }
    return result;
}

export function sourceHashes(doc) {
    const entries = doc.region.areaIndex.filter(e => e.availability === 'loaded');
    const hashes = doc.region.sourceHashes;
    check(object(hashes) && Object.keys(hashes).length === entries.length, 'Missing or incomplete region.sourceHashes');
    for (const e of entries) {
        check(
            Object.hasOwn(hashes, e.areaId) && typeof hashes[e.areaId] === 'string' && /^[a-f0-9]{64}$/.test(hashes[e.areaId]),
            'Missing source hash for ' + e.areaId,
        );
        check(e.sha256 === undefined || e.sha256 === hashes[e.areaId], 'Contradictory source hash for ' + e.areaId);
    }
    return copy(hashes);
}
export function validateRegionEdits(doc, edits) {
    check(
        edits?.format === 'finux-region-edits' && edits.version === 1 && edits.regionId === doc.region.id,
        'Edits region or version mismatch',
    );
    const hashes = sourceHashes(doc);
    check(
        object(edits.sourceHashes) &&
            Object.keys(hashes).length === Object.keys(edits.sourceHashes).length &&
            Object.entries(hashes).every(([id, hash]) => Object.hasOwn(edits.sourceHashes, id) && edits.sourceHashes[id] === hash),
        'Edits source hash mismatch',
    );
    const state = createAuthoringLayers(edits.authoringLayers ?? doc.authoringLayers, { proceduralLayers: doc.layers });
    validateRegionalAuthoring(doc, state, edits.routes);
    if (edits.elevationImport !== undefined) validateElevationImport(doc, edits.elevationImport);
    return edits;
}

// Use the same 64 MiB limit as the viewer's general JSON file input.
export async function readRegionEditsFile(doc, file) {
    check(doc?.region, 'Open the original region before importing edits');
    check(
        file && Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 64 * 1024 * 1024,
        'Edits file must be nonempty and at most 64 MiB',
    );
    return validateRegionEdits(doc, JSON.parse(await file.text()));
}

// Source layers remain addressable even while detail chunks are unloaded.
// Route membership is global and the route.layerId compatibility field must agree.
export function validateRegionalAuthoring(doc, state, routes) {
    validateAuthoringLayers(state);
    const layers = projectProceduralLayers(state);
    validateRoutes({ ...doc, layers }, routes);
    for (const l of doc.layers)
        check(
            layers.some(x => x.id === l.id),
            'Missing original source layer: ' + l.id,
        );
    // Regional authoring only edits global routes and image records. Preserve
    // all original area-scoped assignments, even if their detail is not loaded.
    const sourceAssignments = value =>
        (value?.assignments ?? [])
            .filter(a => a.collection !== 'routes')
            .map(a => JSON.stringify([a.collection, a.id, a.areaId ?? null, a.layerId]))
            .sort();
    check(equal(sourceAssignments(state), sourceAssignments(doc.authoringLayers)), 'Original source assignments must be preserved');
    for (const a of state.assignments.filter(a => a.collection === 'routes')) {
        check(a.areaId === undefined && routes.some(r => r.id === a.id && r.layerId === a.layerId), 'Invalid regional route assignment');
    }
    for (const r of routes) check(layerFor(state, 'routes', r.id, undefined, r.layerId)?.id === r.layerId, 'Conflicting route layer');
    for (const i of state.images) {
        check(i.areaId === undefined || doc.region.areaIndex.some(e => e.areaId === i.areaId), 'Unknown image area');
    }
    return state;
}

export class RouteHistory {
    constructor(doc) {
        this.doc = doc;
        this.routes = copy(doc.region.routes);
        this.authoringLayers = createAuthoringLayers(doc.authoringLayers, { proceduralLayers: doc.layers });
        validateRegionalAuthoring(doc, this.authoringLayers, this.routes);
        this.elevationImport = null;
        this.initial = this.snapshot();
        this.undoStack = [];
        this.redoStack = [];
        this.exported = null;
    }
    snapshot() {
        return {
            routes: this.routes,
            authoringLayers: this.authoringLayers,
            ...(this.elevationImport ? { elevationImport: this.elevationImport } : {}),
        };
    }
    get dirty() {
        return !equal(this.snapshot(), this.exported ?? this.initial);
    }
    get(id) {
        return this.routes.find(r => r.id === id);
    }
    layer(route) {
        return route && layerFor(this.authoringLayers, 'routes', route.id, undefined, route.layerId);
    }
    writable(route) {
        const layer = this.layer(route);
        check(layer && !layer.locked, 'Locked or missing route layer');
        return layer;
    }
    commit(routes, authoringLayers, id, elevationImport = this.elevationImport) {
        validateRegionalAuthoring(this.doc, authoringLayers, routes);
        const before = this.snapshot(),
            after = { routes, authoringLayers, ...(elevationImport ? { elevationImport } : {}) };
        if (equal(before, after)) return false;
        this.undoStack.push({ id, before, after });
        this.redoStack = [];
        this.restore(after);
        return true;
    }
    restore(snapshot) {
        this.routes = snapshot.routes;
        this.authoringLayers = snapshot.authoringLayers;
        this.elevationImport = snapshot.elevationImport ?? null;
    }
    putElevationImport(input, receipt) {
        check(!this.authoringLayers.layers.find(l => l.id === 'base')?.locked, 'Base terrain layer is locked');
        if (input !== null) {
            validateElevationImport(this.doc, input);
            requireElevationReview(this.doc, input, receipt);
        }
        return this.commit(this.routes, this.authoringLayers, 'elevation-import', copy(input));
    }
    put(route) {
        check(route && name(route.id), 'Missing route');
        const before = this.get(route.id);
        if (equal(before, route)) return false;
        if (before) this.writable(before);
        const target = this.authoringLayers.layers.find(l => l.id === route.layerId);
        check(target && !target.locked, 'Locked or missing target layer');
        let state = this.authoringLayers;
        // Seed the actual legacy membership, not the model's generic roads fallback.
        // This also permits a new stream when the unrelated Roads layer is locked.
        if (!before || before.layerId !== route.layerId) {
            const seeded = copy(state);
            seeded.assignments = seeded.assignments.filter(
                a => !(a.collection === 'routes' && a.id === route.id && a.areaId === undefined),
            );
            seeded.assignments.push({ collection: 'routes', id: route.id, layerId: before?.layerId ?? route.layerId });
            state = applyLayerOperation(seeded, { type: 'assign', collection: 'routes', id: route.id, layerId: route.layerId }).state;
        }
        const routes = before ? this.routes.map(r => (r.id === route.id ? copy(route) : r)) : [...this.routes, copy(route)];
        return this.commit(routes, state, route.id);
    }
    layerOperation(op) {
        check(op?.type !== 'restore', 'Restore is reserved for local history');
        if (op?.type === 'assign') {
            check(
                op.collection === 'routes' && op.areaId === undefined && op.layerId !== null,
                'Only explicit regional route assignment is supported',
            );
            const route = this.get(op.id);
            check(route, 'Unknown route');
            return this.put({ ...route, layerId: op.layerId });
        }
        if (op?.type === 'remove') {
            check(
                !this.doc.layers.some(l => l.id === op.id) && !this.routes.some(r => r.layerId === op.id),
                'Source or occupied layer cannot be removed',
            );
        }
        return this.commit(this.routes, applyLayerOperation(this.authoringLayers, op).state, op.id);
    }
    join(idA, idB, options = {}) {
        check(idA !== idB, 'Choose two different routes');
        const a = this.get(idA),
            b = this.get(idB);
        this.writable(a);
        this.writable(b);
        check(a.kind === b.kind, 'Only routes of the same kind can be joined');
        check(a.layerId === b.layerId, 'Move both routes to the same unlocked layer before joining');
        const joined = joinRoutes(a, b, options).route;
        const routes = this.routes.filter(r => r.id !== idB).map(r => (r.id === idA ? joined : r));
        const authoring = copy(this.authoringLayers);
        authoring.assignments = authoring.assignments.filter(a => !(a.collection === 'routes' && a.id === idB && a.areaId === undefined));
        return this.commit(routes, authoring, idA);
    }
    split(id, { anchorIndex, worldXY } = {}, secondId) {
        const route = this.get(id);
        this.writable(route);
        check(typeof secondId === 'string' && secondId.length > 0 && !this.get(secondId), 'Missing or duplicate split route identity');
        const result = Number.isInteger(anchorIndex)
            ? splitRouteAtAnchor(route, anchorIndex, secondId)
            : splitRouteAtPoint(route, worldXY, secondId);
        const routes = this.routes.flatMap(r => (r.id === id ? [result.first, result.second] : [r]));
        const authoring = copy(this.authoringLayers);
        authoring.assignments.push({ collection: 'routes', id: secondId, layerId: route.layerId });
        this.commit(routes, authoring, id);
        return result;
    }
    propertyBreak(id, { anchorIndex, worldXY } = {}) {
        const route = this.get(id);
        this.writable(route);
        const result = Number.isInteger(anchorIndex)
            ? addPropertyBreakAtAnchor(route, anchorIndex)
            : addPropertyBreakAtPoint(route, worldXY);
        if (result.created) this.put(result.route);
        return result;
    }
    setSectionProperties(id, sectionId, patch, remove = []) {
        const route = this.get(id);
        this.writable(route);
        return this.put(setSectionProperties(route, sectionId, patch, remove));
    }
    move(id, index, xy, key = 'anchor') {
        const route = this.get(id);
        this.writable(route);
        return this.put(moveRouteControl(route, index, xy, key));
    }
    translate(id, dx, dy) {
        const route = this.get(id);
        this.writable(route);
        return this.put(translateRoute(route, dx, dy));
    }
    convert(id) {
        const route = this.get(id);
        check(route, 'Select a route to convert');
        this.writable(route);
        return this.put(convertRoute(route, this.doc.region));
    }
    importEdits(edits, receipt) {
        validateRegionEdits(this.doc, edits);
        if (edits.elevationImport !== undefined) requireElevationReview(this.doc, edits.elevationImport, receipt);
        const state = createAuthoringLayers(edits.authoringLayers ?? this.doc.authoringLayers, { proceduralLayers: this.doc.layers });
        this.restore({ routes: copy(edits.routes), authoringLayers: state, elevationImport: copy(edits.elevationImport) });
        this.undoStack = [];
        this.redoStack = [];
        this.markExported();
    }
    undo() {
        const c = this.undoStack.pop();
        if (!c) return false;
        this.restore(c.before);
        this.redoStack.push(c);
        return true;
    }
    redo() {
        const c = this.redoStack.pop();
        if (!c) return false;
        this.restore(c.after);
        this.undoStack.push(c);
        return true;
    }
    edits() {
        return validateRegionEdits(this.doc, {
            format: 'finux-region-edits',
            version: 1,
            regionId: this.doc.region.id,
            sourceHashes: sourceHashes(this.doc),
            routes: copy(this.routes),
            authoringLayers: copy(this.authoringLayers),
            ...(this.elevationImport ? { elevationImport: copy(this.elevationImport) } : {}),
        });
    }
    markExported() {
        this.exported = this.snapshot();
    }
}
