// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's curves (drawtool.js), each a record the area keeps (`area.curves`) and the commands `curve` and `curveRemove`
// (commands.js) change. Its first kind is a road: a smooth line through anchors, the ground within half its width of the line
// painted its texture or mix. Ported from ajh-finux's spline work (paint-curve.js, paint-ownership.js), re-expressed here
// without three.js so commands.js stays plain.
//
// A road owns the samples it painted: each run of its `runs` is [first sample, count, paint under it, blend under it, its own
// paint, its own blend (left out when 0: a hard edge)]. With `fade`, its paint fades into the ground over its outer `fade`
// metres (a stream's bed paint is laid the same way, streams.js). Moving, re-texturing or removing it puts back the ground under it, but only on samples it still owns and that still
// show its paint. Paint brushed or filled over a road (the same texture too) takes those samples from it (releaseCurves), so a
// later move keeps the builder's paint. Roads over roads: the one drawn last lies on top; lifting it shows the one below.

import { SPACING } from './area.js';
import { mixPlan, patchAt, patchChoice } from './mix.js';
import { paintOver } from './blend.js';
import { validStream } from './streams.js';

/** The kinds of curve the Draw tool makes (a stream's are in streams.js). Lakes and design lines come later. */
export const CURVE_KINDS = ['road', 'stream'];
/** A curve's anchors, at least and at most. */
export const ANCHORS_MIN = 2;
export const ANCHORS_MAX = 64;
/** A road's width in metres, at least and at most. */
export const ROAD_WIDTH_MIN = 1;
export const ROAD_WIDTH_MAX = 30;
/** The most curves an area keeps. */
export const CURVES_MAX = 256;
/** Metres between the points a curve is drawn through (its line, and the footprint's). */
const STEP = 0.25;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/**
 * The anchors `anchors` as a command keeps them, or an error: each `{ x, y }` in area metres, with optional handles `in` and
 * `out` (offsets from the anchor, metres; none: the curve finds its own, smooth through its neighbours).
 */
export function checkAnchors(anchors) {
    if (!Array.isArray(anchors) || anchors.length < ANCHORS_MIN || anchors.length > ANCHORS_MAX)
        throw new Error(`a curve has ${ANCHORS_MIN} to ${ANCHORS_MAX} anchors`);
    return anchors.map(p => {
        if (!finite(p?.x) || !finite(p?.y)) throw new Error('an anchor is a point { x, y }');
        const out = { x: p.x, y: p.y };
        for (const h of ['in', 'out']) {
            if (p[h] == null) continue;
            if (!finite(p[h].x) || !finite(p[h].y)) throw new Error(`an anchor's ${h} handle is a point { x, y }`);
            out[h] = { x: p[h].x, y: p[h].y };
        }
        return out;
    });
}

/** Anchor `k`'s two handles as points (not offsets): its own, else along the centripetal Catmull-Rom tangent through its
 *  neighbours, a third of the way to each (so a curve of clicks alone is smooth and doesn't overshoot). */
export function handlesOf(anchors, k) {
    const p = anchors[k],
        prev = anchors[Math.max(0, k - 1)],
        next = anchors[Math.min(anchors.length - 1, k + 1)];
    const a = Math.sqrt(Math.hypot(p.x - prev.x, p.y - prev.y)),
        b = Math.sqrt(Math.hypot(next.x - p.x, next.y - p.y));
    let tx = 0,
        ty = 0;
    if (a) {
        const s = b ? b / (a * (a + b)) : 1 / a;
        tx += (p.x - prev.x) * s;
        ty += (p.y - prev.y) * s;
    }
    if (b) {
        const s = a ? a / (b * (a + b)) : 1 / b;
        tx += (next.x - p.x) * s;
        ty += (next.y - p.y) * s;
    }
    const at = (h, scale) => (p[h] ? { x: p.x + p[h].x, y: p.y + p[h].y } : { x: p.x + tx * scale, y: p.y + ty * scale });
    return { in: at('in', -a / 3), out: at('out', b / 3) };
}

