// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Sections of a Draw tool curve (roads.js, streams.js): parts of one road or stream with their own width (and a stream's own
// depth and bank slope), so a road widens into a square or a stream into a pool. Ported from ajh-finux's route sections
// (route-sections.js: contiguous spans between anchors, each with its own profile), re-expressed as data on our anchors: an
// anchor with `section` starts a section there, which runs to the next anchor with one (or the curve's end). Its values are its
// own; one it leaves out is the curve's (so `section: {}` goes back to the curve's own). Where his change at a break was a step,
// ours eases from one section's values to the next over `ease` metres centred on the anchor (0: a step; none: as far as the
// width changes, 2 m at least), so the edge of a road or a stream's bed runs on smoothly.
//
// A curve with no sections has none of this: its width is the curve's, and every footprint is the one it always was.

import { SPACING } from './area.js';
import * as dm from './dmath.js';

/** What a section may set, by kind of curve: [least, most]. (Widths and depths as the curve's own, roads.js and streams.js.) A
 *  kind not here has no sections: checkSections refuses one, and Draw doesn't offer them. */
export const SECTION_LIMITS = {
    road: { width: [1, 30] },
    stream: { width: [1.25, 30], depth: [0.25, 10], bank: [0.25, 4], level: [-1000, 1000] },
};
/** The longest an ease from one section to the next is, metres. */
export const EASE_MAX = 60;
/** A wet stream's bank slope when no section sets one: metres up a metre out (streams.js BANK_SLOPE). */
const BANK = 1;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/**
 * Section `v` (an anchor's) as a command keeps it, for a curve of kind `kind`, or an error: `{ width?, depth?, bank?, ease? }`,
 * each in its range. Nothing else is kept.
 */
export function checkSection(v, kind) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('a section is { width?, depth?, bank?, level?, ease? }');
    const noun = kind.replace('-', ' '),
        limits = SECTION_LIMITS[kind],
        out = {};
    if (!limits) throw new Error(`a ${noun} has no sections`);
    for (const key of ['width', 'depth', 'bank', 'level']) {
        if (v[key] == null) continue;
        const range = limits[key];
        if (!range) throw new Error(`a ${noun}'s section has no ${key}`);
        if (!(finite(v[key]) && v[key] >= range[0] && v[key] <= range[1]))
            throw new Error(`a ${noun}'s section ${key} is ${range[0]} to ${range[1]}${key === 'bank' ? '' : ' m'}`);
        out[key] = key === 'level' ? Math.fround(v[key]) : v[key];
    }
    if (v.ease != null) {
        if (!(finite(v.ease) && v.ease >= 0 && v.ease <= EASE_MAX)) throw new Error(`a section eases in over 0 to ${EASE_MAX} m`);
        out.ease = v.ease;
    }
    return out;
}

/** Checks the sections of `anchors` (checkAnchors's) for a curve of kind `kind`: none on the first anchor or the last. Throws. */
export function checkSections(anchors, kind) {
    for (let k = 0; k < anchors.length; k++) {
        if (anchors[k].section === undefined) continue;
        if (k === 0 || k === anchors.length - 1)
            throw new Error("a section starts at a point inside the curve, not its first or last (the first takes the curve's own)");
        anchors[k].section = checkSection(anchors[k].section, kind);
    }
}

/** Whether `curve` has sections. */
export const hasSections = curve => curve.anchors.some(p => p.section !== undefined);

/** The curve's own values, as a section's: `{ width, depth, bank, level }`. */
const own = curve => ({ width: curve.width, depth: curve.depth ?? 0, bank: BANK, level: curve.level ?? null });

/**
 * The curve's profile along its path: `at(s)` its `{ r (half width), depth, bank, level }` at `s` metres along it, eased between
 * sections (a stream's water `level` steps at the section's point, never eased: a fall, streams.js); `rMax` the most half width anywhere; `bankMin` the gentlest bank. `along`: metres along the path at each anchor
 * (roads.js anchorsAlong). Null when the curve has no sections: its values are the curve's own all along.
 */
export function profileOf(curve, along) {
    if (!hasSections(curve)) return null;
    const base = own(curve),
        steps = [];
    let prev = base;
    for (let k = 1; k < curve.anchors.length - 1; k++) {
        const v = curve.anchors[k].section;
        if (v === undefined) continue;
        const next = {
            width: v.width ?? base.width,
            depth: v.depth ?? base.depth,
            bank: v.bank ?? base.bank,
            // (a section without its own water level keeps the one above it: a step stays a step)
            level: v.level ?? prev.level,
        };
        const ease = v.ease ?? Math.max(2, Math.abs(next.width - prev.width));
        steps.push({
            s: along[k],
            ease,
            d: { width: next.width - prev.width, depth: next.depth - prev.depth, bank: next.bank - prev.bank },
            level: next.level,
        });
        prev = next;
    }
    const at = s => {
        let width = base.width,
            depth = base.depth,
            bank = base.bank,
            level = base.level;
        for (const st of steps) {
            if (s >= st.s) level = st.level;
            const t = st.ease > 0 ? Math.min(1, Math.max(0, (s - st.s) / st.ease + 0.5)) : s >= st.s ? 1 : 0;
            if (!t) continue;
            const w = t * t * (3 - 2 * t);
            width += st.d.width * w;
            depth += st.d.depth * w;
            bank += st.d.bank * w;
        }
        return { r: width / 2, depth, bank, level };
    };
    // (eased values lie between the sections', so the extremes are the sections' own)
    let wMax = base.width,
        bMin = base.bank;
    for (let k = 1; k < curve.anchors.length - 1; k++) {
        const v = curve.anchors[k].section;
        if (v === undefined) continue;
        wMax = Math.max(wMax, v.width ?? base.width);
        bMin = Math.min(bMin, v.bank ?? base.bank);
    }
    return { at, rMax: wMax / 2, bankMin: bMin };
}

