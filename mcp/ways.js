// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Whether a player could walk the ground an edit made, by the editor's own rule for steep ground and deep water. Quick
// enough for every edit, and blind to objects, walls and the game's tile routes: check_paths has the last word on those.

import { SPACING, SHALLOW, MAX_RISE, TILE } from '../js/area.js';
import { bridgeLine } from '../js/bridgeline.js';
import { curvePath, curveProfile, curveReach } from '../js/roads.js';

/** Whether sample (i, j) and those beside it are walkable: a way one sample wide is too narrow for a creature. */
function open(a, i, j) {
    if (!a.walkable(i, j)) return false;
    for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
    ]) {
        const [p, q] = [i + di, j + dj];
        if (p >= 0 && q >= 0 && p < a.nx && q < a.ny && !a.walkable(p, q)) return false;
    }
    return true;
}

/** The samples walked to from near `from` (within `reach` m) while `inside(x, y)`: `{ seen: Set of indexes, first }`; null when
 *  nothing there can be stood on. `thin`: ways one sample wide too. */
export function walkedFrom(a, from, reach, inside, thin = false) {
    const stands = thin ? (i, j) => a.walkable(i, j) : (i, j) => open(a, i, j);
    const c = a.sampleAt(from.x, from.y),
        r = Math.ceil(reach / SPACING);
    let first = null,
        best = Infinity;
    for (let j = Math.max(0, c.j - r); j <= Math.min(a.ny - 1, c.j + r); j++)
        for (let i = Math.max(0, c.i - r); i <= Math.min(a.nx - 1, c.i + r); i++) {
            const d = Math.hypot(i * SPACING - from.x, j * SPACING - from.y);
            if (d <= reach && d < best && stands(i, j)) [first, best] = [j * a.nx + i, d];
        }
    if (first === null) return null;
    const seen = new Set([first]),
        todo = [first];
    while (todo.length) {
        const k = todo.pop(),
            i = k % a.nx,
            j = (k - i) / a.nx;
        for (const [p, q] of [
            [i + 1, j],
            [i - 1, j],
            [i, j + 1],
            [i, j - 1],
        ]) {
            const n = q * a.nx + p;
            if (p < 0 || q < 0 || p >= a.nx || q >= a.ny || seen.has(n)) continue;
            if (!inside(p * SPACING, q * SPACING) || !stands(p, q)) continue;
            seen.add(n);
            todo.push(n);
        }
    }
    return { seen, first };
}

/** Why the ground near (x, y) can't be walked, in a few words. */
function why(a, x, y) {
    const { i, j } = a.sampleAt(x, y);
    let rise = 0,
        deep = false,
        rock = false;
    for (let q = Math.max(0, j - 2); q <= Math.min(a.ny - 1, j + 2); q++)
        for (let p = Math.max(0, i - 2); p <= Math.min(a.nx - 1, i + 2); p++) {
            deep ||= a.depth(p, q) > SHALLOW;
            rock ||= a.void(p, q);
            const z = a.heights[q * a.nx + p];
            if (p > 0) rise = Math.max(rise, Math.abs(z - a.heights[q * a.nx + p - 1]));
            if (q > 0) rise = Math.max(rise, Math.abs(z - a.heights[(q - 1) * a.nx + p]));
        }
    if (deep) return 'deep water';
    if (rock) return 'solid rock';
    if (rise > MAX_RISE) return `ground ${Math.round((Math.atan(rise / SPACING) * 180) / Math.PI)} degrees steep (50 is the most)`;
    return 'too narrow a way';
}

/**
 * What stops a player walking the ramp from `from` to `to`, `width` m wide, and on to the ground past each end; [] when nothing
 * does. Each `{ at: { x, y }, why }`.
 */
