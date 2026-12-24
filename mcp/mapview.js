// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The map from above, drawn here from the participant's own copy of the area in a few milliseconds: each sample's texture colour
// (its soft blend too), shaded by the slope as a low sun from the north-west would light it, water over it by its depth, chasms
// and a cave's rock dark, walls and bridges as lines, the objects and things as marks, and a grid in metres with its numbers. North is up, east to the right.

import { SPACING } from '../js/area.js';
import { secondOf, weightOf } from '../js/blend.js';
import { bridgeLine } from '../js/bridgeline.js';
import { gateSpots, wallMaterial, wallRuns } from '../js/walls.js';
import { encodePng } from './png.js';

/** The longest side of a picture, pixels, by default and at most. */
export const VIEW_SIZE = 768;
export const VIEW_MAX = 1024;

/** Each kind of thing's mark (RGB). Objects: baked scenery dark green, real placeables orange. */
const MARKS = {
    creature: [230, 40, 40],
    waypoint: [255, 140, 200],
    trigger: [230, 60, 230],
    sound: [60, 140, 255],
    encounter: [255, 90, 60],
    store: [170, 90, 255],
    item: [255, 255, 255],
    door: [60, 230, 230],
    placeable: [255, 150, 40],
};
/** A transition (a door or trigger leading to another area): as the editor outlines them. */
const TRANSITION = [255, 215, 0];
const SCENERY = [20, 70, 25];
const PLACEABLE = [255, 150, 40];
/** What is built: a wall by what it is made of (walls.js wallMaterial), its gates, a bridge's deck. */
const WALLS = { stone: [215, 215, 220], wood: [150, 85, 30], leaves: [60, 200, 60] };
const GATE = [60, 230, 230];
const BRIDGE = [240, 200, 130];
const WATER = [40, 90, 150];
const ROCK = [45, 42, 40];
const CHASM = [10, 10, 12];
const GRID = [255, 255, 255];

/** 3 by 5 digits (and a minus) for the grid's numbers: each row's three bits, the left one highest. */
const DIGITS = {
    0: [7, 5, 5, 5, 7],
    1: [2, 6, 2, 2, 7],
    2: [7, 1, 7, 4, 7],
    3: [7, 1, 7, 1, 7],
    4: [5, 5, 7, 1, 1],
    5: [7, 4, 7, 1, 7],
    6: [7, 4, 7, 5, 7],
    7: [7, 1, 1, 2, 2],
    8: [7, 5, 7, 5, 7],
    9: [7, 5, 7, 1, 7],
    '-': [0, 0, 7, 0, 0],
};

/** The grid's step (metres) for a picture `span` metres across: about 4 to 10 lines. */
export function gridStep(span) {
    for (const s of [5, 10, 20, 25, 50, 100]) if (span / s <= 10) return s;
    return 200;
}

/**
 * Area `a` drawn from above: `{ png, width, height, region, scale, grid }`. `colour(id)`: a texture id's RGB. `region`: `{ x0,
 * y0, x1, y1 }` in metres (east, north), clamped to the area; the whole area when not given. `size`: the longest side in pixels.
 */
