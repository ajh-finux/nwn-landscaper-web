// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Walls, fences and hedges (Draw > Wall): `{ id, points: [[x, y], ...], closed?, corners?, height, style, base?, cap?, wear?, moss?, soil?, weeds?, ivy?,
// textures?, brightness?, seed, gates? }`
// in area metres, the points its middle runs through in a smooth curve, `closed` round to the first. At those numbered in
// `corners` (from 0) it turns at once instead. The engine builds each, stone by stone or pale by pale (its wall.rs), bakes them into the tiles and blocks
// walking along the line; this file holds what the editor checks and asks the engine for.
// `wear` and `moss` (0 to 1): how broken down it is and how mossy; `soil` and `weeds` (0 to 1): what has gathered at its foot;
// `ivy` (0 to 1): how much of it climbs it. `base`: an iron fence stands on a low stone wall.
// An iron fence rusts with its wear and grows no moss but on that wall; a hedge grows no ivy.
// `textures`: up to three of the game's or a hak's it is made of in place of its style's; `brightness` (0.4 to 1.6): how bright they are.
// A wall that ends in another's side, or crosses it, is joined to it: the engine cuts it off at the other's face.
// `gates`: `[{ id, kind, at, flip? }]`, the ways through it, `at` how far along its line each middle is (0 to 1).

import * as dm from './dmath.js';

const tanHalf = a => dm.sin(a / 2) / dm.cos(a / 2);

/** How far (m) a wall stands out of the ground: the engine's HEIGHT, its TALL_MOST for a hedge or an iron fence, and its
 *  PALISADE_MOST and PALISADE_USUAL. */
export const WALL_HEIGHT_MIN = 0.6;
export const WALL_HEIGHT_MAX = 1.8;
export const TALL_HEIGHT_MAX = 2.5;
export const PALISADE_HEIGHT_MAX = 3;
export const WALL_HEIGHT_DEFAULT = 1.2;
export const PALISADE_HEIGHT_DEFAULT = 2.6;
/** The most points a wall runs through (the engine's MAX_POINTS) and the least between two (its APART_MIN). */
export const WALL_POINTS_MAX = 64;
const APART_MIN = 0.5;
/** The shortest and longest wall (m), as the engine's. */
const LENGTH_MIN = 1.2;
const LENGTH_MAX = 400;
/** At most this many walls an area. */
export const WALLS_MAX = 128;
/** `coursed`: squared stones in rows under a coping (ajh's); `rough`: weathered rubble with loose stones on top; `rail`: split
 *  rails between posts; `picket`: pointed pales; `wattle`: rods woven between stakes; `zigzag`: split rails
 *  stacked crosswise; `buck`: poles on crossed legs; `iron`: wrought iron bars; `palisade`: sharpened logs side by side; `hedge`: a clipped one; `deadhedge`: cut branches between stakes. */
export const WALL_STYLES = ['coursed', 'rough', 'rail', 'picket', 'wattle', 'zigzag', 'buck', 'iron', 'palisade', 'hedge', 'deadhedge'];
/** The least height (m) of an iron fence on a low wall, the two together (the engine's plinth.rs WITH_FENCE). */
export const BASE_HEIGHT_MIN = 1;
/** Whether `w` is an iron fence on a low stone wall. */
export const onBase = w => w.style === 'iron' && !!w.base;
/** The least `w` stands out of the ground (m), and the most a wall of `style` does. */
export const heightLeast = w => (onBase(w) ? BASE_HEIGHT_MIN : WALL_HEIGHT_MIN);
export const heightMost = style =>
    style === 'palisade' ? PALISADE_HEIGHT_MAX : ['hedge', 'iron'].includes(style) ? TALL_HEIGHT_MAX : WALL_HEIGHT_MAX;
/** How high a new one of `style` is when nothing says. */
export const heightDefault = style => (style === 'palisade' ? PALISADE_HEIGHT_DEFAULT : WALL_HEIGHT_DEFAULT);
/** Whether moss grows on `w` (on the low wall under an iron fence), and whether ivy does on one of `style`. */
export const growsMoss = w => onBase(w) || !['hedge', 'iron'].includes(w.style);
export const growsIvy = style => wallNoun(style) !== 'hedge';
/** What to call one of `style`. */
export const wallNoun = style =>
    ['hedge', 'deadhedge'].includes(style) ? 'hedge' : ['coursed', 'rough'].includes(style) ? 'wall' : 'fence';
