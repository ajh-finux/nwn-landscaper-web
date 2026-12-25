// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A stream with water drawn down a slope steps down it: Draw splits its line into sections (sections.js), each with its own
// water level under its own ground, so its trench stays shallow, and the water falls from one to the next.
// The steps are sections as a builder makes by hand: they can be moved, changed or taken out after.
//
// Water never climbs: along the way it flows (from either end, whichever cuts less, or from its first point when asked) a
// section's level is under the lowest ground so far. Past the lowest ground the last section's water runs on level, cut through
// any rise as a canal. Where to step is the split of least cost: how far the ground stands over each section's low end (to
// FACE), squared, along the line, how long it falls down a face, squared, and STEP_COST for every step. So a gentle slope gets
// few, long sections and a steep one more, and less than STEP_MIN of fall gets none. One that leaves other water (a lake's
// outlet) starts at that water's level, as far as its ground holds it: a first section any lower was filled over its step.

import { SPACING, WET_DEPTH } from './area.js';
import { ANCHORS_MAX, anchorsAlong, curvePath, curveProfile, handlesOf } from './roads.js';
import { dryGround, lowestDryGround, wetStream } from './streams.js';
import { waterNow } from './joins.js';
import * as dm from './dmath.js';

/** The least a step drops (m): over the metre from which water falls (falls.js MIN_DROP), as a lower step shows a bare sill. */
export const STEP_MIN = 1.1;
/** What a step costs, in metres of line whose ground stands 1 m over its section's low end. */
const STEP_COST = 5;
/** The shortest section (m), or the stream's width when that is more. */
const SECTION_MIN = 4;
/** How far past a step its upper water must lie under the ground (m): the lip that holds it is cut from that ground. */
const LIP = 1.25;
/** How far (m) over other water the ground past a step must stand to hold it there. */
const HOLDS = 0.05;
/** How far (m) the ground below a step may stand over the ground its section's level was taken from before the stream runs down
 *  it as a face (streams.js `faces`), not in a trench. */
const FACE = 2;
/** How far (m) under other water the ground along its shore may lie and count as dry: too shallow to be water, and an end's
 *  lowest ground is taken down to the tenth. */
const SHALLOWS = WET_DEPTH + 0.1;
/** The most places along the line the ground is looked at. */
const STATIONS_MAX = 800;

const mm = v => Math.round(v * 1000) / 1000;

/** The dry ground along the line through `anchors`: `{ step, at, low }`, `at` metres along it every `step`, `low` the lowest
 *  ground across the bed and a metre past its banks there (and round the line's ends), Infinity over other water. */
