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
// first, and the curves over its new place are taken off and laid again as over a stream changed in its place; any other
// levelled road goes under the wet streams it crosses (a causeway), so they cut through it whichever came first. A road's bank
// cut back into the ground beside it keeps what holds the water of the streams under it (a section up a step keeps its banks).
//
// Each curve keeps, for every sample it owns, the height beneath it and the height it made. Taking it off puts back the one
// below's height (or the one beneath it, when none below owns the sample), and only where its own still shows. Laid again, a
// curve takes only samples it owned or the ground beneath it changed at, so a height the builder changed by hand since (taken
// from every curve, releaseStreams and roads.js watchCurves) stays theirs; a cliff's lift alone comes off it (unlift). Last, every wet stream the change reaches holds its
// water again over the ground as it now is (streams.js streamBodies): a road across it above the water stops it, below it is
// a ford, and one it would run out along is refused.

import {
    curvePath,
    reachSet,
    roadHeightsOf,
    withRoadHeights,
    roadLevelPlan,
    roadLevelAt,
    waterHolds,
    bankRoom,
    curveName,
    curveNoun,
    BAND_NEAR,
    SHOULDER_MAX,
} from './roads.js';
import {
    cutStream,
    streamBodies,
    streamReach,
    bedPath,
    streamBandOf,
    streamBandBanks,
    bedSamplesOf,
    MOUTHS_MAX,
    frameStreamOf,
} from './streams.js';
import { widest } from './sections.js';
import { cliffPlan } from './cliffs.js';
import { coastBandOf, coastBanksOf, frameBandOf } from './lakes.js';
import { waterNow, plannedWater, mouthsOf, withMouths, solveWater, pondsOf } from './joins.js';

/** The heights curve `c` owns as Maps, sample to [sample, beneath, its own] (a stream's its bed's entries themselves): `{ area,
 *  band }` (a stream's: its bed, but what the builder changed by hand). */
function ownedOf(c) {
    const out = { area: new Map(), band: new Map() };
    if (c.featureKind === 'stream') {
        for (const e of c.bed) if (e[3] !== 0) out.area.set(e[0], e);
        // (a coast's sea past the area's edge: kept as a road keeps its band heights)
        const b = roadHeightsOf(c).band;
        if (b) for (let n = 0; n < b.keys.length; n++) out.band.set(b.keys[n], [b.keys[n], b.under[n], b.own[n]]);
        return out;
    }
    const { area, band } = roadHeightsOf(c);
    for (const [o, m] of [
        [area, out.area],
        [band, out.band],
    ])
        if (o) for (let n = 0; n < o.keys.length; n++) m.set(o.keys[n], [o.keys[n], o.under[n], o.own[n]]);
    return out;
}

/** A change (m) under which a sample a road laid again may not take is left out of bankRoom's reckoning. */
const CUT_NEAR = 0.01;

/**
 * The plans of levelled road `list[q]` laid over `ground` (roads.js roadLevelPlan) under the curves after it in `list`: its level
 * read from the ground without the streams under it, where they show (it crosses them flat), and its bank keeping the water of
 * the wet streams under and over it, whichever was drawn first (`N`, the changed one, by the bed it will cut).
 */
function roadPlans(ground, list, q, N) {
    let bare = ground;
    const beds = new Map(),
        streams = list
            .slice(q + 1)
            .flatMap(s => (s.featureKind !== 'stream' || s.level == null ? [] : [s === N ? { ...s, bed: undefined } : s]));
    for (let b = 0; b < q; b++) {
        const s = list[b];
        if (s.featureKind !== 'stream') continue;
        streams.push(s);
        if (bare === ground) {
            bare = Object.create(ground);
            bare.heights = ground.heights.slice();
        }
        for (const e of s.bed ?? [])
            if (e[3] !== 0 && bare.heights[e[0]] === e[2]) {
                bare.heights[e[0]] = e[1];
                beds.set(e[0], s);
            }
    }
    return roadLevelPlan(ground, list[q], bare, beds, streams);
}

