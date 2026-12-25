// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// Calibrated terrain import. Source values are never inferred from pictures.
const check = (ok, reason) => {
    if (!ok) throw new Error(reason);
};
const finite = Number.isFinite;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const label = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 512;
const copy = v => JSON.parse(JSON.stringify(v));
const keys = (v, allowed, context) => check(object(v) && Object.keys(v).every(k => allowed.includes(k)), 'Invalid ' + context);
const bounded = v => finite(v) && Math.abs(v) <= 10000000;
const rectangle = r => Array.isArray(r) && r.length === 4 && r.every(bounded) && r[0] < r[2] && r[1] < r[3];
const tolerance = 1e-4;
export const MAX_ELEVATION_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_ELEVATION_REVIEW_SAMPLES = 64000000;

export function elevationEntries(doc, input) {
    const [w, s, e, n] = input.regionBounds;
    return doc.region.areaIndex.filter(
        a =>
            a.availability === 'loaded' &&
            a.placement.x <= e &&
            a.placement.x + a.width >= w &&
            a.placement.y <= n &&
            a.placement.y + a.height >= s,
    );
}

export function validateElevationImport(doc, input) {
    keys(
        input,
        [
            'format',
            'version',
            'source',
            'sourceBounds',
            'regionBounds',
            'axes',
            'units',
            'datum',
            'areaOffsets',
            'grid',
            'controlPoints',
            'policy',
        ],
        'elevation input',
    );
    check(input.format === 'finux-elevation-import' && input.version === 1, 'Unsupported elevation format/version');
    keys(input.source, ['name', 'reference'], 'source provenance');
    check(label(input.source.name) && label(input.source.reference), 'Provide source name and provenance/reference');
    check(
        rectangle(input.sourceBounds) && rectangle(input.regionBounds),
        'Provide increasing [minX,minY,maxX,maxY] source and regional bounds',
    );
    check(
        input.axes && ['east', 'west'].includes(input.axes.x) && ['north', 'south'].includes(input.axes.y),
        'Specify source axes east/west and north/south',
    );
    keys(input.axes, ['x', 'y'], 'axes');
    check(['m', 'ft'].includes(input.units), 'Height units must be m or ft');
    keys(input.datum, ['name', 'sourceHeight', 'regionHeightM', 'reference'], 'datum calibration');
    check(
        label(input.datum.name) && label(input.datum.reference) && bounded(input.datum.sourceHeight) && bounded(input.datum.regionHeightM),
        'Explicit datum reference and corresponding source/region heights required (including unknown source datum)',
    );
    check(input.policy === 'replace-covered-preserve-nodata', 'Explicit replacement and nodata policy required');
    check(
        (input.grid !== undefined) !== (input.controlPoints !== undefined),
        'Supply exactly one grid or triangulated controlPoints source',
    );
    if (input.grid !== undefined) {
        keys(input.grid, ['width', 'height', 'values'], 'numeric grid');
        const g = input.grid;
        check(
            Number.isSafeInteger(g.width) &&
                Number.isSafeInteger(g.height) &&
                g.width >= 2 &&
                g.height >= 2 &&
                g.width * g.height <= 262144 &&
                Array.isArray(g.values) &&
                g.values.length === g.width * g.height &&
                g.values.every(v => v === null || bounded(v)) &&
                g.values.some(finite),
            'Invalid or oversized numeric grid (262144 samples maximum)',
        );
    } else compileControlPoints(input);
    check(object(input.areaOffsets), 'Explicit areaOffsets object required');
    const affected = elevationEntries(doc, input);
    check(affected.length > 0, 'Coverage does not intersect any loaded areas');
    check(affected.length <= 1024, 'Elevation coverage exceeds 1024 loaded areas');
    const byId = new Map(affected.map(a => [a.areaId, a]));
    for (const [id, z] of Object.entries(input.areaOffsets)) {
        const a = byId.get(id);
        check(a && a.placement.z === null && bounded(z), 'Offset must explicitly resolve an affected unknown area: ' + id);
        check(a.frame?.nativeDatum == null || Math.abs(a.frame.nativeDatum - z) <= tolerance, 'Offset contradicts native evidence: ' + id);
    }
    for (const a of affected) {
        check(a.placement.z !== null || Object.hasOwn(input.areaOffsets, a.areaId), 'Explicit regional datum offset required: ' + a.areaId);
    }
    return input;
}

