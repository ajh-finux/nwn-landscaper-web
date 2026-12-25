// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Edits by rule (commands.js `rule`): paint, raise, lower or scatter wherever the ground meets conditions, instead of where a
// brush went. A condition is a range of something the ground has: its slope, its height, how far it is from water, from steep
// ground, from a texture, from objects. Each sample gets a weight, 0 outside any range and easing up to 1 over each range's
// `soft` margin inside it, times a seeded noise that breaks the edges up into patches; the action then works by that weight.
// The ground decides where, so a meadow follows the low damp ground and a trail's verge follows the trail, as nature does, and every
// editor of a live session works out the same weights from the same area and command.

import { createNoise2D } from 'simplex-noise';
import { fromBase64, SPACING, toBase64 } from './area.js';
import * as dm from './dmath.js';
import { paintPartsOver, pinned, secondOf, weightOf } from './blend.js';
import { mixPlan, patchShares } from './mix.js';
import { insideShape, SHAPE_MIN } from './shapefill.js';

/** Ground steeper than this (degrees) is a cliff, for the `cliff` condition. */
export const CLIFF_SLOPE = 45;
/** The conditions a rule may have, each `{ min?, max?, soft? }`. */
export const CONDITIONS = ['slope', 'height', 'water', 'cliff', 'objects', 'texture', 'samples'];
/** How far (metres) distances are measured: further counts as this far. */
const FAR = 200;

/** Whether object `o` is an import tile's fixed part (`@import:<area>:<xx><yy>`): it stands at the tile's middle but spans the
 * tile, so it is no thing to measure from or keep clear of. */
const spans = o => /^@import:[^:]+:\d{4}$/.test(o.model ?? '');

/** Mulberry32: a seeded generator of numbers in [0, 1). */
export function seededRandom(seed) {
    let s = seed | 0;
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** How far `v` is inside range `r` ({ min?, max?, soft? }): 0 outside it, easing up to 1 over `soft` inside either end. */
export function within(v, r) {
    const s = r.soft ?? 0;
    // (with no soft margin the ends are in the range: on the ground a distance's max 0 means on it)
    const ease = d => (s > 0 ? smooth(d / s) : 1);
    let w = 1;
    if (r.min != null) w *= v < r.min ? 0 : ease(v - r.min);
    if (r.max != null) w *= v > r.max ? 0 : ease(r.max - v);
    return w;
}

/** Slope in degrees at each sample, from its neighbours' heights. */
export function slopes(a) {
    const { nx, ny, heights: h } = a,
        out = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            const l = h[j * nx + Math.max(0, i - 1)],
                r = h[j * nx + Math.min(nx - 1, i + 1)],
                d = h[Math.max(0, j - 1) * nx + i],
                u = h[Math.min(ny - 1, j + 1) * nx + i];
            const sx = (r - l) / (SPACING * (Math.min(nx - 1, i + 1) - Math.max(0, i - 1)) || 1),
                sy = (u - d) / (SPACING * (Math.min(ny - 1, j + 1) - Math.max(0, j - 1)) || 1);
            out[j * nx + i] = (dm.atan(dm.hypot(sx, sy)) * 180) / Math.PI;
        }
    return out;
}

/** Metres from each sample to the nearest sample `seed` marks (0 on it), by a two-pass chamfer over the grid; FAR when none. */
export function distances(nx, ny, seed) {
    const d = new Float32Array(nx * ny),
        o = SPACING,
        g = SPACING * Math.SQRT2;
    for (let k = 0; k < d.length; k++) d[k] = seed(k) ? 0 : FAR;
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            const k = j * nx + i;
            let v = d[k];
            if (i > 0) v = Math.min(v, d[k - 1] + o);
            if (j > 0) {
                v = Math.min(v, d[k - nx] + o);
                if (i > 0) v = Math.min(v, d[k - nx - 1] + g);
                if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + g);
            }
            d[k] = v;
        }
    for (let j = ny - 1; j >= 0; j--)
        for (let i = nx - 1; i >= 0; i--) {
            const k = j * nx + i;
            let v = d[k];
            if (i < nx - 1) v = Math.min(v, d[k + 1] + o);
            if (j < ny - 1) {
                v = Math.min(v, d[k + nx] + o);
                if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + g);
                if (i > 0) v = Math.min(v, d[k + nx - 1] + g);
            }
            d[k] = v;
        }
    return d;
}

