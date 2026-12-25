// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Regional Delta is an editor overlay, not an Area.curves native Stream. The same regional solvers are supplied by the host;
// only coordinate adaptation, exact-coverage checks and safe projection between the two editors belong here.
import { SPACING } from './area.js';

const EPS = 1e-7;
const SEAM_EPS = 1e-4; // accommodate local Float32 height + physical datum conversion, not visible seam breaks
const MAX_LINKED_AREAS = 64;
const MAX_FRAME_SAMPLES = 2_000_000;
const finite = Number.isFinite;
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
const named = v => typeof v === 'string' && v.length > 0;
const xyz = p => Array.isArray(p) && p.length === 3 && p.every(finite);
const close = (a, b) => Math.abs(a - b) <= EPS;
const keys = ['moduleId', 'workspace', 'regionId', 'sourceRevision', 'terrainRevision', 'routesRevision'];
const sameContext = (a, b) => keys.every(k => named(a?.[k]) && a[k] === b?.[k]);
const validRect = r => !!r && [r.west, r.south, r.east, r.north].every(finite) &&
    r.east > r.west + EPS && r.north > r.south + EPS;
const inside = (r, x, y) => x >= r.west - EPS && x <= r.east + EPS && y >= r.south - EPS && y <= r.north + EPS;
const intersects = (a, b) => a.west <= b.east + EPS && b.west <= a.east + EPS && a.south <= b.north + EPS && b.south <= a.north + EPS;
const ordered = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const unique = values => [...new Set(values)].sort((a, b) => a - b);

function entryRect(e) {
    const p = e?.placement;
    const r = { west: p?.x, south: p?.y, east: p?.x + e?.width, north: p?.y + e?.height };
    fail(named(e?.areaId) && named(e.resref) && validRect(r) && p.rotation === 0, 'Delta area has an invalid placement or rotation.');
    return r;
}

function readGrid(e, snapshot) {
    const { areaId: id, placement: { x, y, z: datum }, width, height } = e;
    const { nx, ny, heights, spacing } = snapshot;
    fail(Number.isInteger(nx) && nx > 1 && Number.isInteger(ny) && ny > 1 &&
        finite(spacing) && spacing > 0 && close((nx - 1) * spacing, width) && close((ny - 1) * spacing, height) &&
        heights?.length === nx * ny && (snapshot.kind !== 'landscaper-native' || spacing === SPACING),
    'Delta terrain sample geometry does not match its area frame: ' + id);
    fail(snapshot.kind === 'landscaper-native' || snapshot.kind === 'regional-exact', 'Load exact linked delta terrain, not an overview raster.');
    return { id, x, y, datum, spacing, nx, ny, heights };
}

function physicalAt(grid, x, y) {
    const { nx, ny, heights, spacing, datum } = grid;
    // The caller must have proved coverage; roundoff at a shared edge is all the clamping allowed here.
    const fx = Math.min(nx - 1, Math.max(0, (x - grid.x) / spacing));
    const fy = Math.min(ny - 1, Math.max(0, (y - grid.y) / spacing));
    const i = Math.min(Math.floor(fx), nx - 2), j = Math.min(Math.floor(fy), ny - 2);
    const tx = fx - i, ty = fy - j, k = j * nx + i;
    const low = heights[k] * (1 - tx) + heights[k + 1] * tx;
    const high = heights[k + nx] * (1 - tx) + heights[k + nx + 1] * tx;
    return low * (1 - ty) + high * ty + datum;
}

function proveCoverage(bounds, rows) {
    // Sweep the exact rectangles, not the area's convex hull, adjacent names or decimated overview.
    const xs = unique([bounds.west, bounds.east, ...rows.flatMap(({ rect }) => [rect.west, rect.east])
        .filter(x => x > bounds.west && x < bounds.east)]);
    for (let i = 1; i < xs.length; i++) {
        const x = (xs[i - 1] + xs[i]) / 2;
        const intervals = rows.filter(({ rect }) => x >= rect.west && x <= rect.east)
            .map(({ rect }) => [rect.south, rect.north]).sort((a, b) => a[0] - b[0]);
        let covered = bounds.south;
        for (const [low, high] of intervals) {
            if (low > covered + EPS) break;
            covered = Math.max(covered, high);
        }
        fail(covered >= bounds.north - EPS, 'Load linked delta areas: the proposed footprint leaves surveyed terrain.');
    }
}

