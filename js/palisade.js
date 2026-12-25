// SPDX-License-Identifier: MIT
// Exact catalogue registration 45b8d457; staged effective HAK evidence.
// Oriented visual AABB and verified PWK rectangle support; not mesh-contact or gameplay collision proof.
import * as dm from './dmath.js';
import { handles, validateAnchors, sampleCurve, filledOutline } from './paint-curve.js';
import { prepareBarrierBerm } from './authoring-generation.js';
import { leanSettings, leanWinding, leanMilliDegrees, leanLocalPoint, leanVars, readLeanVars, readTiltVars, tiltMilliDegrees, LEAN_VARIATION_MAX_DEG } from './palisade-lean.js';

import { modularBarrierBlueprints, planModularBarrier } from './modular-barrier.js';
import { CEDAR_BLUEPRINTS, CEDAR_GATE, cedarPitchVars, cedarRailPitchIssue, planCedarRailFence } from './cedar-rail-fence.js';
import { sharpWoodCourse } from './wooden-shape-stock.js';
import { MONOLITH_ASSETS, prepareGeneratedPlaceableCourse, prepareMonolithCourse } from './monolith-circle.js';
import { PALISADE_LIMIT, byRef, palisadeSettings, gateByKind, gateByBlueprint, stakeGap } from './palisade-catalogue.js';
export { PALISADE_STAKES, PALISADE_LIMIT, PALISADE_PROVIDER, defaultPalisade, palisadeSettings } from './palisade-catalogue.js';
const OVERLAP = 0.025;
const EPS = 1e-7;
const END_OVERHANG = 0.025;
const SEAM_TOLERANCE = 0.005;
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
const copy = v => JSON.parse(JSON.stringify(v));
const equal = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]));
};
function random(seed, i, channel) {
    let x = (seed ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca6b)) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
export const stakePitch = (a, b, gap = -OVERLAP) => (a.length_along_wall_m + b.length_along_wall_m) / 2 + gap;
const half = s => s.length_along_wall_m / 2;
// Effective staged PWK bounds measured separately from the model catalogue.
// Three size pairs share their PWK dimensions; z spans 0–0.60 m.
export function palisadePWK(stake) {
    const index = Math.floor((stake.appearance_id - 16869) / 2);
    const [x, y] = [
        [0.185, 0.1376],
        [0.25, 0.1849],
        [0.315, 0.2322],
    ][index];
    return [
        [-x, -y, 0],
        [x, y, 0.6],
    ];
}
function footprint(p, bounds = p.stake.mesh_bounds_m) {
    const [lo, hi] = bounds,
        c = dm.cos(p.bearing),
        s = dm.sin(p.bearing);
    return [
        [lo[0], lo[1]],
        [hi[0], lo[1]],
        [hi[0], hi[1]],
        [lo[0], hi[1]],
    ].map(([x, y]) => ({
        x: p.x + c * x - s * y,
        y: p.y + s * x + c * y,
    }));
}
function range(points, x, y) {
    let min = Infinity,
        max = -Infinity;
    for (const p of points) {
        const d = p.x * x + p.y * y;
        min = Math.min(min, d);
        max = Math.max(max, d);
    }
    return [min, max];
}
function overlap(a, b) {
    let min = Infinity;
    for (const p of [a, b])
        for (let i = 0; i < 2; i++) {
            const dx = p[i + 1].x - p[i].x,
                dy = p[i + 1].y - p[i].y,
                n = dm.hypot(dx, dy);
            const ar = range(a, -dy / n, dx / n),
                br = range(b, -dy / n, dx / n);
            min = Math.min(min, Math.min(ar[1], br[1]) - Math.max(ar[0], br[0]));
        }
    return min;
}
export function palisadeJoin(a, b) {
    return {
        visual: overlap(footprint(a), footprint(b)),
        pwk: overlap(footprint(a, palisadePWK(a.stake)), footprint(b, palisadePWK(b.stake))),
    };
}
function contains(p, point) {
    const dx = point.x - p.x,
        dy = point.y - p.y,
        c = dm.cos(p.bearing),
        s = dm.sin(p.bearing);
    const x = c * dx + s * dy,
        y = -s * dx + c * dy,
        [lo, hi] = p.stake.mesh_bounds_m;
    return x >= lo[0] - EPS && x <= hi[0] + EPS && y >= lo[1] - EPS && y <= hi[1] + EPS;
}
function course(area, record) {
    const closed = record.closed === true,
        settings = palisadeSettings(record.profile?.palisade);
    fail(!record.fill && !area.canvas && !area.enclosed?.(), 'Palisade needs a single area and an open path or closed outline');
    const anchors = validateAnchors(area, record.anchors, closed);
    if (closed) filledOutline(area, anchors);
    // Reject an out-of-map control hull rather than allow the ordinary open
    // curve sampler to clamp a fence against the map boundary.
    for (let i = 0; i < anchors.length; i++) {
        const h = handles(anchors, i, closed);
        for (const p of [h.incoming, h.outgoing])
            fail(p.x >= -EPS && p.x <= area.sizeX + EPS && p.y >= -EPS && p.y <= area.sizeY + EPS, 'Palisade control hull leaves the area');
    }
    const samples = sampleCurve(anchors, 0.025, area, closed);
    const points = [{ ...samples[0], d: 0 }];
    for (const p of samples.slice(1)) {
        const last = points.at(-1),
            d = dm.hypot(p.x - last.x, p.y - last.y);
        if (d > EPS) points.push({ ...p, d: last.d + d });
    }
    const length = points.at(-1).d;
    fail(length > 0, 'Palisade path has no length');
    return { closed, settings, points, length };
}

