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
import { checkShape, validShape, shapeReach, shapeBed, shapePath, coastBandOf, coastBanksOf, frameBandOf } from './lakes.js';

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
/** The most bodies of water a coast's sea past the area's edge makes (one each band tile it reaches, at most). */
const SEA_BODIES_MAX = 1024;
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
    if (area.enclosed()) throw new Error(`${spec.shape ?? 'stream'}s are cut outdoors, not in a cave or interior`);
    const anchors = checkAnchors(spec.anchors);
    if (spec.shape != null) {
        if (anchors.some(p => p.section !== undefined)) throw new Error(`a ${spec.shape} has no sections`);
        checkShape({ ...spec, anchors });
        if (spec.level != null && !(finite(spec.level) && Math.abs(spec.level) <= 1000))
            throw new Error(`a ${spec.shape}'s water level is a height in metres`);
        if (!(pathLength(shapePath({ ...spec, anchors })) > 0)) throw new Error(`a ${spec.shape} runs between two different points`);
        return anchors;
    }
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
export const streamReach = s =>
    (s.shape ? shapeReach(s) : widest(s) / 2) + (s.level != null ? (CUT_BELOW_MAX + STREAM_DEPTH_MAX) / gentlest(s, BANK_SLOPE) : 0);

/** The line stream `s` is drawn along: a lake's outline, closed (lakes.js), else its curve. */
export const bedPath = s => (s.shape ? shapePath(s) : curvePath(s.anchors));

/**
 * Stream `s`'s bed over `ground`: `{ depth, past(extra), slope }`, `depth` a Map (ascending) from each sample it cuts to how
 * deep, `past` the samples within `extra` metres beyond its edge, a Map to `{ e, bank }` (how far past, the bank's slope
 * there), and `slope` its gentlest bank. A lake or a coast's from lakes.js.
 */
