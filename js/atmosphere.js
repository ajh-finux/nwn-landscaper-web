// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area's light and fog: the .are's sun and moon colours, fog and view
// distance, and whether it cycles day and night. Colours are #rrggbb
// (landscaper stores them as the .are wants). Presets follow the lighting
// of a persistent world's outdoor areas.
//
// Its sky too: `sky`, the id of an installed Landscaper sky (a sky pack's, which the export turns into its skyboxes.2da row),
// or else `skyRow`, a row of the module's own skyboxes.2da. Each preset outdoors names its sky (`sky`: Clear day and Dark night's
// from Layonara skies, which the engine fetches by itself, the others' from the Preset skies pack) and the game's row nearest
// to it (`skyRow`) for when no sky made for it is installed.

const sky = (ambient, diffuse, fog, fogAmount, shadows = true) => ({ ambient, diffuse, fog, fogAmount, shadows });

const NIGHT = sky('#000000', '#505050', '#1e1e1e', 7);

/** The looks the area's water can take (the atmosphere's `water`, which the export gives the water's meshes: a game water
 *  texture, a tint it is multiplied by): `water` null is the rural tiles' clear water, as areas had before looks. `view` is
 *  how the editor draws it, near enough. The engine draws the three dark looks, as set here, with its own textures
 *  (nwn-landscaper src/generator/water.rs): their `view` colour is that texture's average, `fall` its falls' colour. */
export const WATER_LOOKS = [
    { id: 'clear', name: 'Clear', water: null, view: { color: 0x2c6a86, opacity: 0.62 } },
    {
        id: 'murky',
        name: 'Murky',
        water: { texture: 'trm02_water01', tint: '#a09880' },
        view: { color: 0x292f2e, opacity: 0.95, fall: 0x59636a },
    },
    {
        id: 'stagnant',
        name: 'Stagnant green',
        water: { texture: 'tds01_water01', tint: '#948c70' },
        view: { color: 0x212d1e, opacity: 0.95, fall: 0x47584d },
    },
    { id: 'dark', name: 'Dark pool', water: { texture: 'ttf01_water01' }, view: { color: 0x15181e, opacity: 0.96, fall: 0x3c4554 } },
];

/** The look of area atmosphere `a`'s water: one of WATER_LOOKS, or `null` for one set by hand that matches none. */
export function waterLook(a) {
    const w = a?.water ?? null;
    return WATER_LOOKS.find(l => (l.water === null ? w === null : w && l.water.texture === w.texture && l.water.tint === w.tint)) ?? null;
}

/** How the editor draws atmosphere `a`'s water: `{ color, opacity }` (a look set by hand is drawn as the look of its texture). */
export function waterView(a) {
    const look = waterLook(a) ?? WATER_LOOKS.find(l => l.water?.texture === a?.water?.texture) ?? WATER_LOOKS[0];
    return look.view;
}

export const PRESETS = [
    {
        id: 'clear',
        name: 'Clear day',
        time: 'cycle',
        fogClip: 150,
        sky: 'layonara-north',
        skyRow: 1,
        sun: sky('#504f60', '#d6d6d6', '#bbbbbb', 7),
        moon: NIGHT,
    },
    {
        id: 'golden',
        name: 'Golden haze',
        time: 'cycle',
        fogClip: 150,
        sky: 'golden-haze',
        skyRow: 3,
        sun: sky('#5b4f3c', '#e1c86f', '#b9a04a', 10),
        moon: sky('#000000', '#51481a', '#3c3d21', 10),
    },
    {
        // A low sun through haze: warm light, cool lilac shade and pale fog. Its sky is Dawn haze (the Preset skies pack).
        id: 'dawn',
        name: 'Dawn',
        time: 'cycle',
        fogClip: 130,
        sky: 'dawn-haze',
        skyRow: 4,
        sun: sky('#4f4a5e', '#f0c49c', '#b8adb4', 14),
        moon: sky('#08080f', '#3a4260', '#141821', 12),
    },
    {
        // A low warm sun, cool shade, and a thin haze as pale as the evening skies' horizon.
        id: 'dusk',
        name: 'Dusk',
        time: 'cycle',
        fogClip: 200,
        sky: 'dusk',
        skyRow: 1,
        sun: sky('#6a5f60', '#ffbe7a', '#ceae88', 0),
        moon: sky('#101020', '#404870', '#101828', 8),
    },
    {
        id: 'overcast',
        name: 'Overcast',
        time: 'cycle',
        fogClip: 120,
        sky: 'overcast',
        skyRow: 2,
        sun: sky('#454950', '#a8a693', '#7a7a7a', 14, false),
        moon: sky('#000000', '#4d4d4d', '#000000', 14, false),
    },
    {
        id: 'swamp',
        name: 'Swamp',
        time: 'cycle',
        fogClip: 150,
        sky: 'swamp',
        skyRow: 2,
        water: 'murky',
        sun: sky('#4e3127', '#b4c594', '#6b844a', 10),
        moon: sky('#302821', '#425238', '#183117', 10),
    },
    {
        id: 'mist',
        name: 'Thick mist',
        time: 'cycle',
        fogClip: 60,
        sky: 'thick-mist',
        skyRow: 4,
        sun: sky('#707070', '#b0b0b0', '#c8c8c8', 25, false),
        moon: sky('#101010', '#404040', '#303030', 25, false),
    },
    {
        id: 'cave',
        name: 'Cave',
        time: 'day',
        fogClip: 60,
        sun: sky('#2d2d2d', '#878a62', '#000000', 5, false),
        moon: sky('#2d2d2d', '#878a62', '#000000', 5, false),
    },
    {
        id: 'torchlit',
        name: 'Torchlit cave',
        time: 'day',
        fogClip: 45,
        sun: sky('#3a2a1a', '#d08040', '#100804', 6, false),
        moon: sky('#3a2a1a', '#d08040', '#100804', 6, false),
    },
    {
        id: 'indoors',
        name: 'Indoors',
        time: 'day',
        fogClip: 45,
        sun: sky('#5a5048', '#c0a080', '#000000', 0, false),
        moon: sky('#5a5048', '#c0a080', '#000000', 0, false),
    },
    {
        id: 'night',
        name: 'Dark night',
        time: 'night',
        fogClip: 150,
        // (without it Starry night, the Preset skies pack's for this look)
        sky: 'layonara-north',
        skyRow: 3,
        sun: sky('#504f60', '#d6d6d6', '#bbbbbb', 7),
        moon: sky('#0a0a18', '#3c4878', '#05070f', 12),
    },
];

