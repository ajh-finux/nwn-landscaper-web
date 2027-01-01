// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Falling water as the export makes it (the engine's generator/falls.rs, ported so the view shows it): a fall is wherever water
// at one level reaches, across dry ground, water at least MIN_DROP lower (a pond spilling over a cliff, a stepped stream,
// cascades over ledges), and along each lip drawn with Draw > Waterfall (waterfalls.js). From each such sample the water runs
// level over its shelf to the brink, then is thrown off and falls, resting on ledges and thrown on again from their edges,
// down to the lower water (or, for a drawn fall, to level ground or its height). The view draws each column as a strip of
// water a sample wide; the game draws the same line as a moving sheet.

import { SPACING } from './area.js';
import * as dm from './dmath.js';
import { coverMouths, fallLands, hoodTop, mouthFall, mouthFloor } from './entrance.js';

/** A drop shorter than this (m) between two waters is a step in a stream, not a fall. */
export const MIN_DROP = 1.0;
const REACH = 40,
    STEP = 0.05,
    BANK = 0.1,
    BRINK = 0.3,
    LIP_SPEED = 1.1,
    OFF_ROCK = 0.12,
    LEDGE_MAX = 4,
    LAND_LEVEL = 0.25,
    LAND_RUN = 1,
    OVERLAP = 0.3,
    // How thick the water lies on the dry lip it runs over from its edge to the brink.
    FILM = 0.03,
    // How far under the upper water the sheet lies up to that edge.
    DIP = 0.03,
    // How far past its last column a found fall's side reaches at most, and how much further at its foot a metre it drops; how
    // wide it fades out over at least.
    ROOM = 1.5,
    SPREAD = 0.15,
    SOFT = 0.3,
    // A side's columns landing this much further on than those beside them run down the bank, and how many of them at most.
    STRAY = 1,
    STRAYS = 3,
    // The fastest the water is thrown off the edge over a cave's mouth, to fall clear of the rock over it, by how much down and out
    // (its ragged lip comes further out between the columns than on them), and how far beside the mouth the fall still leaves
    // faster, less and less, so it stays one sheet.
    THROW_MAX = 3,
    THROW_CLEAR = 0.3,
    THROW_OUT = 0.2,
    THROW_BESIDE = 2.5,
    // How far either side of a column's line the rock it runs down is looked at: so the sheet's sides stand off a side wall.
    BESIDE = 0.85;
/** Points a column keeps, evenly along it. */
export const ROWS = 24;
/** The most columns the view draws (a huge lake's every shore sample). */
const COLUMNS_MAX = 20000;
/** The diagonals, tried where the grid's own ways find no fall straight off the edge: down a narrow stream running across the
 *  grid every way along it is into a bank or more stream (falls.rs DIAGONALS). */
const DIAGONALS = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
];

/** How far (the cosine, 40°) a sample's one found fall along the grid may face off its edge before the diagonals are tried
 *  too (falls.rs SIDEWAYS). */
const SIDEWAYS = 0.766;

/** The found column from wet sample (i, j), its water at `top`, out across its dry neighbour a grid step `step` away, if it
 *  falls to lower water (falls.rs `found`). */
function found(t, i, j, step, top) {
    if (t.water((i + step[0]) * SPACING, (j + step[1]) * SPACING) !== null) return null;
    // (a diagonal between two samples of a bank standing over the water: through the bank)
    const bank = (a, b) => t.water(a * SPACING, b * SPACING) === null && t.ground(a * SPACING, b * SPACING) > top + BANK;
    if (step[0] && step[1] && bank(i + step[0], j) && bank(i, j + step[1])) return null;
    const l = dm.hypot(...step),
        dir = [step[0] / l, step[1] / l],
        c = march(t, [i * SPACING, j * SPACING], dir, top);
    return c && { ...c, dir, step };
}

/** found along diagonal `step`, but not where a bank holds the water straight ahead and the sample beside (i, j) falls that way
 *  itself (falls.rs `slantwise`): that water runs along the shore to the lip beside. */
function slantwise(t, i, j, step, top) {
    const [di, dj] = step,
        bank = (a, b) => t.water(a * SPACING, b * SPACING) === null && t.ground(a * SPACING, b * SPACING) > top + BANK,
        falls = (a, b, d) => {
            const l = t.water(a * SPACING, b * SPACING);
            return l !== null && found(t, a, b, d, l) !== null;
        };
    if ((bank(i, j + dj) && falls(i + di, j, [0, dj])) || (bank(i + di, j) && falls(i, j + dj, [di, 0]))) return null;
    return found(t, i, j, step, top);
}

