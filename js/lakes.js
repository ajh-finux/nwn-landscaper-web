// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's lakes and coasts: streams (streams.js) of another shape, cut, owned, stacked and flooded as a stream is. From
// ajh-finux's water depth profiles (terrain-paint.js lakeDepthAt, coastDepthAt; draw-tools.js DEPTH_PROFILES), re-expressed for
// our stream records: a stream with `shape`.
//
// - `lake`: a closed outline round its anchors (sides.js loopPath). Its bed is the ground inside, cut `depth` at most, by its
//   `profile` of the distance d from the shore: `bell` (the default; full depth only at the deepest inside, its shoulder
//   steeper as `bank` is shorter), `steep` (full depth within 18% of `bank`, a flat floor beyond), `capped` (the bell no deeper
//   than `cap`: a flat floor), or `bowl`, `shelf` and `flat` (fixed curves over `bank` metres).
// - `coast`: an open line with the sea on its `sea` side (left or right, walking it from its first point). The ground on that
//   side within `width` of the line is cut: a shelf falling to a fifth of `depth` over `bank` metres, then on down to `depth`
//   at `width`. Its ends are square; the land side is left as it is (a wet coast's banks slope up from the water there).

import { SPACING } from './area.js';
import { linePath, stripReach, outlineEach, areaFrame } from './sides.js';
import { SampleMap, SampleSet } from './samples.js';
import * as dm from './dmath.js';

/** A lake's or a coast's depth (m), and a lake's bank width, at least and at most. */
export const SHAPE_DEPTH_MIN = 0.25;
export const SHAPE_DEPTH_MAX = 10;
export const LAKE_BANK_MIN = 0.1;
export const LAKE_BANK_MAX = 100;
/** A coast's seaward width (m), at least and at most; its shelf is at least a sample and a sample narrower. */
export const COAST_WIDTH_MIN = 1.25;
export const COAST_WIDTH_MAX = 100;
export const COAST_SHELF_MIN = 0.625;
/** A lake's bed paint fades in as a stream this wide may (roads.js fadeMax): over 10 m at most. */
export const LAKE_FADE_WIDTH = 20;
/** The lake profiles, the default first. */
export const LAKE_PROFILES = ['bell', 'steep', 'capped', 'bowl', 'shelf', 'flat'];
/** The fixed profiles' depth (a fraction of `depth`) at a fraction of `bank` from the shore: [[t, f], ...]. */
const POINTS = {
    bowl: [
        [0, 0],
        [0.25, 0.15625],
        [0.5, 0.5],
        [0.75, 0.84375],
        [1, 1],
    ],
    shelf: [
        [0, 0],
        [0.2, 0.2],
        [0.55, 0.2],
        [1, 1],
    ],
    flat: [
        [0, 0],
        [0.2, 1],
        [1, 1],
    ],
};
const EPS = 1e-7;
/** The side of the squares a coast's line is checked for crossing itself in (m). */
const COURSE_CELL = 4;
/** How fast a coast's shore past its end opens out in the band (metres): it eases out over its shelf's width plus the square of how
 *  far the sea has gone on out past the area's edge, over this. */
const OPEN_OUT = 12;
/** How deep a lake's or a coast's bed drops at most at its shore as steeply as its banks rise (m). Its profile eases in from
 *  nothing there, so without this the samples by the shore lie a hair under the water and its line follows their grid. */
const SHORE_LIP = 0.3;
/** `depth`, `d` metres in from where the bed meets the water, with the lip, `most` deep at most. */
const lip = (depth, d, most) => (depth > 0 ? Math.min(most, Math.max(depth, Math.min(SHORE_LIP, d))) : depth);

const unit = t => Math.max(0, Math.min(1, t));
const smooth = t => {
    t = unit(t);
    return t * t * (3 - 2 * t);
};

function fraction(points, t) {
    t = unit(t);
    for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i];
        if (t <= x) {
            const [px, py] = points[i - 1];
            return py + ((y - py) * (t - px)) / (x - px);
        }
    }
    return 1;
}

/** How deep lake `s` (its `depth`, `bank`, `profile`, `cap`) is `d` metres in from its shore, its deepest inside `reach` metres
 *  from the shore. */
export function lakeDepthAt(s, d, reach) {
    const { depth, bank } = s,
        profile = s.profile ?? 'bell';
    if (POINTS[profile]) return depth * fraction(POINTS[profile], d / bank);
    const fit = Math.min(bank, reach);
    if (!(fit > 0)) return 0;
    if (profile === 'steep') return depth * smooth(d / (0.18 * fit));
    // (the bell is deepest only at the deepest inside, however broad the lake; a shorter bank steepens its shoulder)
    const t = unit(d / reach),
        u = t + 0.5 * (1 - fit / reach) * t * (1 - t),
        bell = (depth * (1 - dm.cos(Math.PI * u))) / 2;
    return profile === 'capped' ? Math.min(s.cap, bell) : bell;
}

/** How deep coast `s` (its `depth`, `width`, `bank`) is `d` metres out to sea: its shelf to a fifth of its depth, then the
 *  rest. */
export function coastDepthAt(s, d) {
    return s.depth * (d <= s.bank ? 0.2 * smooth(d / s.bank) : 0.2 + 0.8 * smooth((d - s.bank) / (s.width - s.bank)));
}

/** The line a lake or a coast is drawn along: a lake's outline, closed; a coast's line. */
export const shapePath = s => linePath(s.anchors, s.shape === 'lake');

/** Refuses a coast line that crosses or touches itself: which side is the sea would change along it. Each segment is tested
 *  against those sharing a square of a grid with it, not every other one. */
