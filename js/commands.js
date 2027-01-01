// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Every change the editor makes to an area's map, as a command: plain JSON (`{ type, ... }`) that carries all it needs (area
// metres, each brush point's frame time, a seed for anything random, texture ids, models' bases), applied here and nowhere
// else. Nothing here reads the page, the clock or Math.random, so the same commands on the same area always make the same
// area: an edit can be logged, replayed, or one day sent to someone else's editor.
//
// One command is one undo step. A drag builds its command as it goes (a stroke's points, a water level, a move) and applies it
// as it grows, through the same code a whole command takes (startCommand, extendStroke, updateCommand, endCommand), so the
// command that ends up logged makes what the drag made.

import { UNDO_FIELDS, SPACING, fromBase64, same, setTilt } from './area.js';
import { stamp, chasmStamp, chasmEdge, roomRect, roomFloor, cutRoom, rampPlan, cutRamp, descentPlan, cutDescent } from './tools.js';
import { mixPlan, mixStamp } from './mix.js';
import { StrokePaint } from './blend.js';
import { fillShape, insideShape, SHAPE_MIN } from './shapefill.js';
import {
    CURVE_KINDS,
    CURVES_MAX,
    ROAD_WIDTH_MIN,
    ROAD_WIDTH_MAX,
    checkAnchors,
    fadeMax,
    paintRoad,
    liftRoad,
    paintKeys,
    pathReach,
    reachSet,
    releaseCurves,
    brushCover,
    watchCurves,
    curveNoun,
    roadHeightsOf,
    curvePath,
    SHOULDER_MAX,
} from './roads.js';
import { checkStream, releaseStreams, streamWater, streamReach, bedPath, bedSamplesOf } from './streams.js';
import { shapeReach, LAKE_FADE_WIDTH } from './lakes.js';
import { checkSections, widest } from './sections.js';
import { checkCliff, cliffRecord } from './cliffs.js';
import { checkForest, drawForest, removeForest, forestsOwning, followTrees } from './forests.js';
import { waterfallRecord } from './waterfalls.js';
import { carveKept, uncarve, cutSamples, checkEntrance, paintsEarth, SINK_EARTH } from './entrance.js';
import { barePlan, layEntrances, liftEntrances, waterOver, waterAgain } from './entrancelayer.js';
import { checkBridge, bridgeRecord, BRIDGES_MAX } from './bridges.js';
import { checkWall, joinedTo, wallRecord, WALLS_MAX } from './walls.js';
import { lightStamp, lightFill } from './lights.js';
import { ambienceStamp, envOf, fill, clearKinds, seeded, treesOf } from './ambience.js';
import { standsAt, firmUnder, spansTile, standing, followFrom, addBases, cleanBases } from './footing.js';
import { carryChange, revert } from './revert.js';
import { checkPurge, applyPurge } from './legacy-purge.js';
import { checkGroupCommand, applyGroupCommand, tidy as tidyGroups } from './groups.js';
import { planStoneCircle } from './megalith.js';
import { creaturesAt } from './creaturescatter.js';
import { applyRule, checkRule } from './rules.js';
import { CoverPaint, coverOk } from './cover.js';
import { Band } from './band.js';
import { checkLayerCommand, applyLayerCommand, tidy as tidyLayers, isLayerId, curveForFile } from './layers.js';
import { checkPictureCommand, applyPictureCommand, tidyPictures } from './pictures.js';
import { stampGeomorph, stampLayout, checkStamp, slotEdited, slotSum } from './geomorph.js';
import { roofProblem, setRoof } from './roof.js';
import { pastePlan, pasteGround } from './groundcopy.js';
import { applyTileSwap, checkTileSwap } from './tilefits.js';
import { padsBefore, settlePads, unlayPads } from './pads.js';
import * as dm from './dmath.js';

/** The brushes that shape and paint the band round the area too (band.js), where they reach past its edge (a mix too). */
const BAND_TOOLS = new Set(['raise', 'lower', 'smooth', 'flatten', 'paint']);
/** The brushes that move the ground, so the water floods again when they end. */
const MOVE_GROUND = new Set(['raise', 'lower', 'smooth', 'flatten', 'dig', 'chasm']);
/** What a `set` may change: the fields undo brings back, but the roof, whose rock goes with it (`roof`). */
const SETTABLE = new Set(UNDO_FIELDS.filter(f => f !== 'roof' && f !== 'rock'));
/** The edits besides strokes (MOVE_GROUND) whose ground the objects standing on it follow (grounded). Draw's curves move theirs
 *  in their stack (stacked); undo, redo and a live session's revert put back the objects with the ground. */
const MOVES_GROUND = new Set([
    'chasmEdge',
    'room',
    'ramp',
    'descent',
    'entranceAdd',
    'entranceSet',
    'entranceRemove',
    'heights',
    'rule',
    'groundPaste',
]);
/** Whether `cmd` may move the ground under objects (grounded, stacked): what carries the wide objects' bases (footing.js
 *  widesOf) as `bases`. */
export const movesGround = cmd =>
    MOVES_GROUND.has(cmd.type) ||
    (cmd.type === 'stroke' && MOVE_GROUND.has(cmd.tool)) ||
    cmd.type === 'curve' ||
    cmd.type === 'curveRemove' ||
    cmd.type === 'tileSwap';
/** The box (metres, `{ x0, y0, x1, y1 }`) in which command `cmd` (movesGround's) may move the ground, for the wide objects' bases
 *  it carries; null: anywhere. A stroke's is its points' so far (extendStroke takes the rest's). */
export function editBox(cmd) {
    const box = (pts, r) =>
        pts.length
            ? {
                  x0: Math.min(...pts.map(p => p.x)) - r,
                  y0: Math.min(...pts.map(p => p.y)) - r,
                  x1: Math.max(...pts.map(p => p.x)) + r,
                  y1: Math.max(...pts.map(p => p.y)) + r,
              }
            : { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const pts = list => (Array.isArray(list) ? list.filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)) : []);
    if (cmd.type === 'stroke') {
        const p = pts(cmd.points);
        return box(p, Math.max(cmd.radius ?? 0, ...p.map(q => q.radius ?? 0)));
    }
    // (a curve's ground reaches its width and fall-off past its line; the curves laid again over it, a little more)
    if (cmd.type === 'curve' && pts(cmd.anchors).length)
        return box(pts(cmd.anchors), (cmd.width ?? 0) + (cmd.falloff ?? 0) + (cmd.bank ?? 0) + 15);
    if (cmd.type === 'tileSwap' && cmd.rect) {
        const { i0, i1, j0, j1 } = cmd.rect;
        return { x0: (i0 - 1) * SPACING, y0: (j0 - 1) * SPACING, x1: (i1 + 1) * SPACING, y1: (j1 + 1) * SPACING };
    }
    if (cmd.type === 'groundPaste' && Number.isInteger(cmd.i) && Number.isInteger(cmd.j) && cmd.patch) {
        const side = Math.max(cmd.patch.w, cmd.patch.h) - 1;
        return { x0: cmd.i * SPACING, y0: cmd.j * SPACING, x1: (cmd.i + side) * SPACING, y1: (cmd.j + side) * SPACING };
    }
    if (cmd.type === 'rule' && cmd.region) {
        const r = cmd.region;
        return { x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) };
    }
    return null;
}

/** The commands that leave the roads' ground to the roads (roads.js watchCurves): theirs, and those that put a state back. */
const KEEPS_CURVES = new Set([
    'entranceAdd',
    'entranceSet',
    'entranceRemove',
    'curve',
    'curveRemove',
    'curveBack',
    'layerImport',
    'undo',
    'redo',
    'revert',
    'set',
    'legacyPurge',
]);
/** The edits after which the streams' heights aren't checked for the builder's changes: theirs, and undo's. */
const KEEPS_STREAMS = new Set(['curve', 'curveRemove', 'curveBack', 'layerImport', 'undo', 'redo']);
/** The edits after which the objects' pads (pads.js) aren't settled: those that put a state back whole, pads and all. */
const KEEPS_PADS = new Set(['undo', 'redo', 'revert']);
/** The lists `add` and `remove` work on, with the counter that gives their ids. */
const LISTS = { objects: 'nextObjectId', things: 'nextThingId' };

/** `cmd` as JSON keeps it: what is applied and logged, so a replay reads exactly the numbers the editor applied. (JSON would
 *  write NaN or Infinity as null: refused instead.) */
const copy = cmd =>
    JSON.parse(
        JSON.stringify(cmd, (_k, v) => {
            if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('an edit holds numbers that are finite');
            return v;
        }),
    );

/**
 * Applies `cmd` to `area` as one undo step (undo and redo take none). `env`: read-only lookups; none is needed yet, as commands
 * carry their texture ids and models' bases. Returns what changed, for the view: `rect` (samples, i0..i1, j0..j1), `wet` (samples
 * whose water changed), `band`, `added` and `removed` (objects or things), and each type's own (see HANDLERS).
 */
export function applyCommand(area, cmd, env = {}) {
    const run = startCommand(area, cmd, env);
    return { ...run.result, ...endCommand(area, run) };
}

/**
 * Starts `cmd` (its undo step, and what it holds so far) and returns the run for extendStroke, updateCommand and endCommand.
 * `defer`: a `set` whose undo step is taken only when it ends (endCommand), so a cancelled one (cancelCommand) leaves the undo
 * and redo history as it was: a transform the builder may still cancel.
 */
export function startCommand(area, cmd, env = {}, { defer = false } = {}) {
    const h = handler(cmd);
    const run = { cmd: copy(cmd), state: {}, env, before: null };
    // (the wide objects' bases, footing.js widesOf: what the objects on ground it moves follow; checked, as another editor's)
    const bases = cleanBases(run.cmd.bases);
    if (bases) run.state.bases = bases;
    // (from the area as its save reads back, as every editor of a live session holds it: Area.asSaved)
    area.asSaved();
    // (a command that can be refused is checked first, so a refused one takes no undo step and leaves Redo as it was)
    h.check?.(area, run.cmd, run.state);
    if (defer) {
        if (cmd.type !== 'set') throw new Error('only a set can wait for its undo step');
        run.before = area.snapshot();
    } else if (takesStep(cmd)) area.beginStroke();
    const apply = () => h.apply(area, run.cmd, run.state, env);
    const pads = KEEPS_PADS.has(cmd.type) ? null : padsBefore(area);
    run.result = watched(area, run.cmd, MOVES_GROUND.has(cmd.type) ? () => grounded(area, apply, { bases }) : apply);
    if (pads) {
        run.state.padsWere = pads;
        run.result = withPads(area, run.state, run.result, pads);
    }
    return run;
}

/** `result` (what an edit changed) with what settling the pads after it changed (pads.js settlePads, from the pads laid before
 *  it, `were`): the ground it levelled and gave back in `rect`, its water in `wet`, the objects it stood up or moved in
 *  `objects`, and `pads` true. What to take back is kept in `state.pads`. */
function withPads(area, state, result, were) {
    const j = settlePads(area, were);
    state.pads = j;
    if (!j) return result;
    const wet = j.heights.size ? reflood(area) : null;
    return {
        ...result,
        rect: union(result?.rect ?? null, j.rect),
        wet: union(result?.wet ?? null, wet),
        ...(j.objects.size && { objects: [...new Set([...(result?.objects ?? []), ...j.objects])] }),
        pads: true,
    };
}

/** Takes back the pads settled after a run's command (withPads), before the command itself is taken back or made again. The
 *  samples whose heights came back, or null. */
function unsettle(area, state) {
    const j = state.pads;
    state.pads = null;
    if (!j) return null;
    unlayPads(area, j);
    if (j.heights.size && area.water.length) area.floodWater();
    return j.rect;
}

/** Adds `points` to a stroke under way and applies them; `bases` (footing.js widesOf), the wide objects they reach that the
 *  stroke doesn't have yet, first: their ground is still as the stroke began. Returns what they changed. */
