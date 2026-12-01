// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A rectangle of the area in numbers: its ground's heights, its textures by share, its water, and the objects and things in it.

import { SPACING } from '../js/area.js';
import { secondOf, weightOf } from '../js/blend.js';
import { clampRegion } from './mapview.js';

/** Objects and things listed one by one, at most (the counts are whole). */
const LISTED = 100;

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** What area `a` holds in `region` (metres). */
export function inspect(a, region) {
    const r = clampRegion(a, region);
    const i0 = Math.ceil(r.x0 / SPACING),
        i1 = Math.floor(r.x1 / SPACING),
        j0 = Math.ceil(r.y0 / SPACING),
        j1 = Math.floor(r.y1 / SPACING);
    let lo = Infinity,
        hi = -Infinity,
        sum = 0,
        n = 0,
        wet = 0,
        steep = 0,
        chasm = 0;
    const paint = new Map();
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const k = j * a.nx + i,
                h = a.heights[k];
            lo = Math.min(lo, h);
            hi = Math.max(hi, h);
            sum += h;
            n++;
            // (a soft blend counts its share for its second texture)
            const w = weightOf(a.blend[k]) / 255;
            const first = a.palette[a.materials[k]];
            paint.set(first, (paint.get(first) ?? 0) + 1 - w);
            if (w > 0) paint.set(a.palette[secondOf(a.blend[k])], (paint.get(a.palette[secondOf(a.blend[k])]) ?? 0) + w);
            if (a.depth(i, j) > 0.15) wet++;
            if (a.isChasm(i, j)) chasm++;
            else if (!a.walkable(i, j)) steep++;
        }
    const inside = (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    const objects = a.objects.filter(o => inside(o.x, o.y));
    const things = a.things.filter(t => Number.isFinite(t.x) && inside(t.x, t.y));
    const water = a.water
        .map((b, body) => ({ body, x: round(b.i * SPACING), y: round(b.j * SPACING), level_m: round(b.level) }))
        .filter(b => inside(b.x, b.y));
    return {
        region: r,
        samples: n,
        heights_m: n ? { min: round(lo), max: round(hi), mean: round(sum / n) } : null,
        textures: [...paint]
            .map(([id, c]) => ({ id, share: round(c / Math.max(1, n), 3) }))
            .filter(t => t.share > 0)
            .sort((x, y) => y.share - x.share),
        shares: {
            water: round(wet / Math.max(1, n), 3),
            not_walkable: round(steep / Math.max(1, n), 3),
            chasm: round(chasm / Math.max(1, n), 3),
        },
        water,
        objects: {
            total: objects.length,
            listed: objects.slice(0, LISTED).map(o => ({
                id: o.id,
                model: o.model,
                x: round(o.x),
                y: round(o.y),
                z: round(o.z),
                scale: round(o.scale ?? 1),
                baked: o.baked !== false,
            })),
        },
        things: {
            total: things.length,
            listed: things.slice(0, LISTED).map(t => ({
                id: t.id,
                kind: t.kind,
                blueprint: t.blueprint || undefined,
                tag: t.tag,
                name: t.label,
                x: round(t.x),
                y: round(t.y),
            })),
        },
        entrances: a.entrances.filter(e => inside(e.x, e.y)).map(e => ({ id: e.id, x: round(e.x), y: round(e.y) })),
    };
}
