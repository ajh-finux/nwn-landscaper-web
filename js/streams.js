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
// below it (a road with `ford` dips so) is a ford, under water within the bed. Water that reaches the area's edge runs on out: its bed goes on
// into the band, as a coast's sea does (streamBandOf). Where it meets other water it joins it, steps down into it or is backed
// up by it (joins.js). A stream that would spill or cross a chasm is refused, not guessed at. docs/WATER.md has the whole model.
//
// A stream owns the samples it cut: each of its `bed` is [sample, height beneath it, height it cut to], and a fourth 0 once the
// builder changed that sample's height (releaseStreams). Changing or removing a stream puts back the heights it still owns and
// takes its water away; a sample the builder changed stays as they left it, and a new bed over one is refused.
//
// Its bed may be painted too (none by default), dry or wet: a `texture` or a `mix` over its whole width, its edge soft over
// `fade` metres, laid and owned as a road's paint is (roads.js paintRoad, its `runs`): changing or removing the stream puts back
// the paint it still shows, and paint laid over it by any tool is the builder's from then on.

import { MAX_RISE, SPACING, TILE, toBase64, fromBase64 } from './area.js';
import {
    checkAnchors,
    curvePath,
    pathLength,
    pathReach,
    curveReach,
    validRuns,
    roadLevelAt,
    curveProfile,
    curveName,
    curveNoun,
    anchorsAlong,
} from './roads.js';
import { checkSections, profileReach, widest, gentlest } from './sections.js';
import {
    checkShape,
    validShape,
    shapeReach,
    shapeBed,
    openSea,
    shapePath,
    coastBandOf,
    coastBanksOf,
    frameBandOf,
    BAND_BANK_REACH,
} from './lakes.js';
import { SampleSet } from './samples.js';
import * as dm from './dmath.js';

/** How far a step's lip stands over the higher water, so it holds that water (m). */
export const SILL = 0.02;
/** Two waters this close in level (m) are one surface where they meet (joins.js). */
export const JOIN_EPS = 0.01;
/** A stream's mouths at most: where it meets lower water (joins.js). */
export const MOUTHS_MAX = 16;
/** A stream's width and depth (m), at least and at most. */
export const STREAM_WIDTH_MIN = 1.25;
export const STREAM_WIDTH_MAX = 30;
export const STREAM_DEPTH_MIN = 0.25;
export const STREAM_DEPTH_MAX = 10;
/** The most samples one stream cuts, and bodies of water it makes. A lake or a coast is held to the area instead: it may cut
 *  every sample of it, and make a few bodies a tile (samplesMost, bodiesMost). */
export const STREAM_SAMPLES_MAX = 12000;
export const STREAM_BODIES_MAX = 128;
/** How many pieces of a lake's or a coast's water one tile may hold, at most. */
const BODIES_A_TILE = 4;
/** The most samples stream `s` may cut over `ground` (an area, or a copy of it), its banks too. */
const samplesMost = (ground, s) => (s.shape ? ground.nx * ground.ny : STREAM_SAMPLES_MAX);
/** The most bodies of water stream `s` may make over `ground`: a lake's or a coast's, a tile's 4-connected pieces of it each. */
const bodiesMost = (ground, s) =>
    s.shape
        ? Math.max(STREAM_BODIES_MAX, BODIES_A_TILE * Math.ceil(ground.nx / patch()) * Math.ceil(ground.ny / patch()))
        : STREAM_BODIES_MAX;
/** The most bodies of water a coast's sea past the area's edge makes (one each band tile it reaches, at most). */
const SEA_BODIES_MAX = 1024;
/** Samples a side of the rectangle a stream's body of water is held to: a tile's. (A function: area.js imports this file.) */
const patch = () => Math.round(TILE / SPACING);
/** The most a stream with water cuts below the ground, past its depth (m). */
const CUT_BELOW_MAX = 10;
/** Past a step Draw made (`faces`), how far (m) on from its face the ground beside the bed stays uncut, then slopes down to the
 *  usual banks: the fall drops between walls. (The game draws a fall up to 1.5 m past its water each side, and lands it about 2 m
 *  on: over banks cut away there, it hung out in the air.) */
const FALL_WALLS = 2.5;
/** The deepest water (m) right above such a step: from a deeper bed, the game took the bed rising to the lip for the brink and
 *  drew the fall from inside the pool, over its water. */
const LIP_WATER = 0.5;
/** How steep a wet stream's banks rise from its water to the ground beside it: metres up a metre out (45 degrees). */
export const BANK_SLOPE = 1;
/** The most work (samples times segments' reach) finding a footprint, and (bodies times samples) checking the area's water. */
const FOOTPRINT_WORK_MAX = 4e6;
export const FLOOD_WORK_MAX = 64e6;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/** How deep the bed is `d` metres from the curve, a stream `width` wide and `depth` deep: parabolic, nothing at the banks. */
export function bedDepth(d, width, depth) {
    const r = width / 2;
    return depth * Math.max(0, 1 - dm.sq(d / r));
}

/** The dry ground at area points `points` (m; null where there is none): other water's bed and banks are its own, not ground
 *  to hold a stream's; under its own bed (`own`, the stream's record when it is cut again) the ground it cut from. */
export function dryGround(area, points, own = null) {
    const was = new Map((own?.bed ?? []).map(e => [e[0], e[1]])),
        under = new Set();
    for (const c of area.curves)
        if (c !== own && c.featureKind === 'stream' && c.level != null) for (const e of c.bed ?? []) under.add(e[0]);
    return points.map(p => {
        const { i, j } = area.sampleAt(p.x, p.y),
            k = j * area.nx + i;
        if (under.has(k)) return null;
        if (was.has(k)) return was.get(k);
        // (the sample's own height: between samples, a cut beside it would count)
        return !Number.isNaN(area.waterLevel[k]) ? null : area.beyond(p.x, p.y) ? area.groundAt(p.x, p.y) : area.heights[k];
    });
}

/** The lowest dry ground (dryGround's; m, down to the tenth) along stream path `path` `width` wide and round its ends, where
 *  its water could run out, or null. */
export function lowestDryGround(area, path, width, own = null) {
    const reach = width / 2 + 1,
        points = [...path];
    for (const p of [path[0], path.at(-1)])
        for (let k = 0; k < 16; k++)
            for (const r of [reach / 2, reach]) {
                const q = { x: p.x + r * dm.cos((k * Math.PI) / 8), y: p.y + r * dm.sin((k * Math.PI) / 8) };
                if (q.x >= 0 && q.y >= 0 && q.x <= area.sizeX && q.y <= area.sizeY) points.push(q);
            }
    const low = dryGround(area, points, own).reduce((m, g) => (g === null ? m : Math.min(m, g)), Infinity);
    return Number.isFinite(low) ? Math.floor(low * 10) / 10 : null;
}

/** Draw's wet stream as it keeps it: a bed `depth` below the lowest ground along its line (`lowest`), as a dry one's, holding
 *  water `water` deep (at most `depth`). A wet stream is cut its own depth below its level, so that is its water's depth. */
export function wetStream(lowest, depth, water) {
    const w = Math.min(depth, Math.max(STREAM_DEPTH_MIN, water));
    return { level: Math.round((lowest - depth + w) * 1000) / 1000, depth: w };
}