export function extendStroke(area, run, points, bases = null) {
    const more = cleanBases(copy(bases));
    if (more) {
        run.cmd.bases = { ...run.cmd.bases, ...more };
        run.state.bases = { ...run.state.bases, ...more };
        if (run.state.standing) addBases(area, run.state.standing, more);
    }
    const from = run.cmd.points.length;
    run.cmd.points.push(...copy(points));
    const pads = padsBefore(area);
    const out = watched(area, run.cmd, () => applyStrokePoints(area, run.cmd, from, run.state));
    return withPads(area, {}, out, pads);
}

/** Makes `cmd` (of the same type, and the same records) the run's command, as if it had been applied in its place. */
export function updateCommand(area, run, cmd) {
    const h = handler(run.cmd);
    if (!h.update || cmd.type !== run.cmd.type) throw new Error(`a ${run.cmd.type} can't change into a ${cmd.type}`);
    run.cmd = copy(cmd);
    const back = unsettle(area, run.state);
    run.result = watched(area, run.cmd, () => h.update(area, run.cmd, run.state, run.env));
    if (run.state.padsWere) run.result = withPads(area, run.state, run.result, run.state.padsWere);
    if (back) run.result = { ...run.result, rect: union(run.result?.rect ?? null, back), pads: true };
    return run.result;
}

/** Runs `f`, a part of command `cmd`, taking from the roads the ground it paints or reshapes under them (watchCurves). */
function watched(area, cmd, f) {
    if (!area.curves.length || KEEPS_CURVES.has(cmd.type)) return f();
    const watch = watchCurves(area);
    try {
        return f();
    } finally {
        watch.done();
    }
}

/** Ends a run: what its end changes (a stroke's water), and a deferred one's undo step. */
export function endCommand(area, run) {
    const out = handler(run.cmd).end?.(area, run.cmd, run.state) ?? {};
    // A height changed by any other edit is the builder's: a stream no longer owns it (streams.js).
    if (!KEEPS_STREAMS.has(run.cmd.type)) releaseStreams(area, carvedNow(area));
    // (a member taken out by this edit, or by someone else's before it, leaves its group: groups.js)
    if (tidyGroups(area)) out.groups = true;
    // (a curve or picture taken away leaves its layer: layers.js)
    if (tidyPictures(area)) out.pictures = true;
    if (tidyLayers(area)) out.layers = true;
    area.asSaved();
    if (run.before) {
        // (a deferred set's step begins only now: the ground its pads changed goes into it, not the step before, so they are taken
        // off while it begins and laid again, the same, after)
        const pads = run.state.pads?.heights.size ? unsettle(area, run.state) : null;
        area.beginStroke(run.before);
        if (pads) withPads(area, run.state, {}, run.state.padsWere);
    }
    return out;
}

/** Whether a sample's height is as an entrance's carving left it: a cut over the curves' ground, not a builder's change. */
function carvedNow(area) {
    const cut = new Map();
    for (const e of area.entrances) for (const [k, h] of cutSamples(area, e) ?? []) cut.set(k, h);
    return k => cut.has(k) && cut.get(k) === area.heights[k];
}

/** Takes back a run of a set that took no undo step of its own (takesStep): its fields as they were. A live session (share.js)
 *  takes back its own commands not yet confirmed this way, or with undo, to apply someone else's before them. */
export function revertSet(area, run) {
    unsettle(area, run.state);
    restore(area, run.state);
}

/** The counters that give new records their ids, which undo leaves as they are (an id is never given twice): a live session
 *  puts them back with a command it takes back, so the command applied again gives the ids every other editor gives. */
export const counters = area => ({
    objects: area.nextObjectId,
    things: area.nextThingId,
    entrances: area.entranceNextId,
    curves: area.nextCurveId,
    bridges: area.nextBridgeId,
    walls: area.nextWallId,
});

/** Puts the counters back to `c` (counters()). */
export function setCounters(area, c) {
    area.nextObjectId = c.objects;
    area.nextThingId = c.things;
    area.entranceNextId = c.entrances;
    if (c.curves !== undefined) area.nextCurveId = c.curves;
    if (c.bridges !== undefined) area.nextBridgeId = c.bridges;
    if (c.walls !== undefined) area.nextWallId = c.walls;
}

/** What run `run`, applied last, changed, as a live session's undo of it carries it (revert.js), or null when nothing it
 *  can take back. A step's from the undo base, which holds the area as the step found it; a set without a step's from the
 *  values it kept. */
export function changeOf(area, run) {
    if (takesStep(run.cmd)) {
        const base = area.undoBase;
        return base ? carryChange(area, { grids: base, band: area.bandBase, meta: base.meta }) : null;
    }
    if (run.cmd.type !== 'set' || !run.state.old) return null;
    const meta = {},
        old = [...run.state.old.values()];
    for (const o of old) if (UNDO_FIELDS.includes(o.path[0])) meta[o.path[0]] ??= structuredClone(area[o.path[0]]);
    for (const o of old.reverse()) if (Object.hasOwn(meta, o.path[0])) write(meta, o.path, o.had, o.value);
    return carryChange(area, { meta });
}

/** Takes a deferred run back: its fields as they were (and the ground its pads changed: `rect`), no undo step. */
export function cancelCommand(area, run) {
    if (!run.before) throw new Error('only a deferred set can be cancelled');
    const rect = unsettle(area, run.state);
    restore(area, run.state);
    return { rect, pads: !!rect };
}

function handler(cmd) {
    const h = Object.hasOwn(HANDLERS, cmd?.type) ? HANDLERS[cmd.type] : null;
    if (!h) throw new Error(`no such edit: ${cmd?.type}`);
    return h;
}

/** Whether `cmd` takes an undo step of its own: not undo and redo, nor a set of fields undo leaves alone, nor a set made part
 *  of the step before (`step: false`, as the ceiling height has always been). */
export function takesStep(cmd) {
    if (cmd.type === 'undo' || cmd.type === 'redo') return false;
    if (cmd.type === 'set') return cmd.step !== false && cmd.changes.some(c => UNDO_FIELDS.includes(c.path[0]));
    return true;
}

// --- Strokes ---------------------------------------------------------------------------------------------------------------

/**
 * A brush stroke: `{ type: 'stroke', tool, radius, points: [{ x, y, dt, radius?, strength? }, ...] }` (area metres, seconds
 * since the last point; a point's own radius or strength when the builder changed them mid-stroke) and the tool's own:
 * sculpting `strength` (and `flattenTo`); paint `strength` and a `texture` with its `softness`, or a `mix` ({ textures: [{ id,
 * weight }], patch, soft, seed }), and `cover` ({ kind, amount, only }, cover.js: the ground cover it paints too, 'none' taking it
 * off, `only` leaving the texture as it is); dig `texture` and `flattenTo` (its floor); chasm `fill`; light `pair`; scatter `erase`
 * (`keep`: the ids of the hidden objects it passes by), `seed`, `density`, `min`, `max`, `steep`, `solid` and `models` ([{ model,
 * appearance, base }]); `lean`, radians, leans each any way by up to it; or with `kind: 'creature'`, placed creatures in place
 * of models (`creatures`, `cap`: creaturescatter.js); ambience `kind`, `erase`, `density`, `wind` and `seed`, and for leaves the
 * placeables' `names` and the trees' `crowns` and `canopies` (as ambienceFill's), whose crowns they keep under and start in.
 */
function strokeState(area, cmd, state) {
    if (cmd.tool === 'paint') {
        if (coverOk(cmd.cover)) state.cover = new CoverPaint(area, cmd.cover);
        // (the ground keeps its texture: the palette gains none)
        if (state.cover && cmd.cover.only) return;
        if (cmd.mix)
            state.mix = mixPlan(
                cmd.mix,
                cmd.mix.textures.map(t => area.materialIndex(t.id)),
            );
        else state.paintIndex = area.materialIndex(cmd.texture);
        // (each sample takes the most the stroke gives it, so a soft rim passed over again doesn't build up)
        state.painter = new StrokePaint(area);
        state.bandPainter = area.band ? new StrokePaint(area.band) : null;
    } else if (cmd.tool === 'dig') state.paintIndex = area.materialIndex(cmd.texture);
    else if (cmd.tool === 'scatter' || cmd.tool === 'ambience') state.rand = seeded(cmd.seed);
}

/** Applies stroke `cmd`'s points from `from` on, with the stroke's `state` (strokeState's). Returns what they changed: `rect`,
 *  `band`, the objects `added` and `removed` (scatter), the creatures `things` and `thingsRemoved` (its Creatures mode), and
 *  `changed` (light, ambience). */
export function applyStrokePoints(area, cmd, from, state) {
    // (the objects standing on the ground a brush moves move with it, point by point, so they never sink in the view)
    if (MOVE_GROUND.has(cmd.tool)) return grounded(area, () => stampPoints(area, cmd, from, state), state);
    return stampPoints(area, cmd, from, state);
}

/** applyStrokePoints without the objects following the ground. */
function stampPoints(area, cmd, from, state) {
    const out = { rect: null, band: false, added: [], removed: [], changed: false, things: [], thingsRemoved: [] };
    for (let n = from; n < cmd.points.length; n++) {
        const p = cmd.points[n],
            radius = p.radius ?? cmd.radius,
            strength = p.strength ?? cmd.strength;
        if (cmd.tool === 'light') out.changed = lightStamp(area, p.x, p.y, radius, cmd.pair) || out.changed;
        else if (cmd.tool === 'scatter' && cmd.kind === 'creature')
            creaturesAt(area, cmd, p, radius, state.rand, out, state, pickWeighted, keptBy(cmd));
        else if (cmd.tool === 'scatter') scatterAt(area, cmd, p, radius, state.rand, out);
        else if (cmd.tool === 'ambience') {
            // (the trees whose crowns leaves keep under, by the stroke's `names`, `crowns` and `canopies`: read once a stroke)
            state.trees ??= cmd.kind === 'leaves' && !cmd.erase ? treesOf(area, envOf(cmd)) : null;
            const r = ambienceStamp(area, { id: cmd.kind }, p.x, p.y, radius, {
                erase: cmd.erase,
                density: cmd.density,
                wind: cmd.wind,
                rand: state.rand,
                trees: state.trees,
            });
            out.changed ||= r.added > 0 || r.removed > 0;
        } else if (cmd.tool === 'chasm') out.rect = union(out.rect, chasmStamp(area, p.x, p.y, radius, cmd.fill));
        else if (state.cover && cmd.cover.only) out.rect = union(out.rect, coverStamp(cmd, state, p, radius));
        else {
            out.rect = union(
                out.rect,
                state.mix
                    ? mixStamp(area, p.x, p.y, radius, strength, state.mix, 0, state.painter)
                    : stamp(
                          area,
                          cmd.tool,
                          p.x,
                          p.y,
                          radius,
                          strength,
                          p.dt ?? 0,
                          cmd.flattenTo,
                          state.paintIndex,
                          cmd.softness,
                          state.painter,
                      ),
            );
            if (state.cover) coverStamp(cmd, state, p, radius);
            out.band = bandStamp(area, cmd, state, p, radius, strength) || out.band;
        }
    }
    // Paint brushed over a road is the builder's: the road no longer owns it, the same texture too (roads.js).
    // Cover alone grows on it too, so it does as well; taking cover off leaves it the road's.
    if (cmd.tool === 'paint' && area.curves.length && !(cmd.cover?.only && cmd.cover.kind === 'none')) {
        const pts = cmd.points.slice(from);
        const { box, covers } = brushCover(pts, Math.max(...pts.map(p => p.radius ?? cmd.radius)));
        releaseCurves(area, box, covers);
    }
    return out;
}