function checkCourse(path) {
    const pts = path.filter((q, i) => !i || dm.hypot(q.x - path[i - 1].x, q.y - path[i - 1].y) > EPS);
    const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x),
        sign = x => (x > EPS ? 1 : x < -EPS ? -1 : 0),
        box = (p, q, r, s) =>
            Math.max(p.x, q.x) + EPS >= Math.min(r.x, s.x) &&
            Math.max(r.x, s.x) + EPS >= Math.min(p.x, q.x) &&
            Math.max(p.y, q.y) + EPS >= Math.min(r.y, s.y) &&
            Math.max(r.y, s.y) + EPS >= Math.min(p.y, q.y);
    // (segment i runs from pts[i - 1] to pts[i]; the grid's squares hold the segments whose boxes reach into them)
    const cells = new Map(),
        seen = new Int32Array(pts.length).fill(-1),
        cell = v => Math.floor(v / COURSE_CELL);
    for (let j = 1; j < pts.length; j++) {
        const [r, s] = [pts[j - 1], pts[j]],
            ci0 = cell(Math.min(r.x, s.x) - EPS),
            ci1 = cell(Math.max(r.x, s.x) + EPS),
            cj0 = cell(Math.min(r.y, s.y) - EPS),
            cj1 = cell(Math.max(r.y, s.y) + EPS);
        for (let cj = cj0; cj <= cj1; cj++)
            for (let ci = ci0; ci <= ci1; ci++) {
                const key = `${ci},${cj}`,
                    held = cells.get(key);
                for (const i of held ?? []) {
                    if (i > j - 2 || seen[i] === j) continue;
                    seen[i] = j;
                    const [p, q] = [pts[i - 1], pts[i]];
                    if (
                        box(p, q, r, s) &&
                        sign(cross(p, q, r)) * sign(cross(p, q, s)) <= 0 &&
                        sign(cross(r, s, p)) * sign(cross(r, s, q)) <= 0
                    )
                        throw new Error('the coast crosses itself: draw it as one line along the shore');
                }
                if (held) held.push(j);
                else cells.set(key, [j]);
            }
    }
}

/** Refuses lake or coast `spec`'s own values (its `shape`, `depth`, `bank`, and a lake's `profile` and `cap`, a coast's `width`
 *  and `sea`), changing nothing. */
export function checkShape(spec) {
    const noun = spec.shape;
    if (!(spec.depth >= SHAPE_DEPTH_MIN && spec.depth <= SHAPE_DEPTH_MAX))
        throw new Error(`a ${noun} is ${SHAPE_DEPTH_MIN} to ${SHAPE_DEPTH_MAX} m deep`);
    if (spec.shape === 'lake') {
        if (!LAKE_PROFILES.includes(spec.profile ?? 'bell')) throw new Error(`a lake's profile is one of ${LAKE_PROFILES.join(', ')}`);
        if (!(spec.bank >= LAKE_BANK_MIN && spec.bank <= LAKE_BANK_MAX))
            throw new Error(`a lake's bank is ${LAKE_BANK_MIN} to ${LAKE_BANK_MAX} m wide`);
        if (spec.profile === 'capped' && !(spec.cap >= SHAPE_DEPTH_MIN && spec.cap <= SHAPE_DEPTH_MAX))
            throw new Error(`a capped lake's floor is ${SHAPE_DEPTH_MIN} to ${SHAPE_DEPTH_MAX} m deep`);
        if (spec.profile !== 'capped' && spec.cap != null) throw new Error('only a capped lake has a floor depth');
        if (spec.anchors?.length < 3) throw new Error('a lake goes round 3 points at least');
    } else if (spec.shape === 'coast') {
        if (spec.sea !== 'left' && spec.sea !== 'right') throw new Error("a coast's sea is on its left or its right");
        if (spec.far !== undefined && typeof spec.far !== 'boolean') throw new Error('far is true or false');
        if (!(spec.width >= COAST_WIDTH_MIN && spec.width <= COAST_WIDTH_MAX))
            throw new Error(`a coast's sea reaches ${COAST_WIDTH_MIN} to ${COAST_WIDTH_MAX} m out`);
        if (!(spec.bank >= COAST_SHELF_MIN && spec.bank <= spec.width - COAST_SHELF_MIN))
            throw new Error(`a coast's shelf is ${COAST_SHELF_MIN} m wide at least, and ${COAST_SHELF_MIN} m narrower than its sea`);
    } else throw new Error(`no such stream shape: ${spec.shape}`);
}

/** Whether `c` (a stream record with a `shape`) keeps its shape's values as a saved area holds them. */
export function validShape(c) {
    try {
        checkShape(c);
    } catch {
        return false;
    }
    if (c.anchors.some(p => p.section !== undefined)) return false;
    return c.shape === 'lake'
        ? c.width === undefined && c.sea === undefined && c.far === undefined
        : c.profile === undefined && c.cap === undefined && (c.far === undefined || c.far === true);
}

/** How far (m) from its line lake or coast `s` may cut, its banks aside: a lake to the middle of its outline, a coast's sea as far
 *  as the area goes (one saved before its sea ran on: its width). */
export function shapeReach(s) {
    // (a coast's sea runs on past its width, as far as the area goes: but one saved before stops at its width)
    if (s.shape === 'coast') return s.far ? Infinity : s.width;
    const path = shapePath(s),
        xs = path.map(p => p.x),
        ys = path.map(p => p.y);
    return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + SPACING;
}

/** Within this of a lake's outline (m), its depth is measured from the outline as drawn; further in, from the outline through
 *  every LAKE_COARSE-th of its points (chords a couple of metres long), which lies within a few centimetres of it: measuring
 *  each sample of a lake across a canvas from every quarter metre of its outline took most of a minute. */
const LAKE_NEAR = 8;
const LAKE_COARSE = 8;

/** The lake's samples inside its outline, each with its distance from the shore: `{ keys (ascending), dist (each one's, a
 *  Float64Array), reach (the most) }`. */