export function rampStops(a, from, to, width) {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    if (len < 0.5) return [];
    const [ux, uy] = [(to.x - from.x) / len, (to.y - from.y) / len],
        half = width / 2,
        near = Math.max(1.25, half / 2),
        out = [];
    const along = (x, y) => (x - from.x) * ux + (y - from.y) * uy;
    const off = (x, y) => Math.abs((x - from.x) * -uy + (y - from.y) * ux);
    const spot = s => ({ x: from.x + ux * s, y: from.y + uy * s });
    const stop = (s, past = 0) => {
        const p = spot(s),
            q = spot(s + past);
        out.push({ at: p, why: why(a, q.x, q.y) });
    };
    // (the ramp's own strip first: a way round it isn't the ramp)
    const strip = walkedFrom(a, from, near, (x, y) => off(x, y) <= half && along(x, y) >= -half && along(x, y) <= len + half);
    if (!strip) stop(0);
    else {
        let far = 0;
        for (const k of strip.seen) far = Math.max(far, along((k % a.nx) * SPACING, Math.floor(k / a.nx) * SPACING));
        if (far < len - near) stop(far, SPACING);
    }
    // Past each end: the ground 2 to 4 m beyond the ramp's round end, where there is any within the area.
    for (const [p, s, way] of [
        [from, 0, -1],
        [to, len, 1],
    ]) {
        const reach = half + 4;
        const beyond = walkedFrom(a, p, near, (x, y) => Math.hypot(x - p.x, y - p.y) <= reach);
        if (!beyond) {
            if (!out.some(o => Math.hypot(o.at.x - p.x, o.at.y - p.y) < near)) stop(s);
            continue;
        }
        const past = [...beyond.seen].some(k => {
            const [x, y] = [(k % a.nx) * SPACING, Math.floor(k / a.nx) * SPACING];
            return Math.hypot(x - p.x, y - p.y) >= half + 1.5 && (along(x, y) - s) * way > -half;
        });
        const q = spot(s + way * reach);
        if (!past && q.x >= 0 && q.y >= 0 && q.x <= a.sizeX && q.y <= a.sizeY) stop(s, way * (half + 0.6));
    }
    return out;
}

/** The width (m) from which a ramp is safe wherever it crosses the tiles' lines. */
const WIDE_RAMP = 8;

/**
 * Whether the game's tiles may close the ramp from `from` to `to`, though its ground can be walked: they join only at fixed points
 * along their lines, so a way under 8 m wide between drops is safe along the middle of a row of tiles or centred on their line,
 * and often shut beside one or at an angle (found by the engine's path check over a cliff, 5 to 10 m wide).
 */
export function tilesMayShut(a, from, to, width) {
    const [dx, dy] = [to.x - from.x, to.y - from.y],
        len = Math.hypot(dx, dy);
    if (width >= WIDE_RAMP || len < 0.5) return false;
    // (with open ground beside it there is a way round)
    const beside = side => {
        for (let s = 0; s <= len; s += SPACING) {
            const x = from.x + (dx * s - side * dy * (width / 2 + 0.5)) / len,
                y = from.y + (dy * s + side * dx * (width / 2 + 0.5)) / len;
            if (x < 0 || y < 0 || x > a.sizeX || y > a.sizeY) return true;
            const { i, j } = a.sampleAt(x, y);
            if (!a.walkable(i, j)) return true;
        }
        return false;
    };
    if (!beside(1) || !beside(-1)) return false;
    if (Math.min(Math.abs(dx), Math.abs(dy)) > 0.5) return true;
    const across = Math.abs(dx) < Math.abs(dy) ? from.x : from.y,
        off = Math.abs(across - Math.round(across / TILE) * TILE);
    return off > 0.5 && off < width / 2 + 0.5;
}

/** Whether a player standing at `at` can walk `far` metres off from there: null when so, else why not. `thin`: by a way one sample
 *  wide too, which the game walks where it leaves room (check_paths says). */
export function shutIn(a, at, far, thin = false) {
    const w = walkedFrom(a, at, 1.5, (x, y) => Math.hypot(x - at.x, y - at.y) <= far + SPACING * 2, thin);
    if (!w) return why(a, at.x, at.y);
    let last = at,
        most = 0;
    for (const k of w.seen) {
        const p = { x: (k % a.nx) * SPACING, y: Math.floor(k / a.nx) * SPACING },
            d = Math.hypot(p.x - at.x, p.y - at.y);
        if (d >= far) return null;
        if (d > most) [last, most] = [p, d];
    }
    return why(a, last.x, last.y);
}

