// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's cliffs: the ground on one side of a line raised (or lowered) by a height, the line the top of a face that runs
// down and out from it, the ground behind its top easing back down over `falloff` metres and over its ends. On both sides, a
// ridge. Round a closed outline, a plateau: the inside raised, sheer at the outline or rising over `falloff` metres inward.
// Ported from ajh-finux's terrain sections (terrain-sections.js cliffDelta), re-expressed for one area and the `curve` command
// (commands.js).
//
// What the game showed (in-game check, 2026-12-03): a step from one sample to the next, resampled onto the game's 0.5 m mesh,
// came out in stair steps and notches along any line not parallel to the grid; a short falloff behind a tall cliff made a second
// face, so a line cliff read as a slab; a cliff near the area's edge left a strip there the game's paths couldn't use; and the
// face was one smooth wall. So: the face is a slope (faceRun), the back's default a walkable slope (backRun), a cliff runs on to
// the edge rather than leave a sliver (EDGE_GAP), and its top edge wanders (roughness, seeded by its id).
//
// A cliff is a change added to the ground beneath it (cliffChange: sample to metres), a layer in the curves' height stack
// (stack.js) as a levelled road is, its heights kept the same way (roads.js, `heights` and past the area's edge `bandHeights`):
// moving or removing it puts back what was beneath it where it still shows what the cliff put there, and lays the curves over it
// again; what the builder did to a height by hand since stays, on the ground without the cliff's lift. With a `texture` or a `mix`, it paints its face (the steep ground of
// its face, not the slope behind its top), owned as a road's paint is (`runs`, `bandRuns`).

import { SPACING } from './area.js';
import { paintOver } from './blend.js';
import { mixPlan, patchAt, patchChoice } from './mix.js';
import { checkAnchors, grids, layLayer, validRuns, validHeights } from './roads.js';
import { checkSections } from './sections.js';
import { SIDES, curveLine, stripReach, sideReach, outlineInside, ease } from './sides.js';
import * as dm from './dmath.js';

/** A cliff's height (m, either way), strip width and falloff (m), at least and at most. */
export const CLIFF_HEIGHT_MIN = 0.25;
export const CLIFF_HEIGHT_MAX = 50;
export const CLIFF_WIDTH_MIN = 1;
export const CLIFF_WIDTH_MAX = 100;
/** A cliff's falloff (m), at most. */
export const CLIFF_FALLOFF_MAX = 100;
/** A closed cliff's anchors, at least. */
export const OUTLINE_MIN = 3;
/** The slope (rise over run) past which a painted cliff paints its face: 45 degrees. */
const STEEP = 1;
/** The most samples one cliff changes. */
export const CLIFF_SAMPLES_MAX = 300000;
/** Ground narrower than this (m) left between a cliff and the area's edge is a sliver the game's paths can't use: the cliff
 *  runs on to the edge instead. */
export const EDGE_GAP = 5;

/** How far (m) a cliff `height` high runs its face out from its line: a quarter of its height (about 76 degrees), but at least
 *  one and a half samples, so the face is a slope the 0.5 m game mesh draws alike wherever it falls between samples (a step
 *  from one sample to the next, resampled, came out in steps and notches along a line not parallel to the grid). */
export const faceRun = height => Math.max(1.5 * SPACING, Math.abs(height) / 4);
/** A line cliff's falloff when it is given none: three times its height, so the ground behind its top is a slope (about 27
 *  degrees at its steepest) rather than a second face. */
export const backRun = height => Math.min(CLIFF_FALLOFF_MAX, 3 * Math.abs(height));
/** How far (m) a line cliff `height` high eases out at each end (at most half its length): twice its height, so its top
 *  comes down to the ground no steeper than about 37 degrees, the cliff dying into the slope; its falloff is the back's alone
 *  (a falloff short enough to make the back a slab made the ends rock domes). */
export const endRun = height => 2 * Math.abs(height);
/** Where a line cliff's ends keep their rock: none where they have brought it under this part of its height, whatever its
 *  falloff or its line across the grid (left to the face's steepness, the rock ran from a third to nearly half its height, and
 *  at a third it read in the game as rock down to the ground). Lifting the rock's lower edge off the foot instead left the steep
 *  face there to blend rock into grass across a sample, a muddy smear a few metres tall. */
