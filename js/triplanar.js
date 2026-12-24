// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Triplanar texturing, as landscaper draws a library texture in the game (its triplanar.rs, the shader ls_tp_fs, and the tiles it
// bakes): the texture from three sides at once (along x, along y and from above), blended by which way the ground faces, so it
// keeps its size on every slope from every direction. Drawn from above only, it stretched 1.6 times on the steepest walkable
// ground; drawn along x + y, as steep ground had it, it smeared into streaks on ground facing north-east or south-west.
//
// Area frame here: x east, y north, z up (metres). The view's texture array runs its rows top first, the game's bottom first, so
// the view negates v (GLSL below); the functions here give the game's coordinates.

/** Metres one texture repeat covers (landscaper's TEXTURE_METRES), unless its catalog entry's `metres` says more (metresOf). */
export const TEXTURE_METRES = 4;

/** The metres one repeat of a catalog entry's picture covers: its `metres` (1 to 64; the starter set's cliff rock has 8, its fine
 *  layers at 4 m blurring into streaks up a tall wall), else TEXTURE_METRES. As landscaper's paint.rs, `metres_of`. */
export const metresOf = entry => {
    const m = entry?.metres;
    return typeof m === 'number' && m >= 1 && m <= 64 ? m : TEXTURE_METRES;
};

/** How sharply the projections blend: each weighs as the normal's part along its axis to this power (landscaper's SHARPNESS). With 4,
 *  ground at 45 degrees takes the top and a side evenly, and ground 30 degrees from flat takes 90% from the top. */
export const SHARPNESS = 4;

/** The weights of the projections along x, along y and from above, summing to 1, for ground facing `n` ([x, y, z], unit or not). */
export const weights = n => {
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len === 0) return [0, 0, 1];
    const w = n.map(c => Math.abs(c / len) ** SHARPNESS);
    const sum = w[0] + w[1] + w[2];
    return w.map(c => c / sum);
};

/** The texture coordinates of area point `p` ([x, y, z], metres) in projection `axis` (0 along x, 1 along y, 2 from above), in
 *  repeats of `metres` (the texture's, metresOf), as the game has them: (y, z), (x, z), (x, y). */
export const uv = (axis, p, metres = TEXTURE_METRES) => {
    const [x, y, z] = p.map(c => c / metres);
    return axis === 0 ? [y, z] : axis === 1 ? [x, z] : [x, y];
};

/** A natural texture's repeat varied, as landscaper's triplanar.rs has it (`varied`, `shade`; hex tiling after Mikkelsen's
 *  "Practical Real-Time Hex-Tiling", 2022): each projection split into hex cells, each drawing the picture shifted by its own
 *  offset, the three round a point blended by their shares; and a slow change of brightness. The same numbers as landscaper's. */
export const VARY_CELLS = 1.5;
export const VARY_SHARPNESS = 14;
export const VARY_LIGHT = 0.25;
export const VARY_SHADE = 0.07;
export const SKEW = [0.57735027, 1.1547005];
export const OFFSET = [
    [1.7, 3.1, 0.0],
    [2.3, -1.3, 0.7],
];
export const SHADE_WAVES = [
    [0.13, 0.07, 0.05, 0.0],
    [-0.06, 0.11, 0.09, 2.1],
];

/** Hex cells to a repeat a catalog entry's features are varied by: VARY_CELLS times its picture's own repeats, for natural
 *  ground and rock (its `vary`, else a broken edge, `edge`) and 0 for laid surfaces, as landscaper's paint.rs (`Repeat::of`). */
export const varyOf = (entry, edge) => {
    const on = typeof entry?.vary === 'boolean' ? entry.vary : edge === 'broken';
    const r = entry?.repeats;
    return on ? VARY_CELLS * (Number.isInteger(r) && r >= 1 && r <= 4 ? r : 1) : 0;
};

