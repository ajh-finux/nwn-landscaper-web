// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's curves (drawtool.js), each a record the area keeps (`area.curves`) and the commands `curve` and `curveRemove`
// (commands.js) change. A road: a smooth line through anchors, the ground within half its width of the line painted its
// texture or mix, fading in over its outer `fade` metres, and with `level` the ground under it levelled. (A stream, streams.js,
// cuts its own bed; its bed's paint, if any, is laid and owned here as a road's is, on the area only and never levelled.) Ported
// from ajh-finux's spline work (paint-curve.js, paint-ownership.js, and authoring-generation.js's sparse heights), re-expressed
// here without three.js so commands.js stays plain.
//
// A road owns what it changed, sample by sample, in four layers (LAYERS): the area's paint (`runs`), the band's paint past the
// edge (`bandRuns`), and with `level` the area's and the band's heights (`heights`, `bandHeights`). For each sample it keeps what
// was under it and what it put there. Moving, re-texturing or removing it puts back what was under it, but only on samples it
// still owns and that still show what it put there. Another tool that writes paint or heights over a road takes those samples
// from it (releaseCurves, watchCurves), so a later move keeps the builder's work. Roads over roads: the one drawn last lies on
// top; lifting it shows the one below. A stream's bed paint is one more road's in this: in the stack, and taken by other tools.
// The heights are laid and lifted as one stack with the streams' (stack.js); this file lays and lifts the paint.

import { SPACING, toBase64, fromBase64 } from './area.js';
import { mixPlan, patchShares } from './mix.js';
import { paintPartsOver } from './blend.js';
import { validStream, bedPath, stepped, levelsOf, bedSamplesOf, bedDepthsOf, streamBandOf } from './streams.js';
import { coastBandOf, shapeFoot } from './lakes.js';
import { distances } from './rules.js';
import { checkSections, profileOf, profileReach } from './sections.js';
import { validCliff, paintCliff } from './cliffs.js';
import { validForest } from './forests.js';
import { validWaterfall } from './waterfalls.js';
import { nearest } from './nearest.js';
import * as dm from './dmath.js';

/** The kinds of curve the Draw tool makes (a stream's are in streams.js, a cliff's in cliffs.js, a forest edge's in forests.js).
 *  Lakes and coasts are streams with a `shape` (lakes.js). */
export const CURVE_KINDS = ['road', 'stream', 'cliff', 'forest-edge', 'waterfall'];

/** What the builder calls a curve (or a curve command) of its kind: "road", "forest edge". */
export const curveNoun = c => c.shape ?? (c.featureKind ?? 'road').replace('-', ' ');

/** A curve as the builder knows it: its kind and number, "cliff 3". */
export const curveName = c => `${curveNoun(c)} ${c.id}`;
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
/** A saved band's heights are whole centimetres (band.js): a band height within this still shows what a road put there. */
const BAND_CM = 0.006;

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
        // (a section's values are checked for the curve's kind: sections.js checkSections)
        if (p.section != null) out.section = p.section;
        return out;
    });
}

/** Anchor `k`'s two handles as points (not offsets): its own, else along the centripetal Catmull-Rom tangent through its
 *  neighbours, a third of the way to each (so a curve of clicks alone is smooth and doesn't overshoot). */
export function handlesOf(anchors, k) {
    const p = anchors[k],
        prev = anchors[Math.max(0, k - 1)],
        next = anchors[Math.min(anchors.length - 1, k + 1)];
    const a = Math.sqrt(dm.hypot(p.x - prev.x, p.y - prev.y)),
        b = Math.sqrt(dm.hypot(next.x - p.x, next.y - p.y));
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

/** The piece of the curve from anchor `k` to the next, as points STEP metres or less apart, without its first. */
function piece(anchors, k) {
    const p0 = anchors[k],
        p1 = handlesOf(anchors, k).out,
        p2 = handlesOf(anchors, k + 1).in,
        p3 = anchors[k + 1];
    const reach = dm.hypot(p1.x - p0.x, p1.y - p0.y) + dm.hypot(p2.x - p1.x, p2.y - p1.y) + dm.hypot(p3.x - p2.x, p3.y - p2.y);
    const n = Math.max(1, Math.ceil(reach / STEP)),
        out = [];
    for (let s = 1; s <= n; s++) {
        const t = s / n,
            u = 1 - t;
        const a = u * u * u,
            b = 3 * u * u * t,
            c = 3 * u * t * t,
            d = t * t * t;
        out.push({ x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y });
    }
    return out;
}

/** Metres along the curve through `anchors` (as curvePath lays it) at each anchor. */
export function anchorsAlong(anchors) {
    const out = [0];
    let s = 0,
        last = anchors[0];
    for (let k = 0; k + 1 < anchors.length; k++) {
        for (const q of piece(anchors, k)) {
            s += dm.hypot(q.x - last.x, q.y - last.y);
            last = q;
        }
        out.push(s);
    }
    return out;
}

/** Curve `curve`'s sections along its curvePath: sections.js profileOf, or null when it has none. */
export const curveProfile = curve => (curve.anchors.some(p => p.section) ? profileOf(curve, anchorsAlong(curve.anchors)) : null);

/** Whether the anchors of saved curve `c` (of kind `kind`) are a curve's, their sections included. */
export function validAnchors(c, kind) {
    try {
        checkSections(checkAnchors(c.anchors), kind);
        return true;
    } catch {
        return false;
    }
}

/** The curve through `anchors` as points `STEP` metres or less apart, first anchor to last. */
export function curvePath(anchors) {
    const out = [{ x: anchors[0].x, y: anchors[0].y }];
    for (let k = 0; k + 1 < anchors.length; k++) out.push(...piece(anchors, k));
    return out;
}

/** Where on the curve through `anchors` point `p` is nearest: `{ k, distance, at }`, `k` the anchor its piece starts from
 *  (a new anchor at `at` goes after it). */
export function nearestOnCurve(anchors, p) {
    let best = { k: 0, distance: Infinity, at: null };
    for (let k = 0; k + 1 < anchors.length; k++)
        for (const q of piece(anchors, k)) {
            const d = dm.hypot(q.x - p.x, q.y - p.y);
            if (d < best.distance) best = { k, distance: d, at: q };
        }
    return best;
}

/** The path's length in metres. */
export const pathLength = path => path.reduce((s, p, k) => (k ? s + dm.hypot(p.x - path[k - 1].x, p.y - path[k - 1].y) : 0), 0);

/** The two edges of a road `width` wide along `path` (for the view's outline): [left, right]. With `prof` (curveProfile's),
 *  as wide as its sections are along it. */
export function roadEdges(path, width, prof = null) {
    const left = [],
        right = [];
    let s = 0;
    for (let k = 0; k < path.length; k++) {
        if (k) s += dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y);
        const r = prof ? prof.at(s).r : width / 2;
        const a = path[Math.max(0, k - 1)],
            b = path[Math.min(path.length - 1, k + 1)];
        const len = dm.hypot(b.x - a.x, b.y - a.y) || 1,
            nx = -(b.y - a.y) / len,
            ny = (b.x - a.x) / len;
        left.push({ x: path[k].x + nx * r, y: path[k].y + ny * r });
        right.push({ x: path[k].x - nx * r, y: path[k].y - ny * r });
    }
    return [left, right];
}

/**
 * The samples of `grid` (an area or its band: `nx`, `ny`) within `reach` metres of `path` (area metres; `origin`: metres from
 * the grid's first sample to the area's, the band's offset), ascending: `{ keys, d, s }`, each one's distance from the path and
 * how far along the path (metres) its nearest point is.
 */
export function pathReach(grid, path, reach, origin = 0) {
    // (a point is a line that goes nowhere)
    const n = nearest(
            { x0: -origin, y0: -origin, nx: grid.nx, ny: grid.ny },
            path.length === 1 ? [path[0], path[0]] : path,
            reach,
            Infinity,
        ),
        keys = [],
        d = [],
        at = [];
    for (let j = 0; j < n.bh; j++)
        for (let i = 0; i < n.bw; i++) {
            const c = j * n.bw + i;
            if (n.flags[c]) {
                keys.push((n.bj0 + j) * grid.nx + n.bi0 + i);
                d.push(Math.sqrt(n.near[c]));
                at.push(n.along[c]);
            }
        }
    return { keys, d, s: at };
}