/** The curve through `anchors` as points `STEP` metres or less apart, first anchor to last. */
export function curvePath(anchors) {
    const out = [{ x: anchors[0].x, y: anchors[0].y }];
    for (let k = 0; k + 1 < anchors.length; k++) {
        const p0 = anchors[k],
            p1 = handlesOf(anchors, k).out,
            p2 = handlesOf(anchors, k + 1).in,
            p3 = anchors[k + 1];
        const reach = Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y) + Math.hypot(p3.x - p2.x, p3.y - p2.y);
        const n = Math.max(1, Math.ceil(reach / STEP));
        for (let s = 1; s <= n; s++) {
            const t = s / n,
                u = 1 - t;
            const a = u * u * u,
                b = 3 * u * u * t,
                c = 3 * u * t * t,
                d = t * t * t;
            out.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y });
        }
    }
    return out;
}

/** The path's length in metres. */
export const pathLength = path => path.reduce((s, p, k) => (k ? s + Math.hypot(p.x - path[k - 1].x, p.y - path[k - 1].y) : 0), 0);

/** The two edges of a road `width` wide along `path` (for the view's outline): [left, right]. */
export function roadEdges(path, width) {
    const r = width / 2,
        left = [],
        right = [];
    for (let k = 0; k < path.length; k++) {
        const a = path[Math.max(0, k - 1)],
            b = path[Math.min(path.length - 1, k + 1)];
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1,
            nx = -(b.y - a.y) / len,
            ny = (b.x - a.x) / len;
        left.push({ x: path[k].x + nx * r, y: path[k].y + ny * r });
        right.push({ x: path[k].x - nx * r, y: path[k].y - ny * r });
    }
    return [left, right];
}

/** The samples of `area` (ascending) within `width / 2` metres of `path`: the road's footprint. */
export const roadSamples = (area, path, width) => roadReach(area, path, width).keys;

/** The road's footprint (roadSamples) as `{ keys, d }`, each sample's distance from `path` (m) beside it. */
export function roadReach(area, path, width) {
    const r = width / 2,
        r2 = r * r,
        n = area.nx,
        hit = new Float64Array(area.nx * area.ny).fill(Infinity);
    const seg = (a, b) => {
        const i0 = Math.max(0, Math.ceil((Math.min(a.x, b.x) - r) / SPACING)),
            i1 = Math.min(area.nx - 1, Math.floor((Math.max(a.x, b.x) + r) / SPACING));
        const j0 = Math.max(0, Math.ceil((Math.min(a.y, b.y) - r) / SPACING)),
            j1 = Math.min(area.ny - 1, Math.floor((Math.max(a.y, b.y) + r) / SPACING));
        const dx = b.x - a.x,
            dy = b.y - a.y,
            len = dx * dx + dy * dy;
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const k = j * n + i;
                const x = i * SPACING,
                    y = j * SPACING;
                const t = len > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
                const ex = x - a.x - t * dx,
                    ey = y - a.y - t * dy;
                const d2 = ex * ex + ey * ey;
                if (d2 <= r2 && d2 < hit[k]) hit[k] = d2;
            }
    };
    if (path.length === 1) seg(path[0], path[0]);
    for (let k = 0; k + 1 < path.length; k++) seg(path[k], path[k + 1]);
    const keys = [],
        d = [];
    for (let k = 0; k < hit.length; k++)
        if (hit[k] !== Infinity) {
            keys.push(k);
            d.push(Math.sqrt(hit[k]));
        }
    return { keys, d };
}

/** The most a curve's paint fades over: half its width (all of it soft). */
export const fadeMax = width => width / 2;

/** How much of a curve's paint `fade` metres soft shows `d` metres from its line (`r` its half width): 1 inside the fade. */
function edgeWeight(d, r, fade) {
    const t = Math.min(1, Math.max(0, (r - d) / fade));
    return t * t * (3 - 2 * t);
}

// --- Ownership ---------------------------------------------------------------------------------------------------------------

/** Adds sample `k` (after the run's last) to `runs`, as [first, count, under paint, under blend, own paint, own blend (left
 *  out when 0)]. */
function addRun(runs, k, um, ub, own, ob) {
    const t = runs.at(-1);
    if (t && t[0] + t[1] === k && t[2] === um && t[3] === ub && t[4] === own && (t[5] ?? 0) === ob) t[1]++;
    else runs.push(ob ? [k, 1, um, ub, own, ob] : [k, 1, um, ub, own]);
}

