// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The samples near a line, each with its nearest point on it: what sides.js stripReach and roads.js pathReach read. Each
// segment is measured only from the ground it can be nearest to (the strip beside it, and the wedges round its ends where the
// line turns), not the whole box round it: a coast 100 m wide across a 32 tile area measured a box 400 m square for each
// quarter metre of its line. What it finds is what measuring every segment everywhere found, to the bit (tests/nearest.test.js).

import { SPACING } from './area.js';
import * as dm from './dmath.js';

/** How far past its own ground each segment's search reaches (m): room for rounding only. */
const PAD = 1e-3;

/**
 * Calls `fn(i, j)` for each sample of `frame` (`{ x0, y0, nx, ny }`) inside convex polygon `poly` (points in area metres, in
 * order round it), row by row. Returns how many it visited.
 */
function fillConvex(frame, poly, fn) {
    const { x0, y0, nx, ny } = frame;
    let ylo = Infinity,
        yhi = -Infinity;
    for (const p of poly) {
        ylo = Math.min(ylo, p.y);
        yhi = Math.max(yhi, p.y);
    }
    const j0 = Math.max(0, Math.ceil((ylo - y0) / SPACING)),
        j1 = Math.min(ny - 1, Math.floor((yhi - y0) / SPACING));
    let n = 0;
    for (let j = j0; j <= j1; j++) {
        const y = y0 + j * SPACING;
        let xlo = Infinity,
            xhi = -Infinity;
        for (let e = 0; e < poly.length; e++) {
            const p = poly[e],
                q = poly[(e + 1) % poly.length];
            if (p.y > y === q.y > y && p.y !== y && q.y !== y) continue;
            if (p.y === q.y) {
                xlo = Math.min(xlo, p.x, q.x);
                xhi = Math.max(xhi, p.x, q.x);
                continue;
            }
            const x = p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x);
            xlo = Math.min(xlo, x);
            xhi = Math.max(xhi, x);
        }
        const i0 = Math.max(0, Math.ceil((xlo - x0) / SPACING)),
            i1 = Math.min(nx - 1, Math.floor((xhi - x0) / SPACING));
        for (let i = i0; i <= i1; i++) fn(i, j);
        if (i1 >= i0) n += i1 - i0 + 1;
    }
    return n;
}

/** The fan round `c` from angle `from` turning `sweep` radians (a half turn and a little at most), out to `r`: as triangles
 *  that hold it all. */
function fan(c, from, sweep, r) {
    const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 4))),
        step = sweep / pieces,
        far = r / dm.cos(step / 2),
        out = [];
    for (let k = 0; k < pieces; k++) {
        const a = from + k * step,
            b = a + step;
        out.push([c, { x: c.x + far * dm.cos(a), y: c.y + far * dm.sin(a) }, { x: c.x + far * dm.cos(b), y: c.y + far * dm.sin(b) }]);
    }
    return out;
}

/**
 * The samples of `frame` (`{ x0, y0, nx, ny }`: sample (i, j) at area metres x0 + i × SPACING, y0 + j × SPACING) within
 * `reach` metres of line `path` (Infinity: all of it), over the box of them it can reach (its first sample `bi0`, `bj0`, `bw` by `bh` samples): for
 * each, `near` its squared distance from the line (Infinity beyond `reach`), `along` how far along the line (metres) its
 * nearest point is, and `flags` which side it lies on and past which end (0 beyond `reach`; else 1 + (side + 1) + 3 × (end + 1),
 * side 1 left, -1 right, 0 on it, end -1 the first, 1 the last, 0 neither). `total`: the line's length. Where two segments are
 * as near, the first. Throws `refusal` past `most` samples visited.
 */
