// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { SPACING } from './area.js';
import { angularFenceRun, curvePoint, handles, sampleCurve, validateAnchors } from './paint-curve.js';

const INCH = 0.0254;
export const CEDAR_RAIL_LENGTH = 72 * INCH;
export const CEDAR_POST_HEIGHT = 48 * INCH;
export const CEDAR_MAX_PITCH_MD = 40000;
// Native storage rounds to a millidegree. Let a Float32 terrain profile
// round to exactly 40.000°; don't fit a bay that would encode as 40.001°.
const MAX_PITCH = (CEDAR_MAX_PITCH_MD + 0.499) * Math.PI / 180000;
const LENGTH = CEDAR_RAIL_LENGTH;
export const CEDAR_BLUEPRINTS = Object.freeze({
    post: 'fx_cdf_post', rail_a: 'fx_cdf_rail_a', rail_b: 'fx_cdf_rail_b', rail_c: 'fx_cdf_rail_c',
});
// Measured R01 UTP frame and UTD hinge: local +X runs along the fence.
// Only the saved construction owns its native stock; matching the model name is never enough.
export const savedAngularCedar = c => c?.shapePreset === 'open-zigzag' && c.authoringOnly === true &&
    c.featureKind === 'palisade' && c.profile?.cedarRail === true && c.generation?.kind === 'palisade';
export const angularCedarOwnsThing = (area, id) => Number.isInteger(id) &&
    (area?.paintCurves ?? []).some(c => savedAngularCedar(c) && c.generation.members?.some(member => member.id === id));

/** Render/pick segments from the matching native pieces, not inferred spline handles or a new fitted run. */
export function cedarSavedStockLines(area, curve, visible = () => true) {
    if (!curve?.generation?.members) return [];
    const refs = new Set(Object.values(CEDAR_BLUEPRINTS));
    const actual = new Map(area.things.map(t => [t.id, t]));
    return curve.generation.members.flatMap(expected => {
        const t = actual.get(expected.id);
        if (!t || t.kind !== 'placeable' || !refs.has(t.blueprint) ||
            !visible(t.id) || t.blueprint !== expected.blueprint ||
            !['x', 'y', 'zOffset', 'bearing'].every(key => (t[key] ?? 0) === (expected[key] ?? 0)) ||
            readCedarRailPitch(t) !== readCedarRailPitch(expected)) return [];
        const z = area.floorAt(t.x, t.y) + (t.zOffset ?? 0);
        if (t.blueprint === CEDAR_BLUEPRINTS.post)
            return [{ id: 'thing:' + t.id, points: [{ x: t.x, y: t.y, height: z }, { x: t.x, y: t.y, height: z + CEDAR_POST_HEIGHT }] }];
        const pitch = readCedarRailPitch(t), bearing = t.bearing ?? 0;
        const run = CEDAR_RAIL_LENGTH * dm.cos(pitch);
        return [{ id: 'thing:' + t.id, points: [{ x: t.x, y: t.y, height: z }, {
            x: t.x + run * dm.cos(bearing), y: t.y + run * dm.sin(bearing), height: z + CEDAR_RAIL_LENGTH * dm.sin(pitch),
        }] }];
    });
}

/** Before the authored-alignment fix, the editor wrote its alternating stock stations into anchors and
 * kept the original only in memory. Detect that obsolete representation, without guessing an original
 * guide from an ordinary edited curve. One or two small historical station edits can survive that save. */
