// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A cave's ceiling as the export builds it (the engine's generator/ceiling.rs): rock at the roof over the open floor and water,
// its band's too, let down by its relief (domes and hollows about 20 m across, smaller swells, a few hanging dips, as deep as the
// area's `ceiling_relief`), never closer than HEADROOM to what is under it, and eased where a face would lean more than 25
// degrees. Its faces look down only, so the view's camera above the roof sees through it, as the game's does.

import { SPACING, TILE, VOID_BELOW } from './area.js';

/** Metres between the ceiling's vertices: 5 cells a tile (ceiling.rs STEP). */
export const STEP = 2;
const CELLS = TILE / STEP;
/** How far (m) the ceiling's highest is under the roof (ceiling.rs UNDER): under the walls' black tops, or they show as a gap. */
export const UNDER = VOID_BELOW + 0.1;
/** The relief never brings the ceiling closer than this (m) to the floor or the water under it. */
export const HEADROOM = 2.5;
/** How deep (m) the domes and hollows go when the area doesn't say, and the most it may say (export_settings.rs). */
export const CEILING_RELIEF = 2;
export const CEILING_RELIEF_MOST = 4;
/** How many textures the ceiling blends at most. */
export const CEILING_TEXTURES = 3;
/** The domes' noise lattice (m) and share of the relief; the smaller swells' the same (ceiling.rs). */
const DOME_METRES = 11;
const DOME = 0.75;
const SWELL_METRES = 4.5;
const SWELL = 0.25;
/** A hanging dip's depth at most, as a part of the relief, and the share of vertices that have one. */
const DIP = 0.25;
const DIP_SHARE = 0.12;
/** How much the relief changes a metre at most, so no face leans more than 25 degrees. */
export const SLOPE = 0.329;

/** Export settings `e`'s ceiling relief (m): 0 to CEILING_RELIEF_MOST, else the default. */
export const reliefOf = e =>
    typeof e?.ceiling_relief === 'number' && Number.isFinite(e.ceiling_relief)
        ? Math.min(Math.max(e.ceiling_relief, 0), CEILING_RELIEF_MOST)
        : CEILING_RELIEF;

/** Export settings `e`'s ceiling textures: up to three library ids, each once (none: the walls' rock and rocks like it). */
export function texturesOf(e) {
    const out = [];
    for (const v of Array.isArray(e?.ceiling_textures) ? e.ceiling_textures : []) {
        const id = typeof v === 'string' ? v.trim() : '';
        if (id && !id.startsWith('@import:') && !out.includes(id)) out.push(id);
    }
    return out.slice(0, CEILING_TEXTURES);
}

/** The engine's terrain.rs value_noise: smooth noise in [0, 1) on a unit lattice. */
export function valueNoise(x, y, seed) {
    const hash = (i, j) => {
        let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 2246822519);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) & 0xffffff) / 16777216;
    };
    const ix = Math.floor(x),
        iy = Math.floor(y),
        fx = x - ix,
        fy = y - iy,
        sx = fx * fx * (3 - 2 * fx),
        sy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * sx,
        b = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * sx;
    return a + (b - a) * sy;
}

/** A grid vertex's value in 0..1 (ceiling.rs lattice). */
export function lattice(i, j, seed) {
    let h = Math.imul(i, 0x8da6b343) ^ Math.imul(j, 0xd8163841) ^ Math.imul(seed, 0xcb1ab31f);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
    return (h & 0xffff) / 65536;
}

/** How far the relief lets grid vertex (i, j), at area point (x, y), down from the roof (m), `relief` the domes' depth. */
export function drop(i, j, x, y, relief = CEILING_RELIEF) {
    const dome = Math.min(Math.max((valueNoise(x / DOME_METRES, y / DOME_METRES, 0xce11) - 0.5) * 1.3 + 0.5, 0), 1),
        swell = valueNoise(x / SWELL_METRES, y / SWELL_METRES, 0xce12),
        h = lattice(i, j, 0x5a1a);
    return relief * (DOME * dome + SWELL * swell + (h < DIP_SHARE ? DIP * (0.5 + (0.5 * h) / DIP_SHARE) : 0));
}

