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
    return c.shape === 'lake' ? c.width === undefined && c.sea === undefined : c.profile === undefined && c.cap === undefined;
}

/** How far (m) from its line lake or coast `s` may cut, its banks aside: a lake to the middle of its outline, a coast's sea as far
 *  as the area goes. */
export function shapeReach(s) {
    // (a coast's sea runs on past its width, as far as the area goes)
    if (s.shape === 'coast') return Infinity;
    const path = shapePath(s),
        xs = path.map(p => p.x),
        ys = path.map(p => p.y);
    return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + SPACING;
}

/** The lake's samples inside its outline, each with its distance from the shore: `{ dist (Map, ascending), reach (the most) }`. */
function lakeInside(grid, s) {
    const path = shapePath(s),
        frame = areaFrame(grid),
        dist = new Map();
    // (no sample inside lies further from the outline than half its box's narrower side: shapeReach)
    let near = null,
        reach = 0;
    outlineEach(frame, path, k => {
        near ??= stripReach(frame, path, shapeReach(s), true);
        const d = near.distance(k);
        dist.set(k, d);
        reach = Math.max(reach, d);
    });
    return { dist, reach };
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

/**
 * Coast `s`'s sea bed over `frame` (sides.js): a Map (ascending) from each sample it cuts to `{ depth, edge, end, open }`, `edge`
 * how far in it lies from the shore (or a rounded end), `open` whether it lies past its width. Its floor falls to its depth at
 * its width, and past it the sea holds that depth on out to the frame's edge, as a sea does, rather than stopping in a wall
 * (openSea stops it at other water and chasms). Past each end of its line the bed eases back up to the land over its shelf's
 * width, out to sea as near the shore, so its ends are rounded, not a square step.
 */
function coastReach(frame, s) {
    const out = new Map();
    coastEach(frame, s, (k, depth, edge, end, open) => out.set(k, { depth, edge, end, open }));
    return out;
}

/** coastReach's samples, ascending, each as `fn(k, depth, edge, end, open)`: without an object for each, a coast's sea being
 *  most of a canvas. */
function coastEach(frame, s, fn) {
    const path = shapePath(s),
        tips = coastTips(path);
    stripReach(frame, path, Infinity, true).each((k, d, sign, _along, end) => {
        if (!(d > EPS) || !seaward(s, sign)) return;
        if (!end) {
            fn(k, lip(coastDepthAt(s, Math.min(d, s.width)), d, s.depth), d, 0, d > s.width);
            return;
        }
        const { p, tx, ty } = tips[end],
            x = frame.x0 + (k % frame.nx) * SPACING - p.x,
            y = frame.y0 + Math.floor(k / frame.nx) * SPACING - p.y,
            past = x * tx + y * ty,
            across = Math.abs(x * ty - y * tx);
        if (past >= s.bank) return;
        fn(
            k,
            lip(coastDepthAt(s, Math.min(across, s.width)) * (1 - smooth(past / s.bank)), Math.min(across, s.bank - past), s.depth),
            Math.min(across, s.bank - past),
            end,
            across > s.width,
        );
    });
}

/**
 * Lake or coast `s`'s bed over `grid` (the area): `{ depth (Map, sample to how deep its bed is cut there, ascending), open (a
 * coast's samples past its width: openSea), reach (a lake's deepest inside, metres from the shore), past(extra) }`: `past` the samples beyond its edge within `extra` metres
 * (outside a lake's outline; a coast's land side), a Map to their distance past it. `most`: the most samples it may cut.
 */
export function shapeBed(grid, s, most) {
    // (the same for the same grid size and shape: one edit asks for it several times, stack.js, streams.js and coastEntry)
    const key = JSON.stringify([grid.nx, grid.ny, s.shape, s.anchors, s.width, s.bank, s.depth, s.sea, s.profile, s.cap]);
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
    const out = new Map();
    for (const [k, d] of b.depth) if (state[k] === 2 || !b.open.has(k)) out.set(k, d);
    return out;
}

/** shapeBed's, kept for the last few asked. Shared: don't change them. */
const beds = new Map();
function bedOfShape(grid, s) {
    const frame = areaFrame(grid),
        path = shapePath(s);
    if (s.shape === 'lake') {
        const { dist, reach } = lakeInside(grid, s);
        if (!dist.size) throw new Error('the lake lies outside the area');
        if (!(reach > EPS)) throw new Error('the lake has no ground inside its outline: draw it wider');
        // (each distance made its depth in place: a lake's may be most of a canvas, and the samples are the same)
        const most = Math.min(s.depth, s.cap ?? Infinity),
            depth = dist;
        for (const [k, d] of dist) depth.set(k, lip(lakeDepthAt(s, d, reach), d, most));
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
    const depth = new Map(),
        open = new Set();
    coastEach(frame, s, (k, d, _edge, _end, o) => {
        depth.set(k, d);
        if (o) open.add(k);
    });
    if (!depth.size) throw new Error('the coast has no sea inside the area: turn its sea the other way, or move it');
    return {
        depth,
        open,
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
 * `depth`: its bed in the area (shapeBed's).
 */
export function coastBand(area, s, depth) {
    const band = area.band,
        out = new Map();
    if (!band || s.shape !== 'coast') return out;
    const { n, nx, ny } = band,
        off = band.offset,
        own = new Map(),
        rings = Array.from({ length: 2 * n + 1 }, () => []);
    // (which end each sample eases up past, if any: the carry doesn't go on out that way)
    const tips = coastTips(shapePath(s)),
        ends = new Map(),
        inEnds = new Map();
    for (const [k, v] of coastReach({ x0: -off, y0: -off, nx, ny }, s)) {
        own.set(k, v.depth);
        if (v.end) ends.set(k, v.end);
    }
    for (const [k, v] of coastReach(areaFrame(area), s)) if (v.end) inEnds.set(k, v.end);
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
            if (own.has(key)) {
                out.set(key, own.get(key));
                continue;
            }
            // From the neighbour nearer the area: diagonally in a corner, else straight; never on out past an end.
            for (const [a, b] of di && dj
                ? [
                      [di, dj],
                      [di, 0],
                      [0, dj],
                  ]
                : [[di, dj]]) {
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
function coastEntry(area, s) {
    const key = JSON.stringify([area.nx, area.ny, area.band.nx, area.band.n, s.anchors, s.width, s.bank, s.depth, s.sea]);
    let e = bands.get(key);
    if (!e) {
        // (a coast on a canvas may lie wholly past its old area's edge, its sea all in the band: frameBandOf)
        let depth = new Map();
        try {
            depth = shapeBed(area, s, Infinity).depth;
        } catch {
            /* none inside */
        }
        e = { depth, band: smoothBand(area, coastBand(area, s, depth), depth), banks: null };
        if (bands.size >= 4) bands.delete(bands.keys().next().value);
        bands.set(key, e);
    }
    return e;
}
export function coastBandOf(area, s) {
    if (!area.band || s.shape !== 'coast') return new Map();
    return coastEntry(area, s).band;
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
export function coastBanksOf(area, s) {
    if (!area.band || s.shape !== 'coast') return new Map();
    const e = coastEntry(area, s);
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
export function shapeFoot(grid, s, most) {
    const out = { keys: [], d: [], r: [] },
        R = 1e3;
    if (s.shape === 'lake') {
        for (const [k, d] of lakeInside(grid, s, most).dist) {
            out.keys.push(k);
            out.d.push(R - d);
            out.r.push(R);
        }
        return out;
    }
    // (its open sea where it was cut: it stops at other water and chasms, openSea)
    const cut = s.bed && grid.heights ? new Set(s.bed.map(e => e[0])) : null;
    for (const [k, v] of coastReach(areaFrame(grid), s)) {
        if (v.open && cut && !cut.has(k)) continue;
        out.keys.push(k);
        out.d.push(R - v.edge);
        out.r.push(R);
    }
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