export function resolvedElevationDatum(entry, input) {
    return entry.placement.z ?? (Object.hasOwn(input.areaOffsets, entry.areaId) ? input.areaOffsets[entry.areaId] : null);
}

// Positive-weight nodata corners invalidate the sample; exact grid nodes and
// edges do not depend on unused corners. Rows follow increasing source Y.
function interpolate(values, width, height, u, v) {
    const x = Math.min(width - 1, Math.max(0, u)),
        y = Math.min(height - 1, Math.max(0, v));
    const i = Math.floor(x),
        j = Math.floor(y),
        k = Math.min(i + 1, width - 1),
        l = Math.min(j + 1, height - 1);
    const fx = x - i,
        fy = y - j;
    const a = values[j * width + i],
        b = values[j * width + k],
        c = values[l * width + i],
        d = values[l * width + k];
    const wa = (1 - fx) * (1 - fy),
        wb = fx * (1 - fy),
        wc = (1 - fx) * fy,
        wd = fx * fy;
    if ((wa && a === null) || (wb && b === null) || (wc && c === null) || (wd && d === null)) return null;
    return wa * a + wb * b + wc * c + wd * d;
}

// Explicit contour-derived triangulation. No inferred topology, extrapolation,
// overlapping triangles, or nonconforming T-junctions. Normalize to unit
// coordinates before geometric tests; bound spatial-index work and memory.
function compileControlPoints(input) {
    const source = input.controlPoints;
    keys(source, ['points', 'triangles'], 'control points');
    const [sx, sy, ex, ey] = input.sourceBounds;
    check(
        Array.isArray(source.points) &&
            source.points.length >= 3 &&
            source.points.length <= 512 &&
            Array.isArray(source.triangles) &&
            source.triangles.length >= 1 &&
            source.triangles.length <= 1024,
        'Control mesh requires 3–512 points and 1–1024 triangles',
    );
    const identities = new Set();
    const points = source.points.map(p => {
        check(
            Array.isArray(p) && p.length === 3 && p.every(bounded) && p[0] >= sx && p[0] <= ex && p[1] >= sy && p[1] <= ey,
            'Invalid/out-of-bounds control point',
        );
        const key = p[0] + ',' + p[1];
        check(!identities.has(key), 'Duplicate control point XY');
        identities.add(key);
        return [(p[0] - sx) / (ex - sx), (p[1] - sy) / (ey - sy), p[2]];
    });
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const eps = 1e-10,
        used = new Set(),
        triangleIds = new Set();
    const triangles = source.triangles.map(indices => {
        check(
            Array.isArray(indices) &&
                indices.length === 3 &&
                new Set(indices).size === 3 &&
                indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < points.length),
            'Invalid control triangle indices',
        );
        const key = [...indices].sort((a, b) => a - b).join(',');
        check(!triangleIds.has(key), 'Duplicate control triangle');
        triangleIds.add(key);
        indices.forEach(i => {
            used.add(i);
        });
        const p = indices.map(i => points[i]),
            area = cross(...p);
        check(Math.abs(area) > eps, 'Degenerate control triangle');
        return {
            indices,
            p,
            area,
            minX: Math.min(...p.map(v => v[0])),
            maxX: Math.max(...p.map(v => v[0])),
            minY: Math.min(...p.map(v => v[1])),
            maxY: Math.max(...p.map(v => v[1])),
        };
    });
    check(used.size === points.length, 'Unused control points');
    const barycentric = (t, p) => {
        const [a, b, c] = t.p;
        const u = cross(p, b, c) / t.area,
            v = cross(a, p, c) / t.area,
            w = 1 - u - v;
        return [u, v, w];
    };
    const separated = (a, b) => {
        for (const t of [a, b])
            for (let i = 0; i < 3; i++) {
                const p = t.p[i],
                    q = t.p[(i + 1) % 3],
                    nx = p[1] - q[1],
                    ny = q[0] - p[0];
                const av = a.p.map(v => v[0] * nx + v[1] * ny),
                    bv = b.p.map(v => v[0] * nx + v[1] * ny);
                if (Math.min(Math.max(...av), Math.max(...bv)) - Math.max(Math.min(...av), Math.min(...bv)) <= eps) return true;
            }
        return false;
    };
    for (let i = 0; i < triangles.length; i++) {
        const a = triangles[i];
        for (let j = i + 1; j < triangles.length; j++) {
            const b = triangles[j];
            if (a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY) continue;
            check(separated(a, b), 'Overlapping control triangles');
        }
        for (let j = 0; j < points.length; j++) {
            if (a.indices.includes(j)) continue;
            const p = points[j];
            if (p[0] < a.minX - eps || p[0] > a.maxX + eps || p[1] < a.minY - eps || p[1] > a.maxY + eps) continue;
            const weights = barycentric(a, p);
            check(
                !(weights.every(w => w >= -eps) && weights.some(w => Math.abs(w) <= eps)),
                'Nonconforming control triangle edge / T-junction',
            );
        }
    }
    const side = 32,
        bins = Array.from({ length: side * side }, () => []);
    const bin = v => Math.max(0, Math.min(side - 1, Math.floor(v * side)));
    let refs = 0;
    for (const t of triangles)
        for (let y = bin(t.minY); y <= bin(t.maxY); y++)
            for (let x = bin(t.minX); x <= bin(t.maxX); x++) {
                const list = bins[y * side + x];
                list.push(t);
                check(++refs <= 65536 && list.length <= 64, 'Control mesh spatial-index limit exceeded');
            }
    return (u, v) => {
        let value = null;
        const point = [u, v];
        for (const t of bins[bin(v) * side + bin(u)]) {
            if (u < t.minX - eps || u > t.maxX + eps || v < t.minY - eps || v > t.maxY + eps) continue;
            const w = barycentric(t, point);
            if (w.some(x => x < -eps)) continue;
            const z = w[0] * t.p[0][2] + w[1] * t.p[1][2] + w[2] * t.p[2][2];
            check(value === null || Math.abs(value - z) < tolerance, 'Conflicting control-point elevations at shared edge');
            if (value === null) value = z;
        }
        return value;
    };
}