/** The ground and the water's surface (null: dry) at area point (x, y) of `area`, as the engine reads them (past the edge the
 *  band's, its halo, as far as it reaches; a cave's hood rock), and the metres between its samples. */
export function terrainOf(area) {
    const n = area.nx,
        ny = area.ny,
        band = area.band,
        height = (x, y) => area.heightAt(x, y),
        entrances = area.entrances ?? [];
    return {
        spacing: SPACING,
        ground: (x, y) => {
            const g = area.groundAt(x, y),
                hood = entrances.length ? hoodTop(entrances, x, y, height) : null;
            return hood === null ? g : Math.max(g, hood);
        },
        lands: (x, y, z) => entrances.length > 0 && fallLands(entrances, x, y, z),
        mouth: entrances.length ? (x, y) => mouthFloor(entrances, x, y) : null,
        hood: (x, y) => entrances.length > 0 && hoodTop(entrances, x, y, height) !== null,
        water: (x, y) => {
            const i = Math.round(x / SPACING),
                j = Math.round(y / SPACING);
            let l;
            if (i >= 0 && j >= 0 && i < n && j < ny) l = area.surfaceLevel[j * n + i];
            else if (band) {
                const bi = Math.min(band.nx - 1, Math.max(0, i + band.n)),
                    bj = Math.min(band.ny - 1, Math.max(0, j + band.n));
                l = band.surfaceLevel[bj * band.nx + bi];
            } else l = area.surfaceLevel[Math.min(ny - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
            return Number.isNaN(l) ? null : l;
        },
    };
}

/** The highest ground on the straight line from `a` to `b`: at both ends and wherever it crosses a line of samples, so a
 *  sill a sample wide is never stepped over. */
function peak(t, a, b) {
    let top = Math.max(t.ground(...a), t.ground(...b));
    const s = t.spacing;
    if (s)
        for (const c of [0, 1]) {
            const lo = Math.min(a[c], b[c]),
                hi = Math.max(a[c], b[c]);
            if (hi <= lo) continue;
            for (let k = Math.ceil(lo / s); k * s <= hi; k++) {
                const f = (k * s - a[c]) / (b[c] - a[c]);
                top = Math.max(top, t.ground(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f));
            }
        }
    return top;
}

/** How fast water leaves the edge at `start` (a point), `z` high, falling the way `dir`: as off any edge, but over a cave's mouth
 *  fast enough to fall in one sheet clear of the rock over the mouth and beside it (falls.rs `throw_speed`). */
function throwSpeed(t, start, dir, z) {
    if (!t.mouth) return LIP_SPEED;
    let speed = LIP_SPEED;
    for (let k = -4; k <= 4; k++) {
        const b = k * 0.5;
        for (let q = 1; q <= 60; q++) {
            const d = q * 0.1,
                x = start[0] + dir[0] * d - dir[1] * b,
                y = start[1] + dir[1] * d + dir[0] * b,
                floor = t.mouth(x, y);
            if (floor === null) continue;
            const g = t.ground(x, y);
            if (g < floor + 1 || z - g < MIN_DROP) continue;
            const over = (d + THROW_OUT) / Math.sqrt((z - g - OFF_ROCK - THROW_CLEAR) / 4.9);
            speed = Math.max(speed, LIP_SPEED + (over - LIP_SPEED) * (1 - Math.abs(b) / THROW_BESIDE));
        }
    }
    return Math.min(speed, THROW_MAX);
}

/**
 * The column from area point `start` the way `dir` (unit), its water at `top`: `{ points: [[x, y, z]...], foot, wet }`, or
 * null where no water falls there. `height`: a drawn fall's (0: to level ground); undefined: a found fall, which must land in
 * lower water, or before a cave behind it.
 */
export function march(t, start, dir, top, height) {
    const drawn = height !== undefined,
        at = d => [start[0] + dir[0] * d, start[1] + dir[1] * d],
        // The lowest the water may run at `d`, coming down from `z`: off the highest rock across its width, but never more than a
        // stand-off over where it is or over its own water. Rock beside it standing higher is a wall it passes: taken as its
        // floor, a bank beside a stream's step lifted the sheet metres up the bank. Nor does rock beside it lift it above where it
        // came from: over a narrow stream's brink it stood up in a hump.
        floor = (d, z, thrown = false) => {
            const [x, y] = at(d),
                cap = Math.min(z, top) + OFF_ROCK + BANK,
                rock = k => t.ground(x - dir[1] * k * BESIDE, y + dir[0] * k * BESIDE) + OFF_ROCK;
            let f = Math.min(rock(0), cap);
            // (before a cave it falls clear of the rock cut away beside it, and so where it is thrown over one)
            if (thrown || (!drawn && t.lands?.(x, y, f))) return f;
            for (const k of [-1, -0.5, 0.5, 1]) if (rock(k) <= cap) f = Math.max(f, Math.min(z, rock(k)));
            return f;
        },
        line = [];
    for (let d = -OVERLAP; d < -1e-4; d += STEP) line.push([...at(d), top + 0.02]);
    let brink = null,
        land = 0,
        // (how high the ground has come on the way to the brink, and where)
        shore = [-Infinity, 0],
        foot = null,
        wet = false,
        z = top + 0.02,
        flight = null,
        ledge = 0,
        levelRun = 0;
    for (let d = 0; d <= REACH; d += STEP) {
        const [x, y] = at(d),
            g = t.ground(x, y),
            water = t.water(x, y);
        if (brink === null) {
            if ((d > 0 ? peak(t, at(d - STEP), [x, y]) : g) > top + BANK) return null;
            // Out over its dry lip the water lies on it as a film, up to the brink.
            if (!drawn && g > shore[0] && shore[0] < top - DIP - FILM) shore = [g, d];
            if (!drawn && g >= top - DIP - FILM) z = Math.min(top + BANK, Math.max(top - DIP, g + FILM));
            // (the bed under the upper water is no brink, nor where it rises to the lip)
            if (g < top - BRINK && (water === null || water < top - MIN_DROP) && t.ground(...at(d + STEP)) <= g) {
                brink = d;
                flight = [d, z, throwSpeed(t, [x, y], dir, z)];
            }
        } else {
            const lower = water !== null && water < top - MIN_DROP;
            if (water !== null && !lower && !drawn) return null;
            // (ground past the brink standing over its water: a hump it can't run over)
            if (g > top + BANK) return null;
            if (flight) {
                const s = (d - flight[0]) / flight[2],
                    f = floor(d, z, flight[2] > LIP_SPEED);
                z = flight[1] - 4.9 * s * s;
                if (z < f) {
                    z = f;
                    flight = null;
                }
            } else {
                // (a rise it can't climb holds it back; a cave's hood standing out of the rock it runs down, it runs over)
                if (g + OFF_ROCK > z + BANK) {
                    if (!t.hood?.(x, y)) return null;
                    z = g + OFF_ROCK;
                }
                z = floor(d, z);
                const ahead = t.ground(...at(d + STEP));
                if (ahead < g - STEP * 0.5) {
                    // (off a ledge's edge as off the brink, or down again within a metre of the brink; down steep rock as fast as it runs)
                    const behind = Math.max(0, (t.ground(...at(d - STEP)) - g) / STEP),
                        speed = behind < 1 || top - z < 1 ? throwSpeed(t, [x, y], dir, z) : LIP_SPEED,
                        lead = ((behind >= 1 && speed > LIP_SPEED ? 0 : behind) * speed * speed) / 9.8;
                    flight = [d - lead, z + 4.9 * dm.sq(lead / speed), speed];
                    levelRun = 0;
                }
                // (a cave's hood is no ground to land on: the water runs on over it and off its lip)
                if (Math.abs(ahead - g) < LAND_LEVEL * STEP && !t.hood?.(x, y)) {
                    ledge += STEP;
                    levelRun += STEP;
                } else levelRun = 0;
                const lands = drawn || !!t.lands?.(x, y, g),
                    // (before a cave the level ground is its apron, half a metre of it left past the sheet)
                    run = drawn ? LAND_RUN : LAND_RUN / 2;
                if (!lands && ledge > LEDGE_MAX) return null;
                if (lands && top - z >= MIN_DROP && levelRun >= run) {
                    // (where the level ground begins; on to where the water is down on it, past rock standing over it)
                    let k = Math.round((d - run + OVERLAP) / STEP);
                    const low = t.ground(...at(k * STEP - OVERLAP)) + OFF_ROCK + 0.05;
                    while (k + 1 < line.length && line[k][2] > Math.min(low, g + OFF_ROCK + 0.05)) k++;
                    land = k * STEP - OVERLAP;
                    const [fx, fy] = at(land);
                    foot = [fx, fy, t.ground(fx, fy)];
                    line.length = Math.min(line.length, k + 1);
                    break;
                }
            }
            // Landed in lower water: once down to it, not where it first passes over it.
            if (lower && (!flight || z <= water + 0.02)) {
                foot = [x, y, water];
                land = d;
                wet = true;
                line.push([x, y, water + 0.02]);
                break;
            }
            if (drawn && height > 0 && top - z >= height) {
                foot = [x, y, top - height];
                line.push(foot.slice());
                break;
            }
        }
        line.push([x, y, z]);
    }
    if (brink === null || !foot || top - foot[2] < MIN_DROP) return null;
    // (under the upper water up to its shore: over it, it hid that water)
    if (shore[1] > 0)
        for (let k = 0; k < line.length && -OVERLAP + k * STEP < shore[1] - 1e-4; k++) line[k][2] = Math.min(line[k][2], top - DIP);
    if (wet) for (const p of line) p[2] = Math.max(p[2], foot[2] + 0.02);
    // A found fall's room to the right of its flow and the left: how far the water reaches, at its lip and at its foot (falls.rs).
    const reach = (d, k, z) => {
            const [x, y] = at(d);
            let n = 0;
            while (n < Math.round(ROOM / STEP) && t.ground(x + dir[1] * k * (n + 1) * STEP, y - dir[0] * k * (n + 1) * STEP) < z) n++;
            return n * STEP;
        },
        room = drawn
            ? null
            : [1, -1].map(k => {
                  const lip = Math.min(reach(0, k, top), reach((shore[1] + brink) / 2, k, top + FILM));
                  return [lip, Math.min(reach(land, k, foot[2]), lip + SPREAD * (top - foot[2]))];
              });
    return { points: resample(line), foot, wet, start, brink, room };
}

/** Line `line` as ROWS points evenly along it. */
function resample(line) {
    const along = [0];
    for (let k = 1; k < line.length; k++) along.push(along[k - 1] + dm.hypot(...[0, 1, 2].map(c => line[k][c] - line[k - 1][c])));
    const total = along.at(-1),
        out = [];
    let k = 0;
    for (let r = 0; r < ROWS; r++) {
        const want = (total * r) / (ROWS - 1);
        while (k + 2 < along.length && along[k + 1] < want) k++;
        const f = Math.min(1, Math.max(0, (want - along[k]) / Math.max(1e-6, along[k + 1] - along[k])));
        out.push([0, 1, 2].map(c => line[k][c] + (line[Math.min(k + 1, line.length - 1)][c] - line[k][c]) * f));
    }
    return out;
}

/** The points of drawn lip `lip` ([x, y]...) a sample apart, with the way it falls (to the lower side, the same all along) and
 *  the water's level there (else 4 cm over the ground): [[x, y], [dx, dy], top]. */
export function lipPoints(t, lip) {
    const pts = [];
    for (let k = 0; k + 1 < lip.length; k++) {
        const [a, b] = [lip[k], lip[k + 1]],
            len = dm.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-4) continue;
        const n = Math.max(1, Math.round(len / SPACING)),
            normal = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
        for (let q = 0; q < n; q++) {
            const f = (q + 0.5) / n;
            pts.push([[a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], normal]);
        }
    }
    let lower = 0;
    for (const [p, n] of pts) lower += t.ground(p[0] - n[0] * 2, p[1] - n[1] * 2) - t.ground(p[0] + n[0] * 2, p[1] + n[1] * 2);
    const sign = lower > 0 ? 1 : -1;
    return pts.map(([p, n]) => [p, [n[0] * sign, n[1] * sign], t.water(p[0], p[1]) ?? t.ground(p[0], p[1]) + 0.04]);
}

/** Every column of `area`'s falls, found and drawn, with the way it falls: `[{ points, foot, wet, dir }]`. */
export function fallColumns(area) {
    const t = terrainOf(area),
        n = area.nx,
        out = [];
    if (area.water.length) {
        const s = area.surfaceLevel;
        // (from the samples in its tiles: the last row and column lie on its edge, in none)
        for (let j = 0; j < area.ny - 1 && out.length < COLUMNS_MAX; j++)
            for (let i = 0; i < n - 1; i++) {
                const top = s[j * n + i];
                if (Number.isNaN(top)) continue;
                const was = out.length;
                for (const [di, dj] of [
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1],
                ]) {
                    // (a neighbour past the edge is the band's, as the engine's halo)
                    if (t.water((i + di) * SPACING, (j + dj) * SPACING) !== null) continue;
                    const c = march(t, [i * SPACING, j * SPACING], [di, dj], top);
                    if (c) out.push({ ...c, dir: [di, dj], step: [di, dj] });
                }
                // (none along the grid: along its diagonals, as falls.rs grid_columns)
                if (out.length === was)
                    for (const d of DIAGONALS) {
                        const c = slantwise(t, i, j, d, top);
                        if (c) out.push(c);
                    }
            }
    }
    for (const f of area.curves)
        if (f.featureKind === 'waterfall')
            for (const [p, dir, top] of lipPoints(t, f.lip)) {
                const c = march(t, p, dir, top, f.height ?? 0);
                if (c) out.push({ ...c, dir });
            }
    return out;
}