function proveSeam(a, b, footprint) {
    const overlapX = Math.min(a.rect.east, b.rect.east) - Math.max(a.rect.west, b.rect.west);
    const overlapY = Math.min(a.rect.north, b.rect.north) - Math.max(a.rect.south, b.rect.south);
    fail(overlapX <= EPS || overlapY <= EPS, 'Delta areas overlap: ' + a.grid.id + ' / ' + b.grid.id);
    if (overlapX < -EPS || overlapY < -EPS) return;
    // Breakpoints from both native grids are sufficient: each edge is linear between them. Include corner joins.
    const vertical = overlapX <= EPS, fixed = vertical ? Math.max(a.rect.west, b.rect.west) : Math.max(a.rect.south, b.rect.south);
    const lows = vertical ? [a.rect.south, b.rect.south, footprint.south] : [a.rect.west, b.rect.west, footprint.west];
    const highs = vertical ? [a.rect.north, b.rect.north, footprint.north] : [a.rect.east, b.rect.east, footprint.east];
    const low = Math.max(...lows), high = Math.min(...highs);
    if (high < low - EPS || (vertical ? fixed < footprint.west - EPS || fixed > footprint.east + EPS :
        fixed < footprint.south - EPS || fixed > footprint.north + EPS)) return;
    const breaks = (g) => {
        const origin = vertical ? g.y : g.x, n = vertical ? g.ny : g.nx;
        const from = Math.max(0, Math.ceil((low - origin) / g.spacing));
        const to = Math.min(n - 1, Math.floor((high - origin) / g.spacing));
        return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => origin + (from + i) * g.spacing);
    };
    for (const u of unique([low, Math.max(low, high), ...breaks(a.grid), ...breaks(b.grid)])) {
        const x = vertical ? fixed : u, y = vertical ? u : fixed;
        fail(Math.abs(physicalAt(a.grid, x, y) - physicalAt(b.grid, x, y)) <= SEAM_EPS,
            'Delta terrain has a physical seam mismatch: ' + a.grid.id + ' / ' + b.grid.id);
    }
}

/** Snapshot the 3D engine's native extent; the existing revision-bound area loader supplies the identity, not Area.name. */
export function snapshotLandscaperDeltaArea(area, identity) {
    fail(area?.kind === 'surface' && !area.canvas, 'Delta preview needs a surface area, not a canvas or interior.');
    fail(area.sizeX === (area.nx - 1) * SPACING && area.sizeY === (area.ny - 1) * SPACING, 'Delta area has non-native sample geometry.');
    return { ...identity, kind: 'landscaper-native', spacing: SPACING, nx: area.nx, ny: area.ny, heights: area.heights.slice() };
}

/** Accept an exact regional elevation detail (including an exact draft grid substituted by its owner), never overview samples. */
export function snapshotRegionalDeltaArea(detail, identity) {
    const metadata = detail?.extensions?.proceduralDetail;
    fail(detail?.id === identity?.areaId && metadata?.level !== 'overview' && metadata?.approximate !== true,
        'Load exact linked delta terrain, not an overview raster.');
    const g = detail.elevation;
    fail(g && Array.isArray(g.origin) && g.origin.length === 2 && g.origin.every(v => v === 0),
        'Delta needs a surveyed area grid anchored at its local southwest corner.');
    return { ...identity, kind: 'regional-exact', spacing: g.spacing, nx: g.width, ny: g.height, heights: g.values.slice() };
}

/** Same regional index, native grid orientation and draft revision in both editors. `expected` is trusted from the
 * launch/record owner; `actual` and snapshot identities come from the current draft/detail provider. */