// Evaluate an arc station without resampling individual run sections. The
// closed seam wraps once, so a gate never creates an artificial closing post.
function station(points, length, d, closed) {
    if (closed && (d < 0 || d > length)) d = ((d % length) + length) % length;
    fail(d >= -EPS && d <= length + EPS, 'Palisade station outside path');
    let lo = 1,
        hi = points.length - 1;
    while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (points[m].d < d) lo = m + 1;
        else hi = m;
    }
    const a = points[lo - 1],
        b = points[lo],
        t = Math.max(0, Math.min(1, (d - a.d) / (b.d - a.d)));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, bearing: dm.atan2(b.y - a.y, b.x - a.x) };
}
function stakeAt(area, points, length, closed, d, stake, zOffset) {
    const p = { ...station(points, length, d, closed), stake, zOffset, distance: d };
    p.bounds = footprint(p);
    p.pwkBounds = footprint(p, palisadePWK(stake));
    fail(
        [...p.bounds, ...p.pwkBounds].every(q => q.x >= -EPS && q.x <= area.sizeX + EPS && q.y >= -EPS && q.y <= area.sizeY + EPS),
        'Palisade stake footprint leaves area',
    );
    return p;
}
const turn = (a, b) => Math.abs(dm.atan2(dm.sin(a - b), dm.cos(a - b)));
const local = (g, p) => {
    const x = p.x - g.x,
        y = p.y - g.y,
        c = dm.cos(g.bearing),
        s = dm.sin(g.bearing);
    return { x: c * x + s * y, y: -s * x + c * y };
};
const world = (g, x, y) => ({
    x: g.x + dm.cos(g.bearing) * x - dm.sin(g.bearing) * y,
    y: g.y + dm.sin(g.bearing) * x + dm.cos(g.bearing) * y,
});
const GATE_FIT = 0.00002;
// Limit per-join redistribution when a rigid bent gate partitions the run.
const GATE_GAP_ADJUSTMENT = 0.025;
const GATE_LINE = 0.002;
const GATE_ANGLE = 0.01;
const SILL_LEVEL = 0.001;
// No registered transverse frame AABB is supplied. Use a deliberately
// conservative 0.65m apron either side and the complete known open-leaf
// collision extent; this is a sill/exclusion envelope, not model bounds.
function gateEnvelope(g) {
    const yMax = Math.max(0.65, ...g.spec.openLeafCollision.map(b => b[4]));
    const [x0, x1] = g.spec.terminals;
    return [world(g, x0, -0.65), world(g, x1, -0.65), world(g, x1, yMax), world(g, x0, yMax)];
}
// Participant-local marker tools use the exact same course stations.
export function palisadeAnchorDistance(area, record, index) {
    const { points } = course(area, record);
    if (index === 0) return 0;
    const p = points.find(p => p.segment === index - 1 && p.t === 1);
    fail(p, 'Select a nondegenerate spline anchor first');
    return p.d;
}
export function gateMarkerPositions(area, record) {
    const { points, length, closed, settings } = course(area, record);
    return (settings.gates ?? [])
        .filter(m => m.distance <= length)
        .map(marker => {
            const spec = gateByKind.get(marker.kind),
                g = (() => {
                    try {
                        const { start, end, ...pose } = gatePose(points, length, closed, marker);
                        return pose;
                    } catch {
                        return { ...station(points, length, marker.distance, closed), marker, spec };
                    }
                })();
            return { ...g, bounds: gateEnvelope(g), terminals: spec.terminals.map(x => world(g, x, 0)) };
        });
}
// Projection and fitting use the authoritative 25 mm arclength samples.
export function projectPalisadeStation(area, record, point, reference = 0) {
    return projectStation(course(area, record).points, point, reference);
}
function projectStation(points, point, reference) {
    let best = Infinity,
        distance = 0;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
            b = points[i],
            dx = b.x - a.x,
            dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
        const error = dm.sq(a.x + t * dx - point.x) + dm.sq(a.y + t * dy - point.y);
        const s = a.d + t * (b.d - a.d);
        if (error < best - EPS || (Math.abs(error - best) <= EPS && Math.abs(s - reference) < Math.abs(distance - reference))) {
            best = error;
            distance = s;
        }
    }
    return distance;
}
// Reshaping uses the same baseline on every pointer event. Keep gate IDs
// and settings, and seek a fit near each previous position on the new wall.
export function refitPalisadeGates(area, record, previous, validate = r => planPalisade(area, r)) {
    const { points, length, settings } = course(area, record);
    const prior = new Map(gateMarkerPositions(area, previous).map(g => [g.marker.id, g]));
    const gates = settings.gates.map(marker => {
        const old = prior.get(marker.id);
        const distance = old ? projectStation(points, old.spineCenter ?? old, marker.distance) : marker.distance;
        return { ...marker, distance: Math.max(Math.min(length, EPS), Math.min(length, distance)) };
    });
    const projected = { ...record, profile: { ...record.profile, palisade: palisadeSettings({ ...settings, gates }) } };
    if (gates.length === 1) {
        const marker = gates[0];
        return fitGateStation(area, projected, marker.id, marker.distance, validate);
    }
    try {
        validate(projected);
        return { record: projected, error: '', notice: '' };
    } catch (err) {
        return { record: projected, error: err.message, notice: '' };
    }
}
export function palisadeCourseLength(area, record) {
    return course(area, record).length;
}
function chosenStake(settings, i) {
    return byRef.get(
        settings.variants[
            settings.mode === 'cycle' ? i % settings.variants.length : Math.floor(random(settings.seed, i, 0) * settings.variants.length)
        ],
    );
}
// Exact pitch candidates only. Retain the invalid proposed station if the
// bounded search cannot find a legal fit, rather than modifying the spine.
export function fitGateStation(area, record, markerId, requested, validate = r => planPalisade(area, r), maxSnap = 1) {
    const { settings, length, closed } = course(area, record);
    const gates = settings.gates ?? [],
        k = gates.findIndex(g => g.id === markerId);
    fail(k >= 0 && Number.isFinite(requested), 'Select a gate and a finite station');
    const marker = gates[k],
        [left, right] = gateByKind.get(marker.kind).terminals;
    const start = g => g.distance + gateByKind.get(g.kind).terminals[0];
    const end = g => g.distance + gateByKind.get(g.kind).terminals[1];
    const prev = gates[k - 1],
        next = gates[k + 1];
    const lo = Math.max(-left + 2 * EPS, prev ? end(prev) - left + 2 * EPS : 0);
    const hi = Math.min(length - right - 2 * EPS, next ? start(next) - right - 2 * EPS : length);
    const proposal = distance => ({
        ...record,
        profile: {
            ...record.profile,
            palisade: palisadeSettings({ ...settings, gates: gates.map(g => (g.id === markerId ? { ...g, distance } : g)) }),
        },
    });
    const bounded = Math.max(2 * EPS, Math.min(length, requested));
    if (lo > hi) return { record: proposal(bounded), error: 'No room between the neighbouring gate terminals or endpoints.', notice: '' };
    const target = Math.max(lo, Math.min(hi, requested));
    const raw = proposal(target);
    let reason = '';
    try {
        validate(raw);
        return {
            record: raw,
            error: '',
            notice: Math.abs(target - requested) > EPS ? 'Gate clamped to the available station interval.' : '',
        };
    } catch (err) {
        reason = err.message;
    }
    const candidates = new Set(),
        extraCandidates = new Set(),
        gap = stakeGap(settings),
        cap = PALISADE_LIMIT - 2 * gates.length;
    const prefix = [0];
    for (let i = 0; i < cap; i++) prefix.push(prefix[i] + chosenStake(settings, i).length_along_wall_m + gap);
    const span = (a, b) => prefix[b] - prefix[a] - gap;
    const add = (s, set = candidates) => {
        if (s >= lo - EPS && s <= hi + EPS && Math.abs(s - target) <= maxSnap + EPS && Math.abs(s - target) > EPS)
            set.add(Math.max(lo, Math.min(hi, s)));
    };
    let ordinal = 0,
        priorOK = true;
    const prior = (total, extra) => {
        for (let n = ordinal + 1; n <= cap; n++) {
            const diff = span(ordinal, n) - total;
            if (diff >= -GATE_FIT && diff <= extra + GATE_FIT) {
                ordinal = n;
                return;
            }
            if (diff > extra + GATE_FIT) break;
        }
        priorOK = false;
    };
    if (!closed && k > 0) prior(start(gates[0]) + OVERLAP, END_OVERHANG);
    for (let i = 0; priorOK && i < k - 1; i++) prior(start(gates[i + 1]) - end(gates[i]) + 2 * OVERLAP, GATE_FIT);
    if (priorOK && prev) {
        for (let n = ordinal + 1; n <= cap; n++) add(end(prev) - 2 * OVERLAP + span(ordinal, n) - left);
    } else if (!closed && k === 0) {
        const to = next ? start(next) + OVERLAP : length,
            rightExtra = next ? 0 : END_OVERHANG;
        for (let n = 1; n < cap; n++) {
            const lmax = span(0, n) - left - OVERLAP,
                lmin = lmax - END_OVERHANG;
            if (lmax < target - maxSnap || lmin > target + maxSnap) continue;
            for (let m = n + 1; m <= cap; m++) {
                const rmin = to - right + OVERLAP - span(n, m);
                const a = Math.max(lo, lmin, rmin),
                    b = Math.min(hi, lmax, rmin + rightExtra);
                if (a <= b + EPS) {
                    add(Math.max(a, Math.min(b, target)));
                    // Preserve the old preferred candidate, then sample the
                    // remaining overhang interval for a viable bent approach.
                    add((a + b) / 2, extraCandidates);
                    add(a, extraCandidates);
                    add(b, extraCandidates);
                }
                if (rmin + rightExtra < lmin - EPS) break;
            }
        }
    } else if (closed && k === 0 && next) {
        for (let n = 1; n <= cap; n++) add(start(next) - right + 2 * OVERLAP - span(0, n));
    }
    // A single closed gate has a station-independent wrapped run length.
    if (closed && gates.length === 1) {
        for (let i = 1; i <= Math.min(64, Math.ceil(maxSnap / 0.125)); i++) {
            add(target - i * 0.125);
            add(target + i * 0.125);
        }
    }
    const byDistance = (a, b) => Math.abs(a - target) - Math.abs(b - target);
    const preferred = [...candidates].sort(byDistance).slice(0, 16);
    const additional = [...extraCandidates]
        .filter(s => !candidates.has(s))
        .sort(byDistance)
        .slice(0, 16);
    for (const distance of [...preferred, ...additional]) {
        const r = proposal(distance);
        try {
            validate(r);
            return {
                record: r,
                error: '',
                notice: 'Gate snapped ' + Math.abs(distance - requested).toFixed(3) + ' m to a legal stake fit.',
            };
        } catch {
            /* authoritative planner rejects this candidate */
        }
    }
    if ((closed && gates.length > 1) || (!closed && gates.length === 1 && gateMarkerPositions(area, raw)[0]?.bent)) {
        for (let i = 1; i <= Math.min(32, Math.ceil(maxSnap / 0.125)); i++) {
            for (const sign of [-1, 1]) {
                const distance = target + sign * i * 0.125;
                if (distance < lo || distance > hi || Math.abs(distance - target) > maxSnap + EPS) continue;
                const r = proposal(distance);
                try {
                    validate(r);
                    return { record: r, error: '', notice: 'Gate moved to a safe nearby station.' };
                } catch {
                    /* The requested spacing and approach checks still apply. */
                }
            }
        }
    }
    return {
        record: raw,
        error: reason,
        notice: Math.abs(target - requested) > EPS ? 'Station constrained by neighbouring gates or endpoints.' : '',
    };
}