/** Back from wet stream `s` (its `level` and `depth`) and the lowest ground along its line: Draw's `{ depth, water }`. */
export function streamDepths(lowest, s) {
    const depth = Math.round((lowest - s.level + s.depth) * 100) / 100;
    return { depth: Math.min(STREAM_DEPTH_MAX, Math.max(s.depth, depth)), water: s.depth };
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
                const d = dm.hypot(x - a.x - t * dx, y - a.y - t * dy);
                const k = j * n + i;
                if (d <= r && !(dist.get(k) <= d)) dist.set(k, d);
            }
        if (dist.size > STREAM_SAMPLES_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
    };
    for (let k = 0; k + 1 < path.length; k++) seg(path[k], path[k + 1]);
    return new Map([...dist].sort((a, b) => a[0] - b[0]));
}

/** Refuses stream `spec` (`{ anchors, width, depth, level? }`, its anchors' sections too) when it can't be a stream at all,
 *  changing nothing: a coast indoors, too wide, narrow, deep or shallow, its level no height, or its curve no length. Returns its
 *  anchors. */
export function checkStream(area, spec) {
    if (spec.shape === 'coast' && area.enclosed()) throw new Error('a coast runs into the land round an area: a cave has none');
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
    if (spec.faces != null && !(finite(spec.faces) && spec.faces > 0 && spec.faces <= STREAM_DEPTH_MAX + CUT_BELOW_MAX))
        throw new Error('faces is how far ground stands over the water before the stream runs down it, in metres');
    if (spec.fromFirst != null && typeof spec.fromFirst !== 'boolean') throw new Error('fromFirst is true or false');
    if (!(pathLength(curvePath(anchors)) > 0)) throw new Error('a stream runs between two different points');
    return anchors;
}

/** Whether stream `s` steps: a section of it holds its water at a level of its own, or a mouth at the level of the water it
 *  runs into (joins.js), so it falls from one to the next. */
export const stepped = s =>
    s.level != null && (s.mouths?.length > 0 || s.anchors.some(p => p.section?.level != null && p.section.level !== Math.fround(s.level)));

/** Stream `s`'s mouth (its index in `s.mouths`) `at` metres along its line, or -1. */
export const mouthAt = (s, at) => (s.mouths ?? []).findIndex(([a0, a1]) => at >= a0 && at <= a1);

/**
 * The water level of stepped stream `s` at each sample of `grid` asked: its section's (or its mouth's) where the line is nearest
 * the sample. A function of the sample, remembering what it found; its `mouth(k)` the mouth that sample lies in, or -1.
 * (`path`, `prof`: the stream's, when known.)
 */
export function levelsOf(grid, s, path = curvePath(s.anchors), prof = curveProfile(s)) {
    const along = [0];
    for (let k = 1; k < path.length; k++) along.push(along[k - 1] + dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y));
    const seen = new Map(),
        mouths = new Map(),
        own = new Map(),
        alongs = new Map();
    // (the path's pieces by the cells of a coarse grid they cross, so a sample looks only at the pieces near it)
    const C = 8,
        cells = new Map(),
        cell = (cx, cy) => cx * 65536 + cy;
    for (let q = 0; q + 1 < path.length; q++) {
        const a = path[q],
            b = path[q + 1];
        for (let cx = Math.floor(Math.min(a.x, b.x) / C); cx <= Math.floor(Math.max(a.x, b.x) / C); cx++)
            for (let cy = Math.floor(Math.min(a.y, b.y) / C); cy <= Math.floor(Math.max(a.y, b.y) / C); cy++) {
                const key = cell(cx, cy);
                if (!cells.has(key)) cells.set(key, []);
                cells.get(key).push(q);
            }
    }
    const xs = path.map(p => Math.floor(p.x / C)),
        ys = path.map(p => Math.floor(p.y / C)),
        x0 = Math.min(...xs),
        x1 = Math.max(...xs),
        y0 = Math.min(...ys),
        y1 = Math.max(...ys);
    const levelAt = k => {
        let v = seen.get(k);
        if (v !== undefined) return v;
        const x = (k % grid.nx) * SPACING,
            y = Math.floor(k / grid.nx) * SPACING,
            cx = Math.floor(x / C),
            cy = Math.floor(y / C);
        let best = Infinity,
            bestQ = -1,
            at = 0;
        const look = q => {
            const a = path[q],
                dx = path[q + 1].x - a.x,
                dy = path[q + 1].y - a.y,
                len = dx * dx + dy * dy,
                t = len > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0,
                d = dm.hypot(x - a.x - t * dx, y - a.y - t * dy);
            // (the first nearest piece along the line, as a scan from its start finds)
            if (d < best || (d === best && q < bestQ)) {
                best = d;
                bestQ = q;
                at = along[q] + t * (along[q + 1] - along[q]);
            }
        };
        // rings of cells outward, until no piece further out can be nearer: past ring r, none is nearer than r cells
        const last = Math.max(cx - x0, x1 - cx, cy - y0, y1 - cy);
        for (let r = 0; r <= last && !(best < (r - 1) * C); r++)
            for (let i = cx - r; i <= cx + r; i++)
                for (let j = cy - r; j <= cy + r; j++) {
                    if (Math.max(Math.abs(i - cx), Math.abs(j - cy)) !== r) continue;
                    const qs = cells.get(cell(i, j));
                    if (qs) for (const q of qs) look(q);
                }
        // (a sample at a step's point is its lower side's, whichever end the stream was drawn from)
        const m = mouthAt(s, at),
            tie = steps.find(st => Math.abs(at - st[0]) < 1e-4),
            mine = tie ? Math.min(Math.fround(prof.at(at).level), tie[4]) : Math.fround(prof ? prof.at(at).level : s.level);
        v = m >= 0 ? Math.fround(s.mouths[m][2]) : mine;
        seen.set(k, v);
        mouths.set(k, m);
        own.set(k, mine);
        alongs.set(k, at);
        return v;
    };
    // (how far along its line the sample's nearest point lies, metres)
    levelAt.along = k => {
        levelAt(k);
        return alongs.get(k);
    };
    levelAt.mouth = k => {
        levelAt(k);
        return mouths.get(k);
    };
    // (its own water's level there, a mouth's past: no ground its mouth cuts stands over it)
    levelAt.own = k => {
        levelAt(k);
        return own.get(k);
    };
    // (where its sections' water steps: metres along its line, the higher water's level there, how far onto the lower side the
    // step's lip reaches (half its width and the half of its easing past the point, as sections.js profileOf eases it), and which
    // way along the line the water falls there: 1 down it, -1 up it, a stream drawn from its low end)
    const steps = [];
    if (prof) {
        const ats = anchorsAlong(s.anchors);
        let prev = Math.fround(s.level),
            wide = s.width ?? 0;
        for (let q = 1; q < s.anchors.length - 1; q++) {
            const v = s.anchors[q].section;
            if (!v) continue;
            const w = v.width ?? s.width ?? 0,
                ease = v.ease ?? Math.max(2, Math.abs(w - wide)),
                l = v.level,
                was = wide;
            wide = w;
            if (l == null || Math.fround(l) === prev) continue;
            steps.push([
                ats[q],
                Math.max(prev, Math.fround(l)),
                Math.max(w, was) / 2 + ease / 2,
                Math.fround(l) < prev ? 1 : -1,
                Math.min(prev, Math.fround(l)),
            ]);
            prev = Math.fround(l);
        }
    }
    // (the nearest step the sample lies below, on its lower side, when its own water is the lower, or on its upper side within
    // its lip's reach: the step, the metres from it onto its lower side (less than nothing on its upper), and whether on its upper)
    levelAt.step = k => {
        const a = levelAt.along(k);
        let best = null;
        for (const st of steps) {
            const d = (a - st[0]) * st[3],
                upper = st[1] === own.get(k),
                on = upper ? d <= 0 && -d <= st[2] : st[1] > own.get(k) && d >= 0;
            if (on && !(best && Math.abs(best[1]) <= Math.abs(d))) best = [st, d, upper];
        }
        return best;
    };
    return levelAt;
}

