// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Soft paint, drawn as the export bakes it (landscaper's src/generator/soft.rs, which this follows step by step): each texture's
// samples smoothed into a weight field, so a painted edge follows a smooth line instead of the 0.625 m grid's staircase. Where
// textures meet the heaviest wins, eased over a few centimetres: a crisp edge for laid surfaces, a broken one (moved by noise
// and by the textures' own light and dark: gravel poking into snow) for natural ground, or a plain blend for a `soft` one, as
// the texture catalog's `edge` says. A sample a soft brush gave weights (blend.js) keeps them instead of being smoothed.
//
// The view keeps, for each sample of the paint grid, its two heaviest textures and the second's share (SoftGrid, worked out
// again over each change's rectangle and the smoothing's reach); its shader (SOFT_GLSL) reads the four samples round a point
// and draws them. softColour is the same rule on the CPU, for the tests against the bake.

import { SPACING } from './area.js';

/** The bake's soft paint parameters (soft.rs's constants), all in one place: the smoothing's sigma (m), each edge's easing
 *  (tau, in weight), the noise's amount and feature size (m), the brightness rule's amount and the difference in brightness
 *  at which it counts in full, the weight a texture must pass to show at a point, and how far noise moves a brush's fade
 *  (in log weight). `pixelTau` is the view's alone: an
 *  edge's least easing for each metre a pixel covers (a fade's weights eased by as much, so it stays the same fade from afar). */
export const SOFT = {
    sigma: 0.6,
    tauCrisp: 0.03,
    tauBroken: 0.04,
    noise: 0.16,
    noiseScale: 1.5,
    lum: 0.6,
    contrast: 0.25,
    minWeight: 0.02,
    fadeNoise: 1.0,
    pixelTau: 0.65,
};

/** Words in a category's name that make its textures' edge crisp when the catalog doesn't say (soft.rs's paint::edge_for). */
const BUILT = ['floor', 'wall', 'cobble', 'flag', 'paving', 'plank', 'wood', 'brick', 'tile', 'slab', 'carpet', 'rug', 'metal'];

/** A library texture's edge (`t` its catalog entry): its `edge`, else what its category suggests. */
export function edgeOf(t) {
    if (t?.edge === 'crisp' || t?.edge === 'broken' || t?.edge === 'soft') return t.edge;
    const c = String(t?.category ?? '').toLowerCase();
    return BUILT.some(w => c.includes(w)) ? 'crisp' : 'broken';
}