// Nominal stations partition the legacy discrete stake runs. A curved
// span may instead use a rigid chord, with short generated approaches to
// its exact terminals. The authored curve and marker station are untouched.
const MAX_GATE_TURN = 0.45; // radians between chord and course tangent
const MAX_GATE_EXTRA = 0.75; // metres of additional arc per side
const MAX_APPROACH_LENGTH = 4; // metres along the generated run
function gatePose(points, length, closed, marker) {
    const spec = gateByKind.get(marker.kind),
        [left, right] = spec.terminals;
    const start = marker.distance + left,
        end = marker.distance + right;
    fail(start > EPS && end < length - EPS, 'Gate ' + marker.id + ' crosses an endpoint or closed seam; choose an interior station');
    const g = { ...station(points, length, marker.distance, closed), marker, spec, start, end };
    const straight = (d, p) => {
        const q = local(g, p);
        return Math.abs(q.y) <= GATE_LINE && Math.abs(q.x - (d - marker.distance)) <= GATE_LINE && turn(g.bearing, p.bearing) <= GATE_ANGLE;
    };
    const interior = points.filter(p => p.d > start && p.d < end);
    if ([start, marker.distance, end, ...interior.map(p => p.d)].every(d => straight(d, station(points, length, d, closed)))) return g;
    const chord = extra => {
        const a = station(points, length, start - extra, closed);
        const b = station(points, length, end + extra, closed);
        return { a, b, width: dm.hypot(b.x - a.x, b.y - a.y) };
    };
    const width = right - left;
    const limit = Math.max(0, Math.min(MAX_GATE_EXTRA, start - 2 * EPS, length - end - 2 * EPS));
    const reject = 'Gate ' + marker.id + ' bend is too tight for a rigid span and safe terminal approaches';
    let lo = 0,
        hi = null;
    // Locate the first width crossing in a bounded symmetric search.
    for (let i = 1; i <= 24; i++) {
        const extra = (limit * i) / 24;
        if (chord(extra).width >= width) {
            hi = extra;
            break;
        }
        lo = extra;
    }
    fail(hi !== null, reject);
    for (let i = 0; i < 32; i++) {
        const mid = (lo + hi) / 2;
        if (chord(mid).width >= width) hi = mid;
        else lo = mid;
    }
    const { a, b } = chord(hi);
    const bearing = dm.atan2(b.y - a.y, b.x - a.x);
    fail(
        [a, b, ...points.filter(p => p.d > start - hi && p.d < end + hi).map(p => station(points, length, p.d, closed))].every(
            p => turn(bearing, p.bearing) <= MAX_GATE_TURN,
        ),
        reject,
    );
    return {
        ...g,
        x: a.x - left * dm.cos(bearing),
        y: a.y - left * dm.sin(bearing),
        bearing,
        bent: true,
        approachStart: start - hi,
        approachEnd: end + hi,
        spineCenter: { x: g.x, y: g.y },
    };
}
function checkedGate(area, points, length, closed, marker) {
    const g = gatePose(points, length, closed, marker);
    const { spec } = g,
        [left, right] = spec.terminals;
    g.bounds = gateEnvelope(g);
    fail(
        g.bounds.every(p => p.x >= 0 && p.x <= area.sizeX && p.y >= 0 && p.y <= area.sizeY),
        'Gate ' + marker.id + ' sill/leaf envelope leaves the area',
    );
    const z = area.floorAt(g.x, g.y);
    fail(Number.isFinite(z), 'Gate ' + marker.id + ' has no valid sill ground');
    const yMax = Math.max(0.65, ...spec.openLeafCollision.map(b => b[4]));
    // Quarter-lattice sampling in the oriented envelope and all intersecting
    // terrain cells' vertices (conservative even at the rotated corners).
    const nx = Math.ceil((right - left) / 0.15625),
        ny = Math.ceil((yMax + 0.65) / 0.15625);
    const level = p => {
        const floor = area.floorAt(p.x, p.y);
        fail(
            Number.isFinite(floor) && Math.abs(floor - z) <= SILL_LEVEL,
            'Gate ' + marker.id + (marker.bermMode === 'through'
                ? ' Through berm requires level original ground across the sill and swing apron (within 1 mm). Move the gate or grade the passage first.'
                : ' requires a level sill and swing apron (within 1 mm)'),
        );
    };
    for (let i = 0; i <= nx; i++)
        for (let j = 0; j <= ny; j++) level(world(g, left + ((right - left) * i) / nx, -0.65 + ((yMax + 0.65) * j) / ny));
    const minX = Math.min(...g.bounds.map(p => p.x)),
        maxX = Math.max(...g.bounds.map(p => p.x));
    const minY = Math.min(...g.bounds.map(p => p.y)),
        maxY = Math.max(...g.bounds.map(p => p.y));
    for (let x = Math.floor(minX / 0.625) * 0.625; x <= Math.ceil(maxX / 0.625) * 0.625; x += 0.625)
        for (let y = Math.floor(minY / 0.625) * 0.625; y <= Math.ceil(maxY / 0.625) * 0.625; y += 0.625)
            if (x >= 0 && x <= area.sizeX && y >= 0 && y <= area.sizeY) level({ x, y });
    return { ...g, z, terminals: [world(g, left, 0), world(g, right, 0)] };
}
function checkJoins(area, poses, adjacent, spacing = () => -OVERLAP, adjusted = false) {
    for (let i = 0; i < poses.length; i++)
        for (let j = i + 1; j < poses.length; j++) {
            const amount = overlap(poses[i].bounds, poses[j].bounds);
            if (adjacent(i, j)) {
                const gap = spacing(i, j);
                const dx = poses[j].x - poses[i].x,
                    dy = poses[j].y - poses[i].y,
                    n = dm.hypot(dx, dy);
                fail(n > EPS, 'Duplicate palisade stake centre');
                const a = range(poses[i].bounds, dx / n, dy / n),
                    b = range(poses[j].bounds, dx / n, dy / n);
                const support = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
                const pwk = overlap(poses[i].pwkBounds, poses[j].pwkBounds);
                // A positive requested gap is intentional, not a collision
                // continuity claim. Bound the measured separation on all
                // rectangle axes (plus 5 mm numerical/closure tolerance).
                // Curvature may reduce openings; do not accept extra gaps.
                if (gap >= 0) {
                    const tolerance = 0.005 + EPS;
                    fail(
                        amount >= -gap - tolerance && pwk >= -gap - tolerance,
                        'Palisade join ' + (i + 1) + '/' + (j + 1) + ' exceeds the requested spacing; smooth the bend',
                    );
                    fail(
                        support <= 0.1 + EPS && (gap === 0 || (adjusted ? amount <= EPS && pwk <= EPS : support <= tolerance)),
                        'Palisade join ' + (i + 1) + '/' + (j + 1) + ' overlaps despite requested spacing; smooth the bend',
                    );
                    if (gap > 0) continue;
                    // Zero spacing requires contact within tolerance; the
                    // measured PWK/vertical checks remain conservative.
                } else
                    fail(
                        amount > EPS && support > EPS && support <= 0.1 + EPS,
                        'Palisade join ' +
                            (i + 1) +
                            '/' +
                            (j + 1) +
                            ' has ' +
                            (amount <= EPS || support <= EPS ? 'a visual footprint gap' : 'excessive footprint overlap') +
                            '; smooth the bend or adjust variants',
                    );
                fail(
                    gap === 0 ? pwk >= -0.005 - EPS : pwk > EPS,
                    'Palisade join ' + (i + 1) + '/' + (j + 1) + ' has a PWK footprint gap; smooth the bend or adjust variants',
                );
                const aZ = area.floorAt(poses[i].x, poses[i].y) + poses[i].zOffset;
                const bZ = area.floorAt(poses[j].x, poses[j].y) + poses[j].zOffset;
                fail(
                    Number.isFinite(aZ) && Number.isFinite(bZ) && Math.abs(aZ - bZ) < 0.6 - EPS,
                    'Palisade join ' + (i + 1) + '/' + (j + 1) + ' has separated vertical PWK envelopes; adjust lowering or ground',
                );
            } else
                fail(
                    amount <= EPS && overlap(poses[i].pwkBounds, poses[j].pwkBounds) <= EPS,
                    'Nonadjacent palisade stakes overlap; widen the bend or avoid a crossing',
                );
        }
}
// Seeded longitudinal displacement at full strength.
// Endpoints, the seam and gate terminals are fixed.
export const PALISADE_IMPERFECTION_INCHES = 12;
const IMPERFECTION_LIMIT = PALISADE_IMPERFECTION_INCHES * 0.0254;
function varySpacing(area, data, poses, pinned, adjacent, joinGap, validate) {
    const { settings, points, length, closed } = data;
    const strength = settings.imperfection ?? 0;
    if (!strength) return { poses };
    const status = reason => ({ poses, imperfectionStatus: 'Spacing variation withheld: ' + reason + '.' });
    if (stakeGap(settings) === 0) return status('exact edge contact requested');
    const limits = poses.map((_, i) => (pinned.has(i) ? 0 : IMPERFECTION_LIMIT));
    for (let i = 0; i < poses.length; i++)
        for (let j = i + 1; j < poses.length; j++) {
            if (!adjacent(i, j)) continue;
            const visual = overlap(poses[i].bounds, poses[j].bounds);
            const pwk = overlap(poses[i].pwkBounds, poses[j].pwkBounds);
            const clearance = joinGap(i, j) > 0 ? Math.min(-visual, -pwk) : Math.min(visual, pwk);
            // Give each neighbour less than half the clearance. With touching
            // walls, preserve contact; with gaps, preserve separation.
            const limit = Math.max(0, clearance * 0.49);
            limits[i] = Math.min(limits[i], limit);
            limits[j] = Math.min(limits[j], limit);
        }
    const shifts = limits.map((limit, i) => (2 * random(settings.seed, i, 2) - 1) * limit);
    if (shifts.every(s => Math.abs(s) <= EPS)) return status('no safe room between fixed or touching stakes');
    const flat = (before, after) => {
        const z = area.floorAt(before.x, before.y);
        return (
            Number.isFinite(z) &&
            [after, ...before.bounds, ...before.pwkBounds, ...after.bounds, ...after.pwkBounds].every(q => {
                const v = area.floorAt(q.x, q.y);
                return Number.isFinite(v) && Math.abs(v - z) <= SILL_LEVEL;
            })
        );
    };
    function candidateAt(fraction) {
        const offsets = shifts.map(shift => shift * fraction);
        const candidate = poses.map((p, i) => {
            if (!offsets[i]) return p;
            const distance = p.distance + offsets[i];
            const before = station(points, length, p.distance, closed);
            const next = station(points, length, distance, closed);
            // Preserve alignment and the existing rigid-gate approach offset.
            const q = { ...p, distance, x: p.x + next.x - before.x, y: p.y + next.y - before.y };
            q.bounds = footprint(q);
            q.pwkBounds = footprint(q, palisadePWK(q.stake));
            fail(flat(p, q), 'ground is not locally level');
            return q;
        });
        validate(
            candidate,
            (i, j) => {
                const gap = joinGap(i, j);
                return gap > 0 ? gap + Math.abs(offsets[i] - offsets[j]) : gap;
            },
            true,
        );
        return candidate;
    }
    let reason = '';
    for (const factor of [1, 0.5, 0.25, 0.125]) {
        try {
            // Find a safe full-strength pattern first, then scale it by the
            // slider value so changing strength does not reroll the wall.
            const full = candidateAt(factor);
            const candidate = strength === 100 ? full : candidateAt((factor * strength) / 100);
            const max = Math.max(...candidate.map((p, i) => dm.hypot(p.x - poses[i].x, p.y - poses[i].y)));
            if (max <= EPS) return status('no measurable safe displacement');
            const target = (IMPERFECTION_LIMIT * strength) / 100;
            return {
                poses: candidate,
                imperfectionStatus:
                    'Spacing variation: up to ' +
                    (1000 * max).toFixed(1) +
                    ' mm of ' +
                    (1000 * target).toFixed(1) +
                    ' mm requested' +
                    (factor === 1 ? '.' : '. Reduced for clearance: ' + reason + '.'),
            };
        } catch (err) {
            reason = err.message;
        }
    }
    return status(reason);
}
// Taper the exact terminal translation and rotation into unchanged stakes.
// The outermost stake remains on the spline. All generated hulls, joins,
// ground envelopes and opening/swing exclusions are checked by the planner.
function bendApproach(area, poses, first, last, gate, side, count) {
    if (!gate?.bent) return;
    const terminal = side > 0 ? first : last;
    const step = side > 0 ? 1 : -1;
    const original = poses[terminal];
    const target = world(gate, gate.spec.terminals[side < 0 ? 0 : 1] + side * (half(original.stake) - OVERLAP), 0);
    const dx = target.x - original.x,
        dy = target.y - original.y;
    const angle = dm.atan2(dm.sin(gate.bearing - original.bearing), dm.cos(gate.bearing - original.bearing));
    while (count > 1 && Math.abs(poses[terminal + step * (count - 1)].distance - original.distance) > MAX_APPROACH_LENGTH) count--;
    fail(
        dm.hypot(dx, dy) <= MAX_GATE_EXTRA && Math.abs(angle) <= MAX_GATE_TURN + 0.1 && count >= 2,
        'Gate ' + gate.marker.id + ' has insufficient room for a safe bent terminal approach',
    );
    const extent = Math.abs(poses[terminal + step * (count - 1)].distance - original.distance);
    fail(extent > EPS, 'Gate approach needs distinct stakes');
    for (let k = 0; k < count - 1; k++) {
        const i = terminal + k * step,
            before = poses[i];
        const t = Math.abs(before.distance - original.distance) / extent;
        const w = 1 - t * t * (3 - 2 * t);
        const q = { ...before, x: before.x + dx * w, y: before.y + dy * w, bearing: k === 0 ? gate.bearing : before.bearing + angle * w };
        q.bounds = footprint(q);
        q.pwkBounds = footprint(q, palisadePWK(q.stake));
        fail(
            [...q.bounds, ...q.pwkBounds].every(v => v.x >= -EPS && v.x <= area.sizeX + EPS && v.y >= -EPS && v.y <= area.sizeY + EPS),
            'Gate approach stake footprint leaves area',
        );
        poses[i] = q;
    }
}
// Use the combined model-local pose for preview and visual clearance.
function angledCorners(p, lean, tilt) {
    const [lo, hi] = p.stake.mesh_bounds_m;
    const corners = [];
    for (const x of [lo[0], hi[0]])
        for (const y of [lo[1], hi[1]])
            for (const z of [lo[2], hi[2]]) {
                const [u, v, w] = leanLocalPoint([x, y, z], lean, tilt);
                corners.push({ ...world(p, u, v), z: w, u, v, tail: z === lo[2] });
            }
    return corners;
}