/** Samples `marked` (k => bool) of an area of `n` samples as a bitset in base64 (bit k of byte k >> 3), as rules carry them. */
export function sampleBits(n, marked) {
    const bytes = new Uint8Array((n + 7) >> 3);
    for (let k = 0; k < n; k++) if (marked(k)) bytes[k >> 3] |= 1 << (k & 7);
    return toBase64(bytes);
}

/** The bitset sampleBits made, read back for an area of `n` samples: k => bool; throws when it is another area's size. */
function bitsOf(text, n, what) {
    const bytes = fromBase64(text);
    if (bytes.length !== (n + 7) >> 3) throw new Error(`${what} is a bitset of this area's ${n} samples`);
    return k => (bytes[k >> 3] >> (k & 7)) & 1;
}

/** The samples of rectangle `region` (metres; the whole area when none), and inside outline `shape`'s box when given: `{ i0, i1, j0, j1 }`, or null when it misses the area. */
export function sampleRect(a, region, shape = null) {
    if (shape) {
        const xs = shape.map(p => p.x),
            ys = shape.map(p => p.y);
        const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
        if (region)
            Object.assign(box, {
                x0: Math.max(box.x0, Math.min(region.x0, region.x1)),
                x1: Math.min(box.x1, Math.max(region.x0, region.x1)),
                y0: Math.max(box.y0, Math.min(region.y0, region.y1)),
                y1: Math.min(box.y1, Math.max(region.y0, region.y1)),
            });
        region = box;
    }
    if (!region) return { i0: 0, i1: a.nx - 1, j0: 0, j1: a.ny - 1 };
    const i0 = Math.max(0, Math.ceil(Math.min(region.x0, region.x1) / SPACING)),
        i1 = Math.min(a.nx - 1, Math.floor(Math.max(region.x0, region.x1) / SPACING)),
        j0 = Math.max(0, Math.ceil(Math.min(region.y0, region.y1) / SPACING)),
        j1 = Math.min(a.ny - 1, Math.floor(Math.max(region.y0, region.y1) / SPACING));
    return i0 > i1 || j0 > j1 ? null : { i0, i1, j0, j1 };
}

/**
 * The weight of each sample of area `a` under rule `rule` (`{ where, noise, region }`, as commands.js `rule` takes it), 0 to
 * 1, and the rectangle of samples it covers: `{ weights, rect }` (rect null: none).
 * - `where`: the conditions, each a range `{ min?, max?, soft? }`: `slope` (degrees), `height` (metres), `water` (metres from
 *   water at least 0.1 m deep; 0 in it), `cliff` (metres from ground steeper than CLIFF_SLOPE), `objects` (metres from an
 *   object's middle; with `models`, only those), `texture` (metres from ground painted one of `ids`: 0 on it), `samples`
 *   (metres from the samples bitset `bits` marks, sampleBits': what the area alone can't say, such as an import's original
 *   ground).
 * - `keep`: a bitset of samples the rule leaves alone, whatever their weight.
 * - `shape`: an outline (area metres, closed back to the first point): only the samples inside it.
 * - `noise`: `{ scale, cover, soft?, seed }`: simplex noise `scale` metres across keeps `cover` (0 to 1) of the ground, its
 *   patches' edges `soft` (0 to 0.5, default 0.15) wide. None: no breaking up.
 */