export function compileElevationSampler(input) {
    const [w, s, e, n] = input.regionBounds;
    const g = input.grid;
    const sample = g
        ? (u, v) => interpolate(g.values, g.width, g.height, u * (g.width - 1), v * (g.height - 1))
        : compileControlPoints(input);
    const factor = input.units === 'ft' ? 0.3048 : 1;
    return (x, y) => {
        if (x < w || x > e || y < s || y > n) return null;
        // Affine sourceBounds -> regionBounds mapping; normalized source XY
        // preserves the explicit source axes and arbitrary map coordinates.
        const u = input.axes.x === 'east' ? (x - w) / (e - w) : (e - x) / (e - w);
        const v = input.axes.y === 'north' ? (y - s) / (n - s) : (n - y) / (n - s);
        const z = sample(u, v);
        return z === null ? null : input.datum.regionHeightM + (z - input.datum.sourceHeight) * factor;
    };
}
export function sampleElevationImport(input, x, y) {
    return compileElevationSampler(input)(x, y);
}
export function localElevationAt(g, x, y) {
    return interpolate(g.values, g.width, g.height, (x - g.origin[0]) / g.spacing, (y - g.origin[1]) / g.spacing);
}

// Read original immutable source, never a previous generated preview. Exact
// native Float32 heights are used so placement deltas match saved terrain.
export function importElevationArea(area, entry, input, { approximate = false, sampler = null } = {}) {
    check(!area.elevation.generation, 'Use original terrain, not generated terrain');
    check(area.id === entry.areaId && Array.isArray(area.features) && Array.isArray(area.rasters), 'Area detail identity mismatch');
    check(approximate || area.extensions?.proceduralDetail?.level !== 'overview', 'Full original detail required');
    const before = area.elevation;
    check(
        before.values.length <= 1048576 &&
            before.origin[0] === 0 &&
            before.origin[1] === 0 &&
            Math.abs((before.width - 1) * before.spacing - entry.width) < tolerance &&
            Math.abs((before.height - 1) * before.spacing - entry.height) < tolerance,
        'Invalid area elevation grid: ' + area.id,
    );
    const datum = resolvedElevationDatum(entry, input);
    check(finite(datum), 'Explicit regional datum offset required: ' + area.id);
    if (!approximate) {
        const visit = (v, depth = 0) => {
            if (v === null || typeof v !== 'object' || depth > 32) return;
            const verify = z =>
                check(finite(z) && Math.abs(z - datum) <= tolerance, 'Elevation datum contradicts native evidence: ' + area.id);
            if (v.name === 'FX_WORLD_Z0' || v.Name === 'FX_WORLD_Z0' || v.key === 'FX_WORLD_Z0') verify(v.value ?? v.Value ?? v.val);
            for (const [k, x] of Object.entries(v)) {
                if (k === 'FX_WORLD_Z0') verify(object(x) ? (x.value ?? x.Value ?? x.val) : x);
                else visit(x, depth + 1);
            }
        };
        visit(area.extensions?.sourceMetadata);
        visit(area.extensions?.nativeImport?.descriptor);
    }
    const values = before.values.slice();
    let changedSamples = 0,
        coveredSamples = 0,
        maxAbsDelta = 0;
    const sample = sampler ?? compileElevationSampler(input);
    for (let k = 0; k < values.length; k++) {
        const z = sample(
            entry.placement.x + (k % before.width) * before.spacing,
            entry.placement.y + Math.floor(k / before.width) * before.spacing,
        );
        if (z === null) continue;
        coveredSamples++;
        const v = Math.fround(z - datum);
        check(finite(v), 'Native height overflow: ' + area.id);
        if (v !== values[k]) {
            maxAbsDelta = Math.max(maxAbsDelta, Math.abs(v - values[k]));
            values[k] = v;
            changedSamples++;
        }
    }
    const elevation = { ...before, values };
    const summary = {
        areaId: area.id,
        datum,
        datumAssigned: entry.placement.z === null,
        coveredSamples,
        changedSamples,
        maxAbsDelta,
        movedPlacements: 0,
        waterReview: changedSamples > 0 && (area.rasters.some(r => r.kind === 'water') || (area.extensions?.water?.length ?? 0) > 0),
    };
    if (approximate || !changedSamples) return { area: { ...area, elevation }, summary, moves: [] };
    check(
        !area.extensions?.nativeImport || area.extensions.originalPlacements !== undefined,
        'Native original placement evidence required: ' + area.id,
    );
    const originalKeys = new Set(area.features.filter(f => f.provenance?.collection === 'original').map(f => f.provenance.key));
    const originalEdits = area.extensions?.originals;
    for (const k of [...Object.keys(originalEdits?.moved ?? {}), ...Object.keys(originalEdits?.edited ?? {})]) {
        check(
            (originalEdits?.removed ?? []).includes(k) || originalKeys.has(k),
            'Unresolved original placement edit: ' + area.id + ' / ' + k,
        );
    }
    check(!(area.extensions?.unknownRecords ?? []).length, 'Unresolved placement records require review: ' + area.id);
    check(
        !['interior', 'underground'].includes(area.extensions?.sourceMetadata?.kind),
        'Interior/cave terrain requires separate import: ' + area.id,
    );
    check(!area.rasters.some(r => r.kind === 'chasm' && r.values?.some(Boolean)), 'Chasm terrain requires separate import: ' + area.id);
    for (const f of area.features) {
        for (const [k] of f.properties?.curve?.generation?.heights ?? []) {
            check(
                Number.isSafeInteger(k) && k >= 0 && k < values.length && values[k] === before.values[k],
                'Import conflicts with saved curve height ownership: ' + area.id + ' / ' + f.id,
            );
        }
    }
    const deltas = new Map(),
        moves = [];
    const features = area.features.map(f => {
        const p = f.properties,
            collection = f.provenance?.collection;
        if (!['object', 'thing', 'original'].includes(collection)) return f;
        check(
            finite(p.x) && finite(p.y) && p.x >= 0 && p.y >= 0 && p.x <= entry.width && p.y <= entry.height,
            'Off-area placement cannot be reconciled: ' + f.id,
        );
        const delta = localElevationAt(elevation, p.x, p.y) - localElevationAt(before, p.x, p.y);
        const identity = p.originalFeatureId ?? f.id;
        deltas.set(identity, delta);
        if (Math.abs(delta) <= 1e-9) return f;
        check(f.kind !== 'unknown-placement', 'Unsupported placement: ' + f.id);
        // Things without an explicit Z deliberately follow floorAt (with an optional zOffset)
        // already retain that offset. Never add an invented absolute Z.
        if (collection === 'thing' && p.z === undefined && (p.zOffset === undefined || finite(p.zOffset))) return f;
        check(finite(p.z), 'Missing explicit placement Z: ' + f.id);
        const z = p.z + delta;
        check(finite(z), 'Placement elevation overflow: ' + f.id);
        moves.push({
            id: f.id,
            identity,
            collection,
            index: f.provenance.index,
            key: f.provenance.key ?? null,
            beforeZ: p.z,
            afterZ: z,
            delta,
            x: p.x,
            y: p.y,
            bearing: p.bearing ?? 0,
        });
        return { ...f, properties: { ...p, z } };
    });
    for (const group of area.extensions?.groups ?? []) {
        const ds = group.members.map(id => deltas.get(id));
        check(ds.every(finite), 'Unresolved saved group: ' + group.id);
        check(
            Math.max(...ds) - Math.min(...ds) <= tolerance,
            'Import would distort saved group ' + group.id + '; adjust source heights or group before importing',
        );
    }
    summary.movedPlacements = moves.length;
    return { area: { ...area, elevation, features }, summary, moves };
}