/** The samples of `grid` within `reach` metres of `path`, as a Set (pathReach's keys): with no limit (a coast's sea), every
 *  sample, without measuring each from the line. */
export function reachSet(grid, path, reach) {
    if (reach === Infinity) return { has: k => k >= 0 && k < grid.nx * grid.ny, add() {}, all: true };
    return new Set(pathReach(grid, path, reach).keys);
}

/** The samples of `grid` within `extra` metres past the edge of curve `curve` along `path` (`prof`: curveProfile's, or null
 *  for a curve as wide all along), as pathReach, with each one's half width there (`r`). */
export function curveReach(grid, path, curve, prof, extra, origin = 0) {
    if (prof) return profileReach(grid, path, prof, extra, origin);
    const r = curve.width / 2,
        out = pathReach(grid, path, r + extra, origin);
    out.r = out.keys.map(() => r);
    return out;
}

/** The samples of `area` (ascending) within `width / 2` metres of `path`: the road's footprint. */
export const roadSamples = (area, path, width) => pathReach(area, path, width / 2).keys;

// --- Ownership ---------------------------------------------------------------------------------------------------------------

/** A sample's paint and blend as one number (paint + 256 × blend), so paint and heights are owned alike. */
const paintOf = (g, k) => g.materials[k] + 256 * g.blend[k];
const setPaint = (g, k, v) => {
    g.materials[k] = v % 256;
    g.blend[k] = Math.floor(v / 256);
};

/** Paint runs as a road keeps them: [first sample, count, paint under it, blend under it, its own paint, its own blend (left
 *  out when 0, as roads drawn before soft edges have it)]. */
const paintRuns = {
    decode(runs) {
        const out = { keys: [], under: [], own: [] };
        for (const [first, count, um, ub, own, ob = 0] of runs)
            for (let k = first; k < first + count; k++) {
                out.keys.push(k);
                out.under.push(um + 256 * ub);
                out.own.push(own + 256 * ob);
            }
        return out;
    },
    encode({ keys, under, own }) {
        const runs = [];
        for (let n = 0; n < keys.length; n++) {
            const k = keys[n],
                t = runs.at(-1),
                um = under[n] % 256,
                ub = Math.floor(under[n] / 256),
                om = own[n] % 256,
                ob = Math.floor(own[n] / 256);
            if (t && t[0] + t[1] === k && t[2] === um && t[3] === ub && t[4] === om && (t[5] ?? 0) === ob) t[1]++;
            else runs.push(ob ? [k, 1, um, ub, om, ob] : [k, 1, um, ub, om]);
        }
        return runs;
    },
    empty: () => [],
};

/** Heights a road keeps: `{ runs: [[first, count], ...], under, applied }`, the two base64 of Float32 heights in the runs'
 *  order (as the area file keeps its own heights, a tenth of the size of numbers in JSON). */
export const heightRuns = {
    decode(o) {
        const under = Array.from(new Float32Array(fromBase64(o.under).buffer)),
            own = Array.from(new Float32Array(fromBase64(o.applied).buffer)),
            keys = [];
        for (const [first, count] of o.runs) for (let k = first; k < first + count; k++) keys.push(k);
        return { keys, under, own };
    },
    encode({ keys, under, own }) {
        if (!keys.length) return undefined;
        const runs = [];
        for (const k of keys) {
            const t = runs.at(-1);
            if (t && t[0] + t[1] === k) t[1]++;
            else runs.push([k, 1]);
        }
        const b64 = v => toBase64(new Uint8Array(new Float32Array(v).buffer));
        return { runs, under: b64(under), applied: b64(own) };
    },
    empty: () => undefined,
};

/** The layers a road owns: the curve's field, the grid it is of, how a sample reads and is written, and how near what shows
 *  must be to what the road put there to be still its. */
const LAYERS = {
    paint: { key: 'runs', grid: a => a, read: paintOf, write: setPaint, near: 0, store: paintRuns },
    bandPaint: { key: 'bandRuns', grid: a => a.band, read: paintOf, write: setPaint, near: 0, store: paintRuns },
    heights: {
        key: 'heights',
        grid: a => a,
        read: (g, k) => g.heights[k],
        write: (g, k, v) => (g.heights[k] = v),
        near: 0,
        store: heightRuns,
    },
    bandHeights: {
        key: 'bandHeights',
        grid: a => a.band,
        read: (g, k) => g.heights[k],
        write: (g, k, v) => (g.heights[k] = v),
        near: BAND_CM,
        store: heightRuns,
    },
};
const same = (L, a, b) => (L.near ? Math.abs(a - b) <= L.near : a === b);

/** What `curve` owns in layer `L`: `{ keys, under, own }` (ascending keys), or null. Decoded once for each record. */
const decoded = new WeakMap();
function owned(curve, L) {
    const v = curve[L.key];
    if (v == null || (Array.isArray(v) && !v.length)) return null;
    if (!decoded.has(v)) decoded.set(v, L.store.decode(v));
    return decoded.get(v);
}

/** Sets `curve`'s layer `L` to `o` (`{ keys, under, own }`), in place; a layer owning nothing is left out of the record (but
 *  `runs`, which every road has). */
function put(curve, L, o) {
    const v = L.store.encode(o);
    if (v === undefined || (L.key !== 'runs' && !v.length && Array.isArray(v))) delete curve[L.key];
    else {
        curve[L.key] = v;
        decoded.set(v, o);
    }
    return curve;
}

/** `curve` with layer `L` set to `o`, a new record. */
const stored = (curve, L, o) => put({ ...curve }, L, o);

/** For samples `keys` (a Set): each one's owners in layer `L` among `curves` but `except`, bottom first (the list's order), as
 *  a Map from sample to [{ curve, under, own }]. */
function ownersOf(curves, L, keys, except) {
    const out = new Map();
    for (const c of curves) {
        if (c === except) continue;
        const o = owned(c, L);
        if (!o) continue;
        for (let n = 0; n < o.keys.length; n++) {
            const k = o.keys[n];
            if (!keys.has(k)) continue;
            if (!out.has(k)) out.set(k, []);
            out.get(k).push({ curve: c, under: o.under[n], own: o.own[n] });
        }
    }
    return out;
}

/** `curve` without its samples `drop` (k => bool) in layer `L` (the same record when none went). */
function without(curve, L, drop) {
    const o = owned(curve, L);
    if (!o) return curve;
    const keep = { keys: [], under: [], own: [] };
    for (let n = 0; n < o.keys.length; n++) {
        if (drop(o.keys[n])) continue;
        keep.keys.push(o.keys[n]);
        keep.under.push(o.under[n]);
        keep.own.push(o.own[n]);
    }
    return keep.keys.length === o.keys.length ? curve : stored(curve, L, keep);
}

/** Grows `rect` (sample i0..i1, j0..j1, or null) to take in sample `k`. */
function grow(rect, k, nx) {
    const i = k % nx,
        j = (k - i) / nx;
    if (!rect) return { i0: i, i1: i, j0: j, j1: j };
    return { i0: Math.min(rect.i0, i), i1: Math.max(rect.i1, i), j0: Math.min(rect.j0, j), j1: Math.max(rect.j1, j) };
}

/** Lifts `curve` off layer `L`: each sample it owns that still shows what it put there goes back to the road below it (the
 *  topmost other one that owns it), else to what was under it. A sample a later road covers is left. The changed rectangle. */
function liftLayer(area, L, curve) {
    const g = L.grid(area),
        mine = owned(curve, L);
    if (!g || !mine) return null;
    const owners = ownersOf(area.curves, L, new Set(mine.keys), curve),
        place = new Map(area.curves.map((c, k) => [c, k])),
        at = place.get(curve);
    let rect = null;
    for (let n = 0; n < mine.keys.length; n++) {
        const k = mine.keys[n],
            all = owners.get(k) ?? [],
            below = all.filter(o => place.get(o.curve) < at);
        // (a road drawn later lies over this one here: it stays)
        if (all.length > below.length) continue;
        const cur = L.read(g, k);
        if (!same(L, cur, mine.own[n])) continue;
        const v = below.length ? below.at(-1).own : mine.under[n];
        if (v === cur) continue;
        L.write(g, k, v);
        rect = grow(rect, k, g.nx);
    }
    return rect;
}