export const ROCK_FROM = 0.4;
/** How a line cliff's or a ridge's rock thins out over its ends: a weight (0 to 1) for a sample its ends have brought to `wa` of
 *  its height, `p` of the way up its face. Full where `wa` is over about ROCK_FROM + 0.1, none under about ROCK_FROM - 0.15, and
 *  between, blended into the ground's paint, lower on the face first, so the rock ends in a taper rather than cut off square
 *  across the face (in-game check, 2026-12-03: a straight vertical edge with the steep slope going on in grass). */
export function rockWeight(wa, p) {
    const t = (wa - (ROCK_FROM - 0.15)) / 0.25 - 0.8 * (1 - Math.min(1, Math.max(0, p)));
    return Math.min(1, Math.max(0, t));
}
/** How far (m) a ridge `height` high eases out at each end (at most half its length): one and a half times its height, so a
 *  short ridge keeps a level crest between its ends rather than rising to a peak (a pyramid in the game at twice its height). */
export const ridgeEndRun = height => 1.5 * Math.abs(height);
/** The part of its height a steep ridge side has risen `p` of the way up its run (faceRise's): even over its lower half, then
 *  rounding over into its crest, level at the top, so where its sides meet the crest is rounded rather than a knife edge (its
 *  sides met in a line in the game). Rounded, not flat: a flat strip along its top, a metre or two wide, was walkable ground
 *  the game's paths found winding (export check of the in-game scene). */
export function shoulder(p) {
    const q = 0.25,
        p0 = 1 - 2 * q;
    if (!(p > 0)) return 0;
    if (p >= 1) return 1;
    const x = Math.max(0, p - p0);
    return (Math.min(p, p0) + x - (x * x) / (4 * q)) / (1 - q);
}
/** How much steeper than the rest of the face its lowest sample's width is (faceRise). */
const TOE = 2;
/** The part of its height a face `w` metres across has risen `d` metres in from its foot: even, but over its first sample's
 *  width the toe rises faster (steepest at the foot, meeting the even slope), so the sample nearest the foot sits up on the
 *  face. Even all the way, a cliff along the grid had that sample a metre up on a gentler slope the whole length of its foot,
 *  which the game drew as a pale ledge. */
export function faceRise(d, w) {
    if (!(d > 0)) return 0;
    if (d >= w) return 1;
    const T = Math.min(SPACING, w);
    if (d >= T) return d / w;
    const x = d / T;
    return (T / w) * (x + TOE * (Math.sqrt(x) - x) * (1 - x));
}
/** A cliff's roughness when it is given none: all of it. Every cliff drawn since keeps its own; one kept without (drawn before
 *  2026-12-03, when no falloff meant sheer) is smooth and sheer unless it has a falloff (oldCliff). */
export const ROUGH = 1;
/** Whether cliff record `c` was drawn before roughness and the default falloff. */
const oldCliff = c => c.rough === undefined;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/** Refuses a cliff command's shape and size: `{ anchors, closed?, side?, width, height, falloff? }`. Its anchors as kept. */
export function checkCliff(area, cmd) {
    if (area.enclosed()) throw new Error('cliffs are raised outdoors, not in a cave or interior');
    const anchors = checkAnchors(cmd.anchors);
    checkSections(anchors, 'cliff');
    if (cmd.closed != null && typeof cmd.closed !== 'boolean') throw new Error('closed is true or false');
    if (cmd.closed && anchors.length < OUTLINE_MIN) throw new Error(`a closed cliff has ${OUTLINE_MIN} anchors at least`);
    if (cmd.side != null && !SIDES.includes(cmd.side)) throw new Error(`a cliff's side is ${SIDES.join(', ')}`);
    if (!cmd.closed && !(cmd.width >= CLIFF_WIDTH_MIN && cmd.width <= CLIFF_WIDTH_MAX))
        throw new Error(`a cliff is ${CLIFF_WIDTH_MIN} to ${CLIFF_WIDTH_MAX} m wide`);
    if (!(finite(cmd.height) && Math.abs(cmd.height) >= CLIFF_HEIGHT_MIN && Math.abs(cmd.height) <= CLIFF_HEIGHT_MAX))
        throw new Error(`a cliff is ${CLIFF_HEIGHT_MIN} to ${CLIFF_HEIGHT_MAX} m high (or that low, below zero)`);
    if (cmd.falloff != null && !(cmd.falloff >= 0 && cmd.falloff <= CLIFF_FALLOFF_MAX))
        throw new Error(`a cliff's falloff is 0 to ${CLIFF_FALLOFF_MAX} m`);
    if (cmd.rough != null && !(finite(cmd.rough) && cmd.rough >= 0 && cmd.rough <= 1)) throw new Error("a cliff's roughness is 0 to 1");
    return anchors;
}

