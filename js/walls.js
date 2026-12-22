// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Dry-stone walls (Draw > Wall): `{ id, points: [[x, y], ...], closed?, height, style, cap?, seed, gates? }` in area metres, the
// points its middle runs through in a smooth curve, `closed` round to the first. The engine lays every stone (its wall.rs), bakes
// them into the tiles and blocks walking along the line; this file holds what the editor checks and asks the engine for.
// `gates`: `[{ id, kind, at, flip? }]`, the ways through it, `at` how far along its line each middle is (0 to 1).

/** How far (m) a wall stands out of the ground: the engine's HEIGHT. */
export const WALL_HEIGHT_MIN = 0.6;
export const WALL_HEIGHT_MAX = 1.8;
export const WALL_HEIGHT_DEFAULT = 1.2;
/** The most points a wall runs through (the engine's MAX_POINTS) and the least between two (its APART_MIN). */
export const WALL_POINTS_MAX = 64;
const APART_MIN = 0.5;
/** The shortest and longest wall (m), as the engine's. */
const LENGTH_MIN = 1.2;
const LENGTH_MAX = 400;
/** At most this many walls an area. */
export const WALLS_MAX = 128;
/** `coursed`: squared stones in rows under a coping (ajh's); `rough`: weathered rubble with loose stones on top. */
export const WALL_STYLES = ['coursed', 'rough'];
/** A coursed wall's coping. */
export const WALL_CAPS = ['broad', 'pointed'];
/** What a wall's gate may be: the game's own doors between posts, or a plain way through. */
export const GATE_KINDS = ['field', 'garden', 'iron', 'gap'];
/** Half how much of the wall's line (m) each takes, posts and all (the engine's GateKind::half). */
const GATE_HALF = { field: 2.125, garden: 1.325, iron: 1.46, gap: 1 };
/** The most gates a wall has and the most a gate's number is; the least wall (m) beside a gate, and how much shorter than the
 *  line under it a gate's straight line may be (each the engine's, a little over: its line is cut finer than this one). */
export const GATES_MAX = 32;
const GATE_ID_MAX = 999;
const GATE_WALL_MIN = 1.21;
const GATE_BEND = 0.986;
/** Half how thick (m) a wall is at its foot (the engine's FOOT_THICK): a bend tighter than this folds its inner face. */
const HALF = 0.425;
/** A wall's line has a point at least this often (m) here; the engine cuts it finer. */
const LINE_STEP = 0.25;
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

