// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Mist in the view as the export bakes it (landscaper's src/mist.rs): the Ambience kinds whose pack entry has `sheets` (water mist,
// ground fog) are a few faint sheets stacked from ankle to chest height over the ground or water, drawing drifting wisps from the
// same noise, thicker at a slant. A kind's sheets are one mesh, drawn once a layer.

import * as THREE from 'three';
import { SPACING } from './area.js';

// (as mist.rs, in samples of the ground where it has metres: the sheets' grid is every other sample)
const EVERY = 2;
const SMOOTH = 2;
const BLUR = 2;
const CORE = 0.5;
const RISE = [0.5, 2];
const DROP = [3, 6];
const HANG = [0.3, 1];
const BARE = 0.02;
const TOP_SHARE = 0.45;

const step = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};

/**
 * The sheets' mesh for `spots` (`{ x, y, scale }`, one kind's placements) reaching `reach` metres over `area`: `{ position, cover,
 * above, index }`, its vertices on the smoothed surface (area metres, z up) with how much mist covers each (0 to 1) and how far the
 * smoothed surface stands over the ground or water there. null when none covers the area.
 */
export function mistMesh(area, spots, reach) {
    const { nx, ny, heights, waterLevel } = area,
        w = Math.floor((nx - 1) / EVERY) + 1,
        h = Math.floor((ny - 1) / EVERY) + 1,
        cell = SPACING * EVERY;
    const top = (i, j) => {
        const k = Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i)),
            l = waterLevel[k];
        // biome-ignore lint/complexity/useMathMinMax: dry ground's water level may be NaN, which Math.max would return
        return l > heights[k] ? l : heights[k];
    };
    const base = new Float32Array(w * h).fill(NaN);
    const smoothed = (i, j) => {
        const k = j * w + i;
        if (!Number.isNaN(base[k])) return base[k];
        let sum = 0;
        for (let q = -SMOOTH; q <= SMOOTH; q += SMOOTH)
            for (let p = -SMOOTH; p <= SMOOTH; p += SMOOTH) sum += top(i * EVERY + p, j * EVERY + q);
        base[k] = sum / 9;
        return base[k];
    };
    // Placements together: each leaves part of what the others leave open.
    const open = new Float32Array(w * h).fill(1);
    let box = null;
    for (const s of spots) {
        const r = reach * (s.scale ?? 1),
            i0 = Math.max(0, Math.ceil((s.x - r) / cell)),
            i1 = Math.min(w - 1, Math.floor((s.x + r) / cell)),
            j0 = Math.max(0, Math.ceil((s.y - r) / cell)),
            j1 = Math.min(h - 1, Math.floor((s.y + r) / cell));
        if (i0 > i1 || j0 > j1) continue;
        const sz = smoothed(Math.min(w - 1, Math.max(0, Math.round(s.x / cell))), Math.min(h - 1, Math.max(0, Math.round(s.y / cell))));
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const d = Math.hypot(i * cell - s.x, j * cell - s.y) / r;
                if (d >= 1) continue;
                const z = smoothed(i, j);
                open[j * w + i] *= 1 - (1 - step(CORE, 1, d)) * (1 - step(...RISE, z - sz)) * (1 - step(...DROP, sz - z));
            }
        box = box ? [Math.min(box[0], i0), Math.min(box[1], j0), Math.max(box[2], i1), Math.max(box[3], j1)] : [i0, j0, i1, j1];
    }
    if (!box) return null;
    const cover = new Float32Array(w * h),
        above = new Float32Array(w * h);
    for (let j = box[1]; j <= box[3]; j++)
        for (let i = box[0]; i <= box[2]; i++) {
            const k = j * w + i,
                raw = 1 - open[k];
            if (!(raw > 0)) continue;
            let sum = 0;
            for (let q = -BLUR; q <= BLUR; q++)
                for (let p = -BLUR; p <= BLUR; p++)
                    sum += 1 - open[Math.min(h - 1, Math.max(0, j + q)) * w + Math.min(w - 1, Math.max(0, i + p))];
            above[k] = smoothed(i, j) - top(i * EVERY, j * EVERY);
            cover[k] = Math.min(sum / (2 * BLUR + 1) ** 2, raw) * (1 - step(...HANG, above[k]));
        }
    const at = new Map(),
        out = { position: [], cover: [], above: [], index: [] };
    const vertex = (i, j) => {
        const k = j * w + i;
        let v = at.get(k);
        if (v === undefined) {
            v = at.size;
            at.set(k, v);
            out.position.push(i * cell, j * cell, smoothed(i, j));
            out.cover.push(cover[k]);
            out.above.push(above[k] || 0);
        }
        return v;
    };
    for (let j = Math.max(0, box[1] - 1); j <= Math.min(h - 2, box[3]); j++)
        for (let i = Math.max(0, box[0] - 1); i <= Math.min(w - 2, box[2]); i++) {
            const k = j * w + i;
            if (Math.max(cover[k], cover[k + 1], cover[k + w], cover[k + w + 1]) < BARE) continue;
            const [a, b, c, d] = [vertex(i, j), vertex(i + 1, j), vertex(i, j + 1), vertex(i + 1, j + 1)];
            out.index.push(a, b, d, a, d, c);
        }
    return out.index.length ? out : null;
}

