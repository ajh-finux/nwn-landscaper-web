// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// How the game draws ground where textures meet (the engine's atmosphere.rs `Ground`): baked, each such tile a picture of its
// own (the default), or blended, the game's shader mixing the library textures as it draws. The tiles that mix textures, as the
// export counts them, and what a picture and a map take in the hak: the Export dialog's costs (exportsettings.js).

import { SoftGrid, SOFT } from './softpaint.js';
import { SPACING } from './area.js';

const SAMPLES_PER_TILE = 16;
/** Bytes in the hak a baked tile's picture takes (512 px, DXT1 with its mipmaps, and its TXI). */
export const BAKED_BYTES = 174_796 + 9;
/** Bytes a blended tile's map of four textures takes (64 px, 32-bit), and its TXI. */
export const MAP_BYTES = 18 + 64 * 64 * 4 + 9;
/** The same for a map of three textures or fewer: 24-bit, as the shader reads no channel past the tile's textures. */
export const MAP_BYTES_RGB = 18 + 64 * 64 * 3 + 9;

/** Bytes a blended tile of `n` textures takes in maps: four textures a map. */
export function mapBytes(n) {
    let bytes = 0;
    for (let k = n; k > 0; k -= 4) bytes += k >= 4 ? MAP_BYTES : MAP_BYTES_RGB;
    return bytes;
}

/**
 * The tiles of `area` that mix textures, as the export counts them (its painter.rs `tile_materials`: the soft paint's two
 * heaviest a sample over the tile's samples, the second where it shows): `mixed` tiles, how many of them mix more than four
 * (two maps when blended), how many hold an imported area's ground (always baked) and the bytes their maps take blended.
 */
export function mixedTiles(area) {
    const g = new SoftGrid(area, SPACING);
    const shows = Math.floor(SOFT.minWeight * 255);
    const imported = new Set(area.palette.flatMap((id, m) => (id.startsWith('@import:') ? [m] : [])));
    const out = { mixed: 0, many: 0, imported: 0, mapBytes: 0 };
    const tilesY = (area.ny - 1) / SAMPLES_PER_TILE;
    const tilesX = (area.nx - 1) / SAMPLES_PER_TILE;
    for (let ty = 0; ty < tilesY; ty++)
        for (let tx = 0; tx < tilesX; tx++) {
            const used = new Set();
            for (let j = ty * SAMPLES_PER_TILE; j <= (ty + 1) * SAMPLES_PER_TILE; j++)
                for (let i = tx * SAMPLES_PER_TILE; i <= (tx + 1) * SAMPLES_PER_TILE; i++) {
                    const k = ((j + g.origin) * g.nx + i + g.origin) * 4;
                    used.add(g.out[k]);
                    if (g.out[k + 2] > shows) used.add(g.out[k + 1]);
                }
            if ([...used].some(m => imported.has(m))) out.imported++;
            else if (used.size > 1) {
                out.mixed++;
                if (used.size > 4) out.many++;
                out.mapBytes += mapBytes(used.size);
            }
        }
    return out;
}

/** Most normal maps a blended tile of `n` paints carries: the game binds 11 texture units to a material, and the paints, the
 *  shadow map and the score maps come first (the engine's painter.rs). Up to four paints, all; five or six, two; seven, one;
 *  eight, none. */
export const reliefCap = n => (n <= 4 ? n : n <= 6 ? 2 : n === 7 ? 1 : 0);

/** Most paints a blended tile has (the engine's BLEND_MOST): one with more is baked. */
const BLEND_MOST = 8;