export function legacyCedarStockOutline(curve) {
    if (!savedAngularCedar(curve) || curve.profile.cedarAngularTurn != null || curve.profile.cedarGateBay != null) return null;
    const a = curve.anchors ?? [];
    if (a.length < 5 || a.length > 48 || a.length % 2 !== 1 ||
        !a.every(p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
            [p.incoming, p.outgoing].every(h => h && h.x === 0 && h.y === 0))) return null;
    const posts = (curve.generation.members ?? []).filter(t => t.kind === 'placeable' && t.blueprint === CEDAR_BLUEPRINTS.post);
    const gap = (p, q) => dm.hypot(p.x - q.x, p.y - q.y);
    if (posts.length !== a.length || !posts.every((p, i) => gap(p, a[i]) < .001)) return null;
    const first = a[0], last = a.at(-1), cosine = gap(first, last) / ((a.length - 1) * LENGTH);
    if (cosine < .5 - 1e-6 || cosine >= 1) return null;
    const angle = 360 * dm.acos(cosine) / Math.PI;
    const degrees = Math.round(angle);
    if (degrees < 5 || degrees > 120 || Math.abs(degrees - angle) > .08) return null;
    const canonical = angularFenceRun(first, last, degrees, LENGTH, a.length - 1);
    const displaced = a.reduce((n, p, i) => n + Number(!canonical[i] || gap(p, canonical[i]) > .002), 0);
    if (canonical.length !== a.length || displaced > Math.min(2, Math.floor((a.length - 1) / 6))) return null;
    return { degrees, posts: posts.length };
}

export const CEDAR_GATE = Object.freeze({ frame: 'fx_cdf_gate_f', leaf: 'fx_cdf_gate_d', hinge: -0.81026, reach: 1.64 });
const POST_WIDTH = 6 * INCH;
const RAIL_WIDTH = 1.5 * INCH;
const RAIL_HEIGHT = 3 * INCH;
const HEIGHTS = [13, 27, 41].map(height => height * INCH);
const JOINT_REACH = (POST_WIDTH - RAIL_WIDTH) / 2 - 0.012;
const MAX_STATIONS = 128;
const EPSILON = 1e-7;
// One shared threshold for fit, preview and host Apply. This is a
// floating-point guard (< 0.2 µm rise per rail), not a slope allowance.
export const CEDAR_LEVEL_PITCH_EPSILON = EPSILON;

const CEDAR_PITCH_MARKER = 'FX_LS_CEDAR_PITCH_MD';
const RAIL_REFS = new Set([CEDAR_BLUEPRINTS.rail_a, CEDAR_BLUEPRINTS.rail_b, CEDAR_BLUEPRINTS.rail_c]);
export function cedarPitchVars(pitch) {
    const md = Math.sign(pitch) * Math.min(CEDAR_MAX_PITCH_MD, Math.round(Math.abs(pitch) * 180000 / Math.PI));
    return md ? [{ name: CEDAR_PITCH_MARKER, type: 'int', value: md }] : [];
}

export function readCedarRailPitch(thing) {
    if (thing.kind !== 'placeable' || !RAIL_REFS.has(thing.blueprint)) return 0;
    const matches = (thing.vars ?? []).filter(v => v.name?.toUpperCase() === CEDAR_PITCH_MARKER);
    if (matches.length !== 1) return 0;
    const { type, value } = matches[0];
    return type === 'int' && Number.isInteger(value) && Math.abs(value) <= CEDAR_MAX_PITCH_MD ? value * Math.PI / 180000 : 0;
}

/** Native Draw has not qualified pitched collision. Diagnose terrain rather
 * than presenting a successfully fitted preview as an operation in progress. */
export function cedarRailPitchIssue(plan, pitchQualified = false) {
    if (pitchQualified) return '';
    let pitched = 0, steepest = 0;
    for (let i = 0; i < plan.rails.length; i += HEIGHTS.length) {
        const pitch = Math.abs(plan.rails[i].pitch);
        if (pitch < CEDAR_LEVEL_PITCH_EPSILON) continue;
        pitched++;
        steepest = Math.max(steepest, pitch);
    }
    if (!pitched) return '';
    const rise = LENGTH * dm.sin(steepest);
    const amount = rise >= 0.01 ? rise.toFixed(3) + ' m' : (1000 * rise).toPrecision(2) + ' mm';
    return 'Cedar cannot be placed here: ' + pitched + ' of ' + plan.rails.length / HEIGHTS.length +
        ' rail bays change elevation (up to ' + amount +
        ' per bay). Native pitch support is not qualified. Use level ground.';
}

