// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Pure regional-to-native water adapter. The generator owns hydrology; this
// module only translates explicitly covered native-local sample surfaces into
// the same bounded water bodies read by Area.flood and the engine.
import { sampleRoute } from './route-spline.js';

const EPS = 1e-7;
// Converter's saved-area water list limit; work is independently bounded.
const MAX_BODIES = 65535;
const MAX_FLOOD_WORK = 32000000;
const MAX_COVERAGE_WORK = 32000000;
const check = (ok, message) => {
    if (!ok) throw new Error(message);
};
export const waterKind = kind => ['river', 'stream', 'lake', 'coastline'].includes(kind);
export const bedRaster = kind => ['water-bed-coverage', 'river-bed-coverage', 'stream-bed-coverage', 'bed-coverage'].includes(kind);
export const levelRaster = kind => ['water', 'water-level', 'water-surface'].includes(kind);

export function validGeneratedRaster(raster, route, nx, ny) {
    check(
        route &&
            route.layerId === raster.layerId &&
            raster.width === nx &&
            raster.height === ny &&
            raster.spacing === 0.625 &&
            raster.origin?.[0] === 0 &&
            raster.origin?.[1] === 0 &&
            Array.isArray(raster.values) &&
            raster.values.length === nx * ny &&
            raster.provenance?.owner === 'procedural-generation' &&
            [1, 2].includes(raster.provenance.revision) &&
            raster.provenance.parentRouteId === route.id,
        'Generated raster does not match authoritative route/grid: ' + raster.id,
    );
    if (route.kind === 'road') {
        check(
            raster.kind === 'road-coverage' && raster.id === 'generated:road:' + route.id,
            'Unexpected generated road raster identity: ' + raster.id,
        );
    } else {
        check(
            waterKind(route.kind) && (bedRaster(raster.kind) || levelRaster(raster.kind)) && raster.id.startsWith('generated:'),
            'Unsupported generated water raster: ' + raster.id,
        );
        // v1 water is already local. Typed levels must not declare a different frame.
        const frame = raster.provenance.frame ?? raster.provenance.verticalFrame ?? raster.frame;
        check(
            frame === undefined || ['native-local', 'area-local', 'local'].includes(frame),
            'Generated water raster must use native-local levels: ' + raster.id,
        );
    }
}

// Compatibility for v1 river output: it contains water levels only. Recreate
// the generator's exact constant-radius coverage, NOT the bed elevation or
// water levels. Report sample counts must independently agree. Sectioned
// variable widths and polygon footprints require a typed bed mask.
export function legacyRiverCoverage(route, entry, nx, ny) {
    check(
        route.kind === 'river' && Number.isFinite(route.width) && route.width > 0 && route.width <= 100,
        'Explicit water bed coverage required for ' + route.id,
    );
    check(
        !route.properties?.sections?.some(s => (s.properties.width ?? route.width) !== route.width),
        'Section-varying water needs explicit bed coverage: ' + route.id,
    );
    const points = sampleRoute(route),
        radius = route.width / 2;
    const mask = new Uint8Array(nx * ny);
    let work = 0;
    const clamp = (v, max) => Math.max(0, Math.min(max, v));
    const x0 = entry.placement.x,
        y0 = entry.placement.y;
    for (let n = 1; n < points.length; n++) {
        const p = points[n - 1],
            q = points[n],
            dx = q[0] - p[0],
            dy = q[1] - p[1],
            length = Math.hypot(dx, dy);
        check(Number.isFinite(length) && length > EPS, 'Invalid legacy river segment');
        const i0 = clamp(Math.ceil((Math.min(p[0], q[0]) - radius - x0 - EPS) / 0.625), nx - 1);
        const i1 = clamp(Math.floor((Math.max(p[0], q[0]) + radius - x0 + EPS) / 0.625), nx - 1);
        const j0 = clamp(Math.ceil((Math.min(p[1], q[1]) - radius - y0 - EPS) / 0.625), ny - 1);
        const j1 = clamp(Math.floor((Math.max(p[1], q[1]) + radius - y0 + EPS) / 0.625), ny - 1);
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                check(++work <= MAX_COVERAGE_WORK, 'Legacy river coverage exceeds work limit');
                const x = x0 + i * 0.625,
                    y = y0 + j * 0.625;
                const t = clamp(((x - p[0]) * (dx / length) + (y - p[1]) * (dy / length)) / length, 1);
                if (Math.hypot(x - (p[0] + t * dx), y - (p[1] + t * dy)) <= radius + EPS) mask[j * nx + i] = 1;
            }
    }
    return mask;
}

