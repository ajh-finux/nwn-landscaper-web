// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Copying a patch of the ground's heights and putting it down elsewhere (the Select tool's Ground, commands.js groundPaste):
// the samples a box, circle or lasso holds, kept as a grid one sample (0.625 m) apart, then turned in quarter turns and
// mirrored, and written either as the patch's own heights or as its shape over the ground there, faded in over its edge. Only
// heights: the paint, water and objects stay where they are. Pure: the same command makes the same ground in every editor.

import { SPACING, toBase64, fromBase64 } from './area.js';
import * as dm from './dmath.js';

/** The widest soft edge, metres. */
export const GROUND_FADE_MAX = 10;
/** The fewest samples a patch holds: fewer is a click, not a patch. */
export const GROUND_PATCH_MIN = 4;
/** The most samples a patch holds each way: a whole area of 32 by 32 tiles (its base64 fits in a live command, 2 MiB). */
export const GROUND_SIDE_MAX = 513;
/** How the heights go down: `shape` adds the patch's rise over its own edge to the ground there, `exact` writes them. */
export const GROUND_MODES = ['shape', 'exact'];

/** Whether point `p` lies inside polygon `poly` (area metres). */
function inPolygon(p, poly) {
    let inside = false;
    for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        const pa = poly[a],
            pb = poly[b];
        if (pa.y > p.y !== pb.y > p.y && p.x < ((pb.x - pa.x) * (p.y - pa.y)) / (pb.y - pa.y) + pa.x) inside = !inside;
    }
    return inside;
}

/**
 * The samples of `area` that ground shape `shape` holds: `{ kind: 'box' | 'circle' | 'lasso', points: [{ x, y }] }` in area
 * metres, a box between its first and last point, a circle round its first out to its last, a lasso round all of them. Returns
 * `{ i0, j0, w, h, mask }` (the samples' box and, row by row from the south, 1 for each sample held), or null when it holds
 * fewer than GROUND_PATCH_MIN.
 */
export function groundShape(area, shape) {
    const pts = (shape?.points ?? []).filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y));
    if (!pts.length) return null;
    const a = pts[0],
        b = pts.at(-1),
        r = dm.hypot(b.x - a.x, b.y - a.y);
    const box =
        shape.kind === 'circle'
            ? { x0: a.x - r, y0: a.y - r, x1: a.x + r, y1: a.y + r }
            : {
                  x0: Math.min(...pts.map(p => p.x)),
                  y0: Math.min(...pts.map(p => p.y)),
                  x1: Math.max(...pts.map(p => p.x)),
                  y1: Math.max(...pts.map(p => p.y)),
              };
    const held =
        shape.kind === 'circle'
            ? p => dm.hypot(p.x - a.x, p.y - a.y) <= r
            : shape.kind === 'lasso'
              ? p => pts.length >= 3 && inPolygon(p, pts)
              : () => true;
    const i0 = Math.max(0, Math.ceil(box.x0 / SPACING - 1e-9)),
        j0 = Math.max(0, Math.ceil(box.y0 / SPACING - 1e-9)),
        i1 = Math.min(area.nx - 1, Math.floor(box.x1 / SPACING + 1e-9)),
        j1 = Math.min(area.ny - 1, Math.floor(box.y1 / SPACING + 1e-9));
    if (i1 < i0 || j1 < j0) return null;
    const w = i1 - i0 + 1,
        h = j1 - j0 + 1,
        mask = new Uint8Array(w * h);
    let n = 0;
    for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++)
            if (held({ x: (i0 + u) * SPACING, y: (j0 + v) * SPACING })) {
                mask[v * w + u] = 1;
                n++;
            }
    return n >= GROUND_PATCH_MIN ? { i0, j0, w, h, mask } : null;
}

/** The heights of `area` that `shape` (groundShape's) holds: `{ w, h, heights }`, a Float32Array row by row from the south
 *  with NaN where the shape doesn't reach, trimmed to the samples it holds; or null when it holds too few. */
export function copyGround(area, shape) {
    const s = groundShape(area, shape);
    if (!s) return null;
    const heights = new Float32Array(s.w * s.h).fill(Number.NaN);
    for (let v = 0; v < s.h; v++)
        for (let u = 0; u < s.w; u++) if (s.mask[v * s.w + u]) heights[v * s.w + u] = area.heights[(s.j0 + v) * area.nx + s.i0 + u];
    return { w: s.w, h: s.h, heights };
}