/** Lays `curve` on layer `L` at samples `keys` (ascending), each given `value(n, now)` (n its place in `keys`, `now` what the
 *  sample shows beneath it), and makes them its own. Where another road owns a sample and what it put there shows, what is under
 *  this one is what was under that one (so lifting both brings it back); where it no longer shows, the other loses it. A curve
 *  of area.curves with others after it (a stream changed in its place) goes under theirs where they show. The changed
 *  rectangle. */
export function layLayer(area, L, curve, keys, value) {
    const g = L.grid(area);
    const owners = ownersOf(area.curves, L, new Set(keys), curve),
        place = new Map(area.curves.map((c, k) => [c, k])),
        at = place.get(curve) ?? Infinity,
        mine = { keys: [], under: [], own: [] },
        stale = new Set();
    let rect = null;
    for (let n = 0; n < keys.length; n++) {
        const k = keys[n],
            all = owners.get(k) ?? [],
            top = all.at(-1),
            cur = L.read(g, k);
        let under = cur;
        if (top && same(L, cur, top.own)) under = top.under;
        else if (top) stale.add(k);
        mine.keys.push(k);
        mine.under.push(under);
        if (top && !stale.has(k) && place.get(top.curve) > at) {
            // (a curve drawn later lies over this one here: this one's goes under it, over the one below if any)
            const below = all.filter(o => place.get(o.curve) < at).at(-1);
            mine.own.push(value(n, below ? below.own : under));
            continue;
        }
        const v = value(n, cur);
        mine.own.push(v);
        if (v !== cur) {
            L.write(g, k, v);
            rect = grow(rect, k, g.nx);
        }
    }
    put(curve, L, mine);
    if (stale.size) area.curves = area.curves.map(c => (c === curve ? c : without(c, L, k => stale.has(k))));
    return rect;
}

// --- Roads -------------------------------------------------------------------------------------------------------------------

/** The most a road's edge fades over: half its width (the whole road soft). */
export const fadeMax = width => width / 2;
/** Metres beyond a levelled road's edge over which it eases into the ground beside it, at least: half its width, 2 to 8 m. */
export const shoulderOf = width => Math.min(8, Math.max(2, width / 2));
/** A deeper cut or a higher bank eases out further, so its side is no steeper than this (rise over run, about 27 degrees, well
 *  walkable), as far as SHOULDER_MAX metres out. */
const SHOULDER_GRADE = 0.5;
export const SHOULDER_MAX = 16;
/** Within a stream's bed a levelled road's fill stands as a causeway instead: its faces straight at this grade (1: 45 degrees,
 *  as a wet stream's banks, streams.js BANK_SLOPE), so the bed and its water run on to their foot. */
const FACE_GRADE = 1;
/** Metres along a levelled road over which its level is averaged, so it rises and falls smoothly with the ground. */
const smoothOf = width => Math.min(40, Math.max(8, 2 * width));
/** A ford's road lies this far under a wet stream's water (or on its bed, where that is shallower): wading depth, under the 0.5 m
 *  the exporter still walks (the engine's cut.rs SHALLOW). */
export const FORD_WATER = 0.3;
/** How far over the water a ford keeps ground the water didn't cover (at most as high as it was), and how shallow the water
 *  over ground it leaves as it was: its shore stays the stream's, one the game draws. */
const FORD_SHORE = 0.1;
/** The deepest water a ford's sides ease into rather than stand in on faces: what the exporter still walks. */
const WADE = 0.5;
/** A ford's ramps: metres along the road for each metre it dips (1 in 4, about 14 degrees). */
export const FORD_RAMP = 4;

/** The height a levelled road keeps along `path`, as a function of metres along it: the ground across its width, averaged
 *  over smoothOf(width) along it. Read from the area (and the band past its edge) as it is now. */