/** Each sample `curve` owns, with what lies under it and its own paint: calls `f(k, underPaint, underBlend, ownPaint,
 *  ownBlend)`. (A stream with no bed paint owns none.) */
function eachOwned(curve, f) {
    for (const [first, count, um, ub, own, ob = 0] of curve.runs ?? []) for (let k = first; k < first + count; k++) f(k, um, ub, own, ob);
}

/** For samples `keys` (a Set): each one's owners among `curves` but `except`, bottom first (the list's order), as a Map from
 *  sample to [{ curve, under paint, under blend, own paint, own blend }]. */
function ownersOf(curves, keys, except) {
    const out = new Map();
    for (const c of curves) {
        if (c === except) continue;
        eachOwned(c, (k, um, ub, own, ob) => {
            if (!keys.has(k)) return;
            if (!out.has(k)) out.set(k, []);
            out.get(k).push({ curve: c, um, ub, own, ob });
        });
    }
    return out;
}

/** Takes samples `drop` (k => bool) from `curve`'s runs. Returns the curve as it is now (the same one when none went). */
function without(curve, drop) {
    if (!curve.runs) return curve;
    let changed = false;
    const runs = [];
    for (const [first, count, ...rest] of curve.runs) {
        let k = first;
        while (k < first + count) {
            if (drop(k)) {
                changed = true;
                k++;
                continue;
            }
            const from = k;
            while (k < first + count && !drop(k)) k++;
            runs.push([from, k - from, ...rest]);
        }
    }
    return changed ? { ...curve, runs } : curve;
}

/** Grows `rect` (sample i0..i1, j0..j1, or null) to take in sample `k`. */
function grow(rect, k, nx) {
    const i = k % nx,
        j = (k - i) / nx;
    if (!rect) return { i0: i, i1: i, j0: j, j1: j };
    return { i0: Math.min(rect.i0, i), i1: Math.max(rect.i1, i), j0: Math.min(rect.j0, j), j1: Math.max(rect.j1, j) };
}

/**
 * Lifts curve `curve` (one of area.curves) off the ground: each sample it owns where its paint is what shows goes back to the
 * road below it (the topmost other one that owns it), else to the ground under it. A sample whose paint changed since, or
 * that a later road covers, is left as it is. Returns the changed sample rectangle, or null. Doesn't take it off the list.
 */
export function liftCurve(area, curve) {
    const keys = new Set();
    eachOwned(curve, k => keys.add(k));
    const owners = ownersOf(area.curves, keys, curve),
        place = new Map(area.curves.map((c, k) => [c, k])),
        mine = place.get(curve);
    let rect = null;
    eachOwned(curve, (k, um, ub, own, ob) => {
        const below = (owners.get(k) ?? []).filter(o => place.get(o.curve) < mine);
        // (a road drawn later lies over this one here: it stays)
        if ((owners.get(k) ?? []).length > below.length) return;
        if (area.materials[k] !== own || area.blend[k] !== ob) return;
        const next = below.at(-1);
        const m = next ? next.own : um,
            b = next ? next.ob : ub;
        if (m === area.materials[k] && b === area.blend[k]) return;
        area.materials[k] = m;
        area.blend[k] = b;
        rect = grow(rect, k, area.nx);
    });
    return rect;
}

/**
 * Paints road `curve` (its `anchors`, `width`, `texture` or `mix`, and `fade`; a stream's bed paint too) on `area` and gives it
 * its runs. Where another road owns a sample and its paint shows, the ground under this one is that road's ground (so lifting
 * both brings it back); where the other's paint no longer shows, it loses the sample. Returns the changed sample rectangle, or
 * null. Paint only: a stream's heights are streams.js's.
 */