export function bindLandscaperDeltaFrame({ source, footprint, expected, actual, snapshots }) {
    fail(sameContext(expected, actual) && source?.region?.id === actual.regionId, 'Delta region, workspace or terrain revision changed. Reopen the current delta.');
    fail(source.units === 'm' && source.axes?.x === 'east' && source.axes?.y === 'north' && source.axes?.origin === 'southwest',
        'Delta needs an east/north metre frame with a southwest origin.');
    fail(validRect(footprint) && Array.isArray(source.region.areaIndex) && Array.isArray(snapshots), 'Invalid regional delta footprint or area index.');
    const bounds = Object.freeze({ ...footprint });
    const indexIds = new Set(), indexResrefs = new Set();
    const linked = source.region.areaIndex.map(entry => {
        const rect = entryRect(entry);
        fail(!indexIds.has(entry.areaId) && !indexResrefs.has(entry.resref), 'Duplicate delta area identity.');
        indexIds.add(entry.areaId);
        indexResrefs.add(entry.resref);
        return { entry, rect };
    }).filter(({ rect }) => intersects(rect, bounds)).sort((a, b) => ordered(a.entry.areaId, b.entry.areaId));
    fail(linked.length && linked.length <= MAX_LINKED_AREAS, 'Load linked delta areas: no surveyed area or the linked scope is too large.');
    const byId = new Map();
    for (const s of snapshots) {
        fail(named(s?.areaId) && !byId.has(s.areaId), 'Duplicate or invalid linked delta snapshot.');
        byId.set(s.areaId, s);
    }
    let sampleCount = 0;
    const rows = linked.map(({ entry, rect }) => {
        const { areaId, resref, placement, frame } = entry;
        const s = byId.get(areaId);
        fail(entry.availability === 'loaded' && s, 'Load linked delta areas: ' + areaId);
        fail(s.areaResref === resref && sameContext(s, actual), 'Linked delta area identity or revision changed: ' + areaId);
        fail(finite(placement.z) && (frame?.nativeDatum == null || (finite(frame.nativeDatum) && close(frame.nativeDatum, placement.z))),
            'Delta needs an agreed physical elevation datum: ' + areaId);
        const g = readGrid(entry, s);
        sampleCount += g.nx * g.ny;
        fail(sampleCount <= MAX_FRAME_SAMPLES, 'Linked delta sample budget exceeded; shrink its footprint.');
        const heights = Float64Array.from(g.heights, value => finite(value) ? value : NaN);
        fail(heights.every(finite), 'Delta needs finite surveyed heights: ' + areaId);
        return { rect, grid: Object.freeze({ ...g, heights }) };
    });
    proveCoverage(bounds, rows);
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) proveSeam(rows[i], rows[j], bounds);
    const region = Object.freeze(Object.fromEntries(keys.map(k => [k, actual[k]])));
    // Private frame; consumers get terrain only by sample or a solver-owned copy (never the live Area array).
    const bound = Object.freeze({
        context: region,
        bounds,
        areaIds: Object.freeze(rows.map(r => r.grid.id)),
        terrainForSolver: () => rows.map(r => ({ ...r.grid, heights: r.grid.heights.slice() })),
        areaFrame: id => {
            const r = rows.find(x => x.grid.id === id);
            return r && { ...r.rect, datum: r.grid.datum, nx: r.grid.nx, ny: r.grid.ny, spacing: r.grid.spacing };
        },
        samplePhysical: (x, y) => {
            if (![x, y].every(finite) || !inside(bounds, x, y)) return null;
            const r = rows.find(row => inside(row.rect, x, y));
            return r ? physicalAt(r.grid, x, y) : null;
        },
    });
    frameData.set(bound, { rows, source: structuredClone({ units: source.units, axes: source.axes,
        region: { id: source.region.id, areaIndex: source.region.areaIndex } }) });
    return bound;
}

// State belongs to a validated frame. Neither a forged display rectangle nor sparse native edits can stand in for it.
const frameData = new WeakMap();

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a.map((n, i) => n * (1 - t) + b[i] * t);
const coincident = (a, b) => a.every((n, i) => close(n, b[i]));