function levelProfile(area, path, width, prof = null) {
    const at = [0];
    for (let k = 1; k < path.length; k++) at.push(at[k - 1] + dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
    const across = path.map((p, k) => {
        const a = path[Math.max(0, k - 1)],
            b = path[Math.min(path.length - 1, k + 1)];
        const len = dm.hypot(b.x - a.x, b.y - a.y) || 1,
            nx = -(b.y - a.y) / len,
            ny = (b.x - a.x) / len,
            r = prof ? prof.at(at[k]).r : width / 2;
        let sum = 0;
        for (const u of [-1, -0.5, 0, 0.5, 1]) sum += area.groundAt(p.x + nx * u * r, p.y + ny * u * r);
        return sum / 5;
    });
    const total = at.at(-1),
        n = Math.max(2, Math.ceil(total / STEP) + 1),
        step = total / (n - 1);
    // Evenly along the path, then a box average twice (a triangle), the window shortened at the ends.
    let h = new Float64Array(n);
    for (let q = 0, k = 0; q < n; q++) {
        const s = q * step;
        while (k + 1 < at.length - 1 && at[k + 1] < s) k++;
        const span = at[k + 1] - at[k];
        h[q] = span > 0 ? across[k] + (across[k + 1] - across[k]) * Math.min(1, (s - at[k]) / span) : across[k];
    }
    const half = step > 0 ? Math.round(smoothOf(width) / 4 / step) : 0;
    for (let pass = 0; pass < 2 && half > 0; pass++) {
        const sum = new Float64Array(n + 1);
        for (let q = 0; q < n; q++) sum[q + 1] = sum[q] + h[q];
        const out = new Float64Array(n);
        for (let q = 0; q < n; q++) {
            const a = Math.max(0, q - half),
                b = Math.min(n - 1, q + half);
            out[q] = (sum[b + 1] - sum[a]) / (b - a + 1);
        }
        h = out;
    }
    return s => {
        if (!(step > 0)) return h[0];
        const f = Math.min(n - 1, Math.max(0, s / step)),
            q = Math.min(n - 2, Math.floor(f));
        return h[q] + (h[q + 1] - h[q]) * (f - q);
    };
}

/** Stream `s`'s water level at `grid`'s sample k, as a function of k: a stepped stream's that of the section there (levelsOf),
 *  any other's its one level (null when dry). */
const waterLevels = (grid, s) => (stepped(s) ? levelsOf(grid, s) : () => s.level);

/** Metres along a dry stream over which its bed's lowest is averaged, for a ford's tilt (fordProfile). */
const BOTTOM_SMOOTH = 2;

/**
 * Dry stream `s`'s bed's lowest along its line, as it lies in `area` now: `at(x, y)`, the lowest across it at the point of its
 * line nearest (x, y), averaged over BOTTOM_SMOOTH metres along it; null where its bed isn't (`beds`: sample to its stream).
 * Read straight across, so a bed falling steeply along its line doesn't read low from the samples downstream.
 */
function streamBottom(area, s, beds) {
    const path = bedPath(s),
        inBed = (x, y) => {
            const i = Math.round(x / SPACING),
                j = Math.round(y / SPACING);
            return i >= 0 && j >= 0 && i < area.nx && j < area.ny && beds.get(j * area.nx + i) === s;
        },
        raw = path.map((p, k) => {
            const a = path[Math.max(0, k - 1)],
                b = path[Math.min(path.length - 1, k + 1)],
                len = dm.hypot(b.x - a.x, b.y - a.y) || 1,
                nx = -(b.y - a.y) / len,
                ny = (b.x - a.x) / len;
            let low = Infinity;
            for (const side of [-1, 1])
                for (let d = side < 0 ? SPACING / 2 : 0; d < 30; d += SPACING / 2) {
                    const x = p.x + side * nx * d,
                        y = p.y + side * ny * d;
                    if (!inBed(x, y)) {
                        if (d > 0) break;
                        continue;
                    }
                    low = Math.min(low, area.groundAt(x, y));
                }
            return low;
        });
    const half = Math.max(1, Math.round(BOTTOM_SMOOTH / 2 / STEP)),
        low = raw.map((_v, k) => {
            let sum = 0,
                n = 0;
            for (let q = Math.max(0, k - half); q <= Math.min(raw.length - 1, k + half); q++)
                if (raw[q] !== Infinity) {
                    sum += raw[q];
                    n++;
                }
            return n ? sum / n : null;
        });
    return {
        at(x, y) {
            let best = Infinity,
                at = 0;
            for (let k = 0; k < path.length; k++) {
                const d = dm.sq(path[k].x - x) + dm.sq(path[k].y - y);
                if (d < best) {
                    best = d;
                    at = k;
                }
            }
            return low[at];
        },
    };
}

/**
 * A ford road's level along `path` (`level`, levelProfile's) dipping through the streams under it: `{ at(s, x, y), water(s) }`,
 * the height at `s` metres along it of its point (x, y), and the water level it keeps above there where the ground was dry
 * (null: none). `beds`: sample to its stream. Across its width at each point of the path it reads the wet beds: its floor
 * there is FORD_WATER under the lowest one's water, a stepped stream's that of the section there (the bed itself where
 * shallower). A dry bed under the road's middle line, or a wet stream's bed standing over its water there (a fall's groove),
 * gives the bed's lowest there, and across the road its floor follows the bed's fall along the stream (streamBottom), so it
 * meets the bed on either side without a lip. From each floor it rises 1 in FORD_RAMP along the road until it meets the level.
 * Null when it crosses no bed.
 */
function fordProfile(area, path, width, prof, level, beds) {
    const at = [0];
    for (let k = 1; k < path.length; k++) at.push(at[k - 1] + dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
    const floor = new Float64Array(path.length).fill(Infinity),
        wet = new Array(path.length).fill(null),
        dry = new Array(path.length).fill(null),
        bottoms = new Map(),
        bottomOf = s => {
            if (!bottoms.has(s)) bottoms.set(s, streamBottom(area, s, beds));
            return bottoms.get(s);
        },
        // (a stepped stream's water there: the ford dips to the section it crosses, not the first)
        levels = new Map(),
        levelOf = (s, key) => {
            if (!levels.has(s)) levels.set(s, waterLevels(area, s));
            return levels.get(s)(key);
        };
    const keyAt = (x, y) => {
        const i = Math.round(x / SPACING),
            j = Math.round(y / SPACING);
        return i < 0 || j < 0 || i >= area.nx || j >= area.ny ? -1 : j * area.nx + i;
    };
    let any = false;
    for (let k = 0; k < path.length; k++) {
        const a = path[Math.max(0, k - 1)],
            b = path[Math.min(path.length - 1, k + 1)];
        const len = dm.hypot(b.x - a.x, b.y - a.y) || 1,
            nx = -(b.y - a.y) / len,
            ny = (b.x - a.x) / len,
            r = prof ? prof.at(at[k]).r : width / 2,
            n = Math.max(2, Math.ceil((2 * r) / SPACING) * 2),
            // (each stream's highest water across the road: at a step's lip, the water above it)
            highs = new Map();
        for (let q = 0; q <= n; q++) {
            const u = (2 * q) / n - 1,
                key = keyAt(path[k].x + nx * u * r, path[k].y + ny * u * r),
                s = beds.get(key),
                w = s?.level == null ? null : levelOf(s, key);
            if (w == null) continue;
            highs.set(s, Math.max(highs.get(s) ?? -Infinity, w));
            const h = area.heights[key];
            if (!(h < w)) continue;
            const f = Math.max(h, w - FORD_WATER);
            if (f < floor[k]) {
                floor[k] = f;
                wet[k] = w;
                any = true;
            }
        }
        // (and a wet stream's bed standing over its water there, as on a steep pass: dry where the road crosses)
        const mk = keyAt(path[k].x, path[k].y),
            s = beds.get(mk);
        if (s && (s.level == null || wet[k] == null)) {
            const f = bottomOf(s).at(path[k].x, path[k].y);
            if (f != null && f < floor[k] && (s.level == null || !(f < (highs.get(s) ?? levelOf(s, mk))))) {
                floor[k] = f;
                wet[k] = null;
                dry[k] = s;
                any = true;
            }
        }
    }
    if (!any) return null;
    // (each point's floor is the lowest of its own and its neighbours' risen 1 in FORD_RAMP: there and back along the road)
    for (const [from, to, by] of [
        [1, path.length, 1],
        [path.length - 2, -1, -1],
    ])
        for (let k = from; k !== to; k += by) {
            const f = floor[k - by] + Math.abs(at[k] - at[k - by]) / FORD_RAMP;
            if (f < floor[k]) {
                floor[k] = f;
                wet[k] = wet[k - by];
                dry[k] = dry[k - by];
            }
        }
    // (a dry bed's lowest under the middle line, where the floor comes from one: the road tilts from it with the bed)
    const middle = path.map((p, k) => (dry[k] ? bottomOf(dry[k]).at(p.x, p.y) : null));
    const point = s => {
        let lo = 0,
            hi = at.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (at[mid] <= s) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    };
    return {
        at: (s, x, y) => {
            const k = point(s),
                f =
                    k + 1 < at.length && at[k + 1] > at[k]
                        ? floor[k] + (floor[k + 1] - floor[k]) * ((s - at[k]) / (at[k + 1] - at[k]))
                        : floor[k],
                b = dry[k] && middle[k] != null && x !== undefined ? bottomOf(dry[k]).at(x, y) : null;
            return Math.min(level(s), b == null ? f : f + b - middle[k]);
        },
        water: s => {
            const k = point(s);
            return floor[k] < level(s) ? wet[k] : null;
        },
    };
}

/** How much of a road `fade` metres soft shows at `d` metres from its middle line (`r` its half width): 1 inside the fade. */
function edgeWeight(d, r, fade) {
    if (!(fade > 0)) return 1;
    const t = Math.min(1, Math.max(0, (r - d) / fade));
    return t * t * (3 - 2 * t);
}

/** The grids `curve` lays on: the area, and but for a lake, whose water stays in it, past its edge the band's samples (theirs only,
 *  not the area's copy in its middle). */
export function grids(area, curve) {
    const out = [{ grid: area, origin: 0, paint: LAYERS.paint, heights: LAYERS.heights, keep: () => true }];
    const b = area.band;
    if (b && curve.shape !== 'lake') {
        const n = b.n;
        out.push({
            grid: b,
            origin: b.offset,
            paint: LAYERS.bandPaint,
            heights: LAYERS.bandHeights,
            keep: k => {
                const i = k % b.nx,
                    j = (k - i) / b.nx;
                return i < n || j < n || i >= n + area.nx || j >= n + area.ny;
            },
        });
    }
    return out;
}

/**
 * The heights levelled road `curve` (its `anchors`, `width` and `level`) lays over the ground as it is now (the area's, and the
 * band's past its edge): for each grid, `{ band, grid, keys, value(q, now), ford }`, `value` the height it makes of key `q` over
 * ground `now`. Its level along it is read from `bare` (the area's ground without the streams under it, so it crosses one
 * flat, over its bed). `beds`: the area's samples in those streams' beds (a Map, to the stream), where its sides are a
 * causeway's faces (FACE_GRADE) rather than eased out. A road with `ford` dips through them instead (fordProfile), its sides
 * easing out in a bed it can wade, and keeps ground that was dry at or above the water, so the water keeps the stream's own
 * outline across it and can't run out along it; `ford` is then the keys its
 * dip reaches (laid again whenever the streams under it change). `streams`: the wet streams under and over it; its bank, cut
 * back into the ground beside it, keeps what holds their water above it (a section up a step keeps its banks). None for a road not levelled, or a
 * stream (streams.js cuts its own). The stack (stack.js) lays them.
 */
export function roadLevelPlan(area, curve, bare = area, beds = new Map(), streams = []) {
    if (curve.featureKind !== 'road' || !curve.level) return [];
    const path = curvePath(curve.anchors),
        prof = curveProfile(curve),
        holds = waterHolds(area, streams),
        apart = waterApart(area, bare, path, curve, prof, streams),
        levels = new Map(),
        levelHere = (s, k) => {
            if (!levels.has(s)) levels.set(s, waterLevels(area, s));
            return levels.get(s)(k);
        },
        // (the area's sample on the road's middle line `d` metres along it: a stepped stream's section a ford wades is the one
        // there, so a bed it doesn't wade, as below a fall beside it, keeps its faces)
        lens = [0];
    for (let q = 1; q < path.length; q++) lens.push(lens[q - 1] + dm.hypot(path[q].x - path[q - 1].x, path[q].y - path[q - 1].y));
    const onLine = d => {
        let q = 1;
        while (q < path.length - 1 && lens[q] < d) q++;
        const t = Math.min(1, Math.max(0, (d - lens[q - 1]) / (lens[q] - lens[q - 1] || 1))),
            i = Math.min(area.nx - 1, Math.max(0, Math.round((path[q - 1].x + t * (path[q].x - path[q - 1].x)) / SPACING))),
            j = Math.min(area.ny - 1, Math.max(0, Math.round((path[q - 1].y + t * (path[q].y - path[q - 1].y)) / SPACING)));
        return j * area.nx + i;
    };
    // The ground first, read before any of it changes, so the level is the ground's and not the road's own.
    const flat = levelProfile(bare, path, curve.width, prof),
        ford = curve.ford && beds.size ? fordProfile(area, path, curve.width, prof, flat, beds) : null,
        dips = s => ford && ford.at(s) < flat(s),
        out = [];
    for (const G of grids(area, curve)) {
        const { grid, origin, keep } = G,
            near = curveReach(grid, path, curve, prof, SHOULDER_MAX, origin);
        // Each sample's shoulder, from how far the ground there is off the road's level; in a stream's bed, a straight face. A
        // ford's eases out in a bed shallow enough to wade, as anywhere (it lies at the bed's foot, no steep side to show), but
        // stands on faces over deeper water (a pool), as a causeway's, so it doesn't spill a wide slope into it.
        const idx = [],
            reach = [],
            face = [],
            xy = k => [(k % grid.nx) * SPACING - origin, Math.floor(k / grid.nx) * SPACING - origin],
            profile = n => (ford ? ford.at(near.s[n], ...xy(near.keys[n])) : flat(near.s[n]));
        for (let n = 0; n < near.keys.length; n++) {
            if (!keep(near.keys[n])) continue;
            const off = Math.abs(profile(n) - G.heights.read(grid, near.keys[n])),
                stream = grid === area ? beds.get(near.keys[n]) : undefined,
                bed =
                    !!stream &&
                    (!ford || (stream.level != null && G.heights.read(grid, near.keys[n]) < levelHere(stream, onLine(near.s[n])) - WADE)),
                r = near.r[n],
                shoulder = bed ? off / FACE_GRADE : Math.min(SHOULDER_MAX, Math.max(shoulderOf(2 * r), off / SHOULDER_GRADE));
            if (near.d[n] <= r || near.d[n] < r + shoulder) {
                idx.push(n);
                reach.push(shoulder);
                face.push(bed);
            }
        }
        // (its bank eases out before the water it doesn't cross)
        const before =
            grid === area && apart.size
                ? bankRoom(
                      grid,
                      idx.filter(n => near.d[n] > near.r[n]).map(n => near.keys[n]),
                      near.keys.filter(k => apart.has(k)),
                      SHOULDER_MAX,
                  )
                : null;
        out.push({
            band: grid !== area,
            grid,
            keys: idx.map(n => near.keys[n]),
            bank: q => near.d[idx[q]] > near.r[idx[q]],
            // (`room`: how far the bank may run on before ground the road may not take, when laid again: stack.js bankRoom)
            value: (q, now, room = Infinity) => {
                const n = idx[q];
                if (before && apart.has(near.keys[n])) return Math.fround(now);
                const level = profile(n),
                    out = near.d[n] - near.r[n],
                    span = Math.min(reach[q], out + Math.min(room, before?.get(near.keys[n]) ?? Infinity)),
                    t = span > 0 ? Math.max(0, out / span) : 0,
                    w = face[q] ? 1 - Math.min(1, t) : 1 - t * t * (3 - 2 * t);
                const v = now + (level - now) * w,
                    // (ground the water didn't cover stays above it, the banks the ford cuts through too: the water keeps to the
                    // stream's own outline, and can't run out along the road; clear of its surface, up to FORD_SHORE, so the
                    // game draws no film of water over it; and ground it covered less deep than that isn't dug into either, so
                    // its edge runs on across the road where the stream's own was, not a step out where one sample deepened)
                    water = ford ? ford.water(near.s[n]) : null;
                // (and its bank, cut back into the ground beside it, keeps what holds a stream's water above it: a section the
                // road doesn't cross, up a step, keeps its banks)
                const hold = grid === area && out > 0 ? holds.get(near.keys[n]) : undefined,
                    kept = hold !== undefined && !(now < hold) ? Math.min(now, hold + FORD_SHORE) : -Infinity;
                if (water == null) return Math.fround(Math.max(v, kept));
                if (!(now < water)) return Math.fround(Math.max(v, kept, Math.min(now, water + FORD_SHORE)));
                return Math.fround(Math.max(now > water - FORD_WATER ? Math.max(v, now) : v, kept));
            },
            ...(ford && { ford: new Set(idx.filter(n => dips(near.s[n])).map(n => near.keys[n])) }),
        });
    }
    return out;
}

/**
 * How far (m) each of `keys` (grid `grid`'s) lies from the nearest of `cut`, the samples a road laid again reaches but may not
 * take (none of its own there before, and the ground beneath unchanged: a builder's own), up to `most`: a Map, key to metres.
 * A levelled road's bank widens when the ground beneath it rises, as under a cliff made taller; cut off there, it left a step
 * a metre high across the grass, a wall the game's paths went round. Its bank eases out within this room instead.
 */
export function bankRoom(grid, keys, cut, most) {
    const nx = grid.nx,
        ny = grid.heights.length / nx,
        R = Math.ceil(most / SPACING),
        want = new Set(keys),
        room = new Map();
    for (const c of cut) {
        const ci = c % nx,
            cj = (c - ci) / nx;
        for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
            for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
                const k = j * nx + i;
                if (!want.has(k)) continue;
                const d = dm.hypot(i - ci, j - cj) * SPACING;
                if (d <= most && !(room.get(k) <= d)) room.set(k, d);
            }
    }
    return room;
}

/**
 * The samples of `area` round water a levelled road along `path` (curve `curve`, profile `prof`) doesn't cross, of the wet
 * streams `streams`: a Set. A stream line gives each section whose water lies nowhere under the road's own width, its bed and
 * the ground round it; a lake or a coast whose bed lies nowhere under the road's middle gives its water and the ground round it.
 * The road's bank stops before them, so it doesn't bury the pool under a fall, a stream at a cliff's foot or a lake below it,
 * whichever was drawn first. A stream's water lies all along its bed but down a step's face (streams.js cutStream), where
 * `bare` (the ground without the streams under the road) stands over it by more than the bed's depth.
 */
function waterApart(area, bare, path, curve, prof, streams) {
    const out = new Set(),
        wet = streams.filter(s => s.featureKind === 'stream' && s.level != null);
    if (!wet.length) return out;
    const near = curveReach(area, path, curve, prof, 0),
        foot = new Set(),
        mid = new Set(),
        n = area.nx;
    for (let q = 0; q < near.keys.length; q++) if (near.d[q] < SPACING) mid.add(near.keys[q]);
    for (let q = 0; q < near.keys.length; q++) if (near.d[q] <= near.r[q]) foot.add(near.keys[q]);
    const ring = (k, under) => {
        const i = k % n;
        for (const m of [k, i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n])
            if (m >= 0 && m < area.heights.length && (under || !foot.has(m))) out.add(m);
    };
    for (const s of wet) {
        // (a lake or a coast, laid under the road (commands.js underRoads): crossed only where its bed as drawn lies under the
        // road's middle, as underRoads judges it, else its water is left whole, under the road's edge too)
        if (s.shape) {
            if ([...bedDepthsOf(area, s).keys()].some(k => mid.has(k))) continue;
            for (const e of s.bed ?? []) if (e[2] < s.level) ring(e[0], true);
            continue;
        }
        // (by the samples it cuts and the ground beneath them and the road: the same drawn before the road or after it)
        const level = waterLevels(area, s),
            depth = bedDepthsOf(area, s),
            steps = stepped(s),
            crossed = new Set();
        for (const [k, d] of depth) if (foot.has(k) && !(steps && bare.heights[k] > level(k) + d)) crossed.add(level(k));
        for (const k of depth.keys()) if (!crossed.has(level(k))) ring(k, false);
    }
    return out;
}

/** The area's samples holding the water of wet streams `streams` (their beds, and the ground round them), each to the highest
 *  water it holds there: a Map. A stream not cut yet (no `bed`) by the samples it will cut. */
export function waterHolds(area, streams) {
    const out = new Map(),
        n = area.nx;
    for (const s of streams) {
        if (s.featureKind !== 'stream' || s.level == null) continue;
        const level = waterLevels(area, s);
        for (const k of s.bed ? s.bed.map(e => e[0]) : bedSamplesOf(area, s)) {
            const l = level(k),
                i = k % n;
            for (const m of [k, i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n])
                if (m >= 0 && m < area.heights.length && !(out.get(m) >= l)) out.set(m, l);
        }
    }
    return out;
}

/** Stream or coast `s`'s paint past the area's edge, over its bed in the band: `{ keys, d, r }` as lakes.js shapeFoot gives it, `r - d`
 *  each sample's distance in from the bed's edge. (The area's own samples aren't that edge: its bed runs on in from there.) */
function bandBedFoot(area, s) {
    const { nx, ny } = area.band,
        R = 1e3,
        // (only where it cut: its sea stops at other water, and its banks aren't its bed)
        cut = new Set(owned(s, LAYERS.bandHeights)?.keys),
        bed = new Set([...(s.shape ? coastBandOf(area, s) : streamBandOf(area, s)).keys()].filter(k => cut.has(k))),
        d = distances(nx, ny, k => !bed.has(k) && !area.band.inArea(k % nx, Math.floor(k / nx), area)),
        keys = [...bed].sort((p, q) => p - q);
    return { keys, d: keys.map(k => R - Math.max(0, d[k] - SPACING / 2)), r: keys.map(() => R) };
}

/**
 * Paints road `curve` (its `anchors`, `width`, `texture` or `mix` and `fade`; one of area.curves) on `area` and its band, and
 * makes the paint its own; a stream's or a coast's bed paint likewise, on in the band as its bed runs on there. Heights are the stack's (stack.js). `take(k)` and
 * `takeBand(k)`: the area's and the band's samples it paints (all in its width by default); `band`: false to leave the band
 * as it is. Returns `{ rect, band }`:
 * the area's changed samples (or null), and whether the band changed.
 */
export function paintRoad(area, curve, { take = () => true, takeBand = () => true, band = true } = {}) {
    // (a cliff paints its face, not a width along its line)
    if (curve.featureKind === 'cliff') return paintCliff(area, curve, { take, takeBand, band });
    const path = curvePath(curve.anchors),
        prof = curveProfile(curve);
    // What each sample takes: [[texture, share], ...]; a mix's patches blend into each other where the sample's own soft
    // edge (a section's half width may cut it short) is more than none.
    let pick;
    if (curve.mix) {
        const hard = mixPlan(
                curve.mix,
                curve.mix.textures.map(t => area.materialIndex(t.id)),
            ),
            soft = { ...hard, soft: true };
        hard.soft = false;
        pick = (x, y, fade) => {
            const plan = fade > 0 ? soft : hard;
            return patchShares(plan, x, y).map(([k, s]) => [plan.indices[k], s]);
        };
    } else {
        const m = area.materialIndex(curve.texture);
        pick = () => [[m, 1]];
    }
    const out = { rect: null, band: false },
        faces = causewayFaces(area, curve);
    for (const G of grids(area, curve)) {
        const { grid, origin, keep } = G;
        if (grid !== area && !band) continue;
        const foot =
                grid !== area && curve.featureKind === 'stream'
                    ? bandBedFoot(area, curve)
                    : curve.shape
                      ? shapeFoot(grid, curve)
                      : curveReach(grid, path, curve, prof, 0, origin),
            idx = [],
            ok = grid === area ? take : takeBand;
        for (let n = 0; n < foot.keys.length; n++) if (keep(foot.keys[n]) && ok(foot.keys[n])) idx.push(n);
        // (its faces in a stream's bed past its width, whichever samples it painted before: they move with the stream)
        const inFoot = new Set(foot.keys),
            list = idx.map(n => [foot.keys[n], n]);
        if (grid === area) for (const k of faces) if (!inFoot.has(k)) list.push([k, -1]);
        list.sort((a, b) => a[0] - b[0]);
        const rect = layLayer(
            area,
            G.paint,
            curve,
            list.map(e => e[0]),
            (q, now) => {
                if (list[q][1] < 0) {
                    const k = list[q][0];
                    return pick((k % grid.nx) * SPACING, Math.floor(k / grid.nx) * SPACING, 0)[0][0];
                }
                const n = list[q][1],
                    k = foot.keys[n],
                    i = k % grid.nx,
                    j = (k - i) / grid.nx;
                const r = foot.r[n],
                    fade = Math.min(curve.fade ?? 0, r),
                    parts = pick(i * SPACING - origin, j * SPACING - origin, fade);
                if (!(fade > 0)) return parts[0][0];
                const w = edgeWeight(foot.d[n], r, fade),
                    // (its soft edge over its own face fades into the face's paint, its own, not the bed's beneath)
                    under = w < 1 && grid === area && faces.has(k) ? pick(i * SPACING - origin, j * SPACING - origin, 0)[0][0] : now;
                const [m, b] = paintPartsOver(under % 256, Math.floor(under / 256), parts, w, !curve.mix);
                return m + 256 * b;
            },
        );
        if (grid === area) out.rect = rect;
        else out.band = !!rect;
    }
    return out;
}

/**
 * Levelled road `curve`'s faces as it lies on `area` now: the samples whose heights it owns in the bed of a stream under it,
 * where the stream showed before (a causeway's straight faces; a ford's only over water deeper than wading, where it stands on
 * faces too). It paints them as itself, a built embankment rather than the bed piled up. A Set, empty for any other curve.
 */
function causewayFaces(area, curve) {
    const out = new Set(),
        h = curve.featureKind === 'road' && curve.level ? owned(curve, LAYERS.heights) : null;
    if (!h) return out;
    // (not where it left the bed as it was: water it doesn't cross, roads.js waterApart)
    const under = new Map(h.keys.flatMap((k, n) => (h.under[n] === h.own[n] ? [] : [[k, h.under[n]]])));
    for (const s of area.curves) {
        if (s === curve || s.id === curve.id) break;
        if (s.featureKind !== 'stream' || !s.bed) continue;
        const level = curve.ford && s.level != null ? waterLevels(area, s) : null;
        for (const e of s.bed) {
            const u = under.get(e[0]);
            if (e[3] === 0 || u === undefined || u !== e[2]) continue;
            // (a lake's or a coast's dry banks aren't a bed it stands in)
            if (s.shape && !(s.level != null && e[2] < s.level)) continue;
            if (curve.ford && !(level && u < level(e[0]) - WADE)) continue;
            out.add(e[0]);
        }
    }
    return out;
}

/** Lifts curve `curve`'s paint (one of area.curves; a road's, or a stream's bed paint), as liftLayer: its heights are the
 *  stack's (stack.js). Doesn't take it off the list. Returns `{ rect, band }`. */
export function liftRoad(area, curve) {
    const out = { rect: null, band: false };
    for (const G of grids(area, curve)) {
        const p = liftLayer(area, G.paint, curve);
        if (G.grid === area) out.rect = p;
        else out.band = !!p;
    }
    return out;
}

/** The area's sample rectangle liftRoad changed, or null. */
export const liftCurve = (area, curve) => liftRoad(area, curve).rect;

/** The samples curve `curve` owns the paint of, ascending: the area's, or with `band` the band's. */
export const paintKeys = (curve, band = false) => owned(curve, band ? LAYERS.bandPaint : LAYERS.paint)?.keys ?? [];

/** The topmost curve (a levelled road, a cliff) whose heights still show at area sample `k`, or null. */
export function roadLevelAt(area, k) {
    let top = null;
    for (const c of area.curves) {
        const o = owned(c, LAYERS.heights);
        if (!o) continue;
        let lo = 0,
            hi = o.keys.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (o.keys[mid] < k) lo = mid + 1;
            else hi = mid;
        }
        if (o.keys[lo] === k && area.heights[k] === o.own[lo]) top = c;
    }
    return top;
}

