// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Entrances (landscaper src/generator/entrance.rs, docs/DESIGN-entrances.md): a
// notch carved into the slope (a flat floor, rock walls and a rim round it, and
// its approach), with a hood, a dark back and its kind's frame and dressing that
// landscaper builds into the tile, and a transition door to link in the toolset.
//
// An entrance's frame: u into the slope along `dir` (radians from east,
// anticlockwise), v across it, from the middle of the mouth on the floor.

import { SPACING, TILE, toBase64, fromBase64 } from './area.js';
import * as dm from './dmath.js';

/** The kinds of entrance, in the picker's order: each a preset of its opening's size and the shared options (landscaper's
 *  entrance.rs `Kind`, the same defaults). `sizes`: a cave's sizes, [width, height, depth]. */
export const KINDS = {
    cave: { label: 'Cave mouth', height: 2.9, depth: 4, closure: 'open', approach: 'level', dressing: [] },
    choked: { label: 'Choked cave', height: 2.9, depth: 4, closure: 'rubble', approach: 'level', dressing: [] },
    gate: {
        label: 'Great carved gate',
        width: 4.4,
        height: 4.2,
        depth: 4,
        closure: 'double',
        approach: 'steps',
        dressing: ['pillars', 'statues'],
    },
    adit: { label: 'Mine adit', width: 3, height: 2.6, depth: 4, closure: 'open', approach: 'level', dressing: ['rails', 'spoil'] },
    barrow: { label: 'Barrow', width: 2, height: 2.2, depth: 3, closure: 'stone', approach: 'level', dressing: ['stones', 'skulls'] },
    stairwell: { label: 'Stairwell down', width: 1.6, height: 1.8, depth: 1.5, closure: 'wood', approach: 'down', dressing: [] },
    sinkhole: { label: 'Sinkhole', width: 2.5, height: 1.9, depth: 1.5, closure: 'open', approach: 'spiral', dressing: [] },
    seacave: { label: 'Sea cave', height: 2.9, depth: 4, closure: 'open', approach: 'level', dressing: ['moss'] },
    waterfall: { label: 'Behind a waterfall', height: 2.9, depth: 4, closure: 'water', approach: 'level', dressing: [] },
};
/** A cave's sizes: [width, height, depth] (m). */
export const CAVE_SIZES = { crawl: [1.4, 1.2, 3], person: [2.5, 2.9, 4], wagon: [5, 4, 5], maw: [15, 9, 8] };
export const CLOSURES = ['open', 'wood', 'iron', 'stone', 'double', 'portcullis', 'bars', 'rubble', 'vines', 'water'];
export const APPROACHES = ['level', 'steps', 'down', 'spiral'];
export const DRESSING = ['pillars', 'statues', 'runes', 'skulls', 'cobwebs', 'moss', 'rails', 'spoil', 'stones', 'rope'];
/** The kinds whose opening is cut square. */
const SQUARE = new Set(['gate', 'adit', 'barrow', 'stairwell']);
const square = e => SQUARE.has(e.kind);
/** Whether kind `kind` is cut in natural rock, whose texture the panel's Rock row picks (a built kind's parts have their own). */
export const natural = kind => !!KINDS[kind] && !SQUARE.has(kind);

/** Entrance `e`'s options, its kind's defaults where it has none (an entrance saved before kinds is the cave it was), as
 *  landscaper reads them (entrance.rs `options`). */
export function options(e) {
    const k = KINDS[e.kind] ? e.kind : 'cave',
        d = KINDS[k];
    return {
        kind: k,
        height: e.height > 0.3 ? e.height : d.height,
        closure: CLOSURES.includes(e.closure) ? e.closure : d.closure,
        approach: APPROACHES.includes(e.approach) ? e.approach : d.approach,
        rise: Math.abs(e.rise ?? 0) || 0,
        dressing: Array.isArray(e.dressing) ? e.dressing.filter(x => DRESSING.includes(x)) : d.dressing,
    };
}
/** The entrances the area's own falling water covers (coverMouths): no water of their own is drawn over them. */
const covered = new WeakSet();
/** `e` with its options filled in (for the shape's functions below). */
const full = e => ({ ...e, ...options(e), ...(covered.has(e) && { closure: 'open' }) });
/** Marks which of `entrances` closed by water a fall of the area covers, one line of its water after another past the whole
 *  mouth: `lines`, each its points from top to foot (entrance.rs `covered`). Returns whether any changed. */
export function coverMouths(entrances, lines) {
    let changed = false;
    for (const e of entrances) {
        if (options(e).closure !== 'water') continue;
        const hw = e.width / 2,
            past = [];
        for (const pts of lines) {
            // (where it is down before the mouth's middle height, out from its face)
            const p = pts.find(q => q[2] < e.floor + options(e).height / 2);
            if (!p) continue;
            const [u, v] = local(e, p[0], p[1]);
            if (u < FACE && u > -5 && Math.abs(v) < hw + 1) past.push(v);
        }
        past.sort((a, b) => a - b);
        const is = past.length > 1 && past[0] <= 0.3 - hw && past.at(-1) >= hw - 0.3 && past.every((v, k) => !k || v - past[k - 1] < 1.1);
        if (is === covered.has(e)) continue;
        if (is) covered.add(e);
        else covered.delete(e);
        changed = true;
    }
    return changed;
}

// The steps' rise and tread, where the level apron before the mouth ends (the steps or stair start there), and where a square
// opening's face is (u).
export const STEP_RISE = 0.3,
    STEP_TREAD = 0.6,
    // (a stair down's treads: shorter, so the stair and the room it leads to fit in one tile)
    STAIR_TREAD = 0.45,
    APRON = -1.5,
    FACE = -0.3;
/** How tall a stock door's model is over the floor it stands on (m): about 3 m (landscaper's DOOR_TOP). */
const DOOR_TOP = 3.05;
/** The closures that are a door (landscaper's `Closure::door`), and those of them nothing is seen through. */
const DOOR_CLOSURES = ['wood', 'iron', 'stone', 'double', 'portcullis', 'bars'],
    SOLID_DOORS = ['wood', 'iron', 'stone', 'double'];
/** A sinkhole's pit's radius (m): 0.7 of its mouth's width, so a wider sinkhole has a wider pit (landscaper's `sink_radius`). */
export const sinkRadius = e => Math.min(6, Math.max(1.2, 0.7 * e.width));
/** The lane a sinkhole or a stair down leaves clear beside it in its tile (m): through the strips round one in the tile's
 *  middle, a crossing cost the game's in-tile search up to 19 times its limit. */
const LANE = 3.2;
/** The steepest a sinkhole's way down slopes (rise a metre): walkable. */
const SINK_SLOPE = 0.95;
/** The paint of the slope down a sinkhole's pit: earth, walked (rock is not), darker than the grass round it. */
export const SINK_EARTH = 'dirt';
/** Whether entrance `e` is a sinkhole's pit, whose slope takes SINK_EARTH. */
export const paintsEarth = e => (e.approach ?? KINDS[e.kind]?.approach) === 'spiral';

// The rise a cave needs over its floor: lower ground round it is raised to
// this as a rocky outcrop, its outer slope steep so it is one compact
// obstacle. (A walkable slope round a blocked crest made a ring NWN's
// in-tile search loses itself in.) 4.5 for a cave 2.9 m high; a taller one's is its height and 1.6.
const ROOF = 4.5;
const roofOf = e =>
    e.kind === 'gate'
        ? e.height + 1.8
        : e.kind === 'stairwell'
          ? e.height + 0.7
          : e.kind === 'barrow'
            ? e.height + 1.6
            : e.approach === 'spiral'
              ? (e.rise ?? 0) // (a sinkhole's room is under the ground as it is: no rock raised over it)
              : Math.max(ROOF, e.height + 1.6);
const WALL = 1.2;
// How far a gate's carved face reaches past each side of its opening (m).
const GATE_FACE = 4;
// How far past its face's ends a gate keeps the hill out of the way before the face (m): the hill's steep side there leaned
// over the face's ends.
const GATE_CLEAR = 1.5;
const MOUND_SLOPE = 2.5;
// A cave cut into a cliff: the face swells forward round its mouth instead, as far as the face is from rock at the roof's height
// (no further than SWELL_MAX, past which the hill is a slope and takes the outcrop), tapering back into the face over SWELL_TAPER
// beside the walls. (The outcrop stood out before a cliff as two flat-sided blocks.)
const SWELL_MAX = 4,
    SWELL_TAPER = 3,
    // (how far short of that the set-back opening stops: its roof's front a little into the rock)
    SET_BACK = 0.6;
// The cut faces beside and behind the floor, painted with the cave's rock.
const FACE_WIDTH = 0.7;
// Rise per metre of the ramp up (or down) to the mouth: walkable.
const RAMP = 0.5;
// Open ground before the mouth kept in the notch's tile (fitInTile).
const APPROACH = 3;
// How far beside a ramp standing over the ground its sides may slope 1:1 down to it (m).
const RAMP_SIDE = 2.5;
// How far from a tile's edge the outcrop stays when it stands lower than the floor before the mouth (m): two walkmesh samples.
const EDGE_CLEAR = 1.5;
// How far from its tile's edge a sinkhole's way down starts, where the tile has room (m): the ground round its head broad.
const SINK_HEAD_CLEAR = 2.5;

/** Area coordinates (metres) of the point `u` m into entrance `e` along its direction and `v` m across it. */
export function at(e, u, v) {
    const c = dm.cos(e.dir),
        s = dm.sin(e.dir);
    return [e.x + c * u - s * v, e.y + s * u + c * v];
}

/** The texture id painted on `area`'s ground 2 m behind entrance `e`'s back wall: the hill it is cut into, which picks its rock
 *  and covers its top. */
export function groundBehind(area, e) {
    return area.textureAt(...at(e, e.depth + 2, 0));
}

/** The mouth's tile, whose paint and shade maps the game reads its roof by (entrance.rs `Entrance::tile`). */
const tileOf = e => [Math.max(0, Math.floor(e.x / TILE)), Math.max(0, Math.floor(e.y / TILE))];
/** Which side of entrance `e`'s axis (1 or -1) its roof at area point (x, y) reads its ground from
 *  (entrance.rs `roof_side`): its own side, the two meeting at the grid's middle columns (scenery's `MIDDLE`). */
export const roofSide = (e, x, y) => (local(e, x, y)[1] < 0 ? -1 : 1);
/** Where entrance `e`'s roof's top at area point (x, y) reads the ground it is drawn as, its paint and shade (entrance.rs
 *  `roof_ground`): a sinkhole's, the ground a metre behind its mouth; a cave's, the ground at its roof's edge on `side` as far in
 *  (past the notch, so lit and painted as the hill round it: over a cliff's face the face's rock, over its top the top's grass),
 *  inside the mouth's tile. */
export function roofGround(e, x, y, side, height) {
    const [u, v] = local(e, x, y);
    if (e.kind === 'sinkhole') return at(e, e.depth + 1, v);
    const f = full(e),
        [tx, ty] = tileOf(e),
        hw = f.width / 2,
        lat = hw + OWN_FROM - Math.abs(v),
        back = f.depth + OWN_FROM - u;
    // (a cliff's: its own place, but over the floor inside the mouth, whose paint and shade are the cave's inside, the ground 1.4 m
    // past it beside it: a column further out was another part of a brink that curves. Not the top behind it where that is nearer:
    // a triangle reading one at a corner and the other at the next smeared the floor's dark across it)
    const [bx, by] =
            f.kind === 'waterfall' || !hill(f, height)
                ? at(e, u, side * (hw + sideOf(f) + reachOf(f, height)))
                : lat <= 0 || back <= 0
                  ? [x, y]
                  : at(e, u, side * (hw + OWN_FROM)),
        inset = 0.2;
    return [
        Math.min(Math.max(bx, tx * TILE + inset), (tx + 1) * TILE - inset),
        Math.min(Math.max(by, ty * TILE + inset), (ty + 1) * TILE - inset),
    ];
}
/** The normal of entrance `e`'s roof's top at area point (x, y), [x, y, z] up (entrance.rs `roof_normal`): a natural cave's is
 *  lit by its own shape, the hill as it was, not the ground it reads its paint at; towards its edge, where it lies on the ground,
 *  turning to the ground's own, `ground` (x, y) (its edge was a line where the two were lit apart). */