/** Paints a stroke's cover at point `p`: the brush's whole width, fading in over its outer part as its texture does. */
const coverStamp = (cmd, state, p, radius) => state.cover.stamp(p.x, p.y, radius, Math.max(0.25, cmd.mix ? 0.4 : (cmd.softness ?? 0)));

/** Runs `f`, a part of an edit that moves the ground, and moves the objects standing on it with it (footing.js followFrom), a
 *  forest's trees staying its own. `run`: a stroke's state, which keeps where they stood when it began, and `bases` the command's
 *  wide objects' bases. Returns what `f` returned, with `objects` the objects moved, when any. */
function grounded(area, f, run = {}) {
    if (!run.standing) {
        if (!area.objects.length) return f();
        run.standing = standing(area, run.bases);
        run.owning = forestsOwning(area);
    }
    const out = f();
    const objects = followFrom(area, run.standing);
    if (!objects.length) return out;
    followTrees(area, run.owning, objects);
    return { ...out, objects };
}

/** Stamps the band beyond the area's edge with the stroke's brush at point `p`, as the area was stamped. Whether it changed. */
function bandStamp(area, cmd, state, p, radius, strength) {
    const band = area.band;
    if (!band || !BAND_TOOLS.has(cmd.tool)) return false;
    if (p.x - radius > 0 && p.y - radius > 0 && p.x + radius < area.sizeX && p.y + radius < area.sizeY) return false;
    // (its middle the area's as it is now, so a brush across the edge reads both sides)
    band.sync(area);
    const o = band.offset;
    return !!(state.mix
        ? mixStamp(band, p.x + o, p.y + o, radius, strength, state.mix, o, state.bandPainter)
        : stamp(
              band,
              cmd.tool,
              p.x + o,
              p.y + o,
              radius,
              strength,
              p.dt ?? 0,
              cmd.flattenTo,
              state.paintIndex,
              cmd.softness,
              state.bandPainter,
          ));
}

/** One of `mix` for `r` in [0, 1): by each one's `share` when any has one (a model without one counts 1), else evenly, as a
 *  stroke made before shares picked, so it replays the same. */
export function pickWeighted(mix, r) {
    if (!mix.some(m => m.share != null)) return mix[Math.floor(r * mix.length)];
    const shares = mix.map(m => Math.max(0, Number.isFinite(m.share) ? m.share : 1));
    const total = shares.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return mix[Math.floor(r * mix.length)];
    let left = r * total;
    for (let k = 0; k < mix.length; k++) {
        left -= shares[k];
        if (left < 0 && shares[k] > 0) return mix[k];
    }
    return mix.findLast((_, k) => shares[k] > 0);
}

const kept = new WeakMap();
/** An erase's `keep` as a set, made once a stroke (a forest's trees are thousands). */
function keptBy(cmd) {
    if (!cmd.keep) return null;
    if (!kept.has(cmd)) kept.set(cmd, new Set(cmd.keep));
    return kept.get(cmd);
}

/** A scatter stroke's point: a few tries at a random point in the brush, each kept when no object is nearer than the density's
 *  spacing and the ground suits (Shift's `erase`: the objects under the brush go). */
function scatterAt(area, cmd, p, radius, rand, out) {
    if (cmd.erase) {
        const keep = keptBy(cmd);
        const gone = new Set(area.objects.filter(o => !keep?.has(o.id) && dm.hypot(o.x - p.x, o.y - p.y) <= radius));
        if (gone.size) {
            area.objects = area.objects.filter(o => !gone.has(o));
            out.removed.push(...gone);
        }
        return;
    }
    const mix = cmd.models;
    if (!mix?.length) return;
    const spacing = Math.sqrt(100 / cmd.density),
        lo = Math.min(cmd.min, cmd.max),
        hi = Math.max(cmd.min, cmd.max);
    for (let k = 0; k < 4; k++) {
        const a = rand() * Math.PI * 2,
            d = radius * Math.sqrt(rand());
        const x = p.x + dm.cos(a) * d,
            y = p.y + dm.sin(a) * d;
        // (On the band too, where it has one: scenery past the edge.)
        if (!area.onGround(x, y, 0.5)) continue;
        if (area.objects.some(o => !spansTile(o) && dm.hypot(o.x - x, o.y - y) < spacing)) continue;
        const m = pickWeighted(mix, rand());
        const bearing = rand() * Math.PI * 2,
            scale = lo + rand() * (hi - lo);
        if (cmd.steep && !firmUnder(area, { x, y, bearing, scale }, m.base)) continue;
        const o = {
            id: area.nextObjectId++,
            model: m.model,
            appearance: m.appearance,
            x,
            y,
            z: 0,
            bearing,
            scale,
            solid: cmd.solid,
            baked: true,
        };
        // (Leaned any way, up to `lean` radians: only then, so a stroke without it scatters as it did.)
        if (cmd.lean) {
            const way = rand() * Math.PI * 2,
                by = rand() * cmd.lean;
            setTilt(o, dm.sin(way) * by, dm.cos(way) * by);
        }
        o.z = standsAt(o, m.base, (u, v) => area.groundAt(u, v));
        area.objects.push(o);
        out.added.push(o);
    }
}

// --- The handlers ------------------------------------------------------------------------------------------------------------

/** Each type's `apply(area, cmd, state, env)` (after its undo step began), and for a command a drag builds, `update` (the run's
 *  command changed: the same as applying the new one in its place) and `end`. */
