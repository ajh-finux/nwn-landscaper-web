// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A cave's or interior's roof height: how high its rock stands over the floor it is dug down to (area.js `rock`), and moving
// the roof with every rock top under it while the ground dug out of it stays where it is.

import { CAVE_ROCK, MAX_RISE, VOID_BELOW, fromBase64, toBase64 } from './area.js';

/** The lowest and highest roof over the floor (m): under a door's height nobody fits, and past 20 the game's camera is under it. */
export const ROOF_MIN = 3;
export const ROOF_MAX = 20;
/** The least headroom (m) a lowered roof leaves over a floor. */
const HEADROOM = 2;

/** How high (m) over the floor a cave's black rock tops are drawn at most, under a taller roof too: the camera looks down over them,
 *  and they would hide the floor past the near wall (the engine's heightmap.rs CAP). */
const CAP = 6;

/** How far down each sample's black rock top is drawn from a ceiling at `top` there (null: the flat roof), as the engine's caps:
 *  a function of the ceiling's height, or null when none is. */
export function capDrop(area) {
    const { roof, clearance } = area,
        rock = area.rock ?? CAVE_ROCK;
    if (!area.enclosed() || roof == null) return null;
    if (!(clearance > 0)) return rock > CAP ? () => rock - CAP : null;
    if (Math.min(rock, clearance) <= CAP && clearance <= CAP) return null;
    return top => Math.max(0, (top < roof ? clearance : Math.min(rock, clearance)) - CAP);
}

/** Whether `h` is a roof height to have. */
export const roofOk = h => Number.isFinite(h) && h >= ROOF_MIN && h <= ROOF_MAX;

/** The floor a cave or interior (or a set of geomorphs: anything with a `roof`) is dug down to from solid rock. */
export const digFloor = a => (a.roof != null ? a.roof - (a.rock ?? CAVE_ROCK) : 0);

/** How the heights move when the roof goes from `from` to `to`: a rock top with it, the rest `lift` (0: not at all), but never
 *  over the new roof. */
export function roofMove(from, to, lift = 0) {
    const old = Math.fround(from),
        top = from - VOID_BELOW;
    return v => (v >= top ? (v === old ? to : v - from + to) : Math.min(v + lift, to));
}

/** The highest level floor dug in `area` (m), -Infinity with none: open samples walkable to every neighbour. */
function highestFloor(area) {
    const { nx, ny, heights: h } = area,
        top = area.roof - VOID_BELOW;
    let most = -Infinity;
    for (let j = 1; j < ny - 1; j++)
        for (let i = 1; i < nx - 1; i++) {
            const k = j * nx + i,
                v = h[k];
            if (v < top && v > most && !area.chasm?.[k] && [k - 1, k + 1, k - nx, k + nx].every(q => Math.abs(h[q] - v) <= MAX_RISE))
                most = v;
        }
    return most;
}

/** Why `area` can't have its roof `height` metres over its floor, or null when it can. */
export function roofProblem(area, height) {
    if (!area.enclosed() || area.roof == null) return 'Only a cave or an interior has a roof.';
    if (!roofOk(height)) return `Between ${ROOF_MIN} and ${ROOF_MAX} metres.`;
    if (height >= area.roof - digFloor(area)) return null;
    const least = highestFloor(area) + HEADROOM - digFloor(area);
    return height < least ? `The highest floor needs a roof of ${Math.ceil(least * 10) / 10} m at least.` : null;
}

/** The kept ground of entrance `e` (entrance.js carveKept: `was` and `cut`) with its heights through `f`. */
export function moveCarve(e, f) {
    for (const [key, size, at] of [
        ['was', 5, 2],
        ['cut', 3, 0],
    ]) {
        if (typeof e[key] !== 'string' || !e[key]) continue;
        const b = fromBase64(e[key]),
            v = new Float32Array(b.buffer, 0, Math.floor(b.length / 4));
        for (let k = at; k < v.length; k += size) v[k] = f(v[k]);
        e[key] = toBase64(new Uint8Array(v.buffer, 0, v.length * 4));
    }
}

/** Curve `c`'s kept heights (roads.js `heights` and `bandHeights`, a stream's `bed`) through `f`. */
function moveCurve(c, f) {
    for (const key of ['heights', 'bandHeights'])
        for (const part of ['under', 'applied']) {
            if (typeof c[key]?.[part] !== 'string') continue;
            const v = new Float32Array(fromBase64(c[key][part]).buffer);
            c[key][part] = toBase64(new Uint8Array(v.map(f).buffer));
        }
    if (Array.isArray(c.bed)) for (const e of c.bed) for (const q of [1, 2]) if (Number.isFinite(e[q])) e[q] = f(e[q]);
}

/** Puts `area`'s roof `height` metres over its floor: every rock top goes with it, and what the area keeps of the ground under
 *  its entrances, curves and band. The floors, their paint and what stands on them stay. */
export function setRoof(area, height) {
    const to = digFloor(area) + height,
        f = roofMove(area.roof, to),
        h = area.heights,
        band = area.band;
    for (let k = 0; k < h.length; k++) h[k] = f(h[k]);
    // (a band nobody shaped is filled again from the edge: Band.follow)
    if (band?.shaped(area)) for (let k = 0; k < band.heights.length; k++) band.heights[k] = f(band.heights[k]);
    for (const e of area.entrances) moveCarve(e, f);
    for (const c of area.curves) moveCurve(c, f);
    area.roof = to;
    area.rock = height;
}