/** Which paints of each tile of `area` show relief in the game, as the export gives them normal maps: tile by tile, rows from
 *  the south, a byte for how (0 none, 1 every paint's, 2 only the paints in the next two bytes) and two palette indices (255 for
 *  none), then a spare byte. The tiles run `reliefBand(soft)` tiles past each edge, over the edge's band, whose squares the
 *  export draws as its tiles (its overhang.rs halo). `soft` is the area's SoftGrid; `hasNormal(m)` whether palette index m's
 *  texture has a normal map; `blended` the area's ground where textures meet (export settings); `out` the array to fill (else a
 *  new one) and `r` the area samples whose tiles to work out (else all). A tile of one texture shows its relief; a tile mixing
 *  several is baked without relief, or blended with each paint's (the first reliefCap of them that have one, the texture
 *  covering most of it first, as the engine's `most_first` orders them); a tile holding an imported area's ground has none. Past
 *  the edge every square is baked unless blended, as the export's halo is. */
export function reliefTiles(area, soft, hasNormal, blended, out = null, r = null) {
    const g = soft;
    const shows = Math.floor(SOFT.minWeight * 255);
    const tilesY = (area.ny - 1) / SAMPLES_PER_TILE;
    const tilesX = (area.nx - 1) / SAMPLES_PER_TILE;
    const k = reliefBand(soft);
    const w = tilesX + 2 * k,
        h = tilesY + 2 * k;
    out ??= new Uint8Array(w * h * 4);
    // (only the tiles holding samples `r`, i0..i1 and j0..j1, when given: a tile reads the samples on its borders too)
    const tile = (v, n, up) => Math.min(n - 1 + k, Math.max(-k, Math.floor((v - (up ? 0 : 1)) / SAMPLES_PER_TILE)));
    const [x0, x1, y0, y1] = r
        ? [tile(r.i0, tilesX, false), tile(r.i1, tilesX, true), tile(r.j0, tilesY, false), tile(r.j1, tilesY, true)]
        : [-k, tilesX - 1 + k, -k, tilesY - 1 + k];
    const band = area.band;
    const dryAt = (i, j) =>
        i >= 0 && j >= 0 && i < area.nx && j < area.ny
            ? Number.isNaN(area.waterLevel[j * area.nx + i])
            : !band || Number.isNaN(band.waterLevel[(j + band.n) * band.nx + i + band.n]);
    const dry = new Uint32Array(256),
        cover = new Uint32Array(256);
    for (let ty = y0; ty <= y1; ty++)
        for (let tx = x0; tx <= x1; tx++) {
            const used = new Set();
            dry.fill(0);
            cover.fill(0);
            for (let j = ty * SAMPLES_PER_TILE; j <= (ty + 1) * SAMPLES_PER_TILE; j++)
                for (let i = tx * SAMPLES_PER_TILE; i <= (tx + 1) * SAMPLES_PER_TILE; i++) {
                    const s = (Math.min(Math.max(j + g.origin, 0), g.ny - 1) * g.nx + Math.min(Math.max(i + g.origin, 0), g.nx - 1)) * 4;
                    const m = g.out[s];
                    used.add(m);
                    if (g.out[s + 2] > shows) used.add(g.out[s + 1]);
                    cover[m]++;
                    if (dryAt(i, j)) dry[m]++;
                }
            const t = ((ty + k) * w + tx + k) * 4;
            const inside = tx >= 0 && ty >= 0 && tx < tilesX && ty < tilesY;
            out[t] = 0;
            out[t + 1] = out[t + 2] = 255;
            if ([...used].some(m => area.palette[m]?.startsWith('@import:'))) continue;
            if ((inside && used.size === 1) || (blended && used.size <= 4)) {
                out[t] = 1;
                continue;
            }
            if (!blended || used.size > BLEND_MOST) continue;
            const first = [...used]
                .sort((a, b) => dry[b] - dry[a] || cover[b] - cover[a] || a - b)
                .filter(hasNormal)
                .slice(0, reliefCap(used.size));
            out[t] = 2;
            first.forEach((m, n) => {
                out[t + 1 + n] = m;
            });
        }
    return out;
}

/** Tiles the edge's band reaches past each edge of the area of soft grid `soft` (its halo in the export), whole ones. */
export const reliefBand = soft => Math.floor(soft.origin / SAMPLES_PER_TILE);