function angledFootprint(p, corners) {
    const x = corners.map(q => q.u), y = corners.map(q => q.v);
    return footprint(p, [[Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]]);
}

function leanedPose(area, p, lean, tilt, berm) {
    if (!lean && !tilt) return p;
    const corners = angledCorners(p, lean, tilt);
    const bounds = angledFootprint(p, corners);
    const floor = area.floorAt(p.x, p.y);
    fail(
        Number.isFinite(floor) &&
            [...bounds, ...p.bounds, ...p.pwkBounds].every(
                q =>
                    q.x >= 0 &&
                    q.x <= area.sizeX &&
                    q.y >= 0 &&
                    q.y <= area.sizeY &&
                    Number.isFinite(area.floorAt(q.x, q.y)) &&
                    (berm || Math.abs(area.floorAt(q.x, q.y) - floor) <= SILL_LEVEL),
            ),
        berm ? 'Lean envelope leaves the berm area' : 'Lean envelope leaves level supported ground',
    );
    fail(
        corners.filter(q => q.tail).every(q => floor + p.zOffset + q.z < area.floorAt(q.x, q.y) - EPS),
        'Lean exposes a buried stake tail',
    );
    return { ...p, bounds, leanCorners: corners.map(({ tail, ...q }) => q) };
}

function varyLean(area, data, spaced, gateTerminals, adjacent, validate) {
    const { settings, closed, points } = data;
    if (settings.leanDeg === undefined && !settings.tilt && !settings.angleImperfection) return spaced;
    const poses = spaced.poses,
        winding = closed ? leanWinding(points) : 1;
    const strength = settings.angleImperfection ?? settings.tilt ?? 0;
    const baseLean = settings.leanDeg ?? 0;
    const spread = LEAN_VARIATION_MAX_DEG * (settings.angleImperfection ?? 0) / 100;
    const sense = closed ? winding : 1;
    const angled = leanSettings(baseLean, spread);
    const gap = stakeGap(settings);
    function candidate(factor) {
        const angles = poses.map((_, i) => {
            if (gateTerminals.has(i)) return 0;
            const base = sense * Math.round(baseLean * 1000);
            const requested = leanMilliDegrees(angled, { closed, winding, seed: settings.seed, index: i });
            return Math.round(base + factor * (requested - base));
        });
        const tilts = poses.map((_, i) =>
            gateTerminals.has(i) ? 0 : Math.round(factor * tiltMilliDegrees(strength, settings.seed, i)),
        );
        const result = poses.map((p, i) => leanedPose(area, p, angles[i], tilts[i], settings.berm));
        // Keep original gate-terminal references during validation.
        validate(result);
        for (let i = 0; i < result.length; i++)
            for (let j = i + 1; j < result.length; j++) {
                if (!adjacent(i, j)) continue;
                const p = poses[i],
                    q = poses[j],
                    a = result[i],
                    b = result[j];
                const dx = q.x - p.x,
                    dy = q.y - p.y,
                    n = dm.hypot(dx, dy);
                const along = (u, v) => {
                    const x = range(u.bounds, dx / n, dy / n),
                        y = range(v.bounds, dx / n, dy / n);
                    return Math.min(x[1], y[1]) - Math.max(x[0], y[0]);
                };
                // A conservative projected envelope may touch more of a
                // neighbour at a bend. Do not increase nominal longitudinal
                // interpenetration or introduce overlap into an opening.
                fail(along(a, b) <= Math.max(0, along(p, q)) + EPS, 'Lean increases the adjacent longitudinal overlap at a bend');
                if (gap > 0)
                    fail(
                        overlap(a.bounds, b.bounds) <= Math.max(EPS, overlap(p.bounds, q.bounds) + EPS),
                        'Lean increases overlap across an intentional opening',
                    );
            }
        return result.map((p, i) => ({
            ...p,
            leanMilliDegrees: angles[i],
            ...(strength ? { tiltMilliDegrees: tilts[i] } : {}),
        }));
    }
    // Explicit base lean must fit exactly or reject; don't silently reduce it.
    const base = candidate(0);
    let result = base,
        used = 0,
        reason = '';
    if (strength)
        for (const factor of [1, 0.5, 0.25, 0.125, 0.0625, 0.03125]) {
            try {
                result = candidate(factor);
                used = factor;
                break;
            } catch (err) {
                reason = err.message;
            }
        }
    const max = Math.max(...result.map(p => Math.abs(p.tiltMilliDegrees ?? 0))) / 1000;
    const leaned = result.filter((_, i) => !gateTerminals.has(i)).map(p => p.leanMilliDegrees * sense / 1000);
    const message = 'Lean ' + baseLean + '°' +
        (spread && leaned.length ? '; applied lean ' + Math.min(...leaned).toFixed(1) + '° to ' + Math.max(...leaned).toFixed(1) + '°' : '') +
        (strength ? '; side-to-side tilt up to ' + max.toFixed(2) + '°' : '') +
        (strength && used < 1 ? '; angle variation ' + (used ? 'reduced for clearance' : 'withheld') + ': ' + reason : '') +
        (gateTerminals.size ? '; gate terminal stakes upright' : '') + '.';
    return { ...spaced, poses: result, imperfectionStatus: [spaced.imperfectionStatus, message].filter(Boolean).join(' ') };
}