export function roofNormal(e, x, y, height, ground) {
    const z = (x, y) => top(e, ...local(e, x, y), height),
        d = 0.3,
        gx = (z(x + d, y) - z(x - d, y)) / (2 * d),
        gy = (z(x, y + d) - z(x, y - d)) / (2 * d),
        l = dm.hypot(gx, gy, 1),
        own = [-gx / l, -gy / l, 1 / l];
    const f = full(e),
        [u, v] = local(e, x, y),
        vr = f.width / 2 + side(f),
        r = reachOf(f, height),
        out = r > 0 ? Math.min(1, Math.max(0, Math.max(u - f.depth, Math.abs(v) - vr) / r)) : 0,
        c = hill(f, height),
        g = ground(x, y),
        // (and where it lies on the cliff as it was: the ground beside the notch is lit as that face too, hiddenCut)
        on = c ? c.cliff * (1 - smoothstep(0.15, 0.5, Math.abs(top(f, u, v, height) - c.ground(u + standOut(f, u, v, out), v)))) : 0,
        t = Math.max(smoothstep(0.5, 1, out), on);
    if (t <= 0) return own;
    const n = own.map((c, k) => c * (1 - t) + g[k] * t),
        nl = dm.hypot(...n);
    return n.map(c => c / nl);
}
/** The samples natural caves' carving lowered under their roofs, each (j * nx + i) to the height it had (entrance.rs
 *  `hidden_cut`): the ground's normals read them so, the face beside a notch lit as the face, not turned into the cut the roof
 *  hides. */
export function hiddenCut(area) {
    const out = new Map();
    for (const e of area.entrances ?? []) for (const [k, h] of hiddenOf(area, e)) out.set(k, h);
    return out;
}
function hiddenOf(area, e) {
    const out = new Map(),
        height = (x, y) => area.heightAt(x, y);
    if (!natural(e.kind) || e.kind === 'waterfall' || e.kind === 'sinkhole') return out;
    const was = wasHeights(e),
        f = full(e);
    if (!was || !hill(f, height)) return out;
    const vr = f.width / 2 + side(f),
        r = reachOf(f, height);
    for (const [key, h] of was) {
        const i = key % 65536,
            j = (key - i) / 65536;
        if (i >= area.nx || j >= area.ny || area.heights[j * area.nx + i] >= h - 1e-4) continue;
        const [u, v] = local(f, i * SPACING, j * SPACING);
        if (Math.abs(v) <= vr + r && u <= f.depth + r && u >= lip(f, v)) out.set(j * area.nx + i, h);
    }
    return out;
}
/** Where a natural cave's rock at area point (x, y) reads its ground (entrance.rs `rock_ground`): its lip's face as the roof's
 *  top, the face beside it; inside, its own (the mouth's dark, its cut rock's paint). */
export function rockGround(e, x, y, side, height) {
    const [u, v] = local(e, x, y);
    return Math.abs(u - lip(e, v)) < 0.02 ? roofGround(e, x, y, side, height) : [x, y];
}

/** The texture id painted where entrance `e` is cut into `area`'s ground, read before it is carved: on the steepest ground from
 *  its mouth to its back, the face of the cliff or slope. Its rock and its roof's top take it, so a cave in a rock face is in that
 *  rock, not the grass on the cliff's top behind it. */
export function groundCut(area, e) {
    let best = null,
        steep = -1;
    for (let u = 0; u <= e.depth; u += SPACING) {
        const [x0, y0] = at(e, u - 0.3, 0),
            [x1, y1] = at(e, u + 0.3, 0),
            s = Math.abs(area.heightAt(x1, y1) - area.heightAt(x0, y0));
        if (s > steep) [steep, best] = [s, area.textureAt(...at(e, u, 0))];
    }
    return best;
}

/** The opposite of at(): area point (`x`, `y`) in metres as `[u, v]`, along entrance `e`'s direction and across it. */
export function local(e, x, y) {
    const c = dm.cos(e.dir),
        s = dm.sin(e.dir),
        dx = x - e.x,
        dy = y - e.y;
    return [dx * c + dy * s, -dx * s + dy * c];
}

/** How far entrance `e`'s mouth is from rock at its roof's height straight into the hill (m), read on `area`'s ground as it is
 *  before the carve: the cliff face's forward swell round the mouth, or null where that is past SWELL_MAX (a slope, not a cliff)
 *  or the kind isn't cut in natural rock. */
export function swellOf(area, e, roof, h = area.heights, from = 0) {
    // (not behind a fall: the stream's bed over it is the cliff's as it was)
    if (!natural(e.kind) || e.kind === 'waterfall' || e.approach === 'spiral' || roof <= 0) return null;
    for (let u = 0; u <= SWELL_MAX; u += SPACING / 2) if (gridAt(area, h, ...at(e, from + u, 0)) >= e.floor + roof) return u + 0.3;
    return null;
}

/** Height grid `h` (`area`'s samples) at area metres (x, y): bilinear, clamped (Area.heightAt's, for a grid of its own). */
function gridAt(area, h, x, y) {
    const n = area.nx,
        fx = Math.min(Math.max(x / SPACING, 0), n - 1),
        fy = Math.min(Math.max(y / SPACING, 0), area.ny - 1),
        i = Math.min(Math.floor(fx), n - 2),
        j = Math.min(Math.floor(fy), area.ny - 2),
        tx = fx - i,
        a = h[j * n + i] + (h[j * n + i + 1] - h[j * n + i]) * tx,
        b = h[(j + 1) * n + i] + (h[(j + 1) * n + i + 1] - h[(j + 1) * n + i]) * tx;
    return a + (b - a) * (fy - j);
}

/** The outcrop's height over the floor at (u, v): a rounded rectangle
 *  hugging the walls' rectangle `r` (kept compact: a bigger one spilled
 *  into the next tile and made its ground winding for the game's
 *  pathfinding), `roof` high and a little domed, its ragged edge falling
 *  steeply (`slope` a metre). A barrow's is a smooth grassy dome. */
function outcrop(e, r, u, v, roof = ROOF, slope = MOUND_SLOPE) {
    const uc = (r.u0 + r.u1) / 2,
        a = ((r.u1 - r.u0) / 2) * 1.1,
        b = r.v * 1.1;
    const du = Math.abs(u - uc) / a,
        dv = Math.abs(v) / b;
    const q = dm.pow(dm.pow(du, 4) + dm.pow(dv, 4), 0.25);
    if (e.kind === 'barrow') {
        // A long mound from the mouth's face back, walkable all over (no steep ring round a walkable top: the game's in-tile
        // search loses itself in one), its front cut steep where the slabs stand.
        const A = Math.max((r.u1 - FACE) / 2 + 1.5, 2.2 * roof),
            B = Math.max(r.v + 1, 2.2 * roof),
            d = dm.hypot((u - (FACE + r.u1) / 2) / A, v / B);
        const dome = d >= 1 ? -Infinity : roof * (1 - d * d);
        return u >= FACE ? dome : dome - MOUND_SLOPE * (FACE - u);
    }
    const angle = dm.atan2(dv, du),
        s = e.x * 0.37 + e.y * 0.61;
    const ragged = 0.3 * dm.sin(3 * angle + s) + 0.2 * dm.sin(7 * angle + 2 * s);
    // Inside the walls' rectangle it is at least the roof (the cave's walls).
    const inWalls = u >= r.u0 && u <= r.u1 && Math.abs(v) <= r.v;
    if (q <= 1 || inWalls) return roof + 0.6 * Math.max(0, 1 - q * q);
    const d = (q - 1) * Math.min(a, b) - ragged;
    return d <= 0 ? roof : roof - slope * d;
}

/** Where a sinkhole's way down starts (u): a cut through its far rim, so its wall drops upright all round, as far out as its
 *  slope needs to stay walkable. */
const sinkStart = e => APRON - Math.max(2 * sinkRadius(e) - 1, (e.rise ?? 0) / SINK_SLOPE);

/** A sinkhole's rim's radius at angle `a` round its middle (0: towards the mouth): ragged, and wider on the mouth's side, so the
 *  pit's wall runs into the mouth's sides (no ground left between the two, under the roof's front edge). */
function sinkRim(e, a) {
    const s = seed(e),
        m = dm.sq(Math.max(0, dm.cos(a)));
    const ragged = 0.07 * dm.sin(3 * a + s) + 0.05 * dm.sin(5 * a + 2 * s) + 0.03 * dm.sin(9 * a + 3 * s);
    return sinkRadius(e) * (0.9 + ragged * (1 - m)) + 0.5 * m;
}

/** Whether (u, v) is in the cut through a sinkhole's far rim where its way down starts. */
const sinkCut = (e, u, v) => u < -sinkRadius(e) && u >= sinkStart(e) && Math.abs(v) <= 1.4 + 0.15 * dm.sin(2.1 * u + seed(e));

/** How far (m) (u, v) in a sinkhole's pit is inside its rim. */
function pitRim(e, u, v) {
    const r = sinkRadius(e);
    return sinkRim(e, dm.atan2(v, u + r)) - dm.hypot(u + r, v);
}

/** The height over the floor of a sinkhole's ground at (u, v) in front of its mouth (the pit's middle at u = -SINK_RADIUS), or
 *  null outside the pit: a ragged hole whose wall drops upright all round, its floor one slope from a cut through the far rim
 *  down to the mouth (a ledge round its wall, or a ramp with the floor beside it, is a winding path the game's in-tile search
 *  gives up on). */
function pit(e, u, v) {
    const start = sinkStart(e),
        cut = sinkCut(e, u, v);
    // (not past the lip: under the roof the room is its own cut, no wider than the roof)
    if (u > LIP || (!cut && pitRim(e, u, v) < 0)) return null;
    return e.rise * Math.min(1, Math.max(0, (APRON - u) / (APRON - start)));
}

/**
 * Carves entrance `e` into the area's heights (and paints its walls with
 * `rock`, a palette index): its floor and walls, the rock it is cut into, and
 * its approach (a ramp, steps up, a stair down or a sinkhole's pit; its slope painted `earth`, a palette index). Returns
 * the changed sample rectangle.
 */
