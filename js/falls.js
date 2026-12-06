// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Falling water as the export makes it (the engine's generator/falls.rs, ported so the view shows it): a fall is wherever water
// at one level reaches, across dry ground, water at least MIN_DROP lower (a pond spilling over a cliff, a stepped stream,
// cascades over ledges), and along each lip drawn with Draw > Waterfall (waterfalls.js). From each such sample the water runs
// level over its shelf to the brink, then is thrown off and falls, resting on ledges and thrown on again from their edges,
// down to the lower water (or, for a drawn fall, to level ground or its height). The view draws each column as a strip of
// water a sample wide; the game draws the same line as a moving sheet.

import { SPACING } from './area.js';

/** A drop shorter than this (m) between two waters is a step in a stream, not a fall. */
export const MIN_DROP = 1.0;
const REACH = 40,
    STEP = 0.05,
    BANK = 0.1,
    BRINK = 0.3,
    LIP_SPEED = 1.1,
    OFF_ROCK = 0.12,
    LEDGE_MAX = 4,
    LAND_LEVEL = 0.25,
    LAND_RUN = 1,
    OVERLAP = 0.3,
    // How far either side of a column's line the rock it runs down is looked at: so the sheet's sides stand off a side wall.
    BESIDE = 0.85;
/** Points a column keeps, evenly along it. */
export const ROWS = 24;
/** The most columns the view draws (a huge lake's every shore sample). */
const COLUMNS_MAX = 20000;

/** The ground and the water's surface (null: dry) at area point (x, y) of `area`, as the engine reads them (past the edge the
 *  band's, its halo, as far as it reaches), and the metres between its samples. */