/** The wisps' noise, as mist.rs noise_tga makes it: 256 px of smooth value noise in five octaves, meeting at its edges. */
export function mistNoise() {
    const N = 256,
        v = new Float32Array(N * N);
    const lattice = (o, i, j) => {
        let h = Math.imul(i, 0x8da6b343) ^ Math.imul(j, 0xd8163841) ^ Math.imul(o, 0xcb1ab31f) ^ 11;
        h ^= h >>> 13;
        h = Math.imul(h, 0x5bd1e995);
        h ^= h >>> 15;
        return (h & 0xffff) / 65535;
    };
    for (let o = 0, amp = 1; o < 5; o++, amp /= 2) {
        const c = 4 << o,
            grid = Float32Array.from({ length: c * c }, (_, k) => lattice(o, k % c, Math.floor(k / c)));
        for (let y = 0; y < N; y++) {
            const fy = (y * c) / N,
                j = Math.floor(fy),
                ty = step(0, 1, fy - j),
                r0 = j * c,
                r1 = ((j + 1) % c) * c;
            for (let x = 0; x < N; x++) {
                const fx = (x * c) / N,
                    i = Math.floor(fx),
                    n = (i + 1) % c,
                    tx = step(0, 1, fx - i);
                const a = grid[r0 + i] + (grid[r0 + n] - grid[r0 + i]) * tx,
                    b = grid[r1 + i] + (grid[r1 + n] - grid[r1 + i]) * tx;
                v[y * N + x] += amp * (a + (b - a) * ty);
            }
        }
    }
    let lo = Infinity,
        hi = -Infinity;
    for (const x of v) {
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
    }
    return Uint8Array.from(v, x => Math.round(((x - lo) / (hi - lo)) * 255));
}

const VERTEX = `
    attribute float aCover;
    attribute float aAbove;
    attribute vec3 aLayer; // its height over the surface, share of the density and seed
    uniform float uSizeY;
    varying vec2 vArea;
    varying float vCover;
    varying float vOver;
    varying vec2 vLayer;
    varying vec3 vWorld;
    #include <fog_pars_vertex>
    void main() {
        vec3 p = vec3(position.x, position.z + aLayer.x, uSizeY - position.y);
        vArea = position.xy;
        vCover = aCover;
        vOver = aAbove + aLayer.x;
        vLayer = aLayer.yz;
        vWorld = p;
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
    }`;