export function nearest(frame, path, reach, most, refusal) {
    const { x0, y0, nx, ny } = frame,
        r2 = reach * reach,
        last = path.length - 2,
        // (each segment's direction, or null where it has no length)
        dirs = [],
        starts = [];
    let s0 = 0,
        work = 0,
        xlo = Infinity,
        xhi = -Infinity,
        ylo = Infinity,
        yhi = -Infinity;
    for (const p of path) {
        xlo = Math.min(xlo, p.x);
        xhi = Math.max(xhi, p.x);
        ylo = Math.min(ylo, p.y);
        yhi = Math.max(yhi, p.y);
    }
    for (let k = 0; k <= last; k++) {
        const a = path[k],
            b = path[k + 1],
            dx = b.x - a.x,
            dy = b.y - a.y,
            l = Math.sqrt(dx * dx + dy * dy);
        starts.push(s0);
        dirs.push(l > PAD / 1000 ? dm.atan2(dy, dx) : null);
        s0 += l;
    }
    // (no further than the frame's farthest sample from the line: a coast's open sea reaches as far as the area goes)
    const fx0 = x0,
        fy0 = y0,
        fx1 = x0 + (nx - 1) * SPACING,
        fy1 = y0 + (ny - 1) * SPACING,
        R = Math.min(reach, dm.hypot(Math.max(xhi, fx1) - Math.min(xlo, fx0), Math.max(yhi, fy1) - Math.min(ylo, fy0))) + PAD,
        // (as far round as PAD at the reach's end)
        TURN = PAD / R,
        bi0 = Math.max(0, Math.ceil((xlo - R - x0) / SPACING)),
        bi1 = Math.min(nx - 1, Math.floor((xhi + R - x0) / SPACING)),
        bj0 = Math.max(0, Math.ceil((ylo - R - y0) / SPACING)),
        bj1 = Math.min(ny - 1, Math.floor((yhi + R - y0) / SPACING)),
        bw = Math.max(0, bi1 - bi0 + 1),
        bh = Math.max(0, bj1 - bj0 + 1),
        near = new Float64Array(bw * bh).fill(Infinity),
        along = new Float64Array(bw * bh),
        flags = new Int8Array(bw * bh),
        box = { x0: x0 + bi0 * SPACING, y0: y0 + bj0 * SPACING, nx: bw, ny: bh };
    const before = k => {
            for (let m = k - 1; m >= 0; m--) if (dirs[m] !== null) return dirs[m];
            return null;
        },
        after = k => {
            for (let m = k + 1; m <= last; m++) if (dirs[m] !== null) return dirs[m];
            return null;
        },
        // (where the line turns at `c`, the wedges between the normals of the ways in and out, both sides; at an end, the half
        // round past it)
        wedges = (c, here, other, out) => {
            if (other === null) return fan(c, here + (out ? -Math.PI / 2 : Math.PI / 2) - TURN, Math.PI + 2 * TURN, R);
            let turn = here - other;
            turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
            const way = Math.sign(turn || 1),
                from = other + Math.PI / 2 - way * TURN,
                sweep = turn + 2 * way * TURN;
            return [...fan(c, from, sweep, R), ...fan(c, from + Math.PI, sweep, R)];
        };
    for (let k = 0; k <= last; k++) {
        const a = path[k],
            b = path[k + 1];
        const dx = b.x - a.x,
            dy = b.y - a.y,
            len = dx * dx + dy * dy,
            l = Math.sqrt(len),
            st = starts[k],
            tiny = 1e-9 * (l || 1);
        const visit = (i, j) => {
            const x = x0 + (bi0 + i) * SPACING,
                y = y0 + (bj0 + j) * SPACING;
            const raw = len > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / len : 0;
            const t = Math.min(1, Math.max(0, raw));
            const ex = x - a.x - t * dx,
                ey = y - a.y - t * dy,
                d2 = ex * ex + ey * ey;
            const at = j * bw + i;
            // (an earlier segment as near keeps it)
            if (d2 > r2 || near[at] <= d2) return;
            const cross = dx * (y - a.y) - dy * (x - a.x),
                // (nearest to the line past its ends: a strip ends square, it doesn't wrap round them)
                end = k === 0 && raw < 0 ? -1 : k === last && raw > 1 ? 1 : 0,
                side = Math.abs(cross) < tiny ? 0 : Math.sign(cross);
            near[at] = d2;
            along[at] = st + t * l;
            flags[at] = 1 + (side + 1) + 3 * (end + 1);
        };
        const polys = [],
            dir = dirs[k];
        if (dir === null) polys.push(...fan(a, 0, Math.PI, R), ...fan(a, Math.PI, Math.PI, R));
        else {
            const ux = dx / l,
                uy = dy / l;
            polys.push([
                { x: a.x - PAD * ux - R * uy, y: a.y - PAD * uy + R * ux },
                { x: b.x + PAD * ux - R * uy, y: b.y + PAD * uy + R * ux },
                { x: b.x + PAD * ux + R * uy, y: b.y + PAD * uy - R * ux },
                { x: a.x - PAD * ux + R * uy, y: a.y - PAD * uy - R * ux },
            ]);
            polys.push(...wedges(a, dir, before(k), false), ...wedges(b, dir, after(k), true));
        }
        for (const poly of polys) {
            work += fillConvex(box, poly, visit);
            if (work > most) throw new Error(refusal);
        }
    }
    return { bi0, bj0, bw, bh, near, along, flags, total: s0 };
}