export function drawMap(a, colour, { region = null, size = VIEW_SIZE, objects = true, things = true, grid = true, originals = [] } = {}) {
    const r = clampRegion(a, region);
    const span = Math.max(r.x1 - r.x0, r.y1 - r.y0);
    const scale = Math.min(VIEW_MAX, Math.max(64, size)) / span;
    const width = Math.max(1, Math.round((r.x1 - r.x0) * scale)),
        height = Math.max(1, Math.round((r.y1 - r.y0) * scale));
    const rgb = new Uint8Array(width * height * 3);
    const { nx, ny, heights: h, materials: m, blend, palette } = a;
    const colours = palette.map(id => colour(id));
    const k = (i, j) => Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i));
    for (let py = 0; py < height; py++) {
        const y = r.y1 - (py + 0.5) / scale;
        for (let px = 0; px < width; px++) {
            const x = r.x0 + (px + 0.5) / scale;
            const i = Math.round(x / SPACING),
                j = Math.round(y / SPACING),
                s = k(i, j);
            let c = colours[m[s]] ?? [128, 128, 128];
            const w = weightOf(blend[s]);
            if (w > 0) c = mix(c, colours[secondOf(blend[s])] ?? c, w / 255);
            // The slope lit from the north-west, 45° up: 1 on flat ground.
            const dx = (h[k(i + 1, j)] - h[k(i - 1, j)]) / (2 * SPACING),
                dy = (h[k(i, j + 1)] - h[k(i, j - 1)]) / (2 * SPACING);
            const lit = (dx * 0.5 - dy * 0.5 + Math.SQRT1_2) / Math.sqrt(dx * dx + dy * dy + 1) / Math.SQRT1_2;
            // (never so dark that a slope away from the sun reads as a hole)
            c = c.map(v => v * Math.min(1.3, Math.max(0.5, 0.55 + 0.45 * lit)));
            const ii = Math.min(nx - 1, Math.max(0, i)),
                jj = Math.min(ny - 1, Math.max(0, j));
            if (a.isChasm(ii, jj)) c = CHASM;
            else if (a.void(ii, jj)) c = ROCK;
            else {
                const d = a.depth(ii, jj);
                if (d > 0.15) c = mix(c, WATER, Math.min(0.85, 0.35 + d / 4));
            }
            rgb.set(
                c.map(v => Math.round(Math.min(255, Math.max(0, v)))),
                (py * width + px) * 3,
            );
        }
    }
    const at = (x, y) => [Math.round((x - r.x0) * scale), Math.round((r.y1 - y) * scale)];
    const dot = (x, y, col, rad) => {
        const [cx, cy] = at(x, y);
        for (let dy = -rad; dy <= rad; dy++)
            for (let dx = -rad; dx <= rad; dx++) if (dx * dx + dy * dy <= rad * rad + 1) put(rgb, width, height, cx + dx, cy + dy, col);
    };
    const step = gridStep(span);
    if (grid) {
        for (let gx = Math.ceil(r.x0 / step) * step; gx <= r.x1; gx += step) {
            const [px] = at(gx, 0);
            for (let py = 0; py < height; py += 2) blendPut(rgb, width, height, px, py, GRID, 0.45);
            // (east along the top, the corner left to the north numbers)
            if (px > 24) label(rgb, width, height, px + 2, 2, String(gx));
        }
        for (let gy = Math.ceil(r.y0 / step) * step; gy <= r.y1; gy += step) {
            const [, py] = at(0, gy);
            for (let px = 0; px < width; px += 2) blendPut(rgb, width, height, px, py, GRID, 0.45);
            if (py > 16 && py < height - 12) label(rgb, width, height, 2, py + 2, String(gy));
        }
    }
    const inside = (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    if (objects) {
        const rad = Math.max(1, Math.round(scale * 0.6));
        for (const o of a.objects) if (inside(o.x, o.y)) dot(o.x, o.y, o.baked === false ? PLACEABLE : SCENERY, rad);
        const band = (path, col, m) => {
            const pts = path.map(([x, y]) => [(x - r.x0) * scale, (r.y1 - y) * scale]),
                half = Math.max(1, (m * scale) / 2);
            for (const [c, w] of [
                [[0, 0, 0], half + 1],
                [col, half],
            ])
                for (let n = 1; n < pts.length; n++) thick(rgb, width, height, pts[n - 1], pts[n], c, w);
        };
        for (const b of a.bridges) {
            // (its line's round ends inside the deck's)
            const l = bridgeLine(b),
                end = Math.min(b.width, l.length) / 2,
                steps = Math.max(1, Math.ceil(l.length));
            const deck = Array.from({ length: steps + 1 }, (_, n) => l.at(end + ((l.length - 2 * end) * n) / steps));
            band(deck, BRIDGE, b.width);
        }
        // (over the objects: a hedge's row of trees must not hide it)
        for (const w of a.walls) {
            for (const run of wallRuns(w)) band(run.path, WALLS[wallMaterial(w.style)], 0.6);
            // (an open gap stays a gap in the line)
            for (const g of gateSpots(w)) if (g.kind !== 'gap') band(g.ends, GATE, 0.6);
        }
    }
    if (things) {
        // (an entrance is a way to another area: marked as a door that leads there, whether it is linked yet or not)
        const ways = a.entrances.map(e => ({ kind: 'door', x: e.x, y: e.y, leads_to: true }));
        // (an import's own objects first, under the things the editors added; a transition yellow and drawn thick)
        for (const t of [...originals, ...a.things, ...ways]) {
            const col = t.leads_to ? TRANSITION : (MARKS[t.kind] ?? [255, 255, 255]);
            if (Array.isArray(t.outline) && t.outline.length > 2) {
                const pts = t.outline.map(([x, y]) => at(x, y));
                for (let n = 0; n < pts.length; n++) {
                    line(rgb, width, height, pts[n], pts[(n + 1) % pts.length], col);
                    if (t.leads_to)
                        line(
                            rgb,
                            width,
                            height,
                            [pts[n][0] + 1, pts[n][1]],
                            [pts[(n + 1) % pts.length][0] + 1, pts[(n + 1) % pts.length][1]],
                            col,
                        );
                }
            } else if (Number.isFinite(t.x) && inside(t.x, t.y)) {
                // (a door that leads elsewhere twice the size, so it can't be missed)
                const big = t.leads_to ? 2 : 1;
                dot(t.x, t.y, [0, 0, 0], big * Math.max(3, Math.round(scale * 0.9)));
                dot(t.x, t.y, col, big * Math.max(2, Math.round(scale * 0.7)));
            }
        }
    }
    return { png: encodePng(width, height, rgb), width, height, region: r, scale, grid: step };
}