/** What one of `style` is made of: `stone`, `wood`, `iron` or `leaves`. */
export const wallMaterial = style => ({ hedge: 'leaves', coursed: 'stone', rough: 'stone', iron: 'iron' })[style] ?? 'wood';
/** The textures one of `style` is made of when it names none (the engine's STONES, ROUGH, WOOD, IRON, LEAVES and BRUSH). */
export const ownTextures = style =>
    ({
        coursed: ['tts01_stone18', 'tts02_rock00', 'ttf01_rock00'],
        rough: ['tts02_rock00', 'tts01_stone18', 'ttf02_stone06'],
        iron: ['tts02_metal03'],
        hedge: ['trm02_leaves04'],
        deadhedge: ['tno01_bark02', 'twc03_wood02', 'tno01_bark04'],
    })[style] ?? ['twc03_wood02', 'tno01_wood04', 'ttd01_wood04'];
/** Ready-made sets of the game's textures for each material: `[name, textures]`. A hedge's are its leaves, then what is behind them. */
export const WALL_SETS = {
    stone: [
        ['Dark stone', ['tts02_rock03', 'trm02_stone06', 'tcm02_rock05']],
        ['Slate', ['ttu01_rock3', 'tdm01_rock03', 'tti01_rock3']],
        ['Limestone', ['ttf02_stone06', 'tcn01_stone18', 'trs02_rock01']],
        ['Sandstone', ['tts01_rock00', 'ttf01_rock00', 'twc03_stone03']],
        ['Red stone', ['ttr01_stone06', 'ttd01_rock00', 'ttd01_stone06']],
        ['Lichened', ['tno01_stone06', 'tno01_rock00', 'trm02_rock02']],
    ],
    wood: [
        ['Dark', ['trm02_wood01', 'tcm02_wood03', 'trm02_wood04']],
        ['Silver', ['plc_driftwood', 'tts02_wood05', 'ttd01_wood04']],
        ['Red-brown', ['tno01_wood011', 'tno01_wood02', 'tno01_wood011']],
        ['Bark on', ['tno01_bark02', 'tni01_bark01', 'tno01_bark04']],
        ['Birch', ['trm02_bark04']],
        ['Whitewashed', ['tts02_wood01']],
    ],
    // (each without a material of its own, which would hide its rust)
    iron: [
        ['Black paint', ['tm_marble01_s']],
        ['White paint', ['ttf02_stone06']],
        ['Brown', ['tni01_irony']],
        ['Weathered', ['tno01_metal01']],
        ['Verdigris', ['trs02_metal01']],
    ],
    leaves: [
        ['Olive', ['tno01_leaves08']],
        ['Grey-green', ['ttf02_leaves02']],
        ['Light green', ['ttf02_treefol03']],
        ['Ivy', ['trm02_ivy01', 'ttf02_grass01']],
        ['Brown', ['tno01_leaves04', 'ttd01_bark01']],
        ['Autumn', ['ttr01_treefol04', 'ttd01_bark01']],
    ],
};
export const TEXTURES_MAX = 3;
export const BRIGHTNESS_MIN = 0.4;
export const BRIGHTNESS_MAX = 1.6;
/** A texture's name as the game's are. */
const TEXTURE_NAME = /^[a-z0-9_]{1,16}$/;
/** A coursed wall's coping. */
export const WALL_CAPS = ['broad', 'pointed'];
/** What a wall's gate may be: the game's own doors between posts, or a plain way through. */
export const GATE_KINDS = ['field', 'garden', 'iron', 'stockade', 'gap'];
/** Half how much of the wall's line (m) each takes, posts and all (the engine's GateKind::half). */
const GATE_HALF = { field: 2.125, garden: 1.325, iron: 1.46, stockade: 2.165, gap: 1 };
/** The most gates a wall has and the most a gate's number is; the least wall (m) beside a gate, and how much shorter than the
 *  line under it a gate's straight line may be (each the engine's, a little over: its line is cut finer than this one). */
export const GATES_MAX = 32;
const GATE_ID_MAX = 999;
const GATE_WALL_MIN = 1.21;
const GATE_BEND = 0.986;
/** Half how thick (m) a wall is at its foot (the engine's FOOT_THICK): a bend tighter than this folds its inner face. */
const HALF = 0.425;
/** The least turn (radians) that is a corner, the most one may be, and the least wall (m) beside one (the engine's TURN_LEAST,
 *  TURN_MOST and LEG_LEAST, a little inside them). */
const TURN_LEAST = 0.02;
const TURN_MOST = 2.09;
const LEG_LEAST = 0.62;
/** How near (m) another wall's middle the tool takes an end put down for one that joins it, how near an end is joined to it, and
 *  how far from that wall's end or gate it must be (the engine's IN and FROM_END, a little inside them). */