export function carve(area, e, rock, earth) {
    e = full(e);
    const n = area.nx,
        h = area.heights;
    const half = e.width / 2,
        gate = e.kind === 'gate',
        barrow = e.kind === 'barrow';
    // The width of the level ground before the mouth: a gate's whole carved face (entrance.rs `frame`, 4 m past the opening).
    const front = gate ? half + GATE_FACE : half;
    // The ramp's level middle, half across: at least 1.2 m, so a narrow mouth's keeps walkmesh samples (0.625 m apart) to walk.
    const ramp = Math.max(e.approach === 'steps' ? half + 0.4 : front, 1.2);
    const steps = e.approach === 'steps' ? Math.max(1, Math.round(e.rise / STEP_RISE)) : 0;
    const stair = e.approach === 'down' ? Math.max(1, Math.round(e.rise / STEP_RISE)) : 0;
    const stairStart = APRON - stair * STAIR_TREAD;
    // The walls' outline: from the mouth (u = -0.5) to behind the back; a gate's from its face, as wide as it; a barrow's mound
    // runs on behind.
    const r = {
        // (a gate's a sample behind its face: the ground's slope up to the rock, 0.625 m deep, would lean in front of it)
        u0: gate ? FACE + SPACING + 0.05 : -0.5,
        u1: e.depth + WALL + (barrow ? 2.5 : 0),
        v: (gate ? front : half) + WALL + (barrow ? 1.5 : 0),
    };
    const roof = roofOf(e),
        slope = barrow ? 1 : MOUND_SLOPE;
    // (in a cliff: the ground as it was, read swollen forward)
    const swell = swellOf(area, e, roof),
        was = swell === null ? null : new Float32Array(area.nx * area.ny).map((_, k) => h[k]),
        wasPaint =
            swell === null ? null : [new Uint8Array(area.nx * area.ny).map((_, k) => area.materials[k]), Uint16Array.from(area.blend)];
    // (where the face swelled forward, and below the roof's height, the face's own paint carried forward with it: rock laid on the
    // ground swollen at its foot read as a patch beside the mouth, and grass left before it stretched up the new foot)
    const swellFrom = (u, v, av) => {
            const t = swell === null ? 0 : Math.max(0, Math.min(1, 1 - (av - r.v) / SWELL_TAPER));
            return t > 0 ? at(e, u + swell * t * t * (3 - 2 * t), v) : null;
        },
        carry = (k, from) => {
            const f =
                Math.min(area.ny - 1, Math.max(0, Math.round(from[1] / SPACING))) * n +
                Math.min(n - 1, Math.max(0, Math.round(from[0] / SPACING)));
            area.materials[k] = wasPaint[0][f];
            area.blend[k] = wasPaint[1][f];
            area.paintLog?.add(k);
        };
    const back = e.approach === 'spiral' ? -sinkStart(e) + 1 : stair ? -stairStart + 2 : steps ? 2 + steps * STEP_TREAD : 0;
    const reach = dm.hypot(e.depth + WALL + back, r.v) + roof / slope + 1 + (barrow ? 2.2 * roof : 0);
    const i0 = Math.max(0, Math.floor((e.x - reach) / SPACING)),
        i1 = Math.min(n - 1, Math.ceil((e.x + reach) / SPACING));
    const j0 = Math.max(0, Math.floor((e.y - reach) / SPACING)),
        j1 = Math.min(area.ny - 1, Math.ceil((e.y + reach) / SPACING));
    const paint = (k, m = rock) => {
        if (m === undefined) return;
        area.materials[k] = m;
        area.blend[k] = 0;
        area.paintLog?.add(k);
    };
    // Whether ground `av` m across and further than its 1 m blend beside a ramp's foot lies under the ramp's 1:1 side: filled up to
    // it, so the side meets the ground (a ramp standing 2 m over a slope's foot, its side a 1 m blend, ended in a cliff that walled
    // it in to the tile's edge, where the game's path nodes leave out ground whose only way out crosses it).
    const foot = steps ? APRON - (steps - 1) * STEP_TREAD : APRON,
        base = steps ? e.floor - e.rise : e.floor;
    const under = (u, av, k) => u < foot && av <= ramp + RAMP_SIDE && h[k] < base - RAMP * (foot - u) - (av - ramp);
    // (under water: no earth ramp filled out into it, and the apron over it rock, a ledge)
    const wet = k => area.surfaceLevel?.[k] > h[k];
    for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
            const k = j * n + i;
            const [u, v] = local(e, i * SPACING, j * SPACING);
            const av = Math.abs(v);
            // (a sinkhole's pit reaches the lip, so no straight notch walls stand in it)
            const sink = e.approach === 'spiral' && u < 0 ? pit(e, u, v) : null;
            if (sink !== null) {
                // A sinkhole's pit: rock on its walls and at the mouth, the slope down its middle earth (rock is not walked),
                // a way down that reads from the rim.
                h[k] = Math.min(h[k], e.floor + sink);
                paint(k, av > 1.3 || u >= APRON ? rock : earth);
                continue;
            }
            if (e.approach === 'spiral' && u < LIP && pitRim(e, u, v) > -1.1 * SPACING && !(u < -2 * sinkRadius(e) && av < 2.2)) {
                // (the ground a sample round its rim rock too, so its wall is rock to the top, not blended into the grass; not where
                // its way down starts)
                paint(k);
            }
            if (stair && av <= half + 0.3 + SPACING && u >= stairStart - STAIR_TREAD && u < APRON) {
                // A stair down: one even ramp through each tread's front edge, so the treads hide it. (Terraces a tread apart
                // left a drop of a riser and more between two walkmesh samples, past the walk's slope limit at the head.)
                const r = e.rise / stair;
                h[k] = Math.max(e.floor - r, Math.min(e.floor + e.rise, e.floor + e.rise - r * ((u - stairStart) / STAIR_TREAD + 1)));
            } else if (stair && av <= half + 0.3 + SPACING && u < stairStart && u >= stairStart - 1.5) {
                // (the ground at the stair's head, level)
                h[k] = e.floor + e.rise;
            } else if (gate && steps && av > half + 0.4 && av <= front + GATE_CLEAR && u < APRON && u >= APRON - (steps - 1) * STEP_TREAD) {
                // Beside a gate's steps, before its face: the ground falling with the flight, so the hill's steep rock stands
                // nowhere in front of the face.
                h[k] = e.floor - e.rise * Math.min(1, (APRON - u) / ((steps - 1) * STEP_TREAD));
            } else if (
                gate &&
                steps &&
                av > front + GATE_CLEAR &&
                av <= front + GATE_CLEAR + RAMP_SIDE &&
                u < APRON &&
                u >= APRON - (steps - 1) * STEP_TREAD
            ) {
                // (and its side sloping 1:1 to the ground beside it: cut off by a cliff there, the ground before the face's end was
                // a pocket in the next tile, its only ways in through other tiles, and the game's route search ran out of tries)
                const t = e.floor - e.rise * Math.min(1, (APRON - u) / ((steps - 1) * STEP_TREAD)),
                    side = av - front - GATE_CLEAR;
                h[k] = Math.min(Math.max(h[k], t - side), t + side);
            } else if (stair && av <= half + 0.3 + SPACING && u >= APRON && u < FACE + 0.3) {
                // (the landing before a stair's door, out under its walls: else the rock beside it slopes up inside them)
                h[k] = e.floor;
                paint(k);
            } else if (steps && av <= half + 0.4 && u < APRON && u >= APRON - (steps - 1) * STEP_TREAD) {
                // Under the steps: a ramp touching each tread's inner edge, so the treads hide it and walking up them climbs it.
                h[k] = Math.max(e.floor - e.rise, e.floor - (e.rise / steps) * ((APRON - u) / STEP_TREAD + 1));
            } else if (
                e.approach === 'spiral' ? av <= half - 0.3 && u >= LIP && u <= e.depth - 0.6 : av <= half && u >= APRON && u <= e.depth
            ) {
                // The floor, and a level apron before the mouth. A wide mouth's floor and apron are rock: a cave, not a lawn. (A
                // sinkhole's room cut a sample inside its roof's edges, so its cut walls slope down under the roof, not round it.)
                const ledge = u < 0 && wet(k);
                h[k] = e.floor;
                if (e.width > 10 || ledge) paint(k);
            } else if (gate && av <= front + GATE_CLEAR && u >= APRON && u < r.u0) {
                // The level ground before a gate's carved face.
                h[k] = e.floor;
            } else if (!stair && e.approach !== 'spiral' && u < APRON && (av <= ramp + 1 || under(u, av, k))) {
                // A ramp to the apron (or the foot of the steps), cut or filled, gentle enough to walk (and blended out at its
                // sides).
                // (beside the opening, in a cliff, the face's paint carried forward as round it: grass there ran up the swollen foot)
                const from = av > half && h[k] < e.floor + roof ? swellFrom(u, v, av) : null;
                if (from) carry(k, from);
                if (u >= foot) {
                    // (beside the steps: the ground the rise lower, sloping up to the apron's level)
                    const t = (u - foot) / (APRON - foot);
                    const target = base + t * e.rise;
                    const side = Math.max(0, av - (half + 0.4));
                    h[k] = Math.min(Math.max(h[k], target - 2 * side), target + 2 * side);
                    continue;
                }
                const d = foot - u,
                    side = Math.max(0, av - ramp);
                // (its sides walkable, 1:1, so the ramp joins the ground beside it: a causeway with steep sides is an island the
                // game's path nodes don't reach)
                const slack = RAMP * d + side;
                h[k] = Math.min(wet(k) ? h[k] : Math.max(h[k], base - slack), base + slack);
            } else if (stair && u < APRON) {
                // Beside a stair: the ground as it is, but beside its top 1.5 m sloping down with it, a riser and a half a sample
                // out, so the stair joins the ground beside it in its own tile. (Walled in, it was a dead end whose one way out
                // crossed the tile's edge: the game's path nodes give such a region no node, and nothing routes into it.)
                const cut = half + 0.3 + SPACING;
                if (u >= stairStart - STAIR_TREAD && u < stairStart + 1.5) {
                    const r = e.rise / stair,
                        ramp = e.floor + e.rise - r * ((u - stairStart) / STAIR_TREAD + 1);
                    h[k] = Math.min(h[k], Math.max(ramp, e.floor - r) + 1.5 * r * Math.ceil((av - cut) / SPACING));
                }
            } else if (!((gate || av <= front) && u < r.u0)) {
                // (a gate's rock is cut upright along its whole face)
                // The rock the cave is in, where the ground is lower: an oval
                // round the walls, slightly domed, its edge ragged and
                // steep (one compact obstacle for the game's pathfinding).
                // A barrow's is a grassy mound, painted only on its cut faces.
                // (in a cliff, the face moved forward round the mouth, tapering off beside it: no higher than the roof, and nothing
                // before the mouth past the walls' front but the face's own swell)
                const from = swellFrom(u, v, av),
                    target =
                        swell === null
                            ? e.floor + outcrop(e, r, u, v, roof, slope)
                            : from
                              ? Math.min(e.floor + roof, gridAt(area, was, ...from))
                              : -Infinity;
                // (none round a sinkhole's or a stair's room: the ground over it is its roof, and a rim raised round it read as a
                // frame, and walled in the lane behind it; none
                // before the mouth under its floor near a tile's edge: down a slope its sides ran on beside the ramp to within a
                // metre of the edge, too narrow a strip for the game's path nodes, and the ramp's only way out crossed the edge)
                // (the edges across the ramp's way: its sides beside it are the hill's own)
                const c = (Math.abs(dm.cos(e.dir)) > Math.abs(dm.sin(e.dir)) ? i : j) * SPACING,
                    edge = Math.min(c % TILE, TILE - (c % TILE));
                const below = u < r.u0 && edge < EDGE_CLEAR && target < e.floor && !barrow;
                // (only below the roof's height: over it is the cliff's own top, which the roof's top reads)
                const low = h[k] < e.floor + roof;
                if (from && low && e.approach !== 'spiral' && !stair && !below) carry(k, from);
                if (e.approach !== 'spiral' && !stair && !below && target > h[k] + 0.05) {
                    h[k] = target;
                    if (!barrow && !from) paint(k);
                }
                // The cut faces beside and behind the floor: rock whatever the hill is painted.
                // (not a sinkhole's: the ground over its room is its roof)
                // (in a cliff only where the roof's top covers it: past that its paint showed round the roof on the cliff's top)
                const faces = swell === null ? half + FACE_WIDTH : half + SIDE;
                if (e.approach !== 'spiral' && (low || swell === null) && av <= faces && u >= r.u0 && u <= e.depth + FACE_WIDTH) paint(k);
            }
        }
    }
    return { i0, i1, j0, j1 };
}

/**
 * Moves entrance `e` (its mouth) so its notch, with ground before it, lies
 * in one 10 m tile: NWN's pathfinding works tile by tile, and a narrow dead
 * end across tile edges costs it millions of steps (the simulator showed
 * routes to the door failing). Returns how far it moved.
 */
export function fitInTile(e, tile = 10, sizeX = Infinity, sizeY = sizeX) {
    const sink = e.approach === 'spiral',
        margin = 0.4,
        half = sink ? sinkRadius(e) : e.width / 2 + 0.3;
    // The notch and 3 m of ground before it: in the same tile, the notch is
    // part of that ground's region and the game routes into it like any
    // recess. (Alone in a tile with the slope above, it gets no crossing:
    // routes from afar found no way in.) A stair down's whole flight with it: its walls leave it no other way out of the tile.
    // (its top tread may lie over the tile's edge: it is shallow enough to join the ground beside it; and a sinkhole's way down's
    // first half metre)
    // A sinkhole's whole pit too, in the middle of the tile along its way (the game can't route from a pit in one tile to a
    // mouth in the next). Both off the tile's middle across their way, leaving a lane at least LANE wide on one side for
    // routes across.
    const down = e.approach === 'down',
        before = sink
            ? -sinkStart(e) - 0.5
            : down
              ? Math.max(APPROACH, -APRON + (Math.round((e.rise ?? 0) / STEP_RISE) - 1) * STAIR_TREAD)
              : APPROACH,
        behind = down || sink ? e.depth + FACE_WIDTH : e.depth + 0.3;
    const corners = [
        [-before, -half],
        [-before, half],
        [behind, -half],
        [behind, half],
    ].map(([u, v]) => at(e, u, v));
    const xs = corners.map(c => c[0]),
        ys = corners.map(c => c[1]);
    // The smallest move putting [lo, hi] inside a tile (of those it touches,
    // `tiles` along that axis).
    const shift = (lo, hi, tiles) => {
        let best = null;
        for (const t of new Set([lo, (lo + hi) / 2, hi].map(p => Math.min(Math.max(Math.floor(p / tile), 0), tiles - 1)))) {
            const a = t * tile + margin,
                b = (t + 1) * tile - margin;
            const s = sink || down || hi - lo > b - a ? (a + b) / 2 - (lo + hi) / 2 : lo < a ? a - lo : hi > b ? b - hi : 0;
            if (best === null || Math.abs(s) < Math.abs(best)) best = s;
        }
        return best;
    };
    const along = size => Math.max(1, Math.floor(size / tile));
    let dx = shift(Math.min(...xs), Math.max(...xs), along(sizeX)),
        dy = shift(Math.min(...ys), Math.max(...ys), along(sizeY));
    if (sink || down) {
        // (along its way, its start against the tile's edge, so the far end leaves a lane too; a sinkhole's head SINK_HEAD_CLEAR
        // off it where the tile has room: across the edge, its head was a shallow strip of thin faces the in-tile search walked)
        const end = Math.max(0, (tile - 2 * margin - (before + behind)) / 2),
            clear = end - (SINK_HEAD_CLEAR + 0.5 - margin),
            back = sink && clear >= -end ? clear : end;
        dx -= dm.cos(e.dir) * back;
        dy -= dm.sin(e.dir) * back;
        // (a pit and the rock painted round its rim, as wide as it is at most, or a stair's walls and the ground cut beside
        // them; towards its right, -v)
        const lane = tile / 2 - (sink ? 1.05 * sinkRadius(e) + 0.7 : e.width / 2 + 1.6),
            off = Math.max(0, Math.min(LANE - lane, tile / 2 - LANE / 2));
        dx += dm.sin(e.dir) * off;
        dy -= dm.cos(e.dir) * off;
    }
    e.x += dx;
    e.y += dy;
    return dm.hypot(dx, dy);
}