/** Clip a display chord only; the editable, linked region spline and its branch identity stay untouched. */
function clipChord(a, b, r) {
    let from = 0, to = 1;
    for (const [i, low, high] of [[0, r.west, r.east], [1, r.south, r.north]]) {
        const d = b[i] - a[i];
        if (Math.abs(d) <= EPS) {
            if (a[i] < low - EPS || a[i] > high + EPS) return null;
            continue;
        }
        const t0 = (low - a[i]) / d, t1 = (high - a[i]) / d;
        from = Math.max(from, Math.min(t0, t1));
        to = Math.min(to, Math.max(t0, t1));
        if (to - from <= EPS) return null;
    }
    return [lerp(a, b, from), lerp(a, b, to)];
}

function scenePoint(r, p) {
    // WebGL Z grows south. Heights are local native Z, not physical Z plus an assumed common datum.
    return [clamp(p[0], r.west, r.east) - r.west, p[2] - r.datum, r.north - clamp(p[1], r.south, r.north)];
}

function projectLine(r, points) {
    const chunks = [];
    for (let i = 1; i < points.length; i++) {
        const clipped = clipChord(points[i - 1], points[i], r);
        if (!clipped) continue;
        const [a, b] = clipped.map(p => scenePoint(r, p));
        if (coincident(a, b)) continue;
        const last = chunks.at(-1);
        if (last && coincident(a, last.at(-1))) last.push(b);
        else chunks.push([a, b]);
    }
    return chunks;
}

/** Convert a native 3D selection back to the shared data frame; never offer a clamped out-of-area handle as an edit. */
export function localDeltaPoint(frame, areaId, { x, y, z }) {
    const r = frame.areaFrame(areaId);
    fail(r && [x, y, z].every(finite) && x >= 0 && x <= r.east - r.west && y >= 0 && y <= r.north - r.south,
        'Delta point is outside its linked area.');
    const p = [r.west + x, r.south + y, r.datum + z];
    fail(frame.samplePhysical(p[0], p[1]) !== null, 'Load linked delta areas: the delta point is not in the surveyed footprint.');
    return p;
}

function verifyChanges(frame, changes) {
    const source = frameData.get(frame).rows;
    const rows = source.map(r => ({ rect: r.rect, grid: { ...r.grid } }));
    const byId = new Map(rows.map((r, i) => [r.grid.id, { row: r, original: source[i].grid.heights, touched: new Set() }]));
    for (const c of changes) {
        const matched = byId.get(c?.areaId);
        fail(matched, 'Delta solver proposed an edit outside the linked frame.');
        const g = matched.row.grid, k = c.index;
        fail(Number.isInteger(k) && k >= 0 && k < g.heights.length && !matched.touched.has(k),
            'Delta solver proposed an invalid or repeated terrain cell.');
        const x = g.x + (k % g.nx) * g.spacing, y = g.y + Math.floor(k / g.nx) * g.spacing;
        fail([c.worldX, c.worldY, c.nativeFrom, c.nativeTo, c.deltaM].every(finite) &&
            close(c.worldX, x) && close(c.worldY, y) && inside(frame.bounds, x, y) &&
            close(c.nativeFrom, matched.original[k]) && c.nativeTo > c.nativeFrom && close(c.deltaM, c.nativeTo - c.nativeFrom),
            'Delta solver emitted a stale height or an inconsistent physical terrain edit.');
        if (!matched.touched.size) g.heights = g.heights.slice();
        matched.touched.add(k);
        g.heights[k] = c.nativeTo;
    }
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
        if (byId.get(rows[i].grid.id).touched.size || byId.get(rows[j].grid.id).touched.size) proveSeam(rows[i], rows[j], frame.bounds);
    }
}

/** Preview the same semantic terrain operation the regional editor will replay. Both factory and evaluator are the exact
 * regional exports; 3D does not independently choose road protection, branch widths, cutoff or deposition. */
