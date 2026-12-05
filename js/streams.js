// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's streams: a bed cut into the ground along a curve, dry or holding water at one level. Ported from ajh-finux's
// spline work (authoring-generation.js), re-expressed for the `curve` command (commands.js), which cuts it in the stack of
// curves' heights (stack.js): over the ground beneath it, under the roads drawn over it since.
//
// The bed is parabolic across: `depth` at the curve, nothing at the banks, `width` apart. A dry bed is cut that far below the
// ground at each sample; a stream with a `level` is cut that far below the level, as a canal is, and filled to it. Either way
// the ground only goes down. Above its water, a wet stream's banks slope up to the ground (BANK_SLOPE) beyond its width
// rather than standing as walls the height of the cut. The water is the area's own bodies (Area.flood), each held to a rectangle
// within one tile, so it can't run outside the bed; a road levelled across it above the water stops it as a bank does, and one
// below it (a road with `ford` dips so) is a ford, under water within the bed. A stream that would spill, reach the area's edge with water, cross another
// stream or a chasm, or change other water is refused, not guessed at: no flow downhill, junctions or water between areas.
//
// A stream owns the samples it cut: each of its `bed` is [sample, height beneath it, height it cut to], and a fourth 0 once the
// builder changed that sample's height (releaseStreams). Changing or removing a stream puts back the heights it still owns and
// takes its water away; a sample the builder changed stays as they left it, and a new bed over one is refused.
//
// Its bed may be painted too (none by default), dry or wet: a `texture` or a `mix` over its whole width, its edge soft over
// `fade` metres, laid and owned as a road's paint is (roads.js paintRoad, its `runs`): changing or removing the stream puts back
// the paint it still shows, and paint laid over it by any tool is the builder's from then on.

import { MAX_RISE, SPACING, TILE } from './area.js';
import { checkAnchors, curvePath, pathLength, validRuns, roadLevelAt, curveProfile, curveName, curveNoun } from './roads.js';
import { checkSections, profileReach, widest, gentlest } from './sections.js';

/** How far a step's lip stands over the higher water, so it holds that water (m). */
const SILL = 0.02;
/** A stream's width and depth (m), at least and at most. */
export const STREAM_WIDTH_MIN = 1.25;
export const STREAM_WIDTH_MAX = 30;
export const STREAM_DEPTH_MIN = 0.25;
export const STREAM_DEPTH_MAX = 10;
/** The most samples one stream cuts, and bodies of water it makes. */
export const STREAM_SAMPLES_MAX = 12000;
export const STREAM_BODIES_MAX = 128;
/** Samples a side of the rectangle a stream's body of water is held to: a tile's. (A function: area.js imports this file.) */
const patch = () => Math.round(TILE / SPACING);
/** The most a stream with water cuts below the ground, past its depth (m). */
const CUT_BELOW_MAX = 10;
/** How steep a wet stream's banks rise from its water to the ground beside it: metres up a metre out (45 degrees). */
export const BANK_SLOPE = 1;
/** The most work (samples times segments' reach) finding a footprint, and (bodies times samples) checking the area's water. */
const FOOTPRINT_WORK_MAX = 4e6;
export const FLOOD_WORK_MAX = 64e6;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/** How deep the bed is `d` metres from the curve, a stream `width` wide and `depth` deep: parabolic, nothing at the banks. */
export function bedDepth(d, width, depth) {
    const r = width / 2;
    return depth * Math.max(0, 1 - (d / r) ** 2);
}

/** A little under the walk limit, so a bank eased to it stays walkable once its heights are rounded. (A function: area.js
 *  imports this file.) */
const walkRise = () => MAX_RISE - 0.01;

/**
 * Eases dry bed `bed` (cutStream's, written into `ground`; `cut`: how deep each sample was cut) so it leaves no ground
 * unwalkable that was walkable: on a hillside its uphill bank, the hill's slope and the bed's own added together, passed the
 * walk limit in a thin line along the bank, which the editor shows red. A sample is raised (cut less, never above the ground
 * it was) until no neighbour rises over the limit from it, or over the bed's own step between the two where the stream
 * chosen is that steep anyway (a narrow, deep ditch is as steep as on flat ground). Only streams with `walk` (drawn or
 * changed since it came in): an older stream's bed stays as it was cut.
 */