/**
 * The columns the view draws for `area`'s falls: `cols` (fallColumns'), but each sample's found falls that face about the same
 * way as one, falling straight off the water's edge, not along the grid (the engine's falls.rs `sheet_columns`); along the grid
 * a diagonal edge drew a pane a sample wide each way at every step, crossed at odd angles.
 */
export function sheetColumns(area, cols = fallColumns(area)) {
    const t = terrainOf(area),
        bySample = new Map(),
        out = [];
    for (const c of cols) {
        // (a drawn fall's columns as they are)
        if (!c.step || c.start[0] % SPACING || c.start[1] % SPACING) {
            out.push(c);
            continue;
        }
        const k = `${Math.round(c.start[0] / SPACING)},${Math.round(c.start[1] / SPACING)}`;
        if (!bySample.has(k)) bySample.set(k, []);
        bySample.get(k).push(c);
    }
    for (const [k, here] of bySample) {
        const [i, j] = k.split(',').map(Number),
            top = t.water(i * SPACING, j * SPACING),
            // (a diagonal found where the grid's ways found none is tried again below, only facing the edge)
            axis = here.filter(c => !c.step[0] || !c.step[1]);
        // The way the edge faces out: away from the low ground and lower water within 6 samples (high banks don't count); that
        // far, a narrow stream's step falls on down the stream, not fanned out round its lip's curve.
        let nx = 0,
            ny = 0;
        for (let dj = -6; dj <= 6; dj++)
            for (let di = -6; di <= 6; di++) {
                const d2 = di * di + dj * dj;
                if (!d2 || d2 > 36) continue;
                const x = (i + di) * SPACING,
                    y = (j + dj) * SPACING,
                    w = t.water(x, y),
                    low = w === null ? t.ground(x, y) < top - BRINK : w < top - MIN_DROP;
                if (low) {
                    nx += di / Math.sqrt(d2);
                    ny += dj / Math.sqrt(d2);
                }
            }
        const l = dm.hypot(nx, ny),
            n = [nx / l, ny / l],
            dot = c => c.dir[0] * n[0] + c.dir[1] * n[1];
        // (unless the edge runs across the grid: down a narrow diagonal stream the grid found nothing, or a pane sideways; one
        // within 40° of straight off the edge stays, so a straight edge falls straight right up to a corner)
        if (top !== null && l >= 1e-3 && axis.length < 2 && (!axis.length || dot(axis[0]) < SIDEWAYS))
            for (const d of DIAGONALS) {
                const c = (d[0] * n[0] + d[1] * n[1]) * Math.SQRT1_2 > 0.2 && slantwise(t, i, j, d, top);
                if (c) axis.push(c);
            }
        // (one way only: a straight edge here, falling straight off it; turned by the rock round it, a narrow fall's columns
        // crossed lower down, twisting it)
        if (top === null || l < 1e-3 || axis.length < 2) {
            out.push(...axis);
            continue;
        }
        const facing = axis.filter(c => dot(c) > 0.2);
        out.push(...axis.filter(c => dot(c) <= 0.2));
        if (!facing.length) continue;
        const own = facing.reduce((a, b) => (dot(b) > dot(a) ? b : a));
        const c = dot(own) > 0.995 ? null : march(t, [i * SPACING, j * SPACING], n, top);
        // (where it can't fall that way, the found column nearest that way, if near enough)
        if (c) out.push({ ...c, dir: n });
        else if (dot(own) > 0.7) out.push(own);
    }
    return out;
}

