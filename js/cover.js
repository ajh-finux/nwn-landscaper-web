// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Ground cover painted with the Paint tool: pebbles, blades of grass, weeds and wild flowers, grown out of the ground where it is
// painted (covergrowth.js; the engine's src/cover.rs grows the same into the exported tiles). An area keeps `cover`, one byte a sample in the
// heights' order: the kind in the high three bits, how much (1 to 31) in the low five; 0, or no array at all: none.

import { SPACING } from './area.js';
import * as dm from './dmath.js';

/** What can be painted, in the order of its number in a sample (from 1). */
export const KINDS = ['pebbles', 'grass', 'weeds', 'flowers', 'mixed', 'dandelions'];
/** The most a sample holds. */
export const COVER_FULL = 31;

/** Kind `name` ('none' and unknown ones: 0) as a sample keeps it. */
export const kindOf = name => KINDS.indexOf(name) + 1;
/** The sample for `amount` (0 to COVER_FULL) of kind `kind` (a number). */
export const coverValue = (kind, amount) => {
    const n = Math.min(COVER_FULL, Math.round(amount));
    return kind > 0 && n > 0 ? (kind << 5) | n : 0;
};

/** Cover from a save's bytes (or null) for `n` samples: null when there is none, or not that many; a sample of no known kind is
 *  left empty. */
export function coverFrom(bytes, n) {
    if (bytes?.length !== n) return null;
    const out = Uint8Array.from(bytes, v => (v >> 5 && v >> 5 <= KINDS.length && v & COVER_FULL ? v : 0));
    return out.some(v => v) ? out : null;
}

/** Whether command cover `c` ({ kind, amount, only }) is one. */
export const coverOk = c =>
    !!c && (c.kind === 'none' || KINDS.includes(c.kind)) && (c.kind === 'none' || (c.amount >= 1 && c.amount <= COVER_FULL));

/**
 * A stroke's painting of an area's cover: each sample takes the most any of its stamps gave it, worked out from the sample as it
 * was before the stroke. Towards the brush's rim another kind isn't mixed in: past the middle of the fade the new one starts.
 */
export class CoverPaint {
    /** `cover`: { kind, amount }. */
    constructor(area, cover) {
        this.area = area;
        this.kind = kindOf(cover.kind);
        this.amount = this.kind ? cover.amount : 0;
        this.was = new Map();
    }

    /** Paints sample `k` with weight `w` (0 to 1). Whether it changed. */
    put(k, w) {
        const a = this.area;
        if (!a.cover) {
            if (!this.kind) return false;
            a.cover = new Uint8Array(a.nx * a.ny);
        }
        let s = this.was.get(k);
        if (!s) {
            s = { v: a.cover[k], w: 0 };
            this.was.set(k, s);
        }
        if (w <= s.w) return false;
        s.w = w;
        const kind = s.v >> 5,
            much = s.v & COVER_FULL;
        const v =
            this.kind && (kind === this.kind || !kind || w >= 0.5)
                ? coverValue(this.kind, kind === this.kind ? much + (this.amount - much) * w : this.amount * w)
                : coverValue(kind, much * (1 - w));
        if (v === a.cover[k]) return false;
        a.cover[k] = v;
        return true;
    }

    /** One stamp of a brush `radius` metres wide at (x, y), fading over its outer `soft` (0 to 1). The samples it may have changed,
     *  or null when it changed none. */
    stamp(x, y, radius, soft) {
        const { nx, ny } = this.area,
            i0 = Math.max(0, Math.ceil((x - radius) / SPACING)),
            i1 = Math.min(nx - 1, Math.floor((x + radius) / SPACING)),
            j0 = Math.max(0, Math.ceil((y - radius) / SPACING)),
            j1 = Math.min(ny - 1, Math.floor((y + radius) / SPACING)),
            inner = radius * (1 - soft);
        let changed = false;
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const d = dm.hypot(i * SPACING - x, j * SPACING - y);
                if (d > radius) continue;
                const t = d <= inner ? 1 : (radius - d) / (radius - inner);
                changed = this.put(j * nx + i, t * t * (3 - 2 * t)) || changed;
            }
        return changed ? { i0, i1, j0, j1 } : null;
    }
}

/** The area's cover as it shows: none under its curves, whose own ground stays clear (a road moved gives the cover back). null:
 *  none anywhere. */
export function coverShown(area) {
    if (!area.cover) return null;
    const out = area.cover.slice();
    for (const c of area.curves)
        for (const [first, count] of c.runs ?? []) out.fill(0, Math.max(0, first), Math.min(out.length, Math.max(0, first + count)));
    return out.some(v => v) ? out : null;
}

/** Each kind's colour in the overlay that shows where cover is painted (coverkey.js): none a ground's own, nor the red of ground nobody can walk on. */
export const COLOURS = {
    pebbles: '#4f7dff',
    grass: '#1fd8ea',
    weeds: '#ff8a1f',
    flowers: '#ff4fc3',
    mixed: '#a55cff',
    dandelions: '#ffe11a',
};
/** How strongly the least and the most of a kind tint the ground. */
const FAINT = 0.2;
const STRONG = 0.65;

/** What the overlay draws for `cover` (coverShown's; null: none): RGBA a sample, its colour times its strength, so that two kinds side by
 *  side fade into each other and not through black. Into `out` when it is as long. */
export function tints(cover, linear, out = null) {
    const data = out?.length === cover.length * 4 ? out : new Uint8Array(cover.length * 4);
    for (let k = 0; k < cover.length; k++) {
        const v = cover[k],
            strength = v ? FAINT + ((STRONG - FAINT) * (v & COVER_FULL)) / COVER_FULL : 0,
            rgb = v ? linear[(v >> 5) - 1] : [0, 0, 0];
        for (let c = 0; c < 3; c++) data[k * 4 + c] = Math.round(rgb[c] * strength * 255);
        data[k * 4 + 3] = Math.round(strength * 255);
    }
    return data;
}

/** The colours in the order of their kinds' numbers, each as `read` (a colour's text to its parts) gives it. */
export const coloursAs = read => KINDS.map(k => read(COLOURS[k]));