/** A texture's noise seed: FNV-1a (32 bit) of its id's bytes (UTF-8). */
export function seed(id) {
    let h = 0x811c9dc5;
    for (const b of new TextEncoder().encode(id)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    return h >>> 0;
}

/** The smoothing kernel at sample spacing `spacing` (one side's weights from -reach to reach, summing to 1), and its reach. */
export function kernel(spacing, sigma = SOFT.sigma) {
    const s = sigma / spacing,
        reach = Math.ceil(3 * s) + 1,
        k = [];
    for (let d = -reach; d <= reach; d++) k.push(Math.fround(Math.exp(-(d * d) / (2 * s * s))));
    const total = Math.fround(k.reduce((a, b) => Math.fround(a + b), 0));
    return { weights: Float32Array.from(k, v => v / total), reach };
}

/** The export's limit of walkable ground: a face's unit normal's up part (landscaper's WALKABLE_NZ, an f32). */
const WALKABLE_NZ = Math.fround(0.64);

/** The up part every walkable cell at a foot has for footPaintAt to repaint it: ground under about 40 degrees (landscaper's
 *  FOOT_GENTLE_NZ, an f32). */
const FOOT_GENTLE_NZ = Math.fround(0.766);

/** How far round a foot (samples, each way) footPaintAt looks at the face: 1.25 m, the reach of the export's cut along it
 *  (landscaper's FOOT_CLEAN). */
const FOOT_CLEAN = 2;

/** The up part every steep cell within FOOT_CLEAN of a foot has for footPaintAt to repaint it: steeper than 65 degrees
 *  (landscaper's FOOT_WALL_NZ, an f32). A face whose lower part slopes up gently (50 to 65 degrees there) keeps the smoothed
 *  paint: its faces interleave walkable and steep up the slope, and the ground's paint there cut grass teeth into it. */
const FOOT_WALL_NZ = Math.fround(0.42);

/** How far (metres) from a foot footPaintAt repainted the export cuts its faces where the ground turns steep (landscaper's
 *  foot_cut.rs REACH). */
export const FOOT_REACH = 1.25;

/** The up part under which the export draws the ground as steep `d` metres from the nearest foot footPaintAt repainted
 *  (foot_cut.rs): the gentle limit at the foot, the walkable one at FOOT_REACH and beyond. */
export function footSteepUp(d) {
    return d >= FOOT_REACH ? WALKABLE_NZ : FOOT_GENTLE_NZ + (WALKABLE_NZ - FOOT_GENTLE_NZ) * (d / FOOT_REACH);
}

/** The feet within FOOT_REACH of each sample of `feet` (1 a repainted foot, `nx` by `ny`, `s` apart) over samples i0..i1,
 *  j0..j1, into `out`: the nearest one's distance over FOOT_REACH, times 255 (255: none). */
export function footNear(feet, nx, ny, s, i0, i1, j0, j1, out) {
    const r = Math.ceil(FOOT_REACH / s);
    for (let j = Math.max(0, j0); j <= Math.min(ny - 1, j1); j++)
        for (let i = Math.max(0, i0); i <= Math.min(nx - 1, i1); i++) {
            let best = Infinity;
            for (let y = Math.max(0, j - r); y <= Math.min(ny - 1, j + r); y++)
                for (let x = Math.max(0, i - r); x <= Math.min(nx - 1, i + r); x++)
                    if (feet[y * nx + x]) best = Math.min(best, Math.hypot(x - i, y - j) * s);
            out[j * nx + i] = Math.round(Math.min(1, best / FOOT_REACH) * 255);
        }
}

/** The lesser up part of cell (i, j)'s two unit normals (heights `h`, `nx` a row, `s` apart), split as the export's render
 *  grid splits its cells (soft.rs cell_up, in doubles as it reckons it). */
function cellUp(h, nx, s, i, j) {
    const h00 = h[j * nx + i],
        h10 = h[j * nx + i + 1],
        h11 = h[(j + 1) * nx + i + 1],
        h01 = h[(j + 1) * nx + i],
        up = (a, b) => s / Math.sqrt(a * a + b * b + s * s);
    return Math.min(up(h10 - h00, h11 - h10), up(h11 - h01, h01 - h00));
}

/** Whether cell (i, j) is too steep to walk: either triangle's up part under the export's limit (soft.rs steep_cell). */
function steepCell(h, nx, s, i, j) {
    return cellUp(h, nx, s, i, j) < WALKABLE_NZ;
}

/** Whether sample (x, y) is a corner of a steep cell, and of a walkable one: `[steep, walk]`. */
function cornerOf(heights, nx, ny, s, x, y) {
    let steep = false,
        walk = false;
    for (let cy = y - 1; cy <= y; cy++)
        for (let cx = x - 1; cx <= x; cx++) {
            if (cx < 0 || cy < 0 || cx >= nx - 1 || cy >= ny - 1) continue;
            if (steepCell(heights, nx, s, cx, cy)) steep = true;
            else walk = true;
        }
    return [steep, walk];
}

/** Sample (i, j) as soft.rs foot_paint marks it: 0 no foot, 1 a foot that keeps the smoothed paint, 2 one repainted. */
function footKind(heights, nx, ny, s, i, j) {
    if (i < 0 || j < 0 || i >= nx || j >= ny) return 0;
    const [steep, walk] = cornerOf(heights, nx, ny, s, i, j);
    if (!steep || !walk) return 0;
    // (a foot: each steep cell it is a corner of rises from it, its highest corner further above it than its lowest below)
    const h0 = heights[j * nx + i];
    for (let cy = j - 1; cy <= j; cy++)
        for (let cx = i - 1; cx <= i; cx++) {
            if (cx < 0 || cy < 0 || cx >= nx - 1 || cy >= ny - 1 || !steepCell(heights, nx, s, cx, cy)) continue;
            const c = [heights[cy * nx + cx], heights[cy * nx + cx + 1], heights[(cy + 1) * nx + cx], heights[(cy + 1) * nx + cx + 1]];
            if (!(Math.max(...c) - h0 > h0 - Math.min(...c))) return 0;
        }
    // (and the ground before it gentle: each walkable cell it is a corner of; near the walkable limit the export's walkable and
    // steep faces interleave along the foot, and the ground's paint there cut grass teeth into the face)
    for (let cy = j - 1; cy <= j; cy++)
        for (let cx = i - 1; cx <= i; cx++) {
            if (cx < 0 || cy < 0 || cx >= nx - 1 || cy >= ny - 1) continue;
            const u = cellUp(heights, nx, s, cx, cy);
            if (u >= WALKABLE_NZ && u < FOOT_GENTLE_NZ) return 1;
        }
    // (and a straight wall: each steep cell within FOOT_CLEAN samples of it steeper than FOOT_WALL_NZ)
    for (let cy = j - FOOT_CLEAN; cy < j + FOOT_CLEAN; cy++)
        for (let cx = i - FOOT_CLEAN; cx < i + FOOT_CLEAN; cx++) {
            if (cx < 0 || cy < 0 || cx >= nx - 1 || cy >= ny - 1) continue;
            const u = cellUp(heights, nx, s, cx, cy);
            if (u < WALKABLE_NZ && u >= FOOT_WALL_NZ) return 1;
        }
    return 2;
}

/** How far along a foot (samples) footPaintAt eases its paint in from a foot that keeps the smoothed paint (landscaper's
 *  FOOT_TAPER): the face's skirt there fades into the repainted foot's clean edge. */
const FOOT_TAPER = 3;

/** The share of the ground's paint repainted foot (i, j) takes, as soft.rs foot_taper: its distance along the foot (through
 *  repainted feet, 8 ways, a diagonal step √2) to the nearest foot that keeps the smoothed paint, over FOOT_TAPER; 1 at that or
 *  further. */
function footTaper(heights, nx, ny, s, i, j) {
    const r = FOOT_TAPER,
        side = 2 * r + 1,
        kinds = new Uint8Array(side * side),
        d = new Float64Array(side * side).fill(Infinity),
        at = (dx, dy) => kinds[(dy + r) * side + dx + r];
    for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) kinds[(dy + r) * side + dx + r] = footKind(heights, nx, ny, s, i + dx, j + dy);
    d[r * side + r] = 0;
    // (a few rounds of relaxing the window's steps settle every path inside it)
    for (let round = 0; round < side * 2; round++)
        for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
                if (at(dx, dy) === 0 || (!dx && !dy)) continue;
                const here = (dy + r) * side + dx + r;
                for (let sy = -1; sy <= 1; sy++)
                    for (let sx = -1; sx <= 1; sx++) {
                        if (!sx && !sy) continue;
                        const fx = dx + sx,
                            fy = dy + sy;
                        if (Math.abs(fx) > r || Math.abs(fy) > r) continue;
                        // (through feet that are repainted only: a foot that keeps it ends the path)
                        if ((fx || fy) && at(fx, fy) !== 2) continue;
                        const step = sx && sy ? Math.SQRT2 : 1;
                        d[here] = Math.min(d[here], d[(fy + r) * side + fx + r] + step);
                    }
            }
    let best = r;
    for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) if (at(dx, dy) === 1) best = Math.min(best, d[(dy + r) * side + dx + r]);
    return best / r;
}

