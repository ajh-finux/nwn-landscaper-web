// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Water that meets other water: a stream's mouth into a lake, a pond, a coast's sea or another stream, tributaries and
// crossings. Where two waters meet at one level they are one surface. Where a stream (a line: not a lake or a coast) meets
// lower water, it steps down: the part of its line in and beside that water is a mouth, its water at that water's level,
// cut as a stepped stream's lower section is (streams.js), so a sill holds its own water above it and the drop is rapids
// or, from a metre, a fall (falls.js, ambience.js). Where it meets higher water that doesn't step (a lake, a coast, a pond,
// or the main stream it ends in), that water backs up its bed as far as the bed lies under it. Each stream's mouths are
// kept on its record (`mouths`: [from, to, level], metres along its line), found when it is drawn or changed, or when
// water it would drain into is drawn beside it; its water there is the other water's, so with that water gone, the mouth
// is dry and the sill keeps the rest of its water where it was.

import { SPACING } from './area.js';
import { curvePath, pathLength, curveReach, curveProfile } from './roads.js';
import { stepped, levelsOf, JOIN_EPS, MOUTHS_MAX, FLOOD_WORK_MAX, bedPath } from './streams.js';
import * as dm from './dmath.js';

/** The samples next to sample `k` of a grid `nx` by `ny` (4 ways). */
function* beside(k, nx, ny) {
    const i = k % nx,
        j = (k - i) / nx;
    if (i > 0) yield k - 1;
    if (i < nx - 1) yield k + 1;
    if (j > 0) yield k - nx;
    if (j < ny - 1) yield k + nx;
}

/** Which stream of `curves` holds each body of water (by id): a Map, body id to the stream. */
const holders = curves => {
    const out = new Map();
    for (const c of curves) if (c.featureKind === 'stream') for (const w of c.water ?? []) out.set(w, c);
    return out;
};

/** The area's water bodies that are no stream's: ponds the Water brush flooded, and an imported area's water. */
export const pondsOf = (water, curves) => {
    const held = holders(curves);
    return water.filter(b => !held.has(b.id));
};

/**
 * Floods each of `bodies` over `grid` (Area.flood), calling `fn(k, body)` for each sample it floods: one grid for them all, and
 * only the samples each flooded cleared after it, so the work is the water's, not the area's times the bodies'. Throws past
 * FLOOD_WORK_MAX samples flooded.
 */
export function floodEach(grid, bodies, fn) {
    const wet = new Uint8Array(grid.nx * grid.ny),
        seen = [];
    let work = 0;
    for (const b of bodies) {
        grid.flood(b, wet, k => seen.push(k));
        work += seen.length;
        if (work > FLOOD_WORK_MAX) throw new Error('the area has too much water to check a stream against');
        for (const k of seen) {
            wet[k] = 0;
            fn(k, b);
        }
        seen.length = 0;
    }
}

/**
 * The water over `area` now, but curve `except`'s (an id): a Map from each wet sample to `{ level, id, line }`, the highest
 * water there, `id` the stream holding it (0: a pond) and `line` whether that stream is drawn along a line (it steps down,
 * not a lake or a coast).
 */
export function waterNow(area, except) {
    const held = holders(area.curves),
        out = new Map();
    floodEach(
        area,
        area.water.filter(b => held.get(b.id)?.id !== except),
        (k, b) => {
            if (out.get(k)?.level >= b.level) return;
            const c = held.get(b.id);
            out.set(k, { level: b.level, id: c?.id ?? 0, line: !!c && !c.shape });
        },
    );
    return out;
}

/** Stream `s`'s planned water: its bed's samples (not its banks) at its level, as `waterNow` gives water. */
export function plannedWater(ground, s, bedSamples) {
    const out = new Map();
    if (s.level == null) return out;
    if (!stepped(s)) {
        // (one level: one record for every sample, a coast's being most of a canvas; nothing changes them)
        const at = { level: Math.fround(s.level), id: s.id, line: !s.shape };
        for (const k of bedSamples) out.set(k, at);
        return out;
    }
    const lv = levelsOf(ground, s);
    for (const k of bedSamples) out.set(k, { level: lv(k), id: s.id, line: !s.shape });
    return out;
}

