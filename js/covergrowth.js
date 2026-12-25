// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The plants and pebbles ground cover grows (cover.js), as the engine's src/cover.rs grows them into the exported tiles: little
// models of a triangle or three a blade, coloured from a sheet of gradients. What grows where is worked out from the sample and
// the place alone, in whole-number hashes. cover.rs has the same numbers: change both together (each one's tests hold the same
// plants). The view draws them (coverview.js); no edit depends on them.

import { COVER_FULL } from './cover.js';

/** The kinds by their number in a sample (cover.js KINDS). */
const [PEBBLES, GRASS, WEEDS, FLOWERS, MIXED, DANDELIONS] = [1, 2, 3, 4, 5, 6];

/** How far apart (m) plants stand at the thickest, and how wide the patches are they gather in. */
export const EVERY = 0.5;
const PATCH = 1.8;
/** Ground steeper than this (a unit normal's up part) grows none. */
export const FLAT_NZ = 0.72;

/** A number from 0 to 1 (not 1) for cell (i, j), another for each `salt`. */
export function hash(i, j, salt) {
    const mix = h => {
        h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
        h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
        return h ^ (h >>> 16);
    };
    const h = mix((Math.imul(i, 0x9e3779b1) + salt) | 0);
    return (mix(h ^ Math.imul(j, 0x27d4eb2f)) >>> 0) / 4294967296;
}

const smooth = t => {
    t = Math.min(1, Math.max(0, t));
    return t * t * (3 - 2 * t);
};

/** How thick a patch grows at (x, y), 0 to 1. */
function patch(x, y) {
    const u = x / PATCH,
        v = y / PATCH,
        i = Math.floor(u),
        j = Math.floor(v),
        s = smooth(u - i),
        t = smooth(v - j);
    const row = b => hash(i, j + b, 1) * (1 - s) + hash(i + 1, j + b, 1) * s;
    return smooth((row(0) * (1 - t) + row(1) * t - 0.3) / 0.42);
}

/** What grows in cell (i, j) (EVERY metres a side) of ground whose cover at (x, y) is `at(x, y)`: { x, y, kind, size }, or null. */
export function spot(i, j, at) {
    const x = (i + 0.05 + 0.9 * hash(i, j, 2)) * EVERY,
        y = (j + 0.05 + 0.9 * hash(i, j, 3)) * EVERY,
        v = at(x, y),
        much = (v & COVER_FULL) / COVER_FULL;
    if (!(v >> 5) || !much || hash(i, j, 4) >= much * (0.25 + 1.1 * patch(x, y))) return null;
    let kind = v >> 5;
    if (kind === MIXED) {
        const r = hash(i, j, 5);
        kind = r < 0.5 ? GRASS : r < 0.65 ? WEEDS : r < 0.85 ? FLOWERS : PEBBLES;
    }
    return { x, y, kind, size: hash(i, j, 7) };
}

