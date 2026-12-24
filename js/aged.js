// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What years do to a baked object (a building, a headstone): the panel that sets it, and its stains, moss, soot and fallen plaster
// drawn over its texture as the game's shader draws them (the engine's shared.rs, patch_aged: the same numbers). The engine makes the
// aged model itself (its ageing.rs, `/api/model/<name>?age=`). `aMoss` is how much moss may grow at a corner; `aSoil` the rest packed
// into one number (ageing.rs `pack`), and the height over its foot.

import { patchAge } from './area.js';
import { el } from './dom.js';

/** What the engine's `tones` says of a mesh this draws (ageing.rs AGED). */
export const AGED = 32767;
/** What shows under fallen plaster (ageing.rs BRICKS). */
export const BRICKS = 'tcn01_brick03';

const GLSL = `
uniform sampler2D uMoss;
uniform sampler2D uBrick;
varying float vMoss;
varying vec2 vSoil;
varying highp vec3 vAgedAt;
varying vec3 vAgedUp;
highp float agedHash(highp vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float agedNoise(highp vec3 x) {
    highp vec3 i = floor(x);
    highp vec3 f = x - i;
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(agedHash(i), agedHash(i + vec3(1.0, 0.0, 0.0)), f.x), mix(agedHash(i + vec3(0.0, 1.0, 0.0)), agedHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
        mix(mix(agedHash(i + vec3(0.0, 0.0, 1.0)), agedHash(i + vec3(1.0, 0.0, 1.0)), f.x), mix(agedHash(i + vec3(0.0, 1.0, 1.0)), agedHash(i + vec3(1.0)), f.x), f.y), f.z);
}
#define PICTURE(c) pow(c, vec3(1.0 / 2.2))
#define LIGHT(c) pow(c, vec3(2.2))
`;

const DRAW = `#include <map_fragment>
{
    // (weighed as the game does, in the picture's own colours, not the light's)
    const vec3 grey = vec3(0.3, 0.59, 0.11);
    vec3 c = PICTURE(diffuseColor.rgb);
    highp float code = floor(vSoil.x * 0.5);
    float soot = clamp(vSoil.x - 2.0 * code - 0.5, 0.0, 1.0);
    float seed = floor(code / 22.0 + 0.01);
    float rest = code - 22.0 * seed;
    float plaster = step(10.5, rest);
    float wear = (rest - 11.0 * plaster) / 10.0;
    highp vec3 p = vAgedAt + seed * vec3(17.3, 9.1, 0.0);
    vec3 n = normalize(vAgedUp);
    vec3 w = pow(abs(n), vec3(4.0));
    w /= w.x + w.y + w.z;
    float high = vSoil.y;
    if (plaster > 0.5 && wear > 0.15) {
        float k = agedNoise(p * 0.8) * 0.5 + agedNoise(p * 2.1 + 7.0) * 0.32 + agedNoise(p * 7.0) * 0.18;
        k += mix(-0.30, 0.03, wear) + 0.10 * (1.0 - smoothstep(0.0, 1.2, high));
        // (its timbers, darker than the plaster between them, stay)
        k -= 0.3 * (1.0 - smoothstep(0.30, 0.42, dot(c, grey)));
        float lost = smoothstep(0.50, 0.515, k);
        c *= 1.0 + 0.3 * smoothstep(0.46, 0.50, k) * (1.0 - lost);
        vec3 brick = PICTURE(texture2D(uBrick, (abs(n.x) > abs(n.y) ? p.yz : p.xz) * 0.55).rgb);
        c = mix(c, brick * (0.35 + 0.60 * smoothstep(0.505, 0.54, k)), lost);
    }
    if (wear > 0.0) {
        float blot = agedNoise(p * 0.9) * 0.6 + agedNoise(p * 2.7) * 0.4;
        float run = agedNoise(vec3(p.xy * 7.0, p.z * 0.45)) * 0.65 + agedNoise(vec3(p.xy * 17.0, p.z * 0.9)) * 0.35;
        float wall = 1.0 - smoothstep(0.3, 0.7, abs(n.z));
        c = mix(c, dot(c, grey) * vec3(0.98, 0.95, 0.86), 0.45 * wear * smoothstep(0.3, 0.7, blot));
        c *= vec3(1.0 - 0.34 * wear * smoothstep(0.42, 0.72, run) * wall) * (1.0 - 0.26 * wear * smoothstep(0.45, 0.75, blot));
        c *= mix(vec3(1.0), vec3(0.74, 0.70, 0.62), wear * (1.0 - smoothstep(0.1, 1.1 + 0.8 * blot, high)));
    }
    if (vMoss > 0.0) {
        float likes = 0.65 * agedNoise(p / 1.3) + 0.35 * agedNoise(p / 0.4) + 0.38 * n.z + 0.10 * n.y + 0.30 * (1.0 - smoothstep(0.0, 0.7, high));
        float grows = clamp((likes - 1.05 + 0.85 * vMoss) / 0.6, 0.0, 1.0);
        vec3 moss = PICTURE(texture2D(uMoss, p.yz * 2.2).rgb * w.x + texture2D(uMoss, p.xz * 2.2).rgb * w.y + texture2D(uMoss, p.xy * 2.2).rgb * w.z);
        float tuft = 0.5 + (dot(moss, grey) - 0.285) * 0.9 + (agedNoise(p * 2.3) * 0.55 + agedNoise(p * 6.0) * 0.45 - 0.5) * 0.7;
        float over = grows * 1.35 - 0.15 - tuft;
        c *= 1.0 - 0.35 * smoothstep(-0.25, 0.1, over);
        c = mix(c, moss * vec3(0.80, 0.82, 0.70) * (0.75 + 0.5 * agedNoise(p * 1.7)), smoothstep(-0.02, 0.14, over) * step(0.001, grows));
    }
    soot *= 0.65 + 0.7 * agedNoise(p * 2.2);
    c = mix(c, vec3(0.075, 0.07, 0.066), 0.96 * smoothstep(0.25, 0.85, soot));
    diffuseColor.rgb = LIGHT(max(c, vec3(0.0)));
}`;