/** The deepest drop of a relief (m). */
export const deepest = relief => relief * (DOME + SWELL + DIP);

/**
 * How far the ceiling hangs at each vertex of the tile whose grid starts at (gi, gj), rows from the south: the relief where the
 * headroom allows it, eased so it changes by SLOPE a metre at most (ceiling.rs eased): the least, over every vertex near enough
 * to matter, of the drop allowed there plus SLOPE times the distance.
 */
function eased(gi, gj, roof, floor, relief) {
    const n = CELLS + 1;
    if (!(relief > 0)) return new Array(n * n).fill(0);
    const reach = Math.ceil(deepest(relief) / SLOPE / STEP) + 2,
        side = n + 2 * reach,
        allowed = new Float64Array(side * side);
    for (let j = 0; j < side; j++)
        for (let i = 0; i < side; i++) {
            const a = gi - reach + i,
                b = gj - reach + j,
                x = a * STEP,
                y = b * STEP,
                r = roof(x, y);
            allowed[j * side + i] = Math.min(drop(a, b, x, y, relief), r == null ? 0 : Math.max(r - UNDER - floor(x, y) - HEADROOM, 0));
        }
    const out = [];
    for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
            let least = Infinity;
            for (let dj = -reach; dj <= reach; dj++)
                for (let di = -reach; di <= reach; di++)
                    least = Math.min(least, allowed[(j + reach + dj) * side + i + reach + di] + SLOPE * STEP * Math.hypot(di, dj));
            out.push(least);
        }
    return out;
}

/**
 * Tile (tx, ty)'s ceiling (negative past the area's west or south), in area metres: `roof(x, y)` the roof there (null: none),
 * `floor(x, y)` the ground or water's surface, the higher. Its vertices (x, y, z) and triangles (clockwise from above: facing
 * down); null when it has no face (all rock to the roof).
 */
export function tileCeiling(tx, ty, roof, floor, relief = CEILING_RELIEF) {
    const n = CELLS + 1,
        gi = tx * CELLS,
        gj = ty * CELLS,
        tops = [];
    for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
            const r = roof((gi + i) * STEP, (gj + j) * STEP);
            if (r == null) return null;
            tops.push(r - UNDER);
        }
    const drops = eased(gi, gj, roof, floor, relief),
        verts = tops.map((r, k) => [(gi + (k % n)) * STEP, (gj + Math.floor(k / n)) * STEP, r - drops[k]]);
    const rock = (x, y) => {
        const r = roof(x, y);
        return r == null || floor(x, y) >= r - VOID_BELOW;
    };
    const at = (i, j) => j * n + i,
        tris = [];
    for (let j = 0; j < CELLS; j++)
        for (let i = 0; i < CELLS; i++)
            for (const t of [
                [at(i, j), at(i + 1, j + 1), at(i + 1, j)],
                [at(i, j), at(i, j + 1), at(i + 1, j + 1)],
            ]) {
                const c = t.map(v => verts[v]),
                    mid = (a, b) => [(c[a][0] + c[b][0]) / 2, (c[a][1] + c[b][1]) / 2],
                    centre = [(c[0][0] + c[1][0] + c[2][0]) / 3, (c[0][1] + c[1][1] + c[2][1]) / 3];
                // (its corners, the middles of its sides and its middle: a passage's edge can cross a cell between its corners)
                const points = [c[0], c[1], c[2], mid(0, 1), mid(1, 2), mid(2, 0), centre];
                if (!points.every(p => rock(p[0], p[1]))) tris.push(t);
            }
    return tris.length ? { verts, tris } : null;
}