/**
 * The paint and blend layer the ground's smoothing reads at area sample (i, j) (`mats`, `heights` and `blend` the area's, `nx`
 * by `ny`), `[paint, layer]` (layer as blend.js packs it), as landscaper's soft.rs foot_paint: a sample at a face's foot (a
 * corner of both steep and walkable cells, each steep cell rising from it, each walkable one under about 40 degrees, each steep
 * cell within 1.25 m steeper than 65 degrees: a straight wall, not a mound's gentle flank) takes the
 * walkable ground's beside it (its eight neighbours that are corners of no steep cell): where none of them has a brush's two
 * textures, the paint most of them have (a tie to the lower palette index) and no layer; else their textures' weights together
 * (each 255 a sample: a layered one `255 - w` its paint's and `w` its second's), the heaviest its paint and the next its layer
 * at its share, so a fade runs on to the foot as the brush gave it beside it. The face keeps its paint (it is drawn from the
 * paint itself), so the ground's edge lands at its foot: smoothed as it was, a cliff's rock reached 0.3 m onto the grass
 * before its foot, lying flat, a kerb along every face in the game. Not at its top, where the ground rolls over into the face
 * and grass there read as a dark band.
 */
export function footPaintAt(mats, heights, blend, nx, ny, i, j, s = SPACING) {
    const k = j * nx + i,
        same = [mats[k], blend ? blend[k] : 0];
    const corner = (x, y) => cornerOf(heights, nx, ny, s, x, y);
    if (footKind(heights, nx, ny, s, i, j) !== 2) return same;
    // (a brush's two textures, as soften fades them: a second texture of some weight but not all)
    const two = n => {
        const v = blend ? blend[n] : 0,
            w = v >>> 8;
        return w > 0 && w < 255 && (v & 255) !== mats[n];
    };
    const weight = new Map(),
        add = (m, w) => weight.set(m, (weight.get(m) ?? 0) + w);
    let brushed = false;
    for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
            const x = i + dx,
                y = j + dy;
            if ((!dx && !dy) || x < 0 || y < 0 || x >= nx || y >= ny || corner(x, y)[0]) continue;
            // (a layer pinned to its second at 255 weighs as that)
            const n = y * nx + x,
                v = blend ? blend[n] : 0;
            add(mats[n], 255 - (v >>> 8));
            add(v & 255, v >>> 8);
            brushed ||= two(n);
        }
    // (the heaviest and the next, ties to the lower index)
    const order = [...weight].filter(([, w]) => w > 0).sort((p, q) => q[1] - p[1] || p[0] - q[0]);
    if (!order.length) return same;
    let got = [order[0][0], 0];
    if (brushed && order.length > 1) {
        // (the second's share of the two, rounded: at most 128, so the first stays the paint)
        const a = order[0][1],
            b = order[1][1],
            q = Math.floor((510 * b + a + b) / (2 * (a + b)));
        if (q) got = [order[0][0], (q << 8) | order[1][0]];
    } else if (mats[k] !== order[0][0]) {
        // (near a foot that keeps the smoothed paint, the face's paint at FOOT_TAPER's share: its skirt fades out)
        const t = footTaper(heights, nx, ny, s, i, j);
        if (t < 1) {
            const w = Math.round(255 * (1 - t));
            if (w) got = [order[0][0], (w << 8) | mats[k]];
        }
    }
    // (unchanged where the foot already has the ground's paint and no brush's two textures of its own)
    if ((got[0] === mats[k] && !two(k) && !brushed) || (got[0] === same[0] && got[1] === same[1])) return same;
    return got;
}

/** Every area sample footPaintAt changes, `[sample, paint, layer]` in order (soft.rs foot_paint's list). */
export function footPaint(mats, heights, blend, nx, ny, s = SPACING) {
    const out = [];
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            const k = j * nx + i,
                [m, v] = footPaintAt(mats, heights, blend, nx, ny, i, j, s);
            if (m !== mats[k] || v !== (blend ? blend[k] : 0)) out.push([k, m, v]);
        }
    return out;
}

