// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's cliffs: the ground on one side of a line raised (or lowered) by a height, a step at the line, easing back
// down to the ground over `falloff` metres at the strip's outer edge and over its ends. On both sides, a ridge. Round a closed
// outline, a plateau: the inside raised, rising from the outline over `falloff` metres inward. Ported from ajh-finux's
// terrain sections (terrain-sections.js cliffDelta), re-expressed for one area and the `curve` command (commands.js).
//
// A cliff is a change added to the ground beneath it (cliffChange: sample to metres), a layer in the curves' height stack
// (stack.js) as a levelled road is, its heights kept the same way (roads.js, `heights` and past the area's edge `bandHeights`):
// moving or removing it puts back what was beneath it where it still shows what the cliff put there, and lays the curves over it
// again; a height changed by hand since is the builder's. With a `texture` or a `mix`, it paints its face: the ground it made
// steeper than STEEP, owned as a road's paint is (`runs`, `bandRuns`).

import { SPACING } from './area.js';
import { mixPlan, patchAt, patchChoice } from './mix.js';
import { checkAnchors, grids, layLayer, validRuns, validHeights } from './roads.js';
import { checkSections } from './sections.js';
import { SIDES, linePath, stripReach, onSide, sideReach, outlineInside, ease } from './sides.js';

/** A cliff's height (m, either way), strip width and falloff (m), at least and at most. */
export const CLIFF_HEIGHT_MIN = 0.25;
export const CLIFF_HEIGHT_MAX = 50;
export const CLIFF_WIDTH_MIN = 1;
export const CLIFF_WIDTH_MAX = 100;
export const CLIFF_FALLOFF_MAX = 100;
/** A closed cliff's anchors, at least. */
export const OUTLINE_MIN = 3;
/** The slope (rise over run) past which a painted cliff paints its ground: 45 degrees. */
const STEEP = 1;
/** The most samples one cliff changes. */
export const CLIFF_SAMPLES_MAX = 300000;

const finite = v => typeof v === 'number' && Number.isFinite(v);

/** Refuses a cliff command's shape and size: `{ anchors, closed?, side?, width, height, falloff? }`. Its anchors as kept. */
export function checkCliff(area, cmd) {
    if (area.enclosed()) throw new Error('cliffs are raised outdoors, not in a cave or interior');
    const anchors = checkAnchors(cmd.anchors);
    checkSections(anchors, 'cliff');
    if (cmd.closed != null && typeof cmd.closed !== 'boolean') throw new Error('closed is true or false');
    if (cmd.closed && anchors.length < OUTLINE_MIN) throw new Error(`a closed cliff has ${OUTLINE_MIN} anchors at least`);
    if (cmd.side != null && !SIDES.includes(cmd.side)) throw new Error(`a cliff's side is ${SIDES.join(', ')}`);
    if (!cmd.closed && !(cmd.width >= CLIFF_WIDTH_MIN && cmd.width <= CLIFF_WIDTH_MAX))
        throw new Error(`a cliff is ${CLIFF_WIDTH_MIN} to ${CLIFF_WIDTH_MAX} m wide`);
    if (!(finite(cmd.height) && Math.abs(cmd.height) >= CLIFF_HEIGHT_MIN && Math.abs(cmd.height) <= CLIFF_HEIGHT_MAX))
        throw new Error(`a cliff is ${CLIFF_HEIGHT_MIN} to ${CLIFF_HEIGHT_MAX} m high (or that low, below zero)`);
    if (cmd.falloff != null && !(cmd.falloff >= 0 && cmd.falloff <= CLIFF_FALLOFF_MAX))
        throw new Error(`a cliff's falloff is 0 to ${CLIFF_FALLOFF_MAX} m`);
    return anchors;
}

/**
 * The change cliff `c` (`{ anchors, closed?, side?, width, height, falloff? }`) adds to the ground of `frame` (sides.js): a Map
 * from sample to metres, ascending, none 0. Open: on its `side` of the line, within its reach (sideReach), `height` at the
 * line, eased to nothing over `falloff` at the strip's outer edge (at most the strip's width) and over its ends (at most half
 * its length). Closed: inside the outline, eased up from nothing at the outline to `height` at `falloff` in.
 */
export function cliffChange(frame, c) {
    const path = linePath(c.anchors, !!c.closed),
        falloff = c.falloff ?? 0,
        out = new Map();
    if (c.closed) {
        for (const [k, d] of outlineInside(frame, path, falloff)) {
            const v = c.height * (falloff > 0 ? ease(d / falloff) : 1);
            if (v) out.set(k, v);
        }
    } else {
        const side = c.side ?? 'left',
            reach = sideReach(side, c.width),
            strip = stripReach(frame, path, reach),
            across = Math.min(falloff, reach),
            along = Math.min(falloff, strip.total / 2);
        for (const [k, { d, sign, s }] of strip) {
            if (!onSide(side, sign)) continue;
            const w = (across > 0 ? ease((reach - d) / across) : 1) * (along > 0 ? ease(Math.min(s, strip.total - s) / along) : 1);
            const v = c.height * w;
            if (v) out.set(k, v);
        }
    }
    if (out.size > CLIFF_SAMPLES_MAX) throw new Error('the cliff is too large: draw it in smaller pieces');
    return out;
}