export function previewLandscaperDelta({ frame, binding, routes, parameters, makeOperation, evaluateOperation }) {
    fail(frameData.has(frame) && binding?.version === 1 && named(binding.id) &&
        Number.isSafeInteger(binding.revision) && binding.revision >= 1, 'Invalid or unsupported versioned delta binding.');
    fail(typeof makeOperation === 'function' && typeof evaluateOperation === 'function', 'The shared regional Delta planner is unavailable.');
    const qualifyPoint = p => xyz(p) && frame.samplePhysical(p[0], p[1]) !== null;
    const record = structuredClone(binding), doc = structuredClone(frameData.get(frame).source);
    const grids = new Map(frame.terrainForSolver().map(g => [g.id, {
        origin: [0, 0], spacing: g.spacing, width: g.nx, height: g.ny, values: g.heights,
    }]));
    const get = areaId => grids.get(areaId);
    const operation = makeOperation(doc, get, structuredClone(record), routes, parameters);
    fail(operation?.version === 1 && operation.regionId === frame.context.regionId &&
        operation.deltaId === record.id && operation.bindingRevision === record.revision &&
        Array.isArray(operation.protectedCorridors), 'A shared delta terrain operation has an inconsistent identity or protections.');
    const paths = operation.junctionPaths;
    fail(paths?.id === record.id && qualifyPoint(paths.junction) && paths.incoming && Array.isArray(paths.outlets) &&
        paths.outlets.length >= 2 && paths.outlets.length <= 8, 'Delta needs its linked inlet and qualified outlets.');
    fail([paths.incoming, ...paths.outlets].every(leg => named(leg?.routeId) && leg.halfWidthM > 0 &&
        Array.isArray(leg.points) && leg.points.length >= 2 && leg.points.every(qualifyPoint)),
    'Load linked delta areas: a linked channel leaves the surveyed footprint.');
    const { result } = evaluateOperation(doc, get, structuredClone(operation)) ?? {};
    fail(result && typeof result.ok === 'boolean' && Array.isArray(result.changes) && Array.isArray(result.affectedAreaIds) &&
        Array.isArray(result.issues), 'The shared regional planner returned an invalid delta preview.');
    if (result.ok) {
        verifyChanges(frame, result.changes);
        const touched = new Set(result.changes.map(c => c.areaId));
        fail(touched.size === result.affectedAreaIds.length && result.affectedAreaIds.every(id => touched.delete(id)),
            'The shared regional planner returned an incomplete affected area list.');
    } else {
        fail(!result.changes.length && !result.affectedAreaIds.length, 'A blocked delta must not propose partial terrain changes.');
    }
    return { frame, record, operation, paths, result, designOnly: true };
}

export function landscaperDeltaPreviewCurrent(preview, current, binding) {
    const old = preview?.record;
    return !!old && sameContext(preview.frame.context, current) && old.id === binding?.id &&
        old.version === binding.version && old.revision === binding.revision;
}

/** A complete verified regional preview may be projected to the current area's viewport. This is never a local Apply. */
export function projectLandscaperDelta(preview, areaId) {
    const { frame, paths, result, record } = preview;
    const r = frame.areaFrame(areaId);
    fail(r, 'Load linked delta areas: the requested area is not in this frame.');
    const leg = (l, kind) => ({
        id: l.id ?? l.routeId,
        routeId: l.routeId,
        kind,
        halfWidthM: l.halfWidthM,
        ...(l.share !== undefined && { share: l.share }),
        paths: projectLine(r, l.points),
    });
    return {
        id: record.id,
        revision: record.revision,
        designOnly: true,
        ...(inside(r, paths.junction[0], paths.junction[1]) && { junction: scenePoint(r, paths.junction) }),
        channel: [leg(paths.incoming, 'incoming'), ...paths.outlets.map(l => leg(l, 'outlet'))],
        deposition: result.changes.filter(c => c.areaId === areaId).map(c => ({
            position: scenePoint(r, [c.worldX, c.worldY, c.nativeTo + r.datum]), riseM: c.deltaM,
        })),
        issues: structuredClone(result.issues),
    };
}

export function landscaperDeltaExportBlock(bindings = []) {
    return bindings.length ? 'River delta is an editor preview. Return to the regional editor; native delta export has not been qualified.' : '';
}