/** The most metres from its line stream `s` cuts: half its widest, and with water its gentlest banks' furthest reach. */
export const streamReach = s =>
    (s.shape ? shapeReach(s) : widest(s) / 2) + (s.level != null ? (CUT_BELOW_MAX + STREAM_DEPTH_MAX) / gentlest(s, BANK_SLOPE) : 0);

/** The line stream `s` is drawn along: a lake's outline, closed (lakes.js), else its curve. */
export const bedPath = s => (s.shape ? shapePath(s) : curvePath(s.anchors));

/** How far out past the area's edge a stream's bed runs on (m), past the band's own width: to its far corner. */
const OUT_PAST = 2;

/**
 * Stream `s`'s bed past the area's edge, in the band round it (band.js): a Map (ascending) from each band sample it cuts to
 * `{ depth, level }`. Where its line runs past the edge, its bed there; where an end's bed reaches the edge from inside, its bed
 * running on straight out from that end across the band, as wide and deep as there, so its water runs on out as a coast's sea
 * does (an end only nearing the edge sideways doesn't). None for a lake or a coast (lakes.js), or without a band.
 */
export function streamBandOf(area, s) {
    const band = area.band,
        out = new Map();
    if (!band || s.shape) return out;
    const path = curvePath(s.anchors),
        prof = curveProfile(s),
        off = band.offset,
        at = a => (prof ? prof.at(a) : { depth: s.depth, level: s.level }),
        put = (k, depth, level) => {
            const i = k % band.nx;
            if (depth > 0 && !band.inArea(i, (k - i) / band.nx, area) && !(out.get(k)?.depth >= depth)) out.set(k, { depth, level });
        };
    const f = curveReach(band, path, s, prof, 0, off);
    for (let n = 0; n < f.keys.length; n++) {
        const v = at(f.s[n]);
        put(f.keys[n], bedDepth(f.d[n], 2 * f.r[n], v.depth), v.level ?? s.level);
    }
    for (const e of outEnds(area, s, path, prof)) {
        const g = pathReach(band, e.line(dm.hypot(off, off) + e.r + OUT_PAST), e.r, off);
        for (let n = 0; n < g.keys.length; n++) put(g.keys[n], bedDepth(g.d[n], 2 * e.r, e.depth), e.level);
    }
    return new Map([...out].sort((x, y) => x[0] - y[0]));
}

/** Where stream `s` (its `path` and `prof`) runs out through the area's edge: each end whose bed reaches the edge from inside,
 *  heading out that way, as `{ r, depth, bank, level, line(L) }`, `line` the straight run on from that end `L` metres. */
