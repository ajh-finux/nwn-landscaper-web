// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import {
    validateElevationImport,
    elevationEntries,
    importElevationArea,
    elevationEdges,
    reviewElevationSeams,
    compileElevationSampler,
} from './elevation-import.js';
import { validateDocument } from './model.js';
import { sampleRoute, validateSpline } from './route-spline.js';
import { validateRouteSections } from './route-sections.js';
import {
    supportsGeneration,
    terrainSegments,
    routeReach,
    filledRoute,
    projectTerrainSegment,
    terrainSegmentBefore,
    inFilledOutline,
    insideTerrain,
    cliffDelta,
    forestRandom,
    forestModels,
} from './terrain-sections.js';
import { createAuthoringLayers, layerFor, projectProceduralLayers } from '../js/authoring-layers.js';

// Pure, bounded procedural preview. The original document is always the base.
export function generateRegion(doc, edits = null, options = {}) {
    const fail = (ok, message) => {
        if (!ok) throw new Error(message);
    };
    const obj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
    const finite = Number.isFinite;
    const id = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 900;
    const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const eps = 1e-7;
    const MAX_SAMPLES = 4000000;
    const MAX_WORK = 32000000;
    let work = 0;
    const spend = (n = 1) => {
        work += n;
        fail(work <= MAX_WORK, 'Preview exceeds work limit');
    };
    let jsonNodes = 0;
    const ancestors = new Set();
    function checkJSON(v, depth = 0) {
        fail(++jsonNodes <= 16000000 && depth <= 64, 'Preview JSON exceeds size/depth limit');
        if (v === null || typeof v === 'boolean' || typeof v === 'string' || finite(v)) return;
        fail(
            typeof v === 'object' &&
                !ancestors.has(v) &&
                (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null),
            'Expected finite acyclic JSON',
        );
        ancestors.add(v);
        for (const k of Object.keys(v)) checkJSON(v[k], depth + 1);
        ancestors.delete(v);
    }
    checkJSON(doc);
    validateDocument(doc);
    if (edits !== null) checkJSON(edits);
    fail(obj(options) && Object.keys(options).length === 0, 'No generation options are supported in v1');
    fail(
        doc?.format === 'finux-procedural-map' &&
            doc.version === 1 &&
            doc.units === 'm' &&
            doc.axes?.x === 'east' &&
            doc.axes?.y === 'north' &&
            doc.axes?.origin === 'southwest',
        'Invalid procedural document',
    );
    fail(!Object.hasOwn(doc, 'generation'), 'Regenerate from the original region, not a generated preview');
    fail(
        !doc.region?.streaming && !doc.areas.some(a => a.extensions?.proceduralDetail?.level === 'overview'),
        'Preview requires original full-resolution detail, not overview grids',
    );
    const region = doc.region;
    fail(
        obj(region) &&
            id(region.id) &&
            id(region.name) &&
            Array.isArray(region.cellSize) &&
            region.cellSize.length === 2 &&
            region.cellSize.every(v => finite(v) && v > 0) &&
            Array.isArray(region.areaIndex) &&
            region.areaIndex.length <= 1024 &&
            Array.isArray(doc.areas) &&
            doc.areas.length > 0 &&
            doc.areas.length <= 64 &&
            Array.isArray(doc.layers) &&
            Array.isArray(doc.warnings),
        'Invalid region',
    );
    const layers = new Map();
    for (const l of doc.layers) {
        fail(
            obj(l) &&
                id(l.id) &&
                !layers.has(l.id) &&
                typeof l.visible === 'boolean' &&
                finite(l.opacity) &&
                l.opacity >= 0 &&
                l.opacity <= 1 &&
                finite(l.weight) &&
                l.weight >= 0 &&
                l.weight <= 1,
            'Invalid layer',
        );
        layers.set(l.id, l);
    }
    const baseAreas = new Map();
    for (const a of doc.areas) {
        fail(
            obj(a) &&
                id(a.id) &&
                !baseAreas.has(a.id) &&
                hash(a.source?.sha256) &&
                obj(a.extensions) &&
                Array.isArray(a.rasters) &&
                Array.isArray(a.features),
            'Invalid loaded area',
        );
        baseAreas.set(a.id, a);
        const records = new Set();
        for (const r of [...a.features, ...a.rasters]) {
            fail(
                obj(r) && id(r.id) && !records.has(r.id) && layers.has(r.layerId) && r.provenance?.owner !== 'procedural-generation',
                `Invalid or generated area record in ${a.id}`,
            );
            records.add(r.id);
        }
    }
    const indexed = new Map();
    const resrefs = new Set();
    const cells = new Set();
    const sourceHashes = Object.create(null);
    fail(obj(region.sourceHashes), 'Region sourceHashes required');
    let sampleCount = 0;
    function datumEvidence(a) {
        const values = [];
        function walk(v) {
            if (Array.isArray(v)) {
                for (const item of v) walk(item);
                return;
            }
            if (!obj(v)) return;
            if (v.name === 'FX_WORLD_Z0' || v.Name === 'FX_WORLD_Z0' || v.key === 'FX_WORLD_Z0') values.push(v.value ?? v.Value ?? v.val);
            for (const [k, x] of Object.entries(v)) {
                if (k === 'FX_WORLD_Z0') values.push(obj(x) ? (x.value ?? x.Value ?? x.val) : x);
                else if (typeof x === 'object') walk(x);
            }
        }
        walk(a.extensions.sourceMetadata);
        walk(a.extensions.nativeImport?.descriptor);
        return values;
    }
    for (const e of region.areaIndex) {
        const p = e?.placement;
        fail(
            obj(e) &&
                id(e.areaId) &&
                !indexed.has(e.areaId) &&
                id(e.resref) &&
                !resrefs.has(e.resref) &&
                id(e.name) &&
                Array.isArray(e.coord) &&
                e.coord.length === 2 &&
                e.coord.every(Number.isSafeInteger) &&
                obj(p) &&
                p.rotation === 0 &&
                finite(p.x) &&
                finite(p.y) &&
                p.x === e.coord[0] * region.cellSize[0] &&
                p.y === e.coord[1] * region.cellSize[1] &&
                (p.z === null || finite(p.z)) &&
                finite(e.width) &&
                e.width > 0 &&
                finite(e.height) &&
                e.height > 0 &&
                ['loaded', 'unconverted'].includes(e.availability),
            'Invalid placement or unsupported rotation',
        );
        fail(!cells.has(e.coord.join(',')), 'Duplicate manifest cell');
        resrefs.add(e.resref);
        cells.add(e.coord.join(','));
        const a = baseAreas.get(e.areaId);
        fail((e.availability === 'loaded') === Boolean(a), `Area index mismatch: ${e.areaId}`);
        const b = { id: e.areaId, x: p.x, y: p.y, z: p.z, east: p.x + e.width, north: p.y + e.height, a };
        fail(finite(b.east) && finite(b.north) && b.east > b.x && b.north > b.y, 'Invalid area bounds');
        if (a) {
            const g = a.elevation;
            fail(
                a.width === e.width &&
                    a.height === e.height &&
                    obj(g) &&
                    Number.isSafeInteger(g.width) &&
                    g.width >= 2 &&
                    Number.isSafeInteger(g.height) &&
                    g.height >= 2 &&
                    finite(g.spacing) &&
                    g.spacing > 0 &&
                    g.origin?.length === 2 &&
                    g.origin.every(v => v === 0) &&
                    Math.abs((g.width - 1) * g.spacing - e.width) <= eps &&
                    Math.abs((g.height - 1) * g.spacing - e.height) <= eps &&
                    Array.isArray(g.values) &&
                    g.values.length === g.width * g.height &&
                    g.values.every(v => finite(v) && (p.z === null || finite(v + p.z))),
                `Invalid base grid: ${e.areaId}`,
            );
            sampleCount += g.values.length;
            fail(sampleCount <= MAX_SAMPLES, 'Base grid sample limit exceeded');
            fail(e.sha256 === undefined || hash(e.sha256), `Invalid source hash: ${e.areaId}`);
            const convertedHash = region.sourceHashes[e.areaId];
            fail(
                Object.hasOwn(region.sourceHashes, e.areaId) &&
                    hash(convertedHash) &&
                    (e.sha256 === undefined || e.sha256 === convertedHash) &&
                    (a.extensions.regionSource?.convertedSha256 === undefined ||
                        a.extensions.regionSource.convertedSha256 === convertedHash),
                `Converted source hash mismatch: ${e.areaId}`,
            );
            sourceHashes[e.areaId] = convertedHash;
            const evidence = datumEvidence(a);
            fail(
                evidence.every(v => finite(v) && Math.abs(v - evidence[0]) <= eps && (p.z === null || Math.abs(v - p.z) <= eps)),
                `FX_WORLD_Z0 disagrees with recorded datum: ${e.areaId}`,
            );
            b.frame = {
                areaId: b.id,
                datum: p.z,
                provenance: e.frame?.source ?? 'region.areaIndex.placement.z',
                nativeEvidence: evidence,
                confidence: p.z === null ? 'unassigned' : (e.frame?.confidence ?? 'provisional'),
            };
        }
        indexed.set(e.areaId, b);
    }
    fail(
        baseAreas.size === Object.keys(sourceHashes).length && Object.keys(region.sourceHashes).length === baseAreas.size,
        'Loaded area/source hash missing from index or unexpected source hash',
    );
    const boxes = [...indexed.values()].sort((a, b) => cmp(a.id, b.id));
    const loaded = boxes.filter(b => b.a);
    for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i],
                b = boxes[j];
            fail(
                Math.min(a.east, b.east) - Math.max(a.x, b.x) <= eps || Math.min(a.north, b.north) - Math.max(a.y, b.y) <= eps,
                'Overlapping region placements',
            );
        }
    function validateRoutes(routes, routeLayers = layers, authoring = doc.authoringLayers) {
        fail(Array.isArray(routes) && routes.length <= 128, 'Invalid route array or route limit exceeded');
        const seen = new Set();
        let vertices = 0;
        for (const r of routes) {
            const c = r?.geometry?.coordinates;
            fail(
                obj(r) &&
                    id(r.id) &&
                    !seen.has(r.id) &&
                    ['road', 'river', 'forest-edge', 'cliff', 'custom'].includes(r.kind) &&
                    routeLayers.has(r.layerId) &&
                    typeof r.enabled === 'boolean' &&
                    finite(r.width) &&
                    r.width > 0 &&
                    r.width <= 100 &&
                    obj(r.properties) &&
                    obj(r.provenance) &&
                    r.geometry.type === 'LineString' &&
                    Array.isArray(c) &&
                    c.length >= 2 &&
                    c.length <= (r.properties?.spline === undefined ? 4096 : 16384) &&
                    c.every(p => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every(finite)),
                'Invalid route or layer reference',
            );
            if (authoring) {
                fail(
                    layerFor(authoring, 'routes', r.id, undefined, r.layerId)?.id === r.layerId,
                    'Conflicting route layer assignment: ' + r.id,
                );
            }
            if (r.provenance.sourceSha256 !== undefined) {
                fail(
                    id(r.provenance.areaId) &&
                        Object.hasOwn(sourceHashes, r.provenance.areaId) &&
                        r.provenance.sourceSha256 === sourceHashes[r.provenance.areaId],
                    `Invalid route source reference: ${r.id}`,
                );
            }
            if (r.properties.spline !== undefined) validateSpline(r.properties.spline);
            validateRouteSections(r);
            const sampled = sampleRoute(r);
            seen.add(r.id);
            vertices += sampled.length;
            fail(vertices <= 16384, 'Route vertex limit exceeded');
            for (let i = 1; i < sampled.length; i++) {
                const len = Math.hypot(sampled[i][0] - sampled[i - 1][0], sampled[i][1] - sampled[i - 1][1]);
                fail(finite(len) && len > eps && len <= 1000000, `Invalid segment: ${r.id}`);
            }
            const depth = r.properties.depth ?? r.properties.depthM ?? 1;
            const crown = r.properties.crown ?? r.properties.crownM ?? 0.03;
            fail(
                r.kind === 'river'
                    ? finite(depth) && depth > 0 && depth <= 100
                    : r.kind !== 'road' || (finite(crown) && crown >= 0 && crown <= 1),
                `Invalid route depth/crown: ${r.id}`,
            );
        }
    }
    const authoring = edits?.authoringLayers ?? doc.authoringLayers;
    const canonical = authoring === undefined ? null : createAuthoringLayers(authoring, { proceduralLayers: doc.layers });
    const projected = canonical ? projectProceduralLayers(canonical) : doc.layers;
    const routeLayers = new Map(projected.map(l => [l.id, l]));
    for (const l of doc.layers) fail(routeLayers.has(l.id), 'Missing source layer: ' + l.id);
    validateRoutes(region.routes);
    if (edits !== null) {
        fail(
            edits.format === 'finux-region-edits' &&
                edits.version === 1 &&
                edits.regionId === region.id &&
                obj(edits.sourceHashes) &&
                Object.keys(edits.sourceHashes).length === Object.keys(sourceHashes).length &&
                Object.keys(sourceHashes).every(k => Object.hasOwn(edits.sourceHashes, k) && edits.sourceHashes[k] === sourceHashes[k]),
            'Region edits source hashes do not match original region',
        );
        validateRoutes(edits.routes, routeLayers, canonical);
    }
    const clone = v => JSON.parse(JSON.stringify(v));
    const document = clone(doc);
    document.region.routes = clone(edits === null ? region.routes : edits.routes);
    if (canonical) {
        document.authoringLayers = canonical;
        document.layers = projected;
        for (const a of canonical.assignments.filter(a => a.collection === 'routes')) {
            fail(
                a.areaId === undefined && document.region.routes.some(r => r.id === a.id && r.layerId === a.layerId),
                'Invalid route assignment',
            );
        }
    }
    const report = {
        format: 'finux-procedural-generation-report',
        version: 1,
        regionId: region.id,
        sourceHashes: clone(sourceHashes),
        sourceSeams: clone(region.seams ?? []),
        frame: loaded.map(b => b.frame),
        affectedAreas: [],
        bounds: null,
        elevationChanges: { samples: 0, maxAbsDelta: 0 },
        seamConflicts: [],
        unsupportedFeatures: [],
        routes: [],
    };
    const output = new Map(document.areas.map(a => [a.id, a]));
    // An elevation import is an explicit base-terrain pass, not a road or
    // stream regeneration. Preserve all authoring routes and reject mixed
    // writeback mappings. Never silently re-carve saved channels.
    if (edits?.elevationImport !== undefined) {
        const input = validateElevationImport(doc, edits.elevationImport);
        const affected = new Set(elevationEntries(doc, input).map(e => e.areaId));
        const sampler = compileElevationSampler(input);
        const oldEdges = [],
            newEdges = [];
        const summary = [];
        let min = Infinity,
            max = -Infinity;
        for (const entry of document.region.areaIndex) {
            const base = baseAreas.get(entry.areaId);
            if (!base) continue;
            const prior = entry.placement.z;
            let next = base;
            if (affected.has(entry.areaId)) {
                const result = importElevationArea(base, entry, input, { sampler });
                next = result.area;
                const datum = result.summary.datum;
                fail(
                    indexed.get(entry.areaId).frame.nativeEvidence.every(z => Math.abs(z - datum) <= 1e-4),
                    'Elevation offset contradicts native datum evidence: ' + entry.areaId,
                );
                if (prior === null) {
                    entry.placement.z = datum;
                    entry.frame = { ...entry.frame, source: 'elevation-import.explicit-offset', confidence: 'provisional' };
                }
                summary.push(result.summary);
                if (result.summary.changedSamples || result.summary.datumAssigned) {
                    report.affectedAreas.push({ ...result.summary, parentRouteIds: [] });
                    report.elevationChanges.samples += result.summary.changedSamples;
                    report.elevationChanges.maxAbsDelta = Math.max(report.elevationChanges.maxAbsDelta, result.summary.maxAbsDelta);
                }
                output.set(entry.areaId, next);
            }
            const datum = entry.placement.z;
            if (datum === null) continue;
            oldEdges.push(elevationEdges(base, entry, datum));
            newEdges.push(elevationEdges(next, entry, datum));
            for (const z of next.elevation.values) {
                min = Math.min(min, z + datum);
                max = Math.max(max, z + datum);
            }
        }
        const seams = reviewElevationSeams(oldEdges, newEdges).filter(v => v.areaIds.some(id => affected.has(id)));
        fail(!seams.some(s => s.worsened), 'Elevation import would worsen a physical area seam; review coverage/nodata or calibration');
        report.seamConflicts = seams.filter(s => s.maxDifference > 1e-4);
        report.elevationImport = {
            source: input.source,
            areas: summary,
            seams,
            unknownOutside: document.region.areaIndex.filter(e => e.availability === 'loaded' && e.placement.z === null).map(e => e.areaId),
            waterPolicy: 'Existing water bodies unchanged; flood extent, depth and flow require separate review',
            routePolicy: 'Route definitions preserved; route regeneration not run in elevation pass',
        };
        document.areas = document.areas.map(a => output.get(a.id));
        document.region.physicalElevationRange = min === Infinity ? null : { min, max };
        document.generation = {
            kind: 'procedural-preview',
            owner: 'procedural-generation',
            revision: 1,
            regionId: region.id,
            sourceHashes: clone(sourceHashes),
            elevationImport: clone(input),
        };
        document.warnings.push('Elevation import: existing water and routes retained, not recalibrated; provisional preview only.');
        validateDocument(document);
        return { document, report };
    }
    const active = document.region.routes
        .filter(r => {
            const l = routeLayers.get(r.layerId);
            // Design boundaries and authoring-only source records never reach a terrain kernel.
            if (!supportsGeneration(r)) {
                report.routes.push({ id: r.id, status: 'unsupported' });
                report.unsupportedFeatures.push({
                    routeId: r.id,
                    reason: 'Design-only spline; no verified terrain/collision adapter: ' + r.kind,
                });
                return false;
            }
            // Historic callers without canonical metadata keep their v1 behavior.
            // In canonical documents, visibility and opacity are never generation switches.
            if (r.enabled && (canonical ? l.enabled : (l.enabled ?? l.visible)) && l.weight > 0) {
                return true;
            }
            report.routes.push({ id: r.id, status: 'disabled' });
            return false;
        })
        .sort((a, b) => cmp(a.id, b.id));
    const sampledRoutes = new Map(active.map(r => [r.id, terrainSegments(r)]));
    const availableModels = forestModels(doc.areas);
    // A split sibling shares the old station, not an independent round endcap.
    // Keep unrelated same-kind crossing behavior unchanged.
    const siblings = new Map(active.map(r => [r.id, []]));
    for (let i = 0; i < active.length; i++)
        for (let j = i + 1; j < active.length; j++) {
            const a = active[i],
                b = active[j];
            if (a.kind !== b.kind || !['road', 'river'].includes(a.kind) || a.layerId !== b.layerId) continue;
            const splitA = a.properties.topology?.split,
                splitB = b.properties.topology?.split;
            if (
                ![splitA?.secondRouteId, splitA?.sourceRouteId].includes(b.id) &&
                ![splitB?.secondRouteId, splitB?.sourceRouteId].includes(a.id)
            )
                continue;
            const ac = sampledRoutes.get(a.id),
                bc = sampledRoutes.get(b.id);
            if (![ac[0].a, ac.at(-1).b].some(p => [bc[0].a, bc.at(-1).b].some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) <= eps))) continue;
            siblings.get(a.id).push(b);
            siblings.get(b.id).push(a);
        }
    const rejected = new Map();
    function reject(r, reason) {
        if (!rejected.has(r.id)) rejected.set(r.id, new Set());
        rejected.get(r.id).add(reason);
    }
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    function project(x, y, p, q) {
        const dx = q[0] - p[0],
            dy = q[1] - p[1];
        const length = Math.hypot(dx, dy);
        const t = clamp(((x - p[0]) * (dx / length) + (y - p[1]) * (dy / length)) / length, 0, 1);
        return { t, d: Math.hypot(x - (p[0] + t * dx), y - (p[1] + t * dy)) };
    }
    function interval(p, q, b, pad = 0) {
        let lo = 0,
            hi = 1;
        for (const [axis, min, max] of [
            [0, b.x - pad, b.east + pad],
            [1, b.y - pad, b.north + pad],
        ]) {
            const d = q[axis] - p[axis];
            if (d === 0) {
                if (p[axis] < min - eps || p[axis] > max + eps) return null;
                continue;
            }
            const t1 = (min - p[axis]) / d,
                t2 = (max - p[axis]) / d;
            lo = Math.max(lo, Math.min(t1, t2));
            hi = Math.min(hi, Math.max(t1, t2));
            if (lo > hi + eps) return null;
        }
        return [lo, hi];
    }
    function segmentDistance(p, q, r, s) {
        const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const a = cross(p, q, r),
            b = cross(p, q, s),
            c = cross(r, s, p),
            d = cross(r, s, q);
        if (((a > 0 && b < 0) || (a < 0 && b > 0)) && ((c > 0 && d < 0) || (c < 0 && d > 0))) return 0;
        return Math.min(project(p[0], p[1], r, s).d, project(q[0], q[1], r, s).d, project(r[0], r[1], p, q).d, project(s[0], s[1], p, q).d);
    }
    function touches(p, q, b, radius) {
        if (!interval(p, q, b, radius)) return false;
        if (interval(p, q, b)) return true;
        const corners = [
            [b.x, b.y],
            [b.east, b.y],
            [b.east, b.north],
            [b.x, b.north],
        ];
        return corners.some((c, i) => segmentDistance(p, q, c, corners[(i + 1) % 4]) <= radius + eps);
    }
    function sample(b, x, y, grid = b.a.elevation) {
        const u = clamp((x - b.x) / grid.spacing, 0, grid.width - 1),
            v = clamp((y - b.y) / grid.spacing, 0, grid.height - 1);
        const i = Math.floor(u),
            j = Math.floor(v),
            k = Math.min(i + 1, grid.width - 1),
            l = Math.min(j + 1, grid.height - 1);
        const lerp = (a, c, t) => a * (1 - t) + c * t;
        const at = (ix, iy) => grid.values[iy * grid.width + ix];
        return lerp(lerp(at(i, j), at(k, j), u - i), lerp(at(i, l), at(k, l), u - i), v - j) + b.z;
    }
    for (let i = 0; i < active.length; i++)
        for (let j = i + 1; j < active.length; j++) {
            const a = active[i],
                b = active[j];
            if (a.kind === b.kind && ['road', 'river'].includes(a.kind)) continue;
            // A woodland is object placement, not a competing terrain corridor.
            // Leave road/river and cliff overlap guards intact; vegetation yields
            // to the authored transportation and drainage corridors below.
            if ([a.kind, b.kind].includes('forest-edge') && [a.kind, b.kind].some(k => ['road', 'river'].includes(k))) continue;
            const ac = sampledRoutes.get(a.id),
                bc = sampledRoutes.get(b.id);
            let crossing = false;
            const bounds = segments => ({
                x: Math.min(...segments.map(s => Math.min(s.a[0], s.b[0]))),
                y: Math.min(...segments.map(s => Math.min(s.a[1], s.b[1]))),
                east: Math.max(...segments.map(s => Math.max(s.a[0], s.b[0]))),
                north: Math.max(...segments.map(s => Math.max(s.a[1], s.b[1]))),
            });
            if (filledRoute(a) || filledRoute(b)) {
                const ab = bounds(ac),
                    bb = bounds(bc),
                    pad = routeReach(a) + routeReach(b);
                crossing = ab.x <= bb.east + pad && bb.x <= ab.east + pad && ab.y <= bb.north + pad && bb.y <= ab.north + pad;
            }
            for (const m of ac) {
                if (crossing) break;
                for (const n of bc) {
                    spend();
                    if (segmentDistance(m.a, m.b, n.a, n.b) <= m.reach + n.reach + eps) {
                        crossing = true;
                        break;
                    }
                }
            }
            if (crossing) {
                const reason = [a.kind, b.kind].every(k => ['road', 'river'].includes(k))
                    ? 'Road/river corridor overlap'
                    : 'Terrain feature corridor overlap';
                reject(a, `${reason} with ${b.id}; explicit bridge policy/adapter required (unsupported)`);
                reject(b, `${reason} with ${a.id}; explicit bridge policy/adapter required (unsupported)`);
            }
        }
    // Bound polygon scans without spreading potentially large source arrays
    // into function arguments. Preserve conservative outline clearance.
    const placementBounds = geometry => {
        if (geometry.type !== 'Point' && geometry.type !== 'Polygon') return null;
        let west = Infinity,
            east = -Infinity,
            south = Infinity,
            north = -Infinity;
        for (const ring of geometry.type === 'Point' ? [[geometry.coordinates]] : geometry.coordinates) {
            for (const p of ring) {
                spend();
                west = Math.min(west, p[0]);
                east = Math.max(east, p[0]);
                south = Math.min(south, p[1]);
                north = Math.max(north, p[1]);
            }
        }
        return { west, east, south, north };
    };
    const originalPlacementBounds = new Map(loaded.map(b => [b.id, b.a.features.map(f => placementBounds(f.geometry)).filter(Boolean)]));
    let rasterSamples = 0;
    for (const r of active) {
        const segments = sampledRoutes.get(r.id),
            radius = routeReach(r),
            filled = filledRoute(r),
            weight = routeLayers.get(r.layerId).weight;
        const forest = r.kind === 'forest-edge',
            cliff = r.kind === 'cliff';
        const config = r.properties.terrainGeneration;
        const model = forest ? availableModels.find(m => m.key === config?.modelKey) : null;
        if (
            forest &&
            (!model ||
                !Number.isFinite(config.spacing) ||
                config.spacing < 0.625 ||
                config.spacing > 20 ||
                (segments.some(s => s.profile.blocking) && !model.solid))
        ) {
            reject(
                r,
                'Choose a verified source placeable (explicit blueprint evidence or model with a recorded appearance row), spacing 0.625–20 m, and a compatible exemplar for blocking forest',
            );
            continue;
        }
        const candidates = new Map();
        for (const [i, segment] of segments.entries()) {
            const p = segment.a,
                q = segment.b,
                intervals = [];
            for (const b of boxes) {
                spend();
                if (!touches(p, q, b, radius)) continue;
                if (!b.a || b.z === null) {
                    if (touches(p, q, b, filled ? 0 : segment.reach)) reject(r, `Missing base or assigned datum at ${b.id}`);
                    continue;
                }
                const t = interval(p, q, b);
                if (t) intervals.push(t);
                if (!candidates.has(b.id)) candidates.set(b.id, []);
                candidates.get(b.id).push(i);
            }
            intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            let end = 0;
            for (const [lo, hi] of intervals) {
                if (lo > end + eps) break;
                end = Math.max(end, hi);
            }
            if (end < 1 - eps) reject(r, 'Route centreline leaves available physical base');
        }
        if (filled) {
            const points = segments.map(s => s.a);
            const minX = Math.min(...points.map(p => p[0])),
                maxX = Math.max(...points.map(p => p[0]));
            const minY = Math.min(...points.map(p => p[1])),
                maxY = Math.max(...points.map(p => p[1]));
            const xs = [...new Set([minX, maxX, ...boxes.flatMap(b => [b.x, b.east]).filter(x => x > minX && x < maxX)])].sort(
                (a, b) => a - b,
            );
            const ys = [...new Set([minY, maxY, ...boxes.flatMap(b => [b.y, b.north]).filter(y => y > minY && y < maxY)])].sort(
                (a, b) => a - b,
            );
            // Conservative complete rectangular binding, even for a concave fill.
            for (let i = 1; i < xs.length; i++)
                for (let j = 1; j < ys.length; j++) {
                    spend(boxes.length);
                    const x = (xs[i - 1] + xs[i]) / 2,
                        y = (ys[j - 1] + ys[j]) / 2;
                    const b = boxes.find(b => x >= b.x && x <= b.east && y >= b.y && y <= b.north);
                    if (!b?.a || b.z === null) reject(r, 'Filled outline bounds contain missing base or unassigned datum');
                    else
                        candidates.set(
                            b.id,
                            segments.map((_, k) => k),
                        );
                }
        }
        if (rejected.has(r.id)) continue;
        const levelAt = p => {
            const samples = loaded.filter(
                b => b.z !== null && p[0] >= b.x - eps && p[0] <= b.east + eps && p[1] >= b.y - eps && p[1] <= b.north + eps,
            );
            fail(samples.length > 0, `Missing profile base: ${r.id}`);
            return p.length === 3 ? p[2] : samples.reduce((s, b) => s + sample(b, p[0], p[1]) / samples.length, 0);
        };
        const levels = forest || cliff ? [] : segments.map(s => [levelAt(s.a), levelAt(s.b)]);
        const pieces = [];
        for (const [areaId, segmentIndices] of candidates) {
            const b = indexed.get(areaId),
                g = b.a.elevation,
                n = g.values.length;
            // A river emits two grids: native-local surface and binary bed coverage.
            rasterSamples += n * (r.kind === 'river' ? 2 : 1);
            fail(rasterSamples <= MAX_SAMPLES, 'Generated raster sample limit exceeded');
            const distances = new Float64Array(n).fill(Infinity),
                profile = new Float64Array(n),
                chosen = new Int32Array(n).fill(-1),
                signed = new Float64Array(n);
            const hazards = b.a.rasters.filter(v => v.kind === 'chasm' || (r.kind !== 'river' && v.kind === 'water'));
            if (
                hazards.some(
                    v =>
                        v.width !== g.width ||
                        v.height !== g.height ||
                        v.spacing !== g.spacing ||
                        v.origin?.[0] !== 0 ||
                        v.origin?.[1] !== 0 ||
                        v.values?.length !== n,
                )
            ) {
                reject(r, `Unsupported hazard grid alignment at ${areaId}`);
                break;
            }
            for (const segment of segmentIndices) {
                const s = segments[segment];
                const p = s.a,
                    q = s.b;
                const i0 = filled ? 0 : clamp(Math.ceil((Math.min(p[0], q[0]) - radius - b.x - eps) / g.spacing), 0, g.width - 1);
                const i1 = filled
                    ? g.width - 1
                    : clamp(Math.floor((Math.max(p[0], q[0]) + radius - b.x + eps) / g.spacing), 0, g.width - 1);
                const j0 = filled ? 0 : clamp(Math.ceil((Math.min(p[1], q[1]) - radius - b.y - eps) / g.spacing), 0, g.height - 1);
                const j1 = filled
                    ? g.height - 1
                    : clamp(Math.floor((Math.max(p[1], q[1]) + radius - b.y + eps) / g.spacing), 0, g.height - 1);
                for (let j = j0; j <= j1; j++)
                    for (let i = i0; i <= i1; i++) {
                        spend();
                        const k = j * g.width + i,
                            h = projectTerrainSegment(b.x + i * g.spacing, b.y + j * g.spacing, s);
                        if ((!filled && h.d > radius + eps) || h.d > distances[k] + eps) continue;
                        if (chosen[k] >= 0 && Math.abs(h.d - distances[k]) <= eps && !terrainSegmentBefore(s, segments[chosen[k]]))
                            continue;
                        distances[k] = h.d;
                        signed[k] = h.signed;
                        chosen[k] = segment;
                        if (!forest && !cliff) profile[k] = levels[segment][0] * (1 - h.t) + levels[segment][1] * h.t;
                    }
            }
            let covered = 0;
            for (let k = 0; k < n; k++) {
                spend();
                if (!finite(distances[k])) continue;
                const x = b.x + (k % g.width) * g.spacing,
                    y = b.y + Math.floor(k / g.width) * g.spacing;
                if (filled) spend(segments.length);
                if (
                    (filled && !inFilledOutline(x, y, segments) && distances[k] > eps) ||
                    !insideTerrain(r, segments[chosen[k]], { d: distances[k], signed: signed[k] }, filled)
                ) {
                    distances[k] = Infinity;
                    continue;
                }
                const currentSection = segments[chosen[k]];
                let siblingOwns = false;
                for (const other of siblings.get(r.id)) {
                    if (rejected.has(other.id)) continue;
                    for (const s of sampledRoutes.get(other.id)) {
                        spend();
                        const h = projectTerrainSegment(x, y, s);
                        if (
                            h.d < distances[k] - eps ||
                            (Math.abs(h.d - distances[k]) <= eps &&
                                (s.sectionId < currentSection.sectionId || (s.sectionId === currentSection.sectionId && other.id < r.id)))
                        ) {
                            siblingOwns = true;
                            break;
                        }
                    }
                    if (siblingOwns) break;
                }
                if (siblingOwns) {
                    distances[k] = Infinity;
                    continue;
                }
                covered++;
                if (!forest && hazards.some(v => (v.kind === 'water' ? finite(v.values[k]) : v.values[k] > 0))) {
                    reject(r, `Route crosses original water/chasm at ${areaId}; no bridge/chasm adapter`);
                    break;
                }
            }
            if (cliff && covered && !rejected.has(r.id)) {
                // Don't raise a terrain sample beneath an existing point
                // placement (including doors), or a bounded source outline.
                for (const bounds of originalPlacementBounds.get(b.id)) {
                    const minX = Math.max(0, Math.floor(bounds.west / g.spacing));
                    const maxX = Math.min(g.width - 1, Math.ceil(bounds.east / g.spacing));
                    const minY = Math.max(0, Math.floor(bounds.south / g.spacing));
                    const maxY = Math.min(g.height - 1, Math.ceil(bounds.north / g.spacing));
                    for (let j = minY; j <= maxY && !rejected.has(r.id); j++)
                        for (let i = minX; i <= maxX; i++) {
                            spend();
                            const k = j * g.width + i;
                            if (finite(distances[k]) && cliffDelta(segments[chosen[k]], distances[k], filled) > eps) {
                                reject(r, 'Cliff intersects an existing placement or outline at ' + areaId);
                                break;
                            }
                        }
                    if (rejected.has(r.id)) break;
                }
            }
            if (covered || forest) pieces.push({ b, g, distances, profile, chosen, covered, hazards });
            if (rejected.has(r.id)) break;
        }
        if (rejected.has(r.id)) continue;
        const applied = [];
        if (forest) {
            const placements = [];
            const spacing = config.spacing;
            const corridors = active.filter(other => ['road', 'river'].includes(other.kind))
                .map(other => sampledRoutes.get(other.id));
            for (const { b, g, hazards } of pieces) {
                const clearance = spacing / 2 + g.spacing * Math.SQRT2;
                const i0 = Math.ceil(b.x / spacing - 0.5),
                    i1 = Math.ceil(b.east / spacing - 0.5);
                const j0 = Math.ceil(b.y / spacing - 0.5),
                    j1 = Math.ceil(b.north / spacing - 0.5);
                fail(
                    [i0, i1, j0, j1].every(Number.isSafeInteger) && (i1 - i0) * (j1 - j0) <= MAX_SAMPLES,
                    'Forest lattice exceeds safe coordinate/work limits',
                );
                for (let j = j0; j < j1; j++)
                    for (let i = i0; i < i1; i++) {
                        spend(segments.length);
                        const x = (i + 0.5) * spacing,
                            y = (j + 0.5) * spacing;
                        if (x < b.x || x >= b.east || y < b.y || y >= b.north) continue;
                        let nearest = null,
                            hit = null;
                        for (const s of segments) {
                            const h = projectTerrainSegment(x, y, s);
                            if (!hit || h.d < hit.d - eps || (Math.abs(h.d - hit.d) <= eps && terrainSegmentBefore(s, nearest))) {
                                nearest = s;
                                hit = h;
                            }
                        }
                        if (
                            (filled && !inFilledOutline(x, y, segments)) ||
                            !insideTerrain(r, nearest, hit, filled) ||
                            forestRandom(r.id, i, j) >= nearest.profile.density * weight
                        )
                            continue;
                        const k = Math.round((y - b.y) / g.spacing) * g.width + Math.round((x - b.x) / g.spacing);
                        if (hazards.some(v => (v.kind === 'water' ? finite(v.values[k]) : v.values[k] > 0))) continue;
                        if (corridors.some(segments => segments.some(s => {
                            spend();
                            return projectTerrainSegment(x, y, s).d <= s.reach + clearance + eps;
                        }))) continue;
                        // Exclude original and already generated point placements within
                        // one spacing cell; never replace a manual object or door.
                        const occupied = output.get(b.id).features;
                        const conflicts = loaded.some(box => {
                            if (x < box.x - spacing || x > box.east + spacing || y < box.y - spacing || y > box.north + spacing)
                                return false;
                            const original = originalPlacementBounds.get(box.id);
                            spend(original.length);
                            if (
                                original.some(bounds => {
                                    const dx = Math.max(box.x + bounds.west - x, x - (box.x + bounds.east), 0);
                                    const dy = Math.max(box.y + bounds.south - y, y - (box.y + bounds.north), 0);
                                    return Math.hypot(dx, dy) < spacing - eps;
                                })
                            )
                                return true;
                            const features = output.get(box.id).features;
                            spend(features.length);
                            return features.some(
                                f =>
                                    f.provenance?.owner === 'procedural-generation' &&
                                    f.geometry.type === 'Point' &&
                                    Math.hypot(box.x + f.geometry.coordinates[0] - x, box.y + f.geometry.coordinates[1] - y) <
                                        spacing - eps,
                            );
                        });
                        if (conflicts) continue;
                        const id = 'generated:forest:' + r.id + ':' + i + ':' + j;
                        fail(id.length <= 900 && !occupied.some(f => f.id === id), 'Generated forest identity collision');
                        fail(placements.length < 8192, 'Forest placement limit exceeded; reduce footprint or increase spacing');
                        placements.push({
                            areaId: b.id,
                            feature: {
                                id,
                                kind: 'placeable',
                                layerId: r.layerId,
                                geometry: { type: 'Point', coordinates: [x - b.x, y - b.y] },
                                properties: {
                                    ...(model.model === undefined ? {} : { model: model.model, appearance: model.appearance }),
                                    ...(model.blueprint === undefined
                                        ? {}
                                        : { blueprint: model.blueprint, fields: { Static: 0, Useable: 1 } }),
                                    x: x - b.x,
                                    y: y - b.y,
                                    z: sample(b, x, y) - b.z,
                                    bearing: forestRandom(r.id, i, j, 1) * 2 * Math.PI,
                                    scale: model.scale,
                                    baked: false,
                                    solid: nearest.profile.blocking,
                                    placementIntent: true,
                                },
                                provenance: {
                                    owner: 'procedural-generation',
                                    revision: 1,
                                    parentRouteId: r.id,
                                    sectionId: nearest.sectionId,
                                    modelSource: { ...model, convertedSha256: sourceHashes[model.areaId] },
                                },
                            },
                        });
                    }
            }
            for (const { areaId, feature } of placements) output.get(areaId).features.push(feature);
            for (const areaId of new Set(placements.map(p => p.areaId)))
                applied.push({ areaId, placements: placements.filter(p => p.areaId === areaId).length, samples: 0 });
            if (applied.length) report.routes.push({ id: r.id, status: 'generated', areas: applied });
            else reject(r, 'No forest placements within footprint after density and clearance checks');
            continue;
        }
        for (const { b, g, distances, profile, chosen, covered } of pieces) {
            const a = output.get(b.id),
                values = new Array(g.values.length).fill(null);
            const kind = cliff ? 'cliff-coverage' : r.kind === 'road' ? 'road-coverage' : 'water';
            const rasterId = `generated:${r.kind}:${r.id}`;
            const bedId = `generated:water-bed:${r.id}`;
            const bed = r.kind === 'river' ? new Array(g.values.length).fill(null) : null;
            fail(
                ![...a.features, ...a.rasters].some(v => v.id === rasterId || (bed && v.id === bedId)),
                `Generated ID collision: ${rasterId}`,
            );
            for (let k = 0; k < values.length; k++) {
                spend();
                const d = distances[k];
                if (!finite(d)) continue;
                const level = profile[k];
                const section = segments[chosen[k]];
                const target = cliff
                    ? g.values[k] + b.z + cliffDelta(section, d, filled)
                    : r.kind === 'road'
                      ? level + section.profile.crown * (1 - clamp(d / section.reach, 0, 1))
                      : level - section.profile.depth;
                const native = target - b.z;
                // Stable ID order; each route blends against immutable source, never previous generated heights.
                const height = g.values[k] * (1 - weight) + native * weight;
                fail(finite(height) && finite(height + b.z) && finite(level - b.z), 'Non-finite generated height');
                a.elevation.values[k] = height;
                // Coverage is independent of wetness or layer weight, and
                // includes unchanged samples inside the accepted footprint.
                if (bed) bed[k] = 1;
                values[k] = cliff || r.kind === 'road' ? weight : height + b.z < level ? level - b.z : null;
            }
            const raster = {
                id: rasterId,
                kind,
                layerId: r.layerId,
                width: g.width,
                height: g.height,
                spacing: g.spacing,
                origin: [...g.origin],
                values,
                provenance: { parentRouteId: r.id, owner: 'procedural-generation', revision: 1 },
            };
            a.rasters.push(raster);
            if (bed) {
                a.rasters.push({
                    ...raster,
                    id: bedId,
                    kind: 'water-bed-coverage',
                    origin: [...g.origin],
                    values: bed,
                    provenance: { ...raster.provenance },
                });
            }
            applied.push({ areaId: b.id, samples: covered });
        }
        if (!applied.length) reject(r, 'No grid samples within route width');
        else report.routes.push({ id: r.id, status: 'generated', areas: applied });
    }
    for (const [routeId, reasons] of rejected) {
        report.routes.push({ id: routeId, status: 'unsupported' });
        for (const reason of reasons) report.unsupportedFeatures.push({ routeId, reason });
    }
    report.routes.sort((a, b) => cmp(a.id, b.id));
    report.unsupportedFeatures.sort((a, b) => cmp(a.routeId, b.routeId) || cmp(a.reason, b.reason));
    for (const b of loaded) {
        const g = b.a.elevation,
            out = output.get(b.id),
            generated = out.rasters.filter(r => r.provenance?.owner === 'procedural-generation');
        const generatedFeatures = out.features.filter(f => f.provenance?.owner === 'procedural-generation');
        if (!generated.length && !generatedFeatures.length) continue;
        const parentRouteIds = [...new Set([...generated, ...generatedFeatures].map(r => r.provenance.parentRouteId))];
        if (generated.length)
            out.elevation.generation = {
                owner: 'procedural-generation',
                revision: 1,
                parentRouteIds: [...new Set(generated.map(r => r.provenance.parentRouteId))],
            };
        let changed = 0,
            max = 0;
        let bounds = null;
        for (let k = 0; k < g.values.length; k++) {
            spend();
            const delta = Math.abs(out.elevation.values[k] - g.values[k]);
            fail(finite(delta), 'Non-finite elevation delta');
            if (delta > 0) {
                changed++;
                max = Math.max(max, delta);
            }
            if (
                delta > 0 ||
                generated.some(r => {
                    spend();
                    return r.values[k] !== null;
                })
            ) {
                const x = b.x + (k % g.width) * g.spacing,
                    y = b.y + Math.floor(k / g.width) * g.spacing;
                bounds = bounds
                    ? {
                          west: Math.min(bounds.west, x),
                          south: Math.min(bounds.south, y),
                          east: Math.max(bounds.east, x),
                          north: Math.max(bounds.north, y),
                      }
                    : { west: x, south: y, east: x, north: y };
            }
        }
        for (const f of generatedFeatures) {
            const x = b.x + f.geometry.coordinates[0],
                y = b.y + f.geometry.coordinates[1];
            bounds = bounds
                ? {
                      west: Math.min(bounds.west, x),
                      south: Math.min(bounds.south, y),
                      east: Math.max(bounds.east, x),
                      north: Math.max(bounds.north, y),
                  }
                : { west: x, south: y, east: x, north: y };
        }
        report.affectedAreas.push({
            areaId: b.id,
            parentRouteIds,
            changedSamples: changed,
            maxAbsDelta: max,
            bounds,
            ...(generatedFeatures.length ? { generatedPlacements: generatedFeatures.length } : {}),
        });
        report.elevationChanges.samples += changed;
        report.elevationChanges.maxAbsDelta = Math.max(report.elevationChanges.maxAbsDelta, max);
        if (bounds) {
            const old = report.bounds;
            report.bounds = old
                ? {
                      west: Math.min(old.west, bounds.west),
                      south: Math.min(old.south, bounds.south),
                      east: Math.max(old.east, bounds.east),
                      north: Math.max(old.north, bounds.north),
                  }
                : bounds;
        }
    }
    // Compare physical edge elevations at the union of both native sample positions.
    for (let i = 0; i < loaded.length; i++)
        for (let j = i + 1; j < loaded.length; j++) {
            const a = loaded[i],
                b = loaded[j];
            const vertical = Math.abs(a.east - b.x) <= eps || Math.abs(b.east - a.x) <= eps;
            const horizontal = Math.abs(a.north - b.y) <= eps || Math.abs(b.north - a.y) <= eps;
            const lo = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x),
                hi = vertical ? Math.min(a.north, b.north) : Math.min(a.east, b.east);
            if ((!vertical && !horizontal) || hi - lo <= eps) continue;
            if (a.z === null || b.z === null) {
                report.seamConflicts.push({ areaIds: [a.id, b.id], reason: 'Unassigned datum; physical seam not compared' });
                continue;
            }
            const edge = vertical ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
            const positions = new Set([lo, hi]);
            for (const box of [a, b]) {
                const g = box.a.elevation,
                    start = vertical ? box.y : box.x,
                    count = vertical ? g.height : g.width;
                for (let k = 0; k < count; k++) {
                    spend();
                    const x = start + k * g.spacing;
                    if (x >= lo && x <= hi) positions.add(x);
                }
            }
            let before = 0,
                after = 0,
                beforeCount = 0,
                afterCount = 0,
                changed = 0;
            for (const t of positions) {
                spend();
                const x = vertical ? edge : t,
                    y = vertical ? t : edge;
                const old = Math.abs(sample(a, x, y) - sample(b, x, y));
                const next = Math.abs(sample(a, x, y, output.get(a.id).elevation) - sample(b, x, y, output.get(b.id).elevation));
                fail(finite(old) && finite(next), 'Non-finite seam difference');
                before = Math.max(before, old);
                after = Math.max(after, next);
                if (old > eps) beforeCount++;
                if (next > eps) afterCount++;
                if (Math.abs(old - next) > eps) changed++;
            }
            if (beforeCount || afterCount)
                report.seamConflicts.push({
                    areaIds: [a.id, b.id],
                    beforeMaxDifference: before,
                    afterMaxDifference: after,
                    beforeCount,
                    afterCount,
                    changedSamples: changed,
                });
        }
    let min = Infinity,
        max = -Infinity;
    for (const b of loaded)
        if (b.z !== null)
            for (const v of output.get(b.id).elevation.values) {
                spend();
                const physical = v + b.z;
                min = Math.min(min, physical);
                max = Math.max(max, physical);
            }
    document.region.physicalElevationRange = min === Infinity ? null : { min, max };
    document.generation = {
        kind: 'procedural-preview',
        owner: 'procedural-generation',
        revision: 1,
        regionId: region.id,
        sourceHashes: clone(sourceHashes),
    };
    for (const item of report.unsupportedFeatures) document.warnings.push(`Generation ${item.routeId}: ${item.reason}`);
    if (report.seamConflicts.length)
        document.warnings.push(`Generation: ${report.seamConflicts.length} physical seam conflicts or unassigned frames; see report`);
    document.warnings.push('Procedural preview only; not a native NWN export or deployed module');
    validateDocument(document);
    return { document, report };
}