/** A cell's offset (repeats) from its whole-number coordinates. */
export const cellOffset = v => OFFSET.map(([a, b, c]) => Math.sin(v[0] * a + v[1] * b + c));

/** The three hex cells round texture point `uv` (`cells` a repeat), by slot (a cell's x + 2y modulo 3): [cell, share]. */
export const hexCells = (uv, cells) => {
    const [su, sv] = [uv[0] * cells, uv[1] * cells];
    const k = [su - SKEW[0] * sv, SKEW[1] * sv];
    const b = [Math.floor(k[0]), Math.floor(k[1])];
    const f = [k[0] - b[0], k[1] - b[1]];
    const fz = 1 - f[0] - f[1];
    const s = fz < 0 ? 1 : 0;
    const s2 = 2 * s - 1;
    const w = [-fz * s2, s - f[1] * s2, s - f[0] * s2];
    const v = [
        [b[0] + s, b[1] + s],
        [b[0] + s, b[1] + 1 - s],
        [b[0] + 1 - s, b[1] + s],
    ];
    const out = [];
    v.forEach((c, i) => {
        out[(((c[0] + 2 * c[1]) % 3) + 3) % 3] = [c, Math.max(w[i], 0)];
    });
    return out;
};

/** The least sum of the weights the shader divides by (GLSL's max(total, ...)). */
export const VARY_FLOOR = 1e-6;

/** The varied colour at `uv`: `tap(u, v)` at the three cells' offsets, blended by their shares to VARY_SHARPNESS, the brighter
 *  winning. The shares are scaled so the largest is 1 first: in the middle of a cell's triangle each is a third, a third to the
 *  14th is 2e-7, and the weights' sum fell under VARY_FLOOR there, darkening a dot every cell on every varied texture. */
export const varied = (uv, cells, tap) => {
    const sum = [0, 0, 0];
    let total = 0;
    const around = hexCells(uv, cells);
    const most = Math.max(...around.map(([, w]) => w));
    for (const [v, w] of around) {
        const o = cellOffset(v);
        const c = tap(uv[0] + o[0], uv[1] + o[1]);
        const weight = (w / most) ** VARY_SHARPNESS * (VARY_LIGHT + 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]);
        for (let k = 0; k < 3; k++) sum[k] += c[k] * weight;
        total += weight;
    }
    return sum.map(c => c / Math.max(total, VARY_FLOOR));
};

/** The slow change of a varied texture's brightness at area point `p` (metres), a factor about 1. */
export const shade = p =>
    1 + VARY_SHADE * SHADE_WAVES.reduce((t, [a, b, c, d]) => t + 0.5 * Math.sin(a * p[0] + b * p[1] + c * p[2] + d), 0);

const g = v => v.toFixed(8);

/** GLSL (global): `vec4 triVaried(vec2 uv, float layer, float cells)`, the varied (or, with `cells` 0, plain) colour of layer
 *  `layer` of uTex at the game's texture point `uv` (v up; the array's rows run the other way), and `float triShade(vec3 p)`. `d`:
 *  how `uv` changes a pixel right (xy) and up (zw). Given, not left to the GPU: where neighbouring pixels draw different layers
 *  its own guess is wrong, and dark and bright specks ran along the edges between textures. */