/** How far out from a sinkhole's rim its rock is shaded (m). */
const RIM_SHADE = 0.9;
const smoothstep = (a, b, t) => {
    const s = Math.min(1, Math.max(0, (t - a) / (b - a)));
    return s * s * (3 - 2 * s);
};

/** How much darker the shadow map is at (u, v) (height `z`) round and in a sinkhole's pit: the slope down it darker the deeper it
 *  is, and its wall shaded rock from the rim down into the dark, with its rim (landscaper's `sink_darkness`). */
function sinkDarkness(e, u, v, z) {
    const depth = z === undefined ? 0 : Math.min(1, Math.max(0, (e.floor + e.rise - z) / Math.max(1, e.rise)));
    let f = pit(e, u, v) !== null ? 1 - 0.7 * dm.pow(depth, 0.7) : 1;
    if (!sinkCut(e, u, v) && u <= LIP) {
        // (the shadow map is read from above, so an upright wall's whole height takes the few texels inside the rim)
        const r = pitRim(e, u, v),
            wall = smoothstep(-RIM_SHADE, 0, r) * (1 - smoothstep(0.7, 1.3, r)),
            shaded = 0.4 - 0.25 * dm.pow(depth, 0.6);
        f = Math.min(f, 1 - wall * (1 - shaded));
    }
    return f;
}

/** How far (m) from entrance `e`'s mouth its darkness reaches: round the mouth, and over a sinkhole's whole pit. */
export function darkReach(e) {
    e = full(e);
    const mouth = dm.hypot(e.depth + 1.5, e.width / 2 + 1.5);
    return e.approach === 'spiral' ? Math.max(mouth, dm.hypot(-sinkStart(e), sinkRadius(e) + 0.5) + RIM_SHADE) : mouth;
}

/** How much darker the shadow map is at (x, y) (ground height `z`) inside an entrance: the mouth already in shade, the back
 *  darker still, a sinkhole's pit darker with depth (landscaper's `darkness`). 1 outside. */
export function darkness(entrances, x, y, z) {
    let f = 1;
    for (const e0 of entrances) {
        const e = full(e0);
        const [u, v] = local(e, x, y);
        if (e.approach === 'spiral' && u < 0) f = Math.min(f, sinkDarkness(e, u, v, z));
        if (u < -1 || u > e.depth + 1.5 || Math.abs(v) > e.width / 2 + 1.5) continue;
        // (what stands over the roof, the hood's top and the ground of a mound or hill over it, is out in the light)
        // (and a stair's roof behind its shut door: the map is read from above, so the roof took its room's dark)
        if (z !== undefined && z > e.floor + under(e, Math.max(0, u), Math.min(e.width / 2, Math.max(-e.width / 2, v))) + 0.35) continue;
        if (e.approach === 'down' && u > FACE + 0.4 && SOLID_DOORS.includes(e.closure)) continue;
        // (falling off with depth to near the dark back's black, not a lit room ending at a black wall)
        const inside = 1 - 0.45 * smoothstep(-0.8, 0.4, u) - 0.45 * dm.pow(Math.min(1, Math.max(0, u / e.depth)), 0.8);
        f = Math.min(f, inside);
    }
    return f;
}

/** The entrance nearest (x, y) within `within` metres of its mouth, or null. */
export function nearest(entrances, x, y, within = 4) {
    let best = null,
        bd = within;
    for (const e of entrances) {
        const d = dm.hypot(e.x - x, e.y - y);
        if (d < bd) {
            best = e;
            bd = d;
        }
    }
    return best;
}

// --- The cave mouth's shape (landscaper src/generator/entrance.rs: keep in step) -------------------------------------

const LIP = -0.6,
    SIDE = 0.3,
    THICK = 0.7,
    READ_OUT = 1.2,
    CLIFF_READ_OUT = 2.2,
    // How far below the ground the roof's top ends past its rock's sides and back, so the ground covers it where it is not cut.
    SINK = 0.08,
    // Over a cliff: over the ground instead, out to its edge, so it covers the ground beside the notch (lit as sloping down into it),
    // and higher over the cut (the ground's flat faces stood a few centimetres over the hill's curve at the cut's top edge).
    ON_CLIFF = 0.03,
    OVER_CUT = 0.08,
    // How far out from a cliff's face its roof stands over it (m).
    STAND_OUT = 0.25;
/** How far the roof reaches past the opening's sides (m): a barrow's over the whole slot cut through its mound for the
 *  chamber, whose walls would show round it from above. */
const side = e => (e.kind === 'barrow' ? 1.2 : SIDE),
    sideOf = side;
/** How far past its rock's sides and back the roof's top runs: out over the carve's cut faces to where it reads the ground, so it
 *  ends on the hill. None for a sinkhole's or a stair's, whose roof is the ground's level. */
const reach = e => (e.kind === 'sinkhole' || e.kind === 'stairwell' ? 0 : READ_OUT);
/** [reach] of entrance `e` on the ground `height`: a cave cut into a cliff's a metre further, over the ground beside the cut, which
 *  the ground draws lit as sloping down into the cut under the roof (a dark band round it). */
const reachOf = (e, height) => (e.kind !== 'waterfall' && reach(e) && hill(e, height) ? CLIFF_READ_OUT : reach(e));

const seed = e => e.x * 0.37 + e.y * 0.61;

const CAVE_HEIGHT = 2.9;
/** How far either side of its middle a mouth's grid has a column (m): where its roof's two sides meet, too narrow to draw. */
const MIDDLE = 0.001;
/** How far past the floor inside its mouth a cliff cave's roof reads its own place (m): clear of the floor's dark, which the
 *  shade's 1.25 m grid spreads about that far. */
const OWN_FROM = 1.4;

/** u of the lip's edge at v: ragged; a square-cut opening's is straight, at its face. */
function lip(e, v) {
    if (square(e)) return FACE;
    // (straight across from 0.4 m inside its sides out: a lip slanting where it meets the face shows the rock's paint turned)
    const s = seed(e),
        m = Math.max(0, e.width / 2 - 0.4),
        w = Math.min(m, Math.max(-m, v));
    return LIP + 0.22 * dm.sin(2.3 * w + s) + 0.13 * dm.sin(5.1 * w + 2 * s);
}

/** The underside over the floor at (u, v): a cave's rough arch, scaled to its height; a square opening's flat at its height. */
export function under(e, u, v) {
    const height = e.height > 0.3 ? e.height : (KINDS[e.kind] ?? KINDS.cave).height;
    if (square(e)) return height;
    const k = height / CAVE_HEIGHT;
    const t = Math.min(1, Math.max(-1, v / (e.width / 2)));
    const arch = k * (1 + 1.9 * Math.sqrt(Math.max(0, 1 - t * t)));
    const rough = k * 0.12 * dm.sin(3.7 * v + 1.3 * u + seed(e));
    const droop = k * 0.25 * Math.min(1, Math.max(0, (0.4 - u) / 1));
    return arch + rough - droop;
}

// A gate's wing walls: how many blocks at most past each end of its face (out to where the hill behind is down to its floor), and
// each one's width (m).
const WING_BLOCKS = 10,
    WING_BLOCK = 0.5;

/** The top of a gate's carved face over the floor (m). */
const facadeTop = e => e.height + 1.8;

/** The samples carving entrance `e` changed (its `was`), each `sample` key to the height it had, decoded once; null without. */
const wasRead = new Map();
const wasKey = (i, j) => j * 65536 + i;
function wasHeights(e) {
    if (typeof e.was !== 'string' || !e.was) return null;
    const at = mouthSample(e),
        key = `${at} ${e.was}`;
    let m = wasRead.get(key);
    if (m === undefined) {
        try {
            const bytes = fromBase64(e.was),
                list = new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
            m = new Map();
            for (let k = 0; k + 4 < list.length; k += 5) m.set(wasKey(at[0] + list[k], at[1] + list[k + 1]), list[k + 2]);
        } catch {
            m = null;
        }
        if (wasRead.size > 64) wasRead.clear();
        wasRead.set(key, m);
    }
    return m;
}

/** The hill entrance `e` was cut into, as it was before: its height over the floor at (u, v), and how far (0 to 1) it is a cliff
 *  standing over the whole mouth. Null where there was none: a mound raised round the mouth, a built one, one saved without its
 *  ground (entrance.rs `hill`). */
function hill(e, height) {
    if (e.kind === 'gate' || e.kind === 'barrow' || !reach(e)) return null;
    const was = wasHeights(e);
    if (!was) return null;
    const sample = (i, j) => was.get(wasKey(i, j)) ?? height(i * SPACING, j * SPACING);
    const ground = (u, v) => {
        const [x, y] = at(e, u, v),
            i = Math.floor(x / SPACING),
            j = Math.floor(y / SPACING),
            fx = x / SPACING - i,
            fy = y / SPACING - j;
        const near = sample(i, j) * (1 - fx) + sample(i + 1, j) * fx,
            far = sample(i, j + 1) * (1 - fx) + sample(i + 1, j + 1) * fx;
        return near * (1 - fy) + far * fy - e.floor;
    };
    let over = Infinity;
    for (const u of [e.depth / 2, e.depth])
        for (const k of [-1, 0, 1]) {
            const v = (k * e.width) / 2;
            over = Math.min(over, ground(u, v) - under(e, u, v) - THICK);
        }
    const cliff = smoothstep(0, 1.5, over);
    return cliff > 0 ? { ground, cliff } : null;
}

/** The roof's top over the floor at (u, v): the hill round the opening blended across it, or the cliff it was cut into as it was.
 *  Past the rock's sides and back (out to `reach`) it runs on to the ground, a little under it. */
export function top(e, u, v, height) {
    e = full(e);
    const vr = e.width / 2 + side(e),
        r = reachOf(e, height),
        vo = vr + r,
        u0 = square(e) ? FACE : LIP,
        u1 = e.depth + r;
    const s = Math.min(1, Math.max(0, (u - u0) / (u1 - u0)));
    const t = Math.min(1, Math.max(0, (v + vo) / (2 * vo)));
    let ground = (u, v) => {
        const [x, y] = at(e, u, v);
        return height(x, y) - e.floor;
    };
    const along = s => u0 + s * (u1 - u0),
        across = t => -vo + t * 2 * vo;
    // (a barrow's roof is the mound over it: its front at the mound's height beside it, not a thicker lip)
    const thicker = e.kind === 'barrow' ? 0 : Math.max(0, CAVE_HEIGHT - e.height);
    const mound = t => (1 - t) * ground(u0, -(vr + READ_OUT)) + t * ground(u0, vr + READ_OUT);
    const front = t =>
        e.kind === 'gate'
            ? facadeTop(e)
            : e.kind === 'barrow'
              ? Math.max(under(e, u0, across(t)) + THICK, mound(t))
              : e.kind === 'sinkhole' || e.kind === 'stairwell'
                ? Math.max(e.rise, under(e, u0, across(t)) + 0.3)
                : under(e, u0, across(t)) + THICK + thicker;
    const back = t => ground(e.depth + READ_OUT, across(t));
    const left = s => ground(along(s), -(vr + READ_OUT));
    const right = s => ground(along(s), vr + READ_OUT);
    const p00 = (front(0) + left(0)) / 2,
        p01 = (front(1) + right(0)) / 2;
    const p10 = (back(0) + left(1)) / 2,
        p11 = (back(1) + right(1)) / 2;
    const coons =
        (1 - s) * front(t) +
        s * back(t) +
        (1 - t) * left(s) +
        t * right(s) -
        ((1 - s) * (1 - t) * p00 + (1 - s) * t * p01 + s * (1 - t) * p10 + s * t * p11);
    const rock = under(e, Math.min(u, e.depth), v) + THICK,
        blended = Math.max(coons, rock);
    if (r === 0) return blended;
    // (under the ground by the time it is a little past the rock, so the two never draw in the same place; and never over both the
    // ground there and where it ends: a blend across a hill higher on one side stood over the low side's ground, while over a cut the
    // hill where it ends is the higher, so it still covers the cut)
    const out = Math.min(1, Math.max(0, Math.max(u - e.depth, Math.abs(v) - vr) / r)),
        w = Math.min(1, 4 * out);
    const end = ground(u > e.depth ? u1 : u, Math.abs(v) > vr ? Math.sign(v) * vo : v),
        cap = Math.min(blended, Math.max(ground(u, v), end)),
        roof = blended + (cap - blended) * w,
        cliff = hill(e, height);
    if (!cliff) return roof - SINK * w;
    // (a cliff's own face and top: the blend bulged over the bed of a stream on it, and stood out of the face half way down)
    // (or the face as the carve swelled it forward beside the notch, where that is higher, and over the notch the face swelled
    // either side of it blended across: the roof sat back behind it, a step down each side)
    // (beside the notch, read a little further in, so standing that much out from the face: a few centimetres over it, two grids'
    // triangles crossed and the ground's came through in slivers. Back behind it at its edges; over the notch, where there is no
    // face to stand out from, as it was: there it stood out past the lip, a crack behind. Nor at the lip, whose rock's front
    // stands up to it: it stood as a flat panel over the face)
    const B = e.width / 2 + WALL + 0.3,
        push = standOut(e, u, v, out),
        ground0 = ground;
    ground = (uu, vv) => ground0(uu + push, vv);
    const swelled =
            e.kind === 'waterfall'
                ? -Infinity
                : Math.abs(v) >= B
                  ? ground(u, v)
                  : ground(u, -B) + (ground(u, B) - ground(u, -B)) * smoothstep(-B, B, v),
        // (not the ground itself across the notch's walls: where the swell overtook it, a crease ran up from the arch)
        face = Math.max(cliff.ground(u + push, v), e.kind === 'waterfall' || Math.abs(v) >= B ? ground(u, v) : -Infinity, swelled),
        own = Math.max(face, rock) * (1 - w) + face * w;
    // (behind a fall, under the ground at its edges as before: the water runs over its top)
    if (e.kind === 'waterfall') return roof + (own - roof) * cliff.cliff - SINK * w;
    // (its last quarter out going under the ground, whose faces came through it in patches; there the two are painted and lit alike)
    const lift = out < 0.75 ? OVER_CUT + ((ON_CLIFF - OVER_CUT) * out) / 0.75 : ON_CLIFF - ((ON_CLIFF + SINK) * (out - 0.75)) / 0.25;
    const z = roof + (own - roof) * cliff.cliff + cliff.cliff * lift - SINK * (1 - cliff.cliff) * w;
    // (and past its rock's ends, whose front closes it, its front edge down under the ground: it hung over it, a line seen from
    // below)
    const l = lip(e, v),
        down = smoothstep(vr, vr + 0.4, Math.abs(v)) * (1 - smoothstep(l, l + 0.6, u));
    return z + (ground0(u, v) - SINK - z) * down;
}