const HANDLERS = {
    stroke: {
        apply(area, cmd, state) {
            strokeState(area, cmd, state);
            return applyStrokePoints(area, cmd, 0, state);
        },
        end(area, cmd, state) {
            if (!MOVE_GROUND.has(cmd.tool)) return { wet: null };
            // (the band's heights to the centimetre, as the end's asSaved rounds them, before its objects follow them a last time)
            return grounded(
                area,
                () => {
                    area.band?.asSaved(area);
                    return { wet: reflood(area) };
                },
                state,
            );
        },
    },
    /** `{ points: [{ x, y }, ...], fade, texture | mix, strength? }`: Paint's Fill a shape (shapefill.js), the ground inside the
     *  outline `points` (area metres, closed back to the first) painted `texture`, fading in over `fade` metres inside the
     *  outline (0: hard), or the `mix` (as a stroke's, its seed laying the patches out) covering `strength` (default 1) of its
     *  patches. The band past the edge too, where the outline reaches it. */
    shapePaint: {
        apply(area, cmd) {
            if (!Array.isArray(cmd.points) || cmd.points.length < SHAPE_MIN) throw new Error(`a shape needs ${SHAPE_MIN} points`);
            const opts = { fade: Math.max(0, cmd.fade ?? 0), strength: cmd.strength ?? 1 };
            let covered = null;
            if (coverOk(cmd.cover)) {
                const painter = new CoverPaint(area, cmd.cover);
                covered = fillShape(area, cmd.points, { fade: opts.fade, each: (k, w) => painter.put(k, w) });
                if (cmd.cover.only) {
                    if (covered && cmd.cover.kind !== 'none')
                        releaseCurves(area, covered, (i, j) => insideShape(cmd.points, i * SPACING, j * SPACING));
                    return { rect: covered, band: false };
                }
            }
            if (cmd.mix)
                opts.plan = mixPlan(
                    cmd.mix,
                    cmd.mix.textures.map(t => area.materialIndex(t.id)),
                );
            else opts.paintIndex = area.materialIndex(cmd.texture);
            const rect = union(covered, fillShape(area, cmd.points, opts));
            if (rect) releaseCurves(area, rect, (i, j) => insideShape(cmd.points, i * SPACING, j * SPACING));
            const band = area.band,
                past = cmd.points.some(p => p.x < 0 || p.y < 0 || p.x > area.sizeX || p.y > area.sizeY);
            if (!band || !past) return { rect, band: false };
            // (its middle the area's as it is now, so the fill runs on across the edge)
            band.sync(area);
            return { rect, band: !!fillShape(band, cmd.points, { ...opts, origin: band.offset }) };
        },
    },
    /** `{ featureKind, id?, anchors: [{ x, y, in?, out?, section? }, ...], ... }`: a Draw tool curve through `anchors` (area
     *  metres; handles `in` and `out` offsets from their anchor; `section`, on an anchor inside it, starts a section there with
     *  its own `{ width?, depth?, bank?, ease? }`, sections.js). With `id`, that curve (of the same kind) changed: what it still owns
     *  put back, then made anew: a road on top of the others, a stream in its place, under the roads drawn over it since.
     *  Without, a new one with the next id, on top. Its heights stack with the other curves' (stack.js): each curve over the
     *  ground beneath it, in order.
     *  - `road` (roads.js), `{ width, texture | mix, fade?, level?, ford? }`: its ground within `width / 2` metres of the curve
     *    painted `texture`, or the `mix`'s patches, on past the area's edge into its band. `fade`: metres the paint fades in over
     *    from its edge (0 or none: hard; at most half its width). `level`: the ground under it levelled across its width, its
     *    level averaged along it, easing into the ground beside it. `ford` (with `level`): it dips through the streams it
     *    crosses, under their water, instead of crossing them flat; a stream goes under the fords it crosses.
     *  - `stream` (streams.js), `{ width, depth, level?, faces?, texture? | mix?, fade? }`: a bed `width` metres wide and `depth` deep
     *    cut along it, dry, or with `level` holding water to that height; with `texture` or `mix` its bed painted as a road is,
     *    its edge fading over `fade` metres. `faces`: how far (m) the ground below a step may stand over the water there before
     *    the stream runs down it (streams.js facesOf). `fromFirst`: Draw steps its water down from its first point only
     *    (streamsteps.js stepsOf). Refused, nothing changed, when it can't be made.
     *  - `cliff` (cliffs.js), `{ closed?, side?, width, height, falloff?, rough?, texture? | mix? }`: the ground on its `side`
     *    (left, right or both) raised `height` metres (below zero, lowered) within `width` of it, easing back over `falloff`
     *    (none: cliffs.js backRun), its top edge as rough as `rough` (0 to 1, none: 1); with `closed`, the inside of the outline
     *    raised, rising over `falloff` inward. A layer in the stack, as a levelled road. With `texture` or `mix`, its face
     *    painted.
     *  - `forest-edge` (forests.js), `{ closed?, side?, width, spacing, density, seed, models, min?, max?, solid?, steep? }`: the
     *    `models` (Scatter's) placed beside it, or with `closed` inside the outline, a cell `spacing` metres apart, `density` of
     *    the cells kept by `seed`. No heights: it owns the objects it placed.
     *  - `waterfall` (waterfalls.js), `{ height?, sound? }`: a fall poured over its line (the lip) in the export, dropping to the
     *    ground or `height` metres, with the game's waterfall sound at its foot unless `sound` is false. No heights or paint. */
    curve: {
        check(area, cmd, state) {
            if (!CURVE_KINDS.includes(cmd.featureKind)) throw new Error(`no such curve: ${cmd.featureKind}`);
            if (cmd.layer !== undefined && !isLayerId(cmd.layer)) throw new Error("a curve's layer is a layer's id");
            let old = null;
            if (cmd.id !== undefined) {
                old = area.curves.find(c => c.id === cmd.id);
                if (!old || old.featureKind !== cmd.featureKind) throw new Error(`no ${curveNoun(cmd)} ${cmd.id}`);
            } else if (area.curves.length >= CURVES_MAX) throw new Error(`an area keeps at most ${CURVES_MAX} curves`);
            const id = old?.id ?? area.nextCurveId;
            if (cmd.featureKind === 'forest-edge') {
                Object.assign(state, { old, id, anchors: checkForest(cmd) });
                return;
            }
            if (cmd.featureKind === 'waterfall') {
                Object.assign(state, { old, id, fall: waterfallRecord(area, cmd, id) });
                return;
            }
            const curve = curveRecord(area, cmd, old, id);
            // (a stream or a cliff changed keeps its place in the stack: it is the ground; so does a road whose paint alone
            // changed; a road changed otherwise, or any new curve, goes on top; but a stream goes under the fords it crosses, so they dip through it whichever was drawn first, and a
            // lake or a coast under the levelled roads beside it; a causeway goes under the wet streams it crosses, which cut it)
            let after =
                old && (cmd.featureKind === 'stream' || cmd.featureKind === 'cliff' || sameLine(old, curve))
                    ? area.curves.map(c => (c === old ? curve : c))
                    : [...area.curves.filter(c => c !== old), curve];
            if (curve.featureKind === 'stream') after = underRoads(area, after, curve, old);
            after = causewaysUnder(area, after, curve);
            // (`at`: its place before, where a live session's undo puts it back: curveBack)
            Object.assign(state, { old, id, at: old ? area.curves.indexOf(old) : null, plan: barePlan(area, area.curves, after, id) });
        },
        apply(area, cmd, state) {
            const out = drawCurve(area, cmd, state);
            // (a new curve drawn while a layer is chosen goes in it: layers.js; none when it is locked or gone)
            if (!state.old && isLayerId(cmd.layer)) applyLayerCommand(area, { action: 'put', id: cmd.layer, items: [`curve:${state.id}`] });
            return out;
        },
    },
    /** `{ id }`: curve `id` taken away, what it still owns (paint and heights) put back (a stream's water gone too), and the
     *  curves drawn over it laid again over the ground beneath them now. */
    curveRemove: {
        check(area, cmd, state) {
            const old = area.curves.find(c => c.id === cmd.id);
            if (!old) throw new Error(`no curve ${cmd.id}`);
            if (old.featureKind === 'forest-edge') {
                state.forest = old;
                return;
            }
            if (old.featureKind === 'waterfall') {
                state.fall = old;
                return;
            }
            Object.assign(state, {
                old,
                at: area.curves.indexOf(old),
                plan: barePlan(
                    area,
                    area.curves,
                    area.curves.filter(c => c !== old),
                    cmd.id,
                ),
            });
        },
        apply(area, _cmd, state) {
            if (state.fall) {
                area.curves = area.curves.filter(c => c !== state.fall);
                return { fall: true };
            }
            return state.forest ? { added: [], removed: removeForest(area, state.forest) } : stacked(area, state);
        },
    },
    /**
     * `{ id, b, a, at, rest }`: a live session's undo, or redo, of a curve change too big to carry whole (a coast's sea across
     * the area), by what the curve was (`b`) and what the change left (`a`), as its definition (curveDefinition; null where
     * there was none), laid by every editor over the area as it has it. As a carried change goes back (revert.js): a curve
     * added is taken away while it is still as added; one taken away is put back with its id at its place (`at`) while no
     * curve has that id; one changed gets back each field that still holds what the change left. Then `rest` (a carried
     * change: its layers and groups) goes back too. Nothing, `kept`, when others have changed all of it since.
     */
    curveBack: {
        check(area, cmd, state) {
            state.kept = !planBack(area, cmd, state);
        },
        apply(area, cmd, state) {
            if (state.kept) return { done: 0, kept: 1 };
            const out = { ...stacked(area, state, cmd.b ? cmd.id : undefined), done: 1, kept: 0 };
            if (cmd.rest) {
                const r = revert(area, cmd.rest);
                out.kept += r.kept;
            }
            return out;
        },
    },
    /** `{ width }`: a chasm along the whole edge, `width` metres in. */
    chasmEdge: {
        apply: (area, cmd) => ({ rect: chasmEdge(area, cmd.width), wet: reflood(area) }),
    },
    /** `{ from, to, texture? }`: the room a drag from `from` to `to` makes (roomRect), its floor painted `texture`. */
    room: {
        apply(area, cmd) {
            const floor = roomFloor(area, cmd.from),
                rect = cutRoom(area, roomRect(cmd.from, cmd.to, area.sizeX, area.sizeY), floor, paintable(area, cmd.texture));
            return { rect, wet: reflood(area) };
        },
    },
    /** `{ height }`: the roof `height` metres over the floor a cave or interior is dug down to, its rock with it (roof.js). */
    roof: {
        check(area, cmd) {
            const no = roofProblem(area, cmd.height);
            if (no) throw new Error(no);
        },
        apply(area, cmd) {
            const fresh = area.layout?.slots.filter(s => s.sum !== undefined && !slotEdited(area, s)) ?? [];
            setRoof(area, cmd.height);
            // (the rock moved, not the builder's work: a slot as it was generated still is)
            for (const s of fresh) s.sum = slotSum(area, area.layout, s);
            return { rect: { i0: 0, i1: area.nx - 1, j0: 0, j1: area.ny - 1 }, wet: reflood(area) };
        },
    },
    /** `{ from, to, rise, keepWalkable, width, step, carve }`: a ramp (rampPlan, cutRamp). */
    ramp: {
        apply(area, cmd) {
            const plan = rampPlan(area, cmd.from, cmd.to, { rise: cmd.rise, keepWalkable: cmd.keepWalkable });
            return { plan, rect: cutRamp(area, plan, cmd.width, cmd.step, cmd.carve), wet: reflood(area) };
        },
    },
    /** `{ from, to, floors, drop, flip, headroom, texture? }`: a descent (descentPlan); `headroom` (2 to 20 m) the ceiling
     *  height it keeps. `plan.error` when it can't be made: nothing changes. */
    descent: {
        apply(area, cmd) {
            const plan = descentPlan(area, cmd.from, cmd.to, { floors: cmd.floors, drop: cmd.drop, flip: cmd.flip });
            if (plan.error) return { plan, rect: null };
            // The same headroom all the way down, or the walls grow as the floors drop.
            if (cmd.headroom >= 2 && cmd.headroom <= 20) area.clearance = cmd.headroom;
            return { plan, rect: cutDescent(area, plan, paintable(area, cmd.texture)), wet: reflood(area) };
        },
    },
    /** `{ entrance: { x, y, dir, width, depth, floor, id, rock } }`: a cave entrance carved, its walls painted `rock`. */
    entranceAdd: {
        apply(area, cmd) {
            const e = structuredClone(cmd.entrance);
            // (the counter only goes up: an id is never given twice; two people in a live session who add one at once with the
            // same id: the one applied later takes a new one, the same in every editor)
            if (e.id == null || area.entrances.some(x => x.id === e.id)) e.id = area.newEntranceId();
            area.entranceNextId = Math.max(area.entranceNextId, e.id + 1);
            area.entrances.push(e);
            // (unpainted when the area has 255 textures without it)
            const rock = paintable(area, e.rock);
            const was = area.waterLevel.slice(),
                rect = waterOver(area, () => carveKept(area, e, rock, earthOf(area, e)));
            return { entrance: e, painted: rock !== undefined, rect, wet: reflood(area, false, was) };
        },
    },
    /** `{ id, entrance: { ... } }`: entrance `id` changed (its kind, size, options, place or textures): the ground its carving
     *  changed is put back and it is carved again as it now is, its id and link kept. */
    entranceSet: {
        check(area, cmd) {
            if (!area.entrances.some(x => x.id === cmd.id)) throw new Error(`there is no entrance ${cmd.id}: it was taken out`);
            checkEntrance(cmd.entrance);
        },
        apply(area, cmd) {
            const k = area.entrances.findIndex(x => x.id === cmd.id);
            const old = area.entrances[k];
            const wasWet = area.waterLevel.slice(),
                back = uncarve(area, old);
            waterAgain(area);
            const e = { ...structuredClone(cmd.entrance), id: old.id };
            if (old.link !== undefined && cmd.entrance.link === undefined) e.link = old.link;
            delete e.was;
            delete e.cut;
            area.entrances[k] = e;
            const rock = paintable(area, e.rock);
            const rect = waterOver(area, () => carveKept(area, e, rock, earthOf(area, e)));
            const join = (a, b) =>
                a ? { i0: Math.min(a.i0, b.i0), i1: Math.max(a.i1, b.i1), j0: Math.min(a.j0, b.j0), j1: Math.max(a.j1, b.j1) } : b;
            return { entrance: e, was: old, painted: rock !== undefined, rect: join(back, rect), wet: reflood(area, false, wasWet) };
        },
    },
    /** `{ id, restore? }`: takes entrance `id` out; its carving stays, or with `restore` the ground it changed is put back. */
    entranceRemove: {
        apply(area, cmd) {
            const e = area.entrances.find(x => x.id === cmd.id);
            area.entrances = area.entrances.filter(x => x !== e);
            if (e && !cmd.restore) freeCut(area, e);
            // (from a copy: uncarve takes `was` off, which undo needs)
            const was = area.waterLevel.slice(),
                rect = e && cmd.restore ? uncarve(area, { ...e }) : null;
            if (rect) waterAgain(area);
            return { entrance: e ?? null, ...(rect && { rect, wet: reflood(area, false, was) }) };
        },
    },
    /** `{ bridge: { id?, from, to, width, deck, style, rails }, clear? }` (bridges.js): a new bridge (no id), or bridge `id`
     *  changed or moved, taking away objects `clear` (ids: what bridges.js clearedBy finds in its way). Its ground stays as it
     *  is: the engine builds the bridge over it. */
    bridge: {
        check(area, cmd) {
            checkBridge(cmd.bridge);
            if (cmd.clear !== undefined && !(Array.isArray(cmd.clear) && cmd.clear.every(Number.isInteger)))
                throw new Error('the objects a bridge clears are a list of their ids');
            const id = cmd.bridge.id;
            if (id != null && !area.bridges.some(b => b.id === id)) throw new Error(`there is no bridge ${id}: it was taken away`);
            if (id == null && area.bridges.length >= BRIDGES_MAX) throw new Error(`an area holds ${BRIDGES_MAX} bridges at most`);
        },
        apply(area, cmd) {
            const k = cmd.bridge.id == null ? -1 : area.bridges.findIndex(x => x.id === cmd.bridge.id);
            // (two people in a live session who add one at once: the one applied later takes the next id, in every editor)
            const b = bridgeRecord({ ...cmd.bridge, id: k >= 0 ? cmd.bridge.id : area.nextBridgeId++ });
            if (k >= 0) area.bridges[k] = b;
            else area.bridges.push(b);
            const clear = new Set(cmd.clear ?? []),
                removed = clear.size ? area.objects.filter(o => clear.has(o.id)) : [];
            if (removed.length) area.objects = area.objects.filter(o => !clear.has(o.id));
            return { bridge: b, removed };
        },
    },
    /** `{ id }`: takes bridge `id` away. */
    bridgeRemove: {
        apply(area, cmd) {
            const b = area.bridges.find(x => x.id === cmd.id) ?? null;
            area.bridges = area.bridges.filter(x => x !== b);
            return { bridge: b };
        },
    },
    /** `{ wall: { id?, points, closed?, corners?, height, style, base?, cap?, wear?, moss?, soil?, weeds?, ivy?, textures?, brightness?, seed, gates? } }` (walls.js): a new wall (no id), or wall `id`
     *  changed or moved, and with it the ends of the walls joined to it. The engine lays it on the ground as that is. */
    wall: {
        check(area, cmd) {
            checkWall(cmd.wall);
            const id = cmd.wall.id;
            if (id != null && !area.walls.some(w => w.id === id)) throw new Error(`there is no wall ${id}: it was taken away`);
            if (id == null && area.walls.length >= WALLS_MAX) throw new Error(`an area holds ${WALLS_MAX} walls at most`);
        },
        apply(area, cmd) {
            const k = cmd.wall.id == null ? -1 : area.walls.findIndex(w => w.id === cmd.wall.id);
            const w = wallRecord({ ...cmd.wall, id: k >= 0 ? cmd.wall.id : area.nextWallId++ });
            if (k >= 0) {
                for (const o of joinedTo(area.walls, area.walls[k], w)) area.walls[area.walls.findIndex(x => x.id === o.id)] = o;
                area.walls[k] = w;
            } else area.walls.push(w);
            return { wall: w };
        },
    },
    /** `{ id }`: takes wall `id` away. */
    wallRemove: {
        apply(area, cmd) {
            const w = area.walls.find(x => x.id === cmd.id) ?? null;
            area.walls = area.walls.filter(x => x !== w);
            return { wall: w };
        },
    },
    /** `{ i, j, level }`: a body of water filling the hollow round sample (i, j) up to `level`; a drag changes its level. */
    waterAdd: {
        apply(area, cmd, state) {
            state.body = area.water.length;
            area.water.push({ i: cmd.i, j: cmd.j, level: pondLevel(area, cmd), id: area.newWaterId() });
            return { body: state.body, wet: reflood(area, true) };
        },
        update(area, cmd, state) {
            area.water[state.body].level = pondLevel(area, cmd, area.water[state.body]);
            return { body: state.body, wet: reflood(area, true) };
        },
    },
    /** `{ body, level }`: body `body` (its place in the area's list) to `level`. A stream's is changed with its curve. */
    waterLevel: {
        check: (area, cmd) => notStreamWater(area, cmd.body),
        apply(area, cmd) {
            area.water[cmd.body].level = cmd.level;
            return { body: cmd.body, wet: reflood(area, true) };
        },
        update(area, cmd) {
            return HANDLERS.waterLevel.apply(area, cmd);
        },
    },
    /** `{ body }`: drains body `body` (not a stream's: remove the stream). */
    waterDrain: {
        check: (area, cmd) => notStreamWater(area, cmd.body),
        apply(area, cmd) {
            area.water = area.water.filter((_, k) => k !== cmd.body);
            return { wet: reflood(area, true) };
        },
    },
    /** `{}`: an import's water, kept a body a tile (each held to its tile by `bounds`), joined into whole bodies: those of one
     *  level whose water meets without their bounds become one, which runs on past the edge into the band as a sea does. */
    waterJoin: {
        apply(area) {
            const joined = [],
                wets = new Map(),
                out = [];
            for (const b of area.water) {
                if (!b.bounds || streamWater(area, b)) {
                    out.push(b);
                    continue;
                }
                const k = b.j * area.nx + b.i;
                if (joined.some(o => o.level === b.level && wets.get(o)[k])) continue;
                const { bounds: _, ...free } = b;
                wets.set(free, area.flood(free));
                joined.push(free);
                out.push(free);
            }
            if (!joined.length) return { wet: null };
            area.water = out;
            return { wet: reflood(area, true) };
        },
    },
    /** `{}`: the band round the area grown again from the ground near its edge (Band.grown): the scenery past the edge goes on
     *  with what the area has become, as a rebuilt import's must (its old tiles' ground would show past its new edge). Left
     *  as shaped, so an import's export builds it rather than leaving it out. */
    bandFill: {
        check(area) {
            if (!area.band) throw new Error('this area has no band (a cave has none)');
        },
        apply(area) {
            const b = area.band,
                f = Band.grown(area);
            if (f.nx !== b.nx || f.ny !== b.ny) throw new Error('the band is another size');
            b.heights.set(f.heights);
            b.materials.set(f.materials);
            b.blend.set(f.blend);
            b.first = null;
            return { band: true, wet: reflood(area, true) };
        },
    },
    /** `{ geomorph, tx, ty, turn, mirror, seam?, level?, floor? }`: geomorph `geomorph` (geomorph.js, as the engine carries it)
     *  stamped with its south-west corner at tile (tx, ty), mirrored and then turned `turn` × 90° anticlockwise, at `level` (5 m
     *  steps over `floor`) when given; `seam: false` leaves the seam unblended. */
    geomorphStamp: {
        check: (area, cmd) => checkStamp(area, cmd.geomorph, cmd.tx, cmd.ty),
        apply(area, cmd) {
            const r = stampGeomorph(area, cmd.geomorph, {
                tx: cmd.tx,
                ty: cmd.ty,
                turn: cmd.turn ?? 0,
                mirror: !!cmd.mirror,
                seam: cmd.seam !== false,
                level: Number.isInteger(cmd.level) ? cmd.level : null,
                floor: cmd.floor ?? 0,
            });
            return { rect: r.rect, added: r.added, removed: r.removed, wet: reflood(area, true) };
        },
    },
    /** `{ layout, geomorphs, slots? }`: the slots of `layout` (geomorph.js validLayout) at indices `slots` (all when left out)
     *  stamped, each with `geomorphs[id]`, and the layout kept with the area: Generate, and a reroll. */
    geomorphLayout: {
        apply(area, cmd) {
            const r = stampLayout(area, cmd.layout, cmd.geomorphs, cmd.slots ?? null);
            return { rect: r.rect, added: r.added, removed: r.removed, wet: reflood(area, true) };
        },
    },
    /** `{ heights }`: the whole ground's heights (base64 of their Float32 bytes, as a save keeps them): a heightmap's. */
    heights: {
        apply(area, cmd) {
            const h = new Float32Array(fromBase64(cmd.heights).buffer);
            if (h.length !== area.heights.length) throw new Error('heights of another size');
            area.heights.set(h);
            return { rect: { i0: 0, i1: area.nx - 1, j0: 0, j1: area.ny - 1 }, wet: reflood(area, true) };
        },
    },
    /** `{ patch, i, j, turn?, mirror?, mode?, fade? }`: a copied patch of heights (groundcopy.js patchJSON) put down with its
     *  south-west sample at (i, j), mirrored and then turned `turn` × 90° anticlockwise; `mode` 'shape' (its rise over its own
     *  edge, added to the ground there) or 'exact' (its heights), eased in over `fade` metres from its edge. Only the patch's
     *  samples change. */
    groundPaste: {
        check(area, cmd, state) {
            if (!Number.isInteger(cmd.i) || !Number.isInteger(cmd.j)) throw new Error('a ground paste starts at a sample');
            state.plan = pastePlan(cmd);
            const { w, h } = state.plan;
            if (cmd.i + w <= 0 || cmd.j + h <= 0 || cmd.i >= area.nx || cmd.j >= area.ny) throw new Error('the patch lies off the area');
        },
        apply(area, cmd, state) {
            const rect = pasteGround(area, state.plan, cmd.i, cmd.j);
            return { rect, wet: reflood(area, true) };
        },
    },
    /** `{ action, where?, noise?, region?, shape?, ... }`: an edit by rule (rules.js): `paint` (`texture`, `strength?`), `replace`
     *  (`from`, `texture` or `mix`, `fade?`; the band past the edge too when it has no conditions), `raise` or `lower`
     *  (`amount` metres) or `scatter` (`models` as Scatter's, `density`, `min?`, `max?`, `seed`, `solid?`, `steep?`) wherever the
     *  ground meets the conditions `where`, by how far it meets them, broken up by `noise`; within `region` (metres) if given. */
    rule: {
        check: (area, cmd) => checkRule(area, cmd),
        apply(area, cmd) {
            const r = applyRule(area, cmd, {
                painter: new StrokePaint(area),
                pick: pickWeighted,
                base: {
                    firm: (a, o, b) => firmUnder(a, o, b),
                    z: (a, o, b) => standsAt(o, b, (u, v) => a.groundAt(u, v)),
                },
            });
            return {
                rect: r.rect ?? null,
                band: !!r.band,
                added: r.added ?? [],
                skipped: r.skipped,
                wet: r.heights ? reflood(area) : null,
            };
        },
    },
    /** `{ pair }`: every tile's two lights. */
    lightFill: {
        apply: (area, cmd) => ({ changed: lightFill(area, cmd.pair) }),
    },
    /** `{ kinds, known, density, wind, seed, names, crowns, canopies, categories }`: Fill's rules (ambience.js fill) for kinds
     *  `kinds`, of the pack's `known`; what Fill reads besides the area as plain lists: the placeables' `names`, the trees'
     *  `crowns` and `canopies` (model: metres), and the textures' `categories` (id: category). */
    ambienceFill: {
        apply(area, cmd) {
            const env = envOf(cmd);
            const r = fill(
                area,
                cmd.known.map(id => ({ id })),
                cmd.kinds,
                { density: cmd.density, wind: cmd.wind, env, rand: seeded(cmd.seed) },
            );
            return { placed: r.placed, byKind: Object.fromEntries(r.byKind) };
        },
    },
    /** `{ kinds }`: those kinds' particles taken out. */
    ambienceClear: {
        apply: (area, cmd) => ({ removed: clearKinds(area, cmd.kinds) }),
    },
    /**
     * `{ changes: [{ path, value }], step? }`: each `path`'s value set (a change without `value` deletes it). A path starts at one
     * of the area's fields (SETTABLE) and goes on by key, by place in a list (a number), or by id (`{ id }`) in a list of records
     * (things, objects, entrances): `['things', { id: 4 }, 'fields', 'Plot']`. A whole record (a path ending at an id) keeps its
     * identity: only its fields are replaced. `step: false` makes it part of the step before.
     */
    set: {
        apply: (area, cmd, state) => setValues(area, cmd, state),
        update: (area, cmd, state) => setValues(area, cmd, state),
    },
    /** `{ list, values }`: records added to list `list` (objects, things), each with its id; the list's counter moves past them. */
    add: {
        apply(area, cmd, state) {
            const counter = listOf(cmd.list);
            const taken = new Set(area[cmd.list].map(r => r.id));
            state.added = cmd.values.map(v => {
                if (!Number.isInteger(v.id)) throw new Error('a record needs its id');
                const r = structuredClone(v);
                // (Two people in a live session may add at once with the same id: the one applied later takes the next free
                // one, the same in every editor, as every editor applies them in the same order.)
                while (taken.has(r.id)) r.id = Math.max(r.id + 1, area[counter]);
                taken.add(r.id);
                area[cmd.list].push(r);
                area[counter] = Math.max(area[counter], r.id + 1);
                return r;
            });
            return { added: state.added };
        },
        update(_area, cmd, state) {
            for (const [k, v] of cmd.values.entries()) replaceRecord(state.added[k], { ...v, id: state.added[k].id });
            return { added: state.added };
        },
    },
    /** `{ list, ids }`: the records of those ids taken out of list `list`. */
    remove: {
        apply(area, cmd) {
            listOf(cmd.list);
            const gone = area[cmd.list].filter(r => cmd.ids.includes(r.id));
            area[cmd.list] = area[cmd.list].filter(r => !cmd.ids.includes(r.id));
            return { removed: gone };
        },
    },
    /** `{ from, grass, samples, objects }`: an imported area's original tiles cleared (legacy-purge.js planPurge, applyPurge): on
     *  the `samples` (runs), the ground picture `from` painted `grass` (null: left), the curves' paint there rebased with it; the
     *  `objects` ({ id, model }) taken out. */
    legacyPurge: {
        check: (area, cmd) => checkPurge(area, cmd),
        apply: (area, cmd) => applyPurge(area, cmd),
    },
    /** `{ objects: [{ id, x, y, bearing?, z? }], things: [{ id, x, y, bearing?, outline? }], originals: [{ key, x, y, bearing,
     *  outline? }] }`: each given its new place, together as one step: the Select tool's move and turn. One taken out
     *  meanwhile (someone else's delete in a live session, applied before it) is passed over, the same in every editor. */
    moveMany: {
        check(_area, cmd) {
            for (const k of ['objects', 'things', 'originals'])
                if (cmd[k] !== undefined && !Array.isArray(cmd[k])) throw new Error(`a moveMany's ${k} is a list`);
            const placed = e => e && Number.isFinite(e.x) && Number.isFinite(e.y);
            if (![...(cmd.objects ?? []), ...(cmd.things ?? [])].every(e => placed(e) && Number.isInteger(e.id)))
                throw new Error('a moved record is named by its id, with its place');
            if (!(cmd.originals ?? []).every(e => placed(e) && typeof e.key === 'string' && e.key))
                throw new Error('a moved original is named by its key, with its place');
        },
        apply(area, cmd) {
            let moved = 0;
            for (const list of ['objects', 'things']) {
                const by = new Map(area[list].map((r, k) => [r.id, k]));
                for (const { id, ...at } of cmd[list] ?? []) {
                    const k = by.get(id);
                    if (k === undefined) continue;
                    // (a new record, as undo gives: the view redraws an object whose record changed, view.js syncObjects)
                    area[list][k] = { ...area[list][k], ...structuredClone(at) };
                    moved++;
                }
            }
            for (const { key, outline, ...at } of cmd.originals ?? []) {
                if (area.originals.removed.includes(key)) continue;
                const was = area.originals.moved[key] ?? {};
                area.originals.moved[key] = { ...was, ...at, ...(outline && { outline: structuredClone(outline) }) };
                moved++;
            }
            return { moved };
        },
    },
    /** `{ import, tx, ty, from, to, rect, heights, objects, water }`: tile (tx, ty) of an imported area swapped for another tile of
     *  its tileset (`from` and `to`: `{ id, orientation, height }`), as the engine answered it (tilefits.js): the samples of `rect`
     *  take `heights`, the tile's pieces are replaced by `objects` and its water by `water`. What stands on its ground follows it. */
    tileSwap: {
        check: (area, cmd) => checkTileSwap(area, cmd),
        apply(area, cmd) {
            const r = grounded(area, () => applyTileSwap(area, cmd), { bases: cleanBases(cmd.bases) });
            return { ...r, wet: reflood(area, true) };
        },
    },
    /** `{ objects, things, originals }`: the objects and things of those ids taken out, and the imported originals of those keys
     *  (the Things tool's Take out), together as one step: the Select tool's Delete. */
    removeMany: {
        check(_area, cmd) {
            for (const k of ['objects', 'things', 'originals'])
                if (cmd[k] !== undefined && !Array.isArray(cmd[k])) throw new Error(`a removeMany's ${k} is a list`);
            if (![...(cmd.objects ?? []), ...(cmd.things ?? [])].every(Number.isInteger)) throw new Error('a record is named by its id');
            if (!(cmd.originals ?? []).every(k => typeof k === 'string' && k)) throw new Error('an original is named by its key');
        },
        apply(area, cmd) {
            const removed = [];
            for (const list of ['objects', 'things']) {
                const ids = new Set(cmd[list] ?? []);
                if (!ids.size) continue;
                removed.push(...area[list].filter(r => ids.has(r.id)));
                area[list] = area[list].filter(r => !ids.has(r.id));
            }
            const keys = (cmd.originals ?? []).filter(k => !area.originals.removed.includes(k));
            if (keys.length) {
                const moved = { ...area.originals.moved };
                for (const k of cmd.originals) delete moved[k];
                area.originals = { ...area.originals, removed: [...area.originals.removed, ...keys], moved };
            }
            return { removed, originals: keys };
        },
    },
    /** A circle of native placeable blueprints, with its editable group in the same undo step. */
    megalith: {
        check(area, cmd, state) {
            if (typeof cmd.blueprint !== 'string' || !/^[a-z0-9_]{1,16}$/i.test(cmd.blueprint))
                throw new Error('Choose a placeable blueprint.');
            if (cmd.label != null && typeof cmd.label !== 'string') throw new Error('A label is text.');
            state.points = planStoneCircle(area, cmd);
            checkGroupCommand({
                action: 'create',
                id: cmd.groupId,
                name: 'Stone circle',
                members: state.points.map((_, i) => `thing:${area.nextThingId + i}`),
            });
        },
        apply(area, cmd, state) {
            const values = state.points.map((p, i) => ({
                ...p,
                bearing: Math.round(p.bearing * 1000) / 1000,
                id: area.nextThingId + i,
                kind: 'placeable',
                blueprint: cmd.blueprint,
                ...(cmd.label ? { label: cmd.label } : {}),
            }));
            const { added } = HANDLERS.add.apply(area, { list: 'things', values }, state);
            const { group } = applyGroupCommand(area, {
                action: 'create',
                id: cmd.groupId,
                name: 'Stone circle',
                members: added.map(thing => `thing:${thing.id}`),
            });
            return { added, group, groups: true };
        },
    },
    /** `{ action: 'create', id, name, members }`, `{ action: 'rename', id, name }` or `{ action: 'ungroup', id }`: a saved group
     *  made from members (identities, the first what it turns round), renamed, or let go, its members staying where they are
     *  (groups.js applyGroupCommand: what it does when the area changed meanwhile). */
    group: {
        check: (_area, cmd) => checkGroupCommand(cmd),
        apply: (area, cmd) => ({ ...applyGroupCommand(area, cmd), groups: true }),
    },
    /** A design layer made, renamed, removed (its items stay, in no layer), shown or hidden, locked or not, moved in the order,
     *  or items put into one (layers.js applyLayerCommand: what it does when the area changed meanwhile). */
    layer: {
        check: (_area, cmd) => checkLayerCommand(cmd),
        apply: (area, cmd) => ({ ...applyLayerCommand(area, cmd), layers: true }),
    },
    /** `{ action: 'put', id, value }`, `{ action: 'remove', id }` or `{ action: 'move', id, before }`: an underlay picture placed,
     *  changed, taken away (its bytes stay on the engine until another is added, so undo brings it back) or put under another
     *  (pictures.js applyPictureCommand). */
    picture: {
        check: (_area, cmd) => checkPictureCommand(cmd),
        apply: (area, cmd) => ({ ...applyPictureCommand(area, cmd), pictures: true }),
        update: (area, cmd) => ({ ...applyPictureCommand(area, cmd), pictures: true }),
    },
    /** `{ id, name, hidden?, locked?, curves: [curve commands], pictures: [{ id, value }] }`: a layer file read in (layers.js
     *  planLayerImport) as one edit: each curve drawn as a `curve` command draws it, here, with an id of this area's; each picture
     *  placed (its bytes sent to the engine first); then a new layer holding them. A curve that no longer fits is left out. */
    layerImport: {
        check(_area, cmd) {
            checkLayerCommand({ action: 'create', id: cmd.id, name: cmd.name });
            if (!Array.isArray(cmd.curves) || !Array.isArray(cmd.pictures)) throw new Error('an import has curves and pictures');
            for (const c of cmd.curves)
                if (!CURVE_KINDS.includes(c?.featureKind) || c.id !== undefined) throw new Error('an imported curve is a new one');
            for (const p of cmd.pictures) checkPictureCommand({ action: 'put', ...p });
        },
        apply(area, cmd) {
            const items = [];
            let rect = null,
                wet = null;
            for (const c of cmd.curves) {
                const state = {};
                try {
                    HANDLERS.curve.check(area, c, state);
                } catch {
                    continue;
                }
                const out = HANDLERS.curve.apply(area, c, state) ?? {};
                rect = union(union(rect, out.rect ?? null), out.heights ?? null);
                wet = union(wet, out.wet ?? null);
                items.push(`curve:${state.id}`);
            }
            for (const p of cmd.pictures) if (applyPictureCommand(area, { action: 'put', ...p }).picture) items.push(`picture:${p.id}`);
            const { layer } = applyLayerCommand(area, { action: 'create', id: cmd.id, name: cmd.name, items });
            if (layer && (cmd.hidden || cmd.locked)) {
                if (cmd.hidden) applyLayerCommand(area, { action: 'show', id: layer.id, hidden: true });
                if (cmd.locked) applyLayerCommand(area, { action: 'lock', id: layer.id, locked: true });
            }
            return {
                layer: area.layers.find(l => l.id === layer?.id) ?? null,
                imported: items,
                rect,
                wet,
                layers: true,
                pictures: true,
                band: true,
            };
        },
    },
    /** A change carried whole (revert.js carryChange), put back where the area still holds what it left: a live session's
     *  undo of one's own change, and (the change flipped) its redo. */
    revert: {
        apply(area, cmd) {
            const r = revert(area, cmd);
            return { ...r, wet: r.heights || r.water ? reflood(area, r.water) : null };
        },
    },
    undo: {
        apply: area => ({ done: area.undo(), change: area.lastChange ?? null }),
    },
    redo: {
        apply: area => ({ done: area.redo(), change: area.lastChange ?? null }),
    },
};