// Compact edge records permit exact seam review without retaining detail grids.
export function elevationEdges(area, entry, datum) {
    const g = area.elevation,
        w = g.width,
        h = g.height;
    return {
        areaId: area.id,
        x: entry.placement.x,
        y: entry.placement.y,
        width: entry.width,
        height: entry.height,
        spacing: g.spacing,
        datum,
        west: Array.from({ length: h }, (_, j) => g.values[j * w] + datum),
        east: Array.from({ length: h }, (_, j) => g.values[j * w + w - 1] + datum),
        south: g.values.slice(0, w).map(z => z + datum),
        north: g.values.slice((h - 1) * w).map(z => z + datum),
    };
}
export function elevationSeams(edges, { includeDifferences = false } = {}) {
    const result = [];
    const close = (a, b) => Math.abs(a - b) < 1e-7;
    const evalEdge = (row, start, spacing, t) => {
        const u = Math.max(0, Math.min(row.length - 1, (t - start) / spacing)),
            i = Math.floor(u);
        return row[i] + (row[Math.min(row.length - 1, i + 1)] - row[i]) * (u - i);
    };
    for (let i = 0; i < edges.length; i++)
        for (let j = i + 1; j < edges.length; j++) {
            let a = edges[i],
                b = edges[j],
                vertical = false;
            if (close(a.x + a.width, b.x)) vertical = true;
            else if (close(b.x + b.width, a.x)) {
                [a, b] = [b, a];
                vertical = true;
            } else if (close(b.y + b.height, a.y)) [a, b] = [b, a];
            else if (!close(a.y + a.height, b.y)) continue;
            const as = vertical ? a.y : a.x,
                bs = vertical ? b.y : b.x;
            const ar = vertical ? a.east : a.north,
                br = vertical ? b.west : b.south;
            const lo = Math.max(as, bs),
                hi = Math.min(as + (ar.length - 1) * a.spacing, bs + (br.length - 1) * b.spacing);
            if (hi <= lo) continue;
            const positions = new Set([lo, hi]);
            for (const [r, start, step] of [
                [ar, as, a.spacing],
                [br, bs, b.spacing],
            ])
                for (let k = 0; k < r.length; k++) {
                    const t = start + k * step;
                    if (t >= lo && t <= hi) positions.add(t);
                }
            let maxDifference = 0;
            const differences = includeDifferences ? [] : null;
            for (const t of positions) {
                const d = Math.abs(evalEdge(ar, as, a.spacing, t) - evalEdge(br, bs, b.spacing, t));
                maxDifference = Math.max(maxDifference, d);
                if (differences) differences.push(d);
            }
            result.push({ areaIds: [a.areaId, b.areaId], samples: positions.size, maxDifference, ...(differences ? { differences } : {}) });
        }
    return result;
}