function gatedCourse(area, data, choice, offset) {
    const { closed, settings, points, length } = data;
    if (closed) {
        const signed = points.slice(1).reduce((s, p, i) => s + points[i].x * p.y - points[i].y * p.x, 0);
        fail(signed > 0, 'Closed gated palisades must run counterclockwise so local +Y faces inward');
    }
    const gates = settings.gates.map(m => checkedGate(area, points, length, closed, m));
    const counts = gates.some(g => g.bent) ? [8, 12, 5] : [8];
    let reason;
    const fitModes = gates.length > 1 || (!closed && gates[0].bent) ? [false, true] : [false];
    for (const adjust of fitModes) {
        // A repeatable random sequence can search nearby phases of the same
        // seed. An explicitly repeated sequence keeps its exact ordering.
        const phases = adjust && gates.length === 1 && settings.mode === 'seeded' && settings.variants.length > 1 ? 12 : 1;
        for (let phase = 0; phase < phases; phase++)
            for (const count of counts) {
                try {
                    const sequence = phase ? i => choice(i + phase) : choice;
                    return { ...gatedCourseFit(area, data, sequence, offset, gates, count, adjust), spacingSequenceOffset: phase };
                } catch (err) {
                    reason = err;
                }
            }
    }
    throw reason;
}
function gatedCourseFit(area, data, choice, offset, gates, approachCount, adjust) {
    const { closed, settings, points, length } = data;
    const gap = stakeGap(settings);
    for (let i = 0; i < gates.length; i++)
        for (let j = i + 1; j < gates.length; j++) {
            fail(
                gates[i].end < gates[j].start - EPS && overlap(gates[i].bounds, gates[j].bounds) <= EPS,
                'Gate markers overlap; separate the gate openings',
            );
        }
    const runs = [];
    const runStart = g => (adjust ? (g.approachStart ?? g.start) : g.start) + OVERLAP;
    const runEnd = g => (adjust ? (g.approachEnd ?? g.end) : g.end) - OVERLAP;
    if (!closed) runs.push({ from: 0, to: runStart(gates[0]), right: gates[0] });
    for (let i = 0; i < gates.length - 1; i++)
        runs.push({ from: runEnd(gates[i]), to: runStart(gates[i + 1]), left: gates[i], right: gates[i + 1] });
    const last = gates.at(-1);
    runs.push(
        closed
            ? { from: runEnd(last), to: length + runStart(gates[0]), left: last, right: gates[0] }
            : { from: runEnd(last), to: length, left: last },
    );
    const poses = [],
        adjacency = new Map(),
        pinned = new Set(),
        gateTerminals = new Set(),
        allowed = new Map(gates.map(g => [g, new Set()]));
    let endpointOverhang = 0,
        spacingAdjustment = 0;
    for (const run of runs) {
        const total = run.to - run.from;
        fail(total > 0, 'Gate terminals leave no stake run');
        let span = 0,
            fit = null,
            runGap = gap,
            adjusted = null;
        const stakes = [];
        // Each terminal is fixed at exactly 25mm overlap. Only an external
        // open endpoint can absorb the legacy 25mm overhang.
        const maxExtra = run.left && run.right ? GATE_FIT : END_OVERHANG;
        for (let i = poses.length; i < PALISADE_LIMIT - 2 * gates.length; i++) {
            const stake = choice(i);
            stakes.push(stake);
            span += stake.length_along_wall_m + (stakes.length > 1 ? gap : 0);
            const extra = span - total;
            if (extra >= -GATE_FIT && extra <= maxExtra + GATE_FIT) {
                fit = extra;
                break;
            }
            const joins = stakes.length - 1;
            if (adjust && joins && gap !== 0) {
                const candidate = gap - extra / joins;
                if (
                    candidate * gap > EPS &&
                    candidate >= -0.1 &&
                    candidate <= 1 &&
                    Math.abs(candidate - gap) <= GATE_GAP_ADJUSTMENT + EPS &&
                    (!adjusted || Math.abs(candidate - gap) < Math.abs(adjusted.gap - gap))
                )
                    adjusted = { gap: candidate, count: stakes.length };
            }
            if (extra > maxExtra + GATE_FIT + (adjust ? GATE_GAP_ADJUSTMENT * joins : 0)) break;
        }
        if (fit === null && adjusted) {
            fit = 0;
            runGap = adjusted.gap;
            stakes.length = adjusted.count;
            spacingAdjustment = Math.max(spacingAdjustment, Math.abs(runGap - gap));
        }
        fail(
            fit !== null,
            'Gate-adjacent run ' +
                total.toFixed(3) +
                ' m cannot fit this stake sequence at the requested spacing and fixed 25 mm terminal overlap; adjust gate distance, endpoint, or variants',
        );
        const first = poses.length;
        let d = run.from + half(stakes[0]) - (run.left ? 0 : fit);
        for (let i = 0; i < stakes.length; i++) {
            if (i) d += stakePitch(stakes[i - 1], stakes[i], runGap);
            const p = stakeAt(area, points, length, closed, d, stakes[i], offset(poses.length));
            if (i) adjacency.set(poses.length - 1 + ':' + poses.length, runGap);
            poses.push(p);
        }
        const last = poses.length - 1;
        const room = run.left?.bent && run.right?.bent ? Math.floor(stakes.length / 2) : stakes.length;
        if (run.left?.bent) bendApproach(area, poses, first, last, run.left, 1, Math.min(room, approachCount));
        if (run.right?.bent) bendApproach(area, poses, first, last, run.right, -1, Math.min(room, approachCount));
        const terminal = (g, p, side) => {
            const q = local(g, p),
                target = g.spec.terminals[side < 0 ? 0 : 1] + side * (half(p.stake) - OVERLAP);
            fail(
                Math.abs(q.x - target) <= GATE_LINE && Math.abs(q.y) <= GATE_LINE && turn(g.bearing, p.bearing) <= GATE_ANGLE,
                'Gate ' + g.marker.id + ' terminal stake is not aligned; choose a nearby station with a safe approach',
            );
            fail(Math.abs(area.floorAt(p.x, p.y) - g.z) <= SILL_LEVEL, 'Gate ' + g.marker.id +
                (g.marker.bermMode === 'through' ? ' Through berm requires level original ground at the terminal supports.' : ' terminal ground is not level with sill'));
            // Frame terminal position is known, but frame PWK width/mesh
            // shape are not supplied. Do not claim native collision contact.
            allowed.get(g).add(p);
        };
        pinned.add(first);
        pinned.add(poses.length - 1);
        if (run.left) {
            gateTerminals.add(first);
            terminal(run.left, poses[first], 1);
        } else fail(contains(poses[first], points[0]), 'Open endpoint is outside stake support');
        if (run.right) {
            gateTerminals.add(poses.length - 1);
            terminal(run.right, poses.at(-1), -1);
        } else fail(contains(poses.at(-1), points.at(-1)), 'Open endpoint is outside stake support');
        if (!run.left || !run.right) endpointOverhang = Math.max(endpointOverhang, Math.max(0, fit));
    }
    fail(
        settings.offsets.every(([i]) => i < poses.length),
        'Per-stake lowering refers to a stake outside the fitted run',
    );
    const adjacent = (i, j) => adjacency.has(i + ':' + j);
    if (closed) {
        // Gated runs start after a gate, so the physical spline seam lies
        // inside the last (wrapped) run, not between the first/last poses.
        const seam = poses.findIndex(p => p.distance >= length);
        if (seam > 0 && adjacent(seam - 1, seam)) {
            pinned.add(seam - 1);
            pinned.add(seam);
        }
    }
    const joinGap = (i, j) => adjacency.get(i + ':' + j);
    const validate = (candidates, gaps = joinGap, varying = false) => {
        checkJoins(area, candidates, adjacent, gaps, adjust || varying);
        for (const g of gates)
            for (const p of candidates) {
                const q = local(g, p);
                fail(
                    q.x <= g.spec.terminals[0] + EPS ||
                        q.x >= g.spec.terminals[1] - EPS ||
                        Math.abs(q.y) > Math.max(0.65, ...g.spec.openLeafCollision.map(b => b[4])),
                    'Stake centre falls inside a gate opening',
                );
                if (!allowed.get(g).has(p))
                    fail(
                        overlap(p.bounds, g.bounds) <= EPS && overlap(p.pwkBounds, g.bounds) <= EPS,
                        'Palisade stake intersects a gate opening or swing apron',
                    );
            }
    };
    validate(poses);
    const spaced = varySpacing(area, data, poses, pinned, adjacent, joinGap, validate);
    const varied = varyLean(area, data, spaced, gateTerminals, adjacent, candidates =>
        validate(candidates, (i, j) => {
            const gap = joinGap(i, j);
            const delta = (spaced.poses[i].distance - poses[i].distance) - (spaced.poses[j].distance - poses[j].distance);
            return gap > 0 ? gap + Math.abs(delta) : gap;
        }, spaced.poses !== poses),
    );
    return { settings, ...varied, gates, length, endpointOverhang, spacingAdjustment, seamAdjustment: 0 };
}
// Explicit draft-only endpoint fit. Only two-anchor straight ungated
// courses qualify. No automatic adjustment of saved geometry or spacing.
export function fitStraightPalisadeEnd(area, record, endpoint = 1, validate = () => {}, options = {}) {
    fail(endpoint === 0 || endpoint === 1, 'Choose a straight spline endpoint');
    const { closed, settings, points, length } = course(area, record);
    fail(!closed && record.anchors.length === 2 && !settings.gates?.length, 'Fit straight end requires an ungated two-node open spline');
    const [a, b] = record.anchors,
        dx = b.x - a.x,
        dy = b.y - a.y,
        n = dm.hypot(dx, dy);
    fail(
        n > EPS && Math.abs(length - n) < 0.00001 && points.every(p => Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / n < 0.00001),
        'Fit straight end requires a straight spline',
    );
    const candidates = legalSpans(settings, length);
    let reason = '';
    for (const fit of candidates.slice(0, 4)) {
        const fixed = record.anchors[1 - endpoint];
        const sign = endpoint === 1 ? 1 : -1;
        if (Math.abs(fit - length) > 1.65 + EPS) {
            reason = 'nearest legal span exceeds the 1.65 m endpoint correction limit (2–512 stakes and explicit lowering retained)';
            continue;
        }
        const next = record.anchors.map((p, i) => {
            const q = { ...p };
            if (i === endpoint) {
                q.x = fixed.x + (sign * dx * fit) / n;
                q.y = fixed.y + (sign * dy * fit) / n;
            }
            for (const key of ['incoming', 'outgoing']) if (p[key]) q[key] = { x: (p[key].x * fit) / n, y: (p[key].y * fit) / n };
            return q;
        });
        try {
            const plan = planPalisade(area, { ...record, anchors: next }, options);
            validate(next);
            return { anchors: next, length: plan.length, delta: plan.length - length };
        } catch (err) {
            reason = err.message;
        }
    }
    throw new Error('No nearby valid straight length at the requested spacing' + (reason ? ': ' + reason : ''));
}
// Same legal sequence and seed as the authoritative planner.
function legalSpans(settings, length) {
    const gap = stakeGap(settings),
        spans = [];
    let span = 0;
    for (let i = 0; i < PALISADE_LIMIT; i++) {
        const stake = byRef.get(
            settings.variants[
                settings.mode === 'cycle'
                    ? i % settings.variants.length
                    : Math.floor(random(settings.seed, i, 0) * settings.variants.length)
            ],
        );
        span += stake.length_along_wall_m + (i ? gap : 0);
        if (i >= 1 && settings.offsets.every(([k]) => k <= i)) spans.push(span);
        if (span > length + 2 && spans.length) break;
    }
    return spans.sort((a, b) => Math.abs(a - length) - Math.abs(b - length) || a - b);
}
function isStraight(data, anchors) {
    if (anchors.length !== 2) return false;
    const [a, b] = anchors,
        dx = b.x - a.x,
        dy = b.y - a.y,
        n = dm.hypot(dx, dy);
    return (
        n > EPS &&
        Math.abs(data.length - n) < 0.00001 &&
        data.points.every(p => Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / n < 0.00001)
    );
}
// Solve nearby legal arc lengths by moving one terminal along the requested
// tangent. Freeze effective used handles; other cubic segments stay intact.
// Only sample the affected cubic for the root search, not the entire course.
function fitTerminal(area, record, data, endpoint, validate) {
    const raw = record.anchors,
        last = raw.length - 1,
        p = raw[endpoint],
        neighbor = raw[endpoint === 0 ? 1 : last - 1];
    const h = handles(raw, endpoint, false),
        inward = endpoint === 0 ? h.outgoing : h.incoming;
    const sampled = endpoint === 0 ? data.points[1] : data.points.at(-2);
    let dx = p.x - inward.x,
        dy = p.y - inward.y,
        n = dm.hypot(dx, dy);
    if (n < EPS) {
        dx = p.x - sampled.x;
        dy = p.y - sampled.y;
        n = dm.hypot(dx, dy);
    }
    fail(n > EPS, 'Terminal has no usable tangent');
    dx /= n;
    dy /= n;
    const bound = Math.min(1.65, dm.hypot(p.x - neighbor.x, p.y - neighbor.y) * 0.45);
    fail(bound > 0.0001, 'Terminal segment is too short to adjust safely');
    const fixed = raw.map((q, i) => {
        const k = handles(raw, i, false),
            next = { ...q };
        for (const key of ['incoming', 'outgoing']) {
            if ((key === 'incoming' && i === 0) || (key === 'outgoing' && i === last)) continue;
            next[key] = { x: k[key].x - q.x, y: k[key].y - q.y };
        }
        return next;
    });
    const candidate = d => fixed.map((q, i) => (i === endpoint ? { ...q, x: q.x + dx * d, y: q.y + dy * d } : q));
    const localSegment = anchors => (endpoint === 0 ? anchors.slice(0, 2) : anchors.slice(-2));
    function segmentLength(anchors) {
        const segment = localSegment(anchors);
        for (let i = 0; i < 2; i++) {
            const q = segment[i],
                k = handles(segment, i, false);
            const used = i === 0 ? k.outgoing : k.incoming;
            fail(
                [q, used].every(v => v.x >= 0 && v.x <= area.sizeX && v.y >= 0 && v.y <= area.sizeY),
                'Terminal control hull leaves the area',
            );
        }
        const points = sampleCurve(segment, 0.025, area, false);
        return points.slice(1).reduce((sum, q, i) => sum + dm.hypot(q.x - points[i].x, q.y - points[i].y), 0);
    }
    const unchanged = data.length - segmentLength(fixed);
    const evaluate = d => {
        try {
            return { d, length: unchanged + segmentLength(candidate(d)) };
        } catch {
            return null;
        }
    };
    const samples = Array.from({ length: 9 }, (_, i) => (i === 4 ? { d: 0, length: data.length } : evaluate((bound * (i - 4)) / 4)));
    // Search actual admissible span bands, not just exact length. The
    // existing planner allows up to 25 mm overhang per end; this shifts
    // stations slightly without changing any pitch or collision tolerance.
    const targets = legalSpans(data.settings, data.length)
        .slice(0, 6)
        .flatMap(span => [0.00002, 0.0125, 0.025, 0.04998].map(overhang => span - overhang))
        .filter(target => Math.abs(target - data.length) <= bound * 2 + EPS)
        .sort((a, b) => Math.abs(a - data.length) - Math.abs(b - data.length) || a - b);
    let reason = '',
        checked = 0;
    for (const target of targets) {
        const roots = [];
        for (let i = 1; i < samples.length; i++) {
            let a = samples[i - 1],
                b = samples[i];
            if (!a || !b || (a.length - target) * (b.length - target) > 0) continue;
            for (let j = 0; j < 24; j++) {
                const m = evaluate((a.d + b.d) / 2);
                if (!m) break;
                if ((a.length - target) * (m.length - target) <= 0) b = m;
                else a = m;
            }
            const best = Math.abs(a.length - target) < Math.abs(b.length - target) ? a : b;
            if (Math.abs(best.length - target) <= 0.00001) roots.push(best);
        }
        roots.sort((a, b) => Math.abs(a.d) - Math.abs(b.d) || a.d - b.d);
        for (const root of roots) {
            if (checked++ >= 12) break;
            const next = candidate(root.d);
            try {
                validate(next);
                return {
                    anchors: next,
                    notice:
                        'Terminal ' +
                        (endpoint === 0 ? 'start' : 'end') +
                        ' adjusted ' +
                        (root.d * 100).toFixed(2) +
                        ' cm along its tangent; other anchors and bends retained.',
                };
            } catch (err) {
                // Report the first real placement/ownership constraint,
                // rather than a later less useful numeric fit failure.
                if (!reason || (/cannot fit/.test(reason) && !/cannot fit/.test(err.message))) reason = err.message;
            }
        }
        if (checked >= 12) break;
    }
    throw new Error(
        'No legal terminal fit within ' +
            (bound * 100).toFixed(1) +
            ' cm' +
            (reason ? ': ' + reason : '; no reachable discrete stake span'),
    );
}
// Central draft fitter. No saved map mutation and no fitting on load/refresh.
// Strict gate positions and closure remain authoritative, not approximated.
export function fitPalisadeDraft(
    area,
    record,
    { start = record.anchors, part = 'settings', index = -1, gateReference = start, leanOptions = {} } = {},
    validate = anchors => planPalisade(area, { ...record, anchors }, leanOptions),
) {
    const raw = record.anchors,
        gates = record.profile.palisade.gates ?? [];
    const last = raw.length - 1,
        endpoint = part === 'anchor' && index === 0 ? 0 : last;
    if (gates.length) {
        const before = gateMarkerPositions(area, { ...record, anchors: gateReference });
        const after = gateMarkerPositions(area, record);
        fail(
            after.length === before.length &&
                after.every(
                    (g, i) =>
                        g.marker.id === before[i].marker.id &&
                        dm.hypot(g.x - before[i].x, g.y - before[i].y) <= EPS &&
                        turn(g.bearing, before[i].bearing) <= EPS,
                ),
            'This edit would move a gate; move the whole spline or edit the gate explicitly',
        );
    }
    // Reorient a previously straight two-node gesture before evaluating
    // its raw control hull. Otherwise obsolete explicit handles can make
    // a long or reversed diagonal drag look curved/out of bounds.
    let straightRaw = raw;
    if (!record.closed && !gates.length && raw.length === 2 && part === 'anchor' && start.length === 2) {
        try {
            if (isStraight(course(area, { ...record, anchors: start }), start)) {
                const ax = start[1].x - start[0].x,
                    ay = start[1].y - start[0].y;
                const bx = raw[1].x - raw[0].x,
                    by = raw[1].y - raw[0].y;
                const norm = ax * ax + ay * ay,
                    c = (ax * bx + ay * by) / norm,
                    k = (ax * by - ay * bx) / norm;
                straightRaw = raw.map((q, i) => {
                    const next = { ...q };
                    for (const key of ['incoming', 'outgoing']) {
                        const v = start[i][key];
                        if (v) next[key] = { x: c * v.x - k * v.y, y: k * v.x + c * v.y };
                    }
                    return next;
                });
            }
        } catch {
            /* Keep the requested curve. */
        }
    }
    let rawReason = '';
    try {
        validate(straightRaw);
    } catch (err) {
        rawReason = err.message;
    }
    if (record.closed || gates.length) {
        if (!rawReason) return { anchors: raw, notice: '' };
        throw new Error(
            rawReason +
                '; ' +
                (record.closed
                    ? 'closed seam requires an exact fitted perimeter'
                    : 'gated runs require exact terminal alignment and fitted lengths') +
                '. Automatic terminal fitting is unavailable for this course; adjust the outline or gate explicitly.',
        );
    }
    const data = course(area, { ...record, anchors: straightRaw });
    if (isStraight(data, straightRaw)) {
        if (!rawReason && straightRaw === raw && part !== 'anchor' && part !== 'append') return { anchors: raw, notice: '' };
        try {
            const fit = fitStraightPalisadeEnd(area, { ...record, anchors: straightRaw }, endpoint, validate, leanOptions);
            return { anchors: fit.anchors, notice: 'Endpoint snapped ' + (fit.delta * 100).toFixed(2) + ' cm; opposite endpoint fixed.' };
        } catch (err) {
            // A legal raw proposal may already fit with the original
            // overhang allowance even though its exact-span snap is blocked.
            if (!rawReason)
                return {
                    anchors: straightRaw,
                    notice: 'Exact-span snap unavailable: ' + err.message + '. Requested draft already passes the existing fit checks.',
                };
            throw err;
        }
    }
    if (!rawReason) return { anchors: straightRaw, notice: '' };
    try {
        return fitTerminal(area, { ...record, anchors: straightRaw }, data, endpoint, validate);
    } catch (err) {
        throw new Error('No safe fit along this drag/edit: ' + rawReason + '; ' + err.message);
    }
}
export function fitPalisadeDrag(area, record, start, part, index, validate) {
    return fitPalisadeDraft(area, record, { start, part, index }, validate);
}

