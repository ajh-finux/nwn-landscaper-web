// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A tile swap as an edit (the `tileSwap` command, commands.js): the engine's answer for one tile of an imported area applied to
// the area, and the steps through the tiles that fit (tileswap.js is the panel). No page or engine here, so the MCP server and
// the tests apply it too.

import { fromBase64 } from './area.js';
import { streamWater } from './streams.js';

const IMPORT = '@import:';
/** Samples a tile side. */
const PER = 16;

/** The import area `a`'s ground picture comes from, or null. */
export function importName(a) {
    const p = a?.palette?.find(id => typeof id === 'string' && id.startsWith(IMPORT));
    return p ? p.slice(IMPORT.length).split(':')[0] : null;
}

/** Tile (`tx`, `ty`)'s key in its pieces' models (`<xx><yy>`). */
export const tileKey = (tx, ty) => `${String(tx).padStart(2, '0')}${String(ty).padStart(2, '0')}`;

/** Whether `model` is one of tile `key`'s pieces of import `name`: its fixed part or a thing standing on it. */
export function pieceOf(model, name, key) {
    const m = `${IMPORT}${name}:${key}`;
    return model === m || (typeof model === 'string' && model.startsWith(`${m}_`));
}

/** Refuses a tileSwap command area `a` can't take. */
export function checkTileSwap(a, cmd) {
    if (!importName(a) || cmd.import !== importName(a)) throw new Error("this area wasn't imported from that tileset area");
    if (!(Number.isInteger(cmd.tx) && Number.isInteger(cmd.ty) && cmd.tx >= 0 && cmd.ty >= 0 && cmd.tx < a.tiles && cmd.ty < a.tilesY))
        throw new Error('no such tile');
    const r = cmd.rect;
    if (
        !r ||
        ![r.i0, r.i1, r.j0, r.j1].every(Number.isInteger) ||
        r.i0 < 0 ||
        r.j0 < 0 ||
        r.i1 >= a.nx ||
        r.j1 >= a.ny ||
        r.i0 > r.i1 ||
        r.j0 > r.j1
    )
        throw new Error("a tile swap's samples are out of the area");
    if (typeof cmd.heights !== 'string') throw new Error("a tile swap carries its tile's heights");
    if (!Array.isArray(cmd.objects) || !Array.isArray(cmd.water)) throw new Error("a tile swap carries its tile's pieces and water");
}

/**
 * Applies tileSwap `cmd` (the engine's answer for tile `tx`, `ty` of import `import`) to area `a`: the tile's samples take its
 * heights, its pieces are replaced by `objects` (given ids here) and its water bodies by `water`. Returns `rect`, `added` and
 * `removed`; the water is reflooded by the caller.
 */
export function applyTileSwap(a, cmd) {
    const { i0, i1, j0, j1 } = cmd.rect;
    const h = new Float32Array(fromBase64(cmd.heights).buffer);
    if (h.length !== (i1 - i0 + 1) * (j1 - j0 + 1)) throw new Error("a tile swap's heights are another size");
    let k = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) a.heights[j * a.nx + i] = h[k++];
    const key = tileKey(cmd.tx, cmd.ty);
    const removed = a.objects.filter(o => pieceOf(o.model, cmd.import, key));
    a.objects = a.objects.filter(o => !removed.includes(o));
    const added = cmd.objects.map(v => {
        const o = { ...structuredClone(v), id: a.nextObjectId++ };
        a.objects.push(o);
        return o;
    });
    // (the tile's own water: held to it by its bounds, seeded on its samples; a stream's or one joined across tiles stays)
    const x0 = cmd.tx * PER,
        y0 = cmd.ty * PER;
    const own = b => b.bounds && !streamWater(a, b) && b.i >= x0 && b.i <= x0 + PER && b.j >= y0 && b.j <= y0 + PER;
    a.water = a.water.filter(b => !own(b));
    for (const w of cmd.water) a.water.push({ ...structuredClone(w), id: a.newWaterId() });
    return {
        rect: { i0: Math.max(0, i0 - 1), i1: Math.min(a.nx - 1, i1 + 1), j0: Math.max(0, j0 - 1), j1: Math.min(a.ny - 1, j1 + 1) },
        added,
        removed,
    };
}

/** The place after (`by` 1) or before (-1) `now` in `fits` (each `{ id, orientation, height }`), round the ends. */
export function stepFrom(fits, now, by) {
    if (!fits.length) return null;
    const at = fits.findIndex(f => f.id === now.id && f.orientation === now.orientation && f.height === now.height);
    return fits[(((at < 0 ? 0 : at + by) % fits.length) + fits.length) % fits.length];
}