function bedOf(ground, s) {
    if (s.shape) {
        const b = shapeBed(ground, s, STREAM_SAMPLES_MAX);
        return {
            depth: b.depth,
            band: () => coastBandOf(ground, s),
            banks: () => coastBanksOf(ground, s),
            at: () => null,
            slope: BANK_SLOPE,
            past: extra => new Map([...b.past(extra)].map(([k, e]) => [k, { e, bank: BANK_SLOPE }])),
        };
    }
    const path = curvePath(s.anchors),
        prof = curveProfile(s),
        foot = footOf(ground, path, s, prof, 0),
        depth = new Map();
    for (const [k, v] of foot) depth.set(k, bedDepth(v.d, 2 * v.r, v.depth));
    return {
        depth,
        path,
        prof,
        at: k => foot.get(k),
        slope: prof ? prof.bankMin : BANK_SLOPE,
        past: extra =>
            new Map([...footOf(ground, path, s, prof, extra)].map(([k, v]) => [k, { e: v.d - v.r, bank: v.bank, depth: v.depth }])),
    };
}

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
export function cutStream(
    ground,
    s,
    { take = () => true, takeBand = () => true, released = new Set(), others = new Map(), old = new Set(), strict = true } = {},
) {
    const wet = s.level != null,
        level = wet ? Math.fround(s.level) : null,
        noun = s.shape ?? 'stream',
        shaped = bedOf(ground, s),
        foot = shaped.depth;
    if (!foot.size) throw new Error(`the ${noun} lies outside the area`);
    // (a stepped stream's level is its section's; where the ground stands over that water, down a fall's face, it cuts a
    // groove as a dry bed does rather than a canyon down to the water)
    const step = stepped(s),
        levelAt = step ? levelsOf(ground, s, shaped.path, shaped.prof) : () => level,
        face = (k, v, under) => step && under > levelAt(k) + v.depth;
    const bed = [];
    // (on a canvas made from its area, a coast's sea past that area's old edge is the band's there, worked out from the coast as
    // it is now: lakes.js frameBandOf)
    const framed = s.frame && !ground.band ? frameBandOf(ground, s) : null,
        past = framed ? framed.outside : () => false;
    /** Whether it cuts sample `k` (`what`: its bed's or its banks'), refusing one it can't. */
    const cuts = (k, what) => {
        if (released.has(k)) {
            // (past the old edge, as in the band: ground changed by hand stays theirs, and the coast is cut round it)
            if (strict && !past(k))
                throw new Error(
                    `the ${noun}'s new ${what} over ground changed by hand since: move it away, or remove it and draw it again`,
                );
            return false;
        }
        if (!take(k)) return false;
        if (!strict && old.has(k)) return true;
        if (ground.chasm?.[k]) throw new Error(`the ${noun} crosses a chasm: take it round`);
        if (others.has(k))
            throw new Error(
                what === 'bed lies'
                    ? `the ${noun} crosses ${others.get(k)}: keep it short of the other (they don't join)`
                    : `the ${noun}'s banks meet ${others.get(k)}: keep them further apart (they don't join)`,
            );
        return true;
    };
    const cut = new Map();
    for (const [k, want] of foot) {
        if (past(k) || !cuts(k, 'bed lies')) continue;
        const under = ground.heights[k],
            owned = Math.fround(Math.min(under, (wet && !face(k, shaped.at(k), under) ? levelAt(k) : under) - want));
        bed.push([k, under, owned]);
        cut.set(k, under - owned);
        ground.heights[k] = owned;
    }
    // (there, its sea bed and, with water, its banks: less than nothing below the water)
    const carried = new Set();
    if (framed)
        for (const [m, sign] of [
            [framed.bed, 1],
            [wet ? framed.banks : new Map(), -BANK_SLOPE],
        ])
            for (const [k, v] of m) {
                if (carried.has(k) || !cuts(k, 'bed lies')) continue;
                const want = v * sign,
                    under = ground.heights[k],
                    owned = Math.fround(Math.round(Math.min(under, (wet ? level : under) - want) * 100) / 100);
                if (!(owned < under)) continue;
                carried.add(k);
                bed.push([k, under, owned]);
                ground.heights[k] = owned;
            }
    if (!wet && s.walk) walkableBed(ground, bed, cut);
    // A wet stream's banks: past its width, the ground over the water slopes down to it instead of standing as a wall.
    if (wet) {
        // (sections' banks differ: the gentlest reaches furthest)
        const slope = shaped.slope,
            most = (CUT_BELOW_MAX + STREAM_DEPTH_MAX) / slope;
        // (as far out as the slope takes to meet the ground: a bank rising to ground that rises too reaches further)
        // (a loop, not a spread: a canvas's coast holds more samples than a call takes arguments)
        let high = 0;
        for (const e of bed) if (!face(e[0], shaped.at(e[0]), e[1])) high = Math.max(high, e[1] - levelAt(e[0]));
        let reach = Math.min(most, high / slope),
            wide = new Map();
        for (let round = 0; reach > 0 && round < 8; round++) {
            wide = shaped.past(reach);
            let short = 0;
            for (const [k, v] of wide)
                if (v.e > reach - SPACING && !past(k) && !face(k, v, ground.heights[k]))
                    short = Math.max(short, ground.heights[k] - (levelAt(k) + v.e * v.bank));
            if (!(short > 0) || reach >= most) break;
            reach = Math.min(most, reach + short / slope + SPACING);
        }
        if (reach > 0)
            for (const [k, v] of wide) {
                if (foot.has(k) || carried.has(k) || past(k)) continue;
                const under = ground.heights[k],
                    owned = Math.fround(levelAt(k) + v.e * v.bank);
                if (!(owned < under) || face(k, v, under) || !cuts(k, 'banks lie')) continue;
                bed.push([k, under, owned]);
                ground.heights[k] = owned;
            }
        if (step) sills(ground, bed, levelAt);
        // (an area file keeps a bed this big at most, banks too: validStream; a lake's banks have no other bound)
        if (bed.length - carried.size > STREAM_SAMPLES_MAX)
            throw new Error(`the ${noun} and its banks are too large: draw it in smaller pieces`);
        if (bed.some(e => e[1] - e[2] > STREAM_DEPTH_MAX + CUT_BELOW_MAX))
            throw new Error(`the ${noun}'s level is far below the ground: it would cut a canyon, raise it`);
    }
    bed.sort((a, b) => a[0] - b[0]);
    // A coast's sea runs on past the area's edge, into the band round it: those heights kept as a levelled road keeps its own
    // there (`bandHeights`, roads.js).
    const out = { keys: [], under: [], own: [] };
    if (shaped.band && ground.band)
        for (const [k, want] of shaped.band()) {
            if (!takeBand(k)) continue;
            // (to the centimetre, as a save keeps the band: opened again, the same ground and the same sea over it)
            const under = ground.band.heights[k],
                owned = Math.fround(Math.round(Math.min(under, (wet ? level : under) - want) * 100) / 100);
            if (!(owned < under)) continue;
            out.keys.push(k);
            out.under.push(under);
            out.own.push(owned);
            ground.band.heights[k] = owned;
        }
    // (its banks there as in the area: from the water up to the ground, not a step as tall as the ground stands over it)
    if (shaped.banks && ground.band && wet) {
        const cut = new Set(out.keys);
        for (const [k, e] of shaped.banks()) {
            if (cut.has(k) || !takeBand(k)) continue;
            const under = ground.band.heights[k],
                owned = Math.fround(Math.round((level + e * BANK_SLOPE) * 100) / 100);
            if (!(owned < under)) continue;
            out.keys.push(k);
            out.under.push(under);
            out.own.push(owned);
            ground.band.heights[k] = owned;
        }
        const order = out.keys.map((_, x) => x).sort((x, y) => out.keys[x] - out.keys[y]);
        for (const f of ['keys', 'under', 'own']) out[f] = order.map(x => out[f][x]);
    }
    bed.band = out;
    return bed;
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
    const noun = s.shape ?? 'stream',
        n = ground.nx,
        levelAt = stepped(s) ? levelsOf(ground, s) : () => s.level,
        keys = new Set(s.bed.map(e => e[0])),
        below = new Set([...keys].filter(k => ground.heights[k] < levelAt(k)));
    // (a coast's sea may reach the edge: it runs on into the band round the area, checked below; other water may not, nor a
    // coast's on a canvas, which has no band to run on into)
    const sea = s.shape === 'coast' && !!ground.band,
        // (and on a canvas made from its area, past that area's old edge, which is its band there: lakes.js frameBandOf)
        framed = !ground.band && s.shape === 'coast' && !!s.frame,
        past = framed ? frameBandOf(ground, s).outside : () => false;
    for (const k of below) {
        const level = levelAt(k);
        const i = k % n,
            j = (k / n) | 0;
        if (!sea && !past(k) && (i === 0 || j === 0 || i === n - 1 || j === ground.ny - 1))
            throw new Error(
                `the ${noun}'s water reaches the area's edge: keep it dry there, or ${s.shape ? 'move it in' : 'end it sooner'}`,
            );
        for (const m of [i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, j > 0 ? k - n : -1, j < ground.ny - 1 ? k + n : -1]) {
            if (m < 0 || !(ground.heights[m] < level)) continue;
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
                        `${curveName(by)} lies below ${curveName(s)}'s water where they meet, and the water would run out along ${road ? 'the road' : 'it'}: lower the water, or ${road ? 'take the road across where the ground is higher' : `raise the ${curveNoun(by)} there, or move it`}`,
                    );
                e.curve = by;
                throw e;
            }
            throw new Error(`the ${noun}'s water would spill out of its bed: lower its level, or keep it dry`);
        }
    }
    const levels = [...new Set([...below].map(levelAt))].sort((a, b) => b - a),
        bodies = levels.flatMap(l => patches(ground, new Set([...below].filter(k => levelAt(k) === l)), l));
    // (a canvas's sea carried from its area takes as many as the band did)
    if (bodies.length > STREAM_BODIES_MAX + (framed ? SEA_BODIES_MAX : 0))
        throw new Error(`the ${noun} needs too many pieces of water: draw it in shorter pieces`);
    if (sea) seaPastEdge(ground, s, below, bodies);
    return bodies;
}