/** The colours' columns, each a gradient from a foot (or a flower's middle) to a tip, sRGB. */
const COLUMNS = [
    // grass: fresh, meadow, olive, straw
    [
        [52, 66, 28],
        [92, 122, 48],
        [138, 164, 74],
    ],
    [
        [46, 58, 28],
        [78, 104, 46],
        [116, 142, 66],
    ],
    [
        [56, 60, 30],
        [102, 108, 52],
        [146, 146, 80],
    ],
    [
        [74, 68, 38],
        [146, 132, 76],
        [188, 172, 110],
    ],
    // leaves: broad, dark, and a seeding stalk
    [
        [52, 62, 28],
        [88, 110, 46],
        [120, 140, 62],
    ],
    [
        [44, 52, 26],
        [70, 88, 40],
        [96, 114, 54],
    ],
    [
        [70, 76, 38],
        [134, 122, 68],
        [150, 108, 74],
    ],
    // a flower's stem
    [
        [46, 58, 28],
        [76, 98, 44],
        [98, 122, 56],
    ],
    // petals, middle to edge: daisy, buttercup, violet, poppy, cornflower
    [
        [212, 168, 48],
        [232, 230, 220],
        [244, 243, 236],
    ],
    [
        [196, 140, 24],
        [236, 196, 44],
        [246, 216, 76],
    ],
    [
        [226, 190, 80],
        [134, 98, 178],
        [160, 126, 200],
    ],
    [
        [44, 30, 28],
        [190, 52, 36],
        [214, 82, 54],
    ],
    [
        [70, 64, 120],
        [84, 116, 196],
        [116, 148, 220],
    ],
    // stones: grey, warm, dark
    [
        [104, 101, 95],
        [134, 131, 124],
        [158, 155, 147],
    ],
    [
        [112, 101, 86],
        [142, 130, 112],
        [166, 154, 136],
    ],
    [
        [78, 77, 75],
        [102, 101, 98],
        [126, 124, 120],
    ],
];
/** Columns added after the first sixteen, numbered on from 16 (see uOf). */
const ADDED = [
    // a dandelion's leaves: fresh, dark; its stem
    [
        [60, 82, 34],
        [88, 128, 50],
        [112, 152, 64],
    ],
    [
        [50, 68, 30],
        [72, 108, 42],
        [94, 130, 54],
    ],
    [
        [96, 110, 58],
        [122, 142, 72],
        [138, 156, 80],
    ],
    // its head, middle to edge, and the green under it (a bud's tip turning yellow)
    [
        [222, 150, 18],
        [246, 198, 28],
        [252, 222, 64],
    ],
    [
        [52, 74, 30],
        [84, 112, 44],
        [150, 160, 58],
    ],
];
/** The first column of each. */
const [C_GRASS, C_LEAF, C_SEED, C_STEM, C_PETAL, C_STONE] = [0, 4, 6, 7, 8, 13];
const [C_DLEAF, C_DSTEM, C_DHEAD, C_BRACT] = [16, 18, 19, 20];
/** A column's width and the sheet's height, in texels. */
const COLUMN = 16;
const HIGH = 64;
/** Places for columns across the sheet. The first sixteen keep the middles they had on a sheet of sixteen, so tiles exported
 *  before more were added still find their colours: theirs are the odd places, the added ones the even places between. */
const SLOTS = 32;

/** Column `column`'s place across the sheet, as a texture's u: its middle. */
const uOf = column => (column < 16 ? 2 * column + 1 : 2 * (column - 16) + 2) / SLOTS;

/** The colours as a picture, bottom row first (the engine's `ls_cover`): { width, height, data (RGBA) }. Place `s` reaches half
 *  a column each side of its middle; one with no column of its own repeats its left neighbour's. */
export function sheet() {
    const width = COLUMN * SLOTS,
        data = new Uint8Array(width * HIGH * 4);
    for (let y = 0, k = 0; y < HIGH; y++)
        for (let x = 0; x < width; x++, k += 4) {
            const s = Math.floor((x + COLUMN / 2) / COLUMN) % SLOTS,
                own = s % 2 === 0 && s >= 2 ? ADDED[(s - 2) / 2] : undefined,
                [a, b, c] = own ?? COLUMNS[Math.floor((s + 31) / 2) % 16],
                t = (2 * (y + 0.5)) / HIGH,
                [from, to, u] = t < 1 ? [a, b, t] : [b, c, t - 1];
            for (let n = 0; n < 3; n++) data[k + n] = Math.round(from[n] + (to[n] - from[n]) * u);
            data[k + 3] = 255;
        }
    return { width, height: HIGH, data };
}

/** A mesh being made: three corners a triangle, area metres. */
export const newMesh = () => ({ positions: [], uvs: [], normals: [] });

/** Adds triangle `t`, each corner [point, how far up its column's gradient, normal]. */
function add(mesh, t, column) {
    for (const [p, v, n] of t) {
        const len = Math.max(Math.hypot(...n), 1e-9);
        mesh.positions.push(...p);
        mesh.uvs.push(uOf(column), 0.02 + 0.96 * v);
        mesh.normals.push(n[0] / len, n[1] / len, n[2] / len);
    }
}

/** A triangle seen from both sides, lit alike. */
function both(mesh, [a, b, c], column) {
    add(mesh, [a, b, c], column);
    add(mesh, [a, c, b], column);
}