export function ruleWeights(a, rule) {
    const rect = sampleRect(a, rule.region, rule.shape);
    const weights = new Float32Array(a.nx * a.ny);
    if (!rect) return { weights, rect };
    const w = rule.where ?? {};
    const { nx, ny } = a;
    const slope = w.slope ? slopes(a) : null;
    const water = w.water ? distances(nx, ny, k => a.depth(k % nx, (k / nx) | 0) >= 0.1) : null;
    let cliff = null;
    if (w.cliff) {
        const s = slope ?? slopes(a);
        cliff = distances(nx, ny, k => s[k] >= CLIFF_SLOPE);
    }
    let texture = null;
    if (w.texture) {
        const ids = new Set((w.texture.ids ?? []).map(id => a.palette.indexOf(id)).filter(k => k >= 0));
        texture = distances(nx, ny, k => ids.has(a.materials[k]));
    }
    let objects = null;
    if (w.objects) {
        const models = w.objects.models?.length ? new Set(w.objects.models) : null;
        const marks = new Uint8Array(nx * ny);
        for (const o of a.objects) {
            if (spans(o) || (models && !models.has(o.model))) continue;
            const i = Math.round(o.x / SPACING),
                j = Math.round(o.y / SPACING);
            if (i >= 0 && j >= 0 && i < nx && j < ny) marks[j * nx + i] = 1;
        }
        objects = distances(nx, ny, k => marks[k] === 1);
    }
    const samples = w.samples ? distances(nx, ny, bitsOf(w.samples.bits, nx * ny, 'samples.bits')) : null;
    const keep = rule.keep ? bitsOf(rule.keep, nx * ny, 'keep') : null;
    const n = rule.noise;
    const noise = n ? createNoise2D(seededRandom(n.seed ?? 1)) : null;
    const edge = n ? Math.min(0.5, Math.max(0.01, n.soft ?? 0.15)) : 0;
    for (let j = rect.j0; j <= rect.j1; j++)
        for (let i = rect.i0; i <= rect.i1; i++) {
            const k = j * nx + i;
            let v = keep?.(k) || (rule.shape && !insideShape(rule.shape, i * SPACING, j * SPACING)) ? 0 : 1;
            if (v > 0 && slope) v *= within(slope[k], w.slope);
            if (v > 0 && w.height) v *= within(a.heights[k], w.height);
            if (v > 0 && water) v *= within(water[k], w.water);
            if (v > 0 && cliff) v *= within(cliff[k], w.cliff);
            if (v > 0 && texture) v *= within(texture[k], w.texture);
            if (v > 0 && objects) v *= within(objects[k], w.objects);
            if (v > 0 && samples) v *= within(samples[k], w.samples);
            if (v > 0 && noise) {
                const x = (i * SPACING) / n.scale,
                    y = (j * SPACING) / n.scale;
                // (two octaves, so a patch's edge wanders too)
                const f = (noise(x, y) * 0.7 + noise(x * 2.3 + 17.1, y * 2.3 - 5.3) * 0.3) * 0.5 + 0.5;
                // (the cover share of the noise's values lies above this; the edge eases across it)
                const at = 1 - Math.min(1, Math.max(0, n.cover));
                v *= smooth((f - (at - edge)) / (2 * edge));
            }
            weights[k] = v;
        }
    return { weights, rect };
}

/** What a rule may do. */
export const RULE_ACTIONS = ['paint', 'raise', 'lower', 'scatter', 'replace'];
/** The most a rule raises or lowers (metres), and the most objects it places. */
export const RULE_MAX_AMOUNT = 20;
export const RULE_MAX_OBJECTS = 3000;
/** The widest soft edge (metres) a replace fades its paint over. */
export const RULE_MAX_FADE = 20;

const range = (r, what) => {
    if (r == null) return;
    if (typeof r !== 'object') throw new Error(`${what} is { min?, max?, soft? }`);
    for (const f of ['min', 'max', 'soft']) if (r[f] != null && !Number.isFinite(r[f])) throw new Error(`${what}.${f} is a number`);
    if (r.min == null && r.max == null) throw new Error(`${what} needs a min or a max`);
};