export const variedGlsl = `
float triClass(vec2 v) { float c = v.x + 2.0 * v.y; return c - 3.0 * floor((c + 0.5) / 3.0); }
vec4 triTap(vec2 uv, float layer, vec4 d) { return textureGrad(uTex, vec3(uv.x, -uv.y, layer), vec2(d.x, -d.y), vec2(d.z, -d.w)); }
vec4 triVaried(vec2 uv, float layer, float cells, vec4 d) {
    if (cells <= 0.0) return triTap(uv, layer, d);
    vec2 su = uv * cells;
    vec2 k = vec2(su.x - ${g(SKEW[0])} * su.y, ${g(SKEW[1])} * su.y);
    vec2 b = floor(k);
    vec2 f = k - b;
    float fz = 1.0 - f.x - f.y;
    float s = 1.0 - step(0.0, fz);
    float s2 = 2.0 * s - 1.0;
    vec3 w = vec3(-fz * s2, s - f.y * s2, s - f.x * s2);
    w /= max(w.x, max(w.y, w.z));
    vec2 v1 = b + vec2(s, s), v2 = b + vec2(s, 1.0 - s), v3 = b + vec2(1.0 - s, s);
    vec3 cls = vec3(triClass(v1), triClass(v2), triClass(v3));
    vec4 sum = vec4(0.0);
    float total = 0.0;
    for (int i = 0; i < 3; i++) {
        vec3 e = vec3(1.0) - step(vec3(0.5), abs(cls - vec3(float(i))));
        float share = pow(max(dot(w, e), 0.0), ${g(VARY_SHARPNESS)});
        if (share < 1e-4) continue;
        vec2 v = v1 * e.x + v2 * e.y + v3 * e.z;
        vec4 c = triTap(uv + vec2(${OFFSET.map(([a, b2, c]) => `sin(v.x * ${g(a)} + v.y * ${g(b2)} + ${g(c)})`).join(', ')}), layer, d);
        float weight = share * (${g(VARY_LIGHT)} + dot(c.rgb, vec3(0.3, 0.59, 0.11)));
        sum += c * weight;
        total += weight;
    }
    return sum / max(total, ${g(VARY_FLOOR)});
}
float triShade(vec3 p) {
    return 1.0 + ${g(VARY_SHADE)} * (${SHADE_WAVES.map(([a, b, c, d]) => `0.5 * sin(p.x * ${g(a)} + p.y * ${g(b)} + p.z * ${g(c)} + ${g(d)})`).join(' + ')});
}`;

/** A side whose weight is under this isn't drawn at all: under half a shade of 255, and flat ground, most of it, then reads its
 *  texture from above only. */
const SIDE_FLOOR = '0.002';

/** A side whose weight is under this is left flat by the relief (no reads): its share of the normal changes by under 1%. */
export const RELIEF_SIDE_FLOOR = 0.01;

/** The ground's relief from a texture's normal map, as the game's shader tilts it: from each side the texture is drawn from, the
 *  normal map's direction there (x along the side's u, y along its v, z out), whiteout-blended into the ground's normal `s` (`a`
 *  and `b` its parts along u and v, `c` its part out of the side): ([x + a, y + b, |z| * c]). From above u is east and v north;
 *  along x, u is north and v up; along y, u east and v up. The sides then blend by the colour's weights `w`, and the result is
 *  made unit length. As landscaper's ls_tp_fs. */
export const whiteout = (t, s, axis) => {
    const [a, b, c] = axis === 0 ? [s[1], s[2], s[0]] : axis === 1 ? [s[0], s[2], s[1]] : [s[0], s[1], s[2]];
    const v = [t[0] + a, t[1] + b, Math.abs(t[2]) * c];
    return axis === 0 ? [v[2], v[0], v[1]] : axis === 1 ? [v[0], v[2], v[1]] : v;
};

/** The relief normal at a point: `taps[axis]` the normal map's direction read from each side (unit, [x, y, z]), `s` the
 *  ground's normal, `w` the sides' weights (weights()), `facing` the normal map's mean up part (meanFacing): unit length, then
 *  divided by `facing`, so on average it faces the light as the flat ground does. */
export const relief = (taps, s, w, facing = 1) => {
    const n = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) {
        const d = w[axis] < RELIEF_SIDE_FLOOR ? s : whiteout(taps[axis], s, axis);
        for (let k = 0; k < 3; k++) n[k] += d[k] * w[axis];
    }
    const len = Math.hypot(...n) * facing;
    return n.map(c => c / len);
};