/** The measured six-stake catalogue qualifies one uniform stock at a right
 * angle. Keep all mixed-stock, authored gap/wear, gate and berm profiles on
 * the general fitter, never silently override settings to force this fit. */
export function measuredWoodOutline(area, record, settings = palisadeSettings(record.profile?.palisade)) {
    const { anchors, closed, shapePreset } = record;
    const isOpen = closed !== true && shapePreset === 'open-polyline' && anchors.length === 3;
    const isSquare = closed === true && shapePreset === 'square' && anchors.length === 4;
    if ((!isOpen && !isSquare) || new Set(settings.variants).size !== 1 ||
        stakeGap(settings) !== -0.025 || settings.lower || settings.offsets.length || settings.gates?.length ||
        settings.imperfection || settings.leanDeg || settings.tilt || settings.angleImperfection || settings.berm)
        return null;
    const stock = byRef.get(settings.variants[0]);
    if (isOpen) {
        const [start, corner, end] = anchors;
        const incoming = dm.atan2(corner.y - start.y, corner.x - start.x);
        const outgoing = dm.atan2(end.y - corner.y, end.x - corner.x);
        if (Math.abs(turn(outgoing, incoming) - Math.PI / 2) > Math.PI / 12) return null;
        return sharpWoodCourse(area, start, corner, end, 'open-polyline', stock);
    }
    // A saved shape can be translated/rotated. Derive the square's centre
    // and one vertex, never its axis-aligned bounding rectangle.
    const centre = { x: anchors.reduce((n,p)=>n+p.x,0)/4, y: anchors.reduce((n,p)=>n+p.y,0)/4 };
    const widths = anchors.map((p,i)=>dm.hypot(anchors[(i+1)%4].x-p.x, anchors[(i+1)%4].y-p.y));
    if (Math.max(...widths) - Math.min(...widths) > 1e-5 || widths[0] < 0.01) return null;
    for (let i=0;i<4;i++) {
        const a=anchors[i], b=anchors[(i+1)%4], c=anchors[(i+2)%4];
        if (Math.abs((b.x-a.x)*(c.x-b.x)+(b.y-a.y)*(c.y-b.y)) > 1e-5) return null;
    }
    return sharpWoodCourse(area, centre, null, anchors[0], 'square', stock);
}

