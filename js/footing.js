// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where a placed or scattered object meets the ground: its base, not its whole bounding box. A tree's crown can reach metres
// past its trunk; on a slope the lowest ground under the crown's box is far below the trunk, and the tree sank to its crown.

import * as dm from './dmath.js';

/** How far above a model's lowest point its drawn triangles still count as its base (m). Measured on the game's trees,
 *  bushes, rocks, ferns and flowers: by 0.3 m their stems and trunks are full width (a fern is 1.1 by 0.6 m at 0.2 m, 1.3 by
 *  0.9 m at 0.3 m), and above it drooping limbs start to count (a willow's base grows from 4.7 m at 0.3 m to 6.2 m at 0.4 m). */
export const BASE_BAND = 0.3;

const bases = new WeakMap();
const outlines = new WeakMap();
/** Each model's base points (model metres): what baseOf boxes and outlineOf hulls. */
const feet = new WeakMap();

/** The box an object of model `flat` (the engine's `/api/model`) stands on, in model metres: `{ min: [x, y], max: [x, y] }`, or
 *  null when the model has none. Its walkmesh's footprint when it has one (where it blocks walking: a tree's trunk); else its
 *  drawn triangles within BASE_BAND of its lowest point, cut at that height (a bush's stem, a rock's foot). */
export function baseOf(flat) {
    if (bases.has(flat)) return bases.get(flat);
    const box = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
    const pts = [];
    const add = (x, y) => {
        box.min[0] = Math.min(box.min[0], x);
        box.min[1] = Math.min(box.min[1], y);
        box.max[0] = Math.max(box.max[0], x);
        box.max[1] = Math.max(box.max[1], y);
        pts.push([x, y]);
    };
    if (flat.footprint?.length) {
        for (const t of flat.footprint) for (const [x, y] of t) add(x, y);
    } else {
        const p = flat.positions ?? [];
        const cut = (flat.min?.[2] ?? 0) + BASE_BAND;
        for (let k = 0; k + 2 < p.length; k += 3) {
            const t = [p[k], p[k + 1], p[k + 2]];
            for (let e = 0; e < 3; e++) {
                const a = t[e],
                    b = t[(e + 1) % 3];
                if (a[2] <= cut) add(a[0], a[1]);
                // An edge crossing the cut adds where it crosses: a trunk drawn as one tall triangle still has its width there.
                if (a[2] <= cut !== b[2] <= cut) {
                    const f = (cut - a[2]) / (b[2] - a[2]);
                    add(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
                }
            }
        }
    }
    const base = box.min[0] <= box.max[0] ? box : null;
    bases.set(flat, base);
    feet.set(flat, pts);
    return base;
}

/** The most corners an outline (outlineOf) keeps. */
export const OUTLINE_MAX = 24;

/** The outline of the base an object of model `flat` stands on (baseOf's points): their convex hull, its corners to the
 *  centimetre (model metres, `[[x, y], ...]` anticlockwise; one or two points for a base without width), at most OUTLINE_MAX
 *  of them; null when the model has no base. A round rock's, not the box round it, whose corners reach past it. */
export function outlineOf(flat) {
    if (outlines.has(flat)) return outlines.get(flat);
    baseOf(flat);
    const pts = feet.get(flat) ?? [];
    const hull = convexHull(pts.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]));
    // (fewer corners: the one whose loss takes the least area goes first)
    while (hull.length > OUTLINE_MAX) {
        let worst = 0,
            least = Infinity;
        for (let k = 0; k < hull.length; k++) {
            const a = hull[(k + hull.length - 1) % hull.length],
                b = hull[k],
                c = hull[(k + 1) % hull.length];
            const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
            if (area < least) [least, worst] = [area, k];
        }
        hull.splice(worst, 1);
    }
    const out = hull.length ? hull : null;
    outlines.set(flat, out);
    return out;
}