export function terrainOf(area) {
    const n = area.nx,
        ny = area.ny,
        band = area.band;
    return {
        spacing: SPACING,
        ground: (x, y) => area.groundAt(x, y),
        water: (x, y) => {
            const i = Math.round(x / SPACING),
                j = Math.round(y / SPACING);
            let l;
            if (i >= 0 && j >= 0 && i < n && j < ny) l = area.surfaceLevel[j * n + i];
            else if (band) {
                const bi = Math.min(band.nx - 1, Math.max(0, i + band.n)),
                    bj = Math.min(band.ny - 1, Math.max(0, j + band.n));
                l = band.surfaceLevel[bj * band.nx + bi];
            } else l = area.surfaceLevel[Math.min(ny - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
            return Number.isNaN(l) ? null : l;
        },
    };
}

/** The highest ground on the straight line from `a` to `b`: at both ends and wherever it crosses a line of samples, so a
 *  sill a sample wide is never stepped over. */
function peak(t, a, b) {
    let top = Math.max(t.ground(...a), t.ground(...b));
    const s = t.spacing;
    if (s)
        for (const c of [0, 1]) {
            const lo = Math.min(a[c], b[c]),
                hi = Math.max(a[c], b[c]);
            if (hi <= lo) continue;
            for (let k = Math.ceil(lo / s); k * s <= hi; k++) {
                const f = (k * s - a[c]) / (b[c] - a[c]);
                top = Math.max(top, t.ground(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f));
            }
        }
    return top;
}

/**
 * The column from area point `start` the way `dir` (unit), its water at `top`: `{ points: [[x, y, z]...], foot, wet }`, or
 * null where no water falls there. `height`: a drawn fall's (0: to level ground); undefined: a found fall, which must land in
 * lower water.
 */
export function march(t, start, dir, top, height) {
    const drawn = height !== undefined,
        at = d => [start[0] + dir[0] * d, start[1] + dir[1] * d],
        // The lowest the water may run at `d`: off the highest rock across its width.
        floor = d => {
            const [x, y] = at(d);
            let g = -Infinity;
            for (const k of [-1, -0.5, 0, 0.5, 1]) g = Math.max(g, t.ground(x - dir[1] * k * BESIDE, y + dir[0] * k * BESIDE));
            return g + OFF_ROCK;
        },
        line = [];
    for (let d = -OVERLAP; d < -1e-4; d += STEP) line.push([...at(d), top + 0.02]);
    let brink = null,
        foot = null,
        wet = false,
        z = top + 0.02,
        flight = null,
        ledge = 0,
        levelRun = 0;
    for (let d = 0; d <= REACH; d += STEP) {
        const [x, y] = at(d),
            g = t.ground(x, y),
            water = t.water(x, y);
        if (brink === null) {
            if ((d > 0 ? peak(t, at(d - STEP), [x, y]) : g) > top + BANK) return null;
            if (g < top - BRINK && (water === null || water < top - MIN_DROP)) {
                brink = d;
                flight = [d, z];
            }
        } else {
            const lower = water !== null && water < top - MIN_DROP;
            if (water !== null && !lower && !drawn) return null;
            if (flight) {
                const s = (d - flight[0]) / LIP_SPEED;
                z = flight[1] - 4.9 * s * s;
                const f = floor(d);
                if (z < f) {
                    z = f;
                    flight = null;
                }
            } else {
                if (g + OFF_ROCK > z + BANK) return null;
                z = floor(d);
                const ahead = t.ground(...at(d + STEP));
                if (ahead < g - STEP * 0.5) {
                    const lead = (Math.max(0, (t.ground(...at(d - STEP)) - g) / STEP) * LIP_SPEED * LIP_SPEED) / 9.8;
                    flight = [d - lead, z + 4.9 * (lead / LIP_SPEED) ** 2];
                }
                if (Math.abs(ahead - g) < LAND_LEVEL * STEP) {
                    ledge += STEP;
                    levelRun += STEP;
                } else levelRun = 0;
                if (!drawn && ledge > LEDGE_MAX) return null;
                if (drawn && top - z >= MIN_DROP && levelRun >= LAND_RUN) {
                    const back = d - LAND_RUN,
                        [fx, fy] = at(back);
                    foot = [fx, fy, t.ground(fx, fy)];
                    const keep = Math.round((back + OVERLAP) / STEP) + 1;
                    line.length = Math.min(line.length, keep);
                    break;
                }
            }
            // Landed in lower water: once down to it, not where it first passes over it.
            if (lower && (!flight || z <= water + 0.02)) {
                foot = [x, y, water];
                wet = true;
                line.push([x, y, water + 0.02]);
                break;
            }
            if (drawn && height > 0 && top - z >= height) {
                foot = [x, y, top - height];
                line.push(foot.slice());
                break;
            }
        }
        line.push([x, y, z]);
    }
    if (brink === null || !foot || top - foot[2] < MIN_DROP) return null;
    if (wet) for (const p of line) p[2] = Math.max(p[2], foot[2] + 0.02);
    return { points: resample(line), foot, wet, start };
}

/** Line `line` as ROWS points evenly along it. */
function resample(line) {
    const along = [0];
    for (let k = 1; k < line.length; k++) along.push(along[k - 1] + Math.hypot(...[0, 1, 2].map(c => line[k][c] - line[k - 1][c])));
    const total = along.at(-1),
        out = [];
    let k = 0;
    for (let r = 0; r < ROWS; r++) {
        const want = (total * r) / (ROWS - 1);
        while (k + 2 < along.length && along[k + 1] < want) k++;
        const f = Math.min(1, Math.max(0, (want - along[k]) / Math.max(1e-6, along[k + 1] - along[k])));
        out.push([0, 1, 2].map(c => line[k][c] + (line[Math.min(k + 1, line.length - 1)][c] - line[k][c]) * f));
    }
    return out;
}

/** The points of drawn lip `lip` ([x, y]...) a sample apart, with the way it falls (to the lower side, the same all along) and
 *  the water's level there (else 4 cm over the ground): [[x, y], [dx, dy], top]. */
export function lipPoints(t, lip) {
    const pts = [];
    for (let k = 0; k + 1 < lip.length; k++) {
        const [a, b] = [lip[k], lip[k + 1]],
            len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-4) continue;
        const n = Math.max(1, Math.round(len / SPACING)),
            normal = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
        for (let q = 0; q < n; q++) {
            const f = (q + 0.5) / n;
            pts.push([[a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], normal]);
        }
    }
    let lower = 0;
    for (const [p, n] of pts) lower += t.ground(p[0] - n[0] * 2, p[1] - n[1] * 2) - t.ground(p[0] + n[0] * 2, p[1] + n[1] * 2);
    const sign = lower > 0 ? 1 : -1;
    return pts.map(([p, n]) => [p, [n[0] * sign, n[1] * sign], t.water(p[0], p[1]) ?? t.ground(p[0], p[1]) + 0.04]);
}

/** Every column of `area`'s falls, found and drawn, with the way it falls: `[{ points, foot, wet, dir }]`. */
export function fallColumns(area) {
    const t = terrainOf(area),
        n = area.nx,
        out = [];
    if (area.water.length) {
        const s = area.surfaceLevel;
        // (from the samples in its tiles: the last row and column lie on its edge, in none)
        for (let j = 0; j < area.ny - 1 && out.length < COLUMNS_MAX; j++)
            for (let i = 0; i < n - 1; i++) {
                const top = s[j * n + i];
                if (Number.isNaN(top)) continue;
                for (const [di, dj] of [
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1],
                ]) {
                    // (a neighbour past the edge is the band's, as the engine's halo)
                    if (t.water((i + di) * SPACING, (j + dj) * SPACING) !== null) continue;
                    const c = march(t, [i * SPACING, j * SPACING], [di, dj], top);
                    if (c) out.push({ ...c, dir: [di, dj] });
                }
            }
    }
    for (const f of area.curves)
        if (f.featureKind === 'waterfall')
            for (const [p, dir, top] of lipPoints(t, f.lip)) {
                const c = march(t, p, dir, top, f.height ?? 0);
                if (c) out.push({ ...c, dir });
            }
    return out;
}