/**
 * The samples levelled road `list[q]` reached when last laid (roadPlans' keys, by grid), over the ground it was laid on: the
 * area with the curves over it and its own heights taken off (`ownedBy`: a curve's owned heights, stack.js ownedOf).
 */
function reachOf(area, list, q, ownedBy) {
    const ground = Object.create(area);
    ground.heights = area.heights.slice();
    if (area.band) {
        ground.band = Object.create(area.band);
        ground.band.heights = area.band.heights.slice();
    }
    for (let b = list.length - 1; b >= q; b--) {
        if (!levels(list[b])) continue;
        for (const [g, G] of [
            ['area', ground],
            ['band', ground.band],
        ])
            if (G)
                for (const [k, [, under, own]] of ownedBy(list[b])[g])
                    if (g === 'band' ? Math.abs(G.heights[k] - own) <= BAND_NEAR : G.heights[k] === own) G.heights[k] = under;
    }
    return Object.fromEntries(roadPlans(ground, list, q, null).map(p => [p.band ? 'band' : 'area', new Set(p.keys)]));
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
    // (a stream stepping down into water drawn beside it is laid before that water, whose banks may cut its sill: laid again
    // with its mouths found over the ground as that water left it)
    let fixed = new Map();
    // (the water there is now, but the changed curve's: the same every round)
    const now = waterNow(area, id);
    for (let round = 0; ; round++) {
        const plan = layStack(area, before, after, id, fixed, round < 3, now);
        if (!plan.retry) return plan;
        fixed = plan.retry;
    }
}

