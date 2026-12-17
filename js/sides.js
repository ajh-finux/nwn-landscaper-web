// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The ground a cliff (cliffs.js) or a forest edge (forests.js) covers: a strip beside its line, on its left, its right or both
// (left and right as you walk the line from its first anchor), or with `closed` the inside of the outline its anchors go round.
// Ported from ajh-finux's terrain sections (terrain-sections.js: a side's strip is `width` wide; both sides are half each).
//
// Samples are of a frame: `{ x0, y0, nx, ny }`, sample (i, j) at area metres (x0 + i × SPACING, y0 + j × SPACING); the area's
// own grid is { x0: 0, y0: 0, nx, ny }, its band's starts at minus its offset.

import { SPACING } from './area.js';
import { handlesOf, curvePath } from './roads.js';
import { nearest } from './nearest.js';
import * as dm from './dmath.js';

/** Metres between the points a curve is drawn through, as roads.js's. */
const STEP = 0.25;
/** The sides a strip can lie on. */
export const SIDES = ['left', 'right', 'both'];
/** The most samples one footprint's search may visit (nearest.js: each segment's, the ground it may be nearest to). */
const WORK_MAX = 40e6;

/** Anchor `k`'s handles on the closed outline through `anchors`: as handlesOf, its neighbours round the loop. */
function loopHandles(anchors, k) {
    const n = anchors.length,
        three = [anchors[(k - 1 + n) % n], anchors[k], anchors[(k + 1) % n]];
    return handlesOf(three, 1);
}