/** The flow texture's metres across a repeat, and how its coordinate runs down (repeats per square-root metre fallen), as the
 *  engine maps it; and the repeats a second it scrolls down by. */
export const FLOW_ACROSS = 3,
    FLOW_DOWN = 0.8,
    FLOW_SPEED = 1.5;

/**
 * The view's sheets for `cols` (fallColumns'): triangles in three.js's frame (x east, y up, z = `sizeY` - y), joining each
 * column to its neighbour a sample to its side falling the same way, so a wide fall is one sheet; a side with no neighbour
 * ends half a sample out. For each vertex `v`: 0 at the lip to 1 at the foot; and `uv`, the flow texture's coordinates as the
 * engine gives them (across: metres along the lip; down: faster the further it has fallen).
 */
export function fallStrips(cols, sizeY) {
    const pos = [],
        v = [],
        uv = [],
        cell = new Map(),
        key = (x, y) => `${Math.round(x / SPACING)},${Math.round(y / SPACING)}`;
    for (const c of cols) {
        const k = key(...c.start);
        if (!cell.has(k)) cell.set(k, []);
        cell.get(k).push(c);
    }
    /** The column whose start lies about a sample from `c`'s to side `side` (+1: right of the way it falls), falling alike. */
    const beside = (c, side) => {
        const x = c.start[0] + c.dir[1] * side * SPACING,
            y = c.start[1] - c.dir[0] * side * SPACING;
        let best = null,
            near = SPACING * 0.6;
        for (let di = -1; di <= 1; di++)
            for (let dj = -1; dj <= 1; dj++)
                for (const o of cell.get(key(x + di * SPACING, y + dj * SPACING)) ?? []) {
                    const d = Math.hypot(o.start[0] - x, o.start[1] - y);
                    if (o !== c && d < near && o.dir[0] * c.dir[0] + o.dir[1] * c.dir[1] > 0.7) {
                        best = o;
                        near = d;
                    }
                }
        return best;
    };
    /** Column `c`'s line `side` half samples to its right (0: its own), with each point's texture coordinates. */
    const line = (c, side = 0) => {
        const lateral = c.dir[0] * c.start[1] - c.dir[1] * c.start[0] - side * SPACING * 0.5,
            pts = c.points.map(p => [p[0] + c.dir[1] * side * SPACING * 0.5, p[1] - c.dir[0] * side * SPACING * 0.5, p[2]]),
            down = [];
        let along = -OVERLAP;
        for (let r = 0; r < ROWS; r++) {
            if (r) along += Math.hypot(...[0, 1, 2].map(q => c.points[r][q] - c.points[r - 1][q]));
            down.push(-Math.sqrt(Math.max(0, along) + 0.25) * FLOW_DOWN);
        }
        return { pts, u: lateral / FLOW_ACROSS, down };
    };
    const out = p => [p[0], p[2], sizeY - p[1]];
    const sheet = (a, b) => {
        for (let r = 0; r + 1 < ROWS; r++) {
            const t0 = r / (ROWS - 1),
                t1 = (r + 1) / (ROWS - 1);
            for (const [l, q, t] of [
                [a, r, t0],
                [b, r, t0],
                [b, r + 1, t1],
                [a, r, t0],
                [b, r + 1, t1],
                [a, r + 1, t1],
            ]) {
                pos.push(...out(l.pts[q]));
                v.push(t);
                uv.push(l.u, l.down[q]);
            }
        }
    };
    for (const c of cols) {
        const right = beside(c, 1);
        sheet(line(c), right ? line(right) : line(c, 1));
        if (!beside(c, -1)) sheet(line(c, -1), line(c));
    }
    return { pos, v, uv };
}