/** Refuses a rule command that can't be applied, saying why. */
export function checkRule(area, cmd) {
    if (!RULE_ACTIONS.includes(cmd.action)) throw new Error(`a rule's action is one of ${RULE_ACTIONS.join(', ')}`);
    for (const c of Object.keys(cmd.where ?? {})) {
        if (!CONDITIONS.includes(c)) throw new Error(`no condition ${c}: ${CONDITIONS.join(', ')}`);
        range(cmd.where[c], c);
    }
    if (cmd.where?.texture && !cmd.where.texture.ids?.length) throw new Error('texture names the ids it is measured from');
    if (cmd.where?.samples) bitsOf(cmd.where.samples.bits ?? '', area.nx * area.ny, 'samples.bits');
    if (cmd.keep != null) bitsOf(cmd.keep, area.nx * area.ny, 'keep');
    const n = cmd.noise;
    if (n && !(n.scale > 0 && Number.isFinite(n.cover))) throw new Error('noise is { scale (metres), cover (0 to 1), soft?, seed }');
    if (cmd.region && !['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(cmd.region[k]))) throw new Error('region is x0, y0, x1, y1');
    if (cmd.shape != null) {
        const ok = Array.isArray(cmd.shape) && cmd.shape.length >= SHAPE_MIN;
        if (!ok || !cmd.shape.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)))
            throw new Error(`shape is an outline of at least ${SHAPE_MIN} points { x, y }`);
    }
    if (cmd.action === 'paint' && !cmd.texture) throw new Error('a paint rule needs a texture');
    if (cmd.action === 'replace') {
        if (typeof cmd.from !== 'string' || !cmd.from) throw new Error('a replace rule names the texture it replaces, `from`');
        if (!cmd.texture && !cmd.mix?.textures?.length) throw new Error('a replace rule needs a texture or a mix');
        if (cmd.fade != null && !(cmd.fade >= 0 && cmd.fade <= RULE_MAX_FADE))
            throw new Error(`a replace rule's fade is metres, 0 to ${RULE_MAX_FADE}`);
    }
    if ((cmd.action === 'raise' || cmd.action === 'lower') && !(cmd.amount > 0 && cmd.amount <= RULE_MAX_AMOUNT))
        throw new Error(`a ${cmd.action} rule's amount is metres, more than 0 and at most ${RULE_MAX_AMOUNT}`);
    if (cmd.action === 'scatter') {
        if (!cmd.models?.length) throw new Error('a scatter rule needs models');
        if (!(cmd.density > 0 && cmd.density <= 60)) throw new Error('density is objects per 100 m², more than 0 and at most 60');
    }
}

/**
 * Applies rule `cmd` (checkRule's) to area `a`, with `put` the painter a paint rule lays its texture through (blend.js
 * StrokePaint's put) and `pick` the scatter's model chooser (commands.js pickWeighted). What it changed: `{ rect }` for paint,
 * `{ rect, heights: true }` for raise and lower, `{ rect, band }` for replace (band: whether it changed the band past the edge), `{ added, skipped }` for scatter (`skipped`: the places its weights kept but that were too near a thing or too steep).
 */
