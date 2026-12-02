// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's streams: a bed cut into the ground along a curve, dry or holding water at one level. Ported from ajh-finux's
// spline work (authoring-generation.js), re-expressed for the `curve` command (commands.js): planned on a copy of the heights
// first, so a stream that can't be made changes nothing.
//
// The bed is parabolic across: `depth` at the curve, nothing at the banks, `width` apart. A dry bed is cut that far below the
// ground at each sample; a stream with a `level` is cut that far below the level, as a canal is, and filled to it. Either way
// the ground only goes down. Above its water, a wet stream's banks slope up to the ground (BANK_SLOPE) beyond its width
// rather than standing as walls the height of the cut. The water is the area's own bodies (Area.flood), each held to a rectangle within one tile, so it
// can't run outside the bed. A stream that would spill, reach the area's edge with water, cross another stream or a chasm, or
// change other water is refused, not guessed at: no flow downhill, junctions or water between areas.
//
// A stream owns the samples it cut: each of its `bed` is [sample, height before, height it cut to], and a fourth 0 once the
// builder changed that sample's height (releaseStreams). Changing or removing a stream puts back the heights it still owns and
// takes its water away; a sample the builder changed stays as they left it, and a new bed over one is refused.
//
// Its bed may be painted too (none by default), dry or wet: a `texture` or a `mix` over its whole width, its edge soft over
// `fade` metres, laid and owned as a road's paint is (roads.js paintRoad, its `runs`): changing or removing the stream puts back
// the paint it still shows, and paint laid over it by any tool is the builder's from then on.