/** How far further in a cliff cave's roof at (u, v) reads the face, `out` (0 to 1) of the way to its edge: so standing that far
 *  out from it (top). */
const standOut = (e, u, v, out) =>
    e.kind === 'waterfall'
        ? 0
        : STAND_OUT *
          (1 - 2 * smoothstep(0.5, 1, out)) *
          smoothstep(e.width / 2 + 0.3, e.width / 2 + 0.7, Math.abs(v)) *
          smoothstep(lip(e, v), lip(e, v) + 0.5, u);

/** The top of an entrance's hood at area point (x, y), the highest where hoods overlap, or null where none is: rock falling
 *  water runs over, so a fall drawn over a cave lands before its mouth, not inside it (landscaper's `hood_top`). `height`: the
 *  ground. */
export function hoodTop(entrances, x, y, height) {
    let best = null;
    for (const e of entrances ?? []) {
        const [u, v] = local(e, x, y),
            r = reachOf(e, height);
        if (u > e.depth + r || Math.abs(v) > e.width / 2 + side(e) + r || u < lip(e, v)) continue;
        const z = e.floor + top(e, u, v, height);
        // (past its rock it is the roof only over the cut's slanting edge, which it covers)
        if ((u > e.depth || Math.abs(v) > e.width / 2 + side(e)) && z <= height(x, y)) continue;
        if (best === null || z > best) best = z;
    }
    return best;
}

/** The floor of the entrance whose rock, over its mouth or raised beside it, (x, y) is on, or null: what a fall thrown off the
 *  edge above clears (landscaper's `mouth_floor`). */
export function mouthFloor(entrances, x, y) {
    let best = null;
    for (const e of entrances ?? []) {
        const [u, v] = local(e, x, y);
        if (u < -2 || u > e.depth || Math.abs(v) > e.width / 2 + 2) continue;
        if (best === null || e.floor > best) best = e.floor;
    }
    return best;
}

/** Whether (x, y), its ground at `z`, is the ground before or beside a cave behind falling water, not the rock over it: cut dry, in the way of the fall it is behind, which
 *  lands on it as on the pool it was (landscaper's `fall_lands`). */
export const fallLands = (entrances, x, y, z) =>
    entrances.some(e => {
        if ((e.closure ?? KINDS[e.kind]?.closure) !== 'water' || z > e.floor + 1) return false;
        const [u, v] = local(e, x, y);
        return u >= -4 && u <= e.depth + WALL && Math.abs(v) <= e.width / 2 + 4;
    });

/** The scenery's triangles in area metres: { top, rock, back, parts: { part: triangles } }, each a flat
 *  array of x, y, z (three a triangle), as landscaper builds them. */
export function scenery(e, height) {
    e = full(e);
    const nu = Math.ceil((e.depth - LIP) / 0.5),
        nv = Math.ceil((e.width + 2 * side(e)) / 0.5);
    const vr = e.width / 2 + side(e),
        hw = e.width / 2;
    const world = (u, v, z) => {
        const [x, y] = at(e, u, v);
        return [x, y, e.floor + z];
    };
    // Its columns across, with two a hair either side of its middle: a roof drawn as the ground reads each side's ground on its
    // own side (roofGround), so the two meet in a line there, not across a triangle's width.
    const cols = Array.from({ length: nv + 1 }, (_, j) => -vr + (j * 2 * vr) / nv).filter(v => Math.abs(v) > MIDDLE);
    cols.splice(
        cols.findIndex(v => v > 0),
        0,
        -MIDDLE,
        MIDDLE,
    );
    const nc = cols.length - 1;
    const uvAt = (i, j) => {
        const v = cols[j],
            l = lip(e, v);
        return [l + (i * (e.depth - l)) / nu, v];
    };
    const out = { top: [], rock: [], back: [], parts: {} };
    const quad = (list, q) => list.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    for (let i = 0; i < nu; i++) {
        for (let j = 0; j < nc; j++) {
            const c = [uvAt(i, j), uvAt(i + 1, j), uvAt(i + 1, j + 1), uvAt(i, j + 1)];
            quad(
                out.rock,
                c.map(([u, v]) => world(u, v, under(e, u, v))),
            );
        }
    }
    // The top: the rock's grid, and rows and columns on past its sides and back out to the hill (`reachOf`).
    const r = reachOf(e, height),
        nr = Math.ceil(r / 0.5);
    const topAt = (i, j) => {
        const v = j < nr ? -vr - r + (j * r) / nr : j > nr + nc ? vr + ((j - nr - nc) * r) / nr : cols[j - nr],
            l = lip(e, v);
        return [i <= nu ? l + (i * (e.depth - l)) / nu : e.depth + ((i - nu) * r) / nr, v];
    };
    for (let i = 0; i < nu + nr; i++) {
        for (let j = 0; j < nc + 2 * nr; j++) {
            const c = [topAt(i, j), topAt(i + 1, j), topAt(i + 1, j + 1), topAt(i, j + 1)];
            quad(
                out.top,
                c.map(([u, v]) => world(u, v, top(e, u, v, height))),
            );
        }
    }
    for (let j = 0; j < nc; j++) {
        const [u0, v0] = uvAt(0, j),
            [u1, v1] = uvAt(0, j + 1);
        quad(out.rock, [
            world(u0, v0, under(e, u0, v0)),
            world(u1, v1, under(e, u1, v1)),
            world(u1, v1, top(e, u1, v1, height)),
            world(u0, v0, top(e, u0, v0, height)),
        ]);
    }
    // Its two ends, from its underside up to the top: where its lip stands out past the face, the notch showed through as a crack
    // seen from the side.
    for (let i = 0; i < nu; i++)
        for (const j of [0, nc]) {
            const [u0, v0] = uvAt(i, j),
                [u1, v1] = uvAt(i + 1, j),
                q = [
                    world(u0, v0, under(e, u0, v0)),
                    world(u1, v1, under(e, u1, v1)),
                    world(u1, v1, top(e, u1, v1, height)),
                    world(u0, v0, top(e, u0, v0, height)),
                ];
            quad(out.rock, j ? q : [q[1], q[0], q[3], q[2]]);
        }
    const ub = e.depth - 0.05;
    for (let j = 0; j < nv; j++) {
        const v0 = -hw + (j * e.width) / nv,
            v1 = -hw + ((j + 1) * e.width) / nv;
        quad(out.back, [world(ub, v0, -0.1), world(ub, v1, -0.1), world(ub, v1, under(e, ub, v1)), world(ub, v0, under(e, ub, v0))]);
    }
    frame(e, out, height);
    return out;
}

/** How many steps an entrance's flight has. */
export const stepCount = e => Math.max(1, Math.round(e.rise / STEP_RISE));