/** How near (samples, a square) a hard edge's samples keep a sample beside a fade unfaded (soft.rs HARD_EDGE). */
const HARD_EDGE = 1;

/**
 * Smooths paint `src` (palette indices, `nx` by `ny`, rows from the south) over samples i0..i1, j0..j1 into `out` (RGBA a
 * sample): the heaviest texture, the next, and the next's share of the two times 255 (0, and the second the first, when it has
 * none); ties go to the lower palette index. Beyond the grid the edge's samples carry on, as the bake's fields clamp to its halo.
 * A sample with a weight in `blend` (blend.js; null: none) takes its own two textures instead, as the bake does.
 */
export function soften(src, nx, ny, i0, i1, j0, j1, out, k, blend = null) {
    const { weights: kw, reach } = k;
    const acc = new Float32Array(256),
        seen = new Uint8Array(256),
        used = [];
    const at = (i, j) => src[Math.min(Math.max(j, 0), ny - 1) * nx + Math.min(Math.max(i, 0), nx - 1)];
    // (most samples see one texture all round: `run[k]` is how far the run of sample k's texture reaches either way along its
    // row, capped at reach, so a sample whose rows all run `reach` both ways in its texture needs no sum)
    const w = i1 - i0 + 1 + 2 * reach,
        h = j1 - j0 + 1 + 2 * reach,
        run = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
        const j = j0 - reach + y;
        let left = 0;
        for (let x = 0; x < w; x++) {
            left = x > 0 && at(i0 - reach + x - 1, j) === at(i0 - reach + x, j) ? Math.min(left + 1, reach) : 0;
            run[y * w + x] = left;
        }
        let right = 0;
        for (let x = w - 1; x >= 0; x--) {
            right = x < w - 1 && at(i0 - reach + x + 1, j) === at(i0 - reach + x, j) ? Math.min(right + 1, reach) : 0;
            run[y * w + x] = Math.min(run[y * w + x], right);
        }
    }
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const o = (j * nx + i) * 4,
                m0 = at(i, j),
                x = i - i0 + reach;
            let one = true;
            for (let dy = -reach; dy <= reach && one; dy++) one = run[(j - j0 + reach + dy) * w + x] >= reach && at(i, j + dy) === m0;
            if (one) {
                out[o] = out[o + 1] = m0;
                out[o + 2] = out[o + 3] = 0;
                continue;
            }
            used.length = 0;
            for (let dy = -reach; dy <= reach; dy++) {
                const wy = kw[dy + reach];
                for (let dx = -reach; dx <= reach; dx++) {
                    const m = at(i + dx, j + dy);
                    if (!seen[m]) {
                        seen[m] = 1;
                        acc[m] = 0;
                        used.push(m);
                    }
                    acc[m] += wy * kw[dx + reach];
                }
            }
            // (in palette order, the later only winning when heavier: ties go to the lower index, as the bake's)
            used.sort((p, q) => p - q);
            let a = -1,
                wa = -1,
                b = -1,
                wb = -1;
            for (const m of used) {
                seen[m] = 0;
                if (acc[m] > wa) {
                    [b, wb, a, wa] = [a, wa, m, acc[m]];
                } else if (acc[m] > wb) [b, wb] = [m, acc[m]];
            }
            const q = wb > 0 ? Math.round((255 * wb) / (wa + wb)) : 0;
            out[o] = a;
            out[o + 1] = q === 0 ? a : b;
            out[o + 2] = q;
            out[o + 3] = 0;
        }
    if (!blend) return;
    // A brush's fade (soft.rs step 7): a sample whose layer gives it two textures is faded (alpha 255), and so is every sample
    // within the smoothing's reach of one, those without a layer in their own paint alone (the smoothing reads a faded sample's
    // paint as hard paint and would spill it past the fade, where it shows by weight); but not within a sample of a hard edge
    // (two unfaded samples of different textures side by side), which keeps the smoothing, or it would show the grid's steps.
    const own = (i, j) => {
        if (i < 0 || j < 0 || i >= nx || j >= ny) return false;
        const s = j * nx + i,
            v = blend[s],
            b = v & 255,
            w = v >>> 8;
        return w > 0 && w < 255 && b !== src[s];
    };
    // (an unfaded sample's one texture: its paint, or its pinned layer's; -1 faded or off the grid)
    const hard = (i, j) => {
        if (i < 0 || j < 0 || i >= nx || j >= ny) return -1;
        const s = j * nx + i,
            v = blend[s],
            b = v & 255,
            w = v >>> 8;
        if (w === 0 || b === src[s]) return src[s];
        return w === 255 ? b : -1;
    };
    const edge = (i, j) => {
        const t = hard(i, j);
        if (t < 0) return false;
        for (let dj = -1; dj <= 1; dj++)
            for (let di = -1; di <= 1; di++) {
                const o = hard(i + di, j + dj);
                if (o >= 0 && o !== t) return true;
            }
        return false;
    };
    const nearEdge = (i, j) => {
        for (let dj = -HARD_EDGE; dj <= HARD_EDGE; dj++)
            for (let di = -HARD_EDGE; di <= HARD_EDGE; di++) if (edge(i + di, j + dj)) return true;
        return false;
    };
    const fw = i1 - i0 + 1,
        near = new Uint8Array(fw * (j1 - j0 + 1 + 2 * reach));
    for (let y = 0; y < j1 - j0 + 1 + 2 * reach; y++)
        for (let x = 0; x < fw; x++) {
            let f = 0;
            for (let d = -reach; d <= reach && !f; d++) f = own(i0 + x + d, j0 - reach + y) ? 1 : 0;
            near[y * fw + x] = f;
        }
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const s = j * nx + i,
                v = blend[s],
                o = s * 4,
                m = src[s];
            let faded = own(i, j) ? 1 : 0;
            for (let d = 0; d <= 2 * reach && !faded; d++) faded = near[(j - j0 + d) * fw + (i - i0)];
            if (faded && !own(i, j) && nearEdge(i, j)) faded = 0;
            out[o + 3] = faded ? 255 : 0;
            if (v < 256) {
                if (faded) {
                    out[o] = out[o + 1] = m;
                    out[o + 2] = 0;
                }
                continue;
            }
            const b = v & 255,
                w = v >>> 8;
            // (the heavier first: the paint, unless the second weighs more than half)
            const swap = w > 128 && b !== m;
            out[o] = swap ? b : m;
            out[o + 1] = b === m ? m : swap ? m : b;
            out[o + 2] = b === m ? 0 : swap ? 255 - w : w;
        }
}