function groundAlong(area, anchors, width, own) {
    const path = curvePath(anchors),
        prof = curveProfile({ width, anchors }),
        along = [0];
    for (let k = 1; k < path.length; k++) along.push(along[k - 1] + dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
    const total = along.at(-1),
        n = Math.min(STATIONS_MAX, Math.max(2, Math.ceil(total / SPACING))),
        step = total / n,
        at = [],
        points = [],
        first = [];
    for (let s = 0, q = 0; s <= n; s++) {
        const a = s * step;
        while (q + 2 < path.length && along[q + 1] < a) q++;
        const p = path[q],
            o = path[q + 1],
            len = along[q + 1] - along[q] || 1,
            dx = (o.x - p.x) / len,
            dy = (o.y - p.y) / len,
            t = a - along[q],
            r = (prof ? prof.at(a).r : width / 2) + 1,
            m = Math.ceil(r / SPACING);
        at.push(a);
        first.push(points.length);
        for (let c = -m; c <= m; c++) {
            const e = (c / m) * r,
                x = p.x + dx * t - dy * e,
                y = p.y + dy * t + dx * e;
            if (x >= 0 && y >= 0 && x <= area.sizeX && y <= area.sizeY) points.push({ x, y });
        }
    }
    first.push(points.length);
    const g = dryGround(area, points, own),
        low = at.map((_, s) => {
            let l = Infinity;
            for (let q = first[s]; q < first[s + 1]; q++) if (g[q] !== null) l = Math.min(l, g[q]);
            return l;
        });
    for (const [s, p] of [
        [0, path[0]],
        [n, path.at(-1)],
    ])
        low[s] = Math.min(low[s], lowestDryGround(area, [p, p], width, own) ?? Infinity);
    return { step, at, low };
}

const tenth = v => Math.floor(v * 10 + 1e-6) / 10;

/** The level of the water but `own`'s within `r` metres of `p`, the highest: null where it is dry. */
function waterAt(area, p, r, own) {
    const { i, j } = area.sampleAt(p.x, p.y),
        n = Math.floor(r / SPACING),
        keys = [];
    for (let q = Math.max(0, j - n); q <= Math.min(area.ny - 1, j + n); q++)
        for (let o = Math.max(0, i - n); o <= Math.min(area.nx - 1, i + n); o++) {
            const k = q * area.nx + o;
            if (dm.hypot(o - i, q - j) <= n && !Number.isNaN(area.waterLevel[k])) keys.push(k);
        }
    if (!keys.length) return null;
    // (its own water lies over the rest's: worked out without it)
    const now = own ? waterNow(area, own.id) : null,
        levels = keys.map(k => (now ? now.get(k)?.level : area.waterLevel[k])).filter(l => l != null);
    return levels.length ? Math.max(...levels) : null;
}

/** The highest whole number from `from` to `to` for which `ok`, or -1. */
function lastWhere(from, to, ok) {
    for (let k = to; k >= from; k--) if (ok(k)) return k;
    return -1;
}

/** The best split of ground `low` (groundAlong's, the way the water flows) every `step` metres, into at most `most` + 1
 *  sections `least` metres long or more: `{ cost, ends, falls }`, `ends` where each section but the last ends (indices) and
 *  `falls` the ground each one's level is taken from. `source`: the water it leaves, `{ level, ground }`, `ground` what the first
 *  section's level is taken from to be that water's; null where the ground doesn't hold it there. */
function split(low, step, least, most, source = null) {
    const N = low.length,
        lip = Math.ceil(LIP / step),
        shortest = Math.max(1, Math.ceil(least / step)),
        run = [],
        s1 = [0],
        s2 = [0];
    // (over other water at its start, the first ground after it)
    let e = low.find(Number.isFinite) ?? Infinity;
    if (!Number.isFinite(e)) return null;
    let canal = 0;
    for (let k = 0; k < N; k++) {
        e = Math.min(e, low[k]);
        run.push(e);
        s1.push(s1[k] + e);
        s2.push(s2[k] + e * e);
        if (Number.isFinite(low[k])) canal += dm.sq(low[k] - e) * step;
    }
    // (the ground a source's water stands against may be no higher than it along its shore, but a step's own lip must be)
    const beyond = b => {
            let l = Infinity;
            for (let k = b; k <= Math.min(N - 1, b + lip); k++) l = Math.min(l, low[k]);
            return l;
        },
        // (its shallows, too shallow to be water, are its shore; ground lower than those is a way out)
        out = source ? low.findIndex(l => l < source.level - SHALLOWS) : -1,
        held = out < 0 ? N : out,
        past = b => run[Math.min(N - 1, b + lip)],
        // (after the water it leaves, no level stands over it)
        under = b => Math.min(tenth(past(b)), source?.ground ?? Infinity),
        // (one that leaves other water steps as late as the ground holds that water: every level after it is lower, a deeper cut,
        // and a step close to the shore cuts through it)
        least1 = source ? Math.min(shortest, lip) : shortest,
        last = source
            ? lastWhere(least1, held, b => b === N || (b <= N - shortest && low[b] < Infinity && beyond(b) >= source.level + HOLDS))
            : -1,
        first = b => (!source ? under(b) : b === last ? source.ground : null),
        fallsFrom = a => (a === last ? source.ground : under(a)),
        // (past FACE over it, the ground is a face the stream runs down, no deeper a cut however high: the longer that dry run, the
        // more it costs, so a cliff is one fall and a long steep slope a chain of pools)
        over = (a, b, l) => {
            let f = a,
                z = b;
            while (f < z) {
                const m = (f + z) >> 1;
                if (run[m] - l > FACE) f = m + 1;
                else z = m;
            }
            return Math.max(0, s2[b] - s2[f] - 2 * l * (s1[b] - s1[f]) + (b - f) * l * l) * step + dm.sq((f - a) * step);
        };
    for (let price = STEP_COST; ; price *= 2) {
        const best = new Float64Array(N + 1).fill(Infinity),
            from = new Int32Array(N + 1).fill(-1);
        for (let b = least1; b <= N; b++) {
            if (b < N && b > N - shortest) continue;
            const l = under(b),
                f = first(b);
            if (f !== null) {
                best[b] = over(0, b, f);
                from[b] = 0;
            }
            for (let a = least1; a <= b - shortest; a++) {
                if (fallsFrom(a) - l < STEP_MIN - 1e-6) continue;
                const c = best[a] + price + over(a, b, l);
                if (c < best[b]) {
                    best[b] = c;
                    from[b] = a;
                }
            }
        }
        if (best[N] === Infinity) return null;
        const ends = [];
        for (let b = from[N]; b > 0; b = from[b]) ends.unshift(b);
        if (ends.length <= most) return { cost: best[N] + canal, ends, falls: [...ends, N].map((b, q) => (q ? under(b) : first(b))) };
    }
}

const SHAPE = ['width', 'depth', 'bank'];
const alike = (a, b) => SHAPE.every(k => a?.[k] === b?.[k]);
/** What section `v` sets of its stream's shape: not its water. */
const shapeOf = v => Object.fromEntries(SHAPE.filter(k => v?.[k] != null).map(k => [k, v[k]]));

/** Bézier piece `[p0, p1, p2, p3]` cut in two at `t`: its seven points. */
function cut([p0, p1, p2, p3], t) {
    const mix = (a, b) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }),
        a = mix(p0, p1),
        m = mix(p1, p2),
        d = mix(p2, p3),
        b = mix(a, m),
        c = mix(m, d);
    return [p0, a, b, mix(b, c), c, d, p3];
}

