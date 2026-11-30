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
