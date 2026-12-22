// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Dry-stone walls (Draw > Wall): `{ id, points: [[x, y], ...], closed?, height, style, cap?, seed }` in area metres, the points
// its middle runs through in a smooth curve, `closed` round to the first. The engine lays every stone (its wall.rs), bakes them
// into the tiles and blocks walking along the line; this file holds what the editor checks and asks the engine for.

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
    if (!w || typeof w !== 'object') throw new Error('a wall is { points, closed, height, style, cap, seed }');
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

/** Where wall `w`'s line comes nearest to area point `p`: `{ distance, k }`, `k` the point of the wall it is after. */
export function nearestOnWall(w, p) {
    const path = wallLine(w.points, w.closed);
    let best = { distance: Infinity, k: 0 },
        k = 0;
    for (let i = 0; i + 1 < path.length; i++) {
        // (each of its points is on the line)
        if (k + 1 < w.points.length && dist(path[i], w.points[k + 1]) < 1e-6) k++;
        const [a, b] = [path[i], path[i + 1]],
            d = [b[0] - a[0], b[1] - a[1]],
            t = Math.min(Math.max(((p.x - a[0]) * d[0] + (p.y - a[1]) * d[1]) / Math.max(d[0] * d[0] + d[1] * d[1], 1e-9), 0), 1),
            distance = dist([p.x, p.y], [a[0] + d[0] * t, a[1] + d[1] * t]);
        if (distance < best.distance) best = { distance, k };
    }
    return best;
}

/** The wall of `list` that stands at area point `p`, the last drawn first; null when none. */
export function wallAt(list, p) {
    return list.findLast(w => nearestOnWall(w, p).distance <= HALF + 0.2) ?? null;
}