/**
 * The soft paint of `area` as the view draws it: over its band's grid when it has one (so the area's edge is smoothed with the
 * band's paint beyond it, as the bake's halo does), else the area's. `origin`: samples from the grid's first to the area's.
 */
export class SoftGrid {
    constructor(area, spacing) {
        const b = area.band;
        this.area = area;
        this.band = b;
        this.origin = b ? b.n : 0;
        this.nx = b ? b.nx : area.nx;
        this.ny = b ? b.ny : area.ny;
        this.k = kernel(spacing);
        this.src = new Uint8Array(this.nx * this.ny);
        this.blend = new Uint16Array(this.nx * this.ny);
        this.out = new Uint8Array(this.nx * this.ny * 4);
        // (the feet footPaintAt repainted, and how near each sample is to one: footNear)
        this.feet = new Uint8Array(this.nx * this.ny);
        this.near = new Uint8Array(this.nx * this.ny).fill(255);
        this.spacing = spacing;
        this.read(0, this.nx - 1, 0, this.ny - 1);
        soften(this.src, this.nx, this.ny, 0, this.nx - 1, 0, this.ny - 1, this.out, this.k, this.blend);
        footNear(this.feet, this.nx, this.ny, spacing, 0, this.nx - 1, 0, this.ny - 1, this.near);
    }

    /** Whether this grid still fits `area` (the same area, band and size). */
    fits(area) {
        return area === this.area && area.band === this.band && this.nx === (area.band ? area.band.nx : area.nx);
    }

    /** Copies the paint into src over grid samples i0..i1, j0..j1; the rectangle where it changed, or null. */
    read(i0, i1, j0, j1) {
        const { area, band, origin: n, nx } = this;
        let c0 = Infinity,
            c1 = -1,
            r0 = Infinity,
            r1 = -1;
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const ai = i - n,
                    aj = j - n,
                    own = ai >= 0 && aj >= 0 && ai < area.nx && aj < area.ny,
                    [m, v] = own
                        ? footPaintAt(area.materials, area.heights, area.blend, area.nx, area.ny, ai, aj)
                        : [band.materials[j * nx + i], band.blend[j * nx + i]];
                const k = j * nx + i,
                    foot = own && (m !== area.materials[aj * area.nx + ai] || v !== (area.blend ? area.blend[aj * area.nx + ai] : 0));
                if (this.feet[k] !== +foot) {
                    this.feet[k] = +foot;
                    this.feetChanged = true;
                }
                if (this.src[k] === m && this.blend[k] === v) continue;
                this.src[k] = m;
                this.blend[k] = v;
                if (i < c0) c0 = i;
                if (i > c1) c1 = i;
                if (j < r0) r0 = j;
                if (j > r1) r1 = j;
            }
        return c1 < 0 ? null : { i0: c0, i1: c1, j0: r0, j1: r1 };
    }

    /** The area's samples `r` (i0..i1, j0..j1, area samples) changed, or with null anywhere in the band: smoothed again where it
     *  reaches. The grid samples whose soft paint changed, or null. */
    refresh(r) {
        const { nx, ny, origin: n } = this;
        // (a sample's foot paint reads the cells two samples round it, and the feet FOOT_TAPER round it theirs: footPaintAt)
        const m = 2 + FOOT_TAPER,
            read = r
                ? {
                      i0: Math.max(0, r.i0 - m + n),
                      i1: Math.min(nx - 1, r.i1 + m + n),
                      j0: Math.max(0, r.j0 - m + n),
                      j1: Math.min(ny - 1, r.j1 + m + n),
                  }
                : { i0: 0, i1: nx - 1, j0: 0, j1: ny - 1 };
        this.feetChanged = false;
        this.nearChanged = null;
        const changed = this.read(read.i0, read.i1, read.j0, read.j1);
        if (this.feetChanged) {
            const f = Math.ceil(FOOT_REACH / this.spacing),
                m = {
                    i0: Math.max(0, read.i0 - f),
                    i1: Math.min(nx - 1, read.i1 + f),
                    j0: Math.max(0, read.j0 - f),
                    j1: Math.min(ny - 1, read.j1 + f),
                };
            footNear(this.feet, nx, ny, this.spacing, m.i0, m.i1, m.j0, m.j1, this.near);
            this.nearChanged = m;
        }
        if (!changed) return null;
        const e = this.k.reach,
            s = {
                i0: Math.max(0, changed.i0 - e),
                i1: Math.min(nx - 1, changed.i1 + e),
                j0: Math.max(0, changed.j0 - e),
                j1: Math.min(ny - 1, changed.j1 + e),
            };
        soften(this.src, nx, ny, s.i0, s.i1, s.j0, s.j1, this.out, this.k, this.blend);
        return s;
    }
}

