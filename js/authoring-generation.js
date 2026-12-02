// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Sparse, native single-area generation. All planning is read-only; the returned
// closure is committed inside CanvasDocument's ordinary undo/patch boundary.
import { SPACING, WET_DEPTH } from './area.js';
import { roadSamples, sampleCurve } from './paint-curve.js';
import { visitPaintSamples } from './tools.js';
import { appendPaintRun, validRunBlend } from './paint-ownership.js';
import { isTerrainKind, isWaterKind, validPaintMaterial } from './draw-tools.js';
import { terrainSamples, lakeDepthPlan, coastDepths, MAX_FEATURE_SAMPLES } from './terrain-paint.js';

export const ROAD_MATERIAL = 'floorCobble';
const MAX_SAMPLES = MAX_FEATURE_SAMPLES;
const MAX_BODIES = 512;
const MAX_FLOOD_WORK = 32000000;
const fail = message => {
    throw new Error(message);
};
const validHeight = h => Number.isFinite(h) && h >= -1000 && h <= 1000 && Math.fround(h) === h;
const validMaterial = (a, m) => Number.isInteger(m) && m >= 0 && m < a.palette.length;
const sameBody = (a, b) => a.i === b.i && a.j === b.j && a.level === b.level && JSON.stringify(a.bounds) === JSON.stringify(b.bounds);

// Existing legacy roads and generated roads both use ordinary paint ownership
// runs. Generated streams additionally own sparse height samples.
export function intersectsGeneration(curve, samples) {
    if (!curve.generation) return false;
    if (isWaterKind(curve.generation.kind) && curve.generation.heights.some(([k]) => samples.has(k))) return true;
    return (curve.runs ?? []).some(([start, count]) => {
        for (let k = start; k < start + count; k++) if (samples.has(k)) return true;
        return false;
    });
}
function overlapsPaint(curve, samples) {
    return (curve.runs ?? []).some(([start, count]) => {
        if (!Number.isInteger(start) || !Number.isInteger(count) || count < 1 || count > 300000)
            fail('Invalid saved paint footprint; repair the area before generation.');
        for (let k = start; k < start + count; k++) if (samples.has(k)) return true;
        return false;
    });
}

// Restore only still-owned values. An ordinary brush relinquishes road paint
// via protectPaintCurves, including an identical-colour stroke.
function oldPaint(a, old) {
    const previous = new Map();
    if (!old?.generation) return previous;
    if (!Array.isArray(old.runs)) fail('Invalid generated paint record.');
    let end = 0;
    for (const [start, count, under, owned = a.palette.indexOf(old.texture), ub = 0, ob = 0] of old.runs) {
        if (
            !Number.isInteger(start) ||
            !Number.isInteger(count) ||
            start < end ||
            count < 1 ||
            start + count > a.materials.length ||
            previous.size + count > MAX_SAMPLES ||
            (under !== -1 && !validMaterial(a, under)) ||
            !validMaterial(a, owned) ||
            !validRunBlend(ub, a.palette.length) ||
            !validRunBlend(ob, a.palette.length)
        )
            fail('Invalid generated paint ownership.');
        end = start + count;
        for (let k = start; k < end; k++) {
            const owns = under !== -1 && a.materials[k] === owned && a.blend[k] === ob;
            previous.set(k, { under, ub, owns });
        }
    }
    return previous;
}
function oldStream(a, old) {
    const previous = new Map();
    if (!old?.generation) return previous;
    const g = old.generation;
    if (
        !isWaterKind(g.kind) ||
        !Array.isArray(g.heights) ||
        g.heights.length > MAX_SAMPLES ||
        !Array.isArray(g.water) ||
        g.water.length > MAX_BODIES
    )
        fail('Invalid generated water bed ownership.');
    let last = -1;
    for (const [k, under, owned, retained = true] of g.heights) {
        if (
            !Number.isInteger(k) ||
            k < 0 ||
            k <= last ||
            k >= a.heights.length ||
            !validHeight(under) ||
            !validHeight(owned) ||
            typeof retained !== 'boolean'
        )
            fail('Invalid generated water bed height ownership.');
        previous.set(k, { under, owns: retained && a.heights[k] === owned });
        last = k;
    }
    const actual = a.water.filter(b => b.authoringCurveId === old.id);
    if (actual.length !== g.water.length || actual.some((b, i) => !sameBody(b, g.water[i])))
        fail('Water ownership changed; restore its saved water before moving or deleting the bed.');
    return previous;
}