const off = (h, p) => ({ x: mm(h.x - p.x), y: mm(h.y - p.y) });

/** `anchors` with their sections' water levels out: a section that set nothing else ends, and a point stepsOf put in for it goes
 *  where the line runs as it did without it. */
export function withoutSteps(anchors) {
    const out = structuredClone(anchors);
    let shape = null;
    for (let k = 1; k < out.length; k++) {
        const p = out[k],
            v = p.section;
        if (!v) continue;
        const leveled = v.level != null;
        delete v.level;
        const same = alike(v, shape);
        shape = v;
        if (!leveled || !same) continue;
        delete p.section;
        const a = out[k - 1],
            b = out[k + 1];
        if (!(a.out && p.in && p.out && b?.in)) continue;
        const i = dm.hypot(p.in.x, p.in.y),
            t = i / (i + dm.hypot(p.out.x, p.out.y));
        if (!(t > 0 && t < 1)) continue;
        const whole = [
                a,
                { x: a.x + a.out.x / t, y: a.y + a.out.y / t },
                { x: b.x + b.in.x / (1 - t), y: b.y + b.in.y / (1 - t) },
                { x: b.x, y: b.y },
            ],
            c = cut(whole, t),
            near = (q, x, y) => dm.hypot(q.x - x, q.y - y) < 0.05;
        if (!near(c[3], p.x, p.y) || !near(c[2], p.x + p.in.x, p.y + p.in.y)) continue;
        a.out = off(whole[1], a);
        b.in = off(whole[2], b);
        out.splice(k, 1);
        k--;
    }
    return out;
}

/** How far over their water the levels a stream's sections are given run down a face (streams.js `faces`), null with none: only
 *  below a step. Without it any rise that deep along the line was taken for a cliff, and left dry with the water stopped at it. */
export function facesFor(anchors, depth) {
    const parts = anchors.slice(1, -1).flatMap(p => p.section ?? []);
    return parts.some(v => v.level != null) ? Math.max(depth, ...parts.map(v => v.depth ?? 0)) : null;
}