/** A blade or leaf (cover.rs Blade): from its foot, `high` up and `out` along `turn`, `wide` at its widest (`belly`: near its
 *  middle, as a leaf; else at the foot, as grass); `plain`: straight, one triangle. Returns its tip. */
function blade(mesh, up, { foot, turn, high, out, wide, belly = false, plain = false, column }) {
    const c = Math.cos(turn),
        s = Math.sin(turn),
        n = [up[0] + 0.35 * c, up[1] + 0.35 * s, up[2]],
        [x, y, z] = foot,
        at = (o, h, side) => [x + c * o - s * side, y + s * o + c * side, z + h],
        [low, mid] = belly ? [0.2, 0.5] : [0.5, 0.36],
        a = [at(0, 0, low * wide), 0, n],
        b = [at(0, 0, -low * wide), 0, n],
        tip = at(out, high, 0);
    if (plain) {
        both(mesh, [a, b, [tip, 1, n]], column);
        return tip;
    }
    const d = [at(out * 0.36, high * 0.62, mid * wide), 0.6, n],
        e = [at(out * 0.36, high * 0.62, -mid * wide), 0.6, n];
    both(mesh, [a, b, e], column);
    both(mesh, [a, e, d], column);
    both(mesh, [d, e, [tip, 1, n]], column);
    return tip;
}

/** Grows `s` (spot's, in cell (i, j)) into `mesh`, on `ground(x, y)`, whose normal there is `up`. */
export function grow(s, i, j, up, ground, mesh) {
    // (Eight numbers for each part of a plant.)
    const r = (part, n) => hash(i, j, 16 + 8 * part + n),
        TAU = 2 * Math.PI,
        start = hash(i, j, 8) * TAU;
    // Part `k` of `of`, spread round the plant, its foot `away` from the middle.
    const round = (k, of, away) => {
        const turn = start + ((k + 0.8 * (r(k, 0) - 0.5)) * TAU) / of,
            x = s.x + Math.cos(turn) * away,
            y = s.y + Math.sin(turn) * away;
        return { foot: [x, y, ground(x, y) - 0.008], turn };
    };
    const tuft = (first, n, tall) => {
        const column = C_GRASS + Math.floor(hash(i, j, 6) * 4);
        for (let k = first; k < first + n; k++) {
            const at = round(k, n, 0.012 + 0.03 * r(k, 1)),
                high = tall * (0.55 + 0.45 * r(k, 2));
            blade(mesh, up, { ...at, high, out: high * (0.15 + 0.7 * r(k, 3)), wide: 0.011 + 0.008 * r(k, 4), plain: k % 2 === 1, column });
        }
    };
    if (s.kind === PEBBLES) return pebbles(s, i, j, ground, mesh);
    if (s.kind === DANDELIONS) return dandelion(s, up, round, r, mesh);
    if (s.kind === GRASS) return tuft(0, 5 + Math.floor(hash(i, j, 9) * 5), 0.1 + 0.14 * s.size);
    if (s.kind === WEEDS && hash(i, j, 10) < 0.6) {
        // Low broad leaves round a middle.
        const n = 5 + Math.floor(hash(i, j, 9) * 4),
            column = C_LEAF + Math.floor(hash(i, j, 6) * 2);
        for (let k = 0; k < n; k++) {
            const at = round(k, n, 0.01),
                long = (0.07 + 0.08 * s.size) * (0.7 + 0.3 * r(k, 2)),
                high = long * (0.35 + 0.5 * r(k, 3));
            blade(mesh, up, { ...at, high, out: long * 0.85, wide: long * (0.26 + 0.12 * r(k, 4)), belly: true, column });
        }
        return;
    }
    if (s.kind === WEEDS) {
        // A few seeding stalks in a tuft.
        const n = 2 + Math.floor(hash(i, j, 9) * 3);
        for (let k = 0; k < n; k++) {
            const at = round(k, n, 0.02),
                high = (0.22 + 0.16 * s.size) * (0.75 + 0.25 * r(k, 2)),
                tip = blade(mesh, up, { ...at, high, out: high * (0.12 + 0.3 * r(k, 3)), wide: 0.008, plain: true, column: C_SEED }),
                head = [tip[0], tip[1], tip[2] - 0.03];
            blade(mesh, up, { foot: head, turn: at.turn, high: 0.06, out: 0.02, wide: 0.022, belly: true, column: C_SEED });
        }
        return tuft(n, 4, 0.15);
    }
    // Stems, each with a flower, and a little grass at the foot. One sort to a drift.
    const drift = hash(Math.floor(s.x / 2.6), Math.floor(s.y / 2.6), 11),
        sort = Math.floor((hash(i, j, 10) < 0.75 ? drift : hash(i, j, 6)) * 5),
        n = 1 + Math.floor(hash(i, j, 9) * 3);
    for (let k = 0; k < n; k++) {
        const at = round(k, n, 0.03 + 0.05 * r(k, 1)),
            high = (0.1 + 0.12 * s.size) * (0.7 + 0.3 * r(k, 2)),
            top = blade(mesh, up, { ...at, high, out: high * 0.3 * r(k, 3), wide: 0.007, plain: true, column: C_STEM });
        flower(mesh, top, 0.02 + 0.012 * r(k, 4), at.turn, 0.25 + 0.4 * r(k, 5), C_PETAL + sort, up);
    }
    tuft(n, 3, 0.09);
}