/** Patch `patch` as a command carries it: its heights as base64 of their Float32 bytes. */
export const patchJSON = patch => ({ w: patch.w, h: patch.h, heights: toBase64(new Uint8Array(patch.heights.buffer.slice(0))) });

/** A patch (patchJSON's) read back, checked: `{ w, h, heights }`. */
export function patchOf(json) {
    const { w, h } = json ?? {};
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > GROUND_SIDE_MAX || h > GROUND_SIDE_MAX)
        throw new Error(`a ground patch is 1 to ${GROUND_SIDE_MAX} samples each way`);
    if (typeof json.heights !== 'string') throw new Error('a ground patch carries its heights');
    const bytes = fromBase64(json.heights);
    if (bytes.length !== w * h * 4) throw new Error('a ground patch holds heights of another size');
    const heights = new Float32Array(bytes.buffer, bytes.byteOffset, w * h).slice();
    let n = 0;
    for (const z of heights) {
        if (Number.isNaN(z)) continue;
        if (!Number.isFinite(z)) throw new Error('a ground patch holds heights that are finite');
        n++;
    }
    if (n < GROUND_PATCH_MIN) throw new Error(`a ground patch holds ${GROUND_PATCH_MIN} heights at least`);
    return { w, h, heights };
}

/** `patch` mirrored east to west when `mirror`, then turned `turn` quarter turns anticlockwise (as a geomorph stamp turns). */
export function turned(patch, turn = 0, mirror = false) {
    const k = ((turn % 4) + 4) % 4,
        { w, h } = patch,
        W = k % 2 ? h : w,
        H = k % 2 ? w : h,
        out = new Float32Array(W * H);
    for (let V = 0; V < H; V++)
        for (let U = 0; U < W; U++) {
            // (the turned sample's place in the mirrored patch, a quarter turn at a time back)
            const [u, v] = k === 0 ? [U, V] : k === 1 ? [V, h - 1 - U] : k === 2 ? [w - 1 - U, h - 1 - V] : [w - 1 - V, U];
            out[V * W + U] = patch.heights[v * w + (mirror ? w - 1 - u : u)];
        }
    return { w: W, h: H, heights: out };
}

/** Each sample's distance in from the patch's edge, in samples: to the nearest sample outside it (NaN, or past the grid), by
 *  a two-pass chamfer of 1 along a row and √2 across. */
function inward(p) {
    const { w, h, heights } = p,
        d = new Float64Array(w * h);
    const at = (u, v) => (u < 0 || v < 0 || u >= w || v >= h ? 0 : d[v * w + u]);
    for (let k = 0; k < d.length; k++) d[k] = Number.isNaN(heights[k]) ? 0 : Infinity;
    for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++) {
            const k = v * w + u;
            if (d[k])
                d[k] = Math.min(d[k], at(u - 1, v) + 1, at(u, v - 1) + 1, at(u - 1, v - 1) + Math.SQRT2, at(u + 1, v - 1) + Math.SQRT2);
        }
    for (let v = h - 1; v >= 0; v--)
        for (let u = w - 1; u >= 0; u--) {
            const k = v * w + u;
            if (d[k])
                d[k] = Math.min(d[k], at(u + 1, v) + 1, at(u, v + 1) + 1, at(u + 1, v + 1) + Math.SQRT2, at(u - 1, v + 1) + Math.SQRT2);
        }
    return d;
}

/** The plane `[a, b, c]` (height a + b·u + c·v) nearest the patch's edge samples, least squares; level at their mean when they
 *  are on one line. The patch's rise is its height over this plane, so a patch copied off a slope goes down without the slope. */