/** Marks the cave mouths of `area` its falls cover (entrance.js coverMouths); returns whether any changed. */
export const coverCaves = area =>
    coverMouths(
        area.entrances,
        sheetColumns(area).map(c => c.points),
    );

/** The flow texture's metres across a repeat, and how its coordinate runs down (repeats per square-root metre fallen), as the
 *  engine maps it; and the repeats a second it scrolls down by. */
export const FLOW_ACROSS = 3,
    FLOW_DOWN = 0.8,
    FLOW_SPEED = 1.5;

/** How wide (m) the edge a fall's open side fades out over is, as the game's fringe (generator/falls.rs FRINGE). */
export const FRINGE = 0.9;

/** Smooth value noise, 0 to 1, one lattice cell a unit (the engine's falls.rs `wave`). */
function wave(x, y) {
    const h = (a, b) => {
        let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263);
        n = Math.imul(n ^ (n >>> 13), 1274126177);
        return ((n ^ (n >>> 16)) & 0xffff) / 65535;
    };
    const xi = Math.floor(x),
        yi = Math.floor(y),
        fx = smooth(x - xi),
        fy = smooth(y - yi),
        row = b => h(xi, b) + (h(xi + 1, b) - h(xi, b)) * fx;
    return row(yi) + (row(yi + 1) - row(yi)) * fy;
}