export function reviewElevationSeams(before, after) {
    const old = elevationSeams(before, { includeDifferences: true }),
        next = elevationSeams(after, { includeDifferences: true });
    return next.map(({ differences, ...s }, i) => {
        check(differences.length === old[i].differences.length, 'Inconsistent seam sample positions');
        const worsenedSamples = differences.filter((v, k) => v > old[i].differences[k] + tolerance).length;
        return { ...s, beforeMaxDifference: old[i].maxDifference, worsenedSamples, worsened: worsenedSamples > 0 };
    });
}

// Existing save fields are changed only by exact, independently reconstructed
// moves. Original GIT objects use the editor's established moved override.
export function elevationSavePlacements(saved, moves) {
    const patch = {};
    for (const move of moves) {
        if (move.collection === 'original') {
            check(typeof move.key === 'string' && move.key.length > 0, 'Missing original placement identity');
            patch.originals ??= copy(saved.originals ?? {});
            patch.originals.moved ??= {};
            const old = Object.hasOwn(patch.originals.moved, move.key) ? patch.originals.moved[move.key] : null;
            // Effective XY and bearing are supplied by the verified feature below.
            check(old === null || old.z === undefined || old.z === move.beforeZ, 'Original move Z mismatch');
            Object.defineProperty(patch.originals.moved, move.key, {
                enumerable: true,
                configurable: true,
                writable: true,
                value: { ...old, x: move.x, y: move.y, bearing: move.bearing, z: move.afterZ },
            });
        } else {
            const field = move.collection === 'object' ? 'objects' : 'things';
            patch[field] ??= copy(saved[field] ?? []);
            const p = patch[field][move.index];
            check(p && p.z === move.beforeZ && p.x === move.x && p.y === move.y, 'Editable placement source mismatch: ' + move.id);
            p.z = move.afterZ;
        }
    }
    return patch;
}