/** The light and fog a new area starts with: a copy of the first preset. */
export function defaultAtmosphere() {
    return copyPreset(PRESETS[0]);
}

/** The Landscaper skies installed in the engine (`/api/skies`: `{ id, name, preset }`), which sky.js keeps up to date. */
export const installedSkies = [];

/** Replaces the list of installed skies. */
export function setInstalledSkies(list) {
    installedSkies.splice(0, installedSkies.length, ...list.filter(s => typeof s?.id === 'string'));
}

/** The sky preset `p` gives an area: `{ sky }` when its own sky (or another installed one made for it) is installed, else
 *  `{ skyRow }`, the game's nearest row; `{}` for a preset with neither (underground). */
export function presetSky(p) {
    const suits = installedSkies.filter(s => s.preset === p.id);
    // (a pack's before the engine's own, which are always there)
    const own = installedSkies.find(s => s.id === p.sky) ?? suits.find(s => s.pack !== 'landscaper') ?? suits[0];
    if (own) return { sky: own.id };
    return p.skyRow != null ? { skyRow: p.skyRow } : {};
}

/** An area's light and fog from preset `p`: a copy, so changing it leaves the preset alone. */
export function copyPreset(p) {
    const water = WATER_LOOKS.find(l => l.id === p.water)?.water;
    return {
        preset: p.id,
        time: p.time,
        fogClip: p.fogClip,
        sun: { ...p.sun },
        moon: { ...p.moon },
        ...presetSky(p),
        ...(water ? { water: { ...water } } : {}),
    };
}

/** Atmosphere `was` given the look `p`: the preset's light, fog, sky and water. A look sets the light, not the ground: the
 *  grass, how the ground is drawn and its download stay. */
export function withLook(was, p) {
    const look = copyPreset(p);
    for (const k of ['grass', 'ground', 'download']) if (was[k]) look[k] = was[k];
    return look;
}

/** Marks `at` as changed by hand: the area's own look, `from` the preset it was. */
export function customLook(at) {
    if (at.preset !== 'custom') at.from = at.preset;
    at.preset = 'custom';
}

/** The preset `at` is, or was before it was changed by hand; undefined for none (an imported area's own light). */
export const startedFrom = at => PRESETS.find(p => p.id === (at.preset === 'custom' ? at.from : at.preset));

/** The game's grass as it starts when turned on (the engine's defaults). */
export const GRASS = { on: false, density: 5, height: 0.9 };

/** How bright colour `hex` ('#rrggbb') is, 0 to 1, as typed (gamma). */
const brightness = hex => {
    const n = Number.parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return 0;
    return (0.3 * ((n >> 16) & 255) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
};

/** The least light the view works in: a sun's or a moon's ambient and diffuse brightness added. The presets' nights are 0.27 to
 *  0.36; the showcase's cave by night is 0.18, too dark to see the ground. */
export const WORK_FLOOR = 0.3;

/** How much of the view's working light stays on under light `s` (a sun's or a moon's settings) when the view shows the area's
 *  light: none at WORK_FLOOR and over, all of it for black. Without it a dark cave opened as a black screen. */
export const workShare = s => Math.max(0, Math.min(1, 1 - (brightness(s.ambient) + brightness(s.diffuse)) / WORK_FLOOR));

/** The game's fog at the client (landscaper and Moonglow read it from its
 *  shader): linear, ending at the view distance, starting FogAmount metres
 *  nearer than 30 m from a camera kept near the player. */
export function fogRange(atmosphere, night) {
    const s = night ? atmosphere.moon : atmosphere.sun;
    const end = atmosphere.fogClip;
    return { start: Math.min(30 - s.fogAmount, end - 1), end, color: s.fog };
}