export function paintRoad(area, curve) {
    const { keys, d } = roadReach(area, curvePath(curve.anchors), curve.width);
    const r = curve.width / 2,
        fade = Math.min(curve.fade ?? 0, fadeMax(curve.width));
    const set = new Set(keys);
    const owners = ownersOf(area.curves, set, curve);
    let pick;
    if (curve.mix) {
        const plan = mixPlan(
            curve.mix,
            curve.mix.textures.map(t => area.materialIndex(t.id)),
        );
        pick = k => {
            const i = k % area.nx,
                j = (k - i) / area.nx;
            const { ci, cj } = patchAt(i * SPACING, j * SPACING, plan.patch, plan.seed);
            return plan.indices[patchChoice(plan, ci, cj).k];
        };
    } else {
        const m = area.materialIndex(curve.texture);
        pick = () => m;
    }
    const runs = [],
        stale = new Set();
    let rect = null;
    for (let q = 0; q < keys.length; q++) {
        const k = keys[q],
            under = owners.get(k) ?? [],
            top = under.at(-1);
        let um = area.materials[k],
            ub = area.blend[k];
        if (top && um === top.own && ub === top.ob) {
            um = top.um;
            ub = top.ub;
        } else if (top) stale.add(k);
        // (soft: over what shows now, the road below's paint too, as a soft brush would; a texture's core pinned, as a brush's)
        let own = pick(k),
            ob = 0;
        if (fade > 0) [own, ob] = paintOver(area.materials[k], area.blend[k], own, edgeWeight(d[q], r, fade), !curve.mix);
        addRun(runs, k, um, ub, own, ob);
        if (area.materials[k] !== own || area.blend[k] !== ob) {
            area.materials[k] = own;
            area.blend[k] = ob;
            rect = grow(rect, k, area.nx);
        }
    }
    curve.runs = runs;
    if (stale.size) area.curves = area.curves.map(c => (c === curve ? c : without(c, k => stale.has(k))));
    return rect;
}

/**
 * Paint laid by hand on samples `covers(i, j)` says (a brush, a filled shape) takes them from every curve: moving or removing
 * a road later leaves them as painted, even painted the road's own texture. `box`: the samples it may cover (i0..i1, j0..j1),
 * so a curve elsewhere is passed over. Whether any curve lost a sample.
 */
export function releaseCurves(area, box, covers) {
    if (!area.curves.length || !box) return false;
    const n = area.nx;
    let changed = false;
    const drop = k => {
        const i = k % n,
            j = (k - i) / n;
        return i >= box.i0 && i <= box.i1 && j >= box.j0 && j <= box.j1 && covers(i, j);
    };
    const next = area.curves.map(c => {
        const d = without(c, drop);
        if (d !== c) changed = true;
        return d;
    });
    if (changed) area.curves = next;
    return changed;
}

/** The samples a brush of `radius` metres at the points `points` covers, as releaseCurves takes them: its box and test. */
export function brushCover(points, radius) {
    if (!points.length) return { box: null, covers: () => false };
    const xs = points.map(p => p.x),
        ys = points.map(p => p.y),
        r2 = radius * radius;
    const box = {
        i0: Math.floor((Math.min(...xs) - radius) / SPACING),
        i1: Math.ceil((Math.max(...xs) + radius) / SPACING),
        j0: Math.floor((Math.min(...ys) - radius) / SPACING),
        j1: Math.ceil((Math.max(...ys) + radius) / SPACING),
    };
    const covers = (i, j) => points.some(p => (i * SPACING - p.x) ** 2 + (j * SPACING - p.y) ** 2 <= r2);
    return { box, covers };
}

/** Whether `runs` are a curve's paint runs (addRun's) as an area file keeps them, for an area of `samples` samples. */
export const validRuns = (runs, samples) =>
    Array.isArray(runs) &&
    runs.every(
        r =>
            Array.isArray(r) &&
            (r.length === 5 || r.length === 6) &&
            r.every(Number.isInteger) &&
            r[0] >= 0 &&
            r[1] > 0 &&
            r[0] + r[1] <= samples,
    );

/** Whether `v` is the list of curves as an area file keeps them (anything else is left out when the file opens). */
export function validCurves(v, samples) {
    if (!Array.isArray(v) || v.length > CURVES_MAX) return false;
    return v.every(
        c =>
            (c?.featureKind === 'stream' && validStream(c, samples)) ||
            (Number.isInteger(c?.id) &&
                c.id > 0 &&
                CURVE_KINDS.includes(c.featureKind) &&
                Array.isArray(c.anchors) &&
                finite(c.width) &&
                (typeof c.texture === 'string' || Array.isArray(c.mix?.textures)) &&
                (c.fade === undefined || finite(c.fade)) &&
                validRuns(c.runs, samples)),
    );
}