/** A number in -1..1 from integers `a` and `b` (a hash: the same everywhere, no Math.random). */
function hash(a, b) {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b + 0x632be5ab) | 0, 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
    return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Smooth noise in -1..1 along a line `total` metres long, `wave` metres between its knots, from `seed`; round a closed one it
 *  meets itself. */
function wobble(seed, total, wave, closed) {
    const n = closed ? Math.max(1, Math.round(total / wave)) : 0,
        step = closed ? total / n : wave;
    const knot = i => hash(seed, n ? ((i % n) + n) % n : i);
    return s => {
        const x = s / step,
            i = Math.floor(x),
            t = x - i;
        return knot(i) + (knot(i + 1) - knot(i)) * t * t * (3 - 2 * t);
    };
}

/** Cliff `c`'s natural irregularity along its line (`total` m): `{ shift(s), lip(s) }`, its top edge moved out over its face
 *  (m, so the face is steeper there, but at least a sample across) and raised as a part of its height. Its foot stays a face's
 *  run from its line, and its face is never gentler than faceRun: a foot wandering in and out, or a face leaning back, made the
 *  walkable ground beside it winding for the game's paths (export checks of the in-game scene). All 0 without roughness. */
function roughness(c, total) {
    const r = c.rough ?? 0,
        H = Math.abs(c.height);
    if (!(r > 0)) return { shift: () => 0, lip: () => 0 };
    const seed = (c.id | 0) * 7919,
        closed = !!c.closed,
        far = wobble(seed + 1, total, 8, closed),
        near = wobble(seed + 2, total, 3, closed),
        top = wobble(seed + 4, total, 4, closed),
        amp = r * Math.min(faceRun(H) - SPACING, Math.max(0.25, 0.12 * H + 0.2));
    return {
        shift: s => amp * (0.5 + 0.5 * (0.65 * far(s) + 0.35 * near(s))),
        lip: s => 0.04 * r * top(s),
    };
}

/** How nearly square to a line's normal an edge must be for the line to run along it (45 degrees) rather than across it. */
const ALONG = Math.SQRT1_2;

/** How far from point (x, y) along (dx, dy) (unit), the normal of a line there, the area of `w` by `h` metres ends: Infinity
 *  from outside it, and to an edge the line runs into rather than along: the ground between them is a corner, not a strip (a
 *  cliff drawn on past the edge ran its face out along it there, prongs across the ground in front of the wall). */
function toEdge(x, y, dx, dy, w, h) {
    if (x < 0 || y < 0 || x > w || y > h) return Infinity;
    const tx = dx > ALONG ? (w - x) / dx : dx < -ALONG ? -x / dx : Infinity,
        ty = dy > ALONG ? (h - y) / dy : dy < -ALONG ? -y / dy : Infinity;
    return Math.min(tx, ty);
}

/**
 * For each point of `path`, how far the area's edge lies on its left and on its right (`toEdge` along the line's normal), and a
 * look-up by distance along the line: `at(s)` the point's `{ left, right }`. Without `bounds`, Infinity. `off`: 1 for a point
 * past the area's edge.
 */
function edgeGaps(path, bounds) {
    const n = path.length,
        along = new Float64Array(n),
        left = new Float64Array(n).fill(Infinity),
        right = new Float64Array(n).fill(Infinity),
        off = new Uint8Array(n);
    for (let k = 1; k < n; k++) along[k] = along[k - 1] + dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y);
    if (bounds)
        for (let k = 0; k < n; k++) {
            const a = path[Math.max(0, k - 1)],
                b = path[Math.min(n - 1, k + 1)];
            const dx = b.x - a.x,
                dy = b.y - a.y,
                l = dm.hypot(dx, dy) || 1;
            // (left of the way the line runs: its normal turned a quarter anticlockwise)
            left[k] = toEdge(path[k].x, path[k].y, -dy / l, dx / l, bounds.w, bounds.h);
            right[k] = toEdge(path[k].x, path[k].y, dy / l, -dx / l, bounds.w, bounds.h);
            off[k] = path[k].x < 0 || path[k].y < 0 || path[k].x > bounds.w || path[k].y > bounds.h ? 1 : 0;
        }
    const at = s => {
        let lo = 0,
            hi = n - 1;
        while (hi - lo > 1) {
            const m = (lo + hi) >> 1;
            if (along[m] <= s) lo = m;
            else hi = m;
        }
        return s - along[lo] < along[hi] - s ? lo : hi;
    };
    return { left, right, off, at };
}