/** GLSL (global, after variedGlsl, with the sampler2DArray `uNorm` declared): `vec3 triRelief(...)`, relief() for layer `layer`
 *  of uNorm (the ground's normal `s` itself when `facing` is 0: no normal map) at the three sides' texture points, each read as
 *  triVaried reads the colour there (the same cells and offsets, weighed by the colour's taps), so the relief lies under the
 *  stones it belongs to. TRIRELIEF(layer) (triplanarGlsl) calls it. Its length is also scaled by the normal map's own read
 *  length (1 at full detail): far off, the mipmaps average the directions into a shorter one whose up part is the mean facing
 *  itself, so ground the mipmaps flatten isn't brightened by 1 / facing (the game's DDS keeps each mip level's mean facing). */
export const reliefGlsl = `
vec4 triNormTap(vec2 uv, float layer, vec4 d) {
    vec3 t = textureGrad(uNorm, vec3(uv.x, -uv.y, layer), vec2(d.x, -d.y), vec2(d.z, -d.w)).rgb * 2.0 - 1.0;
    return vec4(t.xy, sqrt(max(0.0, 1.0 - dot(t.xy, t.xy))), length(t));
}
vec4 triVariedN(vec2 uv, float layer, float cells, vec4 d) {
    if (cells <= 0.0) return triNormTap(uv, layer, d);
    vec2 su = uv * cells;
    vec2 k = vec2(su.x - ${g(SKEW[0])} * su.y, ${g(SKEW[1])} * su.y);
    vec2 b = floor(k);
    vec2 f = k - b;
    float fz = 1.0 - f.x - f.y;
    float s = 1.0 - step(0.0, fz);
    float s2 = 2.0 * s - 1.0;
    vec3 w = vec3(-fz * s2, s - f.y * s2, s - f.x * s2);
    w /= max(w.x, max(w.y, w.z));
    vec2 v1 = b + vec2(s, s), v2 = b + vec2(s, 1.0 - s), v3 = b + vec2(1.0 - s, s);
    vec3 cls = vec3(triClass(v1), triClass(v2), triClass(v3));
    vec4 sum = vec4(0.0);
    float total = 0.0;
    for (int i = 0; i < 3; i++) {
        vec3 e = vec3(1.0) - step(vec3(0.5), abs(cls - vec3(float(i))));
        float share = pow(max(dot(w, e), 0.0), ${g(VARY_SHARPNESS)});
        if (share < 1e-4) continue;
        vec2 v = v1 * e.x + v2 * e.y + v3 * e.z;
        vec2 at = uv + vec2(${OFFSET.map(([a, b2, c]) => `sin(v.x * ${g(a)} + v.y * ${g(b2)} + ${g(c)})`).join(', ')});
        float weight = share * (${g(VARY_LIGHT)} + dot(triTap(at, layer, d).rgb, vec3(0.3, 0.59, 0.11)));
        sum += triNormTap(at, layer, d) * weight;
        total += weight;
    }
    return sum / max(total, ${g(VARY_FLOOR)});
}
vec3 triRelief(vec2 x, vec2 y, vec2 z, vec4 dx, vec4 dy, vec4 dz, vec3 w, vec3 s, float layer, float cells, float facing) {
    if (facing <= 0.0) return s;
    vec3 n = vec3(0.0);
    float k = 0.0;
    if (w.x >= ${g(RELIEF_SIDE_FLOOR)}) {
        vec4 t = triVariedN(x, layer, cells, dx);
        n += vec3(abs(t.z) * s.x, t.x + s.y, t.y + s.z) * w.x;
        k += t.w * w.x;
    } else {
        n += s * w.x;
        k += facing * w.x;
    }
    if (w.y >= ${g(RELIEF_SIDE_FLOOR)}) {
        vec4 t = triVariedN(y, layer, cells, dy);
        n += vec3(t.x + s.x, abs(t.z) * s.y, t.y + s.z) * w.y;
        k += t.w * w.y;
    } else {
        n += s * w.y;
        k += facing * w.y;
    }
    if (w.z >= ${g(RELIEF_SIDE_FLOOR)}) {
        vec4 t = triVariedN(z, layer, cells, dz);
        n += vec3(t.x + s.x, t.y + s.y, abs(t.z) * s.z) * w.z;
        k += t.w * w.z;
    } else {
        n += s * w.z;
        k += facing * w.z;
    }
    return normalize(n) * min(k, 1.0) / facing;
}`;