/** The command types there are. */
export const COMMAND_TYPES = Object.keys(HANDLERS);

function listOf(list) {
    if (!Object.hasOwn(LISTS, list)) throw new Error(`no list ${list}`);
    return LISTS[list];
}

/** Refuses curve paint the area can't take: a `texture` or a `mix`'s textures each an id with room in the palette, and a soft
 *  edge (`fade`) of 0 to half the curve's width. */
function checkCurvePaint(area, cmd, noun) {
    const ids = cmd.mix ? (cmd.mix.textures ?? []).map(t => t?.id) : [cmd.texture];
    if (!ids.length || !ids.every(id => typeof id === 'string' && id)) throw new Error(`a ${noun}'s paint is a texture or a mix`);
    if (new Set(ids.filter(id => !area.palette.includes(id))).size > 255 - area.palette.length)
        throw new Error('the area has no room for another texture (255 at most)');
    // (a lake has no width: its soft edge is as a 20 m stream's at most)
    if (cmd.fade !== undefined && !(cmd.fade >= 0 && cmd.fade <= fadeMax(noun === 'lake' ? LAKE_FADE_WIDTH : cmd.width)))
        throw new Error(
            noun === 'lake' ? `a lake's soft edge is 0 to ${fadeMax(LAKE_FADE_WIDTH)} m` : `a soft edge is 0 to half the ${noun}'s width`,
        );
}

