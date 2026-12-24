// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames, smoke and glows of the placeables, doors and objects in the view, drawn by the client's rules (read from its
// PartEmitter, Particle and FountainEmitter): a particle leaves its emitter in a cone, falls or rises by its mass, and its size,
// colour, opacity and picture follow its age. All of that is a sum of the particle's age and a few random numbers, so the graphics
// card works it out from the time alone: nothing is worked out a frame here, and the same time gives the same picture. One draw
// for each texture and blend, however many torches.
//
// Left out, next to the client's: wind, particles that bounce, and the fade where a square cuts into a wall or the ground.

import * as THREE from 'three';
import { aliveOf, emitterOf, RENDERS } from './emitters.js';

/** The most particles the view draws; past them every emitter shows the same smaller part of its own. */
export const MOST = 20000;
/** How near (m) an effect must be to move. Farther ones hold still, so a view of a whole area is not drawn over and over. */
export const MOVES_WITHIN = 60;
/** Seconds the effects have burned when the view opens, and in a still picture: longer than any stock particle lives. */
export const STILL_AT = 60;
/** The time starts again after this long (s): the card counts it in 32 bits. */
const WRAP = 3600;

const VERTEX = `
    // (each: what the names say, for one particle; .w beside a vector is the next setting)
    attribute vec4 aAt;      // where its emitter is; its random seed
    attribute vec4 aX;       // the emitter's x axis; how wide it starts particles along it
    attribute vec4 aZ;       // the emitter's z axis; how wide along its y
    attribute vec4 aMove;    // speed, most faster or slower, half the cone's angle, fall (m/s² / 2)
    attribute vec4 aTime;    // offset, seconds from birth to birth, life, spin
    attribute vec4 aSize;    // half width at birth and death, half height at birth and death
    attribute vec4 aBirth;   // colour and opacity at birth
    attribute vec4 aDeath;   // and at death
    attribute vec4 aFrames;  // first picture, how many (below 0: counted down), pictures a second, how far back its tail is (s)
    attribute vec4 aHow;     // pictures across, pictures down, RENDERS, 1 random + 2 tinted
    uniform float uTime;
    uniform vec3 uTint;
    varying vec2 vUv;
    varying vec4 vColour;
    #include <fog_pars_vertex>

    uint state;
    float rnd() {
        state = state * 747796405u + 2891336453u;
        uint w = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
        return float((w >> 22u) ^ w) / 4294967296.0;
    }

    void main() {
        float t = uTime + aTime.x;
        float turn = floor(t / aTime.y);
        float age = t - turn * aTime.y;
        int how = int(aHow.z + 0.5), flags = int(aHow.w + 0.5);
        float back = how == ${RENDERS.Linked} ? age - aFrames.w : age;
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        if (age > aTime.z || back < 0.0) return;
        state = uint(aAt.w) * 1664525u + uint(turn) * 1013904223u + 7u;
        rnd();

        float x = (rnd() - 0.5) * aX.w, y = (rnd() - 0.5) * aZ.w;
        float speed = aMove.x + (rnd() * 2.0 - 1.0) * aMove.y;
        float lean = rnd() * aMove.z, round = rnd() * 6.2831853;
        float pick = floor(rnd() * abs(aFrames.y));
        vec3 Y = cross(aZ.xyz, aX.xyz);
        vec3 out_ = cos(lean) * aZ.xyz + sin(lean) * (sin(round) * aX.xyz - cos(round) * Y);
        vec3 fall = vec3(0.0, -aMove.w, 0.0);
        vec3 start = aAt.xyz + aX.xyz * x + Y * y;
        vec3 at = start + out_ * speed * age + fall * age * age;

        float k = clamp(age / aTime.z, 0.0, 1.0);
        vec2 half_ = vec2(mix(aSize.x, aSize.y, k), mix(aSize.z, aSize.w, k));
        vColour = mix(aBirth, aDeath, k);
        if (flags >= 2) vColour.rgb *= uTint;

        vec3 camX = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camY = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 right = camX, up = camY, p = at;
        if (how == ${RENDERS.Billboard_to_Local_Z}) { right = aX.xyz; up = Y; }
        if (how == ${RENDERS.Billboard_to_World_Z}) { right = vec3(1.0, 0.0, 0.0); up = vec3(0.0, 0.0, -1.0); }
        if (how == ${RENDERS.Aligned_to_Particle_Dir}) {
            right = cos(round) * aX.xyz + sin(round) * Y;
            up = out_;
        }
        float a = aTime.w * age;
        vec3 turned = cos(a) * right + sin(a) * up;
        if (how == ${RENDERS.Motion_Blur} || how == ${RENDERS.Linked}) {
            // (from the particle to where it was, or to the one born after it; across, its whole width to each side)
            vec3 tail = how == ${RENDERS.Linked}
                ? start + out_ * speed * back + fall * back * back
                : at - (out_ * speed + 2.0 * fall * age) * aFrames.w * (1.0 - exp(-age / max(aFrames.w, 0.001)));
            vec3 along = at - tail;
            vec2 seen = vec2(dot(along, camX), dot(along, camY));
            float far = max(length(seen), 0.0001);
            seen /= far;
            vec3 on = camX * seen.x + camY * seen.y, across = camX * seen.y - camY * seen.x;
            p = mix(tail, at, step(0.0, position.y)) + across * position.x * 2.0 * half_.x + on * position.y * half_.y * 0.5;
            // (its tail is fainter the longer it is, its head never)
            if (how == ${RENDERS.Motion_Blur} && position.y < 0.0) vColour.a *= min(1.0, 2.0 * half_.x / far);
        } else {
            if (how != ${RENDERS.Aligned_to_World_Z}) up = cross(cross(right, up), turned);
            else up = vec3(0.0, 1.0, 0.0);
            p += turned * position.x * half_.x + up * position.y * half_.y;
        }

        float count = max(abs(aFrames.y), 1.0);
        float n = mod((mod(float(flags), 2.0) > 0.5 ? pick : 0.0) + floor(age * aFrames.z), count);
        float frame = aFrames.x + n * sign(aFrames.y);
        float column = mod(frame, aHow.x), row = floor(frame / aHow.x);
        vUv = vec2((column + position.x * 0.5 + 0.5) / aHow.x, 1.0 - (row + 0.5 - position.y * 0.5) / aHow.y);

        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
    }`;