/** `flags` (0 or 1 a point, STEP apart) eased over `metres` either way, so a cliff runs to the edge gradually. */
function smoothed(flags, points) {
    const out = new Float64Array(flags.length);
    for (let k = 0; k < flags.length; k++) {
        let m = 0;
        for (let q = Math.max(0, k - points); q <= Math.min(flags.length - 1, k + points); q++)
            m = Math.max(m, flags[q] * (1 - Math.abs(q - k) / (points + 1)));
        out[k] = ease(m);
    }
    return out;
}

/** Whether a back falling `height` over `fall` metres (eased) is too steep to walk: steeper than STEEP at its steepest. */
const steepBack = (height, fall) => 1.5 * Math.abs(height) > STEEP * fall;

/**
 * The change cliff `c` (`{ id, anchors, closed?, side?, width, height, falloff?, rough? }`) adds to the ground of `frame`
 * (sides.js): a Map from sample to metres, ascending, none 0, and on it `face`, the samples its face (the steep ground it
 * paints) may take, `bare`, those it never paints (its ends, rockWeight 0), and `rock`, those whose rock its ends thin out
 * (sample to rockWeight under 1). `bounds` (`{ w, h }`, the area's size
 * in metres): where it would leave a sliver against the area's edge, it runs on to the edge (EDGE_GAP).
 *
 * Its profile across the line, `u` metres in from it (below zero: on the other side): the line is the face's top; the face runs
 * down over faceRun outward from it. Open, on one side: the top `height` up to `width` from the line (or the falloff, when
 * longer), easing back to nothing over the falloff (backRun when it has none); a falloff shorter than the face is sheer, a
 * second face. Both sides: a ridge, eased (or sheer) at its outer edges on each side. Its ends ease in over endRun, at most
 * half its length, its face lying back as they do. Closed: the inside raised, rising inward over the falloff from the outline,
 * or with one shorter than the face, sheer, its face running out from the outline. With roughness, the face wanders in and out
 * along the line, its slope and the height of its top vary, seeded by its id. Every face rises from its foot as faceRise.
 */