function groundAt(area, x, y) {
    if (x < 0 || y < 0 || x > area.sizeX || y > area.sizeY) throw new Error('A fence piece crosses the area edge.');
    const { i, j } = area.sampleAt(x, y);
    const z = area.floorAt(x, y);
    if (!Number.isFinite(z) || area.isChasm(i, j)) throw new Error('A fence piece needs solid ground.');
    return z;
}

function upright(area, { x, y }) {
    x = Math.round(x * 1e9) / 1e9;
    y = Math.round(y * 1e9) / 1e9;
    const half = POST_WIDTH / 2;
    for (const dx of [-half, half]) for (const dy of [-half, half]) groundAt(area, x + dx, y + dy);
    return { piece: 'post', x, y, z: groundAt(area, x, y), bearing: 0, pitch: 0 };
}

function railSpan(area, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const distance = dm.hypot(dx, dy);
    if (distance <= POST_WIDTH || Math.abs(dz) >= LENGTH) throw new Error('The post grade or separation cannot fit a rigid 72-inch rail.');
    const horizontal = Math.sqrt(dm.sq(LENGTH) - dm.sq(dz));
    const inset = (distance - horizontal) / 2;
    const ux = dx / distance, uy = dy / distance;
    const bearing = dm.atan2(dy, dx), pitch = dm.atan2(dz, horizontal);
    if (Math.abs(pitch) > MAX_PITCH)
        throw new Error('A rail bay needs ' + (Math.abs(pitch) * 180 / Math.PI).toFixed(2) + '°; Cedar rails support at most 40°.');
    // A tilted end cap extends longitudinally into its upright. Account for
    // its full rectangular envelope while keeping the known flat fit bound.
    const cap = (RAIL_HEIGHT / 2) * Math.abs(dm.sin(pitch));
    if (Math.abs(inset) + cap > JOINT_REACH)
        throw new Error('The 72-inch rail ends would be exposed or miss their posts.');
    const x = a.x + inset * ux, y = a.y + inset * uy;
    // The lowest stock rail controls clearance for all three parallel rails.
    const underside = HEIGHTS[0] - (RAIL_HEIGHT / 2) * dm.cos(pitch);
    const samples = Math.ceil(horizontal / (SPACING / 4));
    for (let i = 0; i <= samples; i++) {
        const t = i / samples, along = t * horizontal + (RAIL_HEIGHT / 2) * dm.sin(pitch);
        const bottom = a.z + dz * t + underside;
        for (const across of [-RAIL_WIDTH / 2, 0, RAIL_WIDTH / 2])
            if (groundAt(area, x + ux * along - uy * across, y + uy * along + ux * across) >= bottom - EPSILON)
                throw new Error('Terrain intersects the lowest rail between these posts.');
    }
    return HEIGHTS.map((height, index) => ({ piece: ['rail_a', 'rail_b', 'rail_c'][index], x, y, z: a.z + height, bearing, pitch }));
}

function stationsOnSegment(area, anchors, closed, points, index, count) {
    const total = points.at(-1).distance;
    const start = anchors[index], end = anchors[(index + 1) % anchors.length];
    const dx = end.x - start.x, dy = end.y - start.y, chord = dm.hypot(dx,dy);
    // Sampling the eased cubic parameter introduced submillimetre error on
    // true straight runs. Stock gates seat against measured bays, so straights
    // use exact metre fractions; genuinely curved paths retain the fitter.
    const dz = points.at(-1).z - points[0].z;
    const gradeQ = dz === 0 ? EPSILON : 5e-6; // Float32 height storage, not a fit tolerance.
    const linear = chord > 0 && Math.abs(total - dm.hypot(chord, dz)) <= gradeQ &&
        points.every(p => Math.abs((p.x - start.x) * dy - (p.y - start.y) * dx) <= chord * EPSILON &&
            Math.abs(p.z - points[0].z - dz * ((p.x - start.x) * dx + (p.y - start.y) * dy) / dm.sq(chord)) <= gradeQ);
    let cursor = 1;
    return Array.from({ length: count + 1 }, (_, i) => {
        if (i === 0) return upright(area, start);
        if (i === count) return upright(area, end);
        if (linear) return upright(area, { x: start.x + dx * i / count, y: start.y + dy * i / count });
        const target = total * i / count;
        while (points[cursor].distance < target) cursor++;
        const a = points[cursor - 1], b = points[cursor];
        const t = a.t + (b.t - a.t) * (target - a.distance) / (b.distance - a.distance);
        return upright(area, curvePoint(anchors, index, t, closed));
    });
}