function edgePlane(p, d) {
    const { w, h, heights } = p;
    let n = 0,
        su = 0,
        sv = 0,
        sz = 0,
        suu = 0,
        svv = 0,
        suv = 0,
        suz = 0,
        svz = 0;
    for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++) {
            const k = v * w + u;
            // (a held sample beside one that isn't: its distance in is one step)
            if (!(d[k] > 0 && d[k] <= 1)) continue;
            const z = heights[k];
            n++;
            su += u;
            sv += v;
            sz += z;
            suu += u * u;
            svv += v * v;
            suv += u * v;
            suz += u * z;
            svz += v * z;
        }
    const mean = sz / n;
    // (centred on the samples' middle, so the system stays well conditioned on a big patch)
    const mu = su / n,
        mv = sv / n,
        cuu = suu - n * mu * mu,
        cvv = svv - n * mv * mv,
        cuv = suv - n * mu * mv,
        cuz = suz - n * mu * mean,
        cvz = svz - n * mv * mean,
        det = cuu * cvv - cuv * cuv;
    if (!(Math.abs(det) > 1e-9 * Math.max(1, cuu * cvv))) return [mean, 0, 0];
    const b = (cuz * cvv - cvz * cuv) / det,
        c = (cvz * cuu - cuz * cuv) / det;
    return [mean - b * mu - c * mv, b, c];
}

/**
 * What a paste writes, from command `cmd`'s `patch` (patchJSON's), `turn`, `mirror`, `mode` (GROUND_MODES) and `fade` (metres):
 * `{ w, h, value, weight }`, the turned patch's samples row by row from the south: `value` its height (`exact`) or its rise over
 * its edge (`shape`), NaN outside it, and `weight` how much of it goes down, easing from 0 at its edge to 1 `fade` metres in.
 */
export function pastePlan(cmd) {
    if (!GROUND_MODES.includes(cmd.mode ?? 'shape')) throw new Error(`a ground paste's mode is ${GROUND_MODES.join(' or ')}`);
    const fade = cmd.fade ?? 0;
    if (!Number.isFinite(fade) || fade < 0 || fade > GROUND_FADE_MAX)
        throw new Error(`a ground paste's soft edge is 0 to ${GROUND_FADE_MAX} m`);
    if (!Number.isInteger(cmd.turn ?? 0)) throw new Error('a ground paste turns in quarter turns');
    const p = turned(patchOf(cmd.patch), cmd.turn ?? 0, !!cmd.mirror),
        d = inward(p),
        value = new Float64Array(p.w * p.h),
        weight = new Float64Array(p.w * p.h);
    const [a, b, c] = cmd.mode === 'exact' ? [0, 0, 0] : edgePlane(p, d);
    for (let v = 0; v < p.h; v++)
        for (let u = 0; u < p.w; u++) {
            const k = v * p.w + u;
            if (!d[k]) {
                value[k] = Number.NaN;
                continue;
            }
            value[k] = p.heights[k] - (a + b * u + c * v);
            // (smoothstep from the edge, so the ground round it meets the patch without a crease)
            const t = fade > 0 ? Math.min(1, (d[k] * SPACING) / fade) : 1;
            weight[k] = t * t * (3 - 2 * t);
        }
    return { w: p.w, h: p.h, value, weight, mode: cmd.mode ?? 'shape' };
}

/** The height a paste planned as `plan` (pastePlan's) gives its sample `k` over ground `old`, or NaN where it doesn't reach. */
export const pastedHeight = (plan, k, old) =>
    Number.isNaN(plan.value[k])
        ? Number.NaN
        : plan.mode === 'exact'
          ? old + plan.weight[k] * (plan.value[k] - old)
          : old + plan.weight[k] * plan.value[k];

/** The south-west sample `{ i, j }` that puts a `w` by `h` patch's middle at area point (x, y). */
export const pasteCorner = (w, h, x, y) => ({
    i: Math.round(x / SPACING) - Math.floor(w / 2),
    j: Math.round(y / SPACING) - Math.floor(h / 2),
});

/** Writes the paste planned as `plan` with its south-west sample at area sample (`i`, `j`); samples past the area's edge are
 *  left out. Returns the samples changed (`{ i0, i1, j0, j1 }`), or null when it lies off the area. */
export function pasteGround(area, plan, i, j) {
    const u0 = Math.max(0, -i),
        v0 = Math.max(0, -j),
        u1 = Math.min(plan.w - 1, area.nx - 1 - i),
        v1 = Math.min(plan.h - 1, area.ny - 1 - j);
    if (u1 < u0 || v1 < v0) return null;
    for (let v = v0; v <= v1; v++)
        for (let u = u0; u <= u1; u++) {
            const s = (j + v) * area.nx + i + u,
                z = pastedHeight(plan, v * plan.w + u, area.heights[s]);
            if (!Number.isNaN(z)) area.heights[s] = z;
        }
    return { i0: i + u0, i1: i + u1, j0: j + v0, j1: j + v1 };
}