function lakeInside(grid, s) {
    const path = shapePath(s),
        frame = areaFrame(grid),
        keys = [];
    outlineEach(frame, path, k => keys.push(k));
    const dist = new Float64Array(keys.length);
    if (!keys.length) return { keys, dist, reach: 0 };
    // (no sample inside lies further from the outline than half its box's narrower side: shapeReach)
    const R = shapeReach(s),
        near = stripReach(frame, path, Math.min(R, LAKE_NEAR), true);
    let far = null,
        reach = 0;
    for (let n = 0; n < keys.length; n++) {
        let d = near.distance(keys[n]);
        if (d === undefined) {
            far ??= stripReach(frame, coarse(path), R + LAKE_NEAR, true);
            // (as far in as the samples nearer the shore at least: the chords cut the corners)
            d = Math.max(LAKE_NEAR, far.distance(keys[n]) ?? R);
        }
        dist[n] = d;
        reach = Math.max(reach, d);
    }
    return { keys, dist, reach };
}

/** Closed line `path` through every LAKE_COARSE-th of its points, and back to its first. */
function coarse(path) {
    const out = [];
    for (let n = 0; n < path.length - 1; n += LAKE_COARSE) out.push(path[n]);
    out.push(path.at(-1));
    return out;
}

/** Whether a sample `sign` (sides.js stripReach's) lies out to sea from coast `s`. */
const seaward = (s, sign) => (s.sea === 'left' ? sign > 0 : sign < 0);

/** Line `path`'s ends: for each (-1 its first, 1 its last) the point `p` and the way out past it (`tx`, `ty`, a unit). */
function coastTips(path) {
    const m = path.length - 1,
        tip = e => {
            const [p, q] = e < 0 ? [path[0], path[1]] : [path[m], path[m - 1]],
                l = dm.hypot(p.x - q.x, p.y - q.y) || 1;
            return { p, tx: (p.x - q.x) / l, ty: (p.y - q.y) / l };
        };
    return { [-1]: tip(-1), 1: tip(1) };
}

/** Where sample `k` of `frame` lies from end `tip` (coastTips'): how far `past` it, and how far `across` its line. */
function tipOf(frame, tip, k) {
    const { p, tx, ty } = tip,
        x = frame.x0 + (k % frame.nx) * SPACING - p.x,
        y = frame.y0 + Math.floor(k / frame.nx) * SPACING - p.y;
    return { past: x * tx + y * ty, across: Math.abs(x * ty - y * tx) };
}

/**
 * Coast `s`'s sea bed over `frame` (sides.js), each sample it cuts as `fn(k, depth, edge, end, open)`, ascending: `edge`
 * how far in it lies from the shore (or a rounded end), `open` whether it lies past its width. Its floor falls to its depth at
 * its width; a coast drawn since its sea ran on (`far`) holds that depth past it on out to the frame's edge, as a sea does,
 * rather than stopping in a wall (openSea stops it at other water and chasms); one saved before keeps the bed it was cut with.
 * Past each end of its line the bed eases back up to the land over its shelf's width, out to sea as near the shore, so its ends
 * are rounded, not a square step. Without `open`, none past its width (as a coast saved before its sea ran on cut).
 *
 * Only the ground within its width (and its rounded ends) is measured from the line; the open sea past it is filled out from
 * there, square by square, never back over that ground nor past a rounded end, as a flood: measuring every sample of a canvas
 * from each bend of a winding line took minutes.
 */
