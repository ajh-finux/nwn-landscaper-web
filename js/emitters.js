// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A model's particle emitters (`effects` of the engine's /api/model) as the view draws them: which it can, how many particles of
// each are alive at once, and what an engine that names only an effect's texture and place leaves to guess. No drawing here
// (effectsview.js), so the AI's server reads the same rules to say what its pictures lack (mcp/effects.js).

/** What a particle texture looks like, by its name; the game's own first. */
const LOOKS = [
    [/flame|fire|lava|cndl/, 'flame'],
    [/smoke/, 'smoke'],
    [/fog|mist|cloud/, 'mist'],
    [/splash|ripple|rain|water|bubble/, 'water'],
    [/spark/, 'sparks'],
    [/flare|shaft|star|glow|ring|dot/, 'light'],
];
/** What `texture`'s particles look like, in a word. */
export const lookOf = texture => LOOKS.find(([is]) => is.test(texture))?.[1] ?? 'particles';

/** The ways a particle's square faces, by the model format's names (exact, as the client compares them), and their numbers in the
 *  shader. A name it doesn't know faces the camera. */
export const RENDERS = {
    Normal: 0,
    Billboard_to_Local_Z: 1,
    Billboard_to_World_Z: 2,
    Linked: 3,
    Aligned_to_World_Z: 4,
    Aligned_to_Particle_Dir: 5,
    Motion_Blur: 6,
};

/** The base game's torch, candle and smoke: how an effect of an older engine, which sends its texture and place alone, is drawn. */
const STOCK = {
    update: 'Fountain',
    render: 'Normal',
    blend: 'Lighten',
    x: [1, 0, 0],
    z: [0, 0, 1],
    rate: 5,
    life: 2,
    velocity: [0.1, 0],
    spread: 0.35,
    mass: 0,
    spin: 0,
    area: [0.1, 0.1],
    size: [0.5, 1, 0.5, 1],
    color: [
        [1, 1, 1],
        [1, 1, 1],
    ],
    alpha: [0.75, 0.1],
    grid: [4, 4],
    frames: [0, 15],
    fps: 24,
    random: true,
    blur: 0,
    tinted: false,
    p2p: false,
    chunk: false,
};
const GUESSES = [
    [/cndl/, { ...STOCK, rate: 3, velocity: [0, 0], spread: 0, area: [0, 0], size: [0.3, 0.3, 0.3, 0.3], alpha: [0, 1], grid: [3, 3], frames: [0, 8], fps: 16 }], // biome-ignore format: a row each
    [/flame/, STOCK],
    [/smoke/, { ...STOCK, blend: 'Normal', velocity: [1, 0.2], alpha: [0.1, 0], grid: [5, 5], frames: [0, 24], fps: 10 }],
];

/** How `effect` throws its particles, or null when the view doesn't draw it: lightning, particles that fly to a target, models
 *  thrown as particles, and, from an engine that sends no `emitter`, what isn't a flame or smoke. */
export function emitterOf(effect) {
    const e = effect.emitter ?? GUESSES.find(([is]) => is.test(effect.texture))?.[1];
    if (!e || e.p2p || e.chunk || !['fountain', 'single'].includes(e.update.toLowerCase())) return null;
    return e;
}

/** The frames a second a player's client draws, which the client's particles depend on. */
const CLIENT_FPS = 60;

/** The particles a second emitter `e` makes in the game: the client makes them on a frame, once the time for one has passed, and
 *  forgets what was left over, so 40 a second asked for are 30. */
export function madeEachSecond(e) {
    if (e.rate <= 0) return 0;
    const frames = Math.ceil(CLIENT_FPS / e.rate - 1e-6);
    return (CLIENT_FPS / frames) * Math.max(1, Math.floor((e.rate * frames) / CLIENT_FPS + 1e-6));
}

/** How many of `e`'s particles are alive at once, and the seconds from one's birth to its place's next: `{ n, period }`. `share`:
 *  the part of them to draw. A lasting one (`Single`) is one, born once when its life has no end. */
export function aliveOf(e, share = 1) {
    if (e.update.toLowerCase() === 'single') return { n: 1, period: e.life > 0 ? e.life : 1e6 };
    const rate = madeEachSecond(e) * share;
    if (!(e.life > 0) || !(rate > 0)) return { n: 0, period: 1 };
    const n = Math.max(1, Math.ceil(e.life * rate - 1e-6));
    return { n, period: n / rate };
}

/** The states a placeable can start in (its field `AnimationState`): [value, the name a builder reads, the engine's name]. */
export const STARTS = [
    [0, 'Default', 'default'],
    [4, 'On', 'on'],
    [5, 'Off', 'off'],
    [1, 'Open', 'open'],
    [2, 'Closed', 'close'],
    [3, 'Destroyed', 'default'],
];

/** The state the game shows placeable or door `t` in (the engine's names, an effect's `states`): `still` for a static placeable, as the
 *  game plays none of its animations. `blueprint`: what the engine says of its blueprint (`{ state, static }`), `edited` an original's
 *  changes. */
export function stateOf(t, blueprint, edited) {
    const fixed = edited?.fields?.Static ?? t.fields?.Static ?? blueprint?.static;
    if (t.kind !== 'placeable') return t.state ?? blueprint?.state ?? 'default';
    if (Number(fixed)) return 'still';
    const starts = edited?.fields?.AnimationState ?? t.fields?.AnimationState;
    if (starts == null || starts === '') return t.state ?? blueprint?.state ?? 'default';
    return STARTS.find(([v]) => v === Number(starts))?.[2] ?? 'default';
}

/** Whether `effect` runs in `state` in the game (an engine from before `states` doesn't say). */
export const runsIn = (effect, state) => !effect.states || effect.states.includes(state);
