// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A rectangle of the area in numbers: its ground's heights, its textures by share, its water, and the objects and things in it.

import { SPACING } from '../js/area.js';
import { secondOf, weightOf } from '../js/blend.js';
import { KINDS } from '../js/cover.js';
import { clampRegion } from './mapview.js';

/** Objects and things listed one by one, at most (the counts are whole). */
const LISTED = 100;

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** What area `a` holds in `region` (metres); `originals`: the import's own objects (originals.js), described. */
export function inspect(a, region, originals = [], pieces = new Map()) {
    const r = clampRegion(a, region, 0);
    // (one that falls between samples: the nearest to its middle)
    const span = (lo, hi) => {
        const s = [Math.ceil(lo / SPACING), Math.floor(hi / SPACING)];
        return s[0] <= s[1] ? s : [0, 0].fill(Math.round((lo + hi) / 2 / SPACING));
    };
    const [i0, i1] = span(r.x0, r.x1),
        [j0, j1] = span(r.y0, r.y1);
    let lo = Infinity,
        hi = -Infinity,
        sum = 0,
        n = 0,
        wet = 0,
        steep = 0,
        chasm = 0;
    const cover = new Map();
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
            const grows = KINDS[(a.cover?.[k] >> 5) - 1];
            if (grows) cover.set(grows, (cover.get(grows) ?? 0) + 1);
            if (a.isChasm(i, j)) chasm++;
            else if (!a.walkable(i, j)) steep++;
        }
    const inside = (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    const objects = a.objects.filter(o => inside(o.x, o.y));
    const things = a.things.filter(t => Number.isFinite(t.x) && inside(t.x, t.y));
    // (a trigger in it by any corner of its outline)
    const mine = originals.filter(o => inside(o.x, o.y) || o.outline?.some(([x, y]) => inside(x, y)));
    const water = a.water
        .map(b => ({ id: b.id, x: round(b.i * SPACING), y: round(b.j * SPACING), level_m: round(b.level) }))
        .filter(b => inside(b.x, b.y));
    return {
        region: r,
        samples: n,
        heights_m: n ? { min: round(lo), max: round(hi), mean: round(sum / n) } : null,
        textures: [...paint]
            .map(([id, c]) => ({ id, share: round(c / Math.max(1, n), 3) }))
            .filter(t => t.share > 0)
            .sort((x, y) => y.share - x.share),
        // (painted small plants and stones, by the share of the ground they are painted on)
        ...(cover.size && { cover: Object.fromEntries([...cover].map(([id, c]) => [id, round(c / n, 3)])) }),
        shares: {
            water: round(wet / Math.max(1, n), 3),
            not_walkable: round(steep / Math.max(1, n), 3),
            chasm: round(chasm / Math.max(1, n), 3),
        },
        water,
        objects: {
            total: objects.length,
            ...(pieces.size && { by_kind: kinds(objects, pieces) }),
            listed: objects.slice(0, LISTED).map(o => ({
                ...pieces.get(o.id),
                id: o.id,
                model: o.model,
                x: round(o.x),
                y: round(o.y),
                z: round(o.z),
                scale: round(o.scale ?? 1),
                baked: o.baked !== false,
                ...(o.age && { age: o.age }),
            })),
        },
        things: {
            total: things.length,
            listed: things.slice(0, LISTED).map(t => ({
                id: t.id,
                kind: t.kind,
                blueprint: t.blueprint || undefined,
                tag: t.tag,
                name: t.name || t.label,
                fields: t.fields,
                x: round(t.x),
                y: round(t.y),
                ...(t.raise && { raise_m: t.raise }),
            })),
        },
        originals: { total: mine.length, listed: mine.slice(0, LISTED) },
        entrances: a.entrances.filter(e => inside(e.x, e.y)).map(e => ({ id: e.id, x: round(e.x), y: round(e.y) })),
    };
}

/** How many of `objects` are of each kind: an import's pieces by theirs, the rest as placed models. */
function kinds(objects, pieces) {
    const n = {};
    for (const o of objects) {
        const k = pieces.get(o.id)?.kind ?? 'placed';
        n[k] = (n[k] ?? 0) + 1;
    }
    return n;
}
