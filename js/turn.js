// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Turned textures: Paint's Turn and Mirror lay a texture a quarter turn round, or mirrored, as a palette entry of its own
// (`rootyRoad~90`, `rootyRoad~m`, `rootyRoad~270m`), so saves, undo and shared editing carry it as any texture. The engine's
// paint.rs turn_of reads the same ids, and the export puts each turned picture into the shared hak once, under its own resref.

/** What a turned palette id ends with: `~`, its quarter turns clockwise in degrees (90, 180 or 270), then `m` when mirrored. */
export const TURN = '~';

/** The quarter turns Paint offers, in degrees clockwise seen from above. */
export const TURNS = [0, 90, 180, 270];

/** The palette id of library texture `id` turned `degrees` (0, 90, 180 or 270) clockwise, mirrored first (left for right) when
 *  `mirror`: `id` itself when neither. */
export function turnedId(id, degrees = 0, mirror = false) {
    const d = TURNS.includes(degrees) ? degrees : 0;
    if (!d && !mirror) return id;
    return `${id}${TURN}${d || ''}${mirror ? 'm' : ''}`;
}

/** Palette id `id` as { id (the library texture), degrees, mirror }; an id without a turn, or one this doesn't read, is itself
 *  unturned. An import's ground (`@import:`) never turns. */
export function turnOf(id) {
    const at = typeof id === 'string' ? id.lastIndexOf(TURN) : -1;
    const plain = { id, degrees: 0, mirror: false };
    if (at <= 0 || id.startsWith('@')) return plain;
    const m = /^(90|180|270)?(m)?$/.exec(id.slice(at + 1));
    if (!m || (!m[1] && !m[2])) return plain;
    return { id: id.slice(0, at), degrees: m[1] ? +m[1] : 0, mirror: !!m[2] };
}

/** A few words for a turn, as the status line says it: '' for none, 'turned 90°', 'mirrored', 'mirrored, turned 270°'. */
export function turnWords(degrees, mirror) {
    const words = [];
    if (mirror) words.push('mirrored');
    if (degrees) words.push(`turned ${degrees}°`);
    return words.join(', ');
}

/** The CSS transform that shows a picture (a swatch) turned and mirrored so: '' for none. */
export function turnTransform(degrees, mirror) {
    const parts = [];
    if (degrees) parts.push(`rotate(${degrees}deg)`);
    if (mirror) parts.push('scaleX(-1)');
    return parts.join(' ');
}

/** `px`, a `size` by `size` RGBA picture (top row first, north up), mirrored left for right when `mirror`, then turned `degrees`
 *  clockwise: a new array, the same as paint.rs `turned` makes for the game. */
export function turnPixels(px, size, degrees, mirror) {
    const out = new px.constructor(px.length);
    const q = (((degrees / 90) % 4) + 4) % 4;
    const last = size - 1;
    for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
            // The source pixel turned onto (x, y), rows going down: a clockwise turn takes north to east.
            let sx, sy;
            if (q === 0) [sx, sy] = [x, y];
            else if (q === 1) [sx, sy] = [y, last - x];
            else if (q === 2) [sx, sy] = [last - x, last - y];
            else [sx, sy] = [last - y, x];
            if (mirror) sx = last - sx;
            const s = (sy * size + sx) * 4,
                d = (y * size + x) * 4;
            out[d] = px[s];
            out[d + 1] = px[s + 1];
            out[d + 2] = px[s + 2];
            out[d + 3] = px[s + 3];
        }
    return out;
}

/** A normal map's pixels `px` (RGBA, red east and green north, 127.5 flat) already turned by turnPixels: each direction turned
 *  with them, mirrored first (east for west) when `mirror`, then `degrees` clockwise (north to east). In place. */
export function turnNormals(px, degrees, mirror) {
    const q = (((degrees / 90) % 4) + 4) % 4;
    for (let p = 0; p < px.length; p += 4) {
        let x = px[p] - 127.5,
            y = px[p + 1] - 127.5;
        if (mirror) x = -x;
        for (let k = 0; k < q; k++) [x, y] = [y, -x];
        px[p] = Math.round(x + 127.5);
        px[p + 1] = Math.round(y + 127.5);
    }
    return px;
}