const FRAGMENT = `
    uniform sampler2D map;
    uniform float uAdds;
    uniform float uCut;
    varying vec2 vUv;
    varying vec4 vColour;
    #include <common>
    #include <fog_pars_fragment>
    void main() {
        gl_FragColor = vColour * texture2D(map, vUv);
        if (gl_FragColor.a <= uCut) discard;
        #ifdef USE_FOG
            float fogged = clamp((vFogDepth - fogNear) / (fogFar - fogNear), 0.0, 1.0);
            // (the picture is mixed as the game mixes it, in the screen's own colours, so the fog's is turned into those)
            if (uAdds > 0.5) gl_FragColor.a *= 1.0 - fogged;
            else gl_FragColor.rgb = mix(gl_FragColor.rgb, sRGBTransferOETF(vec4(fogColor, 1.0)).rgb, fogged);
        #endif
    }`;

// The star the client draws at a placeable's light (its Scene::RenderLensFlares, and the base game's fx_placeable01 model): the same
// size on the screen wherever it is, smaller and fainter to nothing at 30 m, brightest in the middle of the picture. The client
// hides one with something before it; here its square is tested against the depth a little before its lamp, and where the ground
// before the lamp would cut it, as deep as that ground.
const FLARE = { texture: 'fxpa_flare', radius: 30, size: 0.3 };
const STAR_VERTEX = `
    attribute vec4 aLamp;    // where it is; the height of the ground its placeable stands on
    attribute vec3 aLight;
    varying vec2 vUv;
    varying vec3 vLight;
    void main() {
        vec3 seen = (viewMatrix * vec4(aLamp.xyz, 1.0)).xyz;
        float far = length(seen), near = 1.0 - far / ${FLARE.radius.toFixed(1)};
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        if (near <= 0.0 || seen.z > -0.1) return;
        float ahead = seen.z / far;
        vLight = min(vec3(1.0), aLight * ahead * ahead * near);
        vUv = position.xy * 0.5 + 0.5;
        // (the way to this corner, a metre deep)
        vec3 way = vec3(seen.xy / -seen.z + position.xy * ${(FLARE.size / 2).toFixed(3)} * near, -1.0);
        float down = dot(way, vec3(viewMatrix[1])), deep = -seen.z - 0.6;
        if (down < 0.0) deep = min(deep, max(0.0, (aLamp.w + 0.1 - cameraPosition.y) / down));
        vec4 p = projectionMatrix * vec4(way * max(deep, 0.1), 1.0);
        gl_Position = vec4(p.xy / p.w, max(p.z / p.w, -0.999), 1.0);
    }`;
const STAR_FRAGMENT = `
    uniform sampler2D map;
    varying vec2 vUv;
    varying vec3 vLight;
    void main() { gl_FragColor = vec4(vLight * texture2D(map, vUv).rgb, 1.0); }`;

/** The numbers a particle takes on the card, in the shader's order: each a vector of 4. */
const ATTRIBUTES = ['aAt', 'aX', 'aZ', 'aMove', 'aTime', 'aSize', 'aBirth', 'aDeath', 'aFrames', 'aHow'];