/** Check actual rigid chords, not imaginary turns about a baseline. A
 * smooth course with turns smaller than the selected corner minimum cannot
 * be represented by this Angular fit; keep the spline and explain why. */
export function cedarAngularTurnIssue(rails, minimumTurn, everyJoint = false) {
    if (!Number.isInteger(minimumTurn) || minimumTurn < 5 || minimumTurn > 120)
        return 'Set a Cedar minimum turn of 5°–120°.';
    for (let i = HEIGHTS.length; i < rails.length; i += HEIGHTS.length) {
        const delta = rails[i].bearing - rails[i - HEIGHTS.length].bearing;
        const angle = Math.abs(dm.atan2(dm.sin(delta), dm.cos(delta))) * 180 / Math.PI;
        if (!everyJoint && angle < 0.05) continue; // legacy manually drawn courses allow collinear joints
        if (angle < minimumTurn - 0.05)
            return 'Cedar joint ' + (i / HEIGHTS.length) + ' turns ' + angle.toFixed(1) +
                '°, below the ' + minimumTurn + '° minimum. Lower the minimum, reshape a corner, or use Open spline.';
        if (angle > 120.05)
            return 'Cedar joint ' + (i / HEIGHTS.length) + ' exceeds 120°. Draw a wider corner.';
    }
    return '';
}

/** The authored Bézier is a guide, not a list of compulsory stock joints. Inserting
 * a mathematically identical node must not restart stock spacing. */
function openGuide(area, anchors) {
    const points = sampleCurve(anchors, SPACING / 12, area, false).map(p => ({ ...p, z: groundAt(area, p.x, p.y) }));
    if (points.length < 2) throw new Error('Fence anchors must define a nonzero segment.');
    let distance = 0;
    for (let i = 0; i < points.length; i++) {
        if (i) distance += dm.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y, points[i].z - points[i - 1].z);
        points[i].distance = distance;
    }
    if (distance < EPSILON) throw new Error('Fence anchors must define a nonzero segment.');
    return points;
}