function coastEach(frame, s, fn, open = !!s.far) {
    const path = shapePath(s),
        tips = coastTips(path),
        far = !!s.far;
    if (!far || !open) {
        stripReach(frame, path, s.width + s.bank, true).each((k, d, sign, _along, end) => {
            if (!(d > EPS) || !seaward(s, sign) || d > (end ? Infinity : s.width)) return;
            if (!end) {
                fn(k, lip(coastDepthAt(s, d), d, s.depth), far ? d : Math.min(d, s.width - d), 0, false);
                return;
            }
            const { past, across } = tipOf(frame, tips[end], k);
            if (across > s.width || past >= s.bank) return;
            const depth = lip(coastDepthAt(s, across) * (1 - smooth(past / s.bank)), Math.min(across, s.bank - past), s.depth);
            fn(k, depth, far ? Math.min(across, s.bank - past) : Math.min(across, s.width - across, s.bank - past), end, false);
        });
        return;
    }
    const { nx, ny } = frame,
        n = nx * ny,
        last = path.length - 2,
        // (past its width the floor is as deep as it goes: within this, all of its rounded ends too)
        W = dm.hypot(s.width, s.bank) + SPACING,
        // (each sample's nearest segment of the line, -1 none yet, and its squared distance; whether it was measured)
        seg = new Int32Array(n).fill(-1),
        near = new Float64Array(n).fill(Infinity),
        measured = new Uint8Array(n),
        // (a measured one's side and end, as the strip found them: by a bend's point it may be either segment's)
        sides = new Int8Array(n),
        ends = new Int8Array(n),
        starts = [];
    for (let k = 0, s0 = 0; k <= last; k++) {
        starts.push(s0);
        const dx = path[k + 1].x - path[k].x,
            dy = path[k + 1].y - path[k].y;
        s0 += Math.sqrt(dx * dx + dy * dy);
    }
    // (the segment a point `along` the line lies on: the last that starts at or before it)
    const segOf = along => {
        let lo = 0,
            hi = last;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= along) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    };
    const emit = (k, d, sign, end, measuredHere) => {
        if (!(d > EPS) || !seaward(s, sign)) return;
        if (!end) {
            fn(k, lip(coastDepthAt(s, Math.min(d, s.width)), d, s.depth), d, 0, d > s.width);
            return;
        }
        const { past, across } = tipOf(frame, tips[end], k);
        if (past >= s.bank) return;
        fn(
            k,
            lip(coastDepthAt(s, Math.min(across, s.width)) * (1 - smooth(past / s.bank)), Math.min(across, s.bank - past), s.depth),
            Math.min(across, s.bank - past),
            end,
            across > s.width || !measuredHere,
        );
    };
    stripReach(frame, path, W, true).each((k, d, sign, along, end) => {
        measured[k] = 1;
        seg[k] = segOf(along);
        near[k] = d * d;
        sides[k] = sign;
        ends[k] = end;
    });
    // Past it, each sample's nearest segment is one of its neighbours' or one further along the line from it: carried out
    // over the frame in two sweeps, as a distance transform carries its nearest points.
    // (the squared distance from (x, y) to segment i)
    const d2Of = (i, x, y) => {
        const a = path[i],
            b = path[i + 1],
            dx = b.x - a.x,
            dy = b.y - a.y,
            len = dx * dx + dy * dy,
            t = len > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0,
            ex = x - a.x - t * dx,
            ey = y - a.y - t * dy;
        return ex * ex + ey * ey;
    };
    const from = (k, m) => {
        const c = seg[m];
        if (c < 0 || c === seg[k]) return;
        const x = frame.x0 + (k % nx) * SPACING,
            y = frame.y0 + ((k / nx) | 0) * SPACING;
        let best = c,
            bd = d2Of(c, x, y);
        for (let i = c - 1; i >= 0; i--) {
            const d = d2Of(i, x, y);
            if (!(d < bd)) break;
            bd = d;
            best = i;
        }
        if (best === c)
            for (let i = c + 1; i <= last; i++) {
                const d = d2Of(i, x, y);
                if (!(d < bd)) break;
                bd = d;
                best = i;
            }
        if (bd < near[k] || (bd === near[k] && best < seg[k])) {
            near[k] = bd;
            seg[k] = best;
        }
    };
    for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
            const k = j * nx + i;
            if (measured[k]) continue;
            if (i > 0) from(k, k - 1);
            if (j > 0) {
                if (i > 0) from(k, k - nx - 1);
                from(k, k - nx);
                if (i < nx - 1) from(k, k - nx + 1);
            }
        }
        for (let i = nx - 2; i >= 0; i--) if (!measured[j * nx + i]) from(j * nx + i, j * nx + i + 1);
    }
    for (let j = ny - 1; j >= 0; j--) {
        for (let i = nx - 1; i >= 0; i--) {
            const k = j * nx + i;
            if (measured[k]) continue;
            if (i < nx - 1) from(k, k + 1);
            if (j < ny - 1) {
                if (i < nx - 1) from(k, k + nx + 1);
                from(k, k + nx);
                if (i > 0) from(k, k + nx - 1);
            }
        }
        for (let i = 1; i < nx; i++) if (!measured[j * nx + i]) from(j * nx + i, j * nx + i - 1);
    }
    // Each as the strip reads it: its side of its nearest segment, and past an end if that is the end's.
    for (let k = 0; k < n; k++) {
        const c = seg[k];
        if (c < 0) continue;
        if (measured[k]) {
            emit(k, Math.sqrt(near[k]), sides[k], ends[k], true);
            continue;
        }
        const x = frame.x0 + (k % nx) * SPACING,
            y = frame.y0 + ((k / nx) | 0) * SPACING,
            p = path[c],
            q = path[c + 1],
            dx = q.x - p.x,
            dy = q.y - p.y,
            len = dx * dx + dy * dy,
            cross = dx * (y - p.y) - dy * (x - p.x),
            side = Math.abs(cross) < 1e-9 * (Math.sqrt(len) || 1) ? 0 : Math.sign(cross);
        if (!seaward(s, side)) continue;
        const raw = len > 0 ? ((x - p.x) * dx + (y - p.y) * dy) / len : 0;
        emit(k, Math.sqrt(near[k]), side, c === 0 && raw < 0 ? -1 : c === last && raw > 1 ? 1 : 0, false);
    }
}

/**
 * A rough look at lake or coast `s`'s bed over `grid`, for a point being dragged (Draw's dots), in a few milliseconds where
 * shapeBed takes seconds: `{ depth, reach }` as shapeBed's, but only every `stride`th sample each way, its line thinned to a
 * point every few metres, and a coast's sea past its width not stopped at other water or a chasm (openSea).
 */
export function roughShapeDepth(grid, s, stride) {
    const full = shapePath(s),
        lake = s.shape === 'lake',
        gap = Math.max(SPACING, (stride * SPACING) / 2),
        path = [full[0]];
    for (const p of full) if (dm.hypot(p.x - path.at(-1).x, p.y - path.at(-1).y) >= gap) path.push(p);
    const end = full.at(-1);
    if (path.at(-1) !== end) path.push(end);
    if (lake && (path[0].x !== end.x || path[0].y !== end.y)) path.push(path[0]);
    const last = path.length - 2,
        tips = lake ? null : coastTips(path),
        depth = new Map(),
        far = [],
        // (each segment's start, its way along, and one over its length squared: the loop over them is the cost)
        ax = new Float64Array(last + 1),
        ay = new Float64Array(last + 1),
        sx = new Float64Array(last + 1),
        sy = new Float64Array(last + 1),
        inv = new Float64Array(last + 1);
    for (let n = 0; n <= last; n++) {
        ax[n] = path[n].x;
        ay[n] = path[n].y;
        sx[n] = path[n + 1].x - ax[n];
        sy[n] = path[n + 1].y - ay[n];
        const len = sx[n] * sx[n] + sy[n] * sy[n];
        inv[n] = len > 0 ? 1 / len : 0;
    }
    let reach = 0;
    for (let j = 0; j < grid.ny; j += stride)
        for (let i = 0; i < grid.nx; i += stride) {
            const x = i * SPACING,
                y = j * SPACING;
            let best = Infinity,
                c = -1,
                inside = false;
            for (let n = 0; n <= last; n++) {
                const px = x - ax[n],
                    py = y - ay[n],
                    dx = sx[n],
                    dy = sy[n],
                    t = Math.min(1, Math.max(0, (px * dx + py * dy) * inv[n])),
                    ex = px - t * dx,
                    ey = py - t * dy,
                    d2 = ex * ex + ey * ey;
                if (lake && py < 0 !== py - dy < 0 && px < (py * dx) / dy) inside = !inside;
                if (d2 < best) {
                    best = d2;
                    c = n;
                }
            }
            const a = path[c],
                b = path[c + 1],
                dx = b.x - a.x,
                dy = b.y - a.y,
                len = dx * dx + dy * dy,
                raw = len > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / len : 0,
                cross = dx * (y - a.y) - dy * (x - a.x),
                d = Math.sqrt(best),
                k = j * grid.nx + i;
            if (lake) {
                if (inside && d > EPS) {
                    far.push([k, d]);
                    reach = Math.max(reach, d);
                }
                continue;
            }
            if (!(d > EPS) || !seaward(s, Math.sign(cross))) continue;
            const e = c === 0 && raw < 0 ? -1 : c === last && raw > 1 ? 1 : 0;
            if (!e) {
                if (d <= s.width || s.far) depth.set(k, lip(coastDepthAt(s, Math.min(d, s.width)), d, s.depth));
                continue;
            }
            const { p, tx, ty } = tips[e],
                past = (x - p.x) * tx + (y - p.y) * ty,
                across = Math.abs((x - p.x) * ty - (y - p.y) * tx);
            if (past >= s.bank || (!s.far && across > s.width)) continue;
            depth.set(
                k,
                lip(coastDepthAt(s, Math.min(across, s.width)) * (1 - smooth(past / s.bank)), Math.min(across, s.bank - past), s.depth),
            );
        }
    if (lake) {
        const most = Math.min(s.depth, s.cap ?? Infinity);
        for (const [k, d] of far) depth.set(k, lip(lakeDepthAt(s, d, reach), d, most));
    }
    return { depth, reach: lake ? reach : null };
}