// The bake's noise (soft.rs's hash, value and fbm): two octaves of value noise, in about -1..1, in f32 as the bake has it.
const f32 = Math.fround;

function hash(x, y, s) {
    let h = (Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(s, 0xcb1ab31f)) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 0x5bd1e995) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    return f32(f32((h & 0xffff) / 65535) * 2 - 1);
}

function value(x, y, s) {
    const xi = Math.floor(x),
        yi = Math.floor(y);
    let tx = f32(x - xi),
        ty = f32(y - yi);
    tx = f32(tx * tx * f32(3 - 2 * tx));
    ty = f32(ty * ty * f32(3 - 2 * ty));
    const a = f32(hash(xi, yi, s) + f32(f32(hash(xi + 1, yi, s) - hash(xi, yi, s)) * tx));
    const b = f32(hash(xi, yi + 1, s) + f32(f32(hash(xi + 1, yi + 1, s) - hash(xi, yi + 1, s)) * tx));
    return f32(a + f32(f32(b - a) * ty));
}

/** The bake's noise at (x, y) for seed `s`. */
export function fbm(x, y, s) {
    x = f32(x);
    y = f32(y);
    return f32(f32(0.65 * value(x, y, s)) + f32(0.35 * value(f32(f32(x * f32(3.1)) + 17), f32(f32(y * f32(3.1)) - 5), (s + 101) >>> 0)));
}

const luminance = c => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/** The textures showing at area point (x, y) of soft grid `g` (its `out`, `nx`, `ny`, `origin`), heaviest first: [index,
 *  weight] pairs weighing more than SOFT.minWeight. */
export function softMix(g, spacing, x, y) {
    return softRead(g, spacing, x, y).mix;
}

/** softMix's entries at area point (x, y), and how faded the point is (soft.rs's step 7): its four samples', bilinear. */
export function softRead(g, spacing, x, y) {
    const { out, nx, ny, origin } = g;
    const fx = Math.min(Math.max(x / spacing + origin, 0), nx - 1),
        fy = Math.min(Math.max(y / spacing + origin, 0), ny - 1);
    const bi = Math.min(Math.floor(fx), nx - 2),
        bj = Math.min(Math.floor(fy), ny - 2),
        tx = fx - bi,
        ty = fy - bj;
    const w = new Map();
    const add = (m, v) => v > 0 && w.set(m, (w.get(m) ?? 0) + v);
    let fade = 0;
    for (const [i, j, b] of [
        [bi, bj, (1 - tx) * (1 - ty)],
        [bi + 1, bj, tx * (1 - ty)],
        [bi, bj + 1, (1 - tx) * ty],
        [bi + 1, bj + 1, tx * ty],
    ]) {
        const o = (j * nx + i) * 4,
            share = out[o + 2] / 255;
        add(out[o], b * (1 - share));
        add(out[o + 1], b * share);
        if (out[o + 3]) fade += b;
    }
    return { mix: [...w].filter(([, v]) => v > SOFT.minWeight).sort((p, q) => q[1] - p[1] || p[0] - q[0]), fade };
}

/** An entry's score before its light and dark (soft.rs's `score`): weight `w`, noise `n` (fbm there on a broken edge, else
 *  0), at a point faded `fade`, eased by `tau`. */
export function softScore(w, n, fade, tau) {
    const hard = w + SOFT.noise * n;
    if (fade <= 0) return hard;
    const soft = 1 + tau * (Math.log(Math.max(w, SOFT.minWeight)) + SOFT.fadeNoise * n * Math.min(1, 4 * w * (1 - w)));
    return hard + fade * (soft - hard);
}

/**
 * The ground's colour (display values, 0..1) at area point (x, y) from soft grid `g`, as the bake and the view's shader draw it:
 * `colour(m)` texture m's colour there, `looks[m]` its { edge, seed, mean } (mean: its picture's mean luminance).
 */