function smooth(t) {
    const c = Math.min(1, Math.max(0, t));
    return c * c * (3 - 2 * c);
}

/**
 * The view's sheets for `cols` (fallColumns'): triangles in three.js's frame (x east, y up, z = `sizeY` - y), joining each
 * column to its neighbour a sample to its side falling the same way, so a wide fall is one sheet; a side with no neighbour
 * ends half a sample out, wavering in and out down the fall, then fades out over FRINGE m, a found fall's within its water's
 * edges at the lip and the foot. For each vertex `v`: 0 at the lip to 1 at the foot; `edge`: 1 where the fringe fades to nothing, else 0; and `uv`, the flow texture's coordinates as the engine gives them (across: metres along
 * the lip; down: faster the further it has fallen).
 */
export function fallStrips(cols, sizeY) {
    const pos = [],
        v = [],
        edge = [],
        uv = [],
        cell = new Map(),
        key = (x, y) => `${Math.round(x / SPACING)},${Math.round(y / SPACING)}`;
    for (const c of cols) {
        const k = key(...c.start);
        if (!cell.has(k)) cell.set(k, []);
        cell.get(k).push(c);
    }
    /** The nearest column among the 8 samples round `c`'s to side `side` (+1: right of the way it falls), falling alike: a
     *  diagonal edge's neighbours lie a diagonal away. */
    const beside = (c, side) => {
        let best = null,
            near = Infinity;
        for (let di = -1; di <= 1; di++)
            for (let dj = -1; dj <= 1; dj++)
                for (const o of cell.get(key(c.start[0] + di * SPACING, c.start[1] + dj * SPACING)) ?? []) {
                    const ox = o.start[0] - c.start[0],
                        oy = o.start[1] - c.start[1],
                        across = (ox * c.dir[1] - oy * c.dir[0]) * side,
                        d = dm.hypot(ox, oy);
                    if (
                        o !== c &&
                        across > 0.25 * SPACING &&
                        d < SPACING * 1.5 &&
                        d < near &&
                        o.dir[0] * c.dir[0] + o.dir[1] * c.dir[1] > 0.6
                    ) {
                        best = o;
                        near = d;
                    }
                }
        return best;
    };
    /** Whether `c` is one of a fall's few last to a side that land STRAY m further on than those beside them: past the channel's
     *  edge they run on down the rock beside it (falls.rs `strays`). */
    const strays = c => {
        if (!c.room) return false;
        const on = o => o.foot[0] * c.dir[0] + o.foot[1] * c.dir[1];
        return [1, -1].some(side => {
            let least = on(c),
                n = 1;
            for (let o = beside(c, side); o; o = beside(o, side)) {
                least = Math.min(least, on(o));
                if (++n > STRAYS) return false;
            }
            for (let o = beside(c, -side); o && n <= STRAYS; o = beside(o, -side)) {
                if (least - on(o) > STRAY) return true;
                least = Math.min(least, on(o));
                n++;
            }
            return false;
        });
    };
    const kept = new Set(cols.filter(c => !strays(c)));
    /** Whether the fall goes on past `c`'s side though no column joins it there, at a lip's corner (falls.rs `goes_on`). */
    const goesOn = (c, side) =>
        [...kept].some(o => {
            const ox = (o.start[0] - c.start[0]) / SPACING,
                oy = (o.start[1] - c.start[1]) / SPACING,
                to = q => (ox * q.dir[1] - oy * q.dir[0]) * side > 0.5;
            return (
                o !== c && Math.abs(ox) < 3.1 && Math.abs(oy) < 3.1 && (to(c) || to(o)) && o.dir[0] * c.dir[0] + o.dir[1] * c.dir[1] > 0.2
            );
        });
    /** Column `c`'s line `side` half samples to its right (0: its own), with each point's texture coordinates; `open` (+1 right,
     *  -1 left): an open side, wavering in and out down the fall and drawn in at the lip, as the game's (falls.rs `emit`). */
    const line = (c, side = 0, open = 0) => {
        const across = c.dir[0] * c.start[1] - c.dir[1] * c.start[0],
            lateral = across - side * SPACING * 0.5,
            pts = [],
            down = [],
            // (a found fall's side keeps within its room, unless the fall goes on past it)
            room = open && c.room && !goesOn(c, open) ? c.room[open > 0 ? 0 : 1] : null,
            alongs = [-OVERLAP];
        for (let r = 1; r < ROWS; r++) alongs.push(alongs[r - 1] + dm.hypot(...[0, 1, 2].map(q => c.points[r][q] - c.points[r - 1][q])));
        for (let r = 0; r < ROWS; r++) {
            const along = alongs[r];
            down.push(-Math.sqrt(Math.max(0, along) + 0.25) * FLOW_DOWN);
            const sway = open
                    ? (0.5 * wave(across + open * 17, along / 4.5) +
                          0.18 * wave(across + open * 3, along / 1.8) +
                          0.08 * wave(across - open * 5, along / 0.9)) *
                      (1 - 0.45 * (1 - smooth((along - 0.2) / 1.6)))
                    : 0,
                p = c.points[r];
            let w = side * SPACING * 0.5 + open * sway;
            if (room) {
                const wide = room[0] + (room[1] - room[0]) * smooth((along - c.brink) / Math.max(0.1, alongs[ROWS - 1] - c.brink));
                // (its fringe out to the water's edge, the rest of it inside that)
                w =
                    Math.abs(side) > 1
                        ? open * (wide + SOFT / 3)
                        : open * ((wide + SOFT) * (0.15 + 0.3 * wave(across + open * 17, along / 2.5)) - SOFT);
            }
            pts.push([p[0] + c.dir[1] * w, p[1] - c.dir[0] * w, p[2]]);
        }
        return { pts, u: lateral / FLOW_ACROSS, down };
    };
    const out = p => [p[0], p[2], sizeY - p[1]];
    const sheet = (a, b, fadeA = 0, fadeB = 0) => {
        for (let r = 0; r + 1 < ROWS; r++) {
            const t0 = r / (ROWS - 1),
                t1 = (r + 1) / (ROWS - 1);
            for (const [l, q, t, e] of [
                [a, r, t0, fadeA],
                [b, r, t0, fadeB],
                [b, r + 1, t1, fadeB],
                [a, r, t0, fadeA],
                [b, r + 1, t1, fadeB],
                [a, r + 1, t1, fadeA],
            ]) {
                pos.push(...out(l.pts[q]));
                v.push(t);
                edge.push(e);
                uv.push(l.u, l.down[q]);
            }
        }
    };
    const fringe = 1 + (2 * FRINGE) / SPACING;
    const joins = (c, side) => {
        const o = beside(c, side);
        return o && kept.has(o) ? o : null;
    };
    // (columns meet halfway, as the engine's (falls.rs `emit`): drawn from its own middle, an end column whose side lies inside that
    // folded the sheet back over itself, a pale band down the fall's side)
    const seam = (c, o) => {
        const a = line(c),
            b = line(o),
            half = (x, y) => (x + y) / 2;
        return {
            pts: a.pts.map((p, r) => p.map((q, k) => half(q, b.pts[r][k]))),
            u: half(a.u, b.u),
            down: a.down.map((d, r) => half(d, b.down[r])),
        };
    };
    for (const c of kept) {
        const right = joins(c, 1),
            left = joins(c, -1);
        sheet(left ? seam(left, c) : line(c, -1, -1), right ? seam(c, right) : line(c, 1, 1));
        if (!right) sheet(line(c, 1, 1), line(c, fringe, 1), 0, 1);
        if (!left) sheet(line(c, -fringe, -1), line(c, -1, -1), 1, 0);
    }
    return { pos, v, edge, uv };
}