// Manual semantic height edits permanently relinquish their exact changed
// samples, even if another manual edit later returns to the generated value.
// Compare-and-restore also protects changed heights from older/local callers.
export function relinquishGeneratedHeights(a, before) {
    let changed = false;
    const curves = a.paintCurves.map(curve => {
        if (!isWaterKind(curve.generation?.kind)) return curve;
        let released = false;
        const heights = curve.generation.heights.map(sample => {
            const [k, under, owned, retained = true] = sample;
            if (!retained || before[k] === a.heights[k]) return sample;
            released = true;
            return [k, under, owned, false];
        });
        if (!released) return curve;
        changed = true;
        return { ...curve, generation: { ...curve.generation, heights } };
    });
    if (changed) a.paintCurves = curves;
}

// Dry beds lower relative to existing local ground. Wet beds have one explicit
// source plane, never inferred sample-by-sample from the terrain. Rectangles
// are a bounded native representation of the wet footprint, not a flow solver.
function streamDepths(a, record, ground) {
    const radius = record.profile.width / 2,
        depth = record.profile.height;
    if (radius < SPACING || depth < 0.25 || depth > 10)
        fail('Streams need width at least 1.25 m and depth 0.25–10 m on the native sample grid.');
    const points = sampleCurve(record.anchors, SPACING / 2, a);
    if (points.length * ((2 * radius) / SPACING + 3) ** 2 > 4000000) fail('Stream too large; shorten or narrow this section.');
    const nearest = new Map();
    for (const p of points) {
        const center = ground.heightAt(p.x, p.y);
        if (!Number.isFinite(center)) fail('Invalid stream ground height.');
        visitPaintSamples(a, p.x, p.y, radius, k => {
            const d = Math.hypot((k % a.nx) * SPACING - p.x, Math.floor(k / a.nx) * SPACING - p.y);
            if (!nearest.has(k) || d < nearest.get(k).d) nearest.set(k, { d, center });
        });
        if (nearest.size > MAX_SAMPLES) fail('Stream footprint too large; use a shorter section.');
    }
    return new Map([...nearest].map(([k, { d }]) => [k, depth * Math.max(0, 1 - (d / radius) ** 2)]));
}
function boundedBodies(a, levels) {
    const bodies = [],
        active = new Map();
    for (let j = 0; j < a.ny; j++) {
        const next = new Map();
        for (let i = 0; i < a.nx; ) {
            const level = levels.get(j * a.nx + i);
            if (level === undefined) {
                i++;
                continue;
            }
            const start = i++;
            while (i < a.nx && levels.get(j * a.nx + i) === level) i++;
            const key = start + ':' + (i - 1) + ':' + level;
            const body = active.get(key) ?? { i: start, j, level, bounds: [start, j, i - 1, j] };
            body.bounds[3] = j;
            if (!active.has(key)) bodies.push(body);
            next.set(key, body);
        }
        active.clear();
        for (const [key, body] of next) active.set(key, body);
        if (bodies.length > MAX_BODIES) fail('Water needs too many bounded patches; simplify the outline.');
    }
    return bodies;
}
function waterFootprint(a, record, ground) {
    const p = record.profile;
    if (!Number.isFinite(p.height) || p.height < 0.25 || p.height > 10) fail('Bed depth must be 0.25–10 m.');
    const lake = record.featureKind === 'lake' ? lakeDepthPlan(a, record) : null;
    const depths = lake?.depths ?? (record.featureKind === 'coastline' ? coastDepths(a, record) : streamDepths(a, record, ground));
    const wet = p.waterMode === 'source';
    const level = wet ? Math.fround(p.waterLevel) : null;
    if (wet && !validHeight(level)) fail('Invalid explicit water source level.');
    const beds = new Map(),
        levels = new Map();
    for (const k of [...depths.keys()].sort((a, b) => a - b)) {
        const under = ground.heights[k],
            depth = depths.get(k);
        const owned = Math.fround(Math.min(under, (wet ? level : under) - depth));
        if (!validHeight(under) || !validHeight(owned)) fail('Bed exceeds native height limits.');
        beds.set(k, [under, owned]);
        if (wet && level - owned >= WET_DEPTH + 0.0001) levels.set(k, level);
    }
    if (wet && !levels.size) fail('Configured source has no wet samples; choose a valid level and depth.');
    if (wet) {
        // A bounded patch must not act as a hidden dam. Reject an open spill
        // into lower ground (including area edges); leave those courses dry.
        for (const [k, [, owned]] of beds) {
            if (owned >= level) continue;
            const i = k % a.nx,
                j = Math.floor(k / a.nx);
            if (i === 0 || j === 0 || i === a.nx - 1 || j === a.ny - 1)
                fail('Source reaches an area edge; use a dry bed until cross-area flow is supported.');
            for (const n of [k - 1, k + 1, k - a.nx, k + a.nx])
                if (!beds.has(n) && ground.heights[n] < level)
                    fail('Explicit source would spill outside the bed; lower the source or use a dry bed.');
        }
    }
    return { beds, bodies: boundedBodies(a, levels), profileReach: lake?.reach };
}