export function softColour(g, spacing, x, y, colour, looks) {
    const { mix, fade } = softRead(g, spacing, x, y);
    if (!mix.length) return [0, 0, 0];
    if (mix.length === 1) return colour(mix[0][0]);
    // (the softer style wins: soft, then broken, then crisp)
    if (mix.some(([m]) => looks[m].edge === 'soft')) {
        const total = mix.reduce((t, [, w]) => t + w, 0),
            out = [0, 0, 0];
        for (const [m, w] of mix) {
            const c = colour(m);
            for (let k = 0; k < 3; k++) out[k] += (c[k] * w) / total;
        }
        return out;
    }
    const broken = mix.some(([m]) => looks[m].edge === 'broken'),
        tau = broken ? SOFT.tauBroken : SOFT.tauCrisp,
        [first, second] = [mix[0][0], mix[1][0]];
    const read = mix.map(([m, w]) => {
        const c = colour(m);
        if (!broken) return [c, softScore(w, 0, fade, tau)];
        const partner = m === first ? second : first,
            toward = Math.min(Math.max((looks[partner].mean - looks[m].mean) / SOFT.contrast, -1), 1);
        return [
            c,
            softScore(w, fbm(x / SOFT.noiseScale, y / SOFT.noiseScale, looks[m].seed), fade, tau) +
                SOFT.lum * (luminance(c) - looks[m].mean) * toward,
        ];
    });
    const best = Math.max(...read.map(r => r[1]));
    let total = 0;
    const out = [0, 0, 0];
    for (const [c, s] of read) {
        const e = Math.exp((s - best) / tau);
        total += e;
        for (let k = 0; k < 3; k++) out[k] += c[k] * e;
    }
    return out.map(v => v / total);
}

/** A texture weighing under this against the heaviest at a crisp or broken edge leaves its relief out (its normal map isn't
 *  read): its share of the normal is under 0.1%. */
const RELIEF_SKIP = '0.001';

/**
 * GLSL for the view's fragment shader: `SOFT_SPLAT(area, px, out, relief)` sets vec4 `out` to the ground's colour at area point `area`
 * (vec2) from the soft grid (uSoft, uSoftN samples, uSoftOrigin to the area's first), each texture drawn by the macro
 * `SPLAT(layer)` (linear colour) and described by uLayers (a texel a palette index: r 1 for a broken edge and 2 for a soft one, g its mean
 * luminance, b and a its noise seed's low and high 16 bits; uSoft's alpha a sample a brush faded). softColour's rule, worked in
 * display values as the bake works,
 * except that an edge eases over at least about a pixel (`px`, metres a pixel there): far off, where the game's mipmaps blur
 * the bake's edge, a sharper one would crawl as the camera moves.
 * It sets vec3 `relief` too, to the textures' relief normals (the macro `SPLAT_N(layer)`) weighed as their colours are; a texture
 * under RELIEF_SKIP of the heaviest's weight on a crisp or broken edge isn't read for it.
 */