/**
 * Coast `s`'s sea past the area's edge: the band ground its water runs on over, from the bed samples under it on the edge
 * (`below`), as bodies of one band tile's piece each (seeded past the edge: band.js floodWater floods them there, as the engine
 * floods its halo), added to `bodies`. Held to its pieces as a stream's are to its own, ground changed later beyond them takes
 * none of its water. Throws when that water would run onto band ground the coast didn't cut: past its shore.
 */
function seaPastEdge(ground, s, below, bodies) {
    const band = ground.band,
        n = band.n,
        bx = band.nx,
        mine = new Set([...coastBandOf(ground, s).keys(), ...(s.bandKept ?? [])]),
        seen = new Set(),
        stack = [];
    for (const k of below) {
        const i = k % ground.nx,
            j = (k - i) / ground.nx;
        if (i === 0 || j === 0 || i === ground.nx - 1 || j === ground.ny - 1) stack.push((j + n) * bx + i + n);
    }
    while (stack.length) {
        const k = stack.pop(),
            i = k % bx,
            j = (k - i) / bx;
        for (const m of [i > 0 ? k - 1 : -1, i < bx - 1 ? k + 1 : -1, j > 0 ? k - bx : -1, j < band.ny - 1 ? k + bx : -1]) {
            if (m < 0 || seen.has(m) || band.inArea(m % bx, Math.floor(m / bx), ground) || !(band.heights[m] < s.level)) continue;
            if (!mine.has(m))
                throw new Error("the coast's water would run out past its shore beyond the area's edge: lower its level, or keep it dry");
            seen.add(m);
            stack.push(m);
        }
    }
    const pieces = patches({ nx: bx, ny: band.ny }, seen, s.level, band.heights);
    if (pieces.length > SEA_BODIES_MAX)
        throw new Error("the coast's sea past the area's edge needs too many pieces of water: draw it shorter");
    for (const b of pieces) bodies.push({ ...b, i: b.i - n, j: b.j - n, bounds: b.bounds.map(v => v - n) });
}

