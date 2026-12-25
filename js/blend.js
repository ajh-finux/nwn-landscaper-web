// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The blend layer (soft paint stage 2, landscaper's src/generator/soft.rs): beside its paint, each sample may hold a second
// texture and its weight, so a soft brush's edge lies between samples where the brush put it, not on the 0.625 m grid. In
// memory a Uint16Array beside `materials`: the second's palette index in the low byte, its weight (0 to 255, 0: none) in the
// high one, so its bytes are the file's and the engine's, interleaved [second, weight] a sample.
//
// A sample with weight w shows its second with share w / 255 and its paint with the rest; the paint holds the heavier of the
// two (w <= 127), so an engine or editor that knows no layer still shows the nearest texture. The second may be the paint
// itself (w 255): the sample is pinned, drawn as it is instead of smoothed, which a soft brush's core does so the smoothing
// never rounds the brush's own edge.

import { toBase64, fromBase64 } from './area.js';

/** The second's palette index and its weight (0..255) of blend value `v`. */
export const secondOf = v => v & 255;
export const weightOf = v => v >>> 8;
/** A blend value: second `m` with weight `w` (0..255); none when w is 0. */
export const blendValue = (m, w) => (w > 0 ? m | (w << 8) : 0);
/** A sample pinned to its paint `m`. */
export const pinned = m => m | (255 << 8);

/** The layer as an area file keeps it: base64 of its bytes, or null when no sample has a weight (the file is then as before). */
export function blendForSave(blend) {
    let any = false;
    for (let k = 0; k < blend.length && !any; k++) any = blend[k] >= 256;
    if (!any) return null;
    // (a sample with no weight is written [0, 0], so the same ground always gives the same bytes)
    const out = blend.slice();
    for (let k = 0; k < out.length; k++) if (out[k] < 256) out[k] = 0;
    return toBase64(new Uint8Array(out.buffer));
}

/** The layer saved as `text` for `n` samples of a palette of `palette` entries; null when there is none or it doesn't fit.
 *  A sample naming a texture past the palette loses its weight. */
export function blendFromSave(text, n, palette) {
    if (typeof text !== 'string' || !text) return null;
    const bytes = fromBase64(text);
    if (bytes.length !== 2 * n) return null;
    const blend = new Uint16Array(n);
    for (let k = 0; k < n; k++) {
        const m = bytes[2 * k],
            w = bytes[2 * k + 1];
        blend[k] = m < palette ? blendValue(m, w) : 0;
    }
    return blend;
}

/** Sample `k`'s textures as [[index, share], ...] (one or two, heaviest first) from paint `m` and blend value `v`. */
export function sampleMix(m, v) {
    const w = weightOf(v),
        s = secondOf(v);
    if (!w || s === m) return [[m, 1]];
    const share = w / 255;
    return share > 0.5
        ? [
              [s, share],
              [m, 1 - share],
          ]
        : [
              [m, 1 - share],
              [s, share],
          ];
}

/**
 * Sample (paint `m`, blend `v`) once texture `p` has been painted over it with weight `w` (0..1): its textures keep 1 - w of
 * their shares and `p` gets w; the two heaviest stay, the third goes (it is only where three textures meet, and moves the
 * junction by centimetres). On a tie the texture already there stays, so a weak rim never swaps one for another. `pin`: a
 * sample that comes out wholly `p` is pinned (a soft brush's core), else it is plain paint, smoothed as any. Returns
 * [paint, blend]; the sample as it was when `p` gets too little to show.
 */
export function paintOver(m, v, p, w, pin) {
    if (w <= 0) return [m, v];
    if (w >= 1) return [p, pin ? pinned(p) : 0];
    // (sampleMix's one or two textures, heaviest first, then `p` if new: at most three, held in locals because a brush calls
    // this for every sample it reaches, and a Map and a sort a sample were most of a dab's cost)
    const sw = weightOf(v),
        sv = secondOf(v);
    let t0 = m,
        s0 = 1,
        t1 = -1,
        s1 = 0;
    if (sw && sv !== m) {
        const share = sw / 255;
        if (share > 0.5) {
            t0 = sv;
            s0 = share;
            t1 = m;
            s1 = 1 - share;
        } else {
            s0 = 1 - share;
            t1 = sv;
            s1 = share;
        }
    }
    s0 *= 1 - w;
    s1 *= 1 - w;
    let t2 = -1,
        s2 = 0;
    if (p === t0) s0 += w;
    else if (p === t1) s1 += w;
    else if (t1 < 0) {
        t1 = p;
        s1 = w;
    } else {
        t2 = p;
        s2 = w;
    }
    // (the two heaviest, the earlier first on a tie: a stable sort's first two)
    let a = t0,
        wa = s0,
        b = t1,
        wb = s1;
    if (t1 >= 0 && s1 > s0) {
        a = t1;
        wa = s1;
        b = t0;
        wb = s0;
    }
    if (t2 >= 0) {
        if (s2 > wa) {
            b = a;
            wb = wa;
            a = t2;
            wa = s2;
        } else if (s2 > wb) {
            b = t2;
            wb = s2;
        }
    }
    if (b < 0) {
        b = a;
        wb = 0;
    }
    const q = Math.round((255 * wb) / (wa + wb));
    if (q === 0) return a === p ? [p, pin ? pinned(p) : 0] : [m, v];
    return [a, blendValue(b, q)];
}

