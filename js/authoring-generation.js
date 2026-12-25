// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Sparse, native single-area generation. All planning is read-only; the returned
// closure is committed inside CanvasDocument's ordinary undo/patch boundary.
import * as dm from './dmath.js';
import { SPACING, WET_DEPTH } from './area.js';
import { roadSamples, sampleCurve, handles } from './paint-curve.js';
import { visitPaintSamples } from './tools.js';
import { appendPaintRun, validRunBlend } from './paint-ownership.js';
import { DEFAULT_ROAD_MATERIAL, isTerrainKind, isWaterKind, validPaintMaterial } from './draw-tools.js';
import { terrainSamples, lakeDepthPlan, coastDepths, MAX_FEATURE_SAMPLES } from './terrain-paint.js';
import { bermLimits, byRef } from './palisade-catalogue.js';

import { cliffChange, checkCliff } from './cliffs.js';
import { roadLevelPlan, paintKeys, roadHeightsOf } from './roads.js';

export const ROAD_MATERIAL = DEFAULT_ROAD_MATERIAL;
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
    if (Array.isArray(curve.generation.heights) && curve.generation.heights.some(([k]) => samples.has(k))) return true;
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
    if (!old?.generation) return new Map();
    const g = old.generation;
    if (!isWaterKind(g.kind) || !Array.isArray(g.water) || g.water.length > MAX_BODIES)
        fail('Invalid generated water bed ownership.');
    const previous = oldOwnedHeights(a, g.heights);
    const actual = a.water.filter(b => b.authoringCurveId === old.id);
    if (actual.length !== g.water.length || actual.some((b, i) => !sameBody(b, g.water[i])))
        fail('Water ownership changed; restore its saved water before moving or deleting the bed.');
    return previous;
}
function oldOwnedHeights(a, heights) {
    if (!Array.isArray(heights) || heights.length > MAX_SAMPLES) fail('Invalid generated terrain ownership.');
    const previous = new Map();
    let last = -1;
    for (const [k, under, owned, retained = true] of heights) {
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
    return previous;
}

// Manual semantic height edits permanently relinquish their exact changed
// samples, even if another manual edit later returns to the generated value.
// Compare-and-restore also protects changed heights from older/local callers.
export function relinquishGeneratedHeights(a, before, priorCurves) {
    let changed = false;
    const curves = a.paintCurves.map(curve => {
        if (!Array.isArray(curve.generation?.heights) || (priorCurves && !priorCurves.some(c => c.generation === curve.generation))) return curve;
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
    if (points.length * dm.sq((2 * radius) / SPACING + 3) > 4000000) fail('Stream too large; shorten or narrow this section.');
    const nearest = new Map();
    for (const p of points) {
        const center = ground.heightAt(p.x, p.y);
        if (!Number.isFinite(center)) fail('Invalid stream ground height.');
        visitPaintSamples(a, p.x, p.y, radius, k => {
            const d = dm.hypot((k % a.nx) * SPACING - p.x, Math.floor(k / a.nx) * SPACING - p.y);
            if (!nearest.has(k) || d < nearest.get(k).d) nearest.set(k, { d, center });
        });
        if (nearest.size > MAX_SAMPLES) fail('Stream footprint too large; use a shorter section.');
    }
    return new Map([...nearest].map(([k, { d }]) => [k, depth * Math.max(0, 1 - dm.sq(d / radius))]));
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
    // The upstream persisted stack has independent ownership. Nonoverlapping
    // Finux splines remain usable, but neither stack may claim the other's ground.
    for (const curve of a.curves ?? []) {
        if (
            paintKeys(curve).some(k => covered.has(k)) ||
            roadHeightsOf(curve).area?.keys.some(k => covered.has(k)) ||
            (curve.bed ?? []).some(([k]) => covered.has(k))
        )
            fail('Generated feature crosses upstream spline ownership. Choose a separate course.');
    }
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

// Bounded imported patches cannot flood beyond their own rectangle. Charge
// the actual sample window, not the entire map for every small patch.
function floodWindow(a, body) {
    const raw = body.bounds ?? [0, 0, a.nx - 1, a.ny - 1];
    if (!Array.isArray(raw) || raw.length !== 4 || !raw.every(Number.isFinite) ||
        !Number.isInteger(body.i) || !Number.isInteger(body.j))
        fail('Invalid existing water bounds; no water or terrain was changed.');
    const i0 = Math.max(0, Math.ceil(raw[0])), j0 = Math.max(0, Math.ceil(raw[1]));
    const i1 = Math.min(a.nx - 1, Math.floor(raw[2])), j1 = Math.min(a.ny - 1, Math.floor(raw[3]));
    if (body.i < i0 || body.i > i1 || body.j < j0 || body.j > j1) return null;
    return { i0, j0, width: i1 - i0 + 1, height: j1 - j0 + 1 };
}

function floodWork(a, bodies) {
    return bodies.reduce((sum, b) => {
        const w = floodWindow(a, b);
        return sum + (w ? w.width * w.height : 0);
    }, 0);
}

function floodInWindow(a, b, { i0, j0, width, height }) {
    if (width === a.nx && height === a.ny) return a.flood(b);
    const crop = grid => {
        const out = new grid.constructor(width * height);
        for (let y = 0; y < height; y++) {
            const start = (j0 + y) * a.nx + i0;
            out.set(grid.subarray(start, start + width), y * width);
        }
        return out;
    };
    // Same exact seed, elevation and chasm rules as the ordinary flood. The
    // rectangle edge replaces the original bounds in the translated grid.
    const local = { nx: width, ny: height, heights: crop(a.heights), chasm: a.chasm ? crop(a.chasm) : null };
    return a.flood.call(local, { i: b.i - i0, j: b.j - j0, level: b.level });
}

function checkWater(a, shadow, independent, covered) {
    if (floodWork(a, independent) > MAX_FLOOD_WORK)
        fail('Too many existing water bodies for safe generation; reduce the area water complexity.');
    for (const body of independent) {
        const w = floodWindow(a, body);
        if (!w) continue;
        const before = floodInWindow(a, body, w), after = floodInWindow(shadow, body, w);
        for (let k = 0; k < before.length; k++) {
            const world = (w.j0 + Math.floor(k / w.width)) * a.nx + w.i0 + k % w.width;
            if (before[k] !== after[k] || (before[k] && covered.has(world)))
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

// Convert the existing Finux Bezier handles to upstream's offset convention.
// Explicitly materializing automatic handles keeps the preview and bake aligned.
function nativeCourse(record) {
    const closed = !!(record.closed || record.fill);
    const anchors = record.anchors.map((p, i) => {
        const h = handles(record.anchors, i, closed);
        return {
            x: p.x,
            y: p.y,
            in: { x: h.incoming.x - p.x, y: h.incoming.y - p.y },
            out: { x: h.outgoing.x - p.x, y: h.outgoing.y - p.y },
        };
    });
    let seed = 2166136261;
    for (const ch of String(record.id)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
    const p = record.profile;
    return {
        id: seed >>> 0,
        anchors,
        closed,
        featureKind: record.featureKind,
        width: p.width,
        height: p.height,
        side: p.side,
        rough: p.rough ?? 1,
        falloff: p.falloff ?? undefined,
        level: true,
    };
}

function terrainHeightPlan(a, old, record) {
    const previous = new Map(),
        writes = new Map(),
        heights = [];
    const stored = old?.generation?.heights ?? [];
    if (!Array.isArray(stored) || stored.length > MAX_SAMPLES) fail('Invalid terrain height ownership.');
    let last = -1;
    const shadow = Object.create(a);
    shadow.heights = a.heights.slice();
    shadow.band = null;
    shadow.groundAt = (x, y) => shadow.heightAt(x, y);
    for (const [k, under, owned, retained = true] of stored) {
        if (
            !Number.isInteger(k) ||
            k <= last ||
            k < 0 ||
            k >= a.heights.length ||
            !validHeight(under) ||
            !validHeight(owned) ||
            typeof retained !== 'boolean'
        )
            fail('Invalid terrain height ownership.');
        const owns = retained && a.heights[k] === owned;
        previous.set(k, { owns });
        if (owns) {
            shadow.heights[k] = under;
            writes.set(k, under);
        }
        last = k;
    }
    const changes = new Map();
    if (record?.featureKind === 'cliff' && record.profile.cliffGeometry) {
        const c = nativeCourse(record);
        checkCliff(shadow, c);
        for (const [k, delta] of cliffChange({ x0: 0, y0: 0, nx: a.nx, ny: a.ny }, c, { w: a.sizeX, h: a.sizeY }))
            changes.set(k, Math.fround(shadow.heights[k] + delta));
    } else if (record?.featureKind === 'road' && record.profile.levelGround) {
        const c = nativeCourse(record);
        if (c.width < 1 || c.width > 30) fail('Levelled roads need a width of 1–30 m.');
        for (const plan of roadLevelPlan(shadow, c))
            for (const [q, k] of plan.keys.entries()) changes.set(k, plan.value(q, shadow.heights[k]));
    }
    if (changes.size > MAX_SAMPLES) fail('Terrain footprint too large; use a shorter section.');
    for (const [k, owned] of [...changes].sort((a, b) => a[0] - b[0])) {
        const under = shadow.heights[k];
        if (!validHeight(under) || !validHeight(owned)) fail('Terrain exceeds native height limits.');
        if (previous.has(k) && !previous.get(k).owns)
            fail('Manual terrain edits intersect the new relief. Move or delete the course first.');
        if (owned === under) continue;
        heights.push([k, under, owned]);
        writes.set(k, owned);
        shadow.heights[k] = owned;
    }
    return { heights, writes, shadow, covered: new Set([...previous.keys(), ...changes.keys()]) };
}

// Through gates remove only the generated earthwork, never lower or replace
// the builder's ground. Cover the same lattice apron as the rigid gate fit
// and both terminal stake footprints, then ease the bank out along the wall.
function throughBermOpenings(gates, settings, reach) {
    const gridPad = SPACING * Math.SQRT2;
    const terminalPad = Math.max(...settings.variants.map(ref => byRef.get(ref).length_along_wall_m)) + gridPad;
    const shoulder = 2 * SPACING;
    const approaches = gates.map(g => ({ g,
        c: dm.cos(g.bearing), s: dm.sin(g.bearing),
        left: g.spec.terminals[0] - terminalPad, right: g.spec.terminals[1] + terminalPad,
        edge: reach + gridPad + (g.spineCenter ? dm.hypot(g.x - g.spineCenter.x, g.y - g.spineCenter.y) : 0),
        minX: Math.floor(Math.min(...g.bounds.map(p => p.x)) / SPACING) * SPACING,
        maxX: Math.ceil(Math.max(...g.bounds.map(p => p.x)) / SPACING) * SPACING,
        minY: Math.floor(Math.min(...g.bounds.map(p => p.y)) / SPACING) * SPACING,
        maxY: Math.ceil(Math.max(...g.bounds.map(p => p.y)) / SPACING) * SPACING,
    }));
    return (x, y, bank, length, closed) => {
        let fraction = 1;
        for (const h of approaches) {
            const dx = x - h.g.x, dy = y - h.g.y;
            const across = -h.s * dx + h.c * dy, along = h.c * dx + h.s * dy;
            const box = dm.hypot(Math.max(0, h.minX - x, x - h.maxX), Math.max(0, h.minY - y, y - h.maxY));
            // Don't cut a different arm of the same spline simply because it
            // intersects the extrapolated gate corridor away from the apron.
            let station = Math.abs((bank?.station ?? -Infinity) - h.g.marker.distance);
            if (closed && station <= length) station = Math.min(station, length - station);
            const course = bank && Math.abs(across) <= h.edge && station <= h.edge + Math.max(-h.left, h.right) + shoulder;
            const gap = course ? Math.max(0, h.left - along, along - h.right) : Infinity;
            const t = Math.min(1, Math.min(box, gap) / shoulder);
            fraction = Math.min(fraction, t * t * (3 - 2 * t));
        }
        return fraction;
    };
}

/** Plan terrain and optional surface paint without mutating the map. */
export function prepareBarrierBerm(a, old, record, gates = []) {
    const settings = record?.profile.palisade;
    const berm = settings?.berm;
    const previousBerm = old?.generation?.kind === 'palisade' && (old.generation.heights || old.runs?.length);
    if (!berm && !previousBerm) return null;
    const previous = old?.generation?.heights ? oldOwnedHeights(a, old.generation.heights) : new Map();
    const shadow = Object.create(a);
    shadow.heights = a.heights.slice();
    const writes = new Map();
    for (const [k, value] of previous) {
        if (!value.owns) continue;
        writes.set(k, value.under);
        shadow.heights[k] = value.under;
    }
    const covered = new Map();
    const crest = berm ? (berm.crestWidth ?? bermLimits(settings).crest) / 2 : 0;
    let bankAtWall = 1, bankReach = 0, bankLength = 0;
    if (berm) {
        const shoulder = berm.width / 2 - crest;
        const points = sampleCurve(record.anchors, SPACING / 2, a, record.closed === true);
        const winding = record.closed ? Math.sign(points.slice(1).reduce((sum, p, i) =>
            sum + points[i].x * p.y - points[i].y * p.x, 0)) : 1;
        const bias = (berm.bias ?? 0) * winding / 100;
        const flank = side => shoulder * (1 + bias * side);
        const requestedShift = (berm.crestShift ?? 0) * winding / 100;
        // Keep the wall at least one terrain sample inside the toe.
        const shift = requestedShift * Math.max(0, crest + flank(-Math.sign(requestedShift)) - SPACING);
        const wallSlope = flank(-Math.sign(shift));
        const wallT = Math.abs(shift) <= crest ? 0 : (Math.abs(shift) - crest) / wallSlope;
        bankAtWall = 1 - wallT * wallT * (3 - 2 * wallT);
        const toes = [shift + crest + flank(1), shift - crest - flank(-1)];
        const reach = bankReach = Math.max(...toes.map(Math.abs));
        if (points.length * dm.sq((2 * reach) / SPACING + 3) > 4000000)
            fail('Berm is too large; shorten or narrow the section.');
        for (let i = 1; i < points.length; i++) {
            const p = points[i - 1], q = points[i];
            const dx = q.x - p.x, dy = q.y - p.y, length = dm.hypot(dx, dy);
            if (!length) continue;
            const at = bankLength;
            bankLength += length;
            // Check both toes at this chord. Along-line overlap joins the sampled shoulders.
            for (const end of [p, q]) {
                for (const offset of toes) {
                    const x = end.x - dy * offset / length, y = end.y + dx * offset / length;
                    if (x < 0 || x > a.sizeX || y < 0 || y > a.sizeY)
                        fail('The berm toe leaves the area; narrow the berm or move the spline inward.');
                }
            }
            if (!record.closed && ((i === 1 && (p.x - reach < 0 || p.x + reach > a.sizeX || p.y - reach < 0 || p.y + reach > a.sizeY)) ||
                (i === points.length - 1 && (q.x - reach < 0 || q.x + reach > a.sizeX || q.y - reach < 0 || q.y + reach > a.sizeY))))
                fail('The berm toe leaves the area; narrow the berm or move the spline inward.');
            visitPaintSamples(a, (p.x + q.x) / 2, (p.y + q.y) / 2, reach + length / 2, k => {
                const x = (k % a.nx) * SPACING - p.x, y = Math.floor(k / a.nx) * SPACING - p.y;
                const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (length * length)));
                const distance = dm.hypot(x - dx * t, y - dy * t);
                if (distance >= (covered.get(k)?.distance ?? Infinity)) return;
                const across = (dx * y - dy * x) / length;
                const side = distance ? Math.max(-1, Math.min(1, across / distance)) : 0;
                const shifted = shift
                    ? dm.hypot(x - dx * t + dy * shift / length, y - dy * t - dx * shift / length)
                    : distance;
                const shoulderWidth = shift ? flank(Math.sign(across - shift)) : flank(side);
                covered.set(k, { distance, station: at + t * length, fromCrest: shifted, flank: shoulderWidth, top: shadow.heightAt(p.x + dx * t, p.y + dy * t) + berm.height });
            });
        }
        for (const [k, { fromCrest, flank }] of covered) if (fromCrest > crest + flank) covered.delete(k);
    }
    // A short gate approach grows out of each side of the bank locally.
    // The shoulders elsewhere still use the requested slope bias.
    const approaches = new Map();
    const through = gates.filter(g => g.marker.bermMode === 'through');
    const cut = through.length ? throughBermOpenings(through, settings, bankReach) : null;
    for (const gate of gates) {
        if (gate.marker.bermMode === 'through') continue;
        const lift = berm.height * bankAtWall;
        const sill = shadow.heightAt(gate.x, gate.y) + lift;
        const run = 3 * lift + SPACING;
        const reach = crest + run;
        const c = dm.cos(gate.bearing), s = dm.sin(gate.bearing);
        const clear = gate.spec.widthOpen / 2 + SPACING;
        const side = clear + SPACING;
        for (const x of [-side, side]) for (const y of [-reach, reach]) {
            const east = gate.x + c * x - s * y, north = gate.y + s * x + c * y;
            if (east < 0 || east > a.sizeX || north < 0 || north > a.sizeY)
                fail('Gate approach leaves the area; move the gate or lower the berm.');
        }
        visitPaintSamples(a, gate.x, gate.y, dm.hypot(side, reach), k => {
            const x = (k % a.nx) * SPACING - gate.x, y = Math.floor(k / a.nx) * SPACING - gate.y;
            const along = Math.abs(c * x + s * y), across = Math.abs(-s * x + c * y);
            if (along >= side || across >= reach) return;
            const t = Math.max(0, (across - crest) / run);
            const edge = 1 - Math.max(0, along - clear) / SPACING;
            const under = shadow.heights[k];
            const height = under + Math.max(0, sill - under) * (1 - t * t * (3 - 2 * t));
            const previous = approaches.get(k);
            const priority = berm.crestShift ? edge : (height - under) * edge;
            if (!previous || priority > previous.priority) approaches.set(k, { height, edge, priority });
        });
    }
    const affected = new Set([...covered.keys(), ...approaches.keys()]);
    if (affected.size > MAX_SAMPLES) fail('Berm footprint is too large.');
    const heights = [];
    for (const k of [...affected].sort((a, b) => a - b)) {
        const under = shadow.heights[k];
        const bank = covered.get(k);
        let bankHeight = under;
        if (bank) {
            const { fromCrest, flank, top } = bank;
            const t = fromCrest <= crest ? 0 : (fromCrest - crest) / flank;
            bankHeight += Math.max(0, top - under) * (1 - t * t * (3 - 2 * t));
        }
        const approach = approaches.get(k);
        let height = bankHeight;
        if (approach) height = berm.crestShift
            ? bankHeight + (approach.height - bankHeight) * approach.edge
            : Math.max(bankHeight, under + (approach.height - under) * approach.edge);
        if (cut) {
            const x = (k % a.nx) * SPACING, y = Math.floor(k / a.nx) * SPACING;
            height = under + (height - under) * cut(x, y, bank, bankLength, record.closed === true);
        }
        const owned = Math.fround(height);
        if (owned === under) continue;
        if (previous.has(k) && !previous.get(k).owns) fail('The berm crosses a manual terrain edit; move it clear or remove the berm first.');
        if (!validHeight(under) || !validHeight(owned)) fail('Invalid berm elevation.');
        shadow.heights[k] = owned;
        writes.set(k, owned);
        heights.push([k, under, owned]);
    }
    // A retained opening may contain an existing paint/route feature; only
    // actual earthwork writes can steal its ground. Keep legacy On berm checks.
    const changed = cut ? new Set(heights.map(([k]) => k)) : affected;
    checkOtherFeatures(a, old, changed);
    checkWater(a, shadow, a.water, changed);
    const texture = berm?.mode === 'fresh' ? 'dirtBrown' : null;
    const priorPaint = previousBerm ? oldPaint(a, old) : new Map();
    const paint = paintPlan(a, priorPaint, texture ? new Set(heights.map(([k]) => k)) : new Set(), texture);
    return {
        shadow, heights, texture, runs: paint.runs,
        apply() {
            for (const [k, h] of writes) a.heights[k] = h;
            paint.apply();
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
        const texture = record
            ? (kind === 'road' ? record.profile.paintMaterial ?? DEFAULT_ROAD_MATERIAL : record.profile.paintMaterial)
            : null;
        const covered =
            record && texture !== null
                ? kind === 'road'
                    ? roadSamples(a, record.anchors, record.profile.width / 2, 1)
                    : terrainSamples(a, record)
                : new Set();
        if (record && texture !== null && (!covered.size || covered.size > MAX_SAMPLES))
            fail('Paint footprint is empty or too large; use a wider or shorter section.');
        if (record && texture === null && !(kind === 'cliff' && record.profile.cliffGeometry))
            fail('Select a paint material or generate cliff relief.');
        const relief = terrainHeightPlan(a, old, record);
        const footprint = new Set([...previous.keys(), ...covered, ...relief.covered]);
        checkOtherFeatures(a, old, footprint);
        if (record || relief.writes.size) checkWater(a, relief.shadow, a.water, footprint);
        const paint = paintPlan(a, previous, covered, texture);
        return {
            record: record && {
                ...record,
                ...(texture !== null ? { texture } : {}),
                runs: paint.runs,
                generation: { version: 1, kind, ...(relief.heights.length ? { heights: relief.heights } : {}) },
            },
            paintSamples: paint.paintSamples,
            apply() {
                paint.apply();
                for (const [k, h] of relief.writes) a.heights[k] = h;
            },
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
    if (floodWork(a, independent) + floodWork(a, bodies) > MAX_FLOOD_WORK)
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