/** The least distance (m) from point `p` to line `path`. */
function toPath(path, p) {
    let best = Infinity;
    for (let q = 0; q + 1 < path.length; q++) {
        const a = path[q],
            dx = path[q + 1].x - a.x,
            dy = path[q + 1].y - a.y,
            len = dx * dx + dy * dy,
            t = len > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
        best = Math.min(best, dm.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
    return best;
}

/** Whether line stream `t` ends in stream `s`'s bed (within its widest half width, and a sample): `t` is its side stream. */
export function endsIn(t, s) {
    if (!t || t.shape || t.featureKind !== 'stream') return false;
    const path = bedPath(s),
        r = (s.shape ? 0 : Math.max(s.width, ...s.anchors.map(p => p.section?.width ?? 0)) / 2) + SPACING,
        line = curvePath(t.anchors);
    if (s.shape === 'lake') return false;
    return [line[0], line.at(-1)].some(p => toPath(path, p) <= r);
}

/**
 * The mouths of wet line stream `s` over `ground` (its heights: the ground under the stream, `under(k)`), where it meets
 * lower water `water` (`waterNow`'s, or `plannedWater`'s): `[[from, to, level], ...]` along its line, ascending. A stretch of
 * its bed in or beside lower water is a mouth, stretched along the line both ways until the ground across it stands a sill
 * over its own water, so it can hold that water there. Not where the lower water is a line stream that ends in this one
 * (`curves`: by id): that is its side stream, which this one's water backs up instead.
 */
export function mouthsOf(ground, s, water, under, curves) {
    if (s.level == null || s.shape || !water.size) return [];
    const path = curvePath(s.anchors),
        prof = curveProfile(s),
        total = pathLength(path),
        f = curveReach(ground, path, s, prof, SPACING),
        own = a => Math.fround(prof ? prof.at(a).level : s.level),
        endR = [0, total].map(a => (prof ? prof.at(a).r : s.width / 2) + 2 * SPACING),
        side = new Map();
    const hits = [];
    for (let n = 0; n < f.keys.length; n++) {
        const o = water.get(f.keys[n]);
        if (!o || o.id === s.id) continue;
        const a = f.s[n],
            l = own(a);
        if (!(o.level < l - JOIN_EPS)) continue;
        // (its side stream, met away from this one's own ends: the side stream is backed up, this one doesn't step)
        if (o.line && !side.has(o.id)) side.set(o.id, endsIn(curves.get(o.id), s));
        const atEnd = a <= endR[0] || a >= total - endR[1];
        if (o.line && side.get(o.id) && !atEnd) continue;
        hits.push([a, o.level]);
    }
    if (!hits.length) return [];
    hits.sort((p, q) => p[0] - q[0]);
    // The bed's samples by how far along the line they lie, to check the ground across it at a place along it.
    const order = f.keys.map((_, n) => n).sort((p, q) => f.s[p] - f.s[q]),
        along = order.map(n => f.s[n]);
    const firstAt = a => {
        let lo = 0,
            hi = along.length;
        while (lo < hi) {
            const m = (lo + hi) >> 1;
            if (along[m] < a) lo = m + 1;
            else hi = m;
        }
        return lo;
    };
    /** Whether the ground across the bed `a` metres along stands over its own water there, so a sill can hold it (streams.js
     *  sills: up to SILL over it, never over the ground), and no lower water lies there. */
    const holds = a => {
        const l = own(a),
            w = 1.5 * SPACING;
        let any = false;
        for (let q = firstAt(a - w); q < order.length && along[q] <= a + w; q++) {
            const n = order[q],
                k = f.keys[n];
            if (f.d[n] > f.r[n]) continue;
            any = true;
            const o = water.get(k);
            if ((o && o.id !== s.id && o.level < l - JOIN_EPS) || !(under(k) > l)) return false;
        }
        return any;
    };
    const groups = [];
    for (const [a, l] of hits) {
        const g = groups.at(-1);
        if (g && a - g[1] <= 4 * SPACING) {
            g[1] = a;
            g[2] = Math.min(g[2], l);
        } else groups.push([a, a, l]);
    }
    const step = SPACING / 2;
    for (const g of groups) {
        let a = g[0];
        while (a > 0 && !holds(a)) a -= step;
        g[0] = Math.max(0, a);
        a = g[1];
        while (a < total && !holds(a)) a += step;
        g[1] = Math.min(total, a);
    }
    // (stretched, two may meet: one mouth, at the lower water)
    const out = [];
    for (const g of groups) {
        const last = out.at(-1);
        if (last && g[0] <= last[1]) {
            last[1] = Math.max(last[1], g[1]);
            last[2] = Math.min(last[2], g[2]);
        } else out.push([...g]);
    }
    if (out.length > MOUTHS_MAX)
        throw new Error(`the stream steps down into other water in more than ${MOUTHS_MAX} places: draw it in shorter pieces`);
    // (a mouth's ends inside the ground that holds it, to the centimetre, as a save keeps them)
    return out.map(([a0, a1, l]) => [Math.round(a0 * 100) / 100, Math.round(a1 * 100) / 100, l]);
}

/** Mouths `old` with `fresh` in their place where they overlap, ascending; fresh ones that overlap each other (widened over the
 *  same mouth, stack.js) as one, at the lower water, so a saved area always holds them (validStream). */
export function withMouths(old, fresh) {
    const kept = (old ?? []).filter(([a0, a1]) => !fresh.some(([b0, b1]) => a0 <= b1 && b0 <= a1)),
        out = [];
    for (const m of [...kept, ...fresh].sort((p, q) => p[0] - q[0])) {
        const last = out.at(-1);
        if (last && m[0] < last[1]) {
            last[1] = Math.max(last[1], m[1]);
            last[2] = Math.min(last[2], m[2]);
        } else out.push([...m]);
    }
    return out;
}

/** Each sample's water, as solveWater gathers it: its first as a level and an id in arrays a sample long, any more in a list
 *  of its own (`[level, id, ...]`), as a coast's or a lake's may be most of a canvas, nearly all of it one water. */
class Waters {
    constructor(n) {
        this.level = new Float64Array(n).fill(Number.NaN);
        this.id = new Float64Array(n);
        this.more = new Map();
    }

    add(k, l, id) {
        if (Number.isNaN(this.level[k])) {
            this.level[k] = l;
            this.id[k] = id;
            return;
        }
        const m = this.more.get(k);
        if (m) m.push(l, id);
        else this.more.set(k, [l, id]);
    }

    /** `fn(level, id)` for each water at sample `k`, in the order added. */
    each(k, fn) {
        if (Number.isNaN(this.level[k])) return;
        fn(this.level[k], this.id[k]);
        const m = this.more.get(k);
        if (m) for (let n = 0; n < m.length; n += 2) fn(m[n], m[n + 1]);
    }
}

/**
 * The streams' water over `ground` together (each a record with its `bed`, `level` and `mouths`), with the ponds (`ponds`:
 * bodies no stream holds): for each stream's id, `{ eff, dead, other }`: `eff` the samples of its bed where higher water backs
 * up into it (sample to that level), `dead` the samples of its mouths that hold no water now (the water they opened into is
 * gone, or no longer at their level), and `other(k)` the highest other water at sample `k` (undefined: none), so where they
 * meet at one level they are one surface (streams.js streamBodies). Deterministic: the same streams give the same answer.
 */
export function solveWater(ground, streams, ponds) {
    const nx = ground.nx,
        ny = ground.ny,
        h = ground.heights;
    const info = streams.map(s => ({
        s,
        lv: s.level == null ? null : stepped(s) ? levelsOf(ground, s) : () => s.level,
        keys: s.bed.map(e => e[0]),
        // (a line stream's alone is backed up: a coast's bed may be most of a canvas)
        set: s.shape ? null : new Set(s.bed.map(e => e[0])),
        eff: new Map(),
        dead: new Set(),
    }));
    const pondW = new Map();
    floodEach(ground, ponds, (k, b) => {
        if (!(pondW.get(k) >= b.level)) pondW.set(k, b.level);
    });
    const byId = new Map(streams.map(c => [c.id, c])),
        sides = new Map();
    /** Whether water `by` (a stream's id, 0 a pond's) backs up stream `s`: a pond, a lake or a coast does; a line stream only
     *  its side stream (one ending in it) or a dry one: elsewhere the higher stream steps down instead (its mouths). */
    const backs = (s, by) => {
        const t = byId.get(by);
        if (!t || t.shape || s.level == null) return true;
        const key = `${s.id},${by}`;
        if (!sides.has(key)) sides.set(key, endsIn(s, t));
        return sides.get(key);
    };
    const levelOf = (x, k) => x.eff.get(k) ?? (x.lv && !x.dead.has(k) ? x.lv(k) : -Infinity);
    const build = () => {
        const W = new Waters(nx * ny);
        for (const x of info)
            for (const k of x.keys) {
                const l = levelOf(x, k);
                if (h[k] < l) W.add(k, l, x.s.id);
            }
        for (const [k, l] of pondW) W.add(k, l, 0);
        return W;
    };
    const otherOf = (W, id) => k => {
        let best;
        W.each(k, (l, by) => {
            if (by !== id && !(best >= l)) best = l;
        });
        return best;
    };
    let W = build();
    for (let round = 0; round < 8; round++) {
        let changed = false;
        // Higher water backs up a bed that meets it, as far as the bed lies under it.
        for (const x of info) {
            // (a lake's or a coast's water isn't backed up: higher water beside it spills, and is refused)
            if (x.s.shape) continue;
            const seeds = [];
            for (const k of x.keys) {
                const mine = levelOf(x, k);
                for (const m of [k, ...beside(k, nx, ny)])
                    W.each(m, (o, by) => {
                        if (by !== x.s.id && o > mine + JOIN_EPS && h[k] < o && backs(x.s, by)) seeds.push([o, k]);
                    });
            }
            seeds.sort((p, q) => q[0] - p[0] || p[1] - q[1]);
            for (const [l, k0] of seeds) {
                if (levelOf(x, k0) >= l - JOIN_EPS) continue;
                const stack = [k0];
                while (stack.length) {
                    const k = stack.pop();
                    if (!x.set.has(k) || !(h[k] < l) || levelOf(x, k) >= l - JOIN_EPS) continue;
                    x.eff.set(k, l);
                    changed = true;
                    stack.push(...beside(k, nx, ny));
                }
            }
        }
        if (changed) W = build();
        // A mouth holds water only while it opens into water at its level (or higher, backing up into it).
        for (const x of info) {
            if (!x.lv?.mouth) continue;
            const other = otherOf(W, x.s.id),
                groups = new Map();
            for (const k of x.keys) {
                const m = x.lv.mouth(k);
                if (m < 0 || x.dead.has(k) || x.eff.has(k) || !(h[k] < x.lv(k))) continue;
                if (!groups.has(m)) groups.set(m, []);
                groups.get(m).push(k);
            }
            for (const [m, ks] of groups) {
                const l = x.s.mouths[m][2],
                    live = ks.some(k => [k, ...beside(k, nx, ny)].some(q => other(q) >= l - JOIN_EPS));
                if (live) continue;
                for (const k of ks) x.dead.add(k);
                changed = true;
            }
        }
        if (!changed) break;
        W = build();
    }
    return new Map(info.map(x => [x.s.id, { eff: x.eff, dead: x.dead, other: otherOf(W, x.s.id) }]));
}