/** The heights road `curve` owns, as the stack (stack.js) reads them: `{ area, band }`, each `{ keys, under, own }` or null. */
export const roadHeightsOf = curve => ({ area: owned(curve, LAYERS.heights), band: owned(curve, LAYERS.bandHeights) });

/** Road `curve` owning heights `area` and `band` (each `{ keys, under, own }`, ascending keys; empty: none), a new record. */
export const withRoadHeights = (curve, area, band) => put(put({ ...curve }, LAYERS.heights, area), LAYERS.bandHeights, band);

/** How near a band height must be to what a road put there to be still its (band heights are saved to the centimetre). */
export const BAND_NEAR = BAND_CM;

// --- Taken from the roads ----------------------------------------------------------------------------------------------------

/** Takes samples `drop` (k => bool) of layer `L` from every curve. Whether any curve lost one. */
function release(area, L, drop) {
    let changed = false;
    const next = area.curves.map(c => {
        let d = without(c, L, drop);
        if (d !== c) {
            changed = true;
            // (a coast or a stream remembers the band ground the builder changed, as its bed's flags do in the area: cut again,
            // it leaves it)
            if (L === LAYERS.bandHeights && c.featureKind === 'stream') {
                const kept = new Set(c.bandKept);
                for (const k of owned(c, L).keys) if (drop(k)) kept.add(k);
                d = { ...d, bandKept: [...kept].sort((p, q) => p - q) };
            }
        }
        return d;
    });
    if (changed) area.curves = next;
    return changed;
}