export function planPalisade(area, record, { leanQualified = false } = {}) {
    const data = course(area, record);
    const { closed, settings, points, length } = data;
    fail(
        (settings.leanDeg === undefined && !settings.tilt && !settings.angleImperfection) || leanQualified === true,
        'Authored lean requires the qualified native rotation and restore contract',
    );
    const measured = measuredWoodOutline(area, record, settings);
    if (measured) {
        const poses = measured.poses.map(p => {
            const placed = { ...p, stake: byRef.get(p.blueprint), zOffset: 0 };
            placed.bounds = footprint(placed);
            placed.pwkBounds = footprint(placed, palisadePWK(placed.stake));
            return placed;
        });
        return { settings, poses, gates: [], measured: true,
            length: measured.path.slice(1).reduce((d,p,i)=>d+dm.hypot(p.x-measured.path[i].x,p.y-measured.path[i].y),0),
            endpointOverhang: 0, seamAdjustment: 0 };
    }
    const gap = stakeGap(settings);
    const offsets = new Map(settings.offsets);
    const offset = i => (offsets.get(i) ?? -Math.round(random(settings.seed, i, 1) * settings.lower * 1000) / 1000) || 0;
    const choice = i => chosenStake(settings, i);
    if (settings.gates?.length) return gatedCourse(area, data, choice, offset);
    const stakes = [];
    let span = 0,
        fit = null;
    for (let i = 0; i < PALISADE_LIMIT; i++) {
        const s = choice(i);
        stakes.push(s);
        span += s.length_along_wall_m + (i ? gap : 0);
        if (i === 0) continue;
        const difference = span + (closed ? gap : 0) - length;
        if (closed ? Math.abs(difference) <= SEAM_TOLERANCE + EPS : difference >= -EPS && difference <= 2 * END_OVERHANG + EPS) {
            fit = { difference, stakes: [...stakes] };
            break;
        }
        if (difference > (closed ? SEAM_TOLERANCE : 2 * END_OVERHANG) + EPS) break;
    }
    fail(
        fit,
        'Palisade length ' +
            length.toFixed(3) +
            ' m cannot fit this stake sequence at the requested spacing. Adjust endpoint/shape, spacing, variants or seed (max 512 stakes).',
    );
    fail(
        settings.offsets.every(([i]) => i < fit.stakes.length),
        'Per-stake lowering refers to a stake outside the fitted run',
    );
    // Exact straight pitch for every consecutive pair. Open endpoints may
    // overhang at most 25 mm each; a closed seam may differ by at most 5 mm.
    let d = closed ? stakePitch(fit.stakes.at(-1), fit.stakes[0], gap) / 2 : half(fit.stakes[0]) - fit.difference / 2;
    const poses = fit.stakes.map((stake, i) => {
        if (i) d += stakePitch(fit.stakes[i - 1], stake, gap);
        return stakeAt(area, points, length, closed, d, stake, offset(i));
    });
    if (!closed)
        fail(
            contains(poses[0], points[0]) && contains(poses.at(-1), points.at(-1)),
            'Palisade endpoint outside stake support; adjust the endpoint tangent',
        );
    const adjacent = (i, j) => j === i + 1 || (closed && i === 0 && j === poses.length - 1);
    const joinGap = () => gap;
    const validate = (candidates, gaps = joinGap, varying = false) => checkJoins(area, candidates, adjacent, gaps, varying);
    validate(poses);
    const spaced = varySpacing(area, data, poses, new Set([0, poses.length - 1]), adjacent, joinGap, validate);
    const varied = varyLean(area, data, spaced, new Set(), adjacent, candidates =>
        validate(candidates, (i, j) => {
            const gap = joinGap(i, j);
            const delta = (spaced.poses[i].distance - poses[i].distance) - (spaced.poses[j].distance - poses[j].distance);
            return gap > 0 ? gap + Math.abs(delta) : gap;
        }, spaced.poses !== poses),
    );
    return {
        settings,
        ...varied,
        gates: [],
        length,
        endpointOverhang: closed ? 0 : Math.max(0, fit.difference / 2),
        seamAdjustment: closed ? -fit.difference : 0,
    };
}

// Ownership is the existing saved curve and saved group, not a parallel map.
// Exact saved Thing records detect manual property edits, removals and moves.
export function ownedPalisade(area, old) {
    if (!old) return { group: null, members: [], gates: [] };
    const owned = old.generation;
    fail(
        owned?.kind === 'palisade' &&
            owned.version === 1 &&
            Array.isArray(owned.members) &&
            owned.members.length >= 2 &&
            owned.members.length <= PALISADE_LIMIT,
        'Palisade ownership missing; inspect or restore the saved group',
    );
    const group = area.groups.find(g => g.id === owned.groupId);
    const ids = owned.members.map(t => 'thing:' + t.id);
    fail(
        group && equal(group.members, ids) && new Set(ids).size === ids.length,
        'Palisade group membership changed; Undo the manual change before regeneration',
    );
    const stone = old.profile?.monolith, cedar = old.profile?.cedarRail === true;
    const modular = old.profile?.modularBarrier;
    const stock = modular ? modularBarrierBlueprints(modular, old.shapePreset ?? 'road') : null;
    const gates = owned.gates ?? [],
        markers = stone || cedar || stock ? [] : (palisadeSettings(old.profile.palisade).gates ?? []);
    const pairIds = new Set();
    fail(Array.isArray(gates) && gates.length === markers.length, 'Invalid saved gate ownership');
    for (const marker of markers) {
        const match = gates.filter(g => g.id === marker.id && g.kind === marker.kind);
        fail(match.length === 1, 'Missing or ambiguous saved gate pair');
        const pair = match[0],
            spec = gateByKind.get(marker.kind);
        const frame = owned.members.find(t => t.id === pair.frameId),
            door = owned.members.find(t => t.id === pair.doorId);
        fail(
            frame &&
                door &&
                frame.kind === 'placeable' &&
                frame.blueprint === spec.frame &&
                door.kind === 'door' &&
                door.blueprint === spec.door &&
                frame.x === door.x &&
                frame.y === door.y &&
                frame.z === door.z &&
                frame.bearing === door.bearing &&
                (frame.zOffset ?? 0) === 0 &&
                (door.zOffset ?? 0) === 0 &&
                !Object.hasOwn(frame, 'scale') &&
                !Object.hasOwn(door, 'scale') &&
                !pairIds.has(frame.id) &&
                !pairIds.has(door.id),
            'Saved gate pair is detached or invalid',
        );
        pairIds.add(frame.id);
        pairIds.add(door.id);
    }
    if (cedar) {
        const wanted = old.profile.cedarGateBay != null ? 1 : 0;
        fail(owned.members.filter(t => t.blueprint === CEDAR_GATE.frame && t.kind === 'placeable').length === wanted &&
            owned.members.filter(t => t.blueprint === CEDAR_GATE.leaf && t.kind === 'door').length === wanted,
            'Invalid saved Cedar gate ownership');
    }
    for (const expected of owned.members) {
        fail(
            stock
                ? expected?.tag === 'fx_modular_' + expected.id && expected.kind === 'placeable' && stock.has(expected.blueprint)
                : cedar
                ? expected?.tag === 'fx_cedar_' + expected.id && (
                    (expected.kind === 'placeable' && (Object.values(CEDAR_BLUEPRINTS).includes(expected.blueprint) ||
                        expected.blueprint === CEDAR_GATE.frame)) ||
                    (expected.kind === 'door' && expected.blueprint === CEDAR_GATE.leaf))
                : stone
                ? expected?.tag === 'fx_monolith_' + expected.id && expected.kind === 'placeable' &&
                  (stone.template
                      ? MONOLITH_ASSETS.some(asset => asset.ref === expected.blueprint)
                      : expected.blueprint === stone.ref)
                : expected?.tag === 'fx_palisade_' + expected.id &&
                  (pairIds.has(expected.id) || (expected.kind === 'placeable' && byRef.has(expected.blueprint))),
            'Invalid palisade ownership record',
        );
        const matches = area.things.filter(t => t.id === expected.id);
        fail(
            matches.length === 1 && equal(matches[0], expected),
            'Palisade member changed; Undo the manual edit before regeneration (no members overwritten)',
        );
    }
    return { group, members: owned.members, gates };
}

// Preserve exact records of untouched stakes during a station-only move.
// Reject mixed-sequence changes that would propagate beyond adjacent runs.
function gateMoveStakes(area, old, record, plan, oldStakes, options) {
    if (!old?.profile?.palisade || !equal(old.anchors, record.anchors) || !!old.closed !== !!record.closed) return null;
    const { gates: a = [], ...ap } = palisadeSettings(old.profile.palisade);
    const { gates: b = [], ...bp } = plan.settings;
    if (!equal(ap, bp) || a.length !== b.length || !a.length || !a.every(g => b.some(h => h.id === g.id && h.kind === g.kind))) return null;
    const moved = a.filter(g => b.find(h => h.id === g.id).distance !== g.distance);
    if (moved.length !== 1) return null;
    fail(
        a.every((g, i) => g.id === b[i].id),
        'A gate cannot cross another gate or the closed seam',
    );
    const k = a.findIndex(g => g.id === moved[0].id),
        length = plan.length;
    const previous = planPalisade(area, old, options);
    const left = a[k - 1]?.distance ?? (record.closed ? a.at(-1).distance : 0);
    const right = a[k + 1]?.distance ?? (record.closed ? a[0].distance : length);
    const affected = p => {
        if (record.closed && a.length <= 2) return true;
        const s = record.closed ? ((p.distance % length) + length) % length : p.distance;
        return left < right ? s >= left && s <= right : s >= left || s <= right;
    };
    const same = (p, q) =>
        p.stake.resref === q.stake.resref &&
        dm.hypot(p.x - q.x, p.y - q.y) <= EPS &&
        turn(p.bearing, q.bearing) <= EPS &&
        p.zOffset === q.zOffset &&
        p.leanMilliDegrees === q.leanMilliDegrees &&
        p.tiltMilliDegrees === q.tiltMilliDegrees;
    const records = new Map(),
        used = new Set();
    for (let j = 0; j < plan.poses.length; j++) {
        const p = plan.poses[j],
            i = previous.poses.findIndex((q, i) => !used.has(i) && same(p, q));
        if (i >= 0) {
            records.set(j, { exact: oldStakes[i] });
            used.add(i);
        } else fail(affected(p), 'Gate move would alter a non-adjacent stake run; choose another station');
    }
    for (let i = 0; i < previous.poses.length; i++)
        fail(used.has(i) || affected(previous.poses[i]), 'Gate move would alter a non-adjacent stake run; choose another station');
    const available = oldStakes.filter((_, i) => !used.has(i)).map(t => t.id);
    for (let j = 0; j < plan.poses.length; j++) if (!records.has(j)) records.set(j, { id: available.shift() });
    return records;
}