import { SPACING, TILE } from './area.js';
import { checkAnchors, curvePath, pathLength, validRuns, roadLevelAt } from './roads.js';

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
/** The most work (samples times segments' reach) finding a footprint, and (bodies times samples) checking the area's water. */
/** The most a stream with water cuts below the ground, past its depth (m). */
const CUT_BELOW_MAX = 10;
/** How steep a wet stream's banks rise from its water to the ground beside it: metres up a metre out (45 degrees). */
export const BANK_SLOPE = 1;
const FOOTPRINT_WORK_MAX = 4e6;
const FLOOD_WORK_MAX = 64e6;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/** How deep the bed is `d` metres from the curve, a stream `width` wide and `depth` deep: parabolic, nothing at the banks. */
export function bedDepth(d, width, depth) {
    const r = width / 2;
    return depth * Math.max(0, 1 - (d / r) ** 2);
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

/** What taking stream `old` away writes: the heights it still owns (its cut, untouched since), sample to height before. */
function lifted(area, old) {
    const out = new Map();
    for (const [k, under, owned, kept] of old?.bed ?? []) if (kept !== 0 && area.heights[k] === owned) out.set(k, under);
    return out;
}

/**
 * The plan for stream `spec` (`{ anchors, width, depth, level? }`: with `level`, water to that level) in place of stream `old`
 * (or a new one): its `anchors`, `writes` (sample to height), `rest` (the area's other bodies of water), and the stream's
 * `bed` and the `bodies` it adds. Throws, changing nothing, when the stream can't be made.
 */
export function planStream(area, spec, old = null) {
    if (area.enclosed()) throw new Error('streams are cut outdoors, not in a cave or interior');
    const anchors = checkAnchors(spec.anchors);
    if (!(spec.width >= STREAM_WIDTH_MIN && spec.width <= STREAM_WIDTH_MAX))
        throw new Error(`a stream is ${STREAM_WIDTH_MIN} to ${STREAM_WIDTH_MAX} m wide`);
    if (!(spec.depth >= STREAM_DEPTH_MIN && spec.depth <= STREAM_DEPTH_MAX))
        throw new Error(`a stream is ${STREAM_DEPTH_MIN} to ${STREAM_DEPTH_MAX} m deep`);
    const wet = spec.level != null;
    if (wet && !(finite(spec.level) && Math.abs(spec.level) <= 1000)) throw new Error("a stream's water level is a height in metres");
    const level = wet ? Math.fround(spec.level) : null;
    const path = curvePath(anchors);
    if (!(pathLength(path) > 0)) throw new Error('a stream runs between two different points');

    // The ground as it would be without the old stream: its cut put back where it still owns it.
    const shadow = Object.create(area);
    shadow.heights = area.heights.slice();
    const writes = lifted(area, old);
    for (const [k, h] of writes) shadow.heights[k] = h;
    const released = new Set((old?.bed ?? []).filter(e => e[3] === 0 || area.heights[e[0]] !== e[2]).map(e => e[0]));
    const others = new Map();
    for (const c of streamsOf(area)) if (c !== old) for (const [k] of c.bed) others.set(k, c.id);

    const foot = streamFootprint(area, path, spec.width);
    if (!foot.size) throw new Error('the stream lies outside the area');
    const bed = [];
    for (const [k, d] of foot) {
        if (area.chasm?.[k]) throw new Error('the stream crosses a chasm: take it round');
        if (others.has(k)) throw new Error(`the stream crosses stream ${others.get(k)}: end it short of the other (they don't join)`);
        if (released.has(k)) underRoad(area, k, 'bed lies');
        if (released.has(k))
            throw new Error("the stream's new bed lies over ground changed by hand since: move it away, or remove it and draw it again");
        const under = shadow.heights[k],
            owned = Math.fround(Math.min(under, (wet ? level : under) - bedDepth(d, spec.width, spec.depth)));
        bed.push([k, under, owned]);
        shadow.heights[k] = owned;
        writes.set(k, owned);
    }
    // A wet stream's banks: past its width, the ground over the water slopes down to it instead of standing as a wall.
    const cut = new Set(foot.keys());
    if (wet) {
        const r = spec.width / 2,
            most = (CUT_BELOW_MAX + STREAM_DEPTH_MAX) / BANK_SLOPE;
        // (as far out as the slope takes to meet the ground: a bank rising to ground that rises too reaches further)
        let reach = Math.min(most, Math.max(0, ...bed.map(e => e[1] - level)) / BANK_SLOPE),
            wide = new Map();
        for (let round = 0; reach > 0 && round < 8; round++) {
            wide = streamFootprint(area, path, spec.width + 2 * reach);
            let short = 0;
            for (const [k, d] of wide)
                if (d > r + reach - SPACING) short = Math.max(short, shadow.heights[k] - (level + (d - r) * BANK_SLOPE));
            if (!(short > 0) || reach >= most) break;
            reach = Math.min(most, reach + short / BANK_SLOPE + SPACING);
        }
        if (reach > 0)
            for (const [k, d] of wide) {
                if (foot.has(k)) continue;
                const under = shadow.heights[k],
                    owned = Math.fround(level + (d - r) * BANK_SLOPE);
                if (!(owned < under)) continue;
                if (area.chasm?.[k]) throw new Error('the stream crosses a chasm: take it round');
                if (others.has(k))
                    throw new Error(`the stream's banks meet stream ${others.get(k)}: keep them further apart (they don't join)`);
                if (released.has(k)) underRoad(area, k, 'banks lie');
                if (released.has(k))
                    throw new Error(
                        "the stream's new banks lie over ground changed by hand since: move it away, or remove it and draw it again",
                    );
                bed.push([k, under, owned]);
                shadow.heights[k] = owned;
                writes.set(k, owned);
                cut.add(k);
            }
        bed.sort((a, b) => a[0] - b[0]);
    }

    const n = area.nx;
    const below = new Set(wet ? bed.filter(e => e[2] < level).map(e => e[0]) : []);
    if (wet) {
        if (bed.some(e => e[1] - e[2] > STREAM_DEPTH_MAX + CUT_BELOW_MAX))
            throw new Error("the stream's level is far below the ground: it would cut a canyon, raise it");
        for (const k of below) {
            const i = k % n,
                j = (k / n) | 0;
            if (i === 0 || j === 0 || i === n - 1 || j === area.ny - 1)
                throw new Error("the stream's water reaches the area's edge: keep it dry there, or end it sooner");
            for (const m of [k - 1, k + 1, k - n, k + n])
                if (!foot.has(m) && shadow.heights[m] < level)
                    throw new Error("the stream's water would spill out of its bed: lower its level, or keep it dry");
        }
    }
    const bodies = patches(area, below, level);
    if (bodies.length > STREAM_BODIES_MAX) throw new Error('the stream needs too many pieces of water: draw it in shorter pieces');

    // Other water stays as it was: none over the bed, and no body floods further or less.
    const own = new Set(old?.water ?? []),
        rest = area.water.filter(b => !own.has(b.id));
    if ((rest.length + bodies.length) * area.heights.length > FLOOD_WORK_MAX)
        throw new Error('the area has too much water to check a stream against');
    for (const b of rest) {
        const before = area.flood(b),
            after = shadow.flood(b);
        for (let k = 0; k < before.length; k++)
            if (before[k] !== after[k] || ((before[k] || after[k]) && cut.has(k)))
                throw new Error("the stream meets other water: keep it apart (streams don't join lakes or rivers yet)");
    }
    return { anchors, writes, rest, bodies, bed };
}

/** Refuses a stream whose new bed or banks (`what`) meet its old ground that a levelled road has covered since (sample `k`),
 *  naming the road: drawn later, it lies over the stream there. */
function underRoad(area, k, what) {
    const road = roadLevelAt(area, k);
    if (road)
        throw new Error(
            `the stream's new ${what} under road ${road.id}'s levelled ground: move the road off its old bed first, or remove the stream and draw it again`,
        );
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

/** Makes plan `p` (planStream's): its heights written, the water replaced. Returns the bodies' ids and the rectangle of
 *  samples written. */
export function applyStream(area, p) {
    let rect = null;
    for (const [k, h] of p.writes) {
        area.heights[k] = h;
        rect = grow(rect, k % area.nx, (k / area.nx) | 0);
    }
    let id = area.newWaterId();
    const ids = [];
    const made = p.bodies.map(b => {
        ids.push(id);
        return { ...b, bounds: [...b.bounds], id: id++ };
    });
    area.water = [...p.rest, ...made];
    return { ids, rect };
}

/** Takes stream `old` away: the heights it still owns put back, its water gone. Returns the rectangle of samples written. */
export function liftStream(area, old) {
    let rect = null;
    for (const [k, h] of lifted(area, old)) {
        area.heights[k] = h;
        rect = grow(rect, k % area.nx, (k / area.nx) | 0);
    }
    const own = new Set(old.water);
    area.water = area.water.filter(b => !own.has(b.id));
    return rect;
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
        checkAnchors(c.anchors);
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
    let last = -1;
    for (const e of c.bed) {
        if (!Array.isArray(e) || !Number.isInteger(e[0]) || e[0] <= last || e[0] >= samples) return false;
        if (!finite(e[1]) || !finite(e[2]) || (e.length === 4 ? e[3] !== 0 : e.length !== 3)) return false;
        last = e[0];
    }
    return true;
}

function grow(r, i, j) {
    if (!r) return { i0: i, i1: i, j0: j, j1: j };
    return { i0: Math.min(r.i0, i), i1: Math.max(r.i1, i), j0: Math.min(r.j0, j), j1: Math.max(r.j1, j) };
}