/**
 * Lake or coast `s`'s bed over `grid` (the area): `{ depth (Map, sample to how deep its bed is cut there, ascending), open (a
 * coast's samples past its width: openSea), reach (a lake's deepest inside, metres from the shore), past(extra) }`: `past` the samples beyond its edge within `extra` metres
 * (outside a lake's outline; a coast's land side), a Map to their distance past it. `most`: the most samples it may cut.
 */
export function shapeBed(grid, s, most) {
    // (the same for the same grid size and shape: one edit asks for it several times, stack.js, streams.js and coastEntry)
    const key = JSON.stringify([grid.nx, grid.ny, s.shape, s.anchors, s.width, s.bank, s.depth, s.sea, !!s.far, s.profile, s.cap]);
    let b = beds.get(key);
    if (!b) {
        b = bedOfShape(grid, s);
        if (beds.size >= 4) beds.delete(beds.keys().next().value);
        beds.set(key, b);
    }
    if (b.depth.size > most)
        throw new Error(
            s.shape === 'lake'
                ? 'the lake is too large: draw it in smaller pieces'
                : 'the coast is too long or wide: draw it in shorter pieces',
        );
    return b;
}

/**
 * Bed `b` (shapeBed's) of a coast over `ground` as it is: its sea past its width only where it reaches from the strip within
 * its width without crossing other water (not its own: `own()`, a Set of the samples of its bed as last cut) or a chasm, so it
 * stops there as a sea stops at a shore. A Map (ascending), as `b.depth`; `b.depth` itself when nothing stops it, and a lake's.
 */
export function openSea(ground, b, own = () => new Set()) {
    if (!b.open?.size) return b.depth;
    const n = ground.nx,
        ny = ground.ny,
        water = ground.waterLevel,
        chasm = ground.chasm,
        cave = ground.enclosed?.();
    let mine = null;
    const mineHas = k => {
        mine ??= own();
        return mine.has(k);
    };
    const stopped = [];
    for (const k of b.open)
        if (chasm?.[k] || (water && !Number.isNaN(water[k]) && !mineHas(k)) || (cave && ground.void(k % n, Math.floor(k / n))))
            stopped.push(k);
    // (nothing in its way: all of it, the open sea lying along the strip within its width)
    if (!stopped.length) return b.depth;
    // (0: not its open sea; 1: open sea not reached yet; 2: reached)
    const state = new Uint8Array(n * ny),
        queue = [];
    for (const k of b.open) state[k] = 1;
    for (const k of stopped) state[k] = 0;
    const go = m => {
        if (state[m] !== 1) return;
        state[m] = 2;
        queue.push(m);
    };
    for (const k of b.depth.keys()) if (!b.open.has(k)) queue.push(k);
    while (queue.length) {
        const k = queue.pop(),
            i = k % n;
        if (i > 0) go(k - 1);
        if (i < n - 1) go(k + 1);
        if (k >= n) go(k - n);
        if (k + n < n * ny) go(k + n);
    }
    const out = new SampleMap(n * ny);
    for (const [k, d] of b.depth) if (state[k] === 2 || !b.open.has(k)) out.set(k, d);
    return out;
}

/** shapeBed's, kept for the last few asked. Shared: don't change them. */
const beds = new Map();
function bedOfShape(grid, s) {
    const frame = areaFrame(grid),
        path = shapePath(s);
    if (s.shape === 'lake') {
        const { keys, dist, reach } = lakeInside(grid, s);
        if (!keys.length) throw new Error('the lake lies outside the area');
        if (!(reach > EPS)) throw new Error('the lake has no ground inside its outline: draw it wider');
        const most = Math.min(s.depth, s.cap ?? Infinity),
            depth = new SampleMap(grid.nx * grid.ny);
        for (let n = 0; n < keys.length; n++) depth.set(keys[n], lip(lakeDepthAt(s, dist[n], reach), dist[n], most));
        return {
            depth,
            reach,
            past: extra => {
                const out = new Map();
                for (const [k, v] of stripReach(frame, path, extra, true)) if (!depth.has(k)) out.set(k, v.d);
                return out;
            },
        };
    }
    checkCourse(path);
    const depth = new SampleMap(grid.nx * grid.ny),
        open = new SampleSet(grid.nx * grid.ny),
        ends = new Map();
    coastEach(frame, s, (k, d, _edge, end, o) => {
        depth.set(k, d);
        if (o) open.add(k);
        if (end) ends.set(k, end);
    });
    if (!depth.size) throw new Error('the coast has no sea inside the area: turn its sea the other way, or move it');
    return {
        depth,
        open,
        ends,
        reach: null,
        past: extra => {
            const out = new Map();
            for (const [k, v] of stripReach(frame, path, extra)) if (!depth.has(k) && !seaward(s, v.sign)) out.set(k, v.d);
            return out;
        },
    };
}