function continuousStations(area, anchors) {
    const guide = openGuide(area, anchors),
        stations = [upright(area, anchors[0])];
    const gap = (a, b) => dm.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    let cursor = 1;
    while (cursor < guide.length) {
        const start = stations.at(-1);
        while (cursor < guide.length && gap(start, guide[cursor]) < LENGTH) cursor++;
        if (cursor === guide.length) break;
        const next = guide[cursor],
            before = guide[cursor - 1];
        let low = before.segment === next.segment ? before.t : 0,
            high = next.t;
        for (let n = 0; n < 36; n++) {
            const t = (low + high) / 2,
                p = curvePoint(anchors, next.segment, t, false);
            if (gap(start, { ...p, z: groundAt(area, p.x, p.y) }) < LENGTH) low = t;
            else high = t;
        }
        stations.push(upright(area, curvePoint(anchors, next.segment, (low + high) / 2, false)));
        if (stations.length > MAX_STATIONS) throw new Error('The section exceeds the editable fence piece limit.');
    }
    const endpoint = upright(area, anchors.at(-1)),
        last = stations.at(-1),
        remaining = gap(endpoint, last);
    if (remaining > EPSILON) {
        // Seat the exact requested terminal when it fits the concealed joints.
        let seated = false;
        if (remaining > LENGTH / 2) {
            try {
                railSpan(area, last, endpoint);
                stations.push(endpoint);
                seated = true;
            } catch {
                /* fit a full terminal below */
            }
        }
        if (!seated && (stations.length === 1 || remaining > LENGTH / 2)) {
            const end = guide.at(-1),
                prev = guide.at(-2),
                dx = end.x - prev.x,
                dy = end.y - prev.y,
                length = dm.hypot(dx, dy);
            if (!length) throw new Error('Fence anchors must define a nonzero segment.');
            const at = d => upright(area, { x: end.x + (dx / length) * d, y: end.y + (dy / length) * d });
            try {
                let low = 0,
                    high = 2 * LENGTH;
                try {
                    at(high);
                } catch {
                    // A search probe beyond the map is not proof that the
                    // shorter full-stock terminal also leaves it.
                    let inside = 0,
                        outside = high;
                    for (let n = 0; n < 36; n++) {
                        const mid = (inside + outside) / 2;
                        try {
                            at(mid);
                            inside = mid;
                        } catch {
                            outside = mid;
                        }
                    }
                    high = inside;
                }
                if (gap(last, at(high)) < LENGTH - EPSILON) throw new Error('The next full Cedar rail bay crosses the area edge.');
                for (let n = 0; n < 36; n++) {
                    const mid = (low + high) / 2;
                    if (gap(last, at(mid)) < LENGTH) low = mid;
                    else high = mid;
                }
                const terminal = at((low + high) / 2);
                railSpan(area, last, terminal);
                stations.push(terminal);
            } catch (error) {
                // Keep an already valid run at its last complete bay. The
                // reported terminal adjustment makes this shortening visible.
                if (stations.length < 2) throw error;
            }
        }
    }
    if (stations.length < 2) throw new Error('Fence anchors must define a nonzero segment.');
    if (stations.length > MAX_STATIONS) throw new Error('The section exceeds the editable fence piece limit.');
    const actual = stations.at(-1),
        adjustment = gap(endpoint, actual);
    return {
        stations,
        terminalAdjustment:
            adjustment > 0.00001
                ? {
                      distance: adjustment,
                      requested: { x: endpoint.x, y: endpoint.y },
                      actual: { x: actual.x, y: actual.y },
                  }
                : null,
    };
}

/** Pairs of unscaled rails form actual zigzags about a retained curved guide.
 * Even stations follow the guide. Each apex is the intersection of two stock
 * length circles (with the ground height checked), rather than a minimum-turn
 * rejection applied to an unchanged smooth fence. */