function checkOtherFeatures(a, old, covered) {
    for (const curve of a.paintCurves) {
        if (curve === old) continue;
        if (intersectsGeneration(curve, covered) || overlapsPaint(curve, covered))
            fail(
                'Generated feature crosses another saved paint or bed feature (' +
                    curve.id +
                    '). End the section before the crossing; bridges and overlapping ownership are not supported.',
            );
    }
    for (const k of covered) if (a.chasm?.[k]) fail('Generated feature crosses a chasm; choose another course.');
}

// For preflight only, use the real Area flood routine on a transient height
// buffer. Never commit a whole-grid replacement or persist this buffer.
function checkWater(a, shadow, independent, covered) {
    if (independent.length * a.heights.length > MAX_FLOOD_WORK)
        fail('Too many existing water bodies for safe generation; reduce the area water complexity.');
    for (const body of independent) {
        const before = a.flood(body),
            after = shadow.flood(body);
        for (let k = 0; k < before.length; k++) {
            if (before[k] !== after[k] || (covered.has(k) && before[k]))
                fail('Feature intersects or changes existing water. Choose a dry, separate course; junctions and dams are not supported.');
        }
    }
}

// Plan material writes independently of bed heights, sharing the road ownership
// format. A relinquished sample stays protected even after a same-colour stroke.
function paintPlan(a, previous, covered, texture) {
    if (texture !== null && (!validPaintMaterial(texture) || !a.canPaint(texture))) fail('Invalid paint texture or no free palette entry.');
    const index = texture === null ? -1 : a.palette.includes(texture) ? a.palette.indexOf(texture) : a.palette.length;
    const writes = [],
        runs = [],
        paintSamples = new Set();
    for (const [k, p] of previous) if (!covered.has(k) && p.owns) writes.push([k, p.under, p.ub]);
    for (const k of [...covered].sort((a, b) => a - b)) {
        const p = previous.get(k);
        const under = p ? (p.owns ? p.under : -1) : a.materials[k];
        const ub = p ? (p.owns ? p.ub : 0) : a.blend[k];
        if ((under !== -1 && !validMaterial(a, under)) || !validRunBlend(ub, a.palette.length)) fail('Invalid current paint underlay.');
        appendPaintRun(runs, k, under, index, ub, 0, true);
        if (under !== -1) {
            writes.push([k, index, 0]);
            paintSamples.add(k);
        }
    }
    return {
        runs,
        paintSamples,
        apply() {
            if (texture !== null) a.materialIndex(texture);
            for (const [k, m, b] of writes) {
                a.materials[k] = m;
                a.blend[k] = b;
            }
        },
    };
}