/** `anchors` with a section holding water at `level` starting `at` metres along their line, for each of `steps` (`{ at, level }`,
 *  ascending): at a point within 0.3 m of there, or a new one, the line running as it did. */
function withSteps(anchors, steps) {
    const along = anchorsAlong(anchors),
        out = structuredClone(anchors),
        // (each piece's new points, by the anchor it runs from)
        cuts = new Map();
    for (const s of steps) {
        const k = along.findIndex((a, q) => q > 0 && q < anchors.length - 1 && Math.abs(a - s.at) <= 0.3);
        if (k >= 0) {
            out[k].section = { ...out[k].section, level: s.level };
            continue;
        }
        let q = 0;
        while (q + 2 < along.length && along[q + 1] < s.at) q++;
        if (!cuts.has(q)) cuts.set(q, []);
        cuts.get(q).push(s);
    }
    for (const q of cuts.keys())
        for (const k of [q, q + 1]) {
            // (its handles as they lie now: a point put in beside it would turn them)
            const h = handlesOf(anchors, k);
            for (const side of ['in', 'out']) out[k][side] ??= off(h[side], anchors[k]);
        }
    const all = [];
    let shape = {};
    for (let k = 0; k < out.length; k++) {
        const p = out[k];
        all.push(p);
        if (p.section) shape = shapeOf(p.section);
        if (!cuts.has(k)) continue;
        const next = out[k + 1];
        let piece = [p, { x: p.x + p.out.x, y: p.y + p.out.y }, { x: next.x + next.in.x, y: next.y + next.in.y }, { x: next.x, y: next.y }],
            from = along[k];
        for (const s of cuts.get(k)) {
            const c = cut(piece, atLength(piece, s.at - from)),
                a = all.at(-1),
                n = { x: mm(c[3].x), y: mm(c[3].y), section: { ...shape, level: s.level } };
            a.out = off(c[1], c[0]);
            n.in = off(c[2], c[3]);
            all.push(n);
            piece = c.slice(3);
            from = s.at;
            n.out = off(c[4], c[3]);
            next.in = off(c[5], c[6]);
        }
    }
    // (an end's own outer handle draws nothing)
    delete all[0].in;
    delete all.at(-1).out;
    return all;
}

/** Where on Bézier piece `b` (0 to 1) `length` metres along it lies. */
function atLength([p0, p1, p2, p3], length) {
    const N = 400;
    let last = p0,
        s = 0;
    for (let n = 1; n <= N; n++) {
        const t = n / N,
            u = 1 - t,
            w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t],
            q = {
                x: w[0] * p0.x + w[1] * p1.x + w[2] * p2.x + w[3] * p3.x,
                y: w[0] * p0.y + w[1] * p1.y + w[2] * p2.y + w[3] * p3.y,
            },
            d = dm.hypot(q.x - last.x, q.y - last.y);
        if (s + d >= length) return Math.min(0.999, Math.max(0.001, (n - 1 + (length - s) / d) / N));
        s += d;
        last = q;
    }
    return 0.999;
}

/**
 * The steps a stream with water through `anchors` takes down its ground (`width` wide, its bed `depth` deep and its water
 * `water`; `own`: its record when it is cut again): `{ anchors, level, depth, faces, levels }` as its command takes them, `levels`
 * each section's along the line. Any levels its sections had are left out. Null where it runs level, as one body of water.
 * `fromFirst`: its water flows from its first point whatever cuts less, through any rise past its lowest ground as a canal.
 */