/** The level of a pond flooded from sample (`cmd.i`, `cmd.j`) to `cmd.level` (`self`: the body, while its level is dragged):
 *  where its water would reach a stream's, a lake's or a coast's that stands higher, theirs, so they join as one (that water
 *  would fill it so far; joins.js). */
function pondLevel(area, cmd, self = null) {
    const held = new Map();
    for (const c of area.curves) if (c.featureKind === 'stream') for (const w of c.water) held.set(w, c);
    const top = new Map();
    for (const b of area.water) {
        if (b === self || !held.has(b.id)) continue;
        const wet = area.flood(b);
        for (let k = 0; k < wet.length; k++) if (wet[k] && !(top.get(k) >= b.level)) top.set(k, b.level);
    }
    let level = cmd.level;
    for (let round = 0; round < 4 && top.size; round++) {
        const wet = area.flood({ i: cmd.i, j: cmd.j, level }),
            n = area.nx;
        let up = level;
        for (let k = 0; k < wet.length; k++) {
            if (!wet[k]) continue;
            const i = k % n;
            for (const m of [k, i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n]) {
                const l = top.get(m);
                if (l > up) up = l;
            }
        }
        if (up === level) break;
        level = up;
    }
    return level;
}

/** Refuses body `k` of the area's water when a stream's. */
function notStreamWater(area, k) {
    if (streamWater(area, area.water[k])) throw new Error("that water is a stream's: change or remove the stream with Draw");
}

/** Leaves the ground entrance `e`, being taken out, was carved to as the builder's: the curves under it no longer own it. */
function freeCut(area, e) {
    const samples = cutSamples(area, e);
    if (!samples) return;
    const now = samples.map(([k]) => area.heights[k]);
    for (const s of samples) area.heights[s[0]] = s[4];
    const watch = watchCurves(area);
    samples.forEach(([k], q) => {
        area.heights[k] = now[q];
        area.paintLog?.add(k);
    });
    watch.done();
}

/** The palette index a sinkhole's slope is painted (added when new), else undefined. */
const earthOf = (area, e) => (paintsEarth(e) ? paintable(area, SINK_EARTH) : undefined);

