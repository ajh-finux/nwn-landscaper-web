// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Fill a shape: the ground inside an outline the builder draws, painted in one go with the texture or the mix, as if a
// brush had covered it. A soft edge fades in over the outermost `fade` metres inside the outline, the way a soft brush's rim
// does (blend.js weights), so a fill sits in the ground like a brushed area. Applied by commands.js (shapePaint).

import { SPACING } from './area.js';
import { StrokePaint } from './blend.js';
import { patchShares } from './mix.js';
import * as dm from './dmath.js';

/** The fewest points that close a shape. */
export const SHAPE_MIN = 3;

/** Distance from (x, y) to segment a..b. */
function segDistance(x, y, a, b) {
    const dx = b.x - a.x,
        dy = b.y - a.y,
        len = dx * dx + dy * dy;
    const t = len > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
    return dm.hypot(x - a.x - t * dx, y - a.y - t * dy);
}

/** Whether area point (x, y) is inside the outline `pts` (even-odd, so a crossed outline leaves its overlap out, as a drawing
 *  program fills it). */
export function insideShape(pts, x, y) {
    let inside = false;
    for (let k = 0, l = pts.length - 1; k < pts.length; l = k++) {
        const a = pts[k],
            b = pts[l];
        if (a.y > y !== b.y > y && x < a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y)) inside = !inside;
    }
    return inside;
}

/** The outline's area in square metres (shoelace). */
export function shapeArea(pts) {
    let s = 0;
    for (let k = 0, l = pts.length - 1; k < pts.length; l = k++) s += (pts[l].x - pts[k].x) * (pts[l].y + pts[k].y);
    return Math.abs(s) / 2;
}

/**
 * Paints the samples of `grid` (an area or its band: `nx`, `ny`, `materials`, `blend`) inside outline `pts` (area metres; at
 * least SHAPE_MIN points, closed back to the first). `origin`: metres from the grid's first sample to the area's (the band's
 * offset). `fade`: metres over which the paint fades in from the outline (0: hard). `paintIndex`: the texture's palette index,
 * or `plan` (mix.js mixPlan) and `strength` (the share of patches painted), or `each(k, w)`, called for every sample inside with its
 * weight in place of painting it (whether it changed it). Returns the changed sample rectangle, or null.
 */
export function fillShape(grid, pts, { origin = 0, fade = 0, paintIndex, plan = null, strength = 1, painter = null, each = null }) {
    if (pts.length < SHAPE_MIN) return null;
    const P = pts.map(p => ({ x: p.x + origin, y: p.y + origin }));
    const xs = P.map(p => p.x),
        ys = P.map(p => p.y);
    const i0 = Math.max(0, Math.ceil(Math.min(...xs) / SPACING)),
        i1 = Math.min(grid.nx - 1, Math.floor(Math.max(...xs) / SPACING));
    const j0 = Math.max(0, Math.ceil(Math.min(...ys) / SPACING)),
        j1 = Math.min(grid.ny - 1, Math.floor(Math.max(...ys) / SPACING));
    if (i0 > i1 || j0 > j1 || (plan && !plan.indices.length)) return null;
    painter ??= new StrokePaint(grid);
    const n = grid.nx,
        m = grid.materials;
    // Each edge with its box grown by the fade: a sample further than that from the box can't be in its fade.
    const edges = P.map((a, k) => {
        const b = P[(k + 1) % P.length];
        return {
            a,
            b,
            x0: Math.min(a.x, b.x) - fade,
            x1: Math.max(a.x, b.x) + fade,
            y0: Math.min(a.y, b.y) - fade,
            y1: Math.max(a.y, b.y) + fade,
        };
    });
    let changed = false;
    const crossings = [];
    for (let j = j0; j <= j1; j++) {
        const y = j * SPACING;
        // Where this row crosses the outline: the samples between each pair are inside (even-odd, as insideShape).
        crossings.length = 0;
        for (const { a, b } of edges) if (a.y > y !== b.y > y) crossings.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
        crossings.sort((p, q) => p - q);
        for (let c = 0; c + 1 < crossings.length; c += 2) {
            const from = Math.max(i0, Math.ceil(crossings[c] / SPACING)),
                to = Math.min(i1, Math.floor(crossings[c + 1] / SPACING));
            for (let i = from; i <= to; i++) {
                const x = i * SPACING,
                    k = j * n + i;
                let w = 1;
                if (fade > 0) {
                    let d = fade;
                    for (const e of edges)
                        if (x >= e.x0 && x <= e.x1 && y >= e.y0 && y <= e.y1) d = Math.min(d, segDistance(x, y, e.a, e.b));
                    const t = d / fade;
                    w = t * t * (3 - 2 * t);
                }
                if (w <= 0) continue;
                if (each) {
                    changed = each(k, w) || changed;
                    continue;
                }
                if (plan) {
                    const parts = patchShares(plan, x - origin, y - origin, strength);
                    if (!parts.length) continue;
                    changed =
                        painter.putMix(
                            k,
                            parts.map(([q, s]) => [plan.indices[q], s]),
                            w,
                        ) || changed;
                } else if (fade > 0) changed = painter.put(k, paintIndex, w, true) || changed;
                else if (m[k] !== paintIndex || grid.blend[k] !== 0) {
                    m[k] = paintIndex;
                    grid.blend[k] = 0;
                    changed = true;
                }
                if (!plan && !(fade > 0)) grid.paintLog?.add(k);
            }
        }
    }
    return changed ? { i0, i1, j0, j1 } : null;
}