function walkableBed(ground, bed, cut) {
    const h = ground.heights,
        n = ground.nx,
        ny = ground.ny,
        under = new Map(bed.map(e => [e[0], e[1]])),
        limit = walkRise();
    for (let round = 0; round < 64; round++) {
        let moved = false;
        for (const e of bed) {
            const k = e[0],
                i = k % n,
                j = (k - i) / n;
            let low = h[k];
            for (const q of [i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, j > 0 ? k - n : -1, j < ny - 1 ? k + n : -1]) {
                if (q < 0) continue;
                const step = Math.max(limit, Math.abs(cut.get(k) - (cut.get(q) ?? 0)));
                if (h[q] - step > low) low = h[q] - step;
            }
            const to = Math.fround(Math.min(under.get(k), low));
            if (to > h[k]) {
                h[k] = to;
                e[2] = to;
                moved = true;
            }
        }
        if (!moved) break;
    }
}

/** The stream's curves of `area`. */
const streamsOf = area => area.curves.filter(c => c.featureKind === 'stream');

/** The samples of `area` within `width / 2` of `path`, each with its distance from it (m): a Map, ascending. */
export function streamFootprint(area, path, width) {
    const r = width / 2,
        n = area.nx,
        dist = new Map();
    let work = 0;
    const seg = (a, b) => {
        const i0 = Math.max(0, Math.ceil((Math.min(a.x, b.x) - r) / SPACING)),
            i1 = Math.min(area.nx - 1, Math.floor((Math.max(a.x, b.x) + r) / SPACING));
        const j0 = Math.max(0, Math.ceil((Math.min(a.y, b.y) - r) / SPACING)),
            j1 = Math.min(area.ny - 1, Math.floor((Math.max(a.y, b.y) + r) / SPACING));
        work += Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
        if (work > FOOTPRINT_WORK_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
        const dx = b.x - a.x,
            dy = b.y - a.y,
            len = dx * dx + dy * dy;
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const x = i * SPACING,
                    y = j * SPACING;
                const t = len > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
                const d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
                const k = j * n + i;
                if (d <= r && !(dist.get(k) <= d)) dist.set(k, d);
            }
        if (dist.size > STREAM_SAMPLES_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
    };
    for (let k = 0; k + 1 < path.length; k++) seg(path[k], path[k + 1]);
    return new Map([...dist].sort((a, b) => a[0] - b[0]));
}

/** Refuses stream `spec` (`{ anchors, width, depth, level? }`, its anchors' sections too) when it can't be a stream at all,
 *  changing nothing: indoors, too wide, narrow, deep or shallow, its level no height, or its curve no length. Returns its
 *  anchors. */
export function checkStream(area, spec) {
    if (area.enclosed()) throw new Error('streams are cut outdoors, not in a cave or interior');
    const anchors = checkAnchors(spec.anchors);
    checkSections(anchors, 'stream');
    if (!(spec.width >= STREAM_WIDTH_MIN && spec.width <= STREAM_WIDTH_MAX))
        throw new Error(`a stream is ${STREAM_WIDTH_MIN} to ${STREAM_WIDTH_MAX} m wide`);
    if (!(spec.depth >= STREAM_DEPTH_MIN && spec.depth <= STREAM_DEPTH_MAX))
        throw new Error(`a stream is ${STREAM_DEPTH_MIN} to ${STREAM_DEPTH_MAX} m deep`);
    if (spec.level != null && !(finite(spec.level) && Math.abs(spec.level) <= 1000))
        throw new Error("a stream's water level is a height in metres");
    if (spec.level == null && anchors.some(p => p.section?.level != null))
        throw new Error("a dry stream's sections hold no water: give the stream a water level first");
    if (!(pathLength(curvePath(anchors)) > 0)) throw new Error('a stream runs between two different points');
    return anchors;
}

/** Whether stream `s` steps: a section of it holds its water at a level of its own, so it falls from one to the next. */
export const stepped = s => s.level != null && s.anchors.some(p => p.section?.level != null && p.section.level !== Math.fround(s.level));

/**
 * The water level of stepped stream `s` at each sample of `grid` asked: its section's where the line is nearest the sample.
 * A function of the sample, remembering what it found. (`path`, `prof`: the stream's, when known.)
 */
export function levelsOf(grid, s, path = curvePath(s.anchors), prof = curveProfile(s)) {
    const along = [0];
    for (let k = 1; k < path.length; k++) along.push(along[k - 1] + Math.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
    const seen = new Map();
    return k => {
        let v = seen.get(k);
        if (v !== undefined) return v;
        const x = (k % grid.nx) * SPACING,
            y = Math.floor(k / grid.nx) * SPACING;
        let best = Infinity,
            at = 0;
        for (let q = 0; q + 1 < path.length; q++) {
            const a = path[q],
                dx = path[q + 1].x - a.x,
                dy = path[q + 1].y - a.y,
                len = dx * dx + dy * dy,
                t = len > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0,
                d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
            if (d < best) {
                best = d;
                at = along[q] + t * (along[q + 1] - along[q]);
            }
        }
        v = Math.fround(prof.at(at).level);
        seen.set(k, v);
        return v;
    };
}

/** The most metres from its line stream `s` cuts: half its widest, and with water its gentlest banks' furthest reach. */
export const streamReach = s => widest(s) / 2 + (s.level != null ? (CUT_BELOW_MAX + STREAM_DEPTH_MAX) / gentlest(s, BANK_SLOPE) : 0);

/**
 * The samples within `extra` metres past the edge of stream `s` along `path` (`prof`: its sections, curveProfile's, or null),
 * ascending: a Map, sample to `{ d, r, depth, bank }`, its distance from the line, and the half width, depth and bank slope
 * there.
 */
function footOf(ground, path, s, prof, extra) {
    const out = new Map();
    if (!prof) {
        const r = s.width / 2;
        for (const [k, d] of streamFootprint(ground, path, s.width + 2 * extra)) out.set(k, { d, r, depth: s.depth, bank: BANK_SLOPE });
        return out;
    }
    const f = profileReach(ground, path, prof, extra, 0, work => {
        if (work > FOOTPRINT_WORK_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
    });
    if (f.keys.length > STREAM_SAMPLES_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
    for (let n = 0; n < f.keys.length; n++) {
        const v = prof.at(f.s[n]);
        out.set(f.keys[n], { d: f.d[n], r: f.r[n], depth: v.depth, bank: v.bank });
    }
    return out;
}

/**
 * Cuts stream `s` (its `anchors`, `width`, `depth` and `level`; checkStream's) into `ground` (an area, or a copy of one: its
 * `heights` written), over the ground as it is, and returns its `bed` ([sample, height before, height cut to], ascending).
 * `take(k)`: whether it may cut sample `k` (else it leaves it). `released`: samples of its old bed the builder changed by hand,
 * refused when `strict` (a stream drawn or changed), else left. `others`: the other streams' samples, sample to id. `old`: its
 * old bed's samples, where a stream cut again (not `strict`) isn't checked again. Throws when it can't be cut.
 */
export function cutStream(ground, s, { take = () => true, released = new Set(), others = new Map(), old = new Set(), strict = true } = {}) {
    const wet = s.level != null,
        level = wet ? Math.fround(s.level) : null,
        path = curvePath(s.anchors),
        prof = curveProfile(s);
    const foot = footOf(ground, path, s, prof, 0);
    if (!foot.size) throw new Error('the stream lies outside the area');
    // (a stepped stream's level is its section's; where the ground stands over that water, down a fall's face, it cuts a
    // groove as a dry bed does rather than a canyon down to the water)
    const step = stepped(s),
        levelAt = step ? levelsOf(ground, s, path, prof) : () => level,
        face = (k, v, under) => step && under > levelAt(k) + v.depth;
    const bed = [];
    /** Whether it cuts sample `k` (`what`: its bed's or its banks'), refusing one it can't. */
    const cuts = (k, what) => {
        if (released.has(k)) {
            if (strict)
                throw new Error(`the stream's new ${what} over ground changed by hand since: move it away, or remove it and draw it again`);
            return false;
        }
        if (!take(k)) return false;
        if (!strict && old.has(k)) return true;
        if (ground.chasm?.[k]) throw new Error('the stream crosses a chasm: take it round');
        if (others.has(k))
            throw new Error(
                what === 'bed lies'
                    ? `the stream crosses stream ${others.get(k)}: end it short of the other (they don't join)`
                    : `the stream's banks meet stream ${others.get(k)}: keep them further apart (they don't join)`,
            );
        return true;
    };
    const cut = new Map();
    for (const [k, v] of foot) {
        if (!cuts(k, 'bed lies')) continue;
        const under = ground.heights[k],
            owned = Math.fround(Math.min(under, (wet && !face(k, v, under) ? levelAt(k) : under) - bedDepth(v.d, 2 * v.r, v.depth)));
        bed.push([k, under, owned]);
        cut.set(k, under - owned);
        ground.heights[k] = owned;
    }
    if (!wet && s.walk) walkableBed(ground, bed, cut);
    // A wet stream's banks: past its width, the ground over the water slopes down to it instead of standing as a wall.
    if (wet) {
        // (sections' banks differ: the gentlest reaches furthest)
        const slope = prof ? prof.bankMin : BANK_SLOPE,
            most = (CUT_BELOW_MAX + STREAM_DEPTH_MAX) / slope;
        // (as far out as the slope takes to meet the ground: a bank rising to ground that rises too reaches further)
        let reach = Math.min(most, Math.max(0, ...bed.map(e => (face(e[0], foot.get(e[0]), e[1]) ? 0 : e[1] - levelAt(e[0])))) / slope),
            wide = new Map();
        for (let round = 0; reach > 0 && round < 8; round++) {
            wide = footOf(ground, path, s, prof, reach);
            let short = 0;
            for (const [k, v] of wide)
                if (v.d > v.r + reach - SPACING && !face(k, v, ground.heights[k]))
                    short = Math.max(short, ground.heights[k] - (levelAt(k) + (v.d - v.r) * v.bank));
            if (!(short > 0) || reach >= most) break;
            reach = Math.min(most, reach + short / slope + SPACING);
        }
        if (reach > 0)
            for (const [k, v] of wide) {
                if (foot.has(k)) continue;
                const under = ground.heights[k],
                    owned = Math.fround(levelAt(k) + (v.d - v.r) * v.bank);
                if (!(owned < under) || face(k, v, under) || !cuts(k, 'banks lie')) continue;
                bed.push([k, under, owned]);
                ground.heights[k] = owned;
            }
        if (step) sills(ground, bed, levelAt);
        if (bed.some(e => e[1] - e[2] > STREAM_DEPTH_MAX + CUT_BELOW_MAX))
            throw new Error("the stream's level is far below the ground: it would cut a canyon, raise it");
    }
    return bed.sort((a, b) => a[0] - b[0]);
}

/** Where stepped stream's water at one level meets its bed at a lower one, that bed rises a little over the higher water (never
 *  over the ground it was), the lip it falls over, so each level's water stays its own. */
function sills(ground, bed, levelAt) {
    const n = ground.nx,
        h = ground.heights,
        at = new Map(bed.map(e => [e[0], e]));
    for (const e of bed) {
        const k = e[0],
            top = levelAt(k);
        if (!(h[k] < top)) continue;
        for (const m of [k - 1, k + 1, k - n, k + n]) {
            const f = at.get(m);
            if (!f || !(levelAt(m) < top)) continue;
            const to = Math.fround(Math.min(f[1], top + SILL));
            if (to > h[m]) h[m] = f[2] = to;
        }
    }
}

/**
 * The bodies of water stream `s` (a record: its `level` and `bed`) holds over `ground` as it is: its water over every sample of
 * its bed and banks below its level, a road over it included (a ford); a road above it, as a bank does, stops it. None when dry.
 * Throws when the water would reach the area's edge or run out of its bed (`roadAt(k)`: the curve whose heights show at `k`, a
 * levelled road or a cliff, named in the message and as the error's `curve`).
 */
export function streamBodies(ground, s, roadAt = () => null) {
    if (s.level == null) return [];
    const n = ground.nx,
        levelAt = stepped(s) ? levelsOf(ground, s) : () => s.level,
        keys = new Set(s.bed.map(e => e[0])),
        below = new Set([...keys].filter(k => ground.heights[k] < levelAt(k)));
    for (const k of below) {
        const level = levelAt(k);
        const i = k % n,
            j = (k / n) | 0;
        if (i === 0 || j === 0 || i === n - 1 || j === ground.ny - 1)
            throw new Error("the stream's water reaches the area's edge: keep it dry there, or end it sooner");
        for (const m of [k - 1, k + 1, k - n, k + n]) {
            if (!(ground.heights[m] < level)) continue;
            if (keys.has(m)) {
                if (levelAt(m) < level)
                    throw new Error(
                        `stream ${s.id}'s water runs over its step where the ground is lower than the water above it: raise the lower section's level, or move its point`,
                    );
                continue;
            }
            const by = roadAt(m) ?? roadAt(k);
            if (by) {
                const road = curveNoun(by) === 'road',
                    e = new Error(
                        `${curveName(by)} lies below stream ${s.id}'s water where they meet, and the water would run out along ${road ? 'the road' : 'it'}: lower the water, or ${road ? 'take the road across where the ground is higher' : `raise the ${curveNoun(by)} there, or move it`}`,
                    );
                e.curve = by;
                throw e;
            }
            throw new Error("the stream's water would spill out of its bed: lower its level, or keep it dry");
        }
    }
    const levels = [...new Set([...below].map(levelAt))].sort((a, b) => b - a),
        bodies = levels.flatMap(l => patches(ground, new Set([...below].filter(k => levelAt(k) === l)), l));
    if (bodies.length > STREAM_BODIES_MAX) throw new Error('the stream needs too many pieces of water: draw it in shorter pieces');
    return bodies;
}

/** The bodies holding water `level` over samples `below` (each under it): one for each 4-connected piece within a tile, held
 *  to the piece's rectangle, so it floods that piece and no more. In sample order, so the same stream makes the same bodies. */
function patches(area, below, level) {
    const n = area.nx,
        seen = new Set(),
        out = [];
    const p = patch(),
        tile = k => `${Math.floor((k % n) / p)},${Math.floor(Math.floor(k / n) / p)}`;
    for (const k of [...below].sort((a, b) => a - b)) {
        if (seen.has(k)) continue;
        const t = tile(k),
            stack = [k];
        let i0 = Infinity,
            j0 = Infinity,
            i1 = -1,
            j1 = -1;
        seen.add(k);
        while (stack.length) {
            const m = stack.pop(),
                i = m % n,
                j = (m / n) | 0;
            i0 = Math.min(i0, i);
            i1 = Math.max(i1, i);
            j0 = Math.min(j0, j);
            j1 = Math.max(j1, j);
            const next = [i > 0 && m - 1, i < n - 1 && m + 1, j > 0 && m - n, j < area.ny - 1 && m + n];
            for (const q of next)
                if (q !== false && below.has(q) && !seen.has(q) && tile(q) === t) {
                    seen.add(q);
                    stack.push(q);
                }
        }
        out.push({ i: k % n, j: (k / n) | 0, level, bounds: [i0, j0, i1, j1] });
    }
    return out;
}

/** The samples of each stream whose height has changed from what the stream cut it to are the builder's now, for good (even
 *  if a later edit puts the same height back): marked so (a fourth 0). After every edit that isn't a stream's. Whether any
 *  was. */
export function releaseStreams(area) {
    let any = false;
    for (const c of area.curves) {
        if (c.featureKind !== 'stream') continue;
        // (a levelled road drawn over the bed lies on it, as roads lie on roads: not the builder's change)
        for (const e of c.bed)
            if (e[3] !== 0 && area.heights[e[0]] !== e[2] && !roadLevelAt(area, e[0])) {
                e[3] = 0;
                any = true;
            }
    }
    return any;
}

/** Whether body `body` of the area's water is a stream's (its level is the stream's to change). */
export const streamWater = (area, body) => !!body && streamsOf(area).some(c => c.water.includes(body.id));

/** Whether `c` is a stream record an area of `samples` samples can keep (as a saved area holds it). */
export function validStream(c, samples) {
    if (c?.featureKind !== 'stream' || !Number.isInteger(c.id) || c.id < 1) return false;
    try {
        checkSections(checkAnchors(c.anchors), 'stream');
    } catch {
        return false;
    }
    if (!(c.width >= STREAM_WIDTH_MIN && c.width <= STREAM_WIDTH_MAX && c.depth >= STREAM_DEPTH_MIN && c.depth <= STREAM_DEPTH_MAX))
        return false;
    if (c.level !== undefined && !finite(c.level)) return false;
    if (!Array.isArray(c.water) || !c.water.every(Number.isInteger)) return false;
    if (!Array.isArray(c.bed) || c.bed.length > STREAM_SAMPLES_MAX) return false;
    const painted = typeof c.texture === 'string' || Array.isArray(c.mix?.textures);
    if (painted ? !validRuns(c.runs, samples) : c.runs !== undefined) return false;
    if (c.fade !== undefined && !(finite(c.fade) && c.fade >= 0)) return false;
    if (c.walk !== undefined && c.walk !== true) return false;
    let last = -1;
    for (const e of c.bed) {
        if (!Array.isArray(e) || !Number.isInteger(e[0]) || e[0] <= last || e[0] >= samples) return false;
        if (!finite(e[1]) || !finite(e[2]) || (e.length === 4 ? e[3] !== 0 : e.length !== 3)) return false;
        last = e[0];
    }
    return true;
}