/** A dandelion (cover.rs `dandelion`): a low rosette of long toothed leaves and one to five bare stems of differing height, each
 *  with a yellow head (green under it), now and then a closed bud. `round` and `r` are grow's. */
function dandelion(s, up, round, r, mesh) {
    const h = n => r(15, n),
        n = 4 + Math.floor(h(0) * 3),
        column = C_DLEAF + Math.floor(h(1) * 2);
    for (let k = 0; k < n; k++) {
        const { foot, turn } = round(k, n, 0.012),
            long = (0.09 + 0.08 * s.size) * (0.7 + 0.3 * r(k, 2));
        leaf(mesh, foot, turn, long, 0.12 + 0.5 * r(k, 3), long * (0.16 + 0.06 * r(k, 4)), column, up);
    }
    const stems = 1 + Math.floor(h(2) ** 2 * 5);
    for (let k = 8; k < 8 + stems; k++) {
        const { foot, turn } = round(k, stems, 0.008 + 0.012 * r(k, 1)),
            bud = r(k, 6) < 0.14,
            high = (0.14 + 0.16 * s.size) * (0.55 + 0.45 * r(k, 2)) * (bud ? 0.6 : 1),
            tip = blade(mesh, up, { foot, turn, high, out: high * (0.08 + 0.3 * r(k, 3)), wide: 0.006, plain: true, column: C_DSTEM });
        if (bud)
            for (const t of [turn, turn + Math.PI / 2])
                blade(mesh, up, {
                    foot: [tip[0], tip[1], tip[2] - 0.005],
                    turn: t,
                    high: 0.028,
                    out: 0.006,
                    wide: 0.016,
                    plain: true,
                    column: C_BRACT,
                });
        else head(mesh, tip, 0.02 + 0.01 * r(k, 4), turn, 0.1 + 0.35 * r(k, 5), q => r(16 + k, q), up);
    }
}

/** A runcinate leaf from `foot`, `long` along `turn` and rising `lift` of that: three lobes `wide` at the most, each a triangle
 *  whose back corners stand out as teeth pointing back to the foot, the last and largest the leaf's tip. */
function leaf(mesh, foot, turn, long, lift, wide, column, up) {
    const c = Math.cos(turn),
        s = Math.sin(turn),
        n = [up[0] + 0.35 * c, up[1] + 0.35 * s, up[2]],
        reach = long * (1 - 0.4 * lift);
    const at = (t, side) => {
        const o = reach * t,
            z = long * lift * (1 - (1 - t) * (1 - t));
        return [[foot[0] + c * o - s * side, foot[1] + s * o + c * side, foot[2] + z], t, n];
    };
    for (const [back, tip, w] of [
        [0.06, 0.5, 0.55],
        [0.36, 0.76, 0.8],
        [0.62, 1, 1],
    ])
        both(mesh, [at(tip, 0), at(back, w * wide), at(back + 0.03, -w * wide)], column);
}

