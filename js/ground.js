// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// How the game draws ground where textures meet (atmosphere.ground, the engine's atmosphere.rs `Ground`): baked, each such tile
// a picture of its own (the default), or blended, the game's shader mixing the library textures as it draws. The Sky & fog
// panel's Ground box says what the choice costs for the open area.

import { SoftGrid, SOFT } from './softpaint.js';
import { SPACING } from './area.js';

const SAMPLES_PER_TILE = 16;
/** Bytes in the hak a baked tile's picture takes (512 px, DXT1 with its mipmaps, and its TXI). */
export const BAKED_BYTES = 174_796 + 9;
/** Bytes a blended tile's map takes (64 px, four textures a map), and its TXI. */
export const MAP_BYTES = 18 + 64 * 64 * 4 + 9;

/** Whether `area` is drawn blended. */
export const blended = area => area.atmosphere?.ground === 'blended';

/** Whether `area`'s baked pictures are encoded for a smaller download (atmosphere.download, the engine's `smaller_download`). */
export const smallerDownload = area => area.atmosphere?.download === 'smaller';

/**
 * The tiles of `area` that mix textures, as the export counts them (its painter.rs `tile_materials`: the soft paint's two
 * heaviest a sample over the tile's samples, the second where it shows): `mixed` tiles, how many of them mix more than four
 * (two maps when blended) and how many hold an imported area's ground (always baked).
 */
export function mixedTiles(area) {
    const g = new SoftGrid(area, SPACING);
    const shows = Math.floor(SOFT.minWeight * 255);
    const imported = new Set(area.palette.flatMap((id, m) => (id.startsWith('@import:') ? [m] : [])));
    const out = { mixed: 0, many: 0, imported: 0 };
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
            }
        }
    return out;
}

const mb = bytes =>
    bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(bytes / 1024))} KB`
        : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** The Ground box's guidance for `area`: what each way costs here, in words. */
export function groundNote(area) {
    const { mixed, many, imported } = mixedTiles(area);
    const kept =
        imported > 0
            ? ` ${imported} tile${imported === 1 ? '' : 's'} with an imported area's ground stay${imported === 1 ? 's' : ''} baked either way.`
            : '';
    if (mixed === 0) return `No tile here mixes textures yet, so there is nothing to blend: both ways export the same.${kept}`;
    const baked = mixed * BAKED_BYTES,
        maps = (mixed + many) * MAP_BYTES;
    return (
        `${mixed} tile${mixed === 1 ? ' mixes' : 's mix'} textures here. Baked: a picture each, about ${mb(baked)} of the hak. ` +
        `Blended: about ${mb(maps)}, a faster export and sharper up close, but slower to draw where textures meet ` +
        `(on a GTX 1050 or a laptop's Intel Iris Plus, about a tenth to a third fewer frames there).${kept}`
    );
}

/** The Download box's guidance for `area`: what a smaller download saves and costs. */
export function downloadNote(area) {
    if (blended(area)) return 'Blended ground has few baked pictures (imported ground only), so there is little to save here.';
    return (
        'Players download about a tenth less of the hak (7 to 10 % on the showcase); the hak stays the same size. ' +
        'The export takes about a sixth longer, and the ground is a little softer up close.'
    );
}