/** The convex hull of `pts` (anticlockwise, no point twice; one or two points when they lie on a point or a line). */
function convexHull(pts) {
    const p = [...new Map(pts.map(q => [`${q[0]},${q[1]}`, q])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => {
        const h = [];
        for (const q of list) {
            while (h.length >= 2 && cross(h.at(-2), h.at(-1), q) <= 0) h.pop();
            h.push(q);
        }
        h.pop();
        return h;
    };
    const hull = [...half(p), ...half([...p].reverse())];
    // (all on one line: its two ends)
    return hull.length >= 3 ? hull : [p[0], p.at(-1)];
}

/** The points (area metres, `[x, y]`) object `o` stands on: its base's four corners and middle, turned by its bearing and
 *  sized by its scale; its origin alone when its model has no base. */
export function basePoints(o, flat) {
    return pointsOnBase(o, baseOf(flat));
}

/** basePoints with the model's base (baseOf) already worked out: what an edit command carries in place of the model. */
export function pointsOnBase(o, base) {
    if (!base) return [[o.x, o.y]];
    const c = dm.cos(o.bearing ?? 0),
        s = dm.sin(o.bearing ?? 0),
        scale = o.scale ?? 1;
    const [x0, y0] = base.min,
        [x1, y1] = base.max;
    const local = [
        [x0, y0],
        [x1, y0],
        [x0, y1],
        [x1, y1],
        [(x0 + x1) / 2, (y0 + y1) / 2],
    ];
    return local.map(([x, y]) => [o.x + (c * x - s * y) * scale, o.y + (s * x + c * y) * scale]);
}

/** Whether the ground under object `o` (its model's base `base`, baseOf) suits it: walkable and dry at every corner and the
 *  middle, not only under its origin (a bush at a lake's edge stood in the water). On the band, its own slopes and water. */
export function firmUnder(area, o, base) {
    return pointsOnBase(o, base).every(([x, y]) => area.firmAt(x, y));
}

/** The height object `o` stands at: the lowest ground (`heightAt(x, y)`) under its base, so no corner of it floats. */
export function groundUnder(o, flat, heightAt) {
    return Math.min(...basePoints(o, flat).map(([x, y]) => heightAt(x, y)));
}

/** (x, y) kept where placed object `o` may stand on `area`: a baked one anywhere on the area or its band (the engine draws it in
 *  the scenery past the edge), a placeable (object mode) inside the area, as the game has no objects past its edge. */
export function keepPlaced(area, o, x, y) {
    const r = o.baked === false ? 0 : (area.band?.offset ?? 0);
    const keep = (v, size) => Math.min(size + r, Math.max(r ? -r : 0, Number.isFinite(v) ? v : 0));
    return [keep(x, area.sizeX), keep(y, area.sizeY)];
}

/** How far (m) from its origin an object's base must reach for it to follow the ground under its whole base, not its origin
 *  alone: a movable rock formation an import keeps is metres across, and the ground a brush raises under it rises unevenly. */
export const WIDE = 1;
/** The most models a command's `bases` may hold, and how far (m) from its origin an outline's corner may lie. */
const BASES_MAX = 5000;
const OUTLINE_REACH = 100;

/** How far outline `outline` (outlineOf's) reaches from its origin, unscaled. */
const reachOf = outline => Math.max(0, ...outline.map(([x, y]) => dm.hypot(x, y)));

/** Whether object `o`, its model's outline `outline`, is wide: reaching past WIDE at its size. */
const wide = (o, outline) => !!outline && reachOf(outline) * (o.scale ?? 1) > WIDE;

/** The outlines (outlineOf) of the models of `area`'s objects that are wide at their size, by model, from `outlineFor(model)`
 *  (null when not known), of those within `box` (`{ x0, y0, x1, y1 }`, metres; null: all of them) or reaching into it: what
 *  a command that moves the ground there carries (commands.js), so every editor of a live session moves them alike. `skip`:
 *  models not to give again. Null when there are none. */
export function widesOf(area, outlineFor, box = null, skip = null) {
    const out = {};
    let any = false;
    for (const o of area.objects) {
        if (o.model in out || skip?.[o.model]) continue;
        const outline = outlineFor(o.model);
        if (!wide(o, outline)) continue;
        const r = reachOf(outline) * (o.scale ?? 1) + 1;
        if (box && (o.x + r < box.x0 || o.x - r > box.x1 || o.y + r < box.y0 || o.y - r > box.y1)) continue;
        out[o.model] = outline;
        any = true;
    }
    return any ? out : null;
}

/** `bases` as a command carries them, checked: only the outlines that are lists of 1 to OUTLINE_MAX points of two finite
 *  numbers within OUTLINE_REACH, at most BASES_MAX of them. Anything else (from another editor) is left out, and the objects of
 *  that model follow the ground under their origin. Null when none is left. */
export function cleanBases(bases) {
    if (!bases || typeof bases !== 'object' || Array.isArray(bases)) return null;
    const out = {};
    let n = 0;
    for (const [model, outline] of Object.entries(bases)) {
        if (n >= BASES_MAX) break;
        const ok =
            Array.isArray(outline) &&
            outline.length >= 1 &&
            outline.length <= OUTLINE_MAX &&
            outline.every(p => Array.isArray(p) && p.length === 2 && p.every(v => Number.isFinite(v) && Math.abs(v) <= OUTLINE_REACH));
        if (!ok) continue;
        out[model] = outline;
        n++;
    }
    return n ? out : null;
}

/** The points (area metres) under object `o` whose ground it follows, its model's base outline `outline` turned and sized as it
 *  is: the outline's corners, points along its sides and inside it at most 1.25 m apart, and its origin. Its origin alone
 *  without one. */
export function footPoints(o, outline) {
    if (!outline) return [[o.x, o.y]];
    const s = o.scale ?? 1,
        step = 1.25 / s;
    const local = [[0, 0]];
    for (let k = 0; k < outline.length; k++) {
        const a = outline[k],
            b = outline[(k + 1) % outline.length];
        const n = Math.max(1, Math.min(16, Math.ceil(dm.hypot(b[0] - a[0], b[1] - a[1]) / step)));
        for (let i = 0; i < n; i++) local.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
    }
    if (outline.length >= 3) {
        const xs = outline.map(p => p[0]),
            ys = outline.map(p => p[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const nx = Math.min(12, Math.floor((x1 - x0) / step)),
            ny = Math.min(12, Math.floor((y1 - y0) / step));
        for (let j = 1; j <= ny; j++)
            for (let i = 1; i <= nx; i++) {
                const x = x0 + ((x1 - x0) * i) / (nx + 1),
                    y = y0 + ((y1 - y0) * j) / (ny + 1);
                if (inside(outline, x, y)) local.push([x, y]);
            }
    }
    const c = dm.cos(o.bearing),
        sn = dm.sin(o.bearing);
    return local.map(([x, y]) => [o.x + (c * x - sn * y) * s, o.y + (sn * x + c * y) * s]);
}

/** Whether (x, y) is inside polygon `poly`. */
function inside(poly, x, y) {
    let any = false;
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
        const [xa, ya] = poly[k],
            [xb, yb] = poly[j];
        if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) any = !any;
    }
    return any;
}

/** Each of `area`'s objects with the ground under its origin and its own height, as a Map from the object (its record) to
 *  `[ground, z, under, outline]`: where they stand before the ground changes, for followFrom. For an object wide at its size
 *  whose model has an outline in `bases` (cleanBases'), `under` is the ground at each of its footPoints (addBases adds more). */
export function standing(area, bases = null) {
    const start = new Map(area.objects.map(o => [o, [area.groundAt(o.x, o.y), o.z, null, null]]));
    addBases(area, start, bases);
    return start;
}

/** Gives the objects of `start` (standing's) whose model has an outline in `bases` and none yet the ground under it now: a
 *  stroke's wide objects it reaches only later, their ground still as it began. */
export function addBases(area, start, bases) {
    if (!bases) return;
    for (const [o, s] of start) {
        const outline = bases[o.model];
        if (s[2] || !wide(o, outline)) continue;
        s[2] = footPoints(o, outline).map(([x, y]) => area.groundAt(x, y));
        s[3] = outline;
    }
}

/** Moves each of `area`'s objects up or down by as much as the ground under its origin moved since `start` (standing's), which
 *  may be several changes back, keeping its height above or below it (one on a bridge or hung on a wall too), as a new record
 *  (so the view and undo see it moved), its height to the millimetre a save keeps. A wide one (standing's `under`) moves by the
 *  least the ground under its base moved, so no part of it hangs over ground that rose less than under its origin (it sinks
 *  into ground that rose more instead); but never down by more than the ground under its origin went down, so ground lowered
 *  under one side doesn't bury it (that side stands over it). One with `fixed` keeps its height. A brush stroke's objects follow
 *  from where they stood when it began, so its many points don't add up their rounding. `start` follows the records it
 *  replaces. Returns the moved objects. */
export function followFrom(area, start) {
    const out = [];
    area.objects = area.objects.map(o => {
        const s = start.get(o);
        // (one that keeps its height: a kept dock or ship deck, its own floor whatever the ground under it does)
        if (!s || o.fixed) return o;
        const middle = area.groundAt(o.x, o.y) - s[0];
        const d = s[2]
                ? Math.max(Math.min(...footPoints(o, s[3]).map(([x, y], k) => area.groundAt(x, y) - s[2][k])), Math.min(middle, 0))
                : middle,
            z = d ? Math.round((s[1] + d) * 1000) / 1000 : s[1];
        if (z === o.z) return o;
        const next = { ...o, z };
        start.delete(o);
        start.set(next, s);
        out.push(next);
        return next;
    });
    return out;
}

/** Capture ground and saved object heights at the start, to avoid rounding drift over a held brush. */
export function terrainStanding(area, originals = [], bases = null) {
    const objects = new Map(area.objects.map(o => [o.id, { ground: area.groundAt(o.x, o.y), z: o.z }]));
    const imported = new Map();
    const removed = new Set(area.originals.removed);
    for (const original of originals) {
        if (removed.has(original.key)) continue;
        const moved = Object.hasOwn(area.originals.moved, original.key) ? area.originals.moved[original.key] : undefined;
        const { x, y, z } = { ...original, ...moved };
        if (![x, y, z].every(Number.isFinite)) continue;
        imported.set(original.key, { x, y, z, ground: area.groundAt(x, y) });
    }
    return { objects, imported, wide: standing(area, bases) };
}

/** Capture only the native records whose explicit heights the brush can move or replay. */
export function terrainOriginalAnchors(originals) {
    return originals
        .filter(o => ['placeable', 'door'].includes(o.kind) && typeof o.key === 'string' && [o.x, o.y, o.z].every(Number.isFinite))
        .map(({ key, x, y, z }) => ({ key, x, y, z }));
}

/** Move positioned placeables by the local ground delta, including a saved height above ground. */
export function followTerrain(area, start) {
    const moves = new Map(),
        fixed = new Set();
    for (const object of area.objects) {
        const anchor = start.objects.get(object.id);
        if (!anchor) continue;
        const id = `object:${object.id}`;
        if (object.fixed) fixed.add(id);
        const saved = start.wide.get(object);
        const middle = area.groundAt(object.x, object.y) - anchor.ground;
        const change = saved?.[2]
            ? Math.max(Math.min(...footPoints(object, saved[3]).map(([x,y],i) => area.groundAt(x,y) - saved[2][i])), Math.min(middle,0))
            : middle;
        moves.set(id, object.fixed ? 0 : change);
    }
    for (const [key, anchor] of start.imported)
        moves.set(`original:${key}`, area.groundAt(anchor.x, anchor.y) - anchor.ground);
    // Move a rigid assembly by the change at its saved pivot, unless a member keeps its absolute height.
    for (const group of area.groups ?? []) {
        if (!group.members.every(id => moves.has(id))) continue;
        const delta = group.members.some(id => fixed.has(id)) ? 0 : moves.get(group.members[0]);
        for (const id of group.members) moves.set(id, delta);
    }
    let changed = false;
    area.objects = area.objects.map(o => {
        const anchor = start.objects.get(o.id);
        if (!anchor || o.fixed || !Number.isFinite(anchor.z)) return o;
        const delta = moves.get(`object:${o.id}`);
        const z = delta ? Math.round((anchor.z + delta) * 1000) / 1000 : anchor.z;
        if (z === o.z) return o;
        changed = true;
        const next = { ...o, z };
        const saved = start.wide.get(o);
        start.wide.delete(o);
        start.wide.set(next, saved);
        return next;
    });
    let movedOriginals;
    for (const [key, anchor] of start.imported) {
        const delta = moves.get(`original:${key}`);
        const old = Object.hasOwn(area.originals.moved, key) ? area.originals.moved[key] : undefined;
        const z = delta ? Math.round((anchor.z + delta) * 1000) / 1000 : anchor.z;
        if (z === (old?.z ?? anchor.z)) continue;
        movedOriginals ??= new Map(Object.entries(area.originals.moved));
        movedOriginals.set(key, { ...old, x: anchor.x, y: anchor.y, z });
        changed = true;
    }
    if (movedOriginals) area.originals = { ...area.originals, moved: Object.fromEntries(movedOriginals) };
    return changed;
}