/** The bodies holding water `level` over samples `below` (each under it): one for each 4-connected piece within a tile, held
 *  to the piece's rectangle, so it floods that piece and no more. In sample order, so the same stream makes the same bodies.
 *  With `heights`, each is seeded at its piece's lowest sample (the band's, saved to the centimetre, may round one up to the
 *  level), else its first. */
function patches(area, below, level, heights = null) {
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
            j1 = -1,
            seed = k;
        seen.add(k);
        while (stack.length) {
            const m = stack.pop(),
                i = m % n,
                j = (m / n) | 0;
            if (heights && (heights[m] < heights[seed] || (heights[m] === heights[seed] && m < seed))) seed = m;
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
        out.push({ i: seed % n, j: (seed / n) | 0, level, bounds: [i0, j0, i1, j1] });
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
export function validStream(c, samples, nx = 0) {
    if (c?.featureKind !== 'stream' || !Number.isInteger(c.id) || c.id < 1) return false;
    try {
        checkSections(checkAnchors(c.anchors), 'stream');
    } catch {
        return false;
    }
    if (
        c.shape !== undefined
            ? !validShape(c)
            : !(c.width >= STREAM_WIDTH_MIN && c.width <= STREAM_WIDTH_MAX && c.depth >= STREAM_DEPTH_MIN && c.depth <= STREAM_DEPTH_MAX)
    )
        return false;
    if (c.level !== undefined && !finite(c.level)) return false;
    if (!Array.isArray(c.water) || !c.water.every(Number.isInteger)) return false;
    // (a coast on a canvas made from an area holds its sea past the edge as bed too, and where that area was: roads.js coastOnto)
    if (!Array.isArray(c.bed) || c.bed.length > (c.frame || c.carried ? samples : STREAM_SAMPLES_MAX)) return false;
    if (c.frame !== undefined) {
        const f = c.frame;
        if (c.shape !== 'coast' || !Array.isArray(f) || f.length !== 4 || !f.every(v => Number.isInteger(v) && v >= 0)) return false;
        const ny = nx ? samples / nx : 0;
        if (f[2] < 2 || f[3] < 2 || !nx || f[0] + f[2] > nx || f[1] + f[3] > ny) return false;
    }
    // (what a canvas saved before kept instead: how deep each sample past the edge was cut, read as its old area's place, canvas.js)
    if (c.carried !== undefined) {
        if (c.shape !== 'coast' || !Array.isArray(c.carried) || c.carried.length > samples) return false;
        let at = -1;
        for (const e of c.carried) {
            if (!Array.isArray(e) || e.length !== 2 || !Number.isInteger(e[0]) || e[0] <= at || e[0] >= samples || !finite(e[1]))
                return false;
            at = e[0];
        }
    }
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
