// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The soil on the ground at a wall's foot, as the engine darkens its tiles' shadow maps with it (its wall/foot.rs: the same
// numbers), as a map of the area the ground's shader reads (view.js).

import { wallRuns } from './walls.js';

/** What soil at its darkest leaves of the ground's colour. */
export const SOIL_DARK = [0.4, 0.31, 0.22];
/** Metres a texel of the map, on an area it isn't too large for. */
const STEP = 0.125;
const TEXELS_MAX = 4096;
/** How far (m) a wall's faces are from its middle at the ground (the engine's Stand::half). */
const HALF = {
    rough: 0.33,
    hedge: 0.44,
    rail: 0.06,
    picket: 0.06,
    wattle: 0.06,
    zigzag: 0.15,
    buck: 0.1,
    iron: 0.014,
    palisade: 0.225,
    deadhedge: 0.3,
};
const halfOf = w => (w.base ? 0.15 : HALF[w.style]) ?? 0.425 - (0.185 / 1.56) * (1.8288 - w.height);

const smooth = (from, to, v) => {
    const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
    return t * t * (3 - 2 * t);
};

/** The engine's `cloud` on the ground: 0 to 1, changing smoothly over about `every` metres. */
function cloud(seed, every, x, y) {
    const [qx, qy] = [x / every, y / every],
        [cx, cy] = [Math.floor(qx), Math.floor(qy)],
        [tx, ty] = [smooth(0, 1, qx - cx), smooth(0, 1, qy - cy)];
    const knot = (dx, dy) => {
        let h = seed ^ 0x9e3779b9;
        for (const v of [cx + dx, cy + dy, 0]) {
            h = Math.imul(h ^ v, 0x01000193);
            h ^= h >>> 15;
            h = Math.imul(h, 0x2c1b3c6d);
            h ^= h >>> 12;
        }
        return (h >>> 0) / 0xffffffff;
    };
    const mix = (a, b, t) => a + (b - a) * t;
    return mix(mix(knot(0, 0), knot(1, 0), tx), mix(knot(0, 1), knot(1, 1), tx), ty);
}

/** How far (m) point (x, y) is from piece `s` of a wall's line, its faces `half` from its middle: `{ a, b, before, after }`, its ends
 *  and how much (m) of the line is before and after it (Infinity in a ring). */
function fromPiece({ a, b, before, after }, half, x, y) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]],
        len = Math.max(Math.hypot(dx, dy), 1e-9),
        [vx, vy] = [x - a[0], y - a[1]],
        on = (vx * dx + vy * dy) / len,
        by = Math.abs(vy * dx - vx * dy) / len,
        past = Math.max(-on, on - len, 0),
        left = on < 0 ? before : after;
    if (!past || left >= half) return Math.hypot(past, by) - half;
    // (square at its ends, not round: a gateway stays clear)
    const out = past - left;
    return out > 0 ? Math.hypot(out, Math.max(by - half, 0)) : by - half;
}

/** Wall `w`'s soil at the points `step` metres apart (their centres, `nx` by `ny` of them) it reaches: `[[index, 0 to 255], ...]`. */
function lay(w, step, nx, ny) {
    const half = halfOf(w),
        most = (0.15 + 0.45 * w.soil) * 1.5,
        [ox, oy] = w.points[0],
        far = new Map(),
        out = [];
    for (const { path, closed } of wallRuns(w)) {
        const along = [0];
        for (let k = 1; k < path.length; k++)
            along.push(along[k - 1] + Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]));
        for (let k = 0; k + 1 < path.length; k++) {
            const [before, after] = closed ? [Infinity, Infinity] : [along[k], along.at(-1) - along[k + 1]],
                s = { a: path[k], b: path[k + 1], before, after },
                range = (j, n) => [
                    Math.max(0, Math.floor((Math.min(s.a[j], s.b[j]) - half - most) / step)),
                    Math.min(n - 1, Math.ceil((Math.max(s.a[j], s.b[j]) + half + most) / step)),
                ],
                [[i0, i1], [j0, j1]] = [range(0, nx), range(1, ny)];
            for (let j = j0; j <= j1; j++)
                for (let i = i0; i <= i1; i++) {
                    const d = fromPiece(s, half, (i + 0.5) * step, (j + 0.5) * step),
                        at = j * nx + i;
                    if (d < most && !(far.get(at) <= d)) far.set(at, d);
                }
        }
    }
    for (const [at, d] of far) {
        const [x, y] = [((at % nx) + 0.5) * step - ox, (Math.floor(at / nx) + 0.5) * step - oy],
            reach = (0.15 + 0.45 * w.soil) * (0.5 + cloud(w.seed ^ 11, 1.2, x, y));
        if (d >= reach) continue;
        const dark = Math.min(1.15 * w.soil, 1) * (0.65 + 0.35 * cloud(w.seed ^ 13, 0.45, x, y)) * (1 - smooth(0.3 * reach, reach, d));
        out.push([at, Math.round(dark * 255)]);
    }
    return out;
}

/** Each wall's soil as last laid, by what it was laid from: one wall's change lays that one again. */
let laid = new Map();

/** The soil of `walls` over an area `sizeX` by `sizeY` metres: `{ nx, ny, step, data }`, rows from the south, a byte a texel (255:
 *  all of SOIL_DARK), or null when no wall has any. */
export function soilMap(walls, sizeX, sizeY) {
    const soiled = walls.filter(w => w.soil > 0),
        was = laid;
    laid = new Map();
    if (!soiled.length) return null;
    const step = Math.max(STEP, Math.max(sizeX, sizeY) / TEXELS_MAX),
        [nx, ny] = [Math.ceil(sizeX / step), Math.ceil(sizeY / step)],
        data = new Uint8Array(nx * ny);
    for (const w of soiled) {
        const of = JSON.stringify([w.points, w.closed, w.corners, w.gates, w.style, w.height, w.seed, w.soil, step, nx, ny]),
            texels = was.get(of) ?? lay(w, step, nx, ny);
        laid.set(of, texels);
        for (const [at, v] of texels) data[at] = Math.max(data[at], v);
    }
    return { nx, ny, step, data };
}