/** A whole number for a place, the same every time: what makes two torches burn apart, and each as before when another comes. */
function seedOf(...v) {
    let h = 2166136261;
    for (const x of v) h = Math.imul(h ^ Math.round(x * 100), 16777619);
    return (h >>> 0) % 65536;
}

/** The particles of `standing` (each `{ effects, matrix }`: a model's effects, and where it stands in the view), sorted by what they
 *  are drawn with: `[{ texture, blend, count, data }]`, `data` an array a name of [`ATTRIBUTES`]. `near`: each effect's place, and how
 *  far its particles reach. */
export function particlesOf(standing, most = MOST) {
    const all = [];
    for (const { effects, matrix } of standing)
        for (const effect of effects) {
            const e = emitterOf(effect);
            if (e) all.push({ effect, e, matrix });
        }
    const total = all.reduce((n, { e }) => n + aliveOf(e).n, 0);
    const share = Math.min(1, most / Math.max(1, total));
    const batches = new Map(),
        near = [];
    const scale = new THREE.Vector3(),
        turn = new THREE.Quaternion(),
        place = new THREE.Vector3();
    for (const { effect, e, matrix } of all) {
        const { n, period } = aliveOf(e, share);
        if (!n) continue;
        matrix.decompose(place, turn, scale);
        // (a model's x east, y north, z up are the view's x, -z, y)
        const at = new THREE.Vector3(effect.at[0], effect.at[2], -effect.at[1]).applyMatrix4(matrix);
        const axis = ([x, y, z]) => new THREE.Vector3(x, z, -y).applyQuaternion(turn);
        const x = axis(e.x),
            z = axis(e.z),
            s = scale.x;
        const blend = e.blend === 'Normal' ? 'normal' : e.blend === 'Punch-Through' ? 'cut' : 'adds';
        const key = `${effect.texture}|${blend}`;
        if (!batches.has(key)) batches.set(key, { texture: effect.texture, blend, count: 0, data: ATTRIBUTES.map(() => []) });
        const b = batches.get(key),
            seed = seedOf(at.x, at.y, at.z),
            endless = !(e.life > 0),
            life = endless ? period : e.life,
            how = RENDERS[e.render] ?? 0;
        const last = endless ? 0 : 1,
            [f0, f1] = e.frames.map(Math.trunc),
            count = (Math.abs(f1 - f0) + 1) * (f1 < f0 ? -1 : 1);
        for (let k = 0; k < n; k++) {
            const rows = [
                [at.x, at.y, at.z, (seed * 31 + k * 977) % 65536],
                [x.x, x.y, x.z, e.area[0] * s],
                [z.x, z.y, z.z, e.area[1] * s],
                [e.velocity[0], e.velocity[1], e.spread / 2, 4.905 * e.mass],
                [((k + (seed % 1000) / 1000) * period) / n, period, life, e.spin],
                [e.size[0], e.size[last], e.size[2], e.size[2 + last]].map(v => (v * s) / 2),
                [...e.color[0], e.alpha[0]],
                [...e.color[last], e.alpha[last]],
                [f0, count, e.fps, how === RENDERS.Linked ? period / n : e.blur],
                [e.grid[0], e.grid[1], how, (e.random ? 1 : 0) + (e.tinted ? 2 : 0)],
            ];
            rows.forEach((r, i) => {
                b.data[i].push(...r);
            });
        }
        b.count += n;
        const away = endless ? 0 : (Math.abs(e.velocity[0]) + Math.abs(e.velocity[1])) * life + Math.abs(4.905 * e.mass) * life * life;
        near.push(new THREE.Sphere(at, away + Math.max(...e.size, ...e.area) * s));
    }
    // (smoke before what adds its light, so a flame shines through its own smoke)
    const order = { cut: 0, normal: 1, adds: 2 };
    return { batches: [...batches.values()].sort((a, b) => order[a.blend] - order[b.blend]), near };
}

/** The effects' draws in the view: `set` makes them, `frame` moves them. */
export class EffectsLayer {
    constructor(scene) {
        this.group = new THREE.Group();
        this.group.name = 'effects';
        scene.add(this.group);
        this.near = [];
        this.lamps = 0;
        this.time = STILL_AT;
        this.last = null;
        this.uTime = { value: this.time };
        this.uTint = { value: new THREE.Color(1, 1, 1) };
        this.square = new THREE.PlaneGeometry(2, 2);
    }