/** The built frame of entrance `e` (its options filled in) into `out`: as landscaper's entrance.rs `frame`. */
function frame(e, out, height) {
    const hw = e.width / 2,
        h = e.height;
    const part = name => {
        out.parts[name] ??= [];
        return out.parts[name];
    };
    const world = (u, v, z) => [...at(e, u, v), e.floor + z];
    const quad = (list, q) => list.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    const cuboid = (list, [u0, v0, z0], [u1, v1, z1]) => {
        const w = world;
        quad(list, [w(u0, v0, z1), w(u1, v0, z1), w(u1, v1, z1), w(u0, v1, z1)]);
        quad(list, [w(u0, v0, z0), w(u0, v1, z0), w(u0, v1, z1), w(u0, v0, z1)]);
        quad(list, [w(u1, v0, z0), w(u1, v1, z0), w(u1, v1, z1), w(u1, v0, z1)]);
        quad(list, [w(u0, v0, z0), w(u1, v0, z0), w(u1, v0, z1), w(u0, v0, z1)]);
        quad(list, [w(u0, v1, z0), w(u1, v1, z0), w(u1, v1, z1), w(u0, v1, z1)]);
    };
    const across = (list, u, [v0, v1], [z0, z1]) => quad(list, [world(u, v0, z0), world(u, v1, z0), world(u, v1, z1), world(u, v0, z1)]);
    const along = (list, v, [u0, u1], z) => {
        const n = Math.max(1, Math.ceil((u1 - u0) / 0.6));
        for (let i = 0; i < n; i++) {
            const ua = u0 + ((u1 - u0) * i) / n,
                ub = u0 + ((u1 - u0) * (i + 1)) / n;
            const [a0, a1] = z(ua),
                [b0, b1] = z(ub);
            quad(list, [world(ua, v, a0), world(ub, v, b0), world(ub, v, b1), world(ua, v, a1)]);
        }
    };
    if (square(e)) for (const s of [-1, 1]) along(out.rock, s * hw, [FACE, e.depth], () => [-0.1, h]);
    if (e.kind === 'gate') {
        const fw = hw + 4.0,
            top = facadeTop(e) + 0.6;
        const face = part('face');
        across(face, FACE, [hw, fw], [-0.4, top]);
        across(face, FACE, [-fw, -hw], [-0.4, top]);
        across(face, FACE, [-hw, hw], [h, top]);
        cuboid(face, [FACE, -fw, top - 0.4], [FACE + 1.4, fw, top]);
        for (const s of [-1, 1]) along(face, s * fw, [FACE, FACE + 1.4], () => [-0.4, top]);
        cuboid(part('lintel'), [FACE - 0.35, -fw - 0.2, top - 0.3], [FACE + 0.1, fw + 0.2, top + 0.1]);
        // Wing walls past its ends, blocks stepping down with the hill behind them to where it is down to the floor, so the
        // hill's slanted rock shows nowhere beside the face (entrance.rs the same).
        const ground = (u, v) => height(...at(e, u, v)) - e.floor,
            cap = top - 0.4;
        for (const s of [-1, 1]) {
            for (let k = 0; k < WING_BLOCKS; k++) {
                const va = s * (fw + k * WING_BLOCK),
                    vb = s * (fw + (k + 1) * WING_BLOCK);
                const hill = ground(FACE + 1, (va + vb) / 2);
                if (hill < 0.3) continue;
                cuboid(face, [FACE, Math.min(va, vb), -0.4], [FACE + 1.4, Math.max(va, vb), Math.min(hill + 0.5, cap)]);
            }
        }
    }
    if (e.dressing.includes('pillars') || e.kind === 'gate') {
        const u0 = FACE - 0.9,
            u1 = FACE - 0.1;
        for (const s of [-1, 1]) {
            const va = s * (hw + 0.25),
                vb = s * (hw + 1.05);
            const v0 = Math.min(va, vb),
                v1 = Math.max(va, vb);
            cuboid(part('pillars'), [u0 - 0.1, v0 - 0.1, -0.3], [u1 + 0.1, v1 + 0.1, 0.35]);
            cuboid(part('pillars'), [u0, v0, 0.35], [u1, v1, h - 0.3]);
            cuboid(part('pillars'), [u0 - 0.1, v0 - 0.1, h - 0.3], [u1 + 0.1, v1 + 0.1, h]);
        }
        cuboid(part('lintel'), [u0 - 0.15, -(hw + 1.35), h], [u1 + 0.1, hw + 1.35, h + 0.8]);
    }
    if (e.closure === 'vines') {
        const mouth = square(e) ? FACE : LIP,
            n = Math.ceil(e.width / 0.22),
            vines = part('vines');
        for (let k = 0; k < n; k++) {
            const v = -hw + (e.width * (k + 0.5)) / n;
            const top = under(e, mouth + 0.2, v) + 0.1;
            const len = top * (0.45 + 0.5 * (0.5 + 0.5 * dm.sin(k * 2.17 + seed(e))));
            const u = mouth + 0.15 + 0.12 * dm.sin(k * 1.3);
            for (const [a, b] of [
                [-0.13, 0.13],
                [0.13, -0.13],
            ]) {
                const [x0, y0] = at(e, u, v + a),
                    [x1, y1] = at(e, u, v + b);
                const q = [
                    [x0, y0, e.floor + top - len],
                    [x1, y1, e.floor + top - len],
                    [x1, y1, e.floor + top],
                    [x0, y0, e.floor + top],
                ];
                vines.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
            }
        }
    }
    if (e.kind === 'adit') {
        const t = 0.26;
        for (const u of [FACE + 0.05, e.depth * 0.5]) {
            for (const s of [-1, 1]) {
                const v = s * (hw - t / 2);
                cuboid(part('timbers'), [u, v - t / 2, -0.05], [u + t, v + t / 2, h - t]);
            }
            cuboid(part('timbers'), [u - 0.05, -(hw + 0.15), h - t], [u + t + 0.05, hw + 0.15, h]);
        }
    }
    if (e.dressing.includes('rails')) {
        const u0 = APRON - 1,
            u1 = e.depth - 0.2;
        for (let u = u0; u < u1; u += 0.6) cuboid(part('rails'), [u, -0.65, -0.02], [u + 0.18, 0.65, 0.06]);
        for (const s of [-1, 1]) cuboid(part('rails'), [u0, s * 0.45 - 0.04, 0.06], [u1, s * 0.45 + 0.04, 0.14]);
    }
    if (e.kind === 'barrow') {
        for (const s of [-1, 1]) {
            const va = s * hw,
                vb = s * (hw + 0.55);
            cuboid(part('slabs'), [FACE - 0.35, Math.min(va, vb), -0.3], [FACE + 0.35, Math.max(va, vb), h]);
        }
        cuboid(part('slabs'), [FACE - 0.5, -(hw + 0.85), h], [FACE + 0.5, hw + 0.85, h + 0.55]);
    }
    if (e.approach === 'steps') {
        const n = stepCount(e),
            r = e.rise / n,
            vw = hw + 0.4;
        cuboid(part('steps'), [APRON, -vw, -e.rise - 0.3], [FACE - 0.05, vw, 0.02]);
        for (let k = 1; k < n; k++) {
            const u1 = APRON - (k - 1) * STEP_TREAD;
            cuboid(part('steps'), [u1 - STEP_TREAD, -vw, -e.rise - 0.3], [u1, vw, 0.02 - k * r]);
        }
    } else if (e.approach === 'down') {
        const n = stepCount(e),
            r = e.rise / n,
            len = n * STAIR_TREAD,
            start = APRON - len;
        for (let k = 0; k < n; k++) {
            const u0 = start + k * STAIR_TREAD;
            cuboid(part('steps'), [u0, -hw - 0.05, -0.4], [u0 + STAIR_TREAD, hw + 0.05, e.rise - (k + 1) * r + 0.02]);
        }
        const wall = hw + 0.3,
            top = e.rise + 0.15;
        for (const s of [-1, 1]) {
            along(part('walls'), s * wall, [start, FACE], u => [Math.min(e.rise, Math.max(0, (e.rise * (APRON - u)) / len)) - 0.7, top]);
            // (and its outer side, over the ground cut a sample past it)
            along(part('walls'), s * (wall + 0.55), [start, FACE], u => [
                Math.min(e.rise, Math.max(0, (e.rise * (APRON - u)) / len)) - 0.7,
                top,
            ]);
            const va = s * (wall - 0.1),
                vb = s * (wall + 0.55);
            cuboid(part('walls'), [start, Math.min(va, vb), top], [FACE + 0.3, Math.max(va, vb), top + 0.18]);
        }
        cuboid(part('walls'), [FACE - 0.1, -(wall + 0.55), top], [FACE + 0.3, wall + 0.55, top + 0.18]);
        across(part('walls'), FACE, [-(wall + 0.45), -hw], [-0.4, top]);
        across(part('walls'), FACE, [hw, wall + 0.45], [-0.4, top]);
        across(part('walls'), FACE, [-hw, hw], [h, top]);
        // The copings carried on round the room's roof, and the roof stone (bare, it read as a dark slab over the door): within
        // the walls' line, so the ground beside stays as it is (entrance.rs the same).
        const back = e.depth + 0.3;
        for (const s of [-1, 1]) {
            const va = s * (wall - 0.1),
                vb = s * (wall + 0.55);
            cuboid(part('walls'), [FACE + 0.3, Math.min(va, vb), e.rise - 0.3], [back, Math.max(va, vb), top + 0.18]);
        }
        cuboid(part('walls'), [back - 0.65, -(wall + 0.55), e.rise - 0.3], [back, wall + 0.55, top + 0.18]);
        cuboid(part('walls'), [FACE + 0.3, -(wall - 0.1), e.rise - 0.3], [back - 0.65, wall - 0.1, top + 0.08]);
        // (a stock door is about 3 m tall: over a shallower stair its top came through the roof, so a stone head over it)
        if (DOOR_CLOSURES.includes(e.closure) && DOOR_TOP + 0.15 > top + 0.18) {
            cuboid(part('walls'), [FACE - 0.1, -(wall + 0.55), e.rise - 0.3], [FACE + 0.75, wall + 0.55, DOOR_TOP + 0.15]);
        }
    }
    if (e.closure === 'water') {
        // The rock lip the water pours over: a ragged ledge of blocks across it, their tops 5 cm under its brink (entrance.rs
        // `water_lip`).
        const { hw: sw, n, u, t } = spill(e, height),
            sd = seed(e);
        for (let j = 0; j < n; j++) {
            const v0 = -sw + (2 * sw * j) / n,
                v1 = -sw + (2 * sw * (j + 1)) / n;
            // (its top sloping with the water's from side to side, not stepped; its front and its depth ragged)
            const za = spillAt(e, t, sw, n, j) - 0.05,
                zb = spillAt(e, t, sw, n, j + 1) - 0.05,
                u0 = u + 0.1 + 0.12 * dm.sin(2.7 * j + sd),
                d = 0.55 + 0.25 * Math.abs(dm.sin(1.9 * j + 2 * sd)),
                ub = LIP + 0.4;
            quad(out.rock, [world(u0, v0, za), world(ub, v0, za), world(ub, v1, zb), world(u0, v1, zb)]);
            quad(out.rock, [world(u0, v0, za - d), world(u0, v1, zb - d), world(u0, v1, zb), world(u0, v0, za)]);
            quad(out.rock, [world(u0, v0, za - d), world(ub, v0, za - d), world(ub, v1, zb - d), world(u0, v1, zb - d)]);
            quad(out.rock, [world(u0, v0, za - d), world(ub, v0, za - d), world(ub, v0, za), world(u0, v0, za)]);
            quad(out.rock, [world(u0, v1, zb - d), world(ub, v1, zb - d), world(ub, v1, zb), world(u0, v1, zb)]);
        }
    }
}

/** The stock models standing round entrance `e`: [{ model, x, y, z, bearing, scale, solid }] in area metres, as landscaper bakes
 *  them (entrance.rs `dressing`). */
export function dressing(e) {
    e = full(e);
    const hw = e.width / 2,
        out = [];
    const p = (model, u, v, z, turn, scale, solid) => out.push({ model, u, v, z, turn, scale, solid });
    const mouth = square(e) ? FACE : LIP;
    if (e.closure === 'rubble') {
        const s = Math.min(2, Math.max(0.5, e.width / 4));
        p('plc_c05', 0.3, hw * 0.7, -0.3, 0.3, s * 0.8, true);
        p('plc_c05', 0.1, -hw * 0.72, -0.3, 2.1, s * 0.7, true);
        p('plc_l02', 0.8, hw * 0.2, -0.05, 1.2, s * 1.2, false);
        p('plc_l02', -0.2, -hw * 0.35, -0.05, 4, s, false);
        p('plc_rock01', -0.6, hw * 0.45, 0, 0.7, 1, false);
        p('plc_rock03', -0.4, -hw * 0.15, 0, 2.5, 1, false);
    }
    for (const d of e.dressing) {
        if (d === 'statues')
            for (const [s, m] of [
                [1, 'plc_l09'],
                [-1, 'plc_l10'],
            ])
                p(m, APRON + 0.25, s * (hw + 1.8), 0, 0, 1, true);
        else if (d === 'runes')
            for (const [s, m] of [
                [1, 'plc_x0_rs1'],
                [-1, 'plc_x0_rs2'],
            ])
                p(m, mouth - 1.2, s * (hw + 1), 0, 0, 1, true);
        else if (d === 'stones') for (const s of [1, -1]) p('plc_c05', mouth - 2.5, s * (hw + 1.4), -0.2, s * 0.4, 0.9, true);
        else if (d === 'skulls') p('plc_k05', mouth + 0.6, hw - 0.5, 0, 0.5, 1, false);
        else if (d === 'cobwebs')
            for (const s of [-1, 1]) {
                const v = s * (hw - 0.4);
                p('px2_g02', mouth + 0.4, v, under(e, mouth + 0.4, v) - 0.9, 0, 1, false);
            }
        else if (d === 'moss')
            for (const [u, s] of [
                [1, 1],
                [2.2, -1],
                [0.2, -1],
            ])
                p('plc_x0_mss', u, s * (hw - 0.3), 0, u, 1, false);
        else if (d === 'spoil') {
            p('plc_rock03', APRON - 1.5, hw + 1.6, -0.1, 0.7, 1.8, true);
            p('plc_rock01', APRON - 0.6, hw + 1.2, 0, 0.2, 1.3, false);
            p('plc_rock03', APRON - 0.9, -(hw + 1.3), 0, 1.3, 1, false);
        } else if (d === 'rope') {
            // (down the pit's wall beside the mouth, where it is deepest: the 6 m rope from the floor to the rim, 0.3 m in from it)
            let v = 2 * sinkRadius(e);
            while (v > 0 && pitRim(e, APRON, v) < 0.3) v -= 0.05;
            p('px2_d03', APRON, v, 0, 0, Math.max(0.3, (e.rise || 4) / 6), false);
        }
    }
    const ground = u =>
        e.approach === 'steps' && u < APRON
            ? -e.rise
            : e.approach === 'down' && u < APRON
              ? e.rise
              : e.approach === 'spiral' && u < APRON
                ? e.rise
                : 0;
    return out.map(q => {
        const [x, y] = at(e, q.u, q.v);
        return {
            model: q.model,
            x,
            y,
            z: e.floor + q.z + (q.z === 0 ? ground(q.u) : 0),
            // (over the ground where it stands, which the view stands it on: the ground beside a ramp is lower than the floor)
            dz: q.z,
            bearing: e.dir + Math.PI + q.turn,
            scale: q.scale,
            solid: q.solid,
        };
    });
}

/** The rock that suits a slope painted `category` (texture library
 *  categories), if the library has it: its own rock on rock, mossy rock
 *  by grass and flowers, canyon rock by earth and sand, winter rock in snow. */
export function rockFor(category, groundId, has) {
    const pick = {
        Rock: groundId,
        Grass: 'swampRock',
        'Flowers & leaves': 'swampRock',
        Earth: 'canyonRock',
        Sand: 'canyonRock',
        Snow: 'winterRock',
    }[category];
    return [pick, 'rockCliff', 'rock'].find(id => id && has(id)) ?? null;
}

/**
 * A new entrance of kind `o.kind` at the area point `p` (metres), facing `dir` into the slope: its size, options and floor as
 * the Entrance tool makes it (not yet carved: `entranceAdd` does that). `o`: { kind, size (a cave's: CAVE_SIZES), width (the
 * brush's, for kinds with no width of their own), closure, approach, dressing } (each left out: the kind's). A sinkhole's `p` is
 * its pit's middle; the mouth is in the pit's wall, `dir` from it. Returns the entrance and how far it moved to sit in one tile.
 */