/** The water over entrance `e`'s mouth (entrance.js curtain) as the view draws a fall: arrays as fallStrips', its sides fading
 *  out over a fringe a little wider lower down, as the game's do. Empty for a mouth no water closes. */
export function mouthStrips(e, height, sizeY) {
    const f = mouthFall(e, height),
        out = { pos: [], v: [], edge: [], uv: [] };
    if (!f) return out;
    const { hw, lines: n, line } = f;
    const side = (j, k = 0) => {
        const pts = line(j, s => k * FRINGE * (0.7 + 0.45 * s)),
            along = [0];
        for (let r = 1; r < pts.length; r++) along.push(along[r - 1] + dm.hypot(...[0, 1, 2].map(q => pts[r][q] - pts[r - 1][q])));
        const down = along.map(d => -Math.sqrt(Math.max(0, d - along[1]) + 0.25) * FLOW_DOWN);
        return { pts, down, u: (-hw + (2 * hw * j) / n + k * FRINGE) / FLOW_ACROSS, fade: k ? 1 : 0 };
    };
    const strip = (a, b) => {
        const rows = a.pts.length;
        for (let r = 0; r + 1 < rows; r++)
            for (const [l, q] of [
                [a, r],
                [b, r],
                [b, r + 1],
                [a, r],
                [b, r + 1],
                [a, r + 1],
            ]) {
                const p = l.pts[q];
                out.pos.push(p[0], p[2], sizeY - p[1]);
                out.v.push(q / (rows - 1));
                out.edge.push(l.fade);
                out.uv.push(l.u, l.down[q]);
            }
    };
    strip(side(0, -1), side(0));
    for (let j = 0; j < n; j++) strip(side(j), side(j + 1));
    strip(side(n), side(n, 1));
    return out;
}