/** How far past a road's edge (m) a player steps aside to pass. */
const ASIDE = 1.5;
/** A stop this near (m) one there was before is the same. */
const NEAR = 3;
/** The most places told for one road. */
const STOPS_MAX = 4;

/**
 * Where a player walking road `road` from end to end is stopped, on it or up to ASIDE beside it: each `{ at: { x, y }, why }`, in order; []
 * when nowhere. Its bridges are walked over.
 */
export function roadStops(a, road) {
    const path = curvePath(road.anchors),
        along = new Map(),
        places = [];
    let s = 0;
    path.forEach((p, n) => {
        if (n) s += Math.hypot(p.x - path[n - 1].x, p.y - path[n - 1].y);
        if (p.x < 0 || p.y < 0 || p.x > a.sizeX || p.y > a.sizeY) return;
        places.push({ ...p, s });
    });
    const f = curveReach(a, path, road, curveProfile(road), ASIDE);
    for (const [n, k] of f.keys.entries()) along.set(k, f.s[n]);
    const bridges = (a.bridges ?? []).map(b => [bridgeLine(b), b.width / 2]),
        bridged = (x, y) =>
            bridges.some(([line, r]) => {
                const f = line.frame(x, y);
                return f.along > -1 && f.along < line.length + 1 && Math.abs(f.across) <= r;
            });
    const walks = k => {
        const i = k % a.nx,
            j = (k - i) / a.nx;
        return bridged(i * SPACING, j * SPACING) || open(a, i, j);
    };
    const near = p => {
        const { i, j } = a.sampleAt(p.x, p.y);
        for (const [di, dj] of [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
        ]) {
            const [q, r] = [i + di, j + dj],
                k = r * a.nx + q;
            if (q >= 0 && r >= 0 && q < a.nx && r < a.ny && along.has(k) && walks(k)) return k;
        }
        return -1;
    };
    const out = [],
        end = places.at(-1)?.s ?? 0,
        // (a sliver of shore between two is no place of its own)
        stop = p => {
            const last = out.at(-1)?.at;
            if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= NEAR) out.push({ at: { x: p.x, y: p.y }, why: why(a, p.x, p.y) });
        };
    // (from the first place that can be stood on, as far as it goes; then from the next one past where it stopped)
    let reached = null;
    for (const p of places) {
        if (reached !== null && p.s <= reached + SPACING) continue;
        const first = near(p);
        if (first < 0) continue;
        if (reached !== null) {
            stop(places.find(q => q.s > reached) ?? p);
            if (out.length >= STOPS_MAX) return out;
        }
        const seen = new Set([first]),
            todo = [first];
        reached = p.s;
        while (todo.length) {
            const k = todo.pop(),
                i = k % a.nx;
            reached = Math.max(reached, along.get(k));
            for (const n of [i + 1 < a.nx ? k + 1 : -1, i > 0 ? k - 1 : -1, k + a.nx, k - a.nx])
                if (along.has(n) && !seen.has(n) && walks(n)) {
                    seen.add(n);
                    todo.push(n);
                }
        }
    }
    // (nothing past there can be stood on)
    if (reached !== null && reached < end - ASIDE - SPACING) stop(places.find(q => q.s > reached));
    return out;
}

/** The stops of `a`'s roads (roadStops) by the road's id: read before an edit, for stopsReport after it. */
export const stopsOf = a => new Map(a.curves.filter(c => c.featureKind === 'road').map(c => [c.id, roadStops(a, c)]));

/** What an edit's answer says of `a`'s roads that `before` it (stopsOf's) could be walked: `stops_players`; {} when they still can. */
export function stopsReport(a, before) {
    const r = v => Math.round(v * 10) / 10,
        stops = [...stopsOf(a)].flatMap(([road, list]) =>
            list
                .filter(s => !before.get(road)?.some(o => Math.hypot(o.at.x - s.at.x, o.at.y - s.at.y) < NEAR))
                .map(s => ({ road, at: { x: r(s.at.x), y: r(s.at.y) }, why: s.why })),
        );
    return stops.length ? { stops_players: stops } : {};
}