/**
 * Paint laid by hand on samples `covers(i, j)` says (a brush, a filled shape) takes them from every curve: moving or removing
 * a road later leaves them as painted, even painted the road's own texture. `box`: the samples it may cover (i0..i1, j0..j1),
 * so a curve elsewhere is passed over. `band`: the samples are the band's (i, j its own). Whether any curve lost a sample.
 */
export function releaseCurves(area, box, covers, band = false) {
    if (!area.curves.length || !box) return false;
    const n = band ? area.band.nx : area.nx;
    return release(area, band ? LAYERS.bandPaint : LAYERS.paint, k => {
        const i = k % n,
            j = (k - i) / n;
        return i >= box.i0 && i <= box.i1 && j >= box.j0 && j <= box.j1 && covers(i, j);
    });
}

/**
 * Watches what a command other than a curve's own does to the roads' ground, until `done()`: every sample of the area or the
 * band its tools paint (the same texture too: they note it in the grid's `paintLog`), and every height a road levelled that
 * it changes, is taken from the roads. Nothing to watch (no roads): a no-op.
 */
export function watchCurves(area) {
    if (!area.curves.length) return { done() {} };
    const gs = [area, area.band].filter(Boolean),
        kept = [];
    for (const g of gs) g.paintLog = new Set();
    for (const L of [LAYERS.heights, LAYERS.bandHeights]) {
        const g = L.grid(area);
        if (!g) continue;
        const before = new Map();
        for (const c of area.curves) for (const k of owned(c, L)?.keys ?? []) before.set(k, g.heights[k]);
        if (before.size) kept.push({ L, g, before });
    }
    return {
        done() {
            for (const g of gs) {
                const log = g.paintLog;
                g.paintLog = null;
                if (log?.size) release(area, g === area ? LAYERS.paint : LAYERS.bandPaint, k => log.has(k));
            }
            for (const { L, g, before } of kept) release(area, L, k => before.has(k) && g.heights[k] !== before.get(k));
        },
    };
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
    const covers = (i, j) => points.some(p => dm.sq(i * SPACING - p.x) + dm.sq(j * SPACING - p.y) <= r2);
    return { box, covers };
}