/** The flow texture's pixels (RGBA, `w` by `h`, repeating both ways with no seam): near-white streaks, fine across and long down,
 *  over thin grey-cyan water the ground shows through, their alpha their density, as the engine draws the game's
 *  (generator/falls.rs flow_texture). */
export function flowTexture(w = 128, h = 256) {
    const hash = (x, y, seed) => {
        let q = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
        q = Math.imul(q ^ (q >>> 13), 1274126177);
        return ((q ^ (q >>> 16)) & 0xffff) / 65535;
    };
    const ease = t => t * t * t * (t * (t * 6 - 15) + 10);
    // Periodic value noise, `cells` across and `rows` down, each lattice column shifted down by its own amount (no level bands).
    const noise = (u, v, cells, rows, seed) => {
        const x = u * cells,
            xi = Math.floor(x);
        const column = a => {
            a = ((a % cells) + cells) % cells;
            const y = v * rows + hash(a, 11, seed) * rows,
                yi = Math.floor(y),
                p = b => hash(a, ((b % rows) + rows) % rows, seed);
            return p(yi) + (p(yi + 1) - p(yi)) * ease(y - yi);
        };
        return column(xi) + (column(xi + 1) - column(xi)) * ease(x - xi);
    };
    const out = new Uint8Array(w * h * 4),
        base = [0.78, 0.86, 0.86],
        top = [0.97, 0.99, 0.99];
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const u = x / w,
                v = y / h,
                streak =
                    0.45 * noise(u, v, 18, 2, 1) + 0.3 * noise(u, v, 36, 4, 2) + 0.15 * noise(u, v, 72, 6, 3) + 0.1 * noise(u, v, 9, 1, 4),
                f0 = Math.min(1, Math.max(0, streak * 0.75 + noise(u, v, 3, 3, 5) * 0.25 + (noise(u, v, 96, 48, 6) - 0.5) * 0.12)),
                // (heavier and lighter bands across the sheet, as the game's, so the streaks aren't even)
                f = Math.min(1, Math.max(0, ((f0 - 0.3) / 0.45) * (0.45 + 0.9 * noise(u, v, 5, 1, 12)))),
                k = (y * w + x) * 4;
            for (let c = 0; c < 3; c++) out[k + c] = Math.round((base[c] + (top[c] - base[c]) * f) * 255);
            out[k + 3] = Math.round((0.42 + 0.55 * dm.pow(f, 1.2)) * 255);
        }
    return out;
}