export function waterFootprint(route, rasters, entry, nx, ny, reportSamples) {
    const masks = rasters.filter(r => bedRaster(r.kind)),
        levels = rasters.filter(r => levelRaster(r.kind));
    check(masks.length <= 1 && levels.length === 1, 'Expected one water level raster and at most one bed mask: ' + route.id);
    const surface = levels[0].values;
    const wetCount = surface.reduce((n, v) => n + (v !== null ? 1 : 0), 0);
    const mask = masks.length
        ? Uint8Array.from(masks[0].values, v => {
              check(v === null || v === 0 || v === 1, 'Non-binary water bed coverage: ' + route.id);
              return v === 1 ? 1 : 0;
          })
        : wetCount === reportSamples
          ? Uint8Array.from(surface, v => (v === null ? 0 : 1))
          : legacyRiverCoverage(route, entry, nx, ny);
    const count = mask.reduce((a, b) => a + b, 0);
    check(count > 0 && count === reportSamples, 'Water bed coverage disagrees with generation report: ' + route.id);
    for (let k = 0; k < mask.length; k++)
        check(
            surface[k] === null || (mask[k] && Number.isFinite(surface[k]) && Number.isFinite(Math.fround(surface[k]))),
            'Water surface outside covered bed or invalid level: ' + route.id + ':' + k,
        );
    return { route, mask, surface, count };
}

// Sparse four-connected flood with generation-stamped visitation. Charge
// actual visited candidates, not whole-grid scans for tiny bounded patches.
// A single shared scratch grid avoids O(bodies * samples) initialization.
function sparseFlood(nx, ny, chasm) {
    const seen = new Uint32Array(nx * ny);
    let generation = 0,
        work = 0;
    const spend = () => check(++work <= MAX_FLOOD_WORK, 'Water exceeds sparse flood verification budget');
    return (body, heights, visit) => {
        generation++;
        const [i0, j0, i1, j1] = body.bounds ?? [0, 0, nx - 1, ny - 1];
        const stack = [body.j * nx + body.i];
        while (stack.length) {
            const k = stack.pop();
            if (seen[k] === generation) continue;
            seen[k] = generation;
            spend();
            const x = k % nx,
                y = Math.floor(k / nx);
            if (x < i0 || x > i1 || y < j0 || y > j1 || heights[k] >= body.level || chasm?.[k]) continue;
            visit(k);
            if (x > i0) stack.push(k - 1);
            if (x < i1) stack.push(k + 1);
            if (y > j0) stack.push(k - nx);
            if (y < j1) stack.push(k + nx);
        }
    };
}

function validateBody(b, nx, ny) {
    check(
        b &&
            Number.isInteger(b.i) &&
            Number.isInteger(b.j) &&
            b.i >= 0 &&
            b.i < nx &&
            b.j >= 0 &&
            b.j < ny &&
            Number.isFinite(b.level) &&
            Number.isFinite(Math.fround(b.level)),
        'Invalid existing water body',
    );
    const bounds = b.bounds ?? [0, 0, nx - 1, ny - 1];
    check(
        Array.isArray(bounds) &&
            bounds.length === 4 &&
            bounds.every(Number.isInteger) &&
            bounds[0] >= 0 &&
            bounds[1] >= 0 &&
            bounds[2] < nx &&
            bounds[3] < ny &&
            bounds[0] <= bounds[2] &&
            bounds[1] <= bounds[3],
        'Invalid existing water bounds',
    );
}

// Exact equal-float32 rectangular runs, merged vertically only when the row
// run and level are identical. No tolerance-based flattening of sloping flow.
function rectangles(surface, nx, ny) {
    const bodies = [],
        active = new Map();
    for (let j = 0; j < ny; j++) {
        const next = new Map();
        for (let i = 0; i < nx; ) {
            const raw = surface[j * nx + i];
            if (raw === null) {
                i++;
                continue;
            }
            const start = i++,
                level = Math.fround(raw);
            while (i < nx && surface[j * nx + i] !== null && Math.fround(surface[j * nx + i]) === level) i++;
            const key = JSON.stringify([start, i - 1, level]);
            const body = active.get(key) ?? { i: start, j, level, bounds: [start, j, i - 1, j] };
            body.bounds[3] = j;
            if (!active.has(key)) bodies.push(body);
            next.set(key, body);
            check(bodies.length <= MAX_BODIES, 'Water requires too many native bounded bodies; shorten or simplify the course');
        }
        active.clear();
        for (const [key, body] of next) active.set(key, body);
    }
    return bodies;
}

/**
 * Pure reusable adapter for verified native sources (including future import
 * bridges). All heights and levels are native-local, never physical Z.
 * sourceBodies are the immutable source's raw native water records; footprints
 * are waterFootprint() results. covered includes ALL generated road/bed samples.
 * Returns original body objects unchanged plus deterministic owned native bodies.
 */