// --- The area file -----------------------------------------------------------------------------------------------------------

/** Whether `runs` are a curve's paint runs (paintRuns) as an area file keeps them, for an area of `samples` samples. */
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

export function validHeights(h, samples) {
    if (h === undefined) return true;
    if (typeof h?.under !== 'string' || typeof h.applied !== 'string' || !Array.isArray(h.runs)) return false;
    let count = 0;
    for (const r of h.runs) {
        if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isInteger) || r[0] < 0 || r[1] <= 0 || r[0] + r[1] > samples)
            return false;
        count += r[1];
    }
    // (4 bytes a height: base64 of 4 × count bytes)
    const len = 4 * Math.ceil((4 * count) / 3);
    return h.under.length === len && h.applied.length === len;
}

/** Whether `v` is a list of distinct sample keys, ascending, each below `n`. */
const validKeys = (v, n) =>
    Array.isArray(v) && v.length <= n && v.every((k, i) => Number.isInteger(k) && k >= 0 && k < n && (!i || k > v[i - 1]));

/** Whether `v` is the list of curves as an area file keeps them (anything else is left out when the file opens): `samples`
 *  the area's, `bandSamples` its band's, `nx` its samples across (a coast's `frame` must lie within them). */
export function validCurves(v, samples, bandSamples = 0, nx = 0) {
    if (!Array.isArray(v) || v.length > CURVES_MAX) return false;
    return v.every(
        c =>
            (c?.featureKind === 'stream' &&
                validStream(c, samples, nx) &&
                (c.bandRuns === undefined || validRuns(c.bandRuns, bandSamples)) &&
                (c.bandHeights === undefined || (c.shape !== 'lake' && validHeights(c.bandHeights, bandSamples))) &&
                (c.bandKept === undefined || (c.shape !== 'lake' && validKeys(c.bandKept, bandSamples)))) ||
            (c?.featureKind === 'cliff' && validCliff(c, samples, bandSamples)) ||
            (c?.featureKind === 'forest-edge' && validForest(c)) ||
            (c?.featureKind === 'waterfall' && validWaterfall(c)) ||
            (c?.featureKind === 'road' &&
                Number.isInteger(c.id) &&
                c.id > 0 &&
                Array.isArray(c.anchors) &&
                (!c.anchors.some(p => p?.section != null) || validAnchors(c, 'road')) &&
                finite(c.width) &&
                (c.fade === undefined || finite(c.fade)) &&
                (c.level === undefined || typeof c.level === 'boolean') &&
                (c.ford === undefined || (c.ford === true && c.level === true)) &&
                (typeof c.texture === 'string' || Array.isArray(c.mix?.textures)) &&
                validRuns(c.runs, samples) &&
                (c.bandRuns === undefined || validRuns(c.bandRuns, bandSamples)) &&
                validHeights(c.heights, samples) &&
                validHeights(c.bandHeights, bandSamples)),
    );
}

/**
 * Coast `c`'s sea past `area`'s edge onto a canvas made from it (curvesOnto's `out`, the grid `nx` by `ny`, the area `off`
 * samples in): its band ground becomes bed, and where the canvas reaches past the band, the band's edge carried out (canvas.js
 * fromArea) too. A canvas has no band, so `frame` keeps where the area lies on it ([i0, j0, nx, ny]): the canvas round it is the
 * coast's band, cut again from the coast as it is then (lakes.js frameBandOf).
 */
function coastOnto(area, c, out, nx, ny, off) {
    const band = area.band,
        b = owned(c, LAYERS.bandHeights),
        mine = new Map(b ? b.keys.map((k, n) => [k, n]) : []),
        kept = new Set(c.bandKept ?? []),
        at = (i, m) => Math.min(Math.max(i, 0), m - 1);
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            const bi = i - off + band.n,
                bj = j - off + band.n;
            if (band.inArea(bi, bj, area)) continue;
            const k0 = at(bj, band.ny) * band.nx + at(bi, band.nx),
                k = j * nx + i;
            // (the band ground the builder changed by hand stays theirs there: its bed's flag)
            if (kept.has(k0)) out.bed.push([k, band.heights[k0], band.heights[k0], 0]);
            else if (mine.has(k0)) out.bed.push([k, b.under[mine.get(k0)], b.own[mine.get(k0)]]);
        }
    out.frame = [off, off, area.nx, area.ny];
}

/** Stream `c`'s bed past `area`'s edge onto a canvas made from it (as coastOnto): the band ground it cut becomes bed there,
 *  and the band ground the builder changed by hand stays theirs. */
function bandOnto(area, c, out, nx, ny, off) {
    const band = area.band,
        b = owned(c, LAYERS.bandHeights),
        add = (k0, e) => {
            const i = (k0 % band.nx) - band.n + off,
                j = Math.floor(k0 / band.nx) - band.n + off;
            if (i >= 0 && j >= 0 && i < nx && j < ny) out.bed.push([j * nx + i, ...e]);
        };
    if (b) for (let n = 0; n < b.keys.length; n++) add(b.keys[n], [b.under[n], b.own[n]]);
    for (const k0 of c.bandKept ?? []) add(k0, [band.heights[k0], band.heights[k0], 0]);
}