/** The widest the curve is anywhere, metres. */
export function widest(curve) {
    let w = curve.width;
    for (const p of curve.anchors) if (p.section?.width != null) w = Math.max(w, p.section.width);
    return w;
}

/** The gentlest bank slope of stream `curve` anywhere (`base`: its own). */
export function gentlest(curve, base = BANK) {
    let b = base;
    for (const p of curve.anchors) if (p.section?.bank != null) b = Math.min(b, p.section.bank);
    return b;
}

/**
 * The samples of `grid` (`nx`, `ny`; `origin` as roads.js pathReach) no further than `extra` metres beyond the edge of a curve
 * along `path` whose half width varies (`prof`, profileOf's), ascending: `{ keys, d, s, r, e }`, each one's distance from the
 * path, how far along it (metres) its point is, the half width there, and how far past that edge it lies (`e`, negative
 * inside). Each sample takes the point of the path whose edge it lies nearest (or furthest inside), so a narrow section's
 * ground beside a wide one is the wide one's. `limit(work)`: called with the work done, to refuse a curve too big.
 */
export function profileReach(grid, path, prof, extra, origin = 0, limit = () => {}) {
    const n = grid.nx,
        reach = prof.rMax + extra;
    const along = [0];
    for (let k = 1; k < path.length; k++) along.push(along[k - 1] + dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
    const radius = along.map(s => prof.at(s).r);
    // (a sample past a piece's end counts only in the wedge outside a bend there, or round the curve's ends: so a wide
    // section's round end doesn't bulge back over a narrow one before it, and its edge is square across at a step)
    const outside = (q, x, y, back) => {
        const p = path[q],
            o = path[back ? q - 1 : q + 1];
        return (
            !o || (back ? (x - p.x) * (p.x - o.x) + (y - p.y) * (p.y - o.y) >= 0 : (x - p.x) * (o.x - p.x) + (y - p.y) * (o.y - p.y) <= 0)
        );
    };
    const xs = path.map(p => p.x),
        ys = path.map(p => p.y);
    const bi0 = Math.max(0, Math.ceil((Math.min(...xs) - reach + origin) / SPACING)),
        bi1 = Math.min(grid.nx - 1, Math.floor((Math.max(...xs) + reach + origin) / SPACING));
    const bj0 = Math.max(0, Math.ceil((Math.min(...ys) - reach + origin) / SPACING)),
        bj1 = Math.min(grid.ny - 1, Math.floor((Math.max(...ys) + reach + origin) / SPACING));
    if (bi0 > bi1 || bj0 > bj1) return { keys: [], d: [], s: [], r: [], e: [] };
    const w = bi1 - bi0 + 1,
        best = new Float64Array(w * (bj1 - bj0 + 1)).fill(Infinity),
        dist = new Float64Array(best.length),
        at = new Float64Array(best.length),
        rad = new Float64Array(best.length);
    let work = 0;
    const seg = q => {
        const a = path[q],
            b = path[q + 1] ?? a,
            ra = radius[q],
            rb = radius[q + 1] ?? ra,
            m = Math.max(ra, rb) + extra;
        const i0 = Math.max(bi0, Math.ceil((Math.min(a.x, b.x) - m + origin) / SPACING)),
            i1 = Math.min(bi1, Math.floor((Math.max(a.x, b.x) + m + origin) / SPACING));
        const j0 = Math.max(bj0, Math.ceil((Math.min(a.y, b.y) - m + origin) / SPACING)),
            j1 = Math.min(bj1, Math.floor((Math.max(a.y, b.y) + m + origin) / SPACING));
        work += Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
        limit(work);
        const dx = b.x - a.x,
            dy = b.y - a.y,
            len = dx * dx + dy * dy,
            l = Math.sqrt(len);
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const x = i * SPACING - origin,
                    y = j * SPACING - origin;
                const u = len > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / len : 0,
                    t = Math.min(1, Math.max(0, u));
                if ((u < 0 && !outside(q, x, y, true)) || (u > 1 && !outside(q + 1, x, y, false))) continue;
                const d = dm.hypot(x - a.x - t * dx, y - a.y - t * dy),
                    r = ra + (rb - ra) * t,
                    e = d - r,
                    c = (j - bj0) * w + (i - bi0);
                if (e <= extra && e < best[c]) {
                    best[c] = e;
                    dist[c] = d;
                    at[c] = along[q] + t * l;
                    rad[c] = r;
                }
            }
    };
    if (path.length === 1) seg(0);
    for (let q = 0; q + 1 < path.length; q++) seg(q);
    const out = { keys: [], d: [], s: [], r: [], e: [] };
    for (let c = 0; c < best.length; c++)
        if (best[c] !== Infinity) {
            out.keys.push((bj0 + Math.floor(c / w)) * n + bi0 + (c % w));
            out.d.push(dist[c]);
            out.s.push(at[c]);
            out.r.push(rad[c]);
            out.e.push(best[c]);
        }
    return out;
}