/**
 * Coast `s`'s sea bed past the area's edge, in the band round it (band.js): a Map (ascending) from each of the band's own
 * samples it cuts to how deep. Within its width it is the coast's profile; further out each sample carries on from its
 * neighbour nearer the area (straight out from an edge, diagonally from a corner), so the sea bed runs on as deep as it got,
 * with no wall at the edge or where the strip ends; but not on out past an end, where it has eased back up to the land.
 * `depth`: its bed in the area (shapeBed's, or openSea's), `inEnds` which end each of the area's samples of it eases up past
 * (shapeBed's `ends`).
 */
export function coastBand(area, s, depth, inEnds = new Map()) {
    const band = area.band,
        out = new Map();
    if (!band || s.shape !== 'coast') return out;
    const { n, nx, ny } = band,
        own = new Map(),
        rings = Array.from({ length: 2 * n + 1 }, () => []);
    // (which end each sample eases up past, if any: the carry doesn't go on out that way)
    const tips = coastTips(shapePath(s)),
        ends = new Map();
    // (its own there: a coast drawn since its sea ran on, all of it, its open sea kept only where the sea beside it nearer the
    // area is cut, so it stops where the area's does (openSea); one saved before, within its width, measured over the band's
    // four sides alone, and on past it the sea carried out from the area's)
    const openOwn = new Set();
    if (s.far)
        coastEach({ x0: -n * SPACING, y0: -n * SPACING, nx, ny }, s, (key, d, _edge, end, open) => {
            if (band.inArea(key % nx, Math.floor(key / nx), area)) return;
            own.set(key, d);
            if (open) openOwn.add(key);
            if (end) ends.set(key, end);
        });
    else
        for (const [i0, j0, w, h] of [
            [0, 0, nx, n],
            [0, n + area.ny, nx, n],
            [0, n, n, area.ny],
            [n + area.nx, n, n, area.ny],
        ])
            if (w > 0 && h > 0)
                coastEach(
                    { x0: (i0 - n) * SPACING, y0: (j0 - n) * SPACING, nx: w, ny: h },
                    s,
                    (key, d, _edge, end) => {
                        const at = (j0 + Math.floor(key / w)) * nx + i0 + (key % w);
                        own.set(at, d);
                        if (end) ends.set(at, end);
                    },
                    false,
                );
    const side = (c, m) => (c < 0 ? -1 : c > m - 1 ? 1 : 0),
        k = (i, j) => j * nx + i;
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            const di = side(i - n, area.nx),
                dj = side(j - n, area.ny);
            if (di || dj)
                rings[(di && (di < 0 ? n - i : i - n - area.nx + 1)) + (dj && (dj < 0 ? n - j : j - n - area.ny + 1))].push(k(i, j));
        }
    for (const ring of rings)
        for (const key of ring) {
            const i = key % nx,
                j = (key - i) / nx,
                di = side(i - n, area.nx),
                dj = side(j - n, area.ny);
            const inward =
                di && dj
                    ? [
                          [di, dj],
                          [di, 0],
                          [0, dj],
                      ]
                    : [[di, dj]];
            const cut = ([a, b]) => {
                const ii = i - a,
                    jj = j - b;
                return band.inArea(ii, jj, area) ? depth.has((jj - n) * area.nx + ii - n) : out.has(k(ii, jj));
            };
            if (own.has(key)) {
                if (!openOwn.has(key) || inward.some(cut)) out.set(key, own.get(key));
                continue;
            }
            // From the neighbour nearer the area: diagonally in a corner, else straight; never on out past an end.
            for (const [a, b] of inward) {
                const ii = i - a,
                    jj = j - b,
                    at = band.inArea(ii, jj, area),
                    from = at ? (jj - n) * area.nx + ii - n : k(ii, jj),
                    end = (at ? inEnds : ends).get(from),
                    t = end && tips[end],
                    d = at ? depth.get(from) : out.get(from);
                if (d === undefined || (t && (a * t.tx + b * t.ty) / dm.hypot(a, b) > 0.5)) continue;
                out.set(key, d);
                if (end) ends.set(key, end);
                break;
            }
        }
    // Past an end that reaches the area's edge, the shore opens out as the sea goes on out past it, curving away from the
    // line, so the band holds open sea, not a straight-sided channel the coast's length.
    for (const e of [-1, 1]) {
        const { p, tx, ty } = tips[e],
            // (the way along the line, walking it: across's sign as stripReach gives it)
            [lx, ly] = e > 0 ? [tx, ty] : [-tx, -ty],
            rel = (x, y) => {
                const cross = lx * (y - p.y) - ly * (x - p.x);
                return { past: (x - p.x) * tx + (y - p.y) * ty, across: Math.abs(cross), sea: seaward(s, Math.sign(cross)) };
            };
        let from = -1;
        for (const [key, end] of inEnds) {
            const i = key % area.nx,
                j = (key - i) / area.nx;
            if (end === e && (i === 0 || j === 0 || i === area.nx - 1 || j === area.ny - 1))
                from = Math.max(from, rel(i * SPACING, j * SPACING).across);
        }
        if (from < 0) continue;
        for (let j = 0; j < ny; j++)
            for (let i = 0; i < nx; i++) {
                if (band.inArea(i, j, area)) continue;
                const { past, across, sea } = rel((i - n) * SPACING, (j - n) * SPACING);
                // (and up to a shelf short of the end the open sea is as deep as the line's profile: the straight carry tilts off it)
                if (!sea || past <= -s.bank || across <= from) continue;
                const reach = s.bank + dm.sq(across - from) / OPEN_OUT;
                if (past >= reach) continue;
                const d = lip(
                        coastDepthAt(s, Math.min(across, s.width)) * (1 - smooth(Math.max(0, past) / reach)),
                        reach - Math.max(0, past),
                        s.depth,
                    ),
                    key = k(i, j);
                if (!(out.get(key) >= d)) out.set(key, d);
            }
    }
    return new Map([...out].sort((p, q) => p[0] - q[0]));
}