/** A dandelion's head at `at` (cover.rs `head`): a ragged disc of rays `wide` across from its middle (`ray(q)`, 0 to 1, for each
 *  of its seven points), domed, facing up and `tilt` towards `turn`, and under it a green cup seen from below. */
function head(mesh, at, wide, turn, tilt, ray, up) {
    const RAYS = 7,
        TAU = 2 * Math.PI,
        c = Math.cos(turn),
        s = Math.sin(turn),
        n = [up[0] + 0.5 * tilt * c, up[1] + 0.5 * tilt * s, up[2]];
    const rim = (a, far, down) => {
        const u = Math.cos(a) * far,
            v = Math.sin(a) * far;
        return [at[0] + c * u - s * v, at[1] + s * u + c * v, at[2] - tilt * u - down];
    };
    const middle = [at[0], at[1], at[2] + 0.2 * wide],
        point = q => [rim((q * TAU) / RAYS, wide * (0.8 + 0.2 * ray(q % RAYS)), 0.1 * wide), 1, n];
    for (let q = 0; q < RAYS; q++) add(mesh, [[middle, 0, n], point(q), point(q + 1)], C_DHEAD);
    const below = n.map(v => -v),
        under = [at[0], at[1], at[2] - 0.35 * wide],
        cup = q => [rim((q * TAU) / 3 + 0.5, 0.7 * wide, 0.12 * wide), 0.5, below];
    for (let q = 0; q < 3; q++) add(mesh, [[under, 0, below], cup(q + 1), cup(q)], C_BRACT);
}

/** A flower at `at`: five petals `wide` long round its middle, facing up and `tilt` towards `turn`. */
function flower(mesh, at, wide, turn, tilt, column, up) {
    const c = Math.cos(turn),
        s = Math.sin(turn),
        n = [up[0] + 0.5 * tilt * c, up[1] + 0.5 * tilt * s, up[2]];
    const rim = a => {
        const u = Math.cos(a) * wide,
            v = Math.sin(a) * wide;
        return [[at[0] + c * u - s * v, at[1] + s * u + c * v, at[2] - tilt * u + 0.25 * wide], 1, n];
    };
    for (let k = 0; k < 5; k++) {
        const a = (k * 2 * Math.PI) / 5;
        both(mesh, [[at, 0, n], rim(a - 0.44), rim(a + 0.44)], column);
    }
}

/** One to three pebbles, the first the biggest: low five-sided domes. */
function pebbles(s, i, j, ground, mesh) {
    const SIDES = 5;
    for (let k = 0; k < 1 + Math.floor(hash(i, j, 9) * 3); k++) {
        const r = n => hash(i, j, 16 + 16 * k + n),
            half = k === 0 ? 0.03 + 0.055 * s.size ** 3 : 0.016 + 0.018 * r(0),
            [x, y] = k === 0 ? [s.x, s.y] : [s.x + 0.4 * (r(1) - 0.5), s.y + 0.4 * (r(2) - 0.5)],
            long = 0.65 + 0.35 * r(3),
            turn = r(4) * 2 * Math.PI,
            z = ground(x, y),
            column = C_STONE + Math.floor(r(5) * 3);
        const rim = Array.from({ length: SIDES }, (_, c) => {
            const a = ((c + 0.5 * (r(8 + c) - 0.5)) * 2 * Math.PI) / SIDES,
                p = Math.cos(a) * half,
                q = Math.sin(a) * half * long,
                dx = p * Math.cos(turn) - q * Math.sin(turn),
                dy = p * Math.sin(turn) + q * Math.cos(turn);
            return [[x + dx, y + dy, z - 0.006], 0.1 + 0.4 * r(8 + c), [dx / half, dy / half, 0.45]];
        });
        const top = [[x + (r(6) - 0.5) * half * 0.6, y + (r(7) - 0.5) * half * 0.6, z + half * (0.45 + 0.3 * r(13))], 0.9, [0, 0, 1]];
        for (let c = 0; c < SIDES; c++) add(mesh, [rim[c], rim[(c + 1) % SIDES], top], column);
    }
}
