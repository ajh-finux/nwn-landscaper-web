// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Rebuilding an imported area rather than reworking it: its tiles' ground and pieces cleared, new landscape made in the
// area's spirit, and everything a player arrives by or goes to still joined up. What the brief reads of the area, and
// where a player stands to use a door or transition.

import { SPACING } from '../js/area.js';
import { CLIFF_SLOPE, slopes } from '../js/rules.js';

/** An area as the engine checks its paths, or exports it: the page's own request. */
export { requestOf as checkRequest } from '../js/arearequest.js';

/** How near an edge (metres) a transition counts as on it: it meets the next area there, so it stays on that edge. */
export const EDGE_BAND = 8;

/** The edge of area `a` that (x, y) is within EDGE_BAND of (the nearest: `west`, `east`, `south`, `north`), or null. */
export function edgeOf(a, x, y) {
    const d = { west: x, east: a.sizeX - x, south: y, north: a.sizeY - y };
    const [side, m] = Object.entries(d).sort((p, q) => p[1] - q[1])[0];
    return m <= EDGE_BAND ? side : null;
}

const clampIn = (a, x, y, m) => [Math.min(a.sizeX - m, Math.max(m, x)), Math.min(a.sizeY - m, Math.max(m, y))];

/**
 * Where a player stands to use original `g` (as the engine gives it): a trigger's middle, 2 m in from the edge at most (where
 * the engine's check ends a route to one); rings 1 to 4 m round a door (some of them are where it opens onto);
 * anything else where it is.
 */
export function approaches(a, g) {
    if (Array.isArray(g.outline) && g.outline.length > 2) {
        const n = g.outline.length;
        const x = g.outline.reduce((s, p) => s + p[0], 0) / n,
            y = g.outline.reduce((s, p) => s + p[1], 0) / n;
        return [clampIn(a, x, y, 2)];
    }
    if (g.kind === 'door') {
        // (a door opens onto ground that needn't lie along its facing: a cave mouth's from the side, a hull's onto the deck)
        const out = [clampIn(a, g.x, g.y, 0.5)];
        for (const r of [1, 2, 3, 4])
            for (let k = 0; k < 8; k++)
                out.push(clampIn(a, g.x + r * Math.cos((k * Math.PI) / 4), g.y + r * Math.sin((k * Math.PI) / 4), 0.5));
        return out;
    }
    return [clampIn(a, g.x, g.y, 0.5)];
}

/**
 * The layout of area `a` a tile (10 m) to a cell, north row first: `map`, a character a cell (`~` deep water, `-` shallows,
 * `^` cliff, `.` land), and `heights_m`, each cell's middle height rounded.
 */
export function layout(a) {
    const per = Math.round(10 / SPACING),
        steep = slopes(a);
    const map = [],
        heights = [];
    for (let ty = a.tilesY - 1; ty >= 0; ty--) {
        let row = '';
        const hs = [];
        for (let tx = 0; tx < a.tiles; tx++) {
            let deep = 0,
                wet = 0,
                cliff = 0;
            const n = (per + 1) * (per + 1);
            for (let j = ty * per; j <= (ty + 1) * per; j++)
                for (let i = tx * per; i <= (tx + 1) * per; i++) {
                    const d = a.depth(i, j);
                    if (d >= 1) deep++;
                    else if (d >= 0.1) wet++;
                    if (steep[j * a.nx + i] >= CLIFF_SLOPE) cliff++;
                }
            row += deep > n / 2 ? '~' : deep + wet > n / 3 ? '-' : cliff > n / 12 ? '^' : '.';
            const mid = (ty * per + per / 2) * a.nx + tx * per + per / 2;
            hs.push(Math.round(a.heights[mid]));
        }
        map.push(row);
        heights.push(hs.join(' '));
    }
    return { map, heights_m: heights };
}

/** `h` (heights, nx by ny) smoothed by a box `r` samples each way, twice: the tile grid's steps rounded off, the big shape kept. */
export function smoothed(h, nx, ny, r) {
    let src = Float32Array.from(h);
    const tmp = new Float32Array(h.length);
    for (let pass = 0; pass < 2; pass++) {
        for (let j = 0; j < ny; j++) {
            let s = 0,
                n = 0;
            for (let i = -r; i <= r; i++)
                if (i >= 0 && i < nx) {
                    s += src[j * nx + i];
                    n++;
                }
            for (let i = 0; i < nx; i++) {
                tmp[j * nx + i] = s / n;
                const out = i - r,
                    inn = i + r + 1;
                if (out >= 0) {
                    s -= src[j * nx + out];
                    n--;
                }
                if (inn < nx) {
                    s += src[j * nx + inn];
                    n++;
                }
            }
        }
        const dst = new Float32Array(h.length);
        for (let i = 0; i < nx; i++) {
            let s = 0,
                n = 0;
            for (let j = -r; j <= r; j++)
                if (j >= 0 && j < ny) {
                    s += tmp[j * nx + i];
                    n++;
                }
            for (let j = 0; j < ny; j++) {
                dst[j * nx + i] = s / n;
                const out = j - r,
                    inn = j + r + 1;
                if (out >= 0) {
                    s -= tmp[out * nx + i];
                    n--;
                }
                if (inn < ny) {
                    s += tmp[inn * nx + i];
                    n++;
                }
            }
        }
        src = dst;
    }
    return src;
}

/** Groups of `n` items joined by `pairs` ([a, b] indices): each item's group number. */
export function groupsOf(n, pairs) {
    const up = [...Array(n).keys()];
    const root = k => {
        while (up[k] !== k) {
            up[k] = up[up[k]];
            k = up[k];
        }
        return k;
    };
    for (const [p, q] of pairs) up[root(p)] = root(q);
    const ids = new Map();
    return [...Array(n).keys()].map(k => {
        const r = root(k);
        if (!ids.has(r)) ids.set(r, ids.size + 1);
        return ids.get(r);
    });
}

/** The box (area metres) object `o` covers, from its model's `min` and `max` turned by its bearing and sized by its scale. */
export function boxOf(o, m) {
    const c = Math.cos(o.bearing ?? 0),
        s = Math.sin(o.bearing ?? 0),
        k = o.scale ?? 1;
    const xs = [],
        ys = [];
    for (const x of [m.min[0], m.max[0]])
        for (const y of [m.min[1], m.max[1]]) {
            xs.push(o.x + (c * x - s * y) * k);
            ys.push(o.y + (s * x + c * y) * k);
        }
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** `smooth` (heights, `nx` a row) where it may change, `h` under `boxes` and blended back to `smooth` over `margin` metres round
 *  them: a kept dock or deck stays on the ground it was built on. */
export function heldUnder(h, smooth, nx, boxes, margin) {
    const out = Float32Array.from(smooth),
        ny = h.length / nx;
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            const x = i * SPACING,
                y = j * SPACING;
            let d = Infinity;
            for (const b of boxes) d = Math.min(d, Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1)));
            if (d >= margin) continue;
            const k = j * nx + i,
                t = d / margin;
            out[k] = h[k] + (smooth[k] - h[k]) * t * t * (3 - 2 * t);
        }
    return out;
}