const JOIN_REACH = 0.9;
const JOINED = 0.35;
const JOIN_FROM_END = 0.43;
/** A wall's line has a point at least this often (m) here; the engine cuts it finer, and so does what is told by its bends. */
const LINE_STEP = 0.25;
const FINE_STEP = 0.025;
/** The steps (m) along a wall at which the editor gives the engine the ground, and how far to each side (its PREVIEW_SIDE). */
const PROFILE_STEP = 0.5;
const PROFILE_MAX = 400;
const PROFILE_SIDE = 0.5;

const metres = v => Math.round(v * 1000) / 1000;
const finite = v => typeof v === 'number' && Number.isFinite(v);
const point = p => Array.isArray(p) && p.length === 2 && p.every(finite);
// (sqrt, not hypot: an edit's maths must come out the same in every browser)
const dist = (a, b) => Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));

/** `far`, the point before `near` on the way to `next`, drawn in where it is so much farther off than `next` that the curve
 *  would swing back over itself (the engine's Line::eased). */
function eased(far, near, next) {
    const way = dist(far, next),
        most = 3 * dist(near, next);
    return way <= most ? far : [0, 1].map(j => next[j] + ((far[j] - next[j]) * most) / way);
}

/** The smooth line through `points` (Catmull-Rom, as the engine's fit.rs Line::through). */
function curve(points, closed, step = LINE_STEP) {
    const n = points.length;
    if (n < 2) return points.map(p => [...p]);
    if (n === 2 && !closed) {
        const steps = Math.max(1, Math.ceil(dist(...points) / step)),
            [a, b] = points;
        return Array.from({ length: steps + 1 }, (_, k) => [0, 1].map(j => a[j] + ((b[j] - a[j]) * k) / steps));
    }
    const at = i => points[closed ? (i + n) % n : Math.min(Math.max(i, 0), n - 1)];
    const out = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
        const [b, c] = [at(i), at(i + 1)],
            [a, d] = [eased(at(i - 1), b, c), eased(at(i + 2), c, b)],
            steps = Math.max(step < LINE_STEP ? 20 : 4, Math.ceil(dist(b, c) / step));
        for (let k = 0; k < steps; k++) {
            const t = k / steps,
                t2 = t * t,
                t3 = t2 * t;
            out.push(
                [0, 1].map(
                    j =>
                        0.5 *
                        (2 * b[j] +
                            (c[j] - a[j]) * t +
                            (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 +
                            (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3),
                ),
            );
        }
    }
    out.push([...(closed ? points[0] : points[n - 1])]);
    return out;
}

/** The line a wall's middle runs along through `points`: `[[x, y], ...]`, turning at once at those numbered in `corners` (as the
 *  engine's Line::sharp), with a point at least every `step` metres. */
export function wallLine(points, closed, corners, step = LINE_STEP) {
    const n = points.length;
    if (!corners?.length || n < 3) return curve(points, closed, step);
    const breaks = closed ? [...corners, corners[0] + n] : [0, ...corners, n - 1];
    const out = [];
    for (let i = 0; i + 1 < breaks.length; i++) {
        const leg = curve(
            Array.from({ length: breaks[i + 1] - breaks[i] + 1 }, (_, k) => points[(breaks[i] + k) % n]),
            false,
            step,
        );
        out.pop();
        out.push(...leg);
    }
    if (!closed) return out;
    // (round again to its first point, from which its gates are measured)
    out.pop();
    const start = out.findIndex(p => p[0] === points[0][0] && p[1] === points[0][1]),
        ring = [...out.slice(start), ...out.slice(0, start)];
    return [...ring, [...ring[0]]];
}

/** Wall `w`'s line. */
const lineOf = w => wallLine(w.points, w.closed, w.corners);

/** `path`, wall `w`'s line, cut at its corners: `[{ path, turns }]`, `turns` how far (radians) it turns at the start and the end of
 *  each (0: no corner there). One piece, round again if `w` is a ring, when it has none. */
function legsOf(w, path) {
    const last = path.length - 1,
        spots = [];
    for (const c of w.corners ?? []) {
        const k = path.findIndex(p => p[0] === w.points[c][0] && p[1] === w.points[c][1]),
            [a, b, d] = [path[k ? k - 1 : last - 1], path[k], path[k + 1]],
            [u, v] = [
                [b[0] - a[0], b[1] - a[1]],
                [d[0] - b[0], d[1] - b[1]],
            ],
            turn = Math.abs(dm.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
        if (turn >= TURN_LEAST) spots.push({ k, turn });
    }
    spots.sort((a, b) => a.k - b.k);
    if (!spots.length) return [{ path, turns: [0, 0], closed: w.closed }];
    const ends = w.closed ? spots : [{ k: 0, turn: 0 }, ...spots, { k: last, turn: 0 }];
    return ends.slice(w.closed ? 0 : 1).map((e, i) => {
        const from = w.closed ? ends[(i + ends.length - 1) % ends.length] : ends[i];
        return {
            path: e.k > from.k ? path.slice(from.k, e.k + 1) : [...path.slice(from.k, last), ...path.slice(0, e.k + 1)],
            turns: [from.turn, e.turn],
        };
    });
}

/** The length (m) of line `path`. */
const lengthOf = path => path.reduce((sum, p, k) => (k ? sum + dist(path[k - 1], p) : 0), 0);

/** Wall `w`'s length (m). */
export const wallLength = w => lengthOf(lineOf(w));

/** The direction along `path` at its point `k`, from its neighbours. */
function heading(path, k, closed) {
    const last = path.length - 1,
        a = closed && k === 0 ? path[last - 1] : path[Math.max(k - 1, 0)],
        b = closed && k === last ? path[1] : path[Math.min(k + 1, last)],
        l = Math.max(dist(a, b), 1e-9);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/** `path` moved `by` metres to its left. */
const beside = (path, by, closed) =>
    path.map((p, k) => {
        const [dx, dy] = heading(path, k, closed);
        return [p[0] - dy * by, p[1] + dx * by];
    });

/** Whether `path` crosses itself (neighbouring pieces, and a ring's two ends, only meet). */
function crosses(path, closed) {
    const last = path.length - 2;
    const side = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    for (let i = 0; i <= last; i++) {
        const [a, b] = [path[i], path[i + 1]],
            [x0, x1, y0, y1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
        for (let k = i + 2; k <= last; k++) {
            if (closed && i === 0 && k === last) continue;
            const [c, d] = [path[k], path[k + 1]];
            if (Math.max(c[0], d[0]) < x0 || Math.min(c[0], d[0]) > x1 || Math.max(c[1], d[1]) < y0 || Math.min(c[1], d[1]) > y1) continue;
            if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) return true;
        }
    }
    return false;
}

/** Throws when `w` isn't a wall an area can hold, saying why. */
export function checkWall(w) {
    if (!w || typeof w !== 'object') throw new Error('a wall is { points, closed, height, style, cap, seed, gates }');
    if (w.closed !== undefined && typeof w.closed !== 'boolean') throw new Error('a wall is closed or not');
    const least = w.closed ? 3 : 2;
    if (!Array.isArray(w.points) || !w.points.every(point)) throw new Error("a wall's points are [x, y] in metres");
    if (w.points.length < least || w.points.length > WALL_POINTS_MAX)
        throw new Error(`a ${w.closed ? 'ring' : 'wall'} runs through ${least} to ${WALL_POINTS_MAX} points`);
    if (w.corners !== undefined) {
        const inner = k => Number.isInteger(k) && k >= (w.closed ? 0 : 1) && k < w.points.length - (w.closed ? 0 : 1);
        if (!Array.isArray(w.corners) || !w.corners.every((k, i) => inner(k) && (!i || w.corners[i - 1] < k)))
            throw new Error("a wall's corners are the numbers of its points, from 0, in order, and not of its ends");
    }
    if (w.base !== undefined && typeof w.base !== 'boolean') throw new Error('a fence is on a low wall or not');
    if (!WALL_STYLES.includes(w.style)) throw new Error(`a wall's style is one of ${WALL_STYLES.join(', ')}`);
    if (!finite(w.height) || w.height < heightLeast(w) || w.height > heightMost(w.style))
        throw new Error(`a ${wallNoun(w.style)}${onBase(w) ? ' on a low wall' : ''} is ${heightLeast(w)} to ${heightMost(w.style)} m high`);
    for (const name of ['wear', 'moss', 'soil', 'weeds', 'ivy'])
        if (w[name] !== undefined && !(finite(w[name]) && w[name] >= 0 && w[name] <= 1)) throw new Error(`a wall's ${name} is 0 to 1`);
    if (w.textures !== undefined) {
        if (!Array.isArray(w.textures) || w.textures.length > TEXTURES_MAX)
            throw new Error(`a wall's textures are up to ${TEXTURES_MAX} names`);
        const odd = w.textures.find(t => typeof t !== 'string' || !TEXTURE_NAME.test(t));
        if (odd !== undefined) throw new Error(`a wall's texture is a texture's name, up to 16 letters, digits and _, not ${odd}`);
    }
    if (w.brightness !== undefined && !(finite(w.brightness) && w.brightness >= BRIGHTNESS_MIN && w.brightness <= BRIGHTNESS_MAX))
        throw new Error(`a wall's brightness is ${BRIGHTNESS_MIN} to ${BRIGHTNESS_MAX}`);
    if (w.cap !== undefined && !WALL_CAPS.includes(w.cap)) throw new Error(`a wall's coping is ${WALL_CAPS.join(' or ')}`);
    if (!Number.isInteger(w.seed) || w.seed < 0 || w.seed > 0xffffffff) throw new Error("a wall's seed is a whole number");
    const next = w.closed ? [...w.points.slice(1), w.points[0]] : w.points.slice(1);
    if (next.some((p, k) => dist(w.points[k], p) < APART_MIN)) throw new Error(`a wall's points are at least ${APART_MIN} m apart`);
    // (each point is a millimetre's rounding from where it is checked: what fits here fits as saved)
    const path = lineOf(w),
        long = lengthOf(path);
    if (long < LENGTH_MIN) throw new Error(`a wall is at least ${LENGTH_MIN} m long`);
    if (long > LENGTH_MAX) throw new Error(`a wall is at most ${LENGTH_MAX} m long: draw it as two`);
    if (crosses(path, w.closed)) throw new Error('a wall can’t cross itself: draw it as two');
    // (each leg's faces fold where a bend is tighter than the wall is thick: told on the engine's own steps; whether they cross, on
    // the coarse ones, which is quicker)
    const coarse = legsOf(w, path);
    for (const [k, leg] of legsOf(w, wallLine(w.points, w.closed, w.corners, FINE_STEP)).entries()) {
        const beyond = leg.turns.reduce((sum, t) => sum + HALF * tanHalf(t), 0);
        if (leg.turns.some(t => t > TURN_MOST)) throw new Error('a corner is too sharp for a wall: open it out to 60 degrees or more');
        if (beyond && lengthOf(leg.path) - beyond < LEG_LEAST)
            throw new Error('a corner is too near the next one or the wall’s end: move them apart');
        for (const by of [HALF, -HALF]) {
            const face = beside(leg.path, by, leg.closed);
            const back = face.some((p, k) => {
                if (!k) return false;
                const [q, a, b] = [face[k - 1], leg.path[k - 1], leg.path[k]];
                return (p[0] - q[0]) * (b[0] - a[0]) + (p[1] - q[1]) * (b[1] - a[1]) < 0;
            });
            if (back || crosses(beside(coarse[k]?.path ?? path, by, leg.closed), leg.closed))
                throw new Error('a bend is too tight for a wall: spread its points out, or make it a corner');
        }
    }
    checkGates(w, path);
}

/** Throws when `w`'s gates aren't ones its line (`path`) has room for, saying why. */
export function checkGates(w, path = lineOf(w)) {
    if (w.gates === undefined) return;
    if (!Array.isArray(w.gates)) throw new Error("a wall's gates are a list");
    if (w.gates.length > GATES_MAX) throw new Error(`a wall has ${GATES_MAX} gates at most`);
    const ids = new Set();
    for (const g of w.gates) {
        if (!g || !GATE_KINDS.includes(g.kind)) throw new Error(`a gate is one of ${GATE_KINDS.join(', ')}`);
        if (!Number.isInteger(g.id) || g.id < 1 || g.id > GATE_ID_MAX || ids.has(g.id))
            throw new Error(`each gate has its own number, 1 to ${GATE_ID_MAX}`);
        ids.add(g.id);
        if (!finite(g.at) || g.at < 0 || g.at > 1) throw new Error('a gate stands from 0 to 1 along its wall');
        if (g.flip !== undefined && typeof g.flip !== 'boolean') throw new Error('a gate opens the other way or not');
    }
    const long = lengthOf(path),
        corners = legsOf(w, path)
            .map(leg => ({ at: nearestOnWall(w, { x: leg.path[0][0], y: leg.path[0][1] }).at * long, turn: leg.turns[0] }))
            .filter(c => c.turn),
        spans = w.gates
            .map(g => ({ g, from: g.at * long - GATE_HALF[g.kind], to: g.at * long + GATE_HALF[g.kind] }))
            .sort((a, b) => a.from - b.from);
    spans.forEach((s, k) => {
        const before = k ? spans[k - 1].to : w.closed ? spans.at(-1).to - long : 0,
            after = k + 1 < spans.length ? spans[k + 1].from : w.closed ? spans[0].from + long : long;
        if (s.from - before < GATE_WALL_MIN || after - s.to < GATE_WALL_MIN)
            throw new Error(`gate ${s.g.id} needs 1.2 m of wall on each side: move it away from the wall’s end or the next gate`);
        for (const c of corners) {
            const room = LEG_LEAST + HALF * tanHalf(c.turn),
                near = by => c.at + by > s.from - room && c.at + by < s.to + room;
            if (near(0) || (w.closed && (near(long) || near(-long))))
                throw new Error(`gate ${s.g.id} is too near a corner: move it along the wall`);
        }
        if (dist(alongLine(path, s.from, w.closed), alongLine(path, s.to, w.closed)) < GATE_BEND * (s.to - s.from))
            throw new Error(`gate ${s.g.id} is on a bend: move it to a straighter stretch of the wall`);
    });
}

/** The point `s` metres along line `path`, round again past the ends of a `closed` one. */
function alongLine(path, s, closed) {
    if (closed) {
        const long = lengthOf(path);
        s = ((s % long) + long) % long;
    }
    let k = 0;
    while (k < path.length - 2 && dist(path[k], path[k + 1]) < s) s -= dist(path[k], path[++k]);
    const [a, b] = [path[k], path[k + 1]],
        t = Math.min(Math.max(s / Math.max(dist(a, b), 1e-9), 0), 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Where wall `w`'s gates stand: `[{ id, kind, middle, ends }]`, `ends` the two sides of the opening ([x, y] each). */
export function gateSpots(w) {
    if (!w.gates?.length || w.points.length < 2) return [];
    const path = lineOf(w),
        long = lengthOf(path);
    return w.gates.map(({ id, kind, at }) => {
        const ends = [-1, 1].map(s => alongLine(path, at * long + s * GATE_HALF[kind], w.closed));
        return { id, kind, middle: [0, 1].map(j => (ends[0][j] + ends[1][j]) / 2), ends };
    });
}

/** Wall `w`'s stretches between its gates: `[{ path, closed }]`, `closed` for a ring with none. */
export function wallRuns(w) {
    const path = lineOf(w);
    if (!w.gates?.length) return [{ path, closed: !!w.closed }];
    const long = lengthOf(path),
        along = path.map(() => 0);
    for (let k = 1; k < path.length; k++) along[k] = along[k - 1] + dist(path[k - 1], path[k]);
    const cuts = w.gates.map(g => [g.at * long - GATE_HALF[g.kind], g.at * long + GATE_HALF[g.kind]]).sort((a, b) => a[0] - b[0]),
        spans = w.closed
            ? cuts.map((c, k) => [c[1], k + 1 < cuts.length ? cuts[k + 1][0] : cuts[0][0] + long])
            : [0, ...cuts.map(c => c[1])].map((from, k) => [from, cuts[k]?.[0] ?? long]);
    return spans.map(([from, to]) => {
        // (round again past where a ring closes, whose last point is its first)
        const between = [0, long]
            .flatMap(round => (w.closed || !round ? along.slice(round ? 1 : 0).map((s, k) => [s + round, path[k + (round ? 1 : 0)]]) : []))
            .filter(([s]) => s > from + 1e-6 && s < to - 1e-6)
            .map(([, p]) => p);
        return { path: [alongLine(path, from, w.closed), ...between, alongLine(path, to, w.closed)], closed: false };
    });
}

/** The gate of `w` area point `p` is in the opening of, or null. */
export function gateAt(w, p) {
    const near = ({ ends: [a, b] }) => {
        const d = [b[0] - a[0], b[1] - a[1]],
            t = ((p.x - a[0]) * d[0] + (p.y - a[1]) * d[1]) / Math.max(d[0] * d[0] + d[1] * d[1], 1e-9);
        return t < 0 || t > 1 ? Infinity : dist([p.x, p.y], [a[0] + d[0] * t, a[1] + d[1] * t]);
    };
    const spot = gateSpots(w).find(s => near(s) <= HALF + 0.2);
    return spot ? w.gates.find(g => g.id === spot.id) : null;
}

/** `w`'s next gate's number: one past its highest, so the module's door for a gate taken out isn't another's. */
export function nextGateId(w) {
    const ids = new Set((w.gates ?? []).map(g => g.id)),
        next = Math.max(0, ...ids) + 1;
    if (next <= GATE_ID_MAX) return next;
    for (let k = 1; ; k++) if (!ids.has(k)) return k;
}

/** Wall `w` with `gate` in it, in place of the one of its number, slid along at most `reach` metres to where there is room for
 *  it. Throws when there is none, saying why. */
export function withGate(w, gate, reach = 3) {
    const gates = w.gates ?? [],
        old = gates.some(g => g.id === gate.id),
        path = lineOf(w),
        long = lengthOf(path);
    const moved = by => {
        const at = gate.at + by / long,
            put = { ...gate, at: w.closed ? at - Math.floor(at) : Math.min(Math.max(at, 0), 1) },
            made = { ...w, gates: old ? gates.map(g => (g.id === gate.id ? put : g)) : [...gates, put] };
        checkGates(made, path);
        return made;
    };
    let why;
    for (let by = 0; by <= reach + 1e-9; by += 0.1)
        for (const side of by ? [by, -by] : [0])
            try {
                return moved(side);
            } catch (err) {
                why ??= err;
            }
    throw why;
}

/** Wall `w` as an area keeps it: its numbers to the millimetre, its fields alone (and its id, when it has one). */
export function wallRecord(w) {
    return {
        ...(w.id != null && { id: w.id }),
        points: w.points.map(p => p.map(metres)),
        ...(w.closed && { closed: true }),
        ...(w.corners?.length && { corners: [...w.corners] }),
        height: metres(w.height),
        style: w.style,
        ...(onBase(w) && { base: true }),
        // (only courses have a coping, and broad is the engine's own; leaves and iron grow no moss, a hedge no ivy)
        ...(w.style === 'coursed' && w.cap === 'pointed' && { cap: 'pointed' }),
        ...(w.wear > 0 && { wear: metres(w.wear) }),
        ...(w.moss > 0 && growsMoss(w) && { moss: metres(w.moss) }),
        ...(w.soil > 0 && { soil: metres(w.soil) }),
        ...(w.weeds > 0 && { weeds: metres(w.weeds) }),
        ...(w.ivy > 0 && growsIvy(w.style) && { ivy: metres(w.ivy) }),
        ...(w.textures?.length && { textures: [...w.textures] }),
        ...(w.brightness != null && w.brightness !== 1 && { brightness: metres(w.brightness) }),
        seed: w.seed,
        ...(w.gates?.length && {
            gates: w.gates.map(g => ({ id: g.id, kind: g.kind, at: Math.round(g.at * 1e6) / 1e6, ...(g.flip && { flip: true }) })),
        }),
    };
}

/** Whether area point (x, y) is in a chasm (nothing stands there). */
function inChasm(area, x, y) {
    if (!area.chasm || area.beyond(x, y)) return false;
    const { i, j } = area.sampleAt(x, y);
    return area.isChasm(i, j);
}

/** The ground along wall `w`, at even steps: `[left, middle, right]` heights to the centimetre, null in a chasm. */
export function wallProfile(area, w) {
    const path = lineOf(w),
        long = lengthOf(path),
        n = Math.min(PROFILE_MAX, Math.max(1, Math.ceil(long / PROFILE_STEP)));
    const height = (x, y) => (inChasm(area, x, y) ? null : Math.round(area.groundAt(x, y) * 100) / 100);
    const out = [];
    let k = 0,
        from = 0;
    for (let i = 0; i <= n; i++) {
        const s = (long * i) / n;
        while (k < path.length - 2 && from + dist(path[k], path[k + 1]) < s) from += dist(path[k], path[++k]);
        const [a, b] = [path[k], path[k + 1]],
            l = Math.max(dist(a, b), 1e-9),
            t = Math.min(Math.max((s - from) / l, 0), 1),
            [dx, dy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l],
            [x, y] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        out.push([1, 0, -1].map(side => height(x - dy * side * PROFILE_SIDE, y + dx * side * PROFILE_SIDE)));
    }
    return out;
}

/** The other walls of `list` that wall `w` may be joined to: those whose lines come within a wall's thickness of its own. */
function wallsBy(list, w) {
    const box = path => [0, 1].map(j => path.reduce(([lo, hi], p) => [Math.min(lo, p[j]), Math.max(hi, p[j])], [Infinity, -Infinity])),
        path = lineOf(w),
        ours = box(path);
    return list.filter(o => {
        if (o.id === w.id) return false;
        const theirs = lineOf(o);
        if (box(theirs).some(([lo, hi], j) => lo > ours[j][1] + 1 || hi < ours[j][0] - 1)) return false;
        return path.some(([x, y]) => nearestOnWall(o, { x, y }).distance < 1);
    });
}

/** The engine's request for wall `w`'s model over `area`'s ground as it is now (`GET /api/wall`), with the walls it may join. */
export function wallQuery(area, w) {
    const { id: _, ...fields } = wallRecord(w),
        order = area.walls.findIndex(o => o.id === w.id),
        others = wallsBy(area.walls, w).map(o => {
            const { points, closed, corners, height, style, gates } = wallRecord(o);
            return { points, closed, corners, height, style, gates, ...(area.walls.indexOf(o) > order && { later: true }) };
        });
    return `/api/wall?w=${encodeURIComponent(JSON.stringify({ ...fields, ground: wallProfile(area, w), ...(others.length && { others }) }))}`;
}

/** Wall `w` with its gates where they stood on `was` (its line then), if its line changed other than by moving whole: a point bent at
 *  one end leaves a gate at the other where it is. */
export function gatesKept(w, was) {
    const by = was?.points[0].map((v, j) => w.points[0][j] - v);
    const same =
        !was?.gates?.length ||
        !w.gates?.length ||
        (!was.closed === !w.closed &&
            `${was.corners ?? ''}` === `${w.corners ?? ''}` &&
            was.points.length === w.points.length &&
            was.points.every((p, k) => p.every((v, j) => Math.abs(w.points[k][j] - v - by[j]) < 0.002)));
    if (same) return w;
    const { gates, ...bare } = w,
        stood = new Map(gateSpots(was).map(s => [s.id, s.middle]));
    return gates.reduce((made, g) => {
        const [x, y] = stood.get(g.id);
        return withGate(made, { ...g, at: nearestOnWall(bare, { x, y }).at });
    }, bare);
}

/** The walls of `list` with an end in wall `was`, that end moved with it as it becomes `now`: those that change, and can. */
export function joinedTo(list, was, now) {
    const by = now.points[0].map((v, j) => v - was.points[0][j]),
        whole =
            now.points.length === was.points.length &&
            now.points.every((p, k) => p.every((v, j) => Math.abs(v - was.points[k][j] - by[j]) < 0.002));
    const out = [];
    for (const w of list) {
        if (w.id === was.id || w.closed) continue;
        const points = w.points.map((p, k) => {
            if (k && k < w.points.length - 1) return p;
            const { distance } = nearestOnWall(was, { x: p[0], y: p[1] });
            if (distance > JOINED) return p;
            if (whole) return [p[0] + by[0], p[1] + by[1]];
            const near = joinAt([now], { x: p[0], y: p[1] }, Infinity);
            return near ? [near.x, near.y] : p;
        });
        if (points.every((p, k) => dist(p, w.points[k]) < 0.001)) continue;
        try {
            const moved = wallRecord(gatesKept({ ...w, points }, w));
            checkWall(moved);
            out.push(moved);
        } catch {
            // (it can't follow: it stays where it is)
        }
    }
    return out;
}

/** Where an end of a wall put at area point `p` joins one of `list`, the walls it isn't: `{ id, x, y }`, on that wall's middle, clear
 *  of its ends and its gates; null when none is within `reach` metres. */
export function joinAt(list, p, reach = JOIN_REACH) {
    let best = null;
    for (const w of list) {
        const path = lineOf(w),
            long = lengthOf(path),
            { distance, at } = nearestOnWall(w, p);
        if (distance > reach || (best && best.distance <= distance)) continue;
        // its stretches between gates, a little in from their ends
        const gates = (w.gates ?? [])
            .map(g => [g.at * long - GATE_HALF[g.kind], g.at * long + GATE_HALF[g.kind]])
            .sort((a, b) => a[0] - b[0]);
        let free;
        if (w.closed && !gates.length) free = [[0, long]];
        else if (w.closed) free = gates.map((g, k) => [g[1], k + 1 < gates.length ? gates[k + 1][0] : gates[0][0] + long]);
        else free = [0, ...gates.map(g => g[1])].map((from, k) => [from, gates[k]?.[0] ?? long]);
        const room = w.closed && !gates.length ? 0 : JOIN_FROM_END,
            s = at * long;
        let to = null;
        for (const [a, b] of free)
            for (const q of w.closed ? [s, s + long, s - long] : [s]) {
                const t = Math.min(Math.max(q, a + room), b - room);
                if (to === null || Math.abs(t - q) < Math.abs(to.t - to.q)) to = { t, q };
            }
        // (in the middle of a gateway there is no wall to join)
        if (Math.abs(to.t - to.q) > Math.max(1, reach)) continue;
        const [x, y] = alongLine(path, to.t, w.closed);
        best = { id: w.id, x, y, distance };
    }
    return best && { id: best.id, x: best.x, y: best.y };
}

/** Where wall `w`'s line comes nearest to area point `p`: `{ distance, k, at }`, `k` the point of the wall it is after, `at` how
 *  far along the line it is (0 to 1). */
export function nearestOnWall(w, p) {
    const path = lineOf(w);
    let best = { distance: Infinity, k: 0, at: 0 },
        k = 0,
        before = 0;
    for (let i = 0; i + 1 < path.length; i++) {
        // (each of its points is on the line)
        if (k + 1 < w.points.length && dist(path[i], w.points[k + 1]) < 1e-6) k++;
        const [a, b] = [path[i], path[i + 1]],
            d = [b[0] - a[0], b[1] - a[1]],
            t = Math.min(Math.max(((p.x - a[0]) * d[0] + (p.y - a[1]) * d[1]) / Math.max(d[0] * d[0] + d[1] * d[1], 1e-9), 0), 1),
            distance = dist([p.x, p.y], [a[0] + d[0] * t, a[1] + d[1] * t]);
        if (distance < best.distance) best = { distance, k, at: before + t * dist(a, b) };
        before += dist(a, b);
    }
    return { ...best, at: best.at / Math.max(before, 1e-9) };
}

/** The wall of `list` that stands at area point `p`, the last drawn first; null when none. */
export function wallAt(list, p) {
    return list.findLast(w => nearestOnWall(w, p).distance <= HALF + 0.2) ?? null;
}