// (as mist.rs FS_TEXT, but blended over what is behind, not added, and soft at the ground by the sheet's height over it: the view
// keeps no depth to read)
const FRAGMENT = `
    uniform sampler2D uNoise;
    uniform float uTime;
    uniform vec3 uColour;
    uniform float uDensity;
    varying vec2 vArea;
    varying float vCover;
    varying float vOver;
    varying vec2 vLayer;
    varying vec3 vWorld;
    #include <fog_pars_fragment>
    void main() {
        vec2 p = vArea + vLayer.y * 17.0;
        float t = uTime;
        float n = 0.55 * texture2D(uNoise, p * 0.031 + vec2(t * 0.0045, t * 0.0017)).r
            + 0.30 * texture2D(uNoise, p * 0.083 - vec2(t * 0.0031, -t * 0.0052)).r
            + 0.15 * texture2D(uNoise, p * 0.19 + vec2(t * 0.009, t * 0.004)).r;
        float cover = clamp(vCover * 1.8 - (1.0 - n) * 0.9, 0.0, 1.0);
        float wisp = smoothstep(0.25, 0.75, n) * cover;
        vec3 toEye = cameraPosition - vWorld;
        float dist = length(toEye);
        float facing = abs(toEye.y) / max(dist, 0.001);
        float down = facing * facing * facing * facing;
        float a1 = clamp(uDensity * vLayer.x * wisp * (1.0 + 3.0 * down), 0.0, 0.95);
        float a = min(1.0 - pow(1.0 - a1, 1.0 / max(facing, 0.15)), 0.3);
        a *= smoothstep(0.01, 0.06, facing) * smoothstep(0.15, 0.8, abs(toEye.y));
        a *= clamp(vOver / max(facing, 0.05) / 1.2, 0.0, 1.0);
        a *= smoothstep(0.3, 2.0, dist);
        a *= smoothstep(0.02, 0.05, vCover);
        if (a < 0.004) discard;
        gl_FragColor = vec4(uColour, a);
        #include <fog_fragment>
        #include <colorspace_fragment>
    }`;

let noise = null;
function noiseTexture() {
    if (noise) return noise;
    noise = new THREE.DataTexture(mistNoise(), 256, 256, THREE.RedFormat);
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
    noise.minFilter = THREE.LinearMipmapLinearFilter;
    noise.magFilter = THREE.LinearFilter;
    noise.generateMipmaps = true;
    noise.needsUpdate = true;
    return noise;
}

/** The mist of an area in the view, a mesh for each kind drawn as sheets. */
export class MistLayer {
    constructor(scene) {
        this.group = new THREE.Group();
        scene.add(this.group);
    }

    /** Builds the sheets of `spots`: a Map of each kind's `sheets` (the pack's: reach, layers, day and night looks) to its
     *  placements shown in `area`, by day or `night`. */
    set(area, spots, night) {
        for (const m of this.group.children) {
            m.geometry.dispose();
            m.material.dispose();
        }
        this.group.clear();
        for (const [sheets, list] of spots) {
            const mesh = mistMesh(area, list, sheets.reach);
            if (!mesh) continue;
            const look = night ? sheets.night : sheets.day,
                n = sheets.layers.length,
                g = new THREE.InstancedBufferGeometry();
            g.instanceCount = n;
            g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.position, 3));
            g.setAttribute('aCover', new THREE.Float32BufferAttribute(mesh.cover, 1));
            g.setAttribute('aAbove', new THREE.Float32BufferAttribute(mesh.above, 1));
            g.setAttribute(
                'aLayer',
                new THREE.InstancedBufferAttribute(
                    Float32Array.from(sheets.layers.flatMap((h, k) => [h, 1 - (1 - TOP_SHARE) * (n > 1 ? k / (n - 1) : 0), k * 1.7])),
                    3,
                ),
            );
            g.setIndex(mesh.index);
            const material = new THREE.ShaderMaterial({
                uniforms: {
                    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
                    uNoise: { value: noiseTexture() },
                    uTime: { value: 0 },
                    uSizeY: { value: area.sizeY },
                    uColour: { value: new THREE.Color().setRGB(...look.color, THREE.SRGBColorSpace) },
                    uDensity: { value: look.density },
                },
                vertexShader: VERTEX,
                fragmentShader: FRAGMENT,
                transparent: true,
                depthWrite: false,
                side: THREE.DoubleSide,
                fog: true,
            });
            const m = new THREE.Mesh(g, material);
            // (its vertices are area metres, turned in the shader)
            m.frustumCulled = false;
            m.renderOrder = 2;
            this.group.add(m);
        }
    }

    /** Drifts the wisps to time `t` (seconds). */
    frame(t) {
        for (const m of this.group.children) m.material.uniforms.uTime.value = t % 86400;
    }
}
