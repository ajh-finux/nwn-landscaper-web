// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Fill a shape: the ground inside an outline the builder draws, painted in one go with the texture or the mix, as if a
// brush had covered it. A soft edge fades in over the outermost `fade` metres inside the outline, the way a soft brush's rim
// does (blend.js weights), so a fill sits in the ground like a brushed area. Applied by commands.js (shapePaint).

import { SPACING } from './area.js';
import { StrokePaint } from './blend.js';
import { protectPaintCurves } from './paint-ownership.js';
import { patchShares } from './mix.js';
import * as dm from './dmath.js';

/** The fewest points that close a shape. */
export const SHAPE_MIN = 3;
export const SHAPE_MAX = 128;

// Validate before opening an undo step or allocating palette entries.
export function validateShapePaint(area, cmd) {
    const pts = cmd.points;
    const edge = area.band?.offset ?? 0;
    if (
        !Array.isArray(pts) ||
        pts.length < SHAPE_MIN ||
        pts.length > SHAPE_MAX ||
        pts.some(
            p =>
                !p ||
                !Number.isFinite(p.x) ||
                !Number.isFinite(p.y) ||
                p.x < -edge ||
                p.y < -edge ||
                p.x > area.sizeX + edge ||
                p.y > area.sizeY + edge,
        )
    )
        throw new Error('invalid polygon points');
    const width = Math.max(...pts.map(p => p.x)) - Math.min(...pts.map(p => p.x));
    const height = Math.max(...pts.map(p => p.y)) - Math.min(...pts.map(p => p.y));
    if ((Math.ceil(width / SPACING) + 1) * (Math.ceil(height / SPACING) + 1) * pts.length > 64_000_000)
        throw new Error('polygon is too large');
    const bounded = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
    if (!bounded(cmd.fade ?? 0, 0, 50) || !bounded(cmd.strength ?? 1, 0, 1)) throw new Error('invalid polygon paint settings');
    let ids;
    if (cmd.mix) {
        const m = cmd.mix;
        if (
            cmd.texture != null ||
            !Array.isArray(m.textures) ||
            !m.textures.length ||
            m.textures.length > 8 ||
            !bounded(m.patch, 1, 20) ||
            !Number.isInteger(m.seed) ||
            !bounded(m.seed, 0, 0xffffffff) ||
            // Upstream command logs used a fractional softness before the
            // checkbox contract. The Mix planner treats nonzero as enabled.
            (typeof m.soft !== 'boolean' && !bounded(m.soft, 0, 1)) ||
            m.textures.some(t => !t || !bounded(t.weight, 1, 10))
        )
            throw new Error('invalid polygon mix');
        ids = m.textures.map(t => t.id);
    } else ids = [cmd.texture];
    if (
        ids.some(id => typeof id !== 'string' || !id.length || id.length > 160 || [...id].some(c => c.charCodeAt(0) < 32)) ||
        new Set(ids).size !== ids.length ||
        ids.some(id => !area.canPaint(id)) ||
        new Set([...area.palette, ...ids]).size > 255
    )
        throw new Error('invalid polygon textures or full palette');
}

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
 * or `plan` (mix.js mixPlan) and `strength` (the share of patches painted). Returns the changed sample rectangle, or null.
 */
export function fillShape(grid, pts, { origin = 0, fade = 0, paintIndex, plan = null, strength = 1, painter = null }) {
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
    const previousCurves = grid.paintCurves;
    const touched = previousCurves?.length ? new Set() : null;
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
                if (plan) {
                    const parts = patchShares(plan, x - origin, y - origin, strength);
                    if (!parts.length) continue;
                    touched?.add(k);
                    changed =
                        (parts.length === 1 && parts[0][1] === 1
                            ? painter.put(k, plan.indices[parts[0][0]], w, false)
                            : painter.putMix(
                                  k,
                                  parts.map(([q, share]) => [plan.indices[q], share]),
                                  w,
                              )) || changed;
                } else {
                    touched?.add(k);
                    if (fade > 0) changed = painter.put(k, paintIndex, w, true) || changed;
                    else if (m[k] !== paintIndex || grid.blend[k] !== 0) {
                        m[k] = paintIndex;
                        grid.blend[k] = 0;
                        changed = true;
                    }
                }
                if (!plan && !(fade > 0)) grid.paintLog?.add(k);
            }
        }
    }
    if (touched) protectPaintCurves(grid, touched);
    return changed || grid.paintCurves !== previousCurves ? { i0, i1, j0, j1 } : null;
}