/** A height `below` with a cliff's change `add` on it, as the area keeps heights. */
export const cliffHeight = (below, add) => Math.fround(below + add);

/**
 * The heights cliff `curve` lays over the ground as it is now (the area's, and the band's past its edge), as roads.js
 * roadLevelPlan's: for each grid, `{ band, grid, keys, value(q, now) }`, `value` the height it makes of key `q` over ground
 * `now`. The stack (stack.js) lays them.
 */
export function cliffPlan(area, curve) {
    return grids(area, curve).map(({ grid, origin, keep }) => {
        const add = cliffChange({ x0: -origin, y0: -origin, nx: grid.nx, ny: grid.ny }, curve),
            keys = [...add.keys()].filter(keep);
        return { band: grid !== area, grid, keys, value: (q, now) => cliffHeight(now, add.get(keys[q])) };
    });
}

/**
 * Paints cliff `curve`'s face (one of area.curves, its heights laid): the ground its change made steeper than STEEP, with its
 * texture or mix, made its own. `take(k)` and `takeBand(k)`, `band`: as roads.js paintRoad's, which hands a cliff here. Returns
 * `{ rect, band }`.
 */
export function paintCliff(area, curve, { take = () => true, takeBand = () => true, band = true } = {}) {
    let pick;
    if (curve.mix) {
        const plan = mixPlan(
            curve.mix,
            curve.mix.textures.map(t => area.materialIndex(t.id)),
        );
        pick = (x, y) => {
            const { ci, cj } = patchAt(x, y, plan.patch, plan.seed);
            return plan.indices[patchChoice(plan, ci, cj).k];
        };
    } else {
        const m = area.materialIndex(curve.texture);
        pick = () => m;
    }
    const out = { rect: null, band: false };
    for (const G of grids(area, curve)) {
        const { grid, origin, keep } = G;
        if (grid !== area && !band) continue;
        const ok = grid === area ? take : takeBand,
            add = cliffChange({ x0: -origin, y0: -origin, nx: grid.nx, ny: grid.ny }, curve),
            face = steepFace(grid, add, k => keep(k) && ok(k));
        const rect = layLayer(area, G.paint, curve, face, n => {
            const k = face[n],
                i = k % grid.nx;
            return pick(i * SPACING - origin, ((k - i) / grid.nx) * SPACING - origin);
        });
        if (grid === area) out.rect = rect;
        else out.band = !!rect;
    }
    return out;
}

/** The samples of `grid` (ascending, each `keep`) where cliff change `add` made the ground steeper than STEEP to a neighbour: on
 *  either side of that step. */
function steepFace(grid, add, keep) {
    const nx = grid.nx,
        h = grid.heights,
        face = new Set();
    const steep = (k, m) => Math.abs((add.get(k) ?? 0) - (add.get(m) ?? 0)) > 0 && Math.abs(h[k] - h[m]) > STEEP * SPACING;
    for (const k of add.keys()) {
        const i = k % nx,
            j = (k - i) / nx;
        for (const [di, dj] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ]) {
            const a = i + di,
                b = j + dj;
            if (a < 0 || b < 0 || a >= nx || b >= grid.ny) continue;
            const m = b * nx + a;
            if (steep(k, m)) {
                face.add(k);
                face.add(m);
            }
        }
    }
    return [...face].filter(keep).sort((p, q) => p - q);
}

/** The record of cliff `cmd` (checkCliff's, its anchors `anchors`) as curve `id`, its heights and paint not laid yet. */
export function cliffRecord(cmd, anchors, id) {
    const curve = { id, featureKind: 'cliff', anchors, height: cmd.height };
    if (cmd.closed) curve.closed = true;
    else Object.assign(curve, { side: cmd.side ?? 'left', width: cmd.width });
    if (cmd.falloff > 0) curve.falloff = cmd.falloff;
    if (cmd.mix) curve.mix = cmd.mix;
    else if (cmd.texture != null) curve.texture = cmd.texture;
    if (curve.mix || curve.texture != null) curve.runs = [];
    return curve;
}

/** Whether `c` is a cliff record an area of `samples` samples (and its band of `bandSamples`) can keep, as a saved area holds it. */
export function validCliff(c, samples, bandSamples = 0) {
    if (c?.featureKind !== 'cliff' || !Number.isInteger(c.id) || c.id < 1) return false;
    try {
        checkSections(checkAnchors(c.anchors), 'cliff');
    } catch {
        return false;
    }
    if (c.closed !== undefined && c.closed !== true) return false;
    if (c.closed ? c.anchors.length < OUTLINE_MIN : !(SIDES.includes(c.side) && finite(c.width) && c.width > 0)) return false;
    if (!finite(c.height) || (c.falloff !== undefined && !(finite(c.falloff) && c.falloff >= 0))) return false;
    const painted = typeof c.texture === 'string' || Array.isArray(c.mix?.textures);
    if (painted ? !validRuns(c.runs, samples) : c.runs !== undefined) return false;
    if (c.bandRuns !== undefined && !validRuns(c.bandRuns, bandSamples)) return false;
    return validHeights(c.heights, samples) && validHeights(c.bandHeights, bandSamples);
}