export function applyRule(a, cmd, { painter, pick, base }) {
    const { weights, rect } = ruleWeights(a, cmd);
    if (!rect) return { rect: null, added: [] };
    const nx = a.nx;
    let changed = null;
    const touch = (i, j) => {
        if (!changed) changed = { i0: i, i1: i, j0: j, j1: j };
        else {
            changed.i0 = Math.min(changed.i0, i);
            changed.i1 = Math.max(changed.i1, i);
            changed.j0 = Math.min(changed.j0, j);
            changed.j1 = Math.max(changed.j1, j);
        }
    };
    if (cmd.action === 'paint') {
        const index = a.materialIndex(cmd.texture),
            strength = Math.min(1, Math.max(0, cmd.strength ?? 1));
        for (let j = rect.j0; j <= rect.j1; j++)
            for (let i = rect.i0; i <= rect.i1; i++) {
                const w = weights[j * nx + i] * strength;
                if (w > 0.002 && painter.put(j * nx + i, index, w, true)) touch(i, j);
            }
        return { rect: changed };
    }
    if (cmd.action === 'replace') {
        const r = replaceTexture(a, cmd, weights, rect, touch);
        return { rect: r.any ? changed : null, band: r.band };
    }
    if (cmd.action === 'raise' || cmd.action === 'lower') {
        const by = cmd.action === 'raise' ? cmd.amount : -cmd.amount;
        for (let j = rect.j0; j <= rect.j1; j++)
            for (let i = rect.i0; i <= rect.i1; i++) {
                const k = j * nx + i,
                    w = weights[k];
                if (w <= 0.002) continue;
                a.heights[k] = Math.fround(a.heights[k] + by * w);
                touch(i, j);
            }
        return { rect: changed, heights: !!changed };
    }
    // scatter: a jittered grid of cells the density's spacing apart, each kept by its weight
    const rand = seededRandom(cmd.seed ?? 1),
        spacing = Math.sqrt(100 / cmd.density),
        lo = Math.min(cmd.min ?? 0.8, cmd.max ?? 1.25),
        hi = Math.max(cmd.min ?? 0.8, cmd.max ?? 1.25);
    const x0 = rect.i0 * SPACING,
        x1 = rect.i1 * SPACING,
        y0 = rect.j0 * SPACING,
        y1 = rect.j1 * SPACING;
    const added = [];
    const skipped = { near: 0, steep: 0 };
    const near = (x, y) => a.objects.some(o => !spans(o) && Math.abs(o.x - x) < spacing * 0.7 && Math.abs(o.y - y) < spacing * 0.7);
    for (let y = y0; y < y1 && added.length < RULE_MAX_OBJECTS; y += spacing)
        for (let x = x0; x < x1 && added.length < RULE_MAX_OBJECTS; x += spacing) {
            const px = Math.min(x1, x + rand() * spacing),
                py = Math.min(y1, y + rand() * spacing),
                keep = rand(),
                r1 = rand(),
                bearing = rand() * Math.PI * 2,
                scale = lo + rand() * (hi - lo);
            const i = Math.round(px / SPACING),
                j = Math.round(py / SPACING);
            if (keep >= weights[j * nx + i]) continue;
            if (near(px, py)) {
                skipped.near++;
                continue;
            }
            const m = pick(cmd.models, r1);
            const o = { id: a.nextObjectId++, model: m.model, appearance: m.appearance, x: px, y: py, z: 0, bearing, scale };
            o.solid = cmd.solid ?? true;
            o.baked = true;
            if (cmd.steep !== false && !base.firm(a, o, m.base)) {
                a.nextObjectId--;
                skipped.steep++;
                continue;
            }
            o.z = base.z(a, o, m.base);
            a.objects.push(o);
            added.push(o);
        }
    return { added, skipped };
}

/** Texture index `t`'s share (0 to 1) of a sample with paint `m` and blend value `v`. */
function shareOf(m, v, t) {
    const w = weightOf(v),
        s = secondOf(v);
    if (!w || s === m) return m === t ? 1 : 0;
    return m === t ? 1 - w / 255 : s === t ? w / 255 : 0;
}

/**
 * Replace (checkRule's `from`, `texture` or `mix`, `fade?`): every sample holding texture `from` gives its share of it to the new
 * paint, the rest of the sample kept, so a soft edge `from` had stays as soft; ground within `fade` metres of it takes the
 * new paint over the rest fading out, as a soft brush's rim does, so a hard edge where it meets other textures goes soft, and
 * an outline's edge fades in over as much. `weights` (ruleWeights') scale it. With no conditions the band past the edge is
 * replaced too (inside the outline), so no seam shows there. What it changed: `{ any, band }` (`touch` marks each area sample).
 */