export function elevationReviewEntries(doc, input) {
    const affected = elevationEntries(doc, input),
        ids = new Set(affected.map(e => e.areaId));
    const near = (a, b) => Math.abs(a - b) <= 1e-7;
    const neighbors = doc.region.areaIndex.filter(
        e =>
            e.availability === 'loaded' &&
            !ids.has(e.areaId) &&
            affected.some(a => {
                const p = e.placement,
                    q = a.placement;
                return (
                    ((near(p.x + e.width, q.x) || near(q.x + a.width, p.x)) &&
                        Math.min(p.y + e.height, q.y + a.height) > Math.max(p.y, q.y)) ||
                    ((near(p.y + e.height, q.y) || near(q.y + a.height, p.y)) &&
                        Math.min(p.x + e.width, q.x + a.width) > Math.max(p.x, q.x))
                );
            }),
    );
    return { affected, neighbors };
}

// Full detail validation is streamed by caller. Only summaries and edge
// arrays survive each iteration; no aggregate detail cache is constructed.
const reviewed = new WeakMap();
export function requireElevationReview(doc, input, receipt) {
    const record = receipt && reviewed.get(receipt);
    check(
        record?.doc === doc && record.input === JSON.stringify(input),
        'Review full original elevation detail before applying or reopening',
    );
}
export async function reviewElevationImport(doc, input, loadArea, { current = () => true, onProgress = () => {} } = {}) {
    validateElevationImport(doc, input);
    const serialized = JSON.stringify(input);
    const sampler = compileElevationSampler(input);
    const { affected, neighbors } = elevationReviewEntries(doc, input);
    const ids = new Set(affected.map(e => e.areaId));
    const oldEdges = [],
        newEdges = [],
        areas = [],
        uncompared = [];
    const entries = [...affected, ...neighbors];
    let edgeSamples = 0,
        terrainSamples = 0;
    for (let i = 0; i < entries.length; i++) {
        check(current(), 'Stale elevation review');
        const e = entries[i],
            datum = resolvedElevationDatum(e, input);
        if (datum === null) {
            uncompared.push(e.areaId);
            continue;
        }
        onProgress(e.areaId, i + 1, entries.length);
        const original = await loadArea(e.areaId);
        check(current(), 'Stale elevation review');
        check(
            original?.id === e.areaId && original.extensions?.proceduralDetail?.level !== 'overview',
            'Original detail required: ' + e.areaId,
        );
        const source = doc.areas.find(a => a.id === e.areaId);
        check(
            source?.source?.sha256 === original.source?.sha256 &&
                (original.extensions?.regionSource?.convertedSha256 === undefined ||
                    original.extensions.regionSource.convertedSha256 === doc.region.sourceHashes[e.areaId]),
            'Original elevation detail source mismatch: ' + e.areaId,
        );
        if (ids.has(e.areaId)) {
            terrainSamples += original.elevation.width * original.elevation.height;
            check(terrainSamples <= MAX_ELEVATION_REVIEW_SAMPLES, 'Elevation review exceeds terrain sample budget');
        }
        const result = ids.has(e.areaId) ? importElevationArea(original, e, input, { sampler }) : null;
        if (result) areas.push(result.summary);
        edgeSamples += 2 * (original.elevation.width + original.elevation.height);
        check(edgeSamples <= 2000000, 'Elevation seam review exceeds edge memory limit');
        oldEdges.push(elevationEdges(original, e, datum));
        newEdges.push(result ? elevationEdges(result.area, e, datum) : oldEdges.at(-1));
    }
    const seams = reviewElevationSeams(oldEdges, newEdges).filter(s => s.areaIds.some(id => ids.has(id)));
    check(!seams.some(s => s.worsened), 'Elevation import would worsen a physical area seam; review calibration or nodata coverage');
    check(current() && JSON.stringify(input) === serialized, 'Elevation source changed during review');
    const receipt = {
        source: input.source,
        areas,
        seams,
        uncompared,
        changedSamples: areas.reduce((n, a) => n + a.changedSamples, 0),
        movedPlacements: areas.reduce((n, a) => n + a.movedPlacements, 0),
        waterAreas: areas.filter(a => a.waterReview).map(a => a.areaId),
    };
    reviewed.set(receipt, { doc, input: serialized });
    return receipt;
}