    /** Draws the effects of `standing` ([`particlesOf`]), and the star at each one's `lamp` (the engine's `{ color, at }`), each texture
     *  as `texture(name)` gives it. */
    set(standing, texture) {
        this.clear();
        const { batches, near } = particlesOf(standing);
        this.near = near;
        for (const [k, b] of batches.entries()) {
            const g = new THREE.InstancedBufferGeometry();
            g.index = this.square.index;
            g.setAttribute('position', this.square.attributes.position);
            for (const [i, name] of ATTRIBUTES.entries())
                g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(b.data[i]), 4));
            g.instanceCount = b.count;
            const material = new THREE.ShaderMaterial({
                uniforms: {
                    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
                    map: { value: texture(b.texture) },
                    uAdds: { value: b.blend === 'adds' ? 1 : 0 },
                    uCut: { value: b.blend === 'cut' ? 0.5 : 0 },
                },
                vertexShader: VERTEX,
                fragmentShader: FRAGMENT,
                fog: true,
                side: THREE.DoubleSide,
                transparent: b.blend !== 'cut',
                depthWrite: b.blend === 'cut',
                blending: b.blend === 'adds' ? THREE.AdditiveBlending : THREE.NormalBlending,
            });
            // (one time and one light for them all)
            material.uniforms.uTime = this.uTime;
            material.uniforms.uTint = this.uTint;
            const mesh = new THREE.Mesh(g, material);
            mesh.frustumCulled = false;
            mesh.matrixAutoUpdate = false;
            mesh.renderOrder = 2 + k / 100;
            this.group.add(mesh);
        }
        this.stars(
            standing.filter(s => s.lamp),
            texture,
        );
    }

    /** Draws the star of each of `lit`, in one draw. */
    stars(lit, texture) {
        this.lamps = lit.length;
        if (!lit.length) return;
        const g = new THREE.InstancedBufferGeometry();
        g.index = this.square.index;
        g.setAttribute('position', this.square.attributes.position);
        const at = lit.flatMap(({ lamp, matrix }) => {
            const p = new THREE.Vector3(lamp.at[0], lamp.at[2], -lamp.at[1]).applyMatrix4(matrix);
            return [p.x, p.y, p.z, matrix.elements[13]];
        });
        g.setAttribute('aLamp', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
        g.setAttribute('aLight', new THREE.InstancedBufferAttribute(new Float32Array(lit.flatMap(s => s.lamp.color)), 3));
        g.instanceCount = lit.length;
        const material = new THREE.ShaderMaterial({
            uniforms: { map: { value: texture(FLARE.texture) } },
            vertexShader: STAR_VERTEX,
            fragmentShader: STAR_FRAGMENT,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        });
        const mesh = new THREE.Mesh(g, material);
        mesh.name = 'stars';
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = 3;
        this.group.add(mesh);
    }

    clear() {
        for (const m of this.group.children) {
            // (the square is every batch's own; the textures are the library's)
            m.geometry.index = null;
            m.geometry.deleteAttribute('position');
            m.geometry.dispose();
            m.material.dispose();
        }
        this.group.clear();
        this.near = [];
        this.lamps = 0;
    }

    /** How much it draws: `{ draws, particles, emitters, lamps }`. */
    get size() {
        const each = this.group.children.map(m => m.geometry.instanceCount);
        return {
            draws: each.length,
            particles: each.reduce((a, b) => a + b, 0) - this.lamps,
            emitters: this.near.length,
            lamps: this.lamps,
        };
    }

    /** Whether an effect near `camera` is in its picture, so it should move. */
    moving(camera) {
        if (!this.near.length || !this.group.visible) return false;
        this.frustum ??= new THREE.Frustum();
        this.seen ??= new THREE.Matrix4();
        this.frustum.setFromProjectionMatrix(this.seen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        return this.near.some(s => s.center.distanceTo(camera.position) - s.radius < MOVES_WITHIN && this.frustum.intersectsSphere(s));
    }

    /** Lets the effects burn on to `now` (s) when they are `moving`, else holds them as they are: they go on from there. */
    frame(now, moving) {
        // (a page left in the background comes back to the next moment, not minutes on)
        if (moving && this.last !== null) this.time = (this.time + Math.min(0.1, Math.max(0, now - this.last))) % WRAP;
        this.last = now;
        this.uTime.value = this.time;
    }

    /** The light tinted particles take: the area's (three.js colours), or null for the plain working light. */
    light(ambient, diffuse) {
        if (!ambient) this.uTint.value.setRGB(1, 1, 1);
        else {
            // (added as the game adds them: in the screen's own colours)
            const [a, d] = [ambient, diffuse].map(c => new THREE.Color(c).convertLinearToSRGB());
            this.uTint.value.setRGB(...['r', 'g', 'b'].map(k => Math.min(1, a[k] + d[k])));
        }
    }
}