/** The engine's heightmap fit_ceiling on grid `h` (`nx` a row, rows from the south): each sample's ceiling, `clearance` over
 *  the nearest open sample (breadth first, east, west, north, south in turn); the flat `roof` when nothing is open. */
export function fitCeiling(h, nx, roof, clearance) {
    const n = h.length,
        from = new Int32Array(n).fill(-1),
        queue = new Int32Array(n);
    let head = 0,
        tail = 0;
    for (let k = 0; k < n; k++)
        if (h[k] < roof - VOID_BELOW) {
            from[k] = k;
            queue[tail++] = k;
        }
    while (head < tail) {
        const k = queue[head++],
            i = k % nx,
            f = from[k];
        for (const m of [i + 1 < nx ? k + 1 : -1, i > 0 ? k - 1 : -1, k + nx < n ? k + nx : -1, k >= nx ? k - nx : -1])
            if (m >= 0 && from[m] < 0) {
                from[m] = f;
                queue[tail++] = m;
            }
    }
    return Float32Array.from(from, f => (f < 0 ? roof : Math.min(roof, h[f] + clearance)));
}

/**
 * The ceiling of cave `area` (null when it has none: not enclosed, or no roof) over the area and its band: `verts`, area metres
 * three a vertex, and `index`, three a face. Read from the band's grids (the area's in their middle) as the engine reads its halo.
 */
export function caveCeiling(area) {
    if (!area?.enclosed() || !Number.isFinite(area.roof)) return null;
    const band = area.band;
    band?.sync(area);
    const g = band
        ? { n: band.n, nx: band.nx, ny: band.ny, h: band.heights, water: band.waterLevel }
        : { n: 0, nx: area.nx, ny: area.ny, h: area.heights, water: area.waterLevel };
    const fit = area.clearance > 0 ? fitCeiling(g.h, g.nx, area.roof, area.clearance) : null;
    // (the ground as the export cuts it: rock down to its ceiling)
    const ground = fit ? Float32Array.from(g.h, (v, k) => Math.min(v, fit[k])) : g.h;
    const bilinear = (grid, x, y) => {
        const fx = Math.min(Math.max(x / SPACING + g.n, 0), g.nx - 1),
            fy = Math.min(Math.max(y / SPACING + g.n, 0), g.ny - 1),
            i = Math.min(Math.floor(fx), g.nx - 2),
            j = Math.min(Math.floor(fy), g.ny - 2),
            u = fx - i,
            v = fy - j,
            k = j * g.nx + i;
        return (grid[k] * (1 - u) + grid[k + 1] * u) * (1 - v) + (grid[k + g.nx] * (1 - u) + grid[k + g.nx + 1] * u) * v;
    };
    const roof = fit ? (x, y) => bilinear(fit, x, y) : () => area.roof;
    // (the water at the nearest sample: waterLevel is NaN where dry or too shallow to be wet, as the engine's water_level)
    const floor = (x, y) => {
        const i = Math.min(Math.max(Math.round(x / SPACING) + g.n, 0), g.nx - 1),
            j = Math.min(Math.max(Math.round(y / SPACING) + g.n, 0), g.ny - 1),
            k = j * g.nx + i,
            here = bilinear(ground, x, y),
            w = g.water?.[k];
        return w === undefined || Number.isNaN(w) ? here : Math.max(w, here);
    };
    const relief = reliefOf(area.export),
        halo = Math.round((g.n * SPACING) / TILE),
        verts = [],
        index = [];
    for (let ty = -halo; ty < area.tilesY + halo; ty++)
        for (let tx = -halo; tx < area.tiles + halo; tx++) {
            const c = tileCeiling(tx, ty, roof, floor, relief);
            if (!c) continue;
            const base = verts.length / 3;
            for (const v of c.verts) verts.push(v[0], v[1], v[2]);
            for (const t of c.tris) index.push(base + t[0], base + t[1], base + t[2]);
        }
    return index.length ? { verts, index } : null;
}