/** `region` within the area (and at least 5 m a side), or the whole area. */
export function clampRegion(a, region, least = 5) {
    if (!region) return { x0: 0, y0: 0, x1: a.sizeX, y1: a.sizeY };
    const cx = v => Math.min(a.sizeX, Math.max(0, v)),
        cy = v => Math.min(a.sizeY, Math.max(0, v));
    let x0 = cx(Math.min(region.x0, region.x1)),
        x1 = cx(Math.max(region.x0, region.x1)),
        y0 = cy(Math.min(region.y0, region.y1)),
        y1 = cy(Math.max(region.y0, region.y1));
    if (x1 - x0 < least) [x0, x1] = [Math.max(0, x0 - 2.5), Math.min(a.sizeX, x1 + 2.5)];
    if (y1 - y0 < least) [y0, y1] = [Math.max(0, y0 - 2.5), Math.min(a.sizeY, y1 + 2.5)];
    return { x0, y0, x1, y1 };
}

const mix = (a, b, t) => a.map((v, n) => v + (b[n] - v) * t);

function put(rgb, w, h, x, y, c) {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    rgb.set(c, (y * w + x) * 3);
}

function blendPut(rgb, w, h, x, y, c, t) {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const o = (y * w + x) * 3;
    for (let n = 0; n < 3; n++) rgb[o + n] = Math.round(rgb[o + n] + (c[n] - rgb[o + n]) * t);
}

function line(rgb, w, h, [x0, y0], [x1, y1], c) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let s = 0; s <= n; s++) put(rgb, w, h, Math.round(x0 + ((x1 - x0) * s) / n), Math.round(y0 + ((y1 - y0) * s) / n), c);
}

/** A line from `p` to `q` (pixels), `half` a line's width each side of it. */
function thick(rgb, w, h, p, q, c, half) {
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]],
        len2 = dx * dx + dy * dy || 1;
    const lo = k => Math.max(0, Math.floor(Math.min(p[k], q[k]) - half)),
        hi = (k, most) => Math.min(most - 1, Math.ceil(Math.max(p[k], q[k]) + half));
    for (let y = lo(1); y <= hi(1, h); y++)
        for (let x = lo(0); x <= hi(0, w); x++) {
            const t = Math.min(1, Math.max(0, ((x - p[0]) * dx + (y - p[1]) * dy) / len2));
            if (Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy) <= half) put(rgb, w, h, x, y, c);
        }
}

/** Writes `text` (digits) at pixel (x, y), 2 px a font pixel, white on a dark box so it reads on any ground. */
function label(rgb, w, h, x, y, text) {
    const px = 2;
    for (let yy = -1; yy < 5 * px + 1; yy++)
        for (let xx = -1; xx < text.length * 4 * px; xx++) blendPut(rgb, w, h, x + xx, y + yy, [0, 0, 0], 0.55);
    [...text].forEach((ch, n) => {
        const rows = DIGITS[ch];
        if (!rows) return;
        for (let ry = 0; ry < 5; ry++)
            for (let rx = 0; rx < 3; rx++)
                if (rows[ry] & (4 >> rx))
                    for (let sy = 0; sy < px; sy++)
                        for (let sx = 0; sx < px; sx++) put(rgb, w, h, x + (n * 4 + rx) * px + sx, y + ry * px + sy, [255, 255, 255]);
    });
}