/** Where the face's own normal and the smoothed `normal` agree this closely (the cosine between them), the weights take the
 *  smoothed one, so rolling ground blends smoothly; where they part (floor meeting a wall, a cliff's foot), the face's own, as
 *  landscaper's export blends by the ground's own slope there (its triplanar.rs, `blend_normal`). */
export const CREASE = [0.9, 0.98];

/**
 * GLSL for a fragment shader's main(): the weights `triW` from the varying `normal` (area frame) and the macro `TRIPLANAR(layer)`,
 * layer `layer` of the sampler2DArray `uTex` drawn from three sides at the area point (`area`, a vec2, and `up`, its height), a
 * repeat every `TRI_METRES(layer)` metres and varied by `TRI_VARY(layer)` hex cells a repeat (macros the shader defines before
 * this; else TEXTURE_METRES and 0), with variedGlsl among its functions.
 * At a crease the face's own normal (from the area point's screen derivatives) takes over from the smoothed one: blended by the
 * smoothed normal, flat floor at a wall's foot took the side's projection and smeared into stripes, the wall's foot the one from
 * above.
 */
export const triplanarGlsl = (normal, area, up) => `
        vec3 triS = normalize(${normal});
        vec3 triF = cross(dFdx(vec3(${area}, ${up})), dFdy(vec3(${area}, ${up})));
        vec3 triN = dot(triF, triF) > 0.0 ? normalize(triF) : triS;
        triN = mix(triN, triS, smoothstep(${CREASE[0].toFixed(2)}, ${CREASE[1].toFixed(2)}, abs(dot(triN, triS))));
        vec3 triW = pow(abs(triN), vec3(${SHARPNESS.toFixed(1)}));
        triW /= triW.x + triW.y + triW.z;
        triW *= step(vec3(${SIDE_FLOOR}), triW);
        triW /= triW.x + triW.y + triW.z;
        vec2 triX = vec2(${area}.y, ${up});
        vec2 triY = vec2(${area}.x, ${up});
        vec2 triZ = vec2(${area}.x, ${area}.y);
        vec3 triP = vec3(${area}, ${up});
        vec4 triXd = vec4(dFdx(triX), dFdy(triX));
        vec4 triYd = vec4(dFdx(triY), dFdy(triY));
        vec4 triZd = vec4(dFdx(triZ), dFdy(triZ));
        #ifndef TRI_METRES
        #define TRI_METRES(layer) ${TEXTURE_METRES.toFixed(1)}
        #endif
        #ifndef TRI_VARY
        #define TRI_VARY(layer) 0.0
        #endif
        #define TRIRELIEF(layer, facing) triRelief(triX / TRI_METRES(layer), triY / TRI_METRES(layer), triZ / TRI_METRES(layer), triXd / TRI_METRES(layer), triYd / TRI_METRES(layer), triZd / TRI_METRES(layer), triW, triS, layer, TRI_VARY(layer), facing)
        #define TRIPLANAR(layer) ((${['x', 'y', 'z'].map(a => `(triW.${a} < ${SIDE_FLOOR} ? vec4(0.0) : triVaried(tri${a.toUpperCase()} / TRI_METRES(layer), layer, TRI_VARY(layer), tri${a.toUpperCase()}d / TRI_METRES(layer)) * triW.${a})`).join(' + ')}) * (TRI_VARY(layer) > 0.0 ? triShade(triP) : 1.0))`;