/** Draws age on `material`, over its texture: `moss` and `brick` are the pictures it takes. `size`: `{ value }`, the area's from south
 *  to north (m), which the view keeps as it is. */
export function agedMaterial(material, moss, brick, size) {
    material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, { uMoss: { value: moss }, uBrick: { value: brick }, uAgedY: size });
        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                '#include <common>\nattribute float aMoss;\nattribute vec2 aSoil;\nuniform float uAgedY;\nvarying float vMoss;\nvarying vec2 vSoil;\nvarying highp vec3 vAgedAt;\nvarying vec3 vAgedUp;',
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
{
    mat4 stands = modelMatrix;
#ifdef USE_INSTANCING
    stands = modelMatrix * instanceMatrix;
#endif
    vec3 at = (stands * vec4(position, 1.0)).xyz, up = mat3(stands) * normal;
    vMoss = aMoss;
    vSoil = aSoil;
    vAgedAt = vec3(at.x, uAgedY - at.z, at.y);
    vAgedUp = vec3(up.x, -up.z, up.y);
}`,
            );
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>${GLSL}`)
            .replace('#include <map_fragment>', DRAW);
    };
    material.customProgramCacheKey = () => 'aged';
    return material;
}

const SLIDERS = [
    ['wear', 'Wear', 'Stains, plaster off its walls and a sagging roof; a headstone leans and sinks'],
    ['moss', 'Moss', 'Moss in patches, most on its roof, near the ground and on its north side'],
    ['ivy', 'Ivy', 'Ivy climbing it from the ground, round its windows and doors'],
];
const STATES = [
    ['', 'Standing', 'Whole'],
    ['ruined', 'Ruined', 'Its walls broken off, with fallen stones about it'],
    ['abandoned', 'Abandoned', 'Holes in its roof, its windows boarded up'],
    ['burnt', 'Burnt out', 'Most of its roof gone, soot over its windows'],
];

/** Fills `box` with the controls that age an object. `change(set, sliding)` gets what was changed, for {@link patchAge} (`{ wear: 0.5 }`,
 *  `{ state: 'ruined' }`, `{ shuffle: true }`), `sliding` while a slider is still held. Its `show(age)` shows an object's age, its
 *  `value()` is what it shows and `enable(on, why)` greys it. `titles`: what its sliders say, by their name; `states`: those it
 *  offers (a bridge has none). */
export function agePanel(box, name, change, { titles = {}, states: stands = STATES } = {}) {
    const inputs = {},
        controls = [];
    box.append(el('h4', { textContent: 'Age and growth' }));
    for (const [k, label, title] of SLIDERS) {
        const id = `${name}Age${label}`,
            out = el('output', { id: `${id}Out` }),
            input = el('input', { type: 'range', id, min: 0, max: 100, step: 5, value: 0 });
        const row = el('div', { className: 'slider', title: titles[k] ?? title });
        const text = el('label', { textContent: label });
        text.htmlFor = id;
        row.append(text, out, input);
        box.append(row);
        const say = () => {
            out.textContent = `${input.value}%`;
        };
        input.oninput = () => {
            say();
            change({ [k]: +input.value / 100 }, true);
        };
        input.onchange = () => change({ [k]: +input.value / 100 }, false);
        inputs[k] = {
            get: () => +input.value / 100,
            set: v => {
                input.value = Math.round((v ?? 0) * 100);
                say();
            },
            input,
        };
        say();
        controls.push(input);
    }
    const states = el('div', { className: 'chips', id: `${name}AgeState` });
    let state = '';
    const pick = s => {
        state = s;
        for (const b of states.children) {
            b.classList.toggle('active', b.dataset.state === s);
            b.setAttribute('aria-pressed', String(b.dataset.state === s));
        }
    };
    for (const [s, label, title] of stands) {
        const b = el('button', { type: 'button', textContent: label, title });
        b.dataset.state = s;
        b.onclick = () => {
            pick(s);
            change({ state: s }, false);
        };
        states.append(b);
        controls.push(b);
    }
    const shuffle = el('button', {
        type: 'button',
        id: `${name}AgeSeed`,
        textContent: 'Reshuffle',
        title: 'Ages it another way: other stains, other ivy, other holes',
    });
    controls.push(shuffle);
    shuffle.onclick = () => change({ shuffle: true }, false);
    const acts = el('div', { className: 'chips' });
    acts.append(shuffle);
    if (stands.length) box.append(states);
    box.append(acts);
    pick('');
    return {
        show(age) {
            for (const k of Object.keys(inputs)) inputs[k].set(age?.[k]);
            pick(age?.state ?? '');
        },
        value: () => ({ ...Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.get()])), state }),
        enable(on, why = '') {
            for (const e of controls) e.disabled = !on;
            box.title = on ? '' : why;
        },
    };
}

/** The edit that ages `objects` by `set` ({@link patchAge}), one for all; null when none of them changes. */
export function ageCommand(objects, set) {
    const changes = [];
    for (const o of objects) {
        const next = { id: o.id, age: o.age };
        patchAge(next, set);
        if (JSON.stringify(next.age) === JSON.stringify(o.age)) continue;
        const path = ['objects', { id: o.id }, 'age'];
        changes.push(next.age ? { path, value: next.age } : { path });
    }
    return changes.length ? { type: 'set', changes } : null;
}