export function cliffChange(frame, c, bounds = null) {
    const closed = !!c.closed,
        path = curveLine(c),
        H = c.height,
        f0 = faceRun(H),
        fall = c.falloff ?? (closed || oldCliff(c) ? 0 : backRun(H)),
        sheer = fall < f0,
        out = new Map(),
        face = new Set(),
        bare = new Set(),
        rock = new Map();
    const total = path.reduce((t, p, k) => (k ? t + dm.hypot(p.x - path[k - 1].x, p.y - path[k - 1].y) : 0), 0);
    const R = roughness(c, total),
        gaps = edgeGaps(path, bounds);
    const both = !closed && c.side === 'both',
        reach = closed ? 0 : sideReach(c.side ?? 'left', c.width),
        top = closed ? Infinity : Math.max(reach, sheer ? 0 : fall),
        // (left, the side raised: +1; for a closed outline the inside, its left when it runs anticlockwise)
        raised = closed ? (area(path) > 0 ? 1 : -1) : c.side === 'right' ? -1 : 1;
    // Where it runs to the edge, on its raised side (beyond its back, when that is steep) and in front of its face.
    const backGap = raised > 0 ? gaps.left : gaps.right,
        frontGap = raised > 0 ? gaps.right : gaps.left,
        backEnd = closed ? Infinity : sheer ? top + f0 : top,
        points = Math.round(2 / 0.25);
    const backRuns = smoothed(
            backGap.map(g => (!closed && (sheer || steepBack(H, fall)) && g - backEnd < EDGE_GAP ? 1 : 0)),
            points,
        ),
        // (both sides: the other side is a back too)
        frontRuns = smoothed(
            frontGap.map(g =>
                (closed ? false : both ? (sheer || steepBack(H, fall)) && g - backEnd < EDGE_GAP : g - f0 < EDGE_GAP) ? 1 : 0,
            ),
            points,
        );
    // (where it eases to and from the edge, no farther out than where it runs to it: a point there may have no edge beside it)
    const gapAt = (gap, g, from) => (gaps.off[g] ? 0 : Math.min(gap[g], from + EDGE_GAP));
    // (at its ends the face lies back, at most its height across)
    const fEnd = Math.max(f0, Math.abs(H)),
        far = (both ? Math.max(fEnd, fall) : Math.max(2 * f0, fEnd)) + EDGE_GAP + SPACING;
    const search = closed ? Math.max(fall, f0) + f0 + EDGE_GAP + SPACING : Math.max(backEnd, far) + EDGE_GAP + fall + SPACING;
    const inside = closed ? outlineInside(frame, path) : null,
        strip = stripReach(frame, path, search, closed);
    const along = closed ? Infinity : Math.min(total / 2, Math.max(f0, both ? ridgeEndRun(H) : endRun(H))),
        steepEnds = !closed && steepBack(H, along);
    // The weight (0 to 1) a back gives a sample `u` in from the line, its outer edge at `end`.
    const backWeight = (u, end) => (sheer ? faceRise(end + f0 - u, f0) : ease((end - u) / fall));
    // (`rw`: how much of its rock its ends leave it (rockWeight), 0 never painted)
    const set = (k, w, nearFace, rw = 1) => {
        const v = H * w;
        if (v) out.set(k, v);
        if (!(rw > 0)) bare.add(k);
        else {
            if (rw < 1) rock.set(k, rw);
            if (nearFace && v) face.add(k);
        }
    };
    for (const [k, { d, sign, s }] of strip) {
        const wa = closed ? 1 : ease(Math.min(s, total - s) / along),
            g = gaps.at(s),
            // (its roughness as low as its ends: a full height's would keep a low end's face steep, rock to its tip)
            shift = R.shift(s) * wa,
            lip = R.lip(s) * wa,
            // (steep ends are faces too)
            atEnd = steepEnds && Math.min(s, total - s) <= along + SPACING;
        const into = sign === 0 ? 0 : sign === raised ? 1 : -1,
            inner = closed ? inside.has(k) : into >= 0;
        let w;
        if (both) {
            // A ridge: a back each side, its edge on that side run to the area's edge where it leaves a sliver. Each side is a
            // face, sheer or eased: painted where it is steep, as a line cliff's face (only a sheer side was, so a ridge with a
            // short falloff had steep sides of grass).
            const run = sign >= 0 ? backRuns[g] : frontRuns[g],
                gap = gapAt(sign >= 0 ? backGap : frontGap, g, backEnd),
                end = top + moved(run, Math.max(0, gap + (sheer ? 0 : fall) - top));
            if (!(sheer || steepBack(H, fall))) {
                w = backWeight(d, end) * wa;
                set(k, w * (1 + lip), atEnd || (d >= end - fall - SPACING && d <= end + SPACING), rockWeight(wa, w / wa));
                continue;
            }
            // A steep side is a face, its foot where it was: rising from a toe at its foot (faceRise: eased from the ground, its
            // lowest sample sat a flat strip along the foot) and rounding over into the crest (shoulder); at its ends it lies
            // back as a line cliff's face does, the end a rounded nose, not a flat wedge.
            const r0 = sheer ? f0 : fall,
                r = Math.min(Math.max(r0, Math.abs(H)), r0 / dm.pow(Math.max(wa, 1e-3), 0.75)),
                edge = sheer ? end : end - fall,
                into = edge + r - d,
                // (its foot sample on the ground or a whole first sample up, never between: the foot moves out as its ends lower
                // it, so falls between samples there, and one a few centimetres up the toe was a second rock sample on the ground)
                p = faceRise(into < SPACING ? (into < SPACING / 2 ? 0 : SPACING) : into, r);
            // (rounded where it stands near its full height; low at its ends the sides stay even, as rounding steepened their
            // lower part past what the game's paths could walk round, 2 path warnings in the in-game scene's export)
            w = (p + (shoulder(p) - p) * ease((wa - 0.5) / 0.5)) * wa;
            set(k, w * (1 + lip), atEnd || (d >= edge - SPACING && d <= edge + r + SPACING), rockWeight(wa, p));
            continue;
        }
        // (in front: the whole face moved out past the area's edge where it would leave a sliver there)
        const u = inner ? d : -d,
            uo = u + moved(frontRuns[g], gapAt(frontGap, g, f0) + f0),
            // (from its top edge, `shift` out from the line; its foot stays a face's run out)
            uf = uo + shift,
            crest = 1 + lip * ease(1 - Math.max(0, uf) / Math.max(2, f0));
        // (its face lies back as its ends ease it lower, so a low end is a grass slope, not a rock face; a face lying back faster
        // left a blunt steep tip the game's tile search winds round)
        const f = closed ? f0 : Math.min(fEnd, f0 / dm.pow(Math.max(wa, 1e-3), 0.75));
        let wf = faceRise(uo + f, f - shift) * crest;
        if (closed) {
            // A plateau eased up from its outline, or sheer with its face outward.
            if (!sheer) wf = ease(uf / fall) * (1 + lip * ease(1 - Math.max(0, uf) / Math.max(2, fall)));
            set(k, wf, Math.abs(uf) <= Math.max(fall, f0) + SPACING);
            continue;
        }
        const end = top + moved(backRuns[g], Math.max(0, gapAt(backGap, g, backEnd) + (sheer ? 0 : fall) - top)),
            wb = u <= 0 ? 1 : backWeight(u, end);
        w = wf * wb * wa;
        set(k, w, atEnd || uf <= SPACING || (sheer && Math.abs(u - end) <= f0 + SPACING), closed ? 1 : rockWeight(wa, wf));
    }
    // (inside a plateau, past its edge's reach: all of it)
    if (closed) for (const k of inside.keys()) if (!strip.has(k)) set(k, 1 + 0, false);
    if (out.size > CLIFF_SAMPLES_MAX) throw new Error('the cliff is too large: draw it in smaller pieces');
    const sorted = new Map([...out].sort((p, q) => p[0] - q[0]));
    sorted.face = face;
    sorted.bare = bare;
    sorted.rock = rock;
    return sorted;
}