/**
 * Sample (paint `m`, blend `v`) once `parts` (`[[texture, share], ...]`, shares summing to 1 at most) have been painted over it
 * with weight `w` (0..1): each texture gets w times its share, the sample's own the rest, the two heaviest kept (paintOver,
 * one part after another). Returns [paint, blend].
 */
export function paintPartsOver(m, v, parts, w, pin) {
    if (parts.length === 1) return paintOver(m, v, parts[0][0], w * parts[0][1], pin);
    // (the last part at its weight, each earlier one at what the later ones leave of it)
    if (parts.length === 2) {
        const [a, sa] = parts[0],
            [b, sb] = parts[1],
            wb = Math.min(1, w * sb);
        const [m1, v1] = paintOver(m, v, a, Math.min(1, (w * sa) / (1 - w * sb)), false);
        return paintOver(m1, v1, b, wb, pin);
    }
    const weights = [];
    let later = 0;
    for (let k = parts.length - 1; k >= 0; k--) {
        const x = (w * parts[k][1]) / (1 - w * later);
        weights[k] = Math.min(1, x);
        later += parts[k][1];
    }
    let out = [m, v];
    for (let k = 0; k < parts.length; k++) out = paintOver(out[0], out[1], parts[k][0], weights[k], pin && k === parts.length - 1);
    return out;
}

/**
 * A stroke's painting over a grid (an area's or a band's `materials` and `blend`): each sample takes the most any of the
 * stroke's stamps gave it, worked out from the sample as it was before the stroke, so holding a soft brush still doesn't
 * build up to a hard one. `put(k, p, w, pin)` paints sample k.
 */
export class StrokePaint {
    constructor(grid) {
        this.grid = grid;
        this.was = new Map();
    }

    /** Paints sample k with several textures at once (paintPartsOver): a mix's patches where they meet. */
    putMix(k, parts, w, pin = false) {
        if (parts.length === 1 && parts[0][1] === 1) return this.put(k, parts[0][0], w, pin);
        const g = this.grid;
        g.paintLog?.add(k);
        // (a sample's parts are where it lies, so its textures name them; negative, never a texture as put's are)
        let key = -1;
        for (const [p] of parts) key = key * 256 - p;
        let s = this.was.get(k);
        if (!s || s.p !== key) {
            s = { m: g.materials[k], v: g.blend[k], w: 0, p: key };
            this.was.set(k, s);
        }
        if (w <= s.w) return false;
        s.w = w;
        const [m, v] = paintPartsOver(s.m, s.v, parts, w, pin);
        if (m === g.materials[k] && v === g.blend[k]) return false;
        g.materials[k] = m;
        g.blend[k] = v;
        return true;
    }

    put(k, p, w, pin) {
        const g = this.grid;
        // (a tool painting over a road takes the sample from it, the same texture too: roads.js watchCurves)
        g.paintLog?.add(k);
        let s = this.was.get(k);
        if (!s) {
            s = { m: g.materials[k], v: g.blend[k], w: 0, p };
            this.was.set(k, s);
        }
        // (another texture in the same stroke: a mix's patches meet; the later one paints over what the stroke left)
        if (s.p !== p) {
            Object.assign(s, { m: g.materials[k], v: g.blend[k], w: 0, p });
        }
        if (w <= s.w) return false;
        s.w = w;
        const [m, v] = paintOver(s.m, s.v, p, w, pin);
        if (m === g.materials[k] && v === g.blend[k]) return false;
        g.materials[k] = m;
        g.blend[k] = v;
        return true;
    }
}
