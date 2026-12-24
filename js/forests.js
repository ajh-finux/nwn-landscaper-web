// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's forest edges: placeables (a model, or a mix with shares as Scatter's) set along one side of a line, on both,
// or with `closed` all over the inside of an outline. Ported from ajh-finux's forest generation (generate.js, native-forest.js):
// a lattice of cells `spacing` metres apart, fixed to the area's metres, each kept at `density` by a hash of the forest's
// `seed` and the cell, so a forest drawn again over the same ground puts the same tree in the same cell. Here each tree is set
// off its cell's middle by up to JITTER of a cell (a hash too), so the rows don't show, and is a Scatter object (area.objects).
//
// A forest edge owns the objects it placed: its `trees` are [object id, x, y, z, bearing, scale, its model's place in `models`],
// as it placed them. Moving, reshaping or removing it takes away each of those still as it placed it, and places anew; an
// object moved or changed by hand since is the builder's and stays.

import { SPACING, savedObject } from './area.js';
import { pointsOnBase, firmUnder, spansTile } from './footing.js';
import { checkAnchors } from './roads.js';
import { checkSections } from './sections.js';
import { SIDES, curveLine, stripReach, onSide, sideReach, outlineInside, frameAround } from './sides.js';
import * as dm from './dmath.js';

/** The metres between a forest edge's cells, at least and at most (ajh-finux's range), and its strip's width. */
export const FOREST_SPACING_MIN = 0.625;
export const FOREST_SPACING_MAX = 20;
export const FOREST_WIDTH_MIN = 1;
export const FOREST_WIDTH_MAX = 100;
/** The most trees one forest edge places, and cells it may look at. */
export const FOREST_TREES_MAX = 4096;
const CELLS_MAX = 2e6;
/** How far a tree is set off its cell's middle, at most, as a share of the cell, each way. */
const JITTER = 0.6;
/** A closed forest's anchors, at least. */
const OUTLINE_MIN = 3;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/** A number in [0, 1) for cell (i, j) of a forest with `seed`, channel `channel`: the same every time (ajh-finux's
 *  forestRandom, an FNV-1a hash mixed down). */