export function prepareNativeWater({
    regionId,
    areaId,
    sourceSha256,
    datum,
    nx,
    ny,
    baseHeights,
    heights,
    chasm,
    sourceBodies,
    footprints,
    covered,
}) {
    const count = nx * ny;
    check(
        Number.isSafeInteger(nx) &&
            Number.isSafeInteger(ny) &&
            nx > 0 &&
            ny > 0 &&
            count <= 1048576 &&
            baseHeights.length === count &&
            heights.length === count &&
            covered.length === count &&
            (!chasm || chasm.length === count) &&
            Number.isFinite(datum),
        'Invalid native water frame/grid',
    );
    check(Array.isArray(sourceBodies) && Array.isArray(footprints), 'Missing native water bodies or footprints');
    check(baseHeights.every(Number.isFinite) && heights.every(Number.isFinite), 'Non-finite native water bed heights');
    check(sourceBodies.length <= MAX_BODIES, 'Too many original water bodies');
    const flood = sparseFlood(nx, ny, chasm);
    const ids = new Set();
    let nextId = 1;
    for (const b of sourceBodies) {
        validateBody(b, nx, ny);
        check(!b.proceduralWater, 'Generated water cannot be used as an original source; reset to the immutable source');
        if (b.id !== undefined && b.id !== null) {
            check(Number.isSafeInteger(b.id) && b.id >= 0 && !ids.has(b.id), 'Duplicate or invalid original water ID');
            ids.add(b.id);
            nextId = Math.max(nextId, b.id + 1);
        }
    }
    // Match Area.giveWaterIds on the source BEFORE appending any new bodies.
    // Old records without IDs receive their canonical IDs on reopen anyway.
    const originals = sourceBodies.map(b =>
        Number.isInteger(b.id) ? JSON.parse(JSON.stringify(b)) : { ...JSON.parse(JSON.stringify(b)), id: nextId++ },
    );
    const originalWet = new Uint32Array(count);
    let stamp = 0;
    for (const body of sourceBodies) {
        stamp++;
        let oldCount = 0,
            newCount = 0;
        flood(body, baseHeights, k => {
            check(!covered[k], 'Generated bed or road intersects existing water: ' + areaId + ':' + k);
            originalWet[k] = stamp;
            oldCount++;
        });
        flood(body, heights, k => {
            check(originalWet[k] === stamp, 'Generated bed or road changes existing water: ' + areaId + ':' + k);
            newCount++;
        });
        check(oldCount === newCount, 'Generated bed or road changes existing water: ' + areaId);
    }
    const additions = [],
        summaries = [];
    const wetOwners = new Uint8Array(count);
    const wanted = new Float32Array(count).fill(NaN);
    for (const { route, mask, surface, count: bedCount } of footprints) {
        check(
            route &&
                waterKind(route.kind) &&
                typeof route.id === 'string' &&
                mask.length === count &&
                surface.length === count &&
                mask.every(v => v === 0 || v === 1) &&
                mask.reduce((n, v) => n + v, 0) === bedCount,
            'Invalid native water footprint',
        );
        let wetCount = 0;
        for (let k = 0; k < count; k++) {
            if (mask[k]) {
                check(covered[k] && !wetOwners[k] && !chasm?.[k], 'Overlapping or invalid generated water bed: ' + areaId + ':' + k);
                wetOwners[k] = 1;
            }
            if (surface[k] === null) continue;
            const level = Math.fround(surface[k]);
            check(
                mask[k] && Number.isFinite(level) && level > heights[k] && !chasm?.[k] && Number.isNaN(wanted[k]),
                'Invalid or overlapping generated water surface: ' + areaId + ':' + k,
            );
            wanted[k] = level;
            wetCount++;
        }
        const patches = rectangles(surface, nx, ny);
        for (const body of patches) {
            check(Number.isSafeInteger(nextId), 'Water ID allocation overflow');
            additions.push({
                ...body,
                id: nextId++,
                proceduralWater: {
                    version: 1,
                    regionId,
                    areaId,
                    routeId: route.id,
                    sourceSha256,
                },
            });
        }
        summaries.push({
            routeId: route.id,
            kind: route.kind,
            bedSamples: bedCount,
            wetSamples: wetCount,
            drySamples: bedCount - wetCount,
            bodyCount: patches.length,
            sourceProvenance: JSON.parse(JSON.stringify(route.provenance ?? {})),
        });
    }
    check(sourceBodies.length + additions.length <= MAX_BODIES, 'Too many native water bodies');
    const actual = new Float32Array(count).fill(NaN);
    for (const body of additions)
        flood(body, heights, k => {
            if (!(actual[k] >= body.level)) actual[k] = body.level;
        });
    for (let k = 0; k < count; k++)
        check(Object.is(actual[k], wanted[k]), 'Native water flood cannot reproduce generated surface: ' + areaId + ':' + k);
    return {
        bodies: additions.length ? [...originals, ...additions] : JSON.parse(JSON.stringify(sourceBodies)),
        summary: {
            sourceBodyCount: sourceBodies.length,
            generatedBodyCount: additions.length,
            changed: additions.length > 0,
            generatedSamples: summaries.reduce((n, s) => n + s.wetSamples, 0),
            bedSamples: summaries.reduce((n, s) => n + s.bedSamples, 0),
            routes: summaries,
            policy: 'native-local bounded bodies; original flood preserved; owner metadata retained; regenerate from immutable originals',
        },
    };
}