export function prepareAuthoringGeneration(a, old, record) {
    const kind = record?.featureKind ?? old?.featureKind;
    if (!(kind === 'road' || isWaterKind(kind) || isTerrainKind(kind)) || a.canvas || a.enclosed())
        fail('Generation requires an outdoor single area.');
    if (old?.generation && (old.generation.kind !== kind || old.generation.version !== 1))
        fail('Unsupported generated feature ownership version.');
    if (record && record.anchors.every(p => p.x === record.anchors[0].x && p.y === record.anchors[0].y))
        fail('Generation needs a nonzero-length course; place distinct anchors.');
    if (record && (kind === 'road' || kind === 'stream') && record.profile.side !== 'both')
        fail('Road and stream generation supports both sides of the centreline only.');
    if (kind === 'road' || isTerrainKind(kind)) {
        const previous = oldPaint(a, old);
        const covered = record
            ? kind === 'road'
                ? roadSamples(a, record.anchors, record.profile.width / 2, 1)
                : terrainSamples(a, record)
            : new Set();
        if (record && (!covered.size || covered.size > MAX_SAMPLES))
            fail('Paint footprint is empty or too large; use a wider or shorter section.');
        checkOtherFeatures(a, old, new Set([...previous.keys(), ...covered]));
        if (record) checkWater(a, a, a.water, covered);
        const texture = record ? (kind === 'road' ? ROAD_MATERIAL : record.profile.paintMaterial) : null;
        if (record && texture === null) fail('Select a paint material.');
        const paint = paintPlan(a, previous, covered, texture);
        return {
            record: record && { ...record, texture, runs: paint.runs, generation: { version: 1, kind } },
            paintSamples: paint.paintSamples,
            apply: paint.apply,
        };
    }
    const previous = oldStream(a, old);
    const independent = a.water.filter(b => !old?.generation || b.authoringCurveId !== old.id);
    if (record && independent.some(b => b.authoringCurveId === record.id)) fail('Duplicate generated water identity.');
    const shadow = Object.create(a);
    shadow.heights = a.heights.slice();
    const writes = new Map();
    for (const [k, p] of previous)
        if (p.owns) {
            shadow.heights[k] = p.under;
            writes.set(k, p.under);
        }
    const { beds, bodies, profileReach } = record ? waterFootprint(a, record, shadow) : { beds: new Map(), bodies: [] };
    const covered = new Set(beds.keys());
    const previousPaint = oldPaint(a, old);
    checkOtherFeatures(a, old, new Set([...previous.keys(), ...previousPaint.keys(), ...covered]));
    for (const [k, [, owned]] of beds) {
        if (previous.has(k) && !previous.get(k).owns)
            fail(
                'Manual terrain edits intersect the new water bed. Move the course away or delete it first; manual heights are preserved.',
            );
        shadow.heights[k] = owned;
        writes.set(k, owned);
    }
    checkWater(a, shadow, independent, covered);
    if ((independent.length + bodies.length) * a.heights.length > MAX_FLOOD_WORK)
        fail('Water patches exceed the area flood budget; shorten or simplify this section.');
    // Native water IDs belong to the actual source records. Generation.water
    // remains the geometry-only ownership descriptor, compatible with legacy
    // generated features. Keep a surviving patch's ID when its seed and bounds
    // match, including level-only edits; allocate above all existing IDs for
    // new patches without mutating the map during preparation.
    const prior = old ? a.water.filter(b => b.authoringCurveId === old.id) : [];
    const key = b => JSON.stringify([b.i, b.j, b.bounds]);
    const priorIds = new Map(prior.filter(b => Number.isInteger(b.id) && b.id > 0).map(b => [key(b), b.id]));
    const used = new Set(independent.map(b => b.id));
    let next = a.newWaterId();
    const water = bodies.map(b => {
        let id = priorIds.get(key(b));
        if (id === undefined || used.has(id)) id = next++;
        used.add(id);
        return { ...b, bounds: [...b.bounds], authoringCurveId: record.id, id };
    });
    const texture = record?.profile.bedMaterial ?? null;
    const paint = paintPlan(a, previousPaint, texture === null ? new Set() : covered, texture);
    return {
        paintSamples: paint.paintSamples,
        profileReach,
        record: record && {
            ...record,
            ...(texture !== null ? { texture } : {}),
            runs: paint.runs,
            generation: { version: 1, kind, heights: [...beds].map(([k, [under, owned]]) => [k, under, owned]), water: bodies },
        },
        apply() {
            paint.apply();
            for (const [k, h] of writes) a.heights[k] = h;
            a.water = [...independent, ...water];
        },
    };
}