/** Texture `id`'s palette index, added when new; undefined with no id, or with no room left for it (255 textures). */
function paintable(area, id) {
    return id && area.canPaint(id) ? area.materialIndex(id) : undefined;
}

/** Floods the water again after the ground or the water changed (`always`; else only when the area has water: without any its
 *  levels are all dry already). `was`: the levels before. Returns the samples that got wetter or drier, for the view. */
function reflood(area, always = false, was = area.waterLevel.slice()) {
    if (!always && !area.water.length) return null;
    area.floodWater();
    const now = area.waterLevel,
        nx = area.nx;
    let r = null;
    for (let k = 0; k < now.length; k++) {
        // (NaN is dry, and never equal to itself)
        if (now[k] === was[k] || (Number.isNaN(now[k]) && Number.isNaN(was[k]))) continue;
        r = union(r, { i0: k % nx, i1: k % nx, j0: Math.floor(k / nx), j1: Math.floor(k / nx) });
    }
    return r;
}

/** curveBack's check: plans it in `state`, or false when others have changed all of it since (nothing to do). */
function planBack(area, cmd, state) {
    // (as the definitions come over the wire: a field undefined is none)
    const eq = (x, y) => same(x === undefined ? x : JSON.parse(JSON.stringify(x)), y === undefined ? y : JSON.parse(JSON.stringify(y)));
    const cur = area.curves.find(c => c.id === cmd.id) ?? null;
    if (!cmd.a) {
        if (cur || !cmd.b) return false;
        const rec = curveRecord(
            area,
            { ...cmd.b, far: !!cmd.b.far, walk: !!cmd.b.walk, faces: cmd.b.faces ?? null, fromFirst: !!cmd.b.fromFirst, type: 'curve' },
            null,
            cmd.id,
        );
        if (Array.isArray(cmd.b.frame)) rec.frame = cmd.b.frame;
        const after = [...area.curves];
        after.splice(Math.min(cmd.at ?? after.length, after.length), 0, rec);
        Object.assign(state, { old: null, id: cmd.id, plan: barePlan(area, area.curves, after, cmd.id) });
        return true;
    }
    if (!cur || cur.featureKind !== cmd.a.featureKind) return false;
    const now = curveDefinition(cur);
    if (!cmd.b) {
        if (!eq(now, cmd.a)) return false;
        Object.assign(state, {
            old: cur,
            plan: barePlan(
                area,
                area.curves,
                area.curves.filter(c => c !== cur),
                cmd.id,
            ),
        });
        return true;
    }
    const back = { ...now };
    for (const k of new Set([...Object.keys(cmd.a), ...Object.keys(cmd.b)]))
        if (eq(now[k], cmd.a[k])) {
            if (cmd.b[k] === undefined) delete back[k];
            else back[k] = structuredClone(cmd.b[k]);
        }
    if (eq(back, now)) return false;
    HANDLERS.curve.check(
        area,
        { ...back, far: !!back.far, walk: !!back.walk, faces: back.faces ?? null, fromFirst: !!back.fromFirst, type: 'curve', id: cmd.id },
        state,
    );
    return true;
}

/** What curve `c` is as the builder drew it (curveForFile's: none of what the area made from it, nor its mouths into other
 *  water, which the stack finds again), as curveBack compares and sends it; `walk` as the record has it (one saved before has
 *  none, and is put back so). */
export function curveDefinition(c) {
    const { mouths, ...d } = curveForFile(c);
    return d;
}

/**
 * How undo and redo put back own Draw curve command `p` (applied: its `run`) when what it changed is too big for one command
 * to carry (a coast's sea across the area): `{ id, b, a, atB, atA, rest }`, the curve's definition before and after
 * (curveDefinition; null where there was none), its place in the curves before and after, and the rest of the change (its
 * layers and groups, as carried). share.js curveCommand makes a curveBack of it, a few hundred bytes, which every editor lays over
 * the area as it has it, and which goes back as a carried change does: never over what others changed since. null for any
 * other command, or a curve without a stack (a forest's edge, a waterfall).
 */
export function curveSteps(p) {
    const { cmd, run } = p,
        st = run.state;
    if ((cmd.type !== 'curve' && cmd.type !== 'curveRemove') || !st.plan) return null;
    const id = st.old?.id ?? st.id,
        made = cmd.type === 'curve' ? st.plan.curves.find(c => c.id === id) : null,
        records = {};
    for (const f of ['layers', 'groups']) if (p.change?.records?.[f]) records[f] = p.change.records[f];
    const rest = Object.keys(records).length ? { records } : {};
    return {
        id,
        b: st.old ? curveDefinition(st.old) : null,
        a: made ? curveDefinition(made) : null,
        atB: st.at ?? null,
        atA: made ? st.plan.curves.indexOf(made) : null,
        rest: rest.records ? rest : null,
    };
}

/** The record of curve `cmd` (a stream, a cliff or a road) as the curve command makes it, its id `id` (`old`: the one it
 *  changes, or null), its bed, water and paint still to be laid. Throws what the command refuses. */
function curveRecord(area, cmd, old, id) {
    let curve;
    if (cmd.featureKind === 'cliff') {
        curve = cliffRecord(cmd, checkCliff(area, cmd), id);
        if (curve.runs) checkCurvePaint(area, { ...cmd, fade: undefined }, 'cliff');
    } else if (cmd.featureKind === 'stream') {
        const anchors = checkStream(area, cmd);
        if (cmd.texture != null || cmd.mix != null) checkCurvePaint(area, cmd, cmd.shape ?? 'stream');
        if (old && (old.shape ?? null) !== (cmd.shape ?? null)) throw new Error(`no ${curveNoun(cmd)} ${cmd.id}`);
        curve =
            cmd.shape === 'lake'
                ? {
                      id,
                      featureKind: 'stream',
                      shape: 'lake',
                      anchors,
                      depth: cmd.depth,
                      bank: cmd.bank,
                      profile: cmd.profile ?? 'bell',
                  }
                : cmd.shape === 'coast'
                  ? {
                        id,
                        featureKind: 'stream',
                        shape: 'coast',
                        anchors,
                        width: cmd.width,
                        depth: cmd.depth,
                        bank: cmd.bank,
                        sea: cmd.sea,
                        // (its sea runs on past its width: one saved before, or put back as it was, `far: false`, stops there)
                        ...(cmd.far !== false && { far: true }),
                    }
                  : { id, featureKind: 'stream', anchors, width: cmd.width, depth: cmd.depth };
        if (cmd.shape === 'lake' && curve.profile === 'capped') curve.cap = cmd.cap;
        if (cmd.level != null) curve.level = Math.fround(cmd.level);
        // (its dry bed keeps walkable ground walkable: streams.js walkableBed; one saved before keeps its bed, and one put back
        // as it was by a live undo, `walk: false`, too)
        else if (cmd.walk !== false) curve.walk = true;
        // (where Draw's own steps run down a face: streams.js facesOf. Cut anew by a command that says nothing of it, kept)
        const faces = cmd.faces === undefined ? old?.faces : cmd.faces;
        if (faces != null && cmd.level != null && !cmd.shape) curve.faces = faces;
        // (which way Draw steps its water: kept the same way)
        if ((cmd.fromFirst ?? old?.fromFirst) && !cmd.shape) curve.fromFirst = true;
        Object.assign(curve, { bed: [], water: [] });
        if (cmd.mix) curve.mix = cmd.mix;
        else if (cmd.texture != null) curve.texture = cmd.texture;
        if (curve.mix || curve.texture) {
            if (cmd.fade > 0) curve.fade = cmd.fade;
            curve.runs = [];
        }
    } else {
        const anchors = checkAnchors(cmd.anchors);
        checkSections(anchors, 'road');
        if (!(cmd.width >= ROAD_WIDTH_MIN && cmd.width <= ROAD_WIDTH_MAX))
            throw new Error(`a road is ${ROAD_WIDTH_MIN} to ${ROAD_WIDTH_MAX} m wide`);
        if (cmd.mix ? !cmd.mix.textures?.length : typeof cmd.texture !== 'string') throw new Error('a road has a texture or a mix');
        if (cmd.fade != null && !(cmd.fade >= 0 && cmd.fade <= fadeMax(cmd.width)))
            throw new Error(`a road's edge fades over 0 to ${fadeMax(cmd.width)} m (half its width)`);
        if (cmd.level != null && typeof cmd.level !== 'boolean') throw new Error('level is true or false');
        if (cmd.ford != null && typeof cmd.ford !== 'boolean') throw new Error('ford is true or false');
        if (cmd.ford && !cmd.level) throw new Error('a ford is a levelled road: level it too');
        curve = { id, featureKind: cmd.featureKind, anchors, width: cmd.width, runs: [] };
        if (cmd.mix) curve.mix = cmd.mix;
        else curve.texture = cmd.texture;
        if (cmd.fade > 0) curve.fade = cmd.fade;
        if (cmd.level) curve.level = true;
        if (cmd.ford) curve.ford = true;
    }
    return curve;
}

/**
 * Makes plan `state.plan` (barePlan's, for curve `state.old` changed or removed): the old one's paint lifted, the curves, heights
 * and water the plan's, and curve `id` (if any) painted. The curves drawn over the old one whose paint meets it are lifted first
 * and laid again after, each on the samples it owned, so a soft edge blends over what is beneath it now. What it changed, as a
 * command returns it: `heights` the rectangle when any height did (the view redraws the shadows there), `wet` the water
 * flooded again, and `objects` those that moved with the ground under them (footing.js followFrom).
 */
/** Curve command `cmd`, checked (its `state`), drawn. */
function drawCurve(area, cmd, state) {
    if (!state.old) area.nextCurveId++;
    if (cmd.featureKind === 'forest-edge') return { ...drawForest(area, cmd, state.anchors, state.old, state.id), curve: state.id };
    if (state.fall) {
        area.curves = state.old ? area.curves.map(c => (c === state.old ? state.fall : c)) : [...area.curves, state.fall];
        return { curve: state.id, fall: true };
    }
    return stacked(area, state, state.id);
}

function stacked(area, { old, plan, bases }, id) {
    // (the objects standing on ground it moves move with it, and a forest's stay its own)
    const under = plan.rect || plan.bandChanged ? standing(area, bases) : null,
        owning = under && forestsOwning(area),
        wasWet = area.waterLevel.slice(),
        caves = liftEntrances(area);
    const next = id === undefined ? null : plan.curves.find(c => c.id === id),
        over = old || next?.featureKind === 'stream' || plan.curves.at(-1) !== next ? paintedOver(area, old, next, plan.curves) : [];
    let rect = null,
        band = false;
    for (const r of [...over].reverse()) {
        const o = liftRoad(area, r);
        rect = union(rect, o.rect);
        band ||= o.band;
        area.curves = area.curves.filter(c => c !== r);
    }
    const lifted = old ? liftRoad(area, old) : { rect: null, band: false };
    const waterChanged = plan.water.length !== area.water.length || plan.water.some((b, n) => b !== area.water[n]);
    const order = plan.curves.map(c => c.id);
    area.curves = plan.curves.filter(c => !over.some(r => r.id === c.id));
    if (plan.rect) area.heights.set(plan.heights);
    if (plan.bandChanged) area.band.heights.set(plan.band);
    area.water = plan.water;
    const curve = next && area.curves.find(c => c.id === id);
    // (painted in the stack's new order: a curve it goes over is painted again first, so its soft edge blends over that paint)
    const at = order.indexOf(id),
        below = over.filter(r => at >= 0 && order.indexOf(r.id) < at);
    let laid = { rect: null, band: false };
    for (const r of [...below, null, ...over.filter(r => !below.includes(r))]) {
        if (!r) {
            if (curve?.runs) laid = paintRoad(area, curve);
            continue;
        }
        const keys = new Set(paintKeys(r)),
            bandKeys = new Set(paintKeys(r, true)),
            again = { ...plan.curves.find(c => c.id === r.id) };
        // (in its place in the list, among the curves laid so far)
        const by = new Map(area.curves.map(c => [c.id, c]));
        by.set(again.id, again);
        area.curves = order.filter(k => by.has(k)).map(k => by.get(k));
        const o = paintRoad(area, again, { take: k => keys.has(k), takeBand: k => bandKeys.has(k) });
        rect = union(rect, o.rect);
        band ||= o.band;
    }
    rect = union(
        rect,
        layEntrances(area, caves, e => carveKept(area, e, paintable(area, e.rock), earthOf(area, e))),
    );
    const moved = !!plan.rect || plan.bandChanged || caves.length > 0;
    rect = union(union(rect, union(lifted.rect, laid.rect)), plan.rect);
    const objects = under ? followFrom(area, under) : [];
    if (objects.length) followTrees(area, owning, objects);
    return {
        rect,
        band: band || lifted.band || laid.band || plan.bandChanged,
        heights: moved ? rect : null,
        wet: moved || waterChanged ? reflood(area, true, wasWet) : null,
        ...(curve && { curve: id }),
        ...(objects.length && { objects }),
    };
}