export function plan(area, p, dir, o = {}) {
    const kind = KINDS[o.kind] ? o.kind : 'cave',
        d = KINDS[kind];
    const size = CAVE_SIZES[o.size];
    const natural = !SQUARE.has(kind);
    const given = [o.width, o.height, o.depth].every(v => Number.isFinite(v) && v > 0);
    const [width, height, depth] = given
        ? [o.width, o.height, o.depth]
        : natural && size
          ? size
          : [Math.min(8, Math.max(natural ? 2.5 : 1.6, d.width ?? o.width ?? 4)), d.height, d.depth];
    const e = {
        x: p.x,
        y: p.y,
        dir,
        width,
        depth,
        floor: 0,
        kind,
        height,
        closure: CLOSURES.includes(o.closure) ? o.closure : d.closure,
        approach: APPROACHES.includes(o.approach) ? o.approach : d.approach,
        dressing: Array.isArray(o.dressing) ? o.dressing.filter(x => DRESSING.includes(x)) : [...d.dressing],
    };
    if (e.approach === 'spiral') {
        // (the mouth in the pit's wall; the pit's floor its depth under the ground)
        [e.x, e.y] = at(e, sinkRadius(e), 0);
    }
    // (a stair down's rise first: its flight is fitted in the tile with it; a sinkhole's sets how far out its way down starts)
    if (e.approach === 'down') e.rise = Math.ceil((e.height + 0.6) / STEP_RISE - 1e-6) * STEP_RISE;
    if (e.approach === 'spiral') e.rise = Math.max(3, e.height + 1.1);
    // A mouth cut into a wall: at the wall's foot (in a cliff set back into its face, setBack), its floor the ground there, never
    // moved further into the wall or out of it to fit a tile; slid along the wall a metre at most to keep the cave in one tile, else made shallower (to 2 m), else refused (with
    // where along the wall it fits). (in the wall's tile, the game routes to the door when only the cave fits: its approach may
    // cross the edge)
    const wall = o.fixed || e.approach !== 'level' ? null : wallFoot(area, e);
    let moved = 0,
        refused = null;
    if (wall) {
        const asked = e.depth;
        let slid = slide(area, e, SLIDE);
        // (a cave across a tile's edge along its way is reached, but the game's search through its mouth to the edge can cost
        // several times its limit: shallower, it stays in one tile)
        for (let d = e.depth - SHALLOWER; !slid && d >= RANGES.depth[0] - 1e-6; d -= SHALLOWER)
            slid = slide(area, { ...e, depth: d }, SLIDE);
        if (slid) {
            moved = dm.hypot(slid.x - p.x, slid.y - p.y);
            Object.assign(e, slid.e);
            e.floor = slid.foot.z;
            if (slid.foot.level !== null && (kind === 'waterfall' || kind === 'seacave')) e.floor = slid.foot.level + 0.2;
            return { entrance: e, moved, refused, asked: e.depth < asked - 1e-6 ? asked : null };
        }
        const [x, y] = at(e, wall.u + setBack(area, e, wall), 0);
        refused = { x, y, fits: fitsAlong(area, { ...e, depth: RANGES.depth[0] }) };
        [e.x, e.y] = [x, y];
        e.floor = wall.z;
        return { entrance: e, moved, refused };
    }
    if (!o.fixed) moved = fitInTile(e, 10, area.sizeX, area.sizeY);
    const ground = area.heightAt(e.x, e.y);
    e.floor = ground;
    if (e.approach === 'steps') {
        // The floor over the ground before it, the steps' rise: 3 to 10 steps.
        const below = area.heightAt(...at(e, APRON - 2.4, 0));
        e.rise = Math.min(3, Math.max(0.9, Math.round((ground - below) / STEP_RISE) * STEP_RISE));
        e.floor = below + e.rise;
    } else if (e.approach === 'down') {
        // Under the ground at the stair's head, by its height and a roof.
        e.floor = area.heightAt(...at(e, APRON - (e.rise / STEP_RISE) * STAIR_TREAD - 0.5, 0)) - e.rise;
    } else if (e.approach === 'spiral') {
        e.floor = area.heightAt(...at(e, -sinkRadius(e), 0)) - e.rise;
    }
    if (kind === 'seacave') {
        // At the water's edge: the floor 0.2 m over the highest water under the mouth.
        const levels = (area.water ?? []).map(w => w.level).filter(l => Number.isFinite(l) && l <= ground + 0.5 && l > ground - 4);
        if (levels.length) e.floor = Math.max(...levels) + 0.2;
    }
    return { entrance: e, moved, refused };
}

/** The direction from `p` to the nearest wall (ground a metre or more over the floor there) within 5 m, or null. */
export function nearestWall(area, p) {
    const floor = area.heightAt(p.x, p.y);
    let best = null,
        bestD = Infinity;
    for (let k = 0; k < 32; k++) {
        const a = (k * Math.PI) / 16;
        for (let d = 0.3; d <= 5; d += 0.3) {
            if (area.heightAt(p.x + dm.cos(a) * d, p.y + dm.sin(a) * d) > floor + 1) {
                if (d < bestD) {
                    bestD = d;
                    best = a;
                }
                break;
            }
        }
    }
    return best;
}

/** The way an entrance put at `p` (metres) faces by itself, into the ground's rise there (in a cave, into the nearest wall), or
 *  null where nothing says: on flat ground, and for one that goes down anywhere (`approach`). */
export function facing(area, p, approach) {
    const wall = area.enclosed() ? nearestWall(area, p) : null;
    if (wall !== null) return wall;
    const gx = area.heightAt(p.x + 1, p.y) - area.heightAt(p.x - 1, p.y);
    const gy = area.heightAt(p.x, p.y + 1) - area.heightAt(p.x, p.y - 1);
    return dm.hypot(gx, gy) > 0.1 && approach !== 'spiral' && approach !== 'down' ? dm.atan2(gy, gx) : null;
}

/** Entrance `e` as `f` makes it ({ kind, width, height, depth, closure, approach, dressing, textures?, surface?, rock? }), for
 *  `entranceSet`: its place, link and door kept, and its rock unless `f.rock` names another; a change of approach finds its
 *  rise again where it stands. */
export function reshaped(area, e, f) {
    const was = options(e);
    const { kind, width, height, depth, closure, approach, dressing } = f;
    const next = { ...e, kind, width, height, depth, closure, approach, dressing };
    if (f.textures) next.textures = f.textures;
    else delete next.textures;
    if (Number.isInteger(f.surface)) next.surface = f.surface;
    else delete next.surface;
    if (f.rock) next.rock = f.rock;
    if (f.approach !== was.approach || f.height !== was.height) {
        const { entrance: p } = plan(area, { x: e.x, y: e.y }, e.dir, { ...f, fixed: true });
        next.floor = f.approach === 'level' ? Math.max(e.floor, p.floor) : p.floor;
        if (p.rise !== undefined) next.rise = p.rise;
        else delete next.rise;
    }
    delete next.was;
    delete next.cut;
    return next;
}

/** Ground steeper than this (rise a metre) is a wall an entrance is cut into. */
const WALL_SLOPE = 1;
/** How far in from a click before a wall its foot is looked for, and out from a click on it (m), in steps of FOOT_STEP. */
const FOOT_IN = 6,
    FOOT_OUT = 10,
    FOOT_STEP = 0.125;
/** How far (m) at most a mouth slides along its wall to keep its cave in one tile. */
export const SLIDE = 1;
/** The step (m) a cave that fits no tile at its depth is made shallower by, to the least depth. */
const SHALLOWER = 0.25;

/** The water's surface at area point (x, y), or null where it is dry. */
function waterAt(area, x, y) {
    const l = area.surfaceLevel;
    if (!l) return null;
    const i = Math.round(x / SPACING),
        j = Math.round(y / SPACING);
    if (i < 0 || j < 0 || i >= area.nx || j >= area.ny) return null;
    const w = l[j * area.nx + i];
    return Number.isNaN(w) || w <= area.heights[j * area.nx + i] ? null : w;
}

/**
 * The foot of the wall entrance `e` faces into, along its way from its mouth: `{ u, z, level }` (the ground's height at it, and
 * the water's within a metre before it, else null), or null where no wall stands within FOOT_IN m. From a click on the wall, out
 * down it to where it stops (or to the water's edge); from a click before it, in to where it starts.
 */
export function wallFoot(area, e) {
    const g = u => area.heightAt(...at(e, u, 0)),
        steep = u => (g(u + 0.3) - g(u - 0.3)) / 0.6 > WALL_SLOPE,
        wet = u => waterAt(area, ...at(e, u, 0)) !== null,
        inside = u => {
            const [x, y] = at(e, u, 0);
            return x >= 0 && y >= 0 && x <= area.sizeX && y <= area.sizeY;
        };
    let u = 0;
    if (!steep(0)) {
        while (u < FOOT_IN && !steep(u)) u += FOOT_STEP;
        if (u >= FOOT_IN) return null;
    }
    while (u > -FOOT_OUT && steep(u) && !wet(u - FOOT_STEP) && inside(u - FOOT_STEP)) u -= FOOT_STEP;
    // (from where it stops, in to where the wall has risen 0.3 m over it: its foot)
    const z = g(u);
    while (u < FOOT_IN && g(u + FOOT_STEP) <= z + 0.3) u += FOOT_STEP;
    let level = null;
    for (let d = 0; d <= 1 && level === null; d += FOOT_STEP) level = waterAt(area, ...at(e, u - d, 0));
    return { u, z, level };
}

/** Whether entrance `e`'s cave, its mouth to its back wall and its sides, lies in one 10 m tile of an area `sizeX` by `sizeY`. */
export function caveFits(e, sizeX = Infinity, sizeY = sizeX, tile = 10) {
    const half = e.width / 2 + 0.3,
        margin = 0.4;
    const c = [
        [-0.1, -half],
        [-0.1, half],
        [e.depth + 0.3, -half],
        [e.depth + 0.3, half],
    ].map(([u, v]) => at(e, u, v));
    const fits = (lo, hi, size) => {
        if (lo - margin < 0 || hi + margin > size) return false;
        return hi + margin <= (Math.floor((lo - margin) / tile) + 1) * tile;
    };
    return (
        fits(Math.min(...c.map(p => p[0])), Math.max(...c.map(p => p[0])), sizeX) &&
        fits(Math.min(...c.map(p => p[1])), Math.max(...c.map(p => p[1])), sizeY)
    );
}

/** Entrance `e` from its click slid `s` m along its wall (to its left, facing it) and set at the wall's foot there: `{ e, foot }`,
 *  or null with no wall there. */
function along(area, e, s) {
    const c = dm.cos(e.dir),
        sn = dm.sin(e.dir);
    const moved = { ...e, x: e.x - sn * s, y: e.y + c * s };
    const foot = wallFoot(area, moved);
    if (!foot) return null;
    // (in a cliff, set back into the face, its floor the foot's)
    [moved.x, moved.y] = at(moved, foot.u + setBack(area, moved, foot), 0);
    return { e: moved, foot };
}

/** How far past the foot `foot` of its wall entrance `e`'s opening is set back into a cliff's face: to where its rock stands over
 *  the roof, a short cut in to it (at the foot the roof's front stood out of the face). */
function setBack(area, e, foot) {
    const back = swellOf(area, { ...e, floor: foot.z }, roofOf(e), area.heights, foot.u);
    return back === null ? 0 : Math.max(0, back - SET_BACK);
}

/** The least slide along its wall (at most `most` m) at whose foot entrance `e`'s cave fits in one tile: `{ e, foot, x, y }`, or
 *  null. */
function slide(area, e, most) {
    for (let k = 0; k <= Math.round(most / 0.05); k++)
        for (const s of k ? [k * 0.05, -k * 0.05] : [0]) {
            const r = along(area, e, s);
            if (r && caveFits(r.e, area.sizeX, area.sizeY)) return { ...r, x: r.e.x, y: r.e.y };
        }
    return null;
}

/** Where along its wall within 12 m each side entrance `e`'s cave would fit: the nearest spot each way, `[{ x, y, s }]` (s: metres
 *  to its left, facing the wall). */
export function fitsAlong(area, e) {
    const out = [];
    for (const sign of [1, -1])
        for (let s = 0.25; s <= 12; s += 0.25) {
            const r = along(area, e, sign * s);
            if (r && caveFits(r.e, area.sizeX, area.sizeY)) {
                out.push({ x: r.e.x, y: r.e.y, s: sign * s });
                break;
            }
        }
    return out;
}

/** The parts an entrance is built of: `[part, label, stock texture (null: its rock), words its likely textures' names hold]`
 *  (landscaper's entrance.rs PARTS: the same parts and stock textures). */