/** `t` of `x`, none when `t` is 0. */
const moved = (t, x) => (t > 0 ? t * x : 0);

/** Twice the signed area `path` (closed) goes round: above zero anticlockwise (x east, y north). */
function area(path) {
    let a = 0;
    for (let k = 0; k + 1 < path.length; k++) a += path[k].x * path[k + 1].y - path[k + 1].x * path[k].y;
    return a;
}

/** A height `below` with a cliff's change `add` on it, as the area keeps heights. */
export const cliffHeight = (below, add) => Math.fround(below + add);

/**
 * The heights cliff `curve` lays over the ground as it is now (the area's, and the band's past its edge), as roads.js
 * roadLevelPlan's: for each grid, `{ band, grid, keys, value(q, now) }`, `value` the height it makes of key `q` over ground
 * `now`. The stack (stack.js) lays them.
 */
export function cliffPlan(area, curve) {
    return grids(area, curve).map(({ grid, origin, keep }) => {
        const add = cliffChange({ x0: -origin, y0: -origin, nx: grid.nx, ny: grid.ny }, curve, boundsOf(area)),
            keys = [...add.keys()].filter(keep);
        return { band: grid !== area, grid, keys, value: (q, now) => cliffHeight(now, add.get(keys[q])) };
    });
}

/**
 * Paints cliff `curve`'s face (one of area.curves, its heights laid): the ground its change made steeper than STEEP, with its
 * texture or mix, made its own. `take(k)` and `takeBand(k)`, `band`: as roads.js paintRoad's, which hands a cliff here. Returns
 * `{ rect, band }`.
 */
export function paintCliff(area, curve, { take = () => true, takeBand = () => true, band = true } = {}) {
    let pick;
    if (curve.mix) {
        const plan = mixPlan(
            curve.mix,
            curve.mix.textures.map(t => area.materialIndex(t.id)),
        );
        pick = (x, y) => {
            const { ci, cj } = patchAt(x, y, plan.patch, plan.seed);
            return plan.indices[patchChoice(plan, ci, cj).k];
        };
    } else {
        const m = area.materialIndex(curve.texture);
        pick = () => m;
    }
    const out = { rect: null, band: false };
    for (const G of grids(area, curve)) {
        const { grid, origin, keep } = G;
        if (grid !== area && !band) continue;
        const ok = grid === area ? take : takeBand,
            add = cliffChange({ x0: -origin, y0: -origin, nx: grid.nx, ny: grid.ny }, curve, boundsOf(area)),
            face = steepFace(grid, add, k => keep(k) && ok(k));
        const rect = layLayer(area, G.paint, curve, face, (n, now) => {
            const k = face[n],
                i = k % grid.nx,
                p = pick(i * SPACING - origin, ((k - i) / grid.nx) * SPACING - origin),
                rw = add.rock.get(k) ?? 1;
            if (rw >= 1) return p;
            // (where its ends thin its rock out, blended into the ground's paint)
            const [m, b] = paintOver(now % 256, Math.floor(now / 256), p, rw, false);
            return m + 256 * b;
        });
        if (grid === area) out.rect = rect;
        else out.band = !!rect;
    }
    return out;
}

