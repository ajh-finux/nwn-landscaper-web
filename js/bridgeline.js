// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A bridge's middle line, as the engine draws it (heightmap.rs Line): straight from one end to the other with no bends, else a
// centripetal Catmull-Rom curve through its bend points, as points every LINE_STEP or less with the distance along it to each.
// The view's outline and handles, the ground profile sent for its model and a click on its deck all go by it.

import { atan2 } from './dmath.js';

/** A bent line has a point at least this often (m), as the engine's. */
const LINE_STEP = 0.5;

// (sqrt, not hypot: an edit's maths must come out the same in every browser)
const dist = (a, b) => Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));

/** The curve's points from `from` through `via` to `to`. */
function points(from, via, to) {
    if (!via?.length) return [from, to];
    const knots = [from, ...via, to],
        n = knots.length;
    // Each end's tangent mirrors its neighbour: a phantom knot beyond it.
    const mirror = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]];
    const at = i => (i < 0 ? mirror(knots[0], knots[1]) : i >= n ? mirror(knots[n - 1], knots[n - 2]) : knots[i]);
    const out = [from];
    for (let i = 0; i < n - 1; i++) {
        const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
        const gap = (a, b) => Math.max(Math.sqrt(dist(a, b)), 1e-4);
        const t1 = gap(p0, p1),
            t2 = t1 + gap(p1, p2),
            t3 = t2 + gap(p2, p3);
        const steps = Math.max(1, Math.ceil(dist(p1, p2) / LINE_STEP));
        for (let k = 1; k <= steps; k++) {
            const t = t1 + ((t2 - t1) * k) / steps;
            const lerp = (a, b, ta, tb) => {
                const w = (t - ta) / (tb - ta);
                return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
            };
            const a1 = lerp(p0, p1, 0, t1),
                a2 = lerp(p1, p2, t1, t2),
                a3 = lerp(p2, p3, t2, t3);
            const b1 = lerp(a1, a2, 0, t2),
                b2 = lerp(a2, a3, t1, t3);
            out.push(k === steps ? p2 : lerp(b1, b2, t1, t2));
        }
    }
    return out;
}

const unit = v => {
    const l = Math.max(Math.sqrt(v[0] * v[0] + v[1] * v[1]), 1e-6);
    return [v[0] / l, v[1] / l];
};

/** The middle line of a bridge with ends `from`, `to` and bend points `via`: `{ length, at(s, t), tangent(s), frame(x, y),
 *  tightest() }`, `s` metres along it and `t` across (left positive). */
export function lineOf(from, via, to) {
    const pts = points(from, via, to),
        along = [0];
    for (let k = 1; k < pts.length; k++) along.push(along[k - 1] + dist(pts[k - 1], pts[k]));
    const length = along.at(-1),
        last = pts.length - 2;
    const heading = k => unit([pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]]);
    const piece = s => {
        let k = 0;
        while (k < last && along[k + 1] <= s) k++;
        return [k, (s - along[k]) / Math.max(along[k + 1] - along[k], 1e-6)];
    };
    // At a point the pieces share, the mean of their directions, so what is built across it has no gaps at the bends.
    const atPoint = i => {
        const a = heading(Math.min(Math.max(i - 1, 0), last)),
            b = heading(Math.min(i, last));
        return unit([a[0] + b[0], a[1] + b[1]]);
    };
    const tangent = s => {
        const [k, w0] = piece(s),
            w = Math.min(Math.max(w0, 0), 1),
            a = atPoint(k),
            b = atPoint(k + 1);
        return unit([a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w]);
    };
    const at = (s, t = 0) => {
        const [k, w] = piece(s),
            a = pts[k],
            b = pts[k + 1],
            d = tangent(s);
        return [a[0] + (b[0] - a[0]) * w - d[1] * t, a[1] + (b[1] - a[1]) * w + d[0] * t];
    };
    const frame = (x, y) => {
        let best = [Infinity, 0, 0];
        for (let k = 0; k <= last; k++) {
            const a = pts[k],
                d = heading(k),
                px = x - a[0],
                py = y - a[1];
            const raw = px * d[0] + py * d[1],
                u = Math.min(Math.max(raw, k === 0 ? -Infinity : 0), k === last ? Infinity : along[k + 1] - along[k]);
            const cx = px - d[0] * u,
                cy = py - d[1] * u,
                gap = Math.sqrt(cx * cx + cy * cy);
            if (gap < best[0]) best = [gap, along[k] + u, py * d[0] - px * d[1]];
        }
        return { along: best[1], across: best[2] };
    };
    const tightest = () => {
        let r = Infinity;
        for (let k = 1; k <= last; k++) {
            const a = heading(k - 1),
                b = heading(k),
                turn = Math.max(atan2(Math.abs(a[0] * b[1] - a[1] * b[0]), a[0] * b[0] + a[1] * b[1]), 1e-6);
            r = Math.min(r, Math.max((along[k + 1] - along[k - 1]) / 2, 1e-6) / turn);
        }
        return r;
    };
    return { length, at, tangent, frame, tightest };
}

/** The tightest a bridge `width` metres wide may bend: its middle line's radius (m), as the engine's bend_min. */
export const bendMin = width => width / 2 + 1;

const lines = new Map();

/** Bridge `b`'s middle line (lineOf), kept for the last few bridges asked about. */
export function bridgeLine(b) {
    const key = JSON.stringify([b.from, b.via ?? [], b.to]);
    let l = lines.get(key);
    if (!l) {
        l = lineOf(b.from, b.via ?? [], b.to);
        if (lines.size > 256) lines.clear();
        lines.set(key, l);
    }
    return l;
}