function angularStations(area, anchors, minimumTurn) {
    if (!Number.isInteger(minimumTurn) || minimumTurn < 5 || minimumTurn > 120) throw new Error('Set a Cedar minimum turn of 5°–120°.');
    const guide = openGuide(area, anchors),
        total = guide.at(-1).distance;
    const pointAt = distance => {
        let i = 1;
        while (i < guide.length - 1 && guide[i].distance < distance) i++;
        const a = guide[i - 1],
            b = guide[i],
            f = (distance - a.distance) / (b.distance - a.distance || 1);
        return upright(area, { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
    };
    let reason = 'The guide is too short or too tightly bent for the chosen Cedar minimum turn.';
    const tried = new Set();
    // A little extra turn absorbs the guide's own bend at a shared even post.
    for (let target = minimumTurn; target <= 120; target += 2) {
        const pairs = Math.max(1, Math.ceil(total / (2 * LENGTH * dm.cos((target * Math.PI) / 360)) - 1e-8));
        if (pairs * 2 + 1 > MAX_STATIONS) break;
        if (tried.has(pairs)) continue;
        tried.add(pairs);
        let paths = [[pointAt(0)]];
        try {
            for (let i = 0; i < pairs; i++) {
                const a = pointAt((total * i) / pairs),
                    b = pointAt((total * (i + 1)) / pairs);
                const dx = b.x - a.x,
                    dy = b.y - a.y,
                    d = dm.hypot(dx, dy);
                if (d < POST_WIDTH || d > 2 * LENGTH) throw new Error('Cedar angular guide doubles back or its bay is too wide.');
                // The apex's along coordinate compensates for different support
                // grades. Its normal distance is solved against actual terrain.
                const at = (h, side = 1) => {
                    h *= side;
                    let along = d / 2;
                    for (let k = 0; k < 5; k++) {
                        const x = a.x + (dx / d) * along - (dy / d) * h,
                            y = a.y + (dy / d) * along + (dx / d) * h;
                        const z = groundAt(area, x, y);
                        along = (d * d + dm.sq(z - b.z) - dm.sq(z - a.z)) / (2 * d);
                    }
                    return upright(area, { x: a.x + (dx / d) * along - (dy / d) * h, y: a.y + (dy / d) * along + (dx / d) * h });
                };
                const next = [];
                for (const side of [1, -1]) {
                    let apex;
                    try {
                        const start = at(0, side);
                        const distance = p => dm.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
                        if (distance(start) > LENGTH) continue;
                        let low = 0,
                            high = LENGTH;
                        try {
                            at(high, side);
                        } catch {
                            // The full normal search bound can leave the map
                            // even when the actual apex fits inside it.
                            let inside = 0,
                                outside = high;
                            for (let k = 0; k < 36; k++) {
                                const mid = (inside + outside) / 2;
                                try {
                                    at(mid, side);
                                    inside = mid;
                                } catch {
                                    outside = mid;
                                }
                            }
                            high = inside;
                        }
                        if (distance(at(high, side)) < LENGTH - EPSILON) continue;
                        for (let k = 0; k < 36; k++) {
                            const mid = (low + high) / 2;
                            if (distance(at(mid, side)) < LENGTH) low = mid;
                            else high = mid;
                        }
                        apex = at((low + high) / 2, side);
                    } catch {
                        continue;
                    } // The other side can still fit.
                    for (const path of paths) {
                        try {
                            const trial = [...path, apex, b];
                            const tail = trial.slice(-Math.min(4, trial.length));
                            const rails = tail.slice(1).flatMap((p, j) => railSpan(area, tail[j], p));
                            if (cedarAngularTurnIssue(rails, minimumTurn, true)) continue;
                            next.push(trial);
                            break;
                        } catch {
                            /* Try the other side without weakening stock checks. */
                        }
                    }
                }
                if (!next.length)
                    throw new Error('The guide bend cannot fit this Cedar minimum turn; widen the bend or lower the minimum.');
                paths = next;
            }
            const stations = paths[0];
            const rails = stations.slice(1).flatMap((p, i) => railSpan(area, stations[i], p));
            const issue = cedarAngularTurnIssue(rails, minimumTurn, true);
            if (issue) throw new Error(issue);
            return { stations, terminalAdjustment: null };
        } catch (error) {
            reason = error.message;
        }
    }
    throw new Error(reason);
}

/** Fit R03 source geometry to an editor spline. Returned pieces use grade-relative source pivots in world metres. */
export function planCedarRailFence(area, anchors, closed = false, gateBay = null, minimumTurn = null) {
    if (area.canvas || area.enclosed()) throw new Error('Cedar rail fences need one outdoor area.');
    anchors = validateAnchors(area, anchors, closed);
    const posts = [], rails = [];
    let terminalAdjustment = null;
    if (!closed && gateBay == null) {
        const fit = minimumTurn == null ? continuousStations(area, anchors) : angularStations(area, anchors, minimumTurn);
        terminalAdjustment = fit.terminalAdjustment;
        posts.push(...fit.stations);
        rails.push(...posts.slice(1).flatMap((post, i) => railSpan(area, posts[i], post)));
    } else {
        const sampled = sampleCurve(anchors, SPACING / 6, area, closed);
        let cursor = 1;
        for (let index = 0; index < anchors.length - (closed ? 0 : 1); index++) {
            let last = anchors[index], distance = 0, z = groundAt(area, last.x, last.y);
            const points = [{ t: 0, distance, x: last.x, y: last.y, z }];
            for (; cursor < sampled.length && sampled[cursor].segment === index; cursor++) {
                const next = sampled[cursor];
                const step = dm.hypot(next.x - last.x, next.y - last.y);
                last = next;
                if (step <= EPSILON) continue;
                const nextZ = groundAt(area, next.x, next.y);
                distance += nextZ === z ? step : dm.hypot(step, nextZ - z);
                z = nextZ;
                points.push({ t: next.t, distance, x: next.x, y: next.y, z });
            }
            if (points.length < 2) throw new Error('Fence anchors must define a nonzero segment.');
            const nominal = Math.max(1, Math.round(distance / LENGTH));
            const maximum = MAX_STATIONS - posts.length - (closed ? 0 : 1);
            const candidates = [...new Set([nominal, nominal + 1, nominal - 1, nominal + 2, nominal - 2])];
            let selected = null, reason = 'The section exceeds the editable fence piece limit.';
            let firstFailure = true;
            for (const count of candidates) {
                if (count < 1 || count > maximum) continue;
                try {
                    const stations = stationsOnSegment(area, anchors, closed, points, index, count);
                    const spans = stations.slice(1).map((post, i) => railSpan(area, stations[i], post));
                    selected = { stations, spans };
                    break;
                } catch (error) {
                    if (firstFailure) reason = error.message;
                    firstFailure = false;
                }
            }
            if (!selected) throw new Error('Fence segment ' + (index + 1) + ': ' + reason);
            posts.push(...selected.stations.slice(0, -1));
            rails.push(...selected.spans.flat());
        }
        if (!closed) posts.push(upright(area, anchors.at(-1)));
    }
    for (let i = 0; i < posts.length; i++)
        for (let j = i + 1; j < posts.length; j++)
            if (Math.abs(posts[i].x - posts[j].x) < POST_WIDTH && Math.abs(posts[i].y - posts[j].y) < POST_WIDTH)
                throw new Error('Fence posts overlap. Separate the returning sections.');
    for (let i = 0; i < posts.length; i++) {
        const next = posts[(i + 1) % posts.length];
        posts[i].bearing = !closed && i === posts.length - 1
            ? posts[i - 1].bearing
            : dm.atan2(next.y - posts[i].y, next.x - posts[i].x);
    }
    if (minimumTurn != null) {
        if (closed) throw new Error('Cedar Angular curve requires an open course.');
        const issue = cedarAngularTurnIssue(rails, minimumTurn);
        if (issue) throw new Error(issue);
    }
    const spans = rails.length / HEIGHTS.length;
    if (gateBay === null) return { posts, rails, spans, terminalAdjustment };
    if (gateBay === 0) gateBay = Math.floor((spans + 1) / 2);
    if (closed || anchors.length !== 2 || !Number.isInteger(gateBay) || gateBay < 2 || gateBay >= spans)
        throw new Error('A Cedar gate needs a straight open run and one full bay on each side. Choose an interior bay.');
    const start = posts[0], finish = posts.at(-1), total = dm.hypot(finish.x - start.x, finish.y - start.y);
    const ux = (finish.x - start.x) / total, uy = (finish.y - start.y) / total;
    if (posts.some((p, i) => dm.hypot(p.x - start.x - ux * LENGTH * i, p.y - start.y - uy * LENGTH * i) > 1e-5))
        throw new Error('Use Fit straight end so the Cedar gate seats in a full 72-inch bay.');
    const at = (along, cross = 0) => ({ x: start.x + ux * along - uy * cross, y: start.y + uy * along + ux * cross });
    const onLevel = (along, cross = 0) => {
        const { x, y } = at(along, cross);
        if (Math.abs(groundAt(area, x, y) - start.z) > 1e-5)
            throw new Error('A Cedar gate needs level, solid ground through the run and full leaf sweep.');
    };
    const width = POST_WIDTH / 2;
    const samples = Math.ceil(total / (SPACING / 4));
    for (let i = 0; i <= samples; i++)
        for (const side of [-width, 0, width]) onLevel(i / samples * total, side);
    const centre = (gateBay - 0.5) * LENGTH, hinge = centre + CEDAR_GATE.hinge;
    // Test the full stock sweep on both sides; no slope or pitch qualification.
    for (let k = 0; k <= 16; k++) {
        const rad = (k / 16 - 0.5) * Math.PI;
        const step = Math.ceil(CEDAR_GATE.reach / (SPACING / 4));
        for (let i = 0; i <= step; i++) {
            const reach = CEDAR_GATE.reach * i / step;
            onLevel(hinge + reach * dm.cos(rad), reach * dm.sin(rad));
        }
    }
    const bearing = dm.atan2(uy, ux), z = start.z;
    const gate = {
        bay: gateBay,
        frame: { ...at(centre), z, bearing, kind: 'placeable', blueprint: CEDAR_GATE.frame },
        // Keep the UTD root at the frame datum: the compiled MDL already
        // embeds the offset child hinge. Translating the root as well doubles it.
        leaf: { ...at(centre), z, bearing, kind: 'door', blueprint: CEDAR_GATE.leaf },
        hinge: { ...at(hinge), z, bearing },
        terminals: [posts[gateBay - 1], posts[gateBay]],
    };
    return {
        posts: posts.filter((_, i) => i !== gateBay - 1 && i !== gateBay),
        rails: rails.filter((_, i) => Math.floor(i / HEIGHTS.length) !== gateBay - 1),
        spans,
        gate,
    };
}

/** Tell straight-end snapping from a two-anchor Bézier with authored curvature. */
export function cedarOpenCourseIsCurved(anchors) {
    if (anchors.length > 2) return true;
    if (anchors.length < 2) return false;
    const [start, end] = anchors;
    const dx = end.x - start.x, dy = end.y - start.y;
    const length = dm.hypot(dx, dy);
    if (length <= EPSILON) return false;
    const controls = [handles(anchors, 0).outgoing, handles(anchors, 1).incoming];
    return controls.some(p => {
        const x = p.x - start.x, y = p.y - start.y;
        const along = (x * dx + y * dy) / length;
        return Math.abs((x * dy - y * dx) / length) > EPSILON || along < -EPSILON || along > length + EPSILON;
    });
}

// Fit only the user's open course and preserve their tangent offsets. Each
// anchor may shift at most 1 m, along its local incoming run, and the first
// never moves. Every trial uses the actual Bézier, stock and terrain checks
// that native Apply will use.
export function fitCedarOpenCurve(area, anchors, pitchQualified = false, minimumTurn = null) {
    anchors = validateAnchors(area, anchors, false);
    const planLevel = points => {
        const plan = planCedarRailFence(area, points, false, null, minimumTurn);
        const issue = cedarRailPitchIssue(plan, pitchQualified);
        if (issue) throw new Error(issue);
        return plan;
    };
    try {
        planLevel(anchors);
        return { anchors, maxShift: 0 };
    } catch {
        // The bounded fitter below keeps the stock checks intact.
    }
    const draft = anchors.map((point, index) => {
        const controls = handles(anchors, index);
        const relative = key => point[key] ?? { x: controls[key].x - point.x, y: controls[key].y - point.y };
        return { ...point, incoming: relative('incoming'), outgoing: relative('outgoing') };
    });
    let maxShift = 0;
    for (let i = 1; i < draft.length; i++) {
        const start = draft[i - 1], original = draft[i];
        const dx = original.x - start.x, dy = original.y - start.y, length = dm.hypot(dx, dy);
        if (!length) throw new Error('Separate Cedar anchors before fitting.');
        let end = null;
        let reason;
        for (let step = 0; step <= 40 && !end; step++) {
            for (const shift of step ? [-step * 0.025, step * 0.025] : [0]) {
                const candidate = { ...original, x: original.x + dx / length * shift, y: original.y + dy / length * shift };
                try {
                    planLevel([start, candidate]);
                    end = candidate;
                    maxShift = Math.max(maxShift, Math.abs(shift));
                    break;
                } catch (error) {
                    // Do not move the draft or relax stock seating on rejection.
                    reason ??= error.message;
                }
            }
        }
        if (!end) throw new Error('Cannot fit Cedar segment ' + i + ' within 1 m without losing rail seating or level ground. ' +
            (reason ?? 'Move the anchor closer to a full 72-inch bay.'));
        draft[i] = end;
    }
    planLevel(draft);
    return { anchors: draft, maxShift };
}