/** The area's size in metres, for cliffChange's `bounds`. */
const boundsOf = area => ({ w: (area.nx - 1) * SPACING, h: (area.ny - 1) * SPACING });

/** The samples of `grid` (ascending, each `keep`) at the corners of every cell by cliff change `add`'s face (`add.face`) that it
 *  made steeper than STEEP, along a side or a diagonal: every corner, so no triangle of the face takes the ground's paint at one
 *  corner (a wedge of grass down a stepped face), but those of its low ends (`add.bare`). */
function steepFace(grid, add, keep) {
    const nx = grid.nx,
        ny = grid.ny,
        h = grid.heights,
        cells = new Set(),
        face = new Set();
    for (const k of add.face) {
        const i = k % nx,
            j = (k - i) / nx;
        for (let b = j - 1; b <= j; b++)
            for (let a = i - 1; a <= i; a++) if (a >= 0 && b >= 0 && a < nx - 1 && b < ny - 1) cells.add(b * nx + a);
    }
    const most = STEEP * SPACING;
    for (const c of cells) {
        const q = [c, c + 1, c + nx, c + nx + 1];
        if (!q.some(k => add.has(k))) continue;
        const [p0, p1, p2, p3] = q.map(k => h[k]);
        const rise = Math.max(
            Math.abs(p0 - p1),
            Math.abs(p2 - p3),
            Math.abs(p0 - p2),
            Math.abs(p1 - p3),
            Math.abs(p0 - p3) / Math.SQRT2,
            Math.abs(p1 - p2) / Math.SQRT2,
        );
        if (rise > most) for (const k of q) if (!add.bare.has(k)) face.add(k);
    }
    return [...face].filter(keep).sort((p, q) => p - q);
}

/** The record of cliff `cmd` (checkCliff's, its anchors `anchors`) as curve `id`, its heights and paint not laid yet. */
export function cliffRecord(cmd, anchors, id) {
    const curve = { id, featureKind: 'cliff', anchors, height: cmd.height };
    if (cmd.closed) curve.closed = true;
    else Object.assign(curve, { side: cmd.side ?? 'left', width: cmd.width });
    if (cmd.falloff != null) curve.falloff = cmd.falloff;
    curve.rough = cmd.rough ?? ROUGH;
    if (cmd.mix) curve.mix = cmd.mix;
    else if (cmd.texture != null) curve.texture = cmd.texture;
    if (curve.mix || curve.texture != null) curve.runs = [];
    return curve;
}

/** Whether `c` is a cliff record an area of `samples` samples (and its band of `bandSamples`) can keep, as a saved area holds it. */
export function validCliff(c, samples, bandSamples = 0) {
    if (c?.featureKind !== 'cliff' || !Number.isInteger(c.id) || c.id < 1) return false;
    try {
        checkSections(checkAnchors(c.anchors), 'cliff');
    } catch {
        return false;
    }
    if (c.closed !== undefined && c.closed !== true) return false;
    if (c.closed ? c.anchors.length < OUTLINE_MIN : !(SIDES.includes(c.side) && finite(c.width) && c.width > 0)) return false;
    if (!finite(c.height) || (c.falloff !== undefined && !(finite(c.falloff) && c.falloff >= 0))) return false;
    if (c.rough !== undefined && !(finite(c.rough) && c.rough >= 0 && c.rough <= 1)) return false;
    const painted = typeof c.texture === 'string' || Array.isArray(c.mix?.textures);
    if (painted ? !validRuns(c.runs, samples) : c.runs !== undefined) return false;
    if (c.bandRuns !== undefined && !validRuns(c.bandRuns, bandSamples)) return false;
    return validHeights(c.heights, samples) && validHeights(c.bandHeights, bandSamples);
}
