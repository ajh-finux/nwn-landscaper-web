// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's curves' heights as one stack, as their paint is: each road levelled (roads.js) and each stream cut
// (streams.js) is a layer over the ground beneath it, in the order of area.curves (drawn later, on top). A curve drawn,
// changed or removed is planned here (planStack) on a copy of the heights first, so one that can't be made changes nothing:
// the curves over it that it reaches are taken off (peeled, top first), it is laid in its place (a changed road goes on top,
// as its paint does; a changed stream keeps its place, under the roads drawn over it since), and they are laid again in order,
// each over the ground beneath it now. A road over a stream keeps the level of the ground without the stream (it crosses flat)
// and fills the bed under it wherever the stream runs now, giving the bed back when it goes; a stream gone, the road lies on
// the ground again. A road with `ford` dips through the streams under it instead (roads.js fordProfile), its dip laid again
// wherever it reaches; a stream drawn or changed goes under the fords it crosses (commands.js), so it is forded whichever came
// first, and the curves over its new place are taken off and laid again as over a stream changed in its place.
//
// Each curve keeps, for every sample it owns, the height beneath it and the height it made. Taking it off puts back the one
// below's height (or the one beneath it, when none below owns the sample), and only where its own still shows. Laid again, a
// curve takes only samples it owned or the ground beneath it changed at, so a height the builder changed by hand since (taken
// from every curve, releaseStreams and roads.js watchCurves) stays theirs. Last, every wet stream the change reaches holds its
// water again over the ground as it now is (streams.js streamBodies): a road across it above the water stops it, below it is
// a ford, and one it would run out along is refused.

import {
    curvePath,
    pathReach,
    roadHeightsOf,
    withRoadHeights,
    roadLevelPlan,
    roadLevelAt,
    curveName,
    curveNoun,
    BAND_NEAR,
    SHOULDER_MAX,
} from './roads.js';
import { SPACING } from './area.js';
import { cutStream, streamBodies, streamReach, bedPath, FLOOD_WORK_MAX } from './streams.js';
import { widest } from './sections.js';
import { cliffPlan } from './cliffs.js';
import { coastBandOf, coastBanksOf, frameBandOf } from './lakes.js';

/** The heights curve `c` owns as Maps, sample to [beneath, its own]: `{ area, band }` (a stream's: its bed, but what the builder
 *  changed by hand). */
function ownedOf(c) {
    const out = { area: new Map(), band: new Map() };
    if (c.featureKind === 'stream') {
        for (const e of c.bed) if (e[3] !== 0) out.area.set(e[0], [e[1], e[2]]);
        // (a coast's sea past the area's edge: kept as a road keeps its band heights)
        const b = roadHeightsOf(c).band;
        if (b) for (let n = 0; n < b.keys.length; n++) out.band.set(b.keys[n], [b.under[n], b.own[n]]);
        return out;
    }
    const { area, band } = roadHeightsOf(c);
    for (const [o, m] of [
        [area, out.area],
        [band, out.band],
    ])
        if (o) for (let n = 0; n < o.keys.length; n++) m.set(o.keys[n], [o.under[n], o.own[n]]);
    return out;
}

/** A change (m) under which a sample a road laid again may not take is left out of bankRoom's reckoning. */
const CUT_NEAR = 0.01;

/**
 * How far (m) each of `keys` (grid `grid`'s) lies from the nearest of `cut`, the samples a road laid again reaches but may not
 * take (none of its own there before, and the ground beneath unchanged: a builder's own), up to `most`: a Map, key to metres.
 * A levelled road's bank widens when the ground beneath it rises, as under a cliff made taller; cut off there, it left a step
 * a metre high across the grass, a wall the game's paths went round. Its bank eases out within this room instead.
 */
function bankRoom(grid, keys, cut, most) {
    const nx = grid.nx,
        ny = grid.heights.length / nx,
        R = Math.ceil(most / SPACING),
        want = new Set(keys),
        room = new Map();
    for (const c of cut) {
        const ci = c % nx,
            cj = (c - ci) / nx;
        for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
            for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
                const k = j * nx + i;
                if (!want.has(k)) continue;
                const d = Math.hypot(i - ci, j - cj) * SPACING;
                if (d <= most && !(room.get(k) <= d)) room.set(k, d);
            }
    }
    return room;
}