/** The closed outline through `anchors` as points STEP metres or less apart, back to the first. */
function loopPath(anchors) {
    const n = anchors.length,
        out = [{ x: anchors[0].x, y: anchors[0].y }];
    for (let k = 0; k < n; k++) {
        const p0 = anchors[k],
            p1 = loopHandles(anchors, k).out,
            p2 = loopHandles(anchors, (k + 1) % n).in,
            p3 = anchors[(k + 1) % n];
        const reach = dm.hypot(p1.x - p0.x, p1.y - p0.y) + dm.hypot(p2.x - p1.x, p2.y - p1.y) + dm.hypot(p3.x - p2.x, p3.y - p2.y);
        const m = Math.max(1, Math.ceil(reach / STEP));
        for (let s = 1; s <= m; s++) {
            const t = s / m,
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

/** The line through `anchors` (curvePath), or with `closed` the outline round them, back to its first point. */
export const linePath = (anchors, closed = false) => (closed ? loopPath(anchors) : curvePath(anchors));

/** The line drawn curve `c` follows: round its outline when it is closed (a lake always is), else along it. */
export const curveLine = c => linePath(c.anchors, !!c.closed || c.shape === 'lake');

/** Anchor `k`'s two handles as points, for the view: handlesOf, or round the loop when `closed`. */
export const lineHandles = (anchors, k, closed = false) => (closed ? loopHandles(anchors, k) : handlesOf(anchors, k));

/** The area's own frame (sides.js samples). */
export const areaFrame = g => ({ x0: 0, y0: 0, nx: g.nx, ny: g.ny });

/** stripReach's samples: read as a Map (get, has, size, and in ascending order its entries and keys), from its flat arrays, so
 *  a strip of a few hundred thousand samples isn't a Map of as many objects. */
class Strip {
    constructor(o) {
        Object.assign(this, o);
        let size = 0;
        for (let at = 0; at < o.flags.length; at++) if (this.#kept(at)) size++;
        this.size = size;
    }

    #kept(at) {
        const f = this.flags[at] - 1;
        return f >= 0 && (this.ends || (f >= 3 && f < 6));
    }

    #at(k) {
        const i = (k % this.nx) - this.bi0,
            j = Math.floor(k / this.nx) - this.bj0;
        return Number.isInteger(k) && k >= 0 && i >= 0 && i < this.bw && j >= 0 && j < this.bh ? j * this.bw + i : -1;
    }

    #value(at) {
        const f = this.flags[at] - 1;
        return { d: Math.sqrt(this.near[at]), sign: (f % 3) - 1, s: this.along[at], end: Math.floor(f / 3) - 1 };
    }

    has(k) {
        const at = this.#at(k);
        return at >= 0 && this.#kept(at);
    }

    get(k) {
        const at = this.#at(k);
        return at >= 0 && this.#kept(at) ? this.#value(at) : undefined;
    }

    /** get(k).d, without an object: undefined when it isn't one. */
    distance(k) {
        const at = this.#at(k);
        return at >= 0 && this.#kept(at) ? Math.sqrt(this.near[at]) : undefined;
    }

    *keys() {
        for (let j = 0; j < this.bh; j++)
            for (let i = 0; i < this.bw; i++) if (this.#kept(j * this.bw + i)) yield (this.bj0 + j) * this.nx + this.bi0 + i;
    }

    *entries() {
        for (let j = 0; j < this.bh; j++)
            for (let i = 0; i < this.bw; i++) {
                const at = j * this.bw + i;
                if (this.#kept(at)) yield [(this.bj0 + j) * this.nx + this.bi0 + i, this.#value(at)];
            }
    }

    [Symbol.iterator]() {
        return this.entries();
    }

    /** Calls `fn(k, d, sign, s, end)` for each sample, ascending, as entries gives them but without an object for each. */
    each(fn) {
        for (let j = 0; j < this.bh; j++)
            for (let i = 0; i < this.bw; i++) {
                const at = j * this.bw + i;
                if (!this.#kept(at)) continue;
                const f = this.flags[at] - 1;
                fn((this.bj0 + j) * this.nx + this.bi0 + i, Math.sqrt(this.near[at]), (f % 3) - 1, this.along[at], Math.floor(f / 3) - 1);
            }
    }
}

/**
 * The samples of `frame` within `reach` metres of open line `path` and beside it, not past its ends (with `ends`, those too): a Map from sample to
 * `{ d, sign, s, end }`, its distance from the line, which side it is on (1 left, -1 right, 0 on it), how far along the line
 * (metres) its nearest point is, and past which end it lies (-1 the first, 1 the last, 0 neither). Ascending. `total` on the Map: the line's length. (A Strip, read as a Map: nearest.js.)
 */
export function stripReach(frame, path, reach, ends = false) {
    const n = nearest(frame, path, reach, WORK_MAX, 'it is too long or wide: draw it in shorter pieces');
    return new Strip({ ...n, nx: frame.nx, ends });
}

/** Whether a sample `sign` (stripReach's) lies on side `side` of its line (a sample on the line lies on both). */
export const onSide = (side, sign) => side === 'both' || sign === 0 || (side === 'left' ? sign > 0 : sign < 0);

/** How far a strip of `width` on `side` reaches from its line: all of it on one side, half on each for both. */
export const sideReach = (side, width) => (side === 'both' ? width / 2 : width);

/**
 * The samples of `frame` inside closed outline `path` (even-odd), each with its distance from the outline when within `near`
 * metres of it (else Infinity): a Map, ascending.
 */
export function outlineInside(frame, path, near = 0) {
    const out = new Map();
    outlineEach(frame, path, k => out.set(k, Infinity));
    if (near > 0 && out.size) {
        // (a closed path has no ends: what lies nearest its first point is near it too)
        const edge = stripReach(frame, path, near, true);
        for (const key of out.keys()) {
            const e = edge.get(key);
            if (e) out.set(key, e.d);
        }
    }
    return out;
}

/** outlineInside's samples, ascending, each as `fn(k)`: without a Map of them, a lake's being most of a canvas. */
export function outlineEach(frame, path, fn) {
    const { x0, y0, nx, ny } = frame;
    const ys = path.map(p => p.y);
    const jlo = Math.max(0, Math.ceil((Math.min(...ys) - y0) / SPACING)),
        jhi = Math.min(ny - 1, Math.floor((Math.max(...ys) - y0) / SPACING));
    // (each row's crossings, found from the segments that reach it rather than every segment for every row)
    const rows = Array.from({ length: Math.max(0, jhi - jlo + 1) }, () => []);
    for (let k = 0; k + 1 < path.length; k++) {
        const a = path[k],
            b = path[k + 1],
            j0 = Math.max(jlo, Math.ceil((Math.min(a.y, b.y) - y0) / SPACING) - 1),
            j1 = Math.min(jhi, Math.floor((Math.max(a.y, b.y) - y0) / SPACING) + 1);
        for (let j = j0; j <= j1; j++) {
            const y = y0 + j * SPACING;
            // (half-open in y, so a vertex on the row counts once)
            if (a.y <= y === b.y <= y) continue;
            rows[j - jlo].push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
        }
    }
    for (let j = jlo; j <= jhi; j++) {
        const xs = rows[j - jlo];
        xs.sort((p, q) => p - q);
        for (let n = 0; n + 1 < xs.length; n += 2) {
            const i0 = Math.max(0, Math.ceil((xs[n] - x0) / SPACING)),
                i1 = Math.min(nx - 1, Math.floor((xs[n + 1] - x0) / SPACING));
            for (let i = i0; i <= i1; i++) fn(j * nx + i);
        }
    }
}

/** The smallest frame of SPACING samples holding `path` and `margin` metres round it. */
export function frameAround(path, margin) {
    const xs = path.map(p => p.x),
        ys = path.map(p => p.y);
    const x0 = Math.floor((Math.min(...xs) - margin) / SPACING) * SPACING,
        y0 = Math.floor((Math.min(...ys) - margin) / SPACING) * SPACING;
    return {
        x0,
        y0,
        nx: Math.ceil((Math.max(...xs) + margin - x0) / SPACING) + 1,
        ny: Math.ceil((Math.max(...ys) + margin - y0) / SPACING) + 1,
    };
}

/** `t` eased (smoothstep): 0 at 0, 1 at 1, flat at both. */
export const ease = t => {
    const u = Math.min(1, Math.max(0, t));
    return u * u * (3 - 2 * u);
};