function outEnds(area, s, path, prof) {
    const W = (area.nx - 1) * SPACING,
        H = (area.ny - 1) * SPACING,
        total = pathLength(path),
        out = [];
    for (const [p, q, a] of [
        [path[0], path[1], 0],
        [path.at(-1), path.at(-2), total],
    ]) {
        const l = dm.hypot(p.x - q.x, p.y - q.y);
        if (!(l > 0) || p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
        const v = prof ? prof.at(a) : null,
            r = v?.r ?? s.width / 2,
            dx = (p.x - q.x) / l,
            dy = (p.y - q.y) / l;
        if (![p.x - r <= 0 && dx < -0.3, p.x + r >= W && dx > 0.3, p.y - r <= 0 && dy < -0.3, p.y + r >= H && dy > 0.3].some(Boolean))
            continue;
        out.push({
            r,
            depth: v?.depth ?? s.depth,
            bank: v?.bank ?? BANK_SLOPE,
            level: v?.level ?? s.level,
            line: L => [p, { x: p.x + dx * L, y: p.y + dy * L }],
        });
    }
    return out;
}

/** Stream `s`'s banks past the area's edge: the band samples beside its bed there, out to BAND_BANK_REACH, as a Map to how far
 *  past its bed's edge each lies (m), measured as the area's banks are, from its line and the straight run on past its ends. */
export function streamBandBanks(area, s, bed) {
    const band = area.band,
        out = new Map();
    if (!band || s.shape || !bed.size) return out;
    const path = curvePath(s.anchors),
        prof = curveProfile(s),
        off = band.offset,
        put = (k, e) => {
            const i = k % band.nx;
            if (e > 0 && !bed.has(k) && !band.inArea(i, (k - i) / band.nx, area) && !(out.get(k) <= e)) out.set(k, e);
        };
    const f = curveReach(band, path, s, prof, BAND_BANK_REACH, off);
    for (let n = 0; n < f.keys.length; n++) put(f.keys[n], f.d[n] - f.r[n]);
    for (const e of outEnds(area, s, path, prof)) {
        const g = pathReach(band, e.line(dm.hypot(off, off) + e.r + OUT_PAST), e.r + BAND_BANK_REACH, off);
        for (let n = 0; n < g.keys.length; n++) put(g.keys[n], g.d[n] - e.r);
    }
    return new Map([...out].sort((x, y) => x[0] - y[0]));
}

/**
 * Line stream `s` on a canvas made from its area, `s.frame` ([i0, j0, nx, ny]) that area's samples on canvas `grid` (roads.js
 * curvesOnto): the canvas round the old area is its band, so its bed and banks there are worked out from the stream as it is
 * now, as that area's band would hold them (streamBandOf, streamBandBanks, over a band reaching the canvas's edge). As
 * lakes.js frameBandOf for a coast: `{ bed, banks, level(k), outside(k) }`, `bed` a Map from the canvas's samples past the old
 * area's edge to how deep, `banks` to how far past the bed, `level(k)` its water's level there, and whether a sample lies past.
 */
export function frameStreamOf(grid, s) {
    const [i0, j0, nx, ny] = s.frame,
        outside = k => {
            const i = k % grid.nx,
                j = (k - i) / grid.nx;
            return i < i0 || j < j0 || i >= i0 + nx || j >= j0 + ny;
        },
        bed = new Map(),
        banks = new Map(),
        levels = new Map();
    const n = Math.max(0, i0, j0, grid.nx - i0 - nx, grid.ny - j0 - ny),
        bnx = nx + 2 * n,
        band = { n, nx: bnx, ny: ny + 2 * n, offset: n * SPACING, inArea: (i, j) => i >= n && j >= n && i < n + nx && j < n + ny },
        area = { nx, ny, band },
        t = { ...s, anchors: s.anchors.map(p => ({ ...p, x: p.x - i0 * SPACING, y: p.y - j0 * SPACING })) };
    const onto = (from, put) => {
        for (const [k, v] of from) {
            const i = (k % bnx) - n + i0,
                j = Math.floor(k / bnx) - n + j0;
            if (i >= 0 && j >= 0 && i < grid.nx && j < grid.ny) put(j * grid.nx + i, v);
        }
    };
    const b = streamBandOf(area, t);
    onto(b, (k, v) => {
        bed.set(k, v.depth);
        levels.set(k, v.level);
    });
    onto(streamBandBanks(area, t, b), (k, e) => banks.set(k, e));
    return { bed, banks, level: k => levels.get(k), outside };
}

/**
 * Stream `s`'s bed over `ground`: `{ depth, past(extra), slope }`, `depth` a Map (ascending) from each sample it cuts to how
 * deep, `past` the samples within `extra` metres beyond its edge, a Map to `{ e, bank }` (how far past, the bank's slope
 * there), and `slope` its gentlest bank. A lake or a coast's from lakes.js.
 */
function bedOf(ground, s) {
    if (s.shape) {
        const b = shapeBed(ground, s, samplesMost(ground, s)),
            depth = openSea(ground, b, () => ownBed(ground, s));
        // (past the area's edge, the sea carried out from it where it reaches the edge: stopped where it stops)
        return {
            depth,
            band: () => coastBandOf(ground, s, depth),
            banks: () => coastBanksOf(ground, s, depth),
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
    let band = null;
    const bandOf = () => (band ??= streamBandOf(ground, s));
    return {
        depth,
        path,
        prof,
        band: () => new Map([...bandOf()].map(([k, v]) => [k, v.depth])),
        banks: () => streamBandBanks(ground, s, bandOf()),
        bandLevel: k => bandOf().get(k)?.level,
        at: k => foot.get(k),
        slope: prof ? prof.bankMin : BANK_SLOPE,
        past: extra =>
            new Map([...footOf(ground, path, s, prof, extra)].map(([k, v]) => [k, { e: v.d - v.r, bank: v.bank, depth: v.depth }])),
    };
}

/** The samples of stream `s`'s bed as last cut over `ground` (the area's record of it too, when `s` is it changed): its own
 *  water lies over them. */
function ownBed(ground, s) {
    const was = ground.curves?.find(c => c !== s && c.id === s.id);
    return new Set([...(s.bed ?? []), ...(was?.bed ?? [])].map(e => e[0]));
}

/** The samples stream `s` cuts its bed into over `ground` (not its banks). */
export const bedSamplesOf = (ground, s) => bedOf(ground, s).depth.keys();

/** How deep stream `s` cuts its bed at each sample it cuts over `ground`: a Map, sample to metres. */
export const bedDepthsOf = (ground, s) => bedOf(ground, s).depth;

/**
 * The samples within `extra` metres past the edge of stream `s` along `path` (`prof`: its sections, curveProfile's, or null),
 * ascending: a Map, sample to `{ d, r, depth, bank }`, its distance from the line, and the half width, depth and bank slope
 * there.
 */
function footOf(ground, path, s, prof, extra) {
    const out = new Map();
    // (an end running out through the edge runs straight on to it, so the bed and banks there are the band's, without a seam)
    if (ground.band)
        for (const e of outEnds(ground, s, path, prof)) {
            const g = pathReach(ground, e.line(e.r + extra + OUT_PAST), e.r + extra);
            for (let n = 0; n < g.keys.length; n++) out.set(g.keys[n], { d: g.d[n], r: e.r, depth: e.depth, bank: e.bank });
        }
    const add = (k, v) => {
        if (!(out.get(k)?.d <= v.d)) out.set(k, v);
    };
    if (!prof) {
        const r = s.width / 2;
        for (const [k, d] of streamFootprint(ground, path, s.width + 2 * extra)) add(k, { d, r, depth: s.depth, bank: BANK_SLOPE });
        return out;
    }
    const f = profileReach(ground, path, prof, extra, 0, work => {
        if (work > FOOTPRINT_WORK_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
    });
    if (f.keys.length > STREAM_SAMPLES_MAX) throw new Error('the stream is too long or wide: draw it in shorter pieces');
    for (let n = 0; n < f.keys.length; n++) {
        const v = prof.at(f.s[n]);
        add(f.keys[n], { d: f.d[n], r: f.r[n], depth: v.depth, bank: v.bank });
    }
    return out;
}

/**
 * Cuts stream `s` (its `anchors`, `width`, `depth` and `level`; checkStream's) into `ground` (an area, or a copy of one: its
 * `heights` written), over the ground as it is, and returns its `bed` ([sample, height before, height cut to], ascending).
 * `take(k)`: whether it may cut sample `k` (else it leaves it). `released`: samples of its old bed the builder changed by hand,
 * refused when `strict` (a stream drawn or changed), else left. Where it meets other water or another bed it cuts as
 * anywhere (only ever lower), so beds that meet merge (joins.js). `old`: its
 * old bed's samples, where a stream cut again (not `strict`) isn't checked again. Throws when it can't be cut.
 */
export function cutStream(
    ground,
    s,
    { take = () => true, takeBand = () => true, released = new Set(), old = new Set(), strict = true, beneath = null } = {},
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
        // (a stream stepped only at its mouths keeps its canal elsewhere: joins.js)
        sectioned = step && s.anchors.some(p => p.section?.level != null && p.section.level !== Math.fround(s.level)),
        // (judged on the ground beneath a levelled road it cuts through (`beneath(k)`, or undefined): a road standing over the
        // water is no fall, and the stream cuts through it as an unstepped one does)
        // (one Draw stepped, `faces`: only from a step down to where its ground stands `faces` over its water. Past there, and over
        // any rise, it is a canal, however shallow its water)
        faced = sectioned && s.faces != null ? facesOf(ground, foot, levelAt, s.faces, beneath) : null,
        face = (k, v, under) =>
            faced && levelAt.mouth(k) < 0
                ? faced(k)
                : step && (sectioned || levelAt.mouth(k) >= 0) && Math.min(under, beneath?.(k) ?? Infinity) > levelAt(k) + v.depth;
    const bed = [];
    // (on a canvas made from its area, a coast's sea past that area's old edge is the band's there, worked out from the coast as
    // it is now: lakes.js frameBandOf)
    const framed = s.frame && !ground.band ? (s.shape ? frameBandOf(ground, s) : frameStreamOf(ground, s)) : null,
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
        // (a cave's rock stays: water is cut into its floor, and its banks don't ramp into the walls)
        if (ground.void?.(k % ground.nx, Math.floor(k / ground.nx))) return false;
        if (!strict && old.has(k)) return true;
        if (ground.chasm?.[k]) throw new Error(`the ${noun} crosses a chasm: take it round`);
        return true;
    };
    // (below a section's step, the face it pours down runs over its lip's reach, and on from there while its ground stands over the
    // lip all across the bed: ground further down is cut as any stream's; above it, within that reach, only ground standing over
    // the lip all across the bed, a dry strip, not banks beside its water)
    const runs = new Map(),
        strips = new Map();
    if (sectioned) {
        const across = [new Map(), strips];
        for (const [k] of foot) {
            const below = levelAt.step(k);
            if (!below) continue;
            const [st, d, upper] = below,
                b = Math.floor(Math.abs(d) / SPACING + 1e-3),
                bins = across[+upper].get(st) ?? across[+upper].set(st, new Map()).get(st);
            // (above, a strip its cut leaves dry all across: no water there)
            const over = upper ? face(k, shaped.at(k), ground.heights[k]) : ground.heights[k] > st[1] + SILL;
            bins.set(b, (bins.get(b) ?? true) && over);
        }
        for (const [st, bins] of across[0]) {
            let end = Infinity;
            for (const [b, all] of bins) if (!all && b < end && b * SPACING >= st[2]) end = b;
            runs.set(st, end);
        }
    }
    const pours = k => {
        const below = levelAt.step(k);
        if (!below) return null;
        const [st, d, upper] = below,
            b = Math.floor(Math.abs(d) / SPACING + 1e-3);
        return (upper ? strips.get(st)?.get(b) : b < runs.get(st)) ? st[1] : null;
    };
    // (how deep it cut each, for a dry bed made walkable alone)
    const cut = !wet && s.walk ? new Map() : null;
    for (const [k, want] of foot) {
        if (past(k) || !cuts(k, 'bed lies')) continue;
        // (a little narrower between a fall's walls and at its lip than the water above, so the game's sheet ends in them)
        const v = shaped.at(k);
        if (faced?.walled(k) && v.d > v.r - Math.min(SPACING / 2, v.r / 4)) continue;
        const under = ground.heights[k],
            pour = face(k, shaped.at(k), under),
            // (down a mouth's face, or a section's below a step, its groove never higher than the lip over the water above: it
            // falls over it)
            over = !pour ? null : levelAt.mouth(k) >= 0 ? levelAt.own(k) : sectioned ? pours(k) : null,
            lip = over !== null ? over + SILL : Infinity,
            owned = Math.fround(Math.min(under, lip, (wet && !pour ? levelAt(k) : under) - want));
        bed.push([k, under, owned]);
        cut?.set(k, under - owned);
        ground.heights[k] = owned;
    }
    // (there, its sea bed and, with water, its banks: less than nothing below the water)
    const carried = new Set();
    // (a stream's water there at its end's level, its banks rising from the highest it carries out, as in the band)
    const framedLevel = k => framed.level?.(k) ?? level,
        framedTop = framed?.level && wet ? Math.max(level, ...new Set([...framed.bed.keys()].map(framedLevel))) : level;
    if (framed)
        for (const [m, sign] of [
            [framed.bed, 1],
            [wet ? framed.banks : new Map(), -BANK_SLOPE],
        ])
            for (const [k, v] of m) {
                if (carried.has(k) || !cuts(k, 'bed lies')) continue;
                const want = v * sign,
                    under = ground.heights[k],
                    top = sign > 0 ? framedLevel(k) : framedTop,
                    owned = Math.fround(Math.round(Math.min(under, (wet ? top : under) - want) * 100) / 100);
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
                    open = faced ? faced.past(k) - FALL_WALLS : Infinity;
                if (open < 0) continue;
                const owned = Math.fround(Math.max(levelAt(k) + v.e * v.bank, under - open));
                if (!(owned < under) || face(k, v, under) || !cuts(k, 'banks lie')) continue;
                bed.push([k, under, owned]);
                ground.heights[k] = owned;
            }
        if (step) sills(ground, bed, levelAt);
        if (faced) shoal(ground, bed, levelAt);
        // (an area file keeps a bed this big at most, banks too: validStream)
        if (bed.length - carried.size > samplesMost(ground, s))
            throw new Error(`the ${noun} and its banks are too large: draw it in smaller pieces`);
        if (bed.some(e => e[1] - e[2] > STREAM_DEPTH_MAX + CUT_BELOW_MAX))
            throw new Error(`the ${noun}'s level is far below the ground: it would cut a canyon, raise it`);
    }
    bed.sort((a, b) => a[0] - b[0]);
    // A coast's sea, and a stream's bed and water that reach the edge, run on past the area's edge, into the band round it:
    // those heights kept as a levelled road keeps its own there (`bandHeights`, roads.js).
    const out = { keys: [], under: [], own: [] },
        bandLevel = k => shaped.bandLevel?.(k) ?? level;
    if (shaped.band && ground.band)
        for (const [k, want] of shaped.band()) {
            if (!takeBand(k)) continue;
            // (to the centimetre, as a save keeps the band: opened again, the same ground and the same sea over it)
            const under = ground.band.heights[k],
                owned = Math.fround(Math.round(Math.min(under, (wet ? bandLevel(k) : under) - want) * 100) / 100);
            if (!(owned < under)) continue;
            out.keys.push(k);
            out.under.push(under);
            out.own.push(owned);
            ground.band.heights[k] = owned;
        }
    // (its banks there as in the area: from the water up to the ground, not a step as tall as the ground stands over it)
    if (shaped.banks && ground.band && wet && (s.shape || out.keys.length)) {
        const cut = new Set(out.keys),
            // (a stepped stream's banks there hold the highest water it carries out)
            top = s.shape ? level : Math.max(...new Set(out.keys.map(bandLevel)));
        for (const [k, e] of shaped.banks()) {
            if (cut.has(k) || !takeBand(k)) continue;
            const under = ground.band.heights[k],
                owned = Math.fround(Math.round((top + e * BANK_SLOPE) * 100) / 100);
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

/** Whether a sample of `ground` lies on the face below a step of the stream with bed `foot`: on the step's lower side, the ground
 *  all across the bed from the step to there over `over` metres above the water (`levelAt`: levelsOf's). */
function facesOf(ground, foot, levelAt, over, beneath) {
    const ends = new Map(),
        place = k => {
            const below = levelAt.step(k);
            return below && !below[2] ? [below[0], Math.floor(below[1] / SPACING + 1e-3)] : null;
        };
    for (const k of foot.keys()) {
        const p = place(k);
        if (p && !(Math.min(ground.heights[k], beneath?.(k) ?? Infinity) > levelAt(k) + over))
            ends.set(p[0], Math.min(ends.get(p[0]) ?? Infinity, p[1]));
    }
    // (read before the cut: it lowers the ground)
    const on = k => {
        const p = place(k);
        return !!p && p[1] < (ends.get(p[0]) ?? Infinity);
    };
    // (how far on from the foot of the face above it sample `k` lies, m: Infinity where it lies below no step)
    on.past = k => {
        const p = levelAt.mouth(k) < 0 ? place(k) : null;
        return p ? (p[1] - (ends.get(p[0]) ?? 0)) * SPACING : Infinity;
    };
    // (between its walls, or in the last row of samples above the step: water beside a wall there fell slantwise across the rest)
    on.walled = k => {
        const up = levelAt.mouth(k) < 0 ? levelAt.step(k) : null;
        return on.past(k) < FALL_WALLS || (!!up?.[2] && -up[1] <= SPACING * 1.5);
    };
    return on;
}

/** The bed right above each step (the samples beside its lower side) brought up to LIP_WATER under its water, never over the
 *  ground it was. */
function shoal(ground, bed, levelAt) {
    const n = ground.nx,
        h = ground.heights,
        cut = new Set(bed.map(e => e[0]));
    for (const e of bed) {
        const k = e[0],
            to = Math.fround(Math.min(e[1], levelAt(k) - LIP_WATER));
        if (!(h[k] < to)) continue;
        if ([-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1].some(d => cut.has(k + d) && levelAt(k + d) < levelAt(k))) h[k] = e[2] = to;
    }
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

/** Why stepped stream `s`'s water at sample `k` runs over its step into sample `m` (lower water), naming the step: the point
 *  where its lower section starts (counted from 1, and where it lies), or its mouth, the two waters' levels and the ground. */
function stepRefused(ground, s, levelAt, k, m, upper, lower, held = false) {
    const at = [levelAt.along?.(k), levelAt.along?.(m)],
        along = anchorsAlong(s.anchors),
        f = v => v.toFixed(2),
        p = (a, b) => `${a.toFixed(1)}, ${b.toFixed(1)}`,
        x = (m % ground.nx) * SPACING,
        y = Math.floor(m / ground.nx) * SPACING;
    // (the section point between the two, else the nearest one starting a section at the lower level)
    let best = -1,
        bestD = Infinity;
    if (levelAt.mouth?.(m) < 0)
        for (let q = 1; q < s.anchors.length - 1; q++) {
            if (s.anchors[q].section?.level == null || at[1] == null) continue;
            const d = Math.abs(along[q] - (at[0] + at[1]) / 2);
            if (d < bestD) {
                bestD = d;
                best = q;
            }
        }
    const where =
        best > 0
            ? `its step at point ${best + 1} (${p(s.anchors[best].x, s.anchors[best].y)})`
            : levelAt.mouth?.(m) >= 0
              ? `its mouth near (${p(x, y)})`
              : `its step near (${p(x, y)})`;
    return `stream ${s.id}'s water runs over ${where}: the ground at (${p(x, y)}) is ${f(ground.heights[m])} m, under the ${f(upper)} m water above the step, so nothing there holds it over the ${f(lower)} m water below: raise the ground there${ground.heights[m] > lower && !held ? `, lower the water above to ${holds(ground.heights[m])} m` : ''}, or move the point to where the ground stands over the upper water`;
}

/** The lower of spill `was` and sample `m`, ground at `h` under water at `level`: where the water of the highest level that
 *  spills stands deepest over ground it doesn't own, so a level as low as that ground holds everywhere. */
function lowest(was, m, h, level) {
    if (was && (was.level > level || (was.level === level && was.h <= h))) return was;
    return { m, h, level };
}

/** The section of stream `s` whose own level is `level`, as "point 3's", or null when it is the stream's level. */
function sectionOf(s, level) {
    if (s.level === level) return null;
    const q = (s.anchors ?? []).findIndex(a => a.section?.level === level);
    return q > 0 ? `point ${q + 1}'s` : null;
}

/** The highest level, to the centimetre, that ground at `h` holds. */
const holds = h => (Math.floor(h * 100 + 1e-4) / 100).toFixed(2);

/** What keeps spill `at` in: the level (to the centimetre below, `whose` section's; `held`: the water's it meets) that holds, or
 *  the ground raised there. */
function lowerTo({ h, level }, whose, held = false) {
    if (held)
        return `where the ground is ${h.toFixed(2)} m, under the ${level.toFixed(2)} m water it meets, which backs up into it: raise the ground there, lower that water to ${holds(h)} m, or keep it dry`;
    return `where the ground is ${h.toFixed(2)} m: lower ${whose ?? 'its'} ${level.toFixed(2)} m level to ${holds(h)} m, raise the ground there, or keep it dry`;
}

/** Why stream, lake or coast `s`'s water spills over the ground at `at` (lowest's). */
function spillRefused(ground, s, noun, at, held) {
    const x = (at.m % ground.nx) * SPACING,
        y = Math.floor(at.m / ground.nx) * SPACING;
    return `the ${noun}'s water would spill out of its bed at (${x.toFixed(1)}, ${y.toFixed(1)}), ${lowerTo(at, sectionOf(s, at.level), held)}`;
}

/**
 * The bodies of water stream `s` (a record: its `level` and `bed`) holds over `ground` as it is: its water over every sample of
 * its bed and banks below its level, a road over it included (a ford); a road above it, as a bank does, stops it. None when dry.
 * Throws when the water would reach the area's edge or run out of its bed (`roadAt(k)`: the curve whose heights show at `k`, a
 * levelled road or a cliff, named in the message and as the error's `curve`).
 */
export function streamBodies(ground, s, roadAt = () => null, joins = null) {
    const eff = joins?.eff ?? new Map();
    if (s.level == null && !eff.size) return [];
    const noun = s.shape ?? 'stream',
        n = ground.nx,
        own = s.level == null ? () => -Infinity : stepped(s) ? levelsOf(ground, s) : () => s.level,
        // (where other water backs up into it, that water's level: joins.js)
        levelAt = k => eff.get(k) ?? own(k),
        dead = joins?.dead ?? new Set(),
        // (a mask, not a Set: a coast's bed may be most of a canvas)
        keys = new Uint8Array(ground.heights.length),
        below = s.bed.length > STREAM_SAMPLES_MAX ? new SampleSet(ground.heights.length) : new Set(),
        levelSet = new Set();
    for (const e of s.bed) {
        const k = e[0];
        keys[k] = 1;
        const l = levelAt(k);
        if (ground.heights[k] < l && !dead.has(k)) {
            below.add(k);
            levelSet.add(l);
        }
    }
    const other = joins?.other ?? (() => undefined);
    // (a coast's sea and a stream's water may reach the edge: they run on into the band round the area, checked below; a lake's
    // may not, nor a stream's on a canvas, which has no band to run on into)
    const sea = s.shape !== 'lake' && !!ground.band,
        // (and on a canvas made from its area, a coast's past that area's old edge, which is its band there: lakes.js frameBandOf)
        framed = !ground.band && s.shape !== 'lake' && !!s.frame,
        // (a coast's sea on a canvas runs on to its edge, as it does past an area's into the band: each piece's band carries it)
        open = s.shape === 'coast' && !!ground.canvas,
        past = framed ? frameStreamOf(ground, s).outside : () => false;
    let spills = null,
        steps = null;
    for (const k of below) {
        const level = levelAt(k);
        const i = k % n,
            j = (k / n) | 0;
        if (!sea && !open && !past(k) && (i === 0 || j === 0 || i === n - 1 || j === ground.ny - 1))
            throw new Error(
                `the ${noun}'s water reaches the area's edge: keep it dry there, or ${s.shape ? 'move it in' : 'end it sooner'}`,
            );
        for (let side = 0; side < 4; side++) {
            const m =
                side === 0
                    ? i > 0
                        ? k - 1
                        : -1
                    : side === 1
                      ? i < n - 1
                          ? k + 1
                          : -1
                      : side === 2
                        ? j > 0
                            ? k - n
                            : -1
                        : j < ground.ny - 1
                          ? k + n
                          : -1;
            if (m < 0 || !(ground.heights[m] < level)) continue;
            // (its own water as high, the most of them: first, as it needs nothing else asked)
            if (keys[m] && !(levelAt(m) < level)) continue;
            // (other water as high: they join, one surface)
            if (other(m) >= level - JOIN_EPS) continue;
            // (a levelled road or a cliff showing where it runs out is what lets it: named, as at a step it would be the step)
            const by = roadAt(m) ?? roadAt(k);
            if (keys[m] && !by) {
                const was = steps;
                steps = lowest(steps, m, ground.heights[m], level);
                if (steps !== was) steps.k = k;
                continue;
            }
            if (by) {
                const road = curveNoun(by) === 'road',
                    e = new Error(
                        `${curveName(by)} lies below ${curveName(s)}'s water where they meet, and the water would run out along ${road ? 'the road' : 'it'}: lower the water, or ${road ? 'take the road across where the ground is higher' : `raise the ${curveNoun(by)} there, or move it`}`,
                    );
                e.curve = by;
                throw e;
            }
            spills = lowest(spills, m, ground.heights[m], level);
        }
    }
    // (whether other water stands at that level where they meet: lowering this one's own wouldn't lower it)
    const held = level =>
        [...below].some(
            k => levelAt(k) === level && (eff.has(k) || [k, k - 1, k + 1, k - n, k + n].some(m => Math.abs(other(m) - level) < JOIN_EPS)),
        );
    if (steps) throw new Error(stepRefused(ground, s, own, steps.k, steps.m, steps.level, levelAt(steps.m), held(steps.level)));
    if (spills) throw new Error(spillRefused(ground, s, noun, spills, held(spills.level)));
    const levels = [...levelSet].sort((a, b) => b - a),
        bodies = levels.flatMap(l => patches(ground, levels.length === 1 ? below : new Set([...below].filter(k => levelAt(k) === l)), l));
    // (a canvas's sea carried from its area takes as many as the band did)
    if (bodies.length > bodiesMost(ground, s) + (framed ? SEA_BODIES_MAX : 0))
        throw new Error(`the ${noun} needs too many pieces of water: draw it in shorter pieces`);
    if (sea) seaPastEdge(ground, s, below, bodies, levelAt);
    return bodies;
}

/** Whether sample (i, j) lies on the sea's side of coast `s`'s line, carried straight on past its ends, or no further inland of
 *  it than its shelf is wide (a low shore's sea laps in). */
function seaSide(s) {
    const p = curvePath(s.anchors),
        far = (a, b) => {
            const l = dm.hypot(a.x - b.x, a.y - b.y) || 1;
            return { x: a.x + ((a.x - b.x) / l) * 1000, y: a.y + ((a.y - b.y) / l) * 1000 };
        },
        line = [far(p[0], p[1]), ...p, far(p.at(-1), p.at(-2))],
        left = s.sea === 'left' ? 1 : -1;
    return (i, j) => {
        const x = i * SPACING,
            y = j * SPACING;
        let best = Infinity,
            side = 0;
        for (let q = 0; q + 1 < line.length; q++) {
            const a = line[q],
                dx = line[q + 1].x - a.x,
                dy = line[q + 1].y - a.y,
                t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))),
                ex = x - a.x - t * dx,
                ey = y - a.y - t * dy,
                d = ex * ex + ey * ey;
            if (d < best) {
                best = d;
                side = dx * (y - a.y) - dy * (x - a.x);
            }
        }
        return side * left > 0 || best <= s.bank * s.bank;
    };
}

/**
 * Coast `s`'s sea, or stream `s`'s water, past the area's edge: the band ground its water runs on over, from the bed samples
 * under it on the edge (`below`, each at `levelAt`), as bodies of one band tile's piece each (seeded past the edge: band.js
 * floodWater floods them there, as the engine floods its halo), added to `bodies`. Held to its pieces as a stream's are to its
 * own, ground changed later beyond them takes none of its water. Throws when that water would run onto band ground it didn't
 * cut: past its shore or its banks.
 */
function seaPastEdge(ground, s, below, bodies, levelAt) {
    const band = ground.band,
        n = band.n,
        bx = band.nx,
        coast = s.shape === 'coast',
        mine = new Set([...(coast ? coastBandOf(ground, s) : streamBandOf(ground, s)).keys(), ...(s.bandKept ?? [])]),
        starts = new Map();
    for (const k of below) {
        const i = k % ground.nx,
            j = (k - i) / ground.nx;
        if (!(i === 0 || j === 0 || i === ground.nx - 1 || j === ground.ny - 1)) continue;
        const l = levelAt(k);
        if (!starts.has(l)) starts.set(l, []);
        starts.get(l).push((j + n) * bx + i + n);
    }
    // (past a coast's ends its bed eases back up to the land, but scenery on the sea's side that lies low is sea all the same:
    // the band filled again from an edge the coast already cut is low there, and refusing it refused every stream near the coast)
    // (not against low ground in the area it doesn't cover: its water would stand there like a wall)
    const side = coast ? seaSide(s) : () => false,
        dry = (i, j, level) =>
            [
                [i - 1, j],
                [i + 1, j],
                [i, j - 1],
                [i, j + 1],
            ].some(([p, q]) => {
                if (p < 0 || q < 0 || p >= ground.nx || q >= ground.ny) return false;
                const k = q * ground.nx + p;
                return ground.heights[k] < level && !below.has(k);
            }), // prettier-ignore
        atSea = (i, j, level) => side(i, j) && !dry(i, j, level);
    const all = [];
    // (highest first: a stepped stream's lower water doesn't take a sample its higher water reached)
    const taken = new Set();
    for (const level of [...starts.keys()].sort((a, b) => b - a)) {
        const seen = new Set(),
            stack = starts.get(level);
        let out = null;
        while (stack.length) {
            const k = stack.pop(),
                i = k % bx,
                j = (k - i) / bx;
            for (const m of [i > 0 ? k - 1 : -1, i < bx - 1 ? k + 1 : -1, j > 0 ? k - bx : -1, j < band.ny - 1 ? k + bx : -1]) {
                if (m < 0 || seen.has(m) || taken.has(m) || band.inArea(m % bx, Math.floor(m / bx), ground) || !(band.heights[m] < level))
                    continue;
                if (!mine.has(m) && !atSea((m % bx) - n, Math.floor(m / bx) - n, level)) {
                    out = lowest(out, m, band.heights[m], level);
                    continue;
                }
                seen.add(m);
                stack.push(m);
            }
        }
        if (out) {
            const x = ((out.m % bx) - n) * SPACING,
                y = (Math.floor(out.m / bx) - n) * SPACING;
            throw new Error(
                `the ${s.shape ?? 'stream'}'s water would run out ${coast ? 'past its shore' : 'of its bed'} beyond the area's edge, at (${x.toFixed(1)}, ${y.toFixed(1)}), ${lowerTo(out, sectionOf(s, level))}`,
            );
        }
        for (const m of seen) taken.add(m);
        all.push(...patches({ nx: bx, ny: band.ny }, seen, level, band.heights));
    }
    if (all.length > SEA_BODIES_MAX)
        throw new Error(
            `the ${coast ? "coast's sea" : "stream's water"} past the area's edge needs too many pieces of water: draw it shorter`,
        );
    for (const b of all) bodies.push({ ...b, i: b.i - n, j: b.j - n, bounds: b.bounds.map(v => v - n) });
}

/** The bodies holding water `level` over samples `below` (each under it): one for each 4-connected piece within a tile, held
 *  to the piece's rectangle, so it floods that piece and no more. In sample order, so the same stream makes the same bodies.
 *  With `heights`, each is seeded at its piece's lowest sample (the band's, saved to the centimetre, may round one up to the
 *  level), else its first. */
function patches(area, below, level, heights = null) {
    const n = area.nx,
        // (a mask for a coast's, most of a canvas; a Set for a stream's few)
        big = below.size > STREAM_SAMPLES_MAX,
        mask = big ? new Uint8Array(n * area.ny) : null,
        set = big ? null : new Set(),
        seen = k => (big ? mask[k] === 1 : set.has(k)),
        see = k => {
            if (big) mask[k] = 1;
            else set.add(k);
        },
        out = [];
    const p = patch(),
        tile = k => Math.floor((k % n) / p) + 65536 * Math.floor(Math.floor(k / n) / p);
    for (const k of below.ascending ?? [...below].sort((a, b) => a - b)) {
        if (seen(k)) continue;
        const t = tile(k),
            stack = [k];
        let i0 = Infinity,
            j0 = Infinity,
            i1 = -1,
            j1 = -1,
            seed = k;
        see(k);
        const visit = q => {
            if (below.has(q) && !seen(q) && tile(q) === t) {
                see(q);
                stack.push(q);
            }
        };
        while (stack.length) {
            const m = stack.pop(),
                i = m % n,
                j = (m / n) | 0;
            if (heights && (heights[m] < heights[seed] || (heights[m] === heights[seed] && m < seed))) seed = m;
            i0 = Math.min(i0, i);
            i1 = Math.max(i1, i);
            j0 = Math.min(j0, j);
            j1 = Math.max(j1, j);
            if (i > 0) visit(m - 1);
            if (i < n - 1) visit(m + 1);
            if (j > 0) visit(m - n);
            if (j < area.ny - 1) visit(m + n);
        }
        out.push({ i: seed % n, j: (seed / n) | 0, level, bounds: [i0, j0, i1, j1] });
    }
    return out;
}

/** The samples of each stream whose height has changed from what the stream cut it to are the builder's now, for good (even
 *  if a later edit puts the same height back): marked so (a fourth 0). After every edit that isn't a stream's. Whether any
 *  was. `carved(k)`: whether the height at sample `k` is as an entrance's carving left it, a cut the stream still lies under. */
export function releaseStreams(area, carved = () => false) {
    let any = false;
    // (top first: under a stream drawn over it, as a stream into a coast's sea, the height shown is that one's, not the builder's;
    // but where that one's is the builder's, so it is in every stream under it, or taking it away would lay theirs back)
    const over = new Uint8Array(area.heights.length);
    for (let i = area.curves.length - 1; i >= 0; i--) {
        const c = area.curves[i];
        if (c.featureKind !== 'stream') continue;
        // (a levelled road drawn over the bed lies on it, as roads lie on roads: not the builder's change)
        for (const e of c.bed) {
            const k = e[0];
            if (e[3] !== 0 && (over[k] === 2 || (!over[k] && area.heights[k] !== e[2] && !roadLevelAt(area, k) && !carved(k)))) {
                e[3] = 0;
                any = true;
            }
        }
        for (const e of c.bed) if (over[e[0]] !== 2) over[e[0]] = e[3] === 0 ? 2 : 1;
    }
    return any;
}

/** Whether body `body` of the area's water is a stream's (its level is the stream's to change). */
export const streamWater = (area, body) => !!body && streamsOf(area).some(c => c.water.includes(body.id));

/**
 * A bed of more samples than a stream holds (a lake's or a coast's, which may be most of the area), as a saved area keeps it:
 * `{ runs: [[first, count], ...], under, cut, free }`, `under` and `cut` base64 of its Float32 heights in the runs' order, as a
 * road keeps its heights (a tenth of the size of numbers in JSON), and `free` the runs of samples the builder changed by hand
 * (those of four). A smaller one is saved as it is, so a file without one reads as before.
 */
function packBed(bed) {
    const runs = [],
        free = [],
        under = new Float32Array(bed.length),
        cut = new Float32Array(bed.length);
    const run = (list, k) => {
        const t = list.at(-1);
        if (t && t[0] + t[1] === k) t[1]++;
        else list.push([k, 1]);
    };
    bed.forEach((e, n) => {
        run(runs, e[0]);
        if (e.length === 4) run(free, e[0]);
        under[n] = e[1];
        cut[n] = e[2];
    });
    const b64 = v => toBase64(new Uint8Array(v.buffer));
    return { runs, under: b64(under), cut: b64(cut), ...(free.length && { free }) };
}

/** The bed `v` packed as packBed's, as [sample, under, cut(, 0)] entries; `v` itself when it isn't one (validStream refuses it). */
function unpackBed(v) {
    if (Array.isArray(v) || typeof v?.under !== 'string' || typeof v.cut !== 'string' || !Array.isArray(v.runs)) return v;
    try {
        const under = new Float32Array(fromBase64(v.under).buffer),
            cut = new Float32Array(fromBase64(v.cut).buffer),
            free = new Set(),
            bed = [];
        if (v.free !== undefined && !Array.isArray(v.free)) return v;
        for (const [first, count] of v.free ?? []) {
            if (!Number.isInteger(first) || !Number.isInteger(count) || count < 1 || free.size + count > under.length) return v;
            for (let k = first; k < first + count; k++) free.add(k);
        }
        for (const [first, count] of v.runs) {
            if (!Number.isInteger(first) || !Number.isInteger(count) || count < 1 || bed.length + count > under.length) return v;
            for (let k = first; k < first + count; k++) {
                const n = bed.length;
                bed.push(free.has(k) ? [k, under[n], cut[n], 0] : [k, under[n], cut[n]]);
            }
        }
        return bed.length === under.length && under.length === cut.length ? bed : v;
    } catch {
        return v;
    }
}

/** packBed's for each bed, and how many of its samples were the builder's then: releaseStreams marks more in place, never
 *  fewer, so a count still the same is the same bed (each save packs again only what changed: a coast's takes seconds). */
const packed = new WeakMap();
function packedBed(bed) {
    let free = 0;
    for (const e of bed) if (e.length === 4) free++;
    const was = packed.get(bed);
    if (was?.free === free) return was.v;
    const v = packBed(bed);
    packed.set(bed, { free, v });
    return v;
}

/** Curves `list` as an area's file keeps them: big beds packed (packBed). */
export const curvesForSave = list =>
    list.map(c => (c.featureKind === 'stream' && c.bed?.length > STREAM_SAMPLES_MAX ? { ...c, bed: packedBed(c.bed) } : c));

/** Curves `list` as a file kept them (curvesForSave's), their beds as records hold them: anything else as it was. */
export const curvesFromSave = list =>
    Array.isArray(list)
        ? list.map(c => (c?.featureKind === 'stream' && c.bed && !Array.isArray(c.bed) ? { ...c, bed: unpackBed(c.bed) } : c))
        : list;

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
    if (c.faces !== undefined && !(finite(c.faces) && c.faces > 0)) return false;
    if (c.fromFirst !== undefined && c.fromFirst !== true) return false;
    if (!Array.isArray(c.water) || !c.water.every(Number.isInteger)) return false;
    // (a coast or a stream on a canvas made from an area holds its sea or channel past the edge as bed too, and where that area
    // was: roads.js curvesOnto)
    if (!Array.isArray(c.bed) || c.bed.length > (c.frame || c.carried || c.shape ? samples : STREAM_SAMPLES_MAX)) return false;
    if (c.frame !== undefined) {
        const f = c.frame;
        if (c.shape === 'lake' || !Array.isArray(f) || f.length !== 4 || !f.every(v => Number.isInteger(v) && v >= 0)) return false;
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
    // (where it steps down into lower water: [from, to, level], metres along its line, in order, joins.js)
    if (c.mouths !== undefined) {
        if (c.shape !== undefined || c.level == null || !Array.isArray(c.mouths) || !c.mouths.length || c.mouths.length > MOUTHS_MAX)
            return false;
        let end = -Infinity;
        for (const m of c.mouths) {
            if (!Array.isArray(m) || m.length !== 3 || !m.every(finite) || !(m[0] >= end && m[0] <= m[1])) return false;
            end = m[1];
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