/** The flow texture's pixels (RGBA, `w` by `h`, repeating both ways with no seam): pale streaks, fine across and long down, their
 *  alpha their density, as the engine draws the game's (generator/falls.rs flow_texture). */
export function flowTexture(w = 128, h = 256) {
    const hash = (x, y, seed) => {
        let q = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
        q = Math.imul(q ^ (q >>> 13), 1274126177);
        return ((q ^ (q >>> 16)) & 0xffff) / 65535;
    };
    const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
    // Periodic value noise, `cells` across and `rows` down, each lattice column shifted down by its own amount (no level bands).
    const noise = (u, v, cells, rows, seed) => {
        const x = u * cells,
            xi = Math.floor(x);
        const column = a => {
            a = ((a % cells) + cells) % cells;
            const y = v * rows + hash(a, 11, seed) * rows,
                yi = Math.floor(y),
                p = b => hash(a, ((b % rows) + rows) % rows, seed);
            return p(yi) + (p(yi + 1) - p(yi)) * ease(y - yi);
        };
        return column(xi) + (column(xi + 1) - column(xi)) * ease(x - xi);
    };
    const out = new Uint8Array(w * h * 4),
        base = [0.86, 0.89, 0.91];
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const u = x / w,
                v = y / h,
                streak =
                    0.45 * noise(u, v, 18, 2, 1) + 0.3 * noise(u, v, 36, 4, 2) + 0.15 * noise(u, v, 72, 6, 3) + 0.1 * noise(u, v, 9, 1, 4),
                f0 = Math.min(1, Math.max(0, streak * 0.75 + noise(u, v, 3, 3, 5) * 0.25 + (noise(u, v, 96, 48, 6) - 0.5) * 0.12)),
                f = Math.min(1, Math.max(0, (f0 - 0.3) / 0.45)),
                k = (y * w + x) * 4;
            for (let c = 0; c < 3; c++) out[k + c] = Math.round((base[c] + (1 - base[c]) * f) * 255);
            out[k + 3] = Math.round((0.72 + 0.26 * f) * 255);
        }
    return out;
}