export function stepsOf(area, anchors, { width, depth, water, fromFirst = false }, own = null) {
    const bare = withoutSteps(anchors),
        { step, at, low } = groundAlong(area, bare, width, own),
        least = Math.max(SECTION_MIN, width),
        most = ANCHORS_MAX - bare.length,
        // (the ground a section's level is taken from to be the water's it leaves)
        sources = [bare[0], bare.at(-1)].map(p => {
            const level = waterAt(area, p, width / 2, own);
            return level === null ? null : { level, ground: level - wetStream(0, depth, water).level };
        }),
        [down, up] = (fromFirst ? [low] : [low, [...low].reverse()]).map(
            (g, q) => (sources[q] && split(g, step, least, most, sources[q])) || split(g, step, least, most),
        );
    if (!down || (!fromFirst && !up)) return null;
    // (between two waters, from the higher)
    const between = sources[0] && sources[1] ? sources[1].level - sources[0].level : 0,
        back = !fromFirst && (Math.abs(between) >= STEP_MIN ? between > 0 : up.cost < down.cost - 1e-6),
        best = back ? up : down;
    if (!best.ends.length) return null;
    const falls = back ? best.falls.reverse() : best.falls,
        // (an index is where a section starts the way the water flows)
        ends = back ? best.ends.map(k => low.length - 1 - k).reverse() : best.ends,
        held = falls.map(l => wetStream(l, depth, water)),
        steps = ends.map((k, q) => ({ at: at[k], level: held[q + 1].level }));
    return {
        anchors: withSteps(bare, steps),
        ...held[0],
        faces: mm(depth - held[0].depth + FACE),
        levels: held.map(h => h.level),
    };
}

/** Where the water a stream through `anchors` leaves (a lake's outlet) would run out down it, lower than its shore as far as the
 *  stream is wide and with no step to hold it: `{ x, y, ground, level }`, the highest place along its line before the ground falls
 *  away, its ground there and the water's level. Null when the ground holds it, or it leaves none. */
export function outletLeak(area, anchors, { width, depth, water, fromFirst = false }, own = null) {
    const bare = withoutSteps(anchors),
        plan = stepsOf(area, bare, { width, depth, water, fromFirst }, own);
    if (!plan) return null;
    const back = plan.levels[0] < plan.levels.at(-1),
        level = waterAt(area, back ? bare.at(-1) : bare[0], width / 2, own);
    if (level === null || level <= Math.max(...plan.levels) + HOLDS) return null;
    const line = back ? bare.map(({ in: i, out: o, ...p }) => ({ ...p, ...(o && { in: o }), ...(i && { out: i }) })).reverse() : bare,
        { at, low } = groundAlong(area, line, width, own),
        out = low.findIndex(l => l < level - SHALLOWS);
    if (out < 0) return null;
    let top = low.findIndex(Number.isFinite);
    for (let k = top; k < out; k++) if (Number.isFinite(low[k]) && low[k] > low[top]) top = k;
    const path = curvePath(line);
    let q = 0,
        s = 0;
    while (q + 2 < path.length) {
        const d = dm.hypot(path[q + 1].x - path[q].x, path[q + 1].y - path[q].y);
        if (s + d >= at[top]) break;
        s += d;
        q++;
    }
    return { x: path[q].x, y: path[q].y, ground: low[top], level };
}

/** The ground the first level of a stream through `anchors` is taken from: the lowest along its line, or with a section at its own
 *  level, along the part before it, as stepsOf takes it. Null where it has none of its own. */
export function firstGround(area, anchors, width, own = null) {
    const k = anchors.findIndex((p, q) => q > 0 && q < anchors.length - 1 && p.section?.level != null);
    if (k < 0) return lowestDryGround(area, curvePath(anchors), width, own);
    const { at, low } = groundAlong(area, anchors, width, own),
        end = anchorsAlong(anchors)[k],
        // (stepped up along its line, its first part is the lowest: under all the ground the water ran over)
        climbs = own?.level != null && anchors[k].section.level > own.level;
    let l = Infinity;
    for (let s = 0; s < at.length; s++) if (climbs || at[s] <= end + LIP + 1e-6) l = Math.min(l, low[s]);
    return Number.isFinite(l) ? tenth(l) : null;
}

/** How deep (m) a canal cut past which applying a stream says so. */
export const DEEP_CANAL = 6;

/** The most any sample went down from `before` to `after` (heights in the same order), in metres. */
export function deepestCut(before, after) {
    let most = 0;
    for (let k = 0; k < before.length; k++) most = Math.max(most, before[k] - after[k]);
    return most;
}