// Display only. Full loaded detail is never substituted by approximate data
// in generation or writeback. The original document remains immutable.
export function elevationDisplay(doc, input, { before = false, approximate = false } = {}) {
    const ids = new Set(elevationEntries(doc, input).map(e => e.areaId));
    const index = doc.region.areaIndex.map(e => {
        if (!ids.has(e.areaId) || e.placement.z !== null) return e;
        return {
            ...e,
            placement: { ...e.placement, z: resolvedElevationDatum(e, input) },
            frame: { ...e.frame, source: 'elevation-import.explicit-offset', confidence: 'provisional' },
        };
    });
    const byId = new Map(doc.region.areaIndex.map(e => [e.areaId, e]));
    const sampler = before ? null : compileElevationSampler(input);
    const areas = before
        ? doc.areas
        : doc.areas.map(a =>
              ids.has(a.id)
                  ? importElevationArea(a, byId.get(a.id), input, {
                        sampler,
                        approximate: approximate || a.extensions?.proceduralDetail?.level === 'overview',
                    }).area
                  : a,
          );
    let min = Infinity,
        max = -Infinity;
    const datumById = new Map(index.map(e => [e.areaId, e.placement.z]));
    for (const a of areas) {
        const z = datumById.get(a.id);
        if (z === null) continue;
        for (const v of a.elevation.values) {
            min = Math.min(min, v + z);
            max = Math.max(max, v + z);
        }
    }
    return { ...doc, areas, region: { ...doc.region, areaIndex: index, physicalElevationRange: min === Infinity ? null : { min, max } } };
}