/**
 * The curves of an area moved onto a larger grid (a canvas made from it, canvas.js fromArea): each sample (i, j) of the area's
 * grid is (i + off, j + off) on the new one, `nx` samples a row; a band sample (i, j) is (i - band.n + off, j - band.n + off),
 * kept where it lands on the new grid (`ny` rows); anchors move `off` samples. The band's samples become the grid's own.
 */
export function curvesOnto(area, nx, ny, off) {
    const metres = off * SPACING;
    const onto = (from, di, k) => {
        const i = (k % from) + di,
            j = Math.floor(k / from) + di;
        return i >= 0 && j >= 0 && i < nx && j < ny ? j * nx + i : -1;
    };
    return area.curves.map(c => {
        const out = {
            ...c,
            anchors: c.anchors.map(p => ({ ...p, x: p.x + metres, y: p.y + metres })),
        };
        delete out.bandRuns;
        delete out.bandHeights;
        delete out.bandKept;
        // (a stream's bed lies in the area, so it all lands; a coast's sea past the edge becomes bed on the larger grid)
        if (c.bed) {
            out.bed = c.bed.map(([k, ...rest]) => [onto(area.nx, off, k), ...rest]);
            if (c.shape === 'coast' && area.band) coastOnto(area, c, out, nx, ny, off);
            else if (area.band) {
                bandOnto(area, c, out, nx, ny, off);
                // (a stream that ran out into the band keeps where its area was, as a coast does: its channel past there is cut
                // again from it as it is then, streams.js frameStreamOf)
                if (c.bandHeights !== undefined && !c.shape) out.frame = [off, off, area.nx, area.ny];
            }
            out.bed.sort((p, q) => p[0] - q[0]);
        }
        if (c.lip) out.lip = c.lip.map(([x, y]) => [x + metres, y + metres]);
        // (a forest edge's trees move with the objects they are)
        if (c.trees) out.trees = c.trees.map(([id, x, y, ...rest]) => [id, x + metres, y + metres, ...rest]);
        for (const [L, B] of [
            [LAYERS.paint, LAYERS.bandPaint],
            [LAYERS.heights, LAYERS.bandHeights],
        ]) {
            // (a layer the curve has none of stays out: a stream with no bed paint has no runs; a stream's heights are its bed)
            if ((c[L.key] === undefined && c[B.key] === undefined) || (c.bed && L === LAYERS.heights)) continue;
            const all = [];
            const add = (o, from, di) => {
                if (!o) return;
                for (let n = 0; n < o.keys.length; n++) {
                    const k = onto(from, di, o.keys[n]);
                    if (k >= 0) all.push([k, o.under[n], o.own[n]]);
                }
            };
            add(owned(c, L), area.nx, off);
            if (area.band) add(owned(c, B), area.band.nx, off - area.band.n);
            all.sort((p, q) => p[0] - q[0]);
            const o = { keys: all.map(e => e[0]), under: all.map(e => e[1]), own: all.map(e => e[2]) };
            const v = L.store.encode(o);
            if (v === undefined) delete out[L.key];
            else out[L.key] = v;
        }
        return out;
    });
}

/**
 * A canvas's curves on the canvas at another size (canvas.js resized): sample (i, j) of its grid `from` ({ nx, ny }) is
 * (i + di, j + dj) of `to`, and its edge samples are carried out over the room added beside them, owned there as at the edge,
 * so lifting a curve puts that ground back too. `trees(id)`: whether forest tree object `id` is still there. `{ curves, letGo,
 * gone }`: the records; the names of those the new edge cuts that can't go on as they are (a lake, or a stream whose own water
 * would reach the edge: their ground and water stay as plain ground and water); and of those with nothing left on it.
 */
export function curvesResized(curves, from, to, di, dj, trees = () => true) {
    const out = { curves: [], letGo: [], gone: [] },
        mx = di * SPACING,
        my = dj * SPACING,
        samples = to.nx * to.ny;
    // (what an edge row or column becomes: itself and the room beyond it; the rest: itself, when it is still there)
    const span = (i, n, m, d, carry) => {
        const lo = carry && i === 0 ? 0 : i + d,
            hi = carry && i === n - 1 ? m - 1 : i + d;
        return lo < 0 || hi > m - 1 ? [0, -1] : [lo, hi];
    };
    const onto = (entries, carry) => {
        const all = [];
        let lost = 0;
        for (const [k, ...rest] of entries) {
            const i = k % from.nx,
                [i0, i1] = span(i, from.nx, to.nx, di, carry),
                [j0, j1] = span((k - i) / from.nx, from.ny, to.ny, dj, carry);
            if (i1 < i0 || j1 < j0) lost++;
            for (let y = j0; y <= j1; y++) for (let x = i0; x <= i1; x++) all.push([y * to.nx + x, ...rest]);
        }
        return { all: all.sort((p, q) => p[0] - q[0]), lost };
    };
    const moved = (c, carry) => {
        const rec = { ...c, anchors: c.anchors.map(p => ({ ...p, x: p.x + mx, y: p.y + my })) };
        let had = 0,
            left = 0,
            cut = false;
        if (c.frame) {
            const [i0, j0, nx, ny] = c.frame,
                x0 = Math.max(0, i0 + di),
                y0 = Math.max(0, j0 + dj),
                f = [x0, y0, Math.min(to.nx, i0 + di + nx) - x0, Math.min(to.ny, j0 + dj + ny) - y0];
            if (f[2] >= 2 && f[3] >= 2) rec.frame = f;
            else {
                delete rec.frame;
                cut = c.shape !== 'coast';
            }
        }
        if (c.bed) {
            const { all, lost } = onto(c.bed, carry);
            rec.bed = all;
            had += c.bed.length;
            left += all.length;
            // (a coast's sea may end at a canvas's edge, and what ran out past the area a stream came from; not a lake, nor a
            // stream's own water: streams.js streamBodies)
            const inside = k => {
                const f = c.frame,
                    i = k % from.nx,
                    j = (k - i) / from.nx;
                return !f || (i >= f[0] && j >= f[1] && i < f[0] + f[2] && j < f[1] + f[3]);
            };
            if (lost && c.shape !== 'coast' && (c.level != null || c.shape))
                cut ||= c.shape === 'lake' || c.bed.some(([k]) => inside(k) && onto([[k]], false).lost);
        }
        if (c.lip) {
            rec.lip = c.lip.map(([x, y]) => [x + mx, y + my]);
            const on = rec.lip.filter(([x, y]) => x >= 0 && y >= 0 && x <= (to.nx - 1) * SPACING && y <= (to.ny - 1) * SPACING);
            had += rec.lip.length;
            left += on.length;
            cut ||= on.length > 0 && on.length < rec.lip.length;
        }
        if (c.trees) {
            rec.trees = c.trees.filter(t => trees(t[0])).map(([id, x, y, ...rest]) => [id, x + mx, y + my, ...rest]);
            had += c.trees.length;
            left += rec.trees.length;
        }
        for (const L of [LAYERS.paint, LAYERS.heights]) {
            const o = owned(c, L);
            if (!o) continue;
            const { all } = onto(
                o.keys.map((k, n) => [k, o.under[n], o.own[n]]),
                carry,
            );
            had += o.keys.length;
            left += all.length;
            const v = L.store.encode({ keys: all.map(e => e[0]), under: all.map(e => e[1]), own: all.map(e => e[2]) });
            if (v === undefined) delete rec[L.key];
            else rec[L.key] = v;
        }
        return { rec, cut, empty: had > 0 && !left };
    };
    for (const c of curves) {
        let m = moved(c, true);
        // (a bed carried over the new room may be more than a stream may hold: then only its own)
        if (!m.cut && !m.empty && !validCurves([m.rec], samples, 0, to.nx)) m = moved(c, false);
        if (m.empty) out.gone.push(curveName(c));
        else if (m.cut || !validCurves([m.rec], samples, 0, to.nx)) out.letGo.push(curveName(c));
        else out.curves.push(m.rec);
    }
    return out;
}