export const PARTS = [
    ['face', 'Face', 'trm02_wall01', ['wall', 'stone', 'rock']],
    ['pillars', 'Pillars', 'tni02_stone01', ['stone', 'wall', 'column', 'marble']],
    ['lintel', 'Lintel', 'tni02_stone01', ['stone', 'wall', 'marble']],
    ['steps', 'Steps', 'tni02_stone01', ['stone', 'floor', 'slab', 'cobble']],
    ['timbers', 'Timbers', 'tcm02_wood01', ['wood', 'log', 'plank']],
    ['rails', 'Rails', 'tcm02_wood01', ['wood', 'metal', 'iron']],
    ['slabs', 'Slabs', 'tni02_stone01', ['stone', 'rock', 'wall']],
    ['walls', 'Walls', 'trm02_wall01', ['wall', 'stone', 'brick']],
    ['vines', 'Vines', 'tdr01_e_plt01', ['plt', 'ivy', 'vine', 'leaf']],
];
/** The parts entrance `e` has (its options filled in), for its Textures rows. */
export function partsOf(e) {
    e = full(e);
    const has = new Set();
    const add = (...list) => {
        for (const p of list) has.add(p);
    };
    if (e.kind === 'gate') add('face', 'pillars', 'lintel');
    if (e.dressing.includes('pillars')) add('pillars', 'lintel');
    if (e.kind === 'adit') has.add('timbers');
    if (e.dressing.includes('rails')) has.add('rails');
    if (e.kind === 'barrow') has.add('slabs');
    if (e.approach === 'steps' || e.approach === 'down') has.add('steps');
    if (e.approach === 'down') has.add('walls');
    if (e.closure === 'vines') has.add('vines');
    return PARTS.filter(([p]) => has.has(p));
}
/** The texture entrance `e` builds part `part` in: its own, else the part's stock one; null: its rock. */
export const partTexture = (e, part) => e.textures?.[part] || PARTS.find(([p]) => p === part)?.[2] || null;
/** The footsteps (surfacemat.2da rows) of a kind's floor: stone for a built one, dirt for a mine; none: its paint's. */
export const KIND_SURFACE = { gate: 4, barrow: 4, stairwell: 4, adit: 1 };
/** An entrance's dimensions: [least, most] (m). */
export const RANGES = { width: [1, 16], height: [1, 10], depth: [2, 10] };

/** The mouth's sample (whole sample units), which `was` is kept relative to: a cut moves it with the entrance. */
const mouthSample = e => [Math.round(e.x / SPACING), Math.round(e.y / SPACING)];

/**
 * Carves entrance `e` as `carve` does, and keeps on it (`e.was`) the samples the carving changed, as they were, so it can be
 * put back (`uncarve`) and carved again when the entrance is changed. Returns the changed sample rectangle.
 */
export function carveKept(area, e, rock, earth) {
    const n = area.nx;
    const before = new Map();
    // (the rectangle carve may change: every sample it reaches)
    const probe = { ...e };
    const rect = carve(
        {
            ...area,
            nx: n,
            ny: area.ny,
            heights: new Proxy(area.heights, {
                set(t, k, v) {
                    const i = +k;
                    if (!before.has(i)) before.set(i, [t[i], area.materials[i], area.blend[i]]);
                    t[i] = v;
                    return true;
                },
                get: (t, k) => t[k],
            }),
            materials: new Proxy(area.materials, {
                set(t, k, v) {
                    const i = +k;
                    if (!before.has(i)) before.set(i, [area.heights[i], t[i], area.blend[i]]);
                    t[i] = v;
                    return true;
                },
                get: (t, k) => t[k],
            }),
            blend: area.blend,
            paintLog: area.paintLog,
        },
        probe,
        rock,
        earth,
    );
    const [mi, mj] = mouthSample(e);
    const list = [],
        cut = [];
    for (const [k, [h, m, b]] of before) {
        const i = k % n,
            j = (k - i) / n;
        if (area.heights[k] === h && area.materials[k] === m && area.blend[k] === b) continue;
        list.push(i - mi, j - mj, h, m, b);
        cut.push(area.heights[k], area.materials[k], area.blend[k]);
    }
    const packed = v => toBase64(new Uint8Array(new Float32Array(v).buffer));
    e.was = packed(list);
    e.cut = packed(cut);
    return rect;
}

/** The samples entrance `e`'s carving changed, as it left them (its `cut`): [sample, height, paint, softness, height before, paint
 *  before, softness before] each; null for one carved before `cut` was kept. */
export function cutSamples(area, e) {
    if (typeof e.was !== 'string' || typeof e.cut !== 'string') return null;
    try {
        const floats = s => {
            const b = fromBase64(s);
            return new Float32Array(b.buffer, 0, Math.floor(b.length / 4));
        };
        const was = floats(e.was),
            cut = floats(e.cut),
            [mi, mj] = mouthSample(e),
            out = [];
        if (was.length / 5 !== cut.length / 3) return null;
        for (let q = 0; q * 5 < was.length; q++) {
            const i = mi + was[q * 5],
                j = mj + was[q * 5 + 1];
            if (i < 0 || j < 0 || i >= area.nx || j >= area.ny) continue;
            out.push([j * area.nx + i, ...cut.slice(q * 3, q * 3 + 3), ...was.slice(q * 5 + 2, q * 5 + 5)]);
        }
        return out;
    } catch {
        return null;
    }
}

/** Puts back the ground entrance `e`'s carving changed (its `was`); returns the rectangle it touched, or null without one. */
export function uncarve(area, e) {
    if (typeof e.was !== 'string' || !e.was) return null;
    let list;
    try {
        const bytes = fromBase64(e.was);
        list = new Float32Array(bytes.buffer, 0, Math.floor(bytes.length / 4));
    } catch {
        return null;
    }
    const n = area.nx,
        [mi, mj] = mouthSample(e);
    let i0 = Infinity,
        i1 = -Infinity,
        j0 = Infinity,
        j1 = -Infinity;
    for (let k = 0; k + 4 < list.length; k += 5) {
        const i = mi + list[k],
            j = mj + list[k + 1];
        if (i < 0 || j < 0 || i >= n || j >= area.ny) continue;
        const s = j * n + i;
        area.heights[s] = list[k + 2];
        area.materials[s] = list[k + 3];
        area.blend[s] = list[k + 4];
        area.paintLog?.add(s);
        i0 = Math.min(i0, i);
        i1 = Math.max(i1, i);
        j0 = Math.min(j0, j);
        j1 = Math.max(j1, j);
    }
    delete e.was;
    delete e.cut;
    return i0 <= i1 ? { i0, i1, j0, j1 } : null;
}

const finite = v => typeof v === 'number' && Number.isFinite(v);
/** Throws when `e` isn't an entrance an area can hold, saying why. */
export function checkEntrance(e) {
    if (!e || typeof e !== 'object') throw new Error('an entrance is { x, y, dir, width, depth, floor, kind, ... }');
    for (const k of ['x', 'y', 'dir', 'floor']) if (!finite(e[k])) throw new Error(`an entrance's ${k} is a number`);
    for (const [k, [lo, hi]] of Object.entries(RANGES))
        if (e[k] !== undefined && !(finite(e[k]) && e[k] >= lo && e[k] <= hi)) throw new Error(`an entrance is ${lo} to ${hi} m in ${k}`);
    if (e.kind !== undefined && !KINDS[e.kind]) throw new Error(`an entrance's kind is ${Object.keys(KINDS).join(', ')}`);
    if (e.closure !== undefined && !CLOSURES.includes(e.closure)) throw new Error(`an entrance's closure is ${CLOSURES.join(', ')}`);
    if (e.approach !== undefined && !APPROACHES.includes(e.approach)) throw new Error(`an entrance's approach is ${APPROACHES.join(', ')}`);
    if (e.dressing !== undefined && !(Array.isArray(e.dressing) && e.dressing.every(d => DRESSING.includes(d))))
        throw new Error(`an entrance's dressing is a list of ${DRESSING.join(', ')}`);
    if (e.rise !== undefined && !(finite(e.rise) && e.rise >= 0 && e.rise <= 20)) throw new Error("an entrance's rise is 0 to 20 m");
    if (e.surface !== undefined && e.surface !== null && !(Number.isInteger(e.surface) && e.surface >= 0 && e.surface <= 255))
        throw new Error("an entrance's footsteps are a surfacemat.2da row, 0 to 255");
    if (e.rock != null && !(typeof e.rock === 'string' && e.rock.length > 0 && e.rock.length <= 64))
        throw new Error("an entrance's rock is a texture's id");
    if (e.textures !== undefined) {
        if (!e.textures || typeof e.textures !== 'object' || Array.isArray(e.textures))
            throw new Error("an entrance's textures are { part: texture }");
        for (const [p, t] of Object.entries(e.textures)) {
            if (!PARTS.some(([q]) => q === p)) throw new Error(`an entrance's parts are ${PARTS.map(([q]) => q).join(', ')}, not ${p}`);
            if (typeof t !== 'string' || !/^[a-z0-9_]{1,16}$/.test(t)) throw new Error(`an entrance's ${p} texture is a texture's name`);
        }
    }
}

/** How the water over a mouth is laid out, for curtain and the view's sheet (falls.js mouthStrips): `lines` lines across less one, half its width `hw`, and
 *  `line(j, out)`, line j's points from a spill back over the lip down to a little into the apron, `out` m further to its side,
 *  each bulging a little out as it falls. Null for a mouth no water closes. */
export function mouthFall(e, height) {
    e = full(e);
    if (e.closure !== 'water') return null;
    const { hw, n, u, t } = spill(e, height);
    const line = (j, out = () => 0) => {
        const v = -hw + (2 * hw * j) / n,
            tj = spillAt(e, t, hw, n, j);
        const pts = [
            [u + 0.8, tj + 0.35],
            [u, tj],
        ];
        for (let r = 1; r <= 6; r++) {
            const s = r / 6;
            pts.push([u - 0.18 * dm.sin(Math.PI * s) * (1 - 0.4 * s), tj + s * (-0.2 - tj)]);
        }
        return offRock(
            e,
            height,
            pts.map(([uu, z], r) => [...at(e, uu, v + out(r / (pts.length - 1))), e.floor + z]),
        );
    };
    return { hw, lines: n, line };
}

/** The sheet of falling water in front of a mouth closed by water: triangles in area metres (a flat x, y, z array), as
 *  landscaper's entrance.rs `curtain` hangs it. Empty for any other closure. */
export function curtain(e, height) {
    const f = mouthFall(e, height),
        out = [];
    if (!f) return out;
    let a = f.line(0);
    for (let j = 0; j < f.lines; j++) {
        const b = f.line(j + 1);
        for (let r = 0; r + 1 < a.length; r++) out.push(...a[r], ...b[r], ...b[r + 1], ...a[r], ...b[r + 1], ...a[r + 1]);
        a = b;
    }
    return out;
}

/** The water over a mouth closed by it: half its width, its lines across less one, where it falls (u) and its level top over
 *  the lip's highest (entrance.rs `curtain_span`, `drop_u`, `spill_top`). */
/** How far the water over a mouth closed by it keeps off the rock (m): rock slants up between two of its points. */
const WATER_OFF = 0.3;
/** How much further out (m) the water over a mouth may stand from one metre across to the next. */
const SWELL = 0.5;
/** How near (m) to its side a line stands clear of rock as if it stood there: rock between two lines came through the sheet. */
const NEAR = 0.4;
/** A line of the water over a mouth (area points, top to bottom) moved out from the hill where the ground stands over it: the
 *  rock raised beside the mouth stands out past the sheet, which ran down through it; now it runs down the rock's face. Never
 *  further in lower down; its foot, under the apron, moves with the point over it (entrance.rs `off_rock`). */
function offRock(e, height, pts) {
    const c = dm.cos(e.dir),
        s = dm.sin(e.dir),
        { hw, n } = spillSpan(e),
        step = (2 * hw) / n,
        side = local(e, pts[0][0], pts[0][1])[1],
        inside = (x, y, z, d) => height(x - c * d, y - s * d) - e.floor + WATER_OFF > Math.max(z - e.floor, 0.3),
        own = [],
        shifts = pts.map(() => 0);
    // (each line by its neighbours' shifts too, less SWELL a metre between: a line alone stepped out metres past the next, tearing
    // the sheet's foot into rags)
    const most = Math.ceil(4 / (SWELL * step));
    for (let k = -most; k <= most; k += 0.25) {
        if (k && Math.abs(side + k * step) > hw + 1) continue;
        let shift = 0;
        pts.forEach(([x, y, z], r) => {
            while (shift < 4 && inside(x - s * k * step, y + c * k * step, z, shift)) shift += 0.05;
            if (!k) own[r] = shift;
            shifts[r] = Math.max(shifts[r], shift - SWELL * Math.max(0, Math.abs(k) * step - NEAR));
        });
    }
    // (its own where rock stands further out before it)
    return pts.map(([x, y, z], r) => {
        const d = inside(x, y, z, shifts[r]) ? own[r] : shifts[r];
        return [x - c * d, y - s * d, z];
    });
}
/** Half the width of the water over a mouth closed by it, and its lines across less one (entrance.rs `curtain_span`). */
function spillSpan(e) {
    const hw = e.width / 2 + 1;
    return { hw, n: Math.ceil((2 * hw) / 0.5) };
}
function spill(e, height) {
    const { hw, n } = spillSpan(e),
        u = (square(e) ? FACE : LIP) - 0.6;
    const clampV = v => Math.min(e.width / 2, Math.max(-e.width / 2, v));
    let t = -Infinity;
    for (let j = 0; j <= n; j++) t = Math.max(t, top(e, LIP, clampV(-hw + (2 * hw * j) / n), height));
    return { hw, n, u, t: t + 0.5 };
}

/** The water's top at line j of n across: lower to the sides, a ragged spill (entrance.rs `spill_at`). */
function spillAt(e, t, hw, n, j) {
    const ef = Math.abs(-hw + (2 * hw * j) / n) / hw;
    return t - 0.8 * ef * ef + 0.1 * dm.sin(2.3 * j + seed(e));
}