/** coastBand of coast `s` over `area`, its bed there from shapeBed: kept for the last few coasts and grids asked, as one edit asks
 *  for the same one several times (stack.js, streams.js) and each walks the whole band. The Maps are shared: don't change them. */
const bands = new Map();
/** The entries for a coast's bed in the area stopped short of the whole of it (openSea's), by that bed. */
const stoppedBands = new WeakMap();
function coastEntry(area, s, stopped = null) {
    const key = JSON.stringify([area.nx, area.ny, area.band.nx, area.band.n, s.anchors, s.width, s.bank, s.depth, s.sea, !!s.far]);
    let e = bands.get(key);
    if (!e) {
        // (a coast on a canvas may lie wholly past its old area's edge, its sea all in the band: frameBandOf)
        let depth = new Map(),
            ends = new Map();
        try {
            ({ depth, ends } = shapeBed(area, s, Infinity));
        } catch {
            /* none inside */
        }
        e = { depth, ends, band: smoothBand(area, coastBand(area, s, depth, ends), depth), banks: null };
        if (bands.size >= 4) bands.delete(bands.keys().next().value);
        bands.set(key, e);
    }
    if (!stopped || stopped === e.depth) return e;
    let f = stoppedBands.get(stopped);
    if (!f) {
        f = { depth: stopped, band: smoothBand(area, coastBand(area, s, stopped, e.ends), stopped), banks: null };
        stoppedBands.set(stopped, f);
    }
    return f;
}
/** Coast `s`'s sea past `area`'s edge (smoothBand's of coastBand), carried out from `depth`, its bed in the area as cut
 *  (openSea's: where it stops short of the edge, so does the sea past it), or the whole of it. */
export function coastBandOf(area, s, depth = null) {
    if (!area.band || s.shape !== 'coast') return new Map();
    return coastEntry(area, s, depth).band;
}

/**
 * Coast `s` on a canvas made from its area, `s.frame` ([i0, j0, nx, ny]) that area's samples on canvas `grid`: the canvas round
 * the old area is its band, so the sea there is worked out from the coast as it is now, as the area's band would hold it
 * (coastBandOf over a band reaching the canvas's edge). `{ bed, banks, outside(k) }`: Maps from the canvas's samples past the
 * old area's edge to how deep (coastBandOf) and how far past the bed (coastBanksOf), and whether a canvas sample lies past it.
 */
export function frameBandOf(grid, s) {
    const [i0, j0, nx, ny] = s.frame,
        outside = k => {
            const i = k % grid.nx,
                j = (k - i) / grid.nx;
            return i < i0 || j < j0 || i >= i0 + nx || j >= j0 + ny;
        },
        bed = new Map(),
        banks = new Map();
    if (s.shape !== 'coast') return { bed, banks, outside };
    const n = Math.max(0, i0, j0, grid.nx - i0 - nx, grid.ny - j0 - ny),
        bnx = nx + 2 * n,
        band = { n, nx: bnx, ny: ny + 2 * n, offset: n * SPACING, inArea: (i, j) => i >= n && j >= n && i < n + nx && j < n + ny },
        area = { nx, ny, band },
        t = { ...s, anchors: s.anchors.map(p => ({ ...p, x: p.x - i0 * SPACING, y: p.y - j0 * SPACING })) };
    const onto = (from, to) => {
        for (const [k, v] of from) {
            const i = (k % bnx) - n + i0,
                j = Math.floor(k / bnx) - n + j0;
            if (i >= 0 && j >= 0 && i < grid.nx && j < grid.ny) to.set(j * grid.nx + i, v);
        }
    };
    onto(coastBandOf(area, t), bed);
    onto(coastBanksOf(area, t), banks);
    return { bed, banks, outside };
}

/** The band's bed is smoothed over this many samples (a Gaussian's sigma), and its shore drawn where that's this deep (m). */
const BAND_BLUR = 1;
const BAND_SHORE = 0.1;

/**
 * Coast bed `bed` in the band (coastBand's) smoothed, the area's bed (`depth`) beside the edge in it too, so its shore crosses the
 * samples where the smoothed bed is BAND_SHORE deep instead of following their grid: carried out sample by sample, its edge
 * is their stairs. Deeper than twice that it keeps its depth. A Map (ascending), and in `rim` the samples by it short of that
 * depth, each to how far short (m): their ground lies that far over the water, so the shore runs on smoothly to its banks.
 */