export function forestRandom(seed, i, j, channel = 0) {
    let h = 2166136261;
    for (const c of `${seed}:${i}:${j}:${channel}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
}

/** One of `models` for `r` in [0, 1), by each one's `share` (none: 1). Its place in the list. */
function pick(models, r) {
    const shares = models.map(m => (finite(m.share) ? Math.max(0, m.share) : 1)),
        total = shares.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return Math.min(models.length - 1, Math.floor(r * models.length));
    let left = r * total;
    for (let k = 0; k < models.length; k++) {
        left -= shares[k];
        if (left < 0 && shares[k] > 0) return k;
    }
    return shares.findLastIndex(s => s > 0);
}

/** Refuses a forest edge command: `{ anchors, closed?, side?, width, spacing, density, seed, models, min?, max?, solid?,
 *  steep? }`. Its anchors as kept. */
export function checkForest(cmd) {
    const anchors = checkAnchors(cmd.anchors);
    checkSections(anchors, 'forest-edge');
    if (cmd.closed != null && typeof cmd.closed !== 'boolean') throw new Error('closed is true or false');
    if (cmd.closed && anchors.length < OUTLINE_MIN) throw new Error(`a closed forest has ${OUTLINE_MIN} anchors at least`);
    if (cmd.side != null && !SIDES.includes(cmd.side)) throw new Error(`a forest edge's side is ${SIDES.join(', ')}`);
    if (!cmd.closed && !(cmd.width >= FOREST_WIDTH_MIN && cmd.width <= FOREST_WIDTH_MAX))
        throw new Error(`a forest edge is ${FOREST_WIDTH_MIN} to ${FOREST_WIDTH_MAX} m wide`);
    if (!(cmd.spacing >= FOREST_SPACING_MIN && cmd.spacing <= FOREST_SPACING_MAX))
        throw new Error(`a forest's trees are ${FOREST_SPACING_MIN} to ${FOREST_SPACING_MAX} m apart`);
    if (!(cmd.density >= 0 && cmd.density <= 1)) throw new Error("a forest's density is 0 to 1");
    if (!Number.isInteger(cmd.seed)) throw new Error('a forest has a whole-number seed');
    if (!Array.isArray(cmd.models) || !cmd.models.length || !cmd.models.every(m => typeof m?.model === 'string' && m.model))
        throw new Error('a forest has a model or a mix of them');
    for (const k of ['min', 'max']) if (cmd[k] != null && !(cmd[k] > 0 && cmd[k] <= 10)) throw new Error('a size is above 0, 10 at most');
    return anchors;
}

/** Whether `a` and `b` are the same as a save keeps an object's numbers (area.js OBJECT_STEPS: 1 mm, a ten-thousandth). */
const kept = (a, b, step) => Math.abs(a - b) < step * 0.6;

/** The ids of forest edge `curve`'s objects still as it placed them (the rest were moved, changed or taken away). */
function stillOwned(area, curve) {
    const byId = new Map(area.objects.map(o => [o.id, o])),
        mine = new Set();
    for (const [id, x, y, z, bearing, scale, m] of curve.trees ?? []) {
        const o = byId.get(id);
        if (
            o &&
            kept(o.x, x, 1e-3) &&
            kept(o.y, y, 1e-3) &&
            kept(o.z, z, 1e-3) &&
            kept(o.bearing, bearing, 1e-4) &&
            kept(o.scale, scale, 1e-4) &&
            !o.pitch &&
            !o.roll &&
            !o.age &&
            o.model === curve.models[m]?.model
        )
            mine.add(id);
    }
    return mine;
}

/** The trees each forest edge of `area` still owns: a Map from its id to their ids (stillOwned), for followTrees. */
export const forestsOwning = area =>
    new Map(area.curves.filter(c => c.featureKind === 'forest-edge').map(c => [c.id, stillOwned(area, c)]));

/** Forest edges' records of their trees moved with the ground (footing.js followFrom: `moved`), each still the forest's
 *  before (`owning`, forestsOwning's) given its new height, so it stays the forest's. */
export function followTrees(area, owning, moved) {
    const z = new Map(moved.map(o => [o.id, o.z]));
    const ours = (c, t) => owning.get(c.id)?.has(t[0]) && z.has(t[0]);
    area.curves = area.curves.map(c =>
        c.featureKind === 'forest-edge' && c.trees.some(t => ours(c, t))
            ? { ...c, trees: c.trees.map(t => (ours(c, t) ? [t[0], t[1], t[2], z.get(t[0]), ...t.slice(4)] : t)) }
            : c,
    );
}

/** Takes forest edge `curve`'s trees away, those still as it placed them (the rest are the builder's). Doesn't take it off the
 *  list. Returns the objects removed. */
export function liftForest(area, curve) {
    const mine = stillOwned(area, curve);
    if (!mine.size) return [];
    const gone = area.objects.filter(o => mine.has(o.id));
    area.objects = area.objects.filter(o => !mine.has(o.id));
    return gone;
}

/**
 * Where forest edge `c` (checkForest's fields) puts its trees on `area`, as objects without ids: the lattice's cells inside its
 * footprint that its density keeps, each on dry ground an object may stand on (with `steep`, walkable under its whole base),
 * none nearer than half a cell to another object (`others`: the area's objects it must keep clear of).
 */
export function forestTrees(area, c, others = area.objects) {
    const closed = !!c.closed,
        path = curveLine(c),
        side = c.side ?? 'both',
        reach = closed ? 0 : sideReach(side, c.width),
        spacing = c.spacing;
    // The footprint as samples of a frame round it, each cell's point then read at its nearest sample.
    const frame = frameAround(path, reach + SPACING);
    let inside;
    if (closed) inside = new Set(outlineInside(frame, path).keys());
    else {
        inside = new Set();
        for (const [k, { sign }] of stripReach(frame, path, reach)) if (onSide(side, sign)) inside.add(k);
    }
    if (!inside.size) return [];
    const i0 = Math.floor(frame.x0 / spacing),
        i1 = Math.ceil((frame.x0 + (frame.nx - 1) * SPACING) / spacing),
        j0 = Math.floor(frame.y0 / spacing),
        j1 = Math.ceil((frame.y0 + (frame.ny - 1) * SPACING) / spacing);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > CELLS_MAX) throw new Error('the forest is too large for its spacing: draw it in pieces');
    // Other objects in buckets a cell wide, to keep clear of.
    const clear = spacing / 2,
        bucket = new Map(),
        key = (x, y) => `${Math.floor(x / spacing)},${Math.floor(y / spacing)}`;
    for (const o of others) {
        if (spansTile(o)) continue;
        const b = key(o.x, o.y);
        if (!bucket.has(b)) bucket.set(b, []);
        bucket.get(b).push(o);
    }
    const crowded = (x, y) => {
        const bi = Math.floor(x / spacing),
            bj = Math.floor(y / spacing);
        for (let dj = -1; dj <= 1; dj++)
            for (let di = -1; di <= 1; di++)
                for (const o of bucket.get(`${bi + di},${bj + dj}`) ?? []) if (dm.hypot(o.x - x, o.y - y) < clear) return true;
        return false;
    };
    const lo = Math.min(c.min ?? 1, c.max ?? 1),
        hi = Math.max(c.min ?? 1, c.max ?? 1),
        out = [];
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const r = (n = 0) => forestRandom(c.seed, i, j, n);
            if (!(r(0) < c.density)) continue;
            const x = (i + 0.5 + (r(1) - 0.5) * JITTER) * spacing,
                y = (j + 0.5 + (r(2) - 0.5) * JITTER) * spacing;
            const fi = Math.round((x - frame.x0) / SPACING),
                fj = Math.round((y - frame.y0) / SPACING);
            if (fi < 0 || fj < 0 || fi >= frame.nx || fj >= frame.ny || !inside.has(fj * frame.nx + fi)) continue;
            if (!area.onGround(x, y, 0.5)) continue;
            if (!area.beyond(x, y)) {
                const s = area.sampleAt(x, y);
                if (area.depth(s.i, s.j) > 0 || area.chasm?.[s.j * area.nx + s.i]) continue;
            }
            if (crowded(x, y)) continue;
            const m = pick(c.models, r(3)),
                model = c.models[m];
            const o = { model: model.model, appearance: model.appearance, x, y, z: 0, bearing: r(4) * Math.PI * 2 };
            o.scale = lo + r(5) * (hi - lo);
            if (c.steep && !firmUnder(area, o, model.base)) continue;
            o.z = Math.min(...pointsOnBase(o, model.base).map(([u, v]) => area.groundAt(u, v)));
            o.solid = !!c.solid;
            o.baked = true;
            // (its numbers as a save keeps them, so the tree saved and opened is still as the forest placed it)
            const s = savedObject(o);
            for (const f of ['x', 'y', 'z', 'bearing', 'scale']) o[f] = s[f] ?? (f === 'scale' ? 1 : 0);
            if (out.length >= FOREST_TREES_MAX)
                throw new Error(`a forest edge places ${FOREST_TREES_MAX} trees at most: lower its density, or space them further`);
            out.push({ tree: o, m });
        }
    return out;
}