function replaceTexture(a, cmd, weights, rect, touch) {
    const from = a.palette.indexOf(cmd.from);
    if (from < 0) return { any: false, band: false };
    const plan = cmd.mix
        ? mixPlan(
              cmd.mix,
              cmd.mix.textures.map(t => a.materialIndex(t.id)),
          )
        : null;
    const one = plan ? null : [[a.materialIndex(cmd.texture), 1]];
    // (a mix covers all its patches: what it leaves would be the texture being replaced)
    const partsAt = (x, y) => one ?? patchShares(plan, x, y, 1).map(([q, s]) => [plan.indices[q], s]);
    const fade = Math.max(0, cmd.fade ?? 0);
    const band = a.band,
        plain = !cmd.where && !cmd.noise && !cmd.region && !cmd.keep;
    let past = false;
    if (band && plain) {
        // (its middle the area's as it is before, so the fade reaches across the edge both ways)
        band.sync(a);
        const o = band.offset,
            bw = new Float32Array(band.nx * band.ny);
        for (let j = 0; j < band.ny; j++)
            for (let i = 0; i < band.nx; i++)
                bw[j * band.nx + i] = !cmd.shape || insideShape(cmd.shape, i * SPACING - o, j * SPACING - o) ? 1 : 0;
        const whole = { i0: 0, i1: band.nx - 1, j0: 0, j1: band.ny - 1 };
        past = replaceOn(band, from, bw, whole, partsAt, fade, !!cmd.shape, o, (i, j) => !band.inArea(i, j, a));
    }
    const any = replaceOn(a, from, weights, rect, partsAt, fade, !!cmd.shape, 0, null, touch);
    if (band && plain) band.sync(a);
    return { any, band: past };
}

/** replaceTexture over `grid` (an area or its band, `origin` metres from its first sample to the area's), its samples' weights
 *  `weights` over `rect`; `edge`: fade in from where the weights end too. `only(i, j)`: the samples it may change (all when
 *  null). Whether it changed any. */
function replaceOn(grid, from, weights, rect, partsAt, fade, edge, origin, only, touch = null) {
    const { nx, ny, materials: mats, blend } = grid;
    const share = new Float32Array(nx * ny);
    for (let j = rect.j0; j <= rect.j1; j++)
        for (let i = rect.i0; i <= rect.i1; i++) {
            const k = j * nx + i;
            if (weights[k] > 0) share[k] = shareOf(mats[k], blend[k], from);
        }
    const near = fade > 0 ? distances(nx, ny, k => share[k] > 0) : null;
    const rim = fade > 0 && edge ? distances(nx, ny, k => !(weights[k] > 0)) : null;
    let any = false;
    const set = (i, j, k, [m, v]) => {
        if (m === mats[k] && v === blend[k]) return;
        mats[k] = m;
        blend[k] = v;
        grid.paintLog?.add(k);
        touch?.(i, j);
        any = true;
    };
    const ease = t => t * t * (3 - 2 * t);
    for (let j = rect.j0; j <= rect.j1; j++)
        for (let i = rect.i0; i <= rect.i1; i++) {
            const k = j * nx + i;
            let g = weights[k];
            if (g <= 0.002 || (only && !only(i, j))) continue;
            // (distances count from the nearest sample outside; the outline lies about half a sample before it)
            if (rim) g *= ease(Math.min(1, Math.max(0, rim[k] - SPACING / 2) / fade));
            if (g <= 0.002) continue;
            const m = mats[k],
                v = blend[k],
                s = share[k],
                x = i * SPACING - origin,
                y = j * SPACING - origin;
            if (s > 0) {
                // (a pinned sample stays pinned: it was drawn as it is, not smoothed)
                const pin = v === pinned(m);
                if (g >= 1) {
                    // (the sample's other texture whole, then the new paint over it at the share `from` had)
                    const other = m === from ? (s < 1 ? secondOf(v) : m) : m;
                    set(i, j, k, paintPartsOver(other, 0, partsAt(x, y), s, pin));
                } else set(i, j, k, paintPartsOver(m, v, partsAt(x, y), s * g, false));
            } else if (near && near[k] < fade) set(i, j, k, paintPartsOver(m, v, partsAt(x, y), g * ease(1 - near[k] / fade), false));
        }
    return any;
}
