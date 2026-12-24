// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An entrance's carving as the topmost layer of the ground: over the cliff and the stream it is cut into, which keep the ground
// under it. A curve drawn, changed or taken away is planned and laid on the ground without the entrances (barePlan,
// liftEntrances), and they are carved again over it (layEntrances), so a stream falling over a cave can still be changed, and
// all of it is back when the cave goes. What the builder changed by hand over a carving since stays as it is. An entrance saved
// without its `cut` (entrance.js carveKept) is part of the ground, as it always was. A body of water whose starting sample a
// carving dries, or which it parts, keeps the rest of its water (waterOver).

import { cutSamples, uncarve } from './entrance.js';
import { roadLevelAt } from './roads.js';
import { planStack } from './stack.js';

/** stack.js planStack over the ground without the entrances' carvings; the area is as it was after. */
export function barePlan(area, ...args) {
    if (!area.entrances.some(e => cutSamples(area, e))) return planStack(area, ...args);
    const keep = ['heights', 'materials', 'blend', 'surfaceLevel', 'waterLevel'].map(f => [area[f], area[f].slice()]),
        { entrances } = area;
    area.entrances = structuredClone(entrances);
    try {
        liftEntrances(area);
        area.floodWater();
        return planStack(area, ...args);
    } finally {
        area.entrances = entrances;
        for (const [grid, was] of keep) grid.set(was);
        area.band?.sync(area);
        area.band?.floodWater(area);
    }
}

/** Puts back the ground under the entrances' carvings; returns them, first carved first, each with what the builder changed over
 *  its carving since, for layEntrances. A height they set where no curve's lay under the carving is the ground there: a curve is
 *  planned over it, not over the ground from before the carving, long gone. */
export function liftEntrances(area) {
    const out = [];
    for (const e of [...area.entrances].reverse()) {
        const samples = cutSamples(area, e);
        if (!samples) continue;
        const own = [];
        for (const [k, h, m, b] of samples)
            if (area.heights[k] !== h || area.materials[k] !== m || area.blend[k] !== b)
                own.push([
                    k,
                    area.heights[k] !== h && area.heights[k],
                    area.materials[k] !== m || area.blend[k] !== b ? [area.materials[k], area.blend[k]] : null,
                ]);
        out.unshift({ e, own });
        uncarve(area, { ...e });
        const beds = own.length ? bedsShown(area) : null;
        for (const o of own) {
            const [k, h] = o;
            if (h === false) continue;
            // (the ground shows already, a curve's or not: put back over the carving before)
            if (area.heights[k] !== h && (beds.has(k) || roadLevelAt(area, k))) continue;
            area.heights[k] = h;
            o.push(true);
        }
    }
    return out;
}

/** The samples where a stream's bed shows. */
function bedsShown(area) {
    const out = new Set();
    for (const c of area.curves)
        if (c.featureKind === 'stream') for (const [k, , cut, free] of c.bed) if (free !== 0 && area.heights[k] === cut) out.add(k);
    return out;
}

/** Carves the entrances liftEntrances gave again over the ground as it now is (`carve(e)`: entrance.js carveKept's); returns the
 *  rectangle they changed, or null. */
export function layEntrances(area, lifted, carve) {
    let rect = null;
    for (const { e, own } of lifted) {
        // (a new record: undo keeps the old one)
        const next = { ...e };
        area.entrances = area.entrances.map(x => (x === e ? next : x));
        area.floodWater();
        const r = waterOver(area, () => {
            // (their ground may have been cut or raised by a curve since)
            const now = own.map(([k, h, , ground]) => (ground ? area.heights[k] : h));
            const r = carve(next);
            for (const [q, [k, , paint]] of own.entries()) {
                const h = now[q];
                if (h !== false) area.heights[k] = h;
                if (paint) [area.materials[k], area.blend[k]] = paint;
            }
            return r;
        });
        rect = rect
            ? { i0: Math.min(rect.i0, r.i0), i1: Math.max(rect.i1, r.i1), j0: Math.min(rect.j0, r.j0), j1: Math.max(rect.j1, r.j1) }
            : r;
    }
    return rect;
}

/** Runs `carve`, which returns the samples' rectangle it changed, and keeps the water that lay there wherever the ground is still
 *  under its level: a body it dried where it starts starts beside, and a part cut off from it is a body of its own. */
export function waterOver(area, carve) {
    const bodies = area.water.map(b => {
        const at = [];
        area.flood(b, undefined, k => at.push(k));
        return at;
    });
    const rect = carve();
    const n = area.nx,
        add = new Map();
    let next = Math.max(0, ...area.water.map(b => (Number.isInteger(b.id) ? b.id : 0))) + 1;
    const near = k => {
        const i = k % n,
            j = (k - i) / n;
        return i >= rect.i0 && i <= rect.i1 && j >= rect.j0 && j <= rect.j1;
    };
    const water = [];
    area.water.forEach((b, q) => {
        let body = b;
        const more = [];
        if (rect && bodies[q].some(near)) {
            const wet = area.flood(b);
            let dry = !wet[b.j * n + b.i];
            for (const k of bodies[q]) {
                if (wet[k] || !(area.heights[k] < b.level) || area.chasm?.[k]) continue;
                const from = { ...b, i: k % n, j: Math.floor(k / n) };
                area.flood(from, wet);
                if (dry) body = from;
                else more.push({ ...from, id: next++ });
                dry = false;
            }
        }
        water.push(body, ...more);
        if (more.length)
            add.set(
                b.id,
                more.map(m => m.id),
            );
    });
    area.water = water;
    if (add.size)
        area.curves = area.curves.map(c =>
            c.water?.some(id => add.has(id)) ? { ...c, water: c.water.flatMap(id => [id, ...(add.get(id) ?? [])]) } : c,
        );
    return rect;
}

/** The streams' water again over the ground as it now is, a carving taken off it. */
export function waterAgain(area) {
    if (!area.curves.some(c => c.featureKind === 'stream' && c.water?.length)) return;
    area.floodWater();
    // (over the ground without the other entrances', then cut by them again)
    const caves = liftEntrances(area);
    area.floodWater();
    const plan = planStack(area, area.curves, area.curves, null);
    area.curves = plan.curves;
    area.water = plan.water;
    putBack(area, caves);
}

/** Puts back carvings liftEntrances took off, as they were. */
function putBack(area, lifted) {
    for (const { e, own } of lifted)
        waterOver(area, () => {
            const rect = { i0: Infinity, i1: -1, j0: Infinity, j1: -1 };
            for (const [k, h, m, b] of cutSamples(area, e)) {
                [area.heights[k], area.materials[k], area.blend[k]] = [h, m, b];
                const i = k % area.nx,
                    j = (k - i) / area.nx;
                rect.i0 = Math.min(rect.i0, i);
                rect.i1 = Math.max(rect.i1, i);
                rect.j0 = Math.min(rect.j0, j);
                rect.j1 = Math.max(rect.j1, j);
            }
            for (const [k, h, paint] of own) {
                if (h !== false) area.heights[k] = h;
                if (paint) [area.materials[k], area.blend[k]] = paint;
            }
            return rect;
        });
}