export const SOFT_GLSL = `
float footSteepUp(vec2 area) {
    vec2 sf = clamp(area / ${SPACING.toFixed(4)} + uSoftOrigin, vec2(0.0), uSoftN - 1.0);
    vec2 sb = min(floor(sf), uSoftN - 2.0), st = sf - sb;
    ivec2 si = ivec2(sb);
    float a = mix(texelFetch(uFootNear, si, 0).r, texelFetch(uFootNear, si + ivec2(1, 0), 0).r, st.x);
    float b = mix(texelFetch(uFootNear, si + ivec2(0, 1), 0).r, texelFetch(uFootNear, si + ivec2(1, 1), 0).r, st.x);
    float t = mix(a, b, st.y);
    return t >= 1.0 ? ${WALKABLE_NZ.toFixed(2)} : ${FOOT_GENTLE_NZ.toFixed(3)} + (${WALKABLE_NZ.toFixed(2)} - ${FOOT_GENTLE_NZ.toFixed(3)}) * t;
}
uint softU(int v) { return v < 0 ? ~uint(-v) + 1u : uint(v); }
float softHash(int x, int y, uint s) {
    uint h = softU(x) * 0x8da6b343u ^ softU(y) * 0xd8163841u ^ s * 0xcb1ab31fu;
    h ^= h >> 13u;
    h *= 0x5bd1e995u;
    h ^= h >> 15u;
    return float(h & 0xffffu) / 65535.0 * 2.0 - 1.0;
}
float softValue(vec2 p, uint s) {
    vec2 i = floor(p), t = p - i;
    t = t * t * (3.0 - 2.0 * t);
    int x = int(i.x), y = int(i.y);
    float a = softHash(x, y, s) + (softHash(x + 1, y, s) - softHash(x, y, s)) * t.x;
    float b = softHash(x, y + 1, s) + (softHash(x + 1, y + 1, s) - softHash(x, y + 1, s)) * t.x;
    return a + (b - a) * t.y;
}
float softFbm(vec2 p, uint s) { return 0.65 * softValue(p, s) + 0.35 * softValue(p * 3.1 + vec2(17.0, -5.0), s + 101u); }
vec3 softDisplay(vec3 c) {
    return mix(pow(max(c, vec3(0.0)), vec3(0.41666)) * 1.055 - vec3(0.055), c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}
vec3 softLinear(vec3 c) {
    return mix(pow(c * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), c * 0.0773993808, vec3(lessThanEqual(c, vec3(0.04045))));
}
vec4 softLayer(float m) { return texelFetch(uLayers, ivec2(int(m), 0), 0); }
#define SOFT_SPLAT(area, px, result, relief) { \\
    vec2 sf = clamp(area / ${SPACING.toFixed(4)} + uSoftOrigin, vec2(0.0), uSoftN - 1.0); \\
    vec2 sb = min(floor(sf), uSoftN - 2.0); \\
    vec2 st = sf - sb; \\
    ivec2 si = ivec2(sb); \\
    float em[8], ew[8], fade = 0.0; \\
    int en = 0; \\
    for (int k = 0; k < 4; k++) { \\
        ivec2 o = ivec2(k % 2, k / 2); \\
        vec4 c = texelFetch(uSoft, si + o, 0); \\
        float b = (o.x == 1 ? st.x : 1.0 - st.x) * (o.y == 1 ? st.y : 1.0 - st.y); \\
        float share = floor(c.b * 255.0 + 0.5) / 255.0; \\
        if (c.a > 0.5) fade += b; \\
        for (int h = 0; h < 2; h++) { \\
            float m = floor((h == 0 ? c.r : c.g) * 255.0 + 0.5), v = b * (h == 0 ? 1.0 - share : share); \\
            if (v <= 0.0) continue; \\
            int f = -1; \\
            for (int e = 0; e < 8; e++) if (e < en && em[e] == m) f = e; \\
            if (f >= 0) ew[f] += v; \\
            else { em[en] = m; ew[en] = v; en++; } \\
        } \\
    } \\
    int i1 = -1, i2 = -1; \\
    bool broken = false, soft = false; \\
    for (int e = 0; e < 8; e++) { \\
        if (e >= en || ew[e] <= ${SOFT.minWeight.toFixed(3)}) continue; \\
        float style = softLayer(em[e]).r; \\
        if (style > 1.5) soft = true; \\
        else if (style > 0.5) broken = true; \\
        if (i1 < 0 || ew[e] > ew[i1] || (ew[e] == ew[i1] && em[e] < em[i1])) { i2 = i1; i1 = e; } \\
        else if (i2 < 0 || ew[e] > ew[i2] || (ew[e] == ew[i2] && em[e] < em[i2])) i2 = e; \\
    } \\
    if (i1 < 0) result = vec4(0.0, 0.0, 0.0, 1.0); \\
    else if (i2 < 0) { result = SPLAT(em[i1]); relief = SPLAT_N(em[i1]); } \\
    else if (soft) { \\
        vec3 sum = vec3(0.0), rsum = vec3(0.0); \\
        float total = 0.0; \\
        for (int e = 0; e < 8; e++) { \\
            if (e >= en || ew[e] <= ${SOFT.minWeight.toFixed(3)}) continue; \\
            sum += softDisplay(SPLAT(em[e]).rgb) * ew[e]; \\
            rsum += SPLAT_N(em[e]) * ew[e]; \\
            total += ew[e]; \\
        } \\
        result = vec4(softLinear(sum / total), 1.0); \\
        relief = rsum / total; \\
    } \\
    else { \\
        vec3 sc[8]; \\
        float tau = max(broken ? ${SOFT.tauBroken.toFixed(3)} : ${SOFT.tauCrisp.toFixed(3)}, ${SOFT.pixelTau.toFixed(3)} * px); \\
        float ss[8], best = -1e9; \\
        for (int e = 0; e < 8; e++) { \\
            if (e >= en || ew[e] <= ${SOFT.minWeight.toFixed(3)}) continue; \\
            vec3 c = softDisplay(SPLAT(em[e]).rgb); \\
            float n = 0.0, lum = 0.0; \\
            if (broken) { \\
                vec4 l = softLayer(em[e]), p = softLayer(e == i1 ? em[i2] : em[i1]); \\
                n = softFbm(area / ${SOFT.noiseScale.toFixed(3)}, uint(l.b) | (uint(l.a) << 16u)); \\
                lum = ${SOFT.lum.toFixed(3)} * (dot(c, vec3(0.3, 0.59, 0.11)) - l.g) * clamp((p.g - l.g) / ${SOFT.contrast.toFixed(3)}, -1.0, 1.0); \\
            } \\
            float s = ew[e] + ${SOFT.noise.toFixed(3)} * n; \\
            if (fade > 0.0) s += fade * (1.0 + tau * (log(max(ew[e], ${SOFT.minWeight.toFixed(3)})) + ${SOFT.fadeNoise.toFixed(3)} * n * \\
                min(1.0, 4.0 * ew[e] * (1.0 - ew[e]))) - s); \\
            s += lum; \\
            sc[e] = c; \\
            ss[e] = s; \\
            best = max(best, s); \\
        } \\
        vec3 sum = vec3(0.0), rsum = vec3(0.0); \\
        float total = 0.0, rtotal = 0.0; \\
        for (int e = 0; e < 8; e++) { \\
            if (e >= en || ew[e] <= ${SOFT.minWeight.toFixed(3)}) continue; \\
            float x = exp((ss[e] - best) / tau); \\
            sum += sc[e] * x; \\
            total += x; \\
            if (x < ${RELIEF_SKIP}) continue; \\
            rsum += SPLAT_N(em[e]) * x; \\
            rtotal += x; \\
        } \\
        result = vec4(softLinear(sum / total), 1.0); \\
        relief = rsum / rtotal; \\
    } \\
}
`;