/** The line a wall's middle runs along through `points` (Catmull-Rom, as the engine's fit.rs Line): `[[x, y], ...]`. */
export function wallLine(points, closed) {
    const n = points.length;
    if (n < 2) return points.map(p => [...p]);
    if (n === 2 && !closed) {
        const steps = Math.max(1, Math.ceil(dist(...points) / LINE_STEP)),
            [a, b] = points;
        return Array.from({ length: steps + 1 }, (_, k) => [0, 1].map(j => a[j] + ((b[j] - a[j]) * k) / steps));
    }
    const at = i => points[closed ? (i + n) % n : Math.min(Math.max(i, 0), n - 1)];
    const out = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
        const [b, c] = [at(i), at(i + 1)],
            [a, d] = [eased(at(i - 1), b, c), eased(at(i + 2), c, b)],
            steps = Math.max(4, Math.ceil(dist(b, c) / LINE_STEP));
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

/** The length (m) of line `path`. */
const lengthOf = path => path.reduce((sum, p, k) => (k ? sum + dist(path[k - 1], p) : 0), 0);

/** Wall `w`'s length (m). */
export const wallLength = w => lengthOf(wallLine(w.points, w.closed));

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
    if (!finite(w.height) || w.height < WALL_HEIGHT_MIN || w.height > WALL_HEIGHT_MAX)
        throw new Error(`a wall is ${WALL_HEIGHT_MIN} to ${WALL_HEIGHT_MAX} m high`);
    if (!WALL_STYLES.includes(w.style)) throw new Error(`a wall's style is ${WALL_STYLES.join(' or ')}`);
    if (w.cap !== undefined && !WALL_CAPS.includes(w.cap)) throw new Error(`a wall's coping is ${WALL_CAPS.join(' or ')}`);
    if (!Number.isInteger(w.seed) || w.seed < 0 || w.seed > 0xffffffff) throw new Error("a wall's seed is a whole number");
    const next = w.closed ? [...w.points.slice(1), w.points[0]] : w.points.slice(1);
    if (next.some((p, k) => dist(w.points[k], p) < APART_MIN)) throw new Error(`a wall's points are at least ${APART_MIN} m apart`);
    // (each point is a millimetre's rounding from where it is checked: what fits here fits as saved)
    const path = wallLine(w.points, w.closed),
        long = lengthOf(path);
    if (long < LENGTH_MIN) throw new Error(`a wall is at least ${LENGTH_MIN} m long`);
    if (long > LENGTH_MAX) throw new Error(`a wall is at most ${LENGTH_MAX} m long: draw it as two`);
    if (crosses(path, w.closed)) throw new Error('a wall can’t cross itself: draw it as two');
    for (const by of [HALF, -HALF]) {
        const face = beside(path, by, w.closed);
        const back = face.some((p, k) => {
            if (!k) return false;
            const [q, a, b] = [face[k - 1], path[k - 1], path[k]];
            return (p[0] - q[0]) * (b[0] - a[0]) + (p[1] - q[1]) * (b[1] - a[1]) < 0;
        });
        if (back || crosses(face, w.closed)) throw new Error('a bend is too tight for a wall: spread its points out');
    }
    checkGates(w, path);
}

/** Throws when `w`'s gates aren't ones its line (`path`) has room for, saying why. */
export function checkGates(w, path = wallLine(w.points, w.closed)) {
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
        spans = w.gates
            .map(g => ({ g, from: g.at * long - GATE_HALF[g.kind], to: g.at * long + GATE_HALF[g.kind] }))
            .sort((a, b) => a.from - b.from);
    spans.forEach((s, k) => {
        const before = k ? spans[k - 1].to : w.closed ? spans.at(-1).to - long : 0,
            after = k + 1 < spans.length ? spans[k + 1].from : w.closed ? spans[0].from + long : long;
        if (s.from - before < GATE_WALL_MIN || after - s.to < GATE_WALL_MIN)
            throw new Error(`gate ${s.g.id} needs 1.2 m of wall on each side: move it away from the wall’s end or the next gate`);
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
    const path = wallLine(w.points, w.closed),
        long = lengthOf(path);
    return w.gates.map(({ id, kind, at }) => {
        const ends = [-1, 1].map(s => alongLine(path, at * long + s * GATE_HALF[kind], w.closed));
        return { id, kind, middle: [0, 1].map(j => (ends[0][j] + ends[1][j]) / 2), ends };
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
        path = wallLine(w.points, w.closed),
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
        height: metres(w.height),
        style: w.style,
        // (rubble has no coping, and broad is the engine's own)
        ...(w.style === 'coursed' && w.cap === 'pointed' && { cap: 'pointed' }),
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
    const path = wallLine(w.points, w.closed),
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

/** The engine's request for wall `w`'s model over `area`'s ground as it is now (`GET /api/wall`). */
export function wallQuery(area, w) {
    const { id: _, ...fields } = wallRecord(w);
    return `/api/wall?w=${encodeURIComponent(JSON.stringify({ ...fields, ground: wallProfile(area, w) }))}`;
}

/** Where wall `w`'s line comes nearest to area point `p`: `{ distance, k, at }`, `k` the point of the wall it is after, `at` how
 *  far along the line it is (0 to 1). */
export function nearestOnWall(w, p) {
    const path = wallLine(w.points, w.closed);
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