function layStack(area, before, after, id, fixed, retry, now) {
    const O = before.find(c => c.id === id) ?? null;
    // The water there is now, but the changed curve's (joins.js); and the wet streams the changed one's water would drain:
    // each steps down into it at a mouth, laid again in its place.
    const byId = new Map(before.map(c => [c.id, c])),
        stepping = new Set();
    {
        const M = after.find(c => c.id === id);
        if (M?.featureKind === 'stream' && M.level != null) {
            // (worked out at the first line stream beside it that needs it)
            let planned = null;
            const plannedNow = () => {
                planned ??= plannedWater(area, M, bedSamplesOf(area, M));
                return planned;
            };
            after = after.map(t => {
                if (t.featureKind !== 'stream' || t.shape || t.level == null || t.id === id || !before.includes(t)) return t;
                const under = new Map(t.bed.map(e => [e[0], e[1]])),
                    fresh = fixed.has(t.id)
                        ? fixed.get(t.id)
                        : mouthsOf(area, t, plannedNow(), k => under.get(k) ?? area.heights[k], new Map([...byId, [id, M]]));
                if (!fresh.length) return t;
                const mouths = withMouths(t.mouths, fresh);
                if (JSON.stringify(mouths) === JSON.stringify(t.mouths ?? [])) return t;
                // (a saved area keeps MOUTHS_MAX a stream at most: validStream)
                if (mouths.length > MOUTHS_MAX)
                    throw new Error(
                        `${curveName(t)} would step down into other water in more than ${MOUTHS_MAX} places: draw it in shorter pieces first`,
                    );
                stepping.add(t.id);
                return { ...t, mouths };
            });
        }
    }
    // (new water a stream steps down into goes under that stream, as if drawn first: the stream is laid over its banks, and the
    // same pieces make the same ground whichever was drawn first; only when no other curve drawn since reaches its ground, as
    // a road over it would then dam it: else it goes on top, and the stream's mouths are found again over it below)
    if (!O && stepping.size) {
        const M = after.find(c => c.id === id),
            first = after.findIndex(c => stepping.has(c.id)),
            mine = reachSet(area, bedPath(M), streamReach(M)),
            near = c => {
                const o = ownedOf(c);
                for (const k of o.area.keys()) if (mine.has(k)) return true;
                return false;
            };
        // (already under it, as when a ford took it below: it stays where it is)
        if (after.indexOf(M) > first && !after.slice(first).some(c => c !== M && !stepping.has(c.id) && levels(c) && near(c))) {
            after = after.filter(c => c !== M);
            after.splice(first, 0, M);
        }
    }
    const N = after.find(c => c.id === id) ?? null;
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
        above = at >= 0 && at + 1 < after.length ? before.findIndex(c => c.id === after[at + 1].id) : before.length,
        inPlace = !!N && above < before.length;
    const reached = { area: new Set(), band: new Set() };
    const reach = c => {
        for (const g of ['area', 'band']) for (const k of ownedBy(c)[g].keys()) reached[g].add(k);
    };
    if (O) reach(O);
    // (a cliff's lift is in ground changed by hand since too: it comes off there as well, so what lies over it is lifted first)
    const lifts = O?.featureKind === 'cliff' ? cliffPlan(area, O) : [];
    for (const p of lifts) for (const k of p.keys) reached[p.band ? 'band' : 'area'].add(k);
    // (a stream or a cliff changed in its place, or a stream drawn under a ford, cuts or raises under the curves over it,
    // anywhere it may reach)
    if (inPlace && N.featureKind === 'cliff')
        for (const p of cliffPlan(area, N)) for (const k of p.keys) reached[p.band ? 'band' : 'area'].add(k);
    else if (inPlace && levels(N)) {
        const r = reachSet(
            area,
            N.featureKind === 'stream' ? bedPath(N) : curvePath(N.anchors),
            N.featureKind === 'stream' ? streamReach(N) : widest(N) / 2 + 16,
        );
        // (a coast's sea reaches every sample)
        if (r.all) reached.area = r;
        else for (const k of r) reached.area.add(k);
    }
    // (a coast changed in its place cuts under the curves over it past the area's edge too)
    if (inPlace && N.shape === 'coast' && area.band)
        for (const m of [coastBandOf(area, N), coastBanksOf(area, N)]) for (const k of m.keys()) reached.band.add(k);
    // (and on a canvas, past its old area's edge)
    const frame = N?.featureKind === 'stream' && N.shape !== 'lake' ? (O?.frame ?? N.frame) : undefined;
    if (inPlace && frame && !area.band) {
        const f = (N.shape ? frameBandOf : frameStreamOf)(area, { ...N, frame });
        for (const m of [f.bed, f.banks]) for (const k of m.keys()) reached.area.add(k);
    }
    // (and a stream whose bed runs on out past it, its banks there too)
    if (inPlace && N.featureKind === 'stream' && !N.shape && area.band) {
        const b = streamBandOf(area, N);
        for (const k of b.keys()) reached.band.add(k);
        if (N.level != null && b.size) for (const k of streamBandBanks(area, N, b).keys()) reached.band.add(k);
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
    let from = Math.min(lo + 1, above);
    // (a wet stream drawn, changed, dried or taken away over a levelled road drawn before it: the road's bank keeps the banks
    // that hold the water of the streams over it, so where the stream's water was or will be, the road is laid again)
    const wetLine = s => s?.featureKind === 'stream' && s.level != null;
    if (wetLine(O) || wetLine(N)) {
        // (worked out at the first levelled road below it: a coast's is most of the area)
        let holds = null;
        const oAt = O ? before.indexOf(O) : -1;
        for (const t of before) {
            if (t.featureKind !== 'road' || !t.level) continue;
            const nAt = after.findIndex(c => c.id === t.id),
                below = (oAt >= 0 && before.indexOf(t) < oAt) || (at >= 0 && nAt >= 0 && nAt < at);
            if (!below) continue;
            let near = false;
            holds ??= waterHolds(area, [...(wetLine(O) ? [O] : []), ...(wetLine(N) ? [{ ...N, bed: undefined }] : [])]);
            for (const k of ownedBy(t).area.keys())
                if (holds.has(k)) {
                    near = true;
                    break;
                }
            if (!near) continue;
            peel.add(t);
            reach(t);
            from = Math.min(from, before.indexOf(t) + 1);
        }
    }
    for (const t of before)
        if (stepping.has(t.id)) {
            peel.add(t);
            reach(t);
            from = Math.min(from, before.indexOf(t) + 1);
        }
    for (let q = from; q < before.length; q++) {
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
            const G = grid(g),
                shows = new Map();
            for (const [k, [, under, own]] of ownedBy(c)[g]) {
                const cur = G.heights[k];
                if (!(g === 'band' ? Math.abs(cur - own) <= BAND_NEAR : cur === own)) continue;
                shows.set(k, under);
                let v = under;
                for (let q = at - 1; q >= 0; q--) {
                    const e = ownedBy(before[q])[g].get(k);
                    if (e) {
                        v = e[2];
                        break;
                    }
                }
                G.heights[k] = v;
            }
            if (c === O) for (const p of lifts) if ((p.band ? 'band' : 'area') === g) unlift(G, p, shows);
        }
    }

    // Laid again in order, the changed one in its place. Each takes only the samples it owned, or whose ground beneath it
    // changed (`moved`: what the curves under it owned before and own now), but the changed one, which takes its whole width.
    const moved = { area: new Set(), band: new Set() };
    const mark = o => {
        for (const g of ['area', 'band']) for (const k of o[g].keys()) moved[g].add(k);
    };
    if (O) mark(ownedBy(O));
    for (const p of lifts) for (const k of p.keys) moved[p.band ? 'band' : 'area'].add(k);
    const cut = new Set(),
        out = after.slice();
    const peeled = new Set([...peel].map(c => c.id));
    for (let q = 0; q < out.length; q++) {
        const c = out[q];
        if (c !== N && !peeled.has(c.id)) continue;
        if (c === N && !levels(N)) continue;
        const was = c === N ? null : ownedBy(c),
            take = g => k => !was || was[g].has(k) || moved[g].has(k);
        let next;
        if (c.featureKind === 'stream') {
            const old = (c === N ? O : c)?.bed ?? [],
                // (the band ground the builder changed by hand stays theirs, as the released bed samples do)
                kept = (c === N ? O : c)?.shape === c.shape ? ((c === N ? O : c)?.bandKept ?? []) : [],
                keep = new Set(kept),
                // (on a canvas made from its area, the coast keeps where that area was: its sea past there is the band's)
                frame = c.shape !== 'lake' ? (c === N ? O : c)?.frame : undefined,
                // (drawn or changed, where it meets lower water it steps down into it: joins.js; over water laid under it now,
                // its mouths found over the ground as that water left it)
                mouths =
                    c === N
                        ? mouthsOf(ground, c, now, k => ground.heights[k], byId)
                        : stepping.has(c.id) && N && out.findIndex(x => x.id === id) < q
                          ? mouthsOver(
                                ground,
                                byId.get(c.id),
                                now,
                                out.find(x => x.id === id),
                                byId,
                            )
                          : c.mouths,
                s = frame ? { ...c, frame } : { ...c };
            if (mouths?.length) s.mouths = mouths;
            else delete s.mouths;
            // (the ground beneath the levelled roads under it, where theirs still shows)
            const beneath = new Map();
            for (let b = q - 1; b >= 0; b--)
                if (out[b].featureKind === 'road' && out[b].level)
                    for (const [k, [, under, own]] of ownedBy(out[b]).area)
                        if (ground.heights[k] === own && !beneath.has(k)) beneath.set(k, under);
            const bed = cutStream(ground, s, {
                beneath: k => beneath.get(k),
                take: take('area'),
                takeBand: k => !keep.has(k) && take('band')(k),
                released: new Set(old.filter(e => e[3] === 0).map(e => e[0])),
                old: new Set(old.map(e => e[0])),
                strict: c === N,
            });
            // (a stream cut again over changed ground keeps what the builder changed by hand; a coast changed on a canvas too,
            // past its old area's edge, as the band keeps it)
            const free = old.filter(e => e[3] === 0);
            if (free.length) {
                const has = new Set(bed.map(b => b[0])),
                    past = c === N && frame ? (s.shape ? frameBandOf : frameStreamOf)(ground, s).outside : null;
                for (const e of free) if (!has.has(e[0]) && (c !== N || past?.(e[0]))) bed.push(e);
            }
            const band = bed.band;
            delete bed.band;
            next = { ...s, bed: bed.sort((a, b) => a[0] - b[0]) };
            if (kept.length) next.bandKept = kept;
            if (band.keys.length || c.bandHeights !== undefined) next = withRoadHeights(next, { keys: [], under: [], own: [] }, band);
            cut.add(next.id);
        } else {
            const parts = { area: { keys: [], under: [], own: [] }, band: { keys: [], under: [], own: [] } };
            // (a ford laid again takes too the ground its reach grows over, as when a stream under it goes and its dip with
            // it: ground it didn't reach before isn't ground the builder took from it by hand)
            const reached = was && c.ford ? reachOf(area, before, before.indexOf(byId.get(c.id)), ownedBy) : null;
            for (const p of c.featureKind === 'cliff' ? cliffPlan(ground, c) : roadPlans(ground, out, q, N)) {
                // (a ford's dip is laid again wherever it reaches, as the streams under it may have moved it)
                const g = p.band ? 'band' : 'area',
                    t = reached ? k => take(g)(k) || !reached[g]?.has(k) : take(g),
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
        out[q] = next;
        // (the ground beneath the curves laid again over it: none, none to mark, a coast's being most of a canvas)
        if (out.slice(q + 1).some(c => c === N || peeled.has(c.id))) {
            if (was) mark(was);
            mark(ownedBy(next));
        }
    }

    // (each stream stepping down into the changed one laid under it, a lake changed in its place: its mouths again, over the
    // ground as that one left it)
    const under = [...stepping].filter(t => out.findIndex(c => c.id === t) < out.findIndex(c => c.id === id));
    if (retry && N && under.length) {
        const M = out.find(c => c.id === id),
            water = new Map();
        for (const [k, v] of plannedWater(
            ground,
            M,
            M.bed.map(e => e[0]),
        ))
            if (ground.heights[k] < v.level) water.set(k, v);
        const again = new Map();
        for (const tid of under) {
            const t = out.find(c => c.id === tid),
                was = before.find(c => c.id === tid),
                bed = new Map(t.bed.map(e => [e[0], e])),
                under = k => {
                    const e = bed.get(k);
                    return e && ground.heights[k] === e[2] ? e[1] : ground.heights[k];
                },
                fresh = mouthsOf(ground, { ...t, mouths: was.mouths }, water, under, new Map([...byId, [id, M]])),
                used = fixed.get(tid) ?? null;
            const wider = fresh.map(f => {
                const u = used?.find(g => g[0] <= f[1] && f[0] <= g[1]);
                return u ? [Math.min(u[0], f[0]), Math.max(u[1], f[1]), Math.min(u[2], f[2])] : f;
            });
            if (JSON.stringify(withMouths(was.mouths, wider)) !== JSON.stringify(t.mouths ?? [])) again.set(tid, wider);
        }
        if (again.size) return { retry: new Map([...fixed, ...again]) };
    }

    // The water: every stream the change reaches holds it again over the ground as it is now, all together, so where two
    // waters meet they join, and higher water backs up a bed that meets it (joins.js solveWater).
    ground.curves = out;
    const rect = changed(area.heights, ground.heights, nx);
    let water = area.water.filter(b => !(O?.water ?? []).includes(b.id));
    const ponds = pondsOf(water, before),
        all = out.filter(c => c.featureKind === 'stream');
    const solved = solveWater(ground, all, ponds),
        // (a stream that opens into other water or is backed up by it: that water may have changed)
        joined = new Set(all.filter(s => s.mouths?.length || solved.get(s.id).eff.size).map(s => s.id));
    // Whether stream `sid` couldn't hold its water over the ground before the change.
    let solvedBefore = null;
    const failedBefore = sid => {
        const was = before.find(c => c.id === sid && c.featureKind === 'stream');
        if (!was) return false;
        solvedBefore ??= solveWater(
            area,
            before.filter(c => c.featureKind === 'stream'),
            pondsOf(area.water, before),
        );
        try {
            streamBodies(area, was, k => roadLevelAt(area, k), solvedBefore.get(sid));
            return false;
        } catch {
            return true;
        }
    };
    const fresh = [];
    let nextId = Math.max(0, ...area.water.map(b => (Number.isInteger(b.id) ? b.id : 0))) + 1;
    for (let q = 0; q < out.length; q++) {
        const s = out[q];
        if (s.featureKind !== 'stream') continue;
        const mine = s.id === id,
            j = solved.get(s.id),
            near = !!rect && s.bed.some(e => ground.heights[e[0]] !== area.heights[e[0]]);
        // (every wet stream floods again, as one drained or backed up elsewhere may change it; only those the change reaches
        // are refused)
        if (s.level == null && !j.eff.size && !(s.water ?? []).length) continue;
        let bodies;
        try {
            bodies = streamBodies(ground, s, k => roadLevelAt(ground, k), j);
        } catch (e) {
            // (one the change doesn't reach keeps its water as it was, and so does one that couldn't hold it before the change
            // either: else nothing could be drawn, moved or removed near it until that is mended)
            if (!mine && ((!cut.has(s.id) && !near && !joined.has(s.id)) || failedBefore(s.id))) continue;
            // (the curve being drawn has no number yet to the builder)
            if (e.curve && e.curve.id === id && N) throw new Error(`the ${curveNoun(N)}${e.message.slice(curveName(N).length)}`);
            if (mine || e.curve) throw e;
            throw new Error(`${curveName(s)} couldn't keep its water then: ${e.message}`);
        }
        // (a stream drawn or changed takes new ids, as it always has; one only flooded again keeps its own)
        const had = mine ? [] : (s.water ?? []).map(w => area.water.find(b => b.id === w)).filter(Boolean);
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
    const bandChanged = !!area.band && !!changed(area.band.heights, ground.band.heights, bx);
    return { heights: ground.heights, band: area.band ? ground.band.heights : null, curves: out, water, rect, bandChanged };
}

/**
 * Takes cliff plan `p`'s lift off the samples of `G` where what it made no longer shows (`shows`: those where it does, each with
 * the ground beneath): the builder changed them since, on top of the lift, so the change stays and the lift goes. Left in, a
 * cliff redrawn over smoothed ground stood on itself, twice as high. Never past the ground the cliff was laid on: ground
 * flattened below that had no lift left in it.
 */
function unlift(G, p, shows) {
    const free = [],
        near = [];
    let sign = 1;
    p.keys.forEach((k, n) => {
        const lift = p.value(n, 0),
            beneath = shows.get(k);
        if (Math.abs(lift) > 1) sign = Math.sign(lift);
        if (beneath !== undefined) near.push(beneath);
        else {
            free.push([k, lift]);
            if (Math.abs(lift) < 0.5) near.push(G.heights[k]);
        }
    });
    if (!free.length || !near.length) return;
    const ground = near.reduce((a, b) => (sign * b < sign * a ? b : a));
    for (const [k, lift] of free) {
        const now = G.heights[k],
            least = sign * now < sign * ground ? now : ground,
            bare = Math.fround(now - lift);
        // (a rough top's small dips the other way too)
        G.heights[k] = sign * lift <= 0 ? bare : sign * bare < sign * least ? least : bare;
    }
}

/**
 * Stream `t`'s mouths (its record before the change) laid over `ground` after water `M` (the changed curve, laid under it):
 * where it meets `M`'s water or the other water there is (`now`), with the mouths it had elsewhere. Throws past MOUTHS_MAX.
 */
function mouthsOver(ground, t, now, M, byId) {
    const water = new Map(now);
    if (M?.level != null)
        for (const [k, v] of plannedWater(
            ground,
            M,
            M.bed.map(e => e[0]),
        ))
            if (ground.heights[k] < v.level && !(water.get(k)?.level >= v.level)) water.set(k, v);
    const fresh = mouthsOf(ground, t, water, k => ground.heights[k], new Map([...byId, [M.id, M]])),
        mouths = withMouths(t.mouths, fresh);
    // (a saved area keeps MOUTHS_MAX a stream at most: validStream)
    if (mouths.length > MOUTHS_MAX)
        throw new Error(
            `${curveName(t)} would step down into other water in more than ${MOUTHS_MAX} places: draw it in shorter pieces first`,
        );
    return mouths;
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