/** Whether curve `c` changes heights (a cliff is one more layer, laid as a levelled road is: cliffs.js cliffPlan). */
const levels = c => c.featureKind === 'stream' || c.featureKind === 'cliff' || !!c.level;

/**
 * The heights, curves and water after `before` (area.curves now) becomes `after` (the same records, but curve `id`'s new
 * record in its place or on top, or gone), each curve's heights laid in order over the ground beneath it: `{ heights, band
 * (heights, or null), curves, water, rect (the area's changed samples, or null), bandChanged }`. Works on copies; throws, having
 * changed nothing, when a stream can't be cut or hold its water there.
 */
export function planStack(area, before, after, id) {
    const O = before.find(c => c.id === id) ?? null,
        N = after.find(c => c.id === id) ?? null;
    const ground = Object.create(area);
    ground.heights = area.heights.slice();
    if (area.band) {
        ground.band = Object.create(area.band);
        ground.band.heights = area.band.heights.slice();
    }
    const grid = g => (g === 'area' ? ground : ground.band);
    const owns = new Map(),
        ownedBy = c => {
            if (!owns.has(c)) owns.set(c, ownedOf(c));
            return owns.get(c);
        };

    // Which curves over the changed one it reaches: those owning a sample (or the next one) whose ground beneath them changes.
    // (`above`: the first curve over its new place, when it goes under others: a stream in its place, or under a ford)
    const lo = O ? before.indexOf(O) : before.length,
        at = N ? after.indexOf(N) : -1,
        above = at >= 0 && at + 1 < after.length ? before.indexOf(after[at + 1]) : before.length,
        inPlace = !!N && above < before.length;
    const reached = { area: new Set(), band: new Set() };
    const reach = c => {
        for (const g of ['area', 'band']) for (const k of ownedBy(c)[g].keys()) reached[g].add(k);
    };
    if (O) reach(O);
    // (a stream or a cliff changed in its place, or a stream drawn under a ford, cuts or raises under the curves over it,
    // anywhere it may reach)
    if (inPlace && N.featureKind === 'cliff')
        for (const p of cliffPlan(area, N)) for (const k of p.keys) reached[p.band ? 'band' : 'area'].add(k);
    else if (inPlace && levels(N))
        for (const k of pathReach(
            area,
            N.featureKind === 'stream' ? bedPath(N) : curvePath(N.anchors),
            N.featureKind === 'stream' ? streamReach(N) : widest(N) / 2 + 16,
        ).keys)
            reached.area.add(k);
    // (a coast changed in its place cuts under the curves over it past the area's edge too)
    if (inPlace && N.shape === 'coast' && area.band)
        for (const m of [coastBandOf(area, N), coastBanksOf(area, N)]) for (const k of m.keys()) reached.band.add(k);
    // (and on a canvas, past its old area's edge)
    const frame = N?.shape === 'coast' ? (O?.frame ?? N.frame) : undefined;
    if (inPlace && frame && !area.band) {
        const f = frameBandOf(area, { ...N, frame });
        for (const m of [f.bed, f.banks]) for (const k of m.keys()) reached.area.add(k);
    }
    const nx = area.nx,
        bx = area.band?.nx ?? 0;
    const touches = c => {
        const o = ownedBy(c);
        for (const [g, n] of [
            ['area', nx],
            ['band', bx],
        ])
            for (const k of o[g].keys())
                if (reached[g].has(k) || reached[g].has(k - 1) || reached[g].has(k + 1) || reached[g].has(k - n) || reached[g].has(k + n))
                    return true;
        return false;
    };
    const peel = new Set(O && levels(O) ? [O] : []);
    for (let q = Math.min(lo + 1, above); q < before.length; q++) {
        const c = before[q];
        if (c !== O && levels(c) && touches(c)) {
            peel.add(c);
            reach(c);
        }
    }

    // Peeled, top first: each sample a curve still shows goes back to the curve below it, or the ground beneath it.
    for (const c of [...peel].sort((a, b) => before.indexOf(b) - before.indexOf(a))) {
        const at = before.indexOf(c);
        for (const g of ['area', 'band']) {
            const G = grid(g);
            for (const [k, [under, own]] of ownedBy(c)[g]) {
                const cur = G.heights[k];
                if (!(g === 'band' ? Math.abs(cur - own) <= BAND_NEAR : cur === own)) continue;
                let v = under;
                for (let q = at - 1; q >= 0; q--) {
                    const e = ownedBy(before[q])[g].get(k);
                    if (e) {
                        v = e[1];
                        break;
                    }
                }
                G.heights[k] = v;
            }
        }
    }

    // Laid again in order, the changed one in its place. Each takes only the samples it owned, or whose ground beneath it
    // changed (`moved`: what the curves under it owned before and own now), but the changed one, which takes its whole width.
    const moved = { area: new Set(), band: new Set() };
    const mark = o => {
        for (const g of ['area', 'band']) for (const k of o[g].keys()) moved[g].add(k);
    };
    if (O) mark(ownedBy(O));
    const streams = after.filter(c => c.featureKind === 'stream'),
        cut = new Set(),
        out = after.slice();
    for (let q = 0; q < out.length; q++) {
        const c = out[q];
        if (c !== N && !peel.has(c)) continue;
        if (c === N && !levels(N)) continue;
        const was = c === N ? null : ownedBy(c),
            take = g => k => !was || was[g].has(k) || moved[g].has(k);
        let next;
        if (c.featureKind === 'stream') {
            const others = new Map();
            for (const s of streams) if (s.id !== c.id) for (const [k] of s.bed) others.set(k, curveName(s));
            const old = (c === N ? O : c)?.bed ?? [],
                // (the band ground the builder changed by hand stays theirs, as the released bed samples do)
                kept = (c === N ? O : c)?.shape === 'coast' && c.shape === 'coast' ? ((c === N ? O : c).bandKept ?? []) : [],
                keep = new Set(kept),
                // (on a canvas made from its area, the coast keeps where that area was: its sea past there is the band's)
                frame = c.shape === 'coast' ? (c === N ? O : c)?.frame : undefined,
                s = frame ? { ...c, frame } : c;
            const bed = cutStream(ground, s, {
                take: take('area'),
                takeBand: k => !keep.has(k) && take('band')(k),
                released: new Set(old.filter(e => e[3] === 0).map(e => e[0])),
                others,
                old: new Set(old.map(e => e[0])),
                strict: c === N,
            });
            // (a stream cut again over changed ground keeps what the builder changed by hand; a coast changed on a canvas too,
            // past its old area's edge, as the band keeps it)
            const has = new Set(bed.map(b => b[0])),
                past = c === N && frame ? frameBandOf(ground, s).outside : null;
            for (const e of old) if (e[3] === 0 && !has.has(e[0]) && (c !== N || past?.(e[0]))) bed.push(e);
            const band = bed.band;
            delete bed.band;
            next = { ...s, bed: bed.sort((a, b) => a[0] - b[0]) };
            if (kept.length) next.bandKept = kept;
            if (band.keys.length || c.bandHeights !== undefined) next = withRoadHeights(next, { keys: [], under: [], own: [] }, band);
            cut.add(next.id);
        } else {
            const parts = { area: { keys: [], under: [], own: [] }, band: { keys: [], under: [], own: [] } };
            // (its level read from the ground without the streams under it, where they show: it crosses them flat)
            let bare = ground;
            const beds = new Map();
            for (let b = 0; b < q; b++) {
                const s = out[b];
                if (s.featureKind !== 'stream') continue;
                if (bare === ground) {
                    bare = Object.create(ground);
                    bare.heights = ground.heights.slice();
                }
                for (const e of s.bed)
                    if (e[3] !== 0 && bare.heights[e[0]] === e[2]) {
                        bare.heights[e[0]] = e[1];
                        beds.set(e[0], s);
                    }
            }
            for (const p of c.featureKind === 'cliff' ? cliffPlan(ground, c) : roadLevelPlan(ground, c, bare, beds)) {
                // (a ford's dip is laid again wherever it reaches, as the streams under it may have moved it)
                const g = p.band ? 'band' : 'area',
                    t = take(g),
                    ok = p.ford ? k => t(k) || p.ford.has(k) : t,
                    o = parts[g];
                const vals = [],
                    cut = new Set();
                for (let n = 0; n < p.keys.length; n++) {
                    const k = p.keys[n],
                        now = p.grid.heights[k],
                        v = p.value(n, now);
                    if (ok(k)) vals.push([k, now, v, n]);
                    else if (Math.abs(v - now) > CUT_NEAR) cut.add(k);
                }
                // (a road's bank, never its bed, eases out before ground it may not take)
                if (cut.size && p.bank) {
                    const room = bankRoom(
                        p.grid,
                        vals.filter(e => p.bank(e[3])).map(e => e[0]),
                        cut,
                        SHOULDER_MAX,
                    );
                    for (const e of vals) if (room.has(e[0])) e[2] = p.value(e[3], e[1], room.get(e[0]));
                }
                for (const [k, now, v] of vals) {
                    o.keys.push(k);
                    o.under.push(now);
                    o.own.push(v);
                    p.grid.heights[k] = v;
                }
            }
            next = withRoadHeights(c, parts.area, parts.band);
        }
        if (was) mark(was);
        mark(ownedOf(next));
        owns.set(next, ownedOf(next));
        out[q] = next;
    }

    // The water: every wet stream the change reaches holds it again over the ground as it is now.
    ground.curves = out;
    const rect = changed(area.heights, ground.heights, nx);
    const changedKeys = new Set();
    if (rect) for (let k = 0; k < ground.heights.length; k++) if (ground.heights[k] !== area.heights[k]) changedKeys.add(k);
    let water = area.water.filter(b => !(O?.water ?? []).includes(b.id));
    const fresh = [];
    let nextId = Math.max(0, ...area.water.map(b => (Number.isInteger(b.id) ? b.id : 0))) + 1;
    for (let q = 0; q < out.length; q++) {
        const s = out[q];
        if (s.featureKind !== 'stream') continue;
        const mine = s.id === id;
        if (!mine && !cut.has(s.id) && !s.bed.some(e => changedKeys.has(e[0]))) continue;
        let bodies;
        try {
            bodies = streamBodies(ground, s, k => roadLevelAt(ground, k));
        } catch (e) {
            // (the curve being drawn has no number yet to the builder)
            if (e.curve && e.curve.id === id && N) throw new Error(`the ${curveNoun(N)}${e.message.slice(curveName(N).length)}`);
            if (mine || e.curve) throw e;
            throw new Error(`stream ${s.id} couldn't keep its water then: ${e.message}`);
        }
        // (a stream drawn or changed takes new ids, as it always has; one only flooded again keeps its own)
        const had = mine ? [] : s.water.map(w => area.water.find(b => b.id === w)).filter(Boolean);
        const same =
            !mine &&
            had.length === bodies.length &&
            had.every(
                (b, n) =>
                    b.i === bodies[n].i && b.j === bodies[n].j && b.level === bodies[n].level && `${b.bounds}` === `${bodies[n].bounds}`,
            );
        if (same) continue;
        const gone = new Set(s.water);
        water = water.filter(b => !gone.has(b.id));
        const ids = bodies.map((_b, n) => (n < had.length ? had[n].id : nextId++));
        fresh.push(...bodies.map((b, n) => ({ ...b, bounds: [...b.bounds], id: ids[n] })));
        out[q] = { ...s, water: ids };
    }
    // (a new stream's or one changed in its place, with no body before, takes ids after every other)
    water = [...water, ...fresh];

    // Other water stays out of every stream cut here: streams don't join lakes or rivers yet.
    if (cut.size) {
        const beds = new Set(),
            own = new Set();
        for (const s of out)
            if (cut.has(s.id)) {
                for (const e of s.bed) beds.add(e[0]);
                for (const w of s.water) own.add(w);
            }
        const rest = water.filter(b => !own.has(b.id));
        if (rest.length * area.heights.length > FLOOD_WORK_MAX) throw new Error('the area has too much water to check a stream against');
        for (const b of rest) {
            const wet = ground.flood(b);
            for (const k of beds)
                if (wet[k])
                    throw new Error(
                        `the ${curveNoun(out.find(s => cut.has(s.id) && s.bed.some(e => e[0] === k)) ?? {})} meets other water: keep it apart (it doesn't join other water yet)`,
                    );
        }
    }
    const bandChanged = !!area.band && !!changed(area.band.heights, ground.band.heights, bx);
    return { heights: ground.heights, band: area.band ? ground.band.heights : null, curves: out, water, rect, bandChanged };
}

/** The rectangle of samples where `b` differs from `a` (grids `nx` a row), or null. */
function changed(a, b, nx) {
    let r = null;
    for (let k = 0; k < a.length; k++) {
        if (a[k] === b[k]) continue;
        const i = k % nx,
            j = (k - i) / nx;
        r = r
            ? { i0: Math.min(r.i0, i), i1: Math.max(r.i1, i), j0: Math.min(r.j0, j), j1: Math.max(r.j1, j) }
            : { i0: i, i1: i, j0: j, j1: j };
    }
    return r;
}