function smoothBand(area, bed, depth) {
    const band = area.band,
        { n, nx, ny } = band,
        r = Math.ceil(2 * BAND_BLUR),
        f = new Float32Array(nx * ny);
    for (const [k, d] of bed) f[k] = d;
    for (const [k, d] of depth) {
        const i = k % area.nx,
            j = (k - i) / area.nx;
        f[(j + n) * nx + i + n] = d;
    }
    const w = Array.from({ length: 2 * r + 1 }, (_, d) => dm.exp(-dm.sq(d - r) / (2 * BAND_BLUR * BAND_BLUR))),
        sum = w.reduce((p, q) => p + q, 0);
    // (across, then down: a Gaussian's two halves)
    const pass = (from, step, len, count, stride) => {
        const to = new Float32Array(from.length);
        for (let c = 0; c < count; c++)
            for (let a = 0; a < len; a++) {
                let v = 0;
                for (let d = -r; d <= r; d++) v += w[d + r] * from[c * stride + Math.min(len - 1, Math.max(0, a + d)) * step];
                to[c * stride + a * step] = v / sum;
            }
        return to;
    };
    const h = pass(pass(f, 1, nx, ny, nx), nx, ny, nx, 1),
        out = new Map(),
        rim = new Map();
    for (let k = 0; k < h.length; k++) {
        const i = k % nx;
        if (!(h[k] > 1e-4) || band.inArea(i, (k - i) / nx, area)) continue;
        const v = h[k] > 2 * BAND_SHORE ? h[k] : 2 * (h[k] - BAND_SHORE);
        if (v > 0) out.set(k, v);
        else rim.set(k, -v);
    }
    out.rim = rim;
    return out;
}

/** How far a coast's banks may reach past its bed in the band (m): as far as a wet stream's do in the area (streams.js). */
export const BAND_BANK_REACH = 20;

/** The band samples a coast's banks may lie on past the area's edge: those within BAND_BANK_REACH of its bed (in the band, or in
 *  the area beside the edge), a Map (ascending) of each to its distance past the bed's edge (m), as streams.js cuts the area's.
 *  (Without them the band's shore would stand as a step the height of the ground over the water, its line the samples' stairs.) */
export function coastBanksOf(area, s, depth = null) {
    if (!area.band || s.shape !== 'coast') return new Map();
    const e = coastEntry(area, s, depth);
    if (!e.banks) {
        e.banks = coastBanks(area, e.band, e.depth);
        // (by the smoothed shore, its ground as far over the water as the bed there falls short: as far past it, the banks
        // rising one metre a metre)
        for (const [k, v] of e.band.rim) if (e.banks.has(k)) e.banks.set(k, Math.min(e.banks.get(k), v));
    }
    return e.banks;
}

/** The band samples within BAND_BANK_REACH of bed `bed` (band samples' Map) or of `depth` (the area's bed samples, a Map) by
 *  the edge, as coastBanksOf gives a coast's: a stream's banks past the edge (streams.js). */
export const bandBanks = (area, bed, depth) => coastBanks(area, bed, depth);

function coastBanks(area, bed, depth) {
    const band = area.band,
        { n, nx, ny } = band,
        far = BAND_BANK_REACH + SPACING / 2,
        reach = Math.ceil(far / SPACING),
        near = new Int32Array(nx * ny).fill(-1),
        queue = [];
    const seed = k => {
        if (near[k] < 0) {
            near[k] = k;
            queue.push(k);
        }
    };
    for (const k of bed.keys()) seed(k);
    // (the area's bed beside its edge: the band's ground there slopes up from it too)
    for (const k of depth.keys()) {
        const i = k % area.nx,
            j = (k - i) / area.nx;
        if (i < reach || j < reach || i >= area.nx - reach || j >= area.ny - reach) seed((j + n) * nx + i + n);
    }
    const dist = (a, b) => dm.hypot((a % nx) - (b % nx), Math.floor(a / nx) - Math.floor(b / nx)) * SPACING;
    // Each sample's nearest bed sample, carried out from the bed (one closer through a neighbour takes its place).
    for (let h = 0; h < queue.length; h++) {
        const k = queue[h],
            from = near[k],
            i = k % nx,
            j = (k - i) / nx;
        for (let dj = -1; dj <= 1; dj++)
            for (let di = -1; di <= 1; di++) {
                const a = i + di,
                    b = j + dj;
                if ((!di && !dj) || a < 0 || b < 0 || a >= nx || b >= ny || band.inArea(a, b, area)) continue;
                const m = b * nx + a;
                if (near[m] === m) continue;
                const d = dist(m, from);
                if (d > far || (near[m] >= 0 && dist(m, near[m]) <= d)) continue;
                near[m] = from;
                queue.push(m);
            }
    }
    const out = new Map();
    for (let k = 0; k < near.length; k++) if (near[k] >= 0 && near[k] !== k) out.set(k, Math.max(0, dist(k, near[k]) - SPACING / 2));
    return out;
}

/** Lake or coast `s`'s paint over `grid`: its bed's samples, as roads.js curveReach gives a road's, `{ keys, d, r }`, `r - d`
 *  each one's distance in from the bed's edge (a lake's shore; a coast's shore or its rounded ends), for its soft edge. */
export function shapeFoot(grid, s) {
    const out = { keys: [], d: [], r: [] },
        R = 1e3;
    if (s.shape === 'lake') {
        const { keys, dist } = lakeInside(grid, s);
        out.keys = keys;
        out.d = Array.from(dist, d => R - d);
        out.r = keys.map(() => R);
        return out;
    }
    // (its open sea where it was cut: it stops at other water and chasms, openSea)
    const cut = s.bed && grid.heights ? new Set(s.bed.map(e => e[0])) : null;
    coastEach(areaFrame(grid), s, (k, _d, edge, _end, open) => {
        if (open && cut && !cut.has(k)) return;
        out.keys.push(k);
        out.d.push(R - edge);
        out.r.push(R);
    });
    return out;
}

/** The cross-section the Draw panel shows: `n + 1` points `[x, depth]` across `width` metres, a lake from shore to shore through
 *  its deepest (`reach`, else its bank's width), a coast from its shore out to sea. */
export function shapeSection(s, reach = null, n = 80) {
    const coast = s.shape === 'coast',
        half = coast ? s.width : (reach ?? s.bank),
        width = coast ? half : 2 * half;
    if (!(width > 0)) return { width: 0, points: [] };
    const points = [];
    for (let i = 0; i <= n; i++) {
        const x = (width * i) / n,
            d = coast ? x : Math.min(x, width - x);
        points.push([x, coast ? coastDepthAt(s, d) : lakeDepthAt(s, d, half)]);
    }
    return { width, points };
}