// Only the four material choices in the Palisade panel are interchangeable.
export function palisadeConstruction(profile) {
    if (!profile || profile.dryStone || profile.cedarRail) return null;
    if (profile.monolith) return profile.monolith.barrier === true && !profile.monolith.template ? 'stone' : null;
    if (profile.modularBarrier) {
        const { style } = profile.modularBarrier;
        return style === 'tied' || style === 'crib' ? style : null;
    }
    return profile.palisade ? 'wood' : null;
}

export function palisadeReplacementBlock(record) {
    if (!record?.generation || !palisadeConstruction(record.profile)) return 'This saved barrier cannot change construction.';
    if (record.profile.palisade?.berm || record.profile.palisade?.gates?.length || record.generation.gates?.length ||
        record.generation.heights !== undefined || record.runs?.length)
        return 'Remove the saved gates or berm before changing the palisade construction.';
    if (record.profile.modularBarrier?.catwalk) return 'Remove the saved catwalk before changing the palisade construction.';
    return '';
}

export function preparePalisade(area, old, record, originals = [], options = {}) {
    const owned = ownedPalisade(area, old);
    const remove = new Set(owned.members.map(t => t.id));
    const kept = area.things.filter(t => !remove.has(t.id));
    const groups = area.groups.filter(g => g !== owned.group);
    const from = palisadeConstruction(old?.profile), to = palisadeConstruction(record?.profile);
    const replacing = from && to && from !== to;
    if (replacing) {
        const blocked = palisadeReplacementBlock(old);
        fail(!blocked, blocked);
        fail(!record.profile.palisade?.berm && !record.profile.palisade?.gates?.length && !record.profile.modularBarrier?.catwalk,
            'Apply the new construction first, then add gates, a berm or a catwalk.');
        // Group references stay stable. A different native component never
        // inherits a replaced Thing's ID or tag; protect references we can see.
        const tags = new Set(owned.members.map(t => t.tag.toLowerCase()));
        const mentions = value => typeof value === 'string' ? tags.has(value.toLowerCase())
            : !!value && typeof value === 'object' && Object.values(value).some(mentions);
        fail(!groups.some(g => g.members.some(id => id.startsWith('thing:') && remove.has(Number(id.slice(6))))) &&
            ![...kept, ...area.objects, ...originals].some(t => {
                if (t.key && area.originals?.removed?.includes(t.key)) return false;
                const edit = t.key ? area.originals?.edited?.[t.key] : null;
                return mentions(edit?.fields ? { ...t.fields, ...edit.fields } : t.fields) || mentions(edit?.vars ?? t.vars);
            }), 'Another map object references a generated member. Resolve the reference before changing construction.');
    }
    const prior = replacing ? { ...owned, members: [] } : owned;
    if (record?.profile.monolith) return prepareMonolithCourse(area, record, originals, prior, kept, groups);
    if (record?.profile.modularBarrier) {
        const plan = planModularBarrier(area, record);
        return prepareGeneratedPlaceableCourse(area, record, originals, prior, kept, groups, plan.poses, 'modular', plan.label);
    }
    if (record?.profile.cedarRail) {
        const plan = planCedarRailFence(area, record.anchors, !!record.closed, record.profile.cedarGateBay, record.profile.cedarAngularTurn);
        const pitchIssue = cedarRailPitchIssue(plan, options.cedarPitchQualified === true);
        fail(!pitchIssue, pitchIssue);
        const poses = [...plan.posts, ...plan.rails].map(({ piece, x, y, z, bearing, pitch }) => ({
            x, y, bearing, vars: cedarPitchVars(pitch), zOffset: Math.round((z - area.floorAt(x, y)) * 1e6) / 1e6, blueprint: CEDAR_BLUEPRINTS[piece],
        }));
        if (plan.gate) for (const { x, y, bearing, kind, blueprint } of [plan.gate.frame, plan.gate.leaf])
            poses.push({ x, y, bearing, kind, blueprint, zOffset: 0 });
        return prepareGeneratedPlaceableCourse(area, record, originals, owned, kept, groups, poses, 'cedar', 'Cedar rail fence');
    }
    const settings = record && palisadeSettings(record.profile?.palisade);
    const gatesOnBerm = settings?.berm && settings.gates?.length ? gateMarkerPositions(area, record) : [];
    const terrain = prepareBarrierBerm(area, old, record && { ...record, profile: { ...record.profile, palisade: settings } }, gatesOnBerm);
    if (!record)
        return {
            members: [],
            removed: remove,
            record: null,
            apply() {
                terrain?.apply();
                area.things = kept;
                area.groups = groups;
            },
        };
    const ground = terrain?.shadow ?? area;
    const plan = planPalisade(ground, record, options);
    if (terrain) {
        plan.bermPreview = terrain.heights;
        plan.bermGround = ground;
    }
    const native = originals
        .filter(t => !area.originals?.removed.includes(t.key))
        .map(t => ({
            ...t,
            ...area.originals?.moved[t.key],
            ...area.originals?.edited[t.key],
            blueprint: t.resref,
        }));
    const otherGates = [...kept, ...native]
        .filter(t => gateByBlueprint.has(t.blueprint))
        .map(t => gateEnvelope({ ...t, bearing: t.bearing ?? 0, spec: gateByBlueprint.get(t.blueprint) }));
    fail(otherGates.length <= 4096, 'Too many existing gate pieces to check safely');
    for (const g of plan.gates) for (const b of otherGates) fail(overlap(g.bounds, b) <= EPS, 'Gate overlaps an existing unowned gate');
    for (const pose of plan.poses)
        for (const b of otherGates)
            fail(overlap(pose.bounds, b) <= EPS && overlap(pose.pwkBounds, b) <= EPS, 'Stake overlaps an existing unowned gate');
    const otherStakes = [...kept, ...native]
        .filter(t => t.kind === 'placeable' && byRef.has(t.blueprint))
        .map(t => {
            const stake = byRef.get(t.blueprint),
                pose = { ...t, bearing: t.bearing ?? 0, stake };
            const angle = readLeanVars(t) ?? 0, tilt = readTiltVars(t) ?? 0;
            const visual = angle || tilt ? angledFootprint(pose, angledCorners(pose, angle, tilt)) : footprint(pose);
            return { visual, pwk: footprint(pose, palisadePWK(stake)) };
        });
    fail(otherStakes.length <= 4096, 'Too many existing palisade stakes to check safely');
    for (const pose of plan.poses)
        for (const other of otherStakes)
            fail(
                overlap(pose.bounds, other.visual) <= EPS && overlap(pose.pwkBounds, other.pwk) <= EPS,
                'Palisade intersects an existing unowned stake; move the spline or remove the obstruction explicitly',
            );
    for (const g of plan.gates)
        for (const other of otherStakes)
            fail(
                overlap(g.bounds, other.visual) <= EPS && overlap(g.bounds, other.pwk) <= EPS,
                'Gate opening intersects an existing unowned stake',
            );
    let next = area.nextThingId;
    fail(
        Number.isSafeInteger(next) && next > 0 && next <= 0xffffffff && area.things.every(t => Number.isSafeInteger(t.id) && t.id < next),
        'Invalid Thing allocation counter',
    );
    const groupId = owned.group?.id ?? 'palisade-' + record.id;
    fail(/^[a-zA-Z0-9_-]{1,80}$/.test(groupId) && !groups.some(g => g.id === groupId), 'Invalid or conflicting palisade group identity');
    const tags = new Set([...kept, ...area.objects, ...native].map(t => String(t.tag ?? '').toLowerCase()));
    const oldStakes = prior.members.filter(t => byRef.has(t.blueprint));
    const thing = (p, kind, blueprint, previous) => {
        const id = previous ?? next++;
        fail(id < 0xffffffff && next <= 0xffffffff, 'Palisade Thing ID overflow');
        const tag = 'fx_palisade_' + id;
        fail(!tags.has(tag), 'Palisade generated tag collision');
        tags.add(tag);
        return {
            id,
            kind,
            blueprint,
            x: p.x,
            y: p.y,
            bearing: p.bearing,
            ...(kind === 'placeable' ? { zOffset: p.zOffset ?? 0 } : {}),
            tag,
            vars: p.leanMilliDegrees === undefined ? [] : leanVars(p.leanMilliDegrees, p.tiltMilliDegrees),
            fields: kind === 'placeable' ? { Static: 0, Useable: 1 } : {},
        };
    };
    const gateMove = terrain ? null : gateMoveStakes(area, old, record, plan, oldStakes, options);
    const members = plan.poses.map((p, i) => {
        const match = gateMove?.get(i);
        // Still register the old tag through the existing allocator guard.
        const placed = thing(p, 'placeable', p.stake.resref, gateMove ? (match.exact?.id ?? match.id) : oldStakes[i]?.id);
        return match?.exact ? copy(match.exact) : placed;
    });
    const gates = plan.gates.map(g => {
        const previous = owned.gates.find(x => x.id === g.marker.id);
        let frame = thing(g, 'placeable', g.spec.frame, previous?.frameId);
        let door = thing(g, 'door', g.spec.door, previous?.doorId);
        if (gateMove && previous && old.profile.palisade.gates.some(m => m.id === g.marker.id && m.distance === g.marker.distance)) {
            frame = copy(owned.members.find(t => t.id === previous.frameId));
            door = copy(owned.members.find(t => t.id === previous.doorId));
        }
        members.push(frame, door);
        return { id: g.marker.id, kind: g.marker.kind, frameId: frame.id, doorId: door.id };
    });
    fail(members.length >= 2 && members.length <= PALISADE_LIMIT, 'Palisade needs 2–512 owned Things including gate pieces');
    const saved = {
        ...record,
        profile: { ...record.profile, palisade: plan.settings },
        ...(terrain ? { runs: terrain.runs, ...(terrain.texture ? { texture: terrain.texture } : {}) } : {}),
        generation: {
            version: 1, kind: 'palisade', groupId, members: copy(members),
            ...(gates.length ? { gates } : {}),
            ...(settings.berm ? { heights: terrain.heights } : {}),
        },
    };
    return {
        record: saved,
        members,
        removed: remove,
        plan,
        apply() {
            terrain?.apply();
            area.things = [...kept, ...members];
            area.nextThingId = next;
            area.groups = [...groups, { id: groupId, name: owned.group?.name ?? 'Palisade', members: members.map(t => 'thing:' + t.id) }];
        },
    };
}