/** The curves drawn over curve `old` (one of area.curves, or null) whose paint meets its own, or, for a stream changed,
 *  removed or drawn under a road, its reach before or after (painted or not: a causeway paints its faces in the bed), in
 *  the list's order (`after`: the curves as they will be). */
function paintedOver(area, old, next, after) {
    const over = new Set(old ? area.curves.slice(area.curves.indexOf(old) + 1) : []);
    if (next) {
        const ids = new Set(after.slice(after.indexOf(next) + 1).map(c => c.id));
        for (const c of area.curves) if (ids.has(c.id)) over.add(c);
    }
    over.delete(old);
    // (none over it: no reach to work out, a coast's being as wide as the area)
    if (!over.size) return [];
    let keys = new Set(old ? paintKeys(old) : []);
    const bandKeys = new Set(old ? paintKeys(old, true) : []);
    for (const s of [old, next])
        if (s?.featureKind === 'stream')
            if (s.shape && shapeReach(s) === Infinity)
                // (a coast's sea reaches every sample)
                keys = reachSet(area, [], Infinity);
            else if (!keys.all) for (const k of pathReach(area, bedPath(s), s.shape ? shapeReach(s) : widest(s) / 2).keys) keys.add(k);
    // (a road drawn under curves, as a causeway under a stream: its reach, which it hasn't painted yet)
    if (next?.featureKind === 'road' && after.at(-1) !== next)
        for (const k of pathReach(area, curvePath(next.anchors), widest(next) / 2).keys) keys.add(k);
    if (!keys.all && !keys.size && !bandKeys.size) return [];
    return area.curves.filter(c => over.has(c) && (paintKeys(c).some(k => keys.has(k)) || paintKeys(c, true).some(k => bandKeys.has(k))));
}

/** `after` (the curves, stream `s` among them; `old` its record before, if changed) with `s` moved down under the lowest road
 *  over it that the stack lays above it whichever was drawn first: a levelled road with `ford` whose heights reach its bed,
 *  and for a lake or a coast a levelled road whose bank may reach it but whose middle its bed doesn't (so the road's bank
 *  keeps off its water: roads.js waterApart), unless it crosses a causeway (which it cuts). A lake or a coast
 *  changed to cross a causeway drawn before it, that it was under by that rule, goes back over it (ids follow drawing). */
function underRoads(area, after, s, old) {
    const near = c => {
        // (worked out at the first levelled road asked about: an area without one needn't)
        let reach = null,
            bed = null;
        return r => {
            if (r.featureKind !== 'road' || !r.level) return null;
            reach ??= reachSet(area, bedPath(c), streamReach(c));
            if (c.shape) bed ??= new Set(bedSamplesOf(area, c));
            if (r.ford && (roadHeightsOf(r).area?.keys ?? []).some(q => reach.has(q))) return 'under';
            if (!bed) return null;
            if (pathReach(area, curvePath(r.anchors), SPACING).keys.some(q => bed.has(q))) return r.ford ? null : 'across';
            return pathReach(area, curvePath(r.anchors), widest(r) / 2 + SHOULDER_MAX).keys.some(q => reach.has(q)) ? 'under' : null;
        };
    };
    const now = near(s),
        was = old?.shape ? near(old) : null;
    let out = after,
        at = out.indexOf(s);
    if (was) {
        const up = out.findLastIndex((c, k) => k > at && c.id < s.id && now(c) === 'across' && was(c) === 'under');
        if (up > at) {
            out = out.filter(c => c !== s);
            out.splice(up, 0, s);
            at = up;
        }
    }
    const floor = s.shape ? out.findLastIndex((c, k) => k < at && now(c) === 'across') : -1;
    const k = out.findIndex((c, k) => k < at && now(c) === 'under' && (floor < 0 || c.ford));
    if (k < 0) return out;
    out = out.filter(c => c !== s);
    out.splice(k, 0, s);
    return out;
}

/** `after` with the causeways (levelled roads, not fords) that `curve` is, or that cross stream `curve` over it, each moved
 *  down under the lowest wet stream it crosses (not a lake or a coast), so the stream cuts through it, its water running
 *  on, whichever was drawn first; a dry stream's groove under one is crossed flat, as before. */
function causewaysUnder(area, after, curve) {
    const causeway = c => c.featureKind === 'road' && c.level && !c.ford,
        stream = c => c.featureKind === 'stream' && !c.shape && c.level != null,
        // (the road's middle line over the stream's width, not its shoulder on the stream's banks alone)
        crosses = (r, s) => {
            const bed = new Set(pathReach(area, bedPath(s), widest(s) / 2).keys);
            return pathReach(area, curvePath(r.anchors), SPACING).keys.some(q => bed.has(q));
        },
        roads = causeway(curve)
            ? [curve]
            : stream(curve)
              ? after.filter((c, k) => k > after.indexOf(curve) && causeway(c) && crosses(c, curve))
              : [];
    let out = after;
    for (const r of roads) {
        const at = out.indexOf(r),
            k = out.findIndex((c, k) => k < at && stream(c) && crosses(r, c));
        if (k < 0) continue;
        out = out.filter(c => c !== r);
        out.splice(k, 0, r);
    }
    return out;
}

/** Whether road `b` lies as road `a` does (its line, width and levels), only its paint changed. */
function sameLine(a, b) {
    return (
        a.featureKind === 'road' &&
        b.featureKind === 'road' &&
        a.width === b.width &&
        !!a.level === !!b.level &&
        !!a.ford === !!b.ford &&
        JSON.stringify(a.anchors) === JSON.stringify(b.anchors)
    );
}

/** Rectangles `a` and `b` (either may be null) as one. */
function union(a, b) {
    if (!a) return b ? { i0: b.i0, i1: b.i1, j0: b.j0, j1: b.j1 } : null;
    if (!b) return a;
    return { i0: Math.min(a.i0, b.i0), i1: Math.max(a.i1, b.i1), j0: Math.min(a.j0, b.j0), j1: Math.max(a.j1, b.j1) };
}

// --- set ---------------------------------------------------------------------------------------------------------------------

/** Applies a set's changes; `state.old` keeps what each path held before, so an update starts again from there (and a cancel
 *  goes back to it). */
function setValues(area, cmd, state) {
    restore(area, state);
    state.old = new Map();
    const fields = new Set();
    for (const c of cmd.changes) {
        checkPath(c.path);
        if ('value' in c) checkValue(c.value);
        const key = JSON.stringify(c.path);
        if (!state.old.has(key)) state.old.set(key, { path: c.path, ...read(area, c.path) });
        write(area, c.path, 'value' in c, c.value);
        fields.add(c.path[0]);
    }
    return { fields: [...fields] };
}

function restore(area, state) {
    if (!state.old) return;
    for (const o of [...state.old.values()].reverse()) write(area, o.path, o.had, o.value);
    state.old = null;
}

const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function checkPath(path) {
    if (!Array.isArray(path) || !path.length || !SETTABLE.has(path[0])) throw new Error(`can't set ${JSON.stringify(path?.[0])}`);
    for (const s of path) {
        const ok =
            (typeof s === 'string' && !BAD_KEYS.has(s)) ||
            (Number.isInteger(s) && s >= 0) ||
            (s && typeof s === 'object' && !Array.isArray(s) && (Number.isInteger(s.id) || typeof s.id === 'string'));
        if (!ok) throw new Error(`a path can't hold ${JSON.stringify(s)}`);
    }
}

/** Throws unless `v` is plain data: null, a boolean, a finite number, a string, or lists and objects of those. */
function checkValue(v) {
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return;
    if (typeof v === 'number') {
        if (!Number.isFinite(v)) throw new Error('a value must be a finite number');
        return;
    }
    if (Array.isArray(v)) {
        for (const x of v) checkValue(x);
        return;
    }
    if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
        for (const [k, x] of Object.entries(v)) {
            if (BAD_KEYS.has(k)) throw new Error(`a value can't hold ${k}`);
            checkValue(x);
        }
        return;
    }
    throw new Error('a value must be plain data');
}

/** What `seg` names in `o`: a key, a place in a list, or (`{ id }`) the record of that id in a list. */
function child(o, seg) {
    if (o == null || typeof o !== 'object') return undefined;
    if (typeof seg === 'object') return Array.isArray(o) ? o.find(r => r?.id === seg.id) : undefined;
    return Object.hasOwn(o, seg) ? o[seg] : undefined;
}

/** The parent of `path`'s last step, made (as plain objects) where it is missing when `make`; undefined when it can't be. */
function parentOf(area, path, make) {
    let o = area;
    for (let k = 0; k < path.length - 1; k++) {
        let next = child(o, path[k]);
        if (next === undefined && make && typeof path[k] === 'string' && o && typeof o === 'object') {
            next = {};
            o[path[k]] = next;
        }
        if (next == null || typeof next !== 'object') return undefined;
        o = next;
    }
    return o;
}

/** `{ had, value }`: whether `path` holds a value now, and a copy of it. */
function read(area, path) {
    const p = parentOf(area, path, false),
        v = p === undefined ? undefined : child(p, path.at(-1));
    return v === undefined ? { had: false, value: undefined } : { had: true, value: structuredClone(v) };
}

/** Sets `path` to a copy of `value` (`has`), or deletes it. */
function write(area, path, has, value) {
    const last = path.at(-1),
        p = parentOf(area, path, has);
    if (p === undefined) {
        if (has) throw new Error(`nothing at ${JSON.stringify(path)}`);
        return;
    }
    if (typeof last === 'object') {
        const r = child(p, last);
        if (!r) throw new Error(`no record ${JSON.stringify(last)} at ${JSON.stringify(path)}`);
        if (!has) throw new Error('a record is taken out with remove, not set');
        replaceRecord(r, value);
        return;
    }
    if (path.length === 1 && !has) throw new Error(`the area's ${last} can't be deleted`);
    if (has) p[last] = structuredClone(value);
    else if (Array.isArray(p)) throw new Error('a list keeps its places: set the whole list');
    else delete p[last];
}

/** Record `r` given `value`'s fields, keeping its identity (the view and the panels hold it). */
function replaceRecord(r, value) {
    for (const k of Object.keys(r)) delete r[k];
    Object.assign(r, structuredClone(value));
}

/** The changes that make record `before` into `after` (a copy edited by a panel), field by field, under `path`: for a set. */
export function recordChanges(path, before, after) {
    const out = [];
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (JSON.stringify(before[k]) === JSON.stringify(after[k])) continue;
        out.push(after[k] === undefined ? { path: [...path, k] } : { path: [...path, k], value: after[k] });
    }
    return out;
}