/**
 * Draws forest edge `cmd` (checkForest's) as curve `id`, in place of forest edge `old` (or a new one): `old`'s trees still as
 * it placed them taken away, the new ones placed, the record on top of the list. Returns `{ added, removed }` (objects).
 */
export function drawForest(area, cmd, anchors, old, id) {
    const removed = old ? liftForest(area, old) : [];
    if (old) area.curves = area.curves.filter(c => c !== old);
    const curve = { id, featureKind: 'forest-edge', anchors };
    if (cmd.closed) curve.closed = true;
    else Object.assign(curve, { side: cmd.side ?? 'both', width: cmd.width });
    Object.assign(curve, {
        spacing: cmd.spacing,
        density: cmd.density,
        seed: cmd.seed,
        models: cmd.models.map(m => ({ ...m })),
        min: cmd.min ?? 1,
        max: cmd.max ?? 1,
    });
    if (cmd.solid) curve.solid = true;
    if (cmd.steep) curve.steep = true;
    const placed = forestTrees(area, curve);
    const added = placed.map(({ tree }) => ({ id: area.nextObjectId++, ...tree }));
    area.objects.push(...added);
    curve.trees = added.map((o, n) => [o.id, o.x, o.y, o.z, o.bearing, o.scale, placed[n].m]);
    area.curves = [...area.curves, curve];
    return { added, removed };
}

/** Removes forest edge `old`: its trees still as it placed them, and the record. Returns the objects removed. */
export function removeForest(area, old) {
    const removed = liftForest(area, old);
    area.curves = area.curves.filter(c => c !== old);
    return removed;
}

/** Whether `c` is a forest edge record as a saved area holds it. */
export function validForest(c) {
    if (c?.featureKind !== 'forest-edge' || !Number.isInteger(c.id) || c.id < 1) return false;
    try {
        checkSections(checkAnchors(c.anchors), 'forest-edge');
    } catch {
        return false;
    }
    if (c.closed !== undefined && c.closed !== true) return false;
    if (c.closed ? c.anchors.length < OUTLINE_MIN : !(SIDES.includes(c.side) && finite(c.width) && c.width > 0)) return false;
    if (!(finite(c.spacing) && c.spacing > 0 && finite(c.density) && Number.isInteger(c.seed))) return false;
    if (!Array.isArray(c.models) || !c.models.length || !c.models.every(m => typeof m?.model === 'string')) return false;
    return (
        Array.isArray(c.trees) &&
        c.trees.length <= FOREST_TREES_MAX &&
        c.trees.every(t => Array.isArray(t) && t.length === 7 && t.every(finite) && Number.isInteger(t[0]) && Number.isInteger(t[6]))
    );
}
