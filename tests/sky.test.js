// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The sky a preset gives an area (atmosphere.js), what the Sky & fog panel shows of it (sky.js), and what an export sends.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { PRESETS, WATER_LOOKS, copyPreset, presetSky, setInstalledSkies, installedSkies, waterLook, waterView } = await import(
    '../js/atmosphere.js'
);
const { chosenSky, skyPicture, skyPackOf } = await import('../js/sky.js');
const { Area } = await import('../js/area.js');

/** The Preset skies pack's seven, as /api/skies lists them. */
const PRESET_SKIES = [
    ['golden-haze', 'golden'],
    ['dusk', 'dusk'],
    ['overcast', 'overcast'],
    ['starry-night', 'night'],
    ['dawn-haze', 'dawn'],
    ['thick-mist', 'mist'],
    ['swamp', 'swamp'],
].map(([id, preset]) => ({ id, name: id, preset, pack: 'preset-skies', row: 32 }));
/** Layonara skies', which the engine fetches by itself. */
const LAYONARA = [
    ['layonara-north', 'clear'],
    ['layonara-south', null],
    ['layonara-evening', 'dusk'],
    ['layonara-early', 'dawn'],
    ['layonara-low-sun', 'golden'],
].map(([id, preset]) => ({ id, name: id, preset, pack: 'layonara-skies', row: 42 }));
/** The engine's own, always there. */
const OWN = [
    ['ls-evening', 'dusk'],
    ['ls-early', 'dawn'],
    ['ls-low-sun', 'golden'],
].map(([id, preset]) => ({ id, name: id, preset, pack: 'landscaper', row: 52 }));

test('every preset outdoors names a sky of a pack, and the game row it falls back to', () => {
    const outdoors = PRESETS.filter(p => !['cave', 'torchlit', 'indoors'].includes(p.id));
    for (const p of outdoors) assert.ok(Number.isInteger(p.skyRow) && p.skyRow > 0 && p.skyRow < 7, p.id);
    // Each pack sky's preset exists, and names that sky: Dawn haze's too (the preset made for it).
    const own = new Set(['clear', 'night']);
    for (const s of PRESET_SKIES.filter(k => !own.has(k.preset))) assert.equal(PRESETS.find(p => p.id === s.preset)?.sky, s.id, s.id);
    for (const p of outdoors) {
        assert.equal(p.sky === 'layonara-north', own.has(p.id), p.id);
        assert.equal(skyPackOf(p).id, own.has(p.id) ? 'layonara-skies' : 'preset-skies', p.id);
    }
    for (const p of PRESETS.filter(q => !outdoors.includes(q))) assert.deepEqual(presetSky(p), {}, p.id);
});

test('a preset gives its own sky when installed, another made for it next, else the game row', () => {
    const dusk = PRESETS.find(p => p.id === 'dusk');
    setInstalledSkies([]);
    assert.deepEqual(presetSky(dusk), { skyRow: 1 });
    assert.equal(copyPreset(dusk).sky, undefined);
    setInstalledSkies([{ id: 'red-evening', name: 'Red evening', preset: 'dusk' }, null, { name: 'no id' }]);
    assert.equal(installedSkies.length, 1, 'entries without an id are left out');
    assert.deepEqual(presetSky(dusk), { sky: 'red-evening' });
    const evening = { id: 'ls-evening', name: 'Evening', preset: 'dusk', pack: 'landscaper' };
    setInstalledSkies([evening]);
    assert.deepEqual(presetSky(dusk), { sky: 'ls-evening' }, "the engine's own, with no pack");
    setInstalledSkies([evening, { id: 'red-evening', name: 'Red evening', preset: 'dusk', pack: 'red' }]);
    assert.deepEqual(presetSky(dusk), { sky: 'red-evening' }, "a pack's first");
    setInstalledSkies(PRESET_SKIES);
    const a = copyPreset(dusk);
    assert.equal(a.sky, 'dusk');
    assert.equal(a.skyRow, undefined);
    // Clear day's sky is the game's own without Layonara skies.
    assert.deepEqual(presetSky(PRESETS.find(p => p.id === 'clear')), { skyRow: 1 });
    setInstalledSkies([]);
});

test('a new user gets Layonara skies by day and night, and the low suns their starry night', () => {
    const picks = list => {
        setInstalledSkies(list);
        const got = Object.fromEntries(PRESETS.map(p => [p.id, presetSky(p).sky ?? presetSky(p).skyRow]));
        setInstalledSkies([]);
        return got;
    };
    const fresh = picks([...OWN, ...LAYONARA]);
    assert.deepEqual([fresh.clear, fresh.night], ['layonara-north', 'layonara-north']);
    assert.deepEqual([fresh.dusk, fresh.dawn, fresh.golden], ['layonara-evening', 'layonara-early', 'layonara-low-sun']);
    assert.deepEqual([fresh.overcast, fresh.swamp, fresh.mist], [2, 2, 4], "no clear sky over a dull look: the game's row");
    // With Preset skies too, each other look keeps the sky made for its light.
    const both = picks([...OWN, ...PRESET_SKIES, ...LAYONARA]);
    assert.deepEqual([both.clear, both.night, both.dusk, both.golden], ['layonara-north', 'layonara-north', 'dusk', 'golden-haze']);
    // Without it (offline, or an engine from before it): as before.
    const offline = picks(OWN);
    assert.deepEqual([offline.clear, offline.night, offline.dusk], [1, 3, 'ls-evening']);
    assert.equal(picks([...OWN, ...PRESET_SKIES]).night, 'starry-night');
});

test('the panel shows the Landscaper sky, else the game row, else what the area keeps', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    a.atmosphere = { ...a.atmosphere, sky: 'dusk', skyRow: 4 };
    assert.deepEqual(chosenSky(a), { sky: 'dusk' });
    assert.equal(skyPicture(chosenSky(a), false, 'strip'), '/api/sky-picture/dusk?time=day&kind=strip');
    delete a.atmosphere.sky;
    assert.deepEqual(chosenSky(a), { row: 4 });
    assert.equal(skyPicture(chosenSky(a), true, 'panorama'), '/api/sky-picture/row-4?time=night&kind=panorama');
    // An area from before skies were chosen here: its settings' row, else its original's.
    delete a.atmosphere.skyRow;
    a.settings = { skyBox: 3 };
    assert.deepEqual(chosenSky(a), { kept: 3 });
    assert.equal(skyPicture(chosenSky(a), false, 'strip'), '/api/sky-picture/row-3?time=day&kind=strip');
    // (an imported area's rows are its module's: the engine reads them with the haks its import kept)
    assert.equal(skyPicture(chosenSky(a), false, 'strip', 'aa'), '/api/sky-picture/row-3?time=day&kind=strip&area=aa');
    a.settings = { skyBox: 0 };
    assert.equal(skyPicture(chosenSky(a), false, 'strip'), null);
    a.atmosphere.skyRow = 0;
    assert.equal(skyPicture(chosenSky(a), false, 'panorama'), null);
    delete a.atmosphere.skyRow;
    a.settings = null;
    assert.deepEqual(chosenSky(a), { kept: null });
    assert.equal(skyPicture(chosenSky(a), false, 'strip'), null);
});

test("the area's sky survives saving and undo", () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(a.atmosphere.skyRow, 1, "a new area's: Clear day's");
    a.atmosphere.sky = 'swamp';
    delete a.atmosphere.skyRow;
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(back.atmosphere.sky, 'swamp');
    a.beginStroke();
    delete a.atmosphere.sky;
    a.atmosphere.skyRow = 2;
    a.undo();
    assert.equal(a.atmosphere.sky, 'swamp');
    assert.equal(a.atmosphere.skyRow, undefined);
});

const { workShare, WORK_FLOOR } = await import('../js/atmosphere.js');

test("the view keeps some working light under an area's light only when it is too dark to work in", () => {
    for (const p of PRESETS) {
        assert.equal(workShare(p.sun), 0, `${p.id} by day`);
        assert.ok(workShare(p.moon) <= 0.15, `${p.id} by night keeps its look`);
    }
    // The showcase's cave by night: its torchlit halls were a black screen.
    const cave = workShare({ ambient: '#120c08', diffuse: '#2a1e14' });
    assert.ok(cave > 0.3 && cave < 0.6, String(cave));
    assert.equal(workShare({ ambient: '#000000', diffuse: '#000000' }), 1);
    assert.equal(workShare({ ambient: '#ffffff', diffuse: '#ffffff' }), 0);
    assert.equal(workShare({ ambient: 'nonsense', diffuse: '#000000' }), 1, 'an unreadable colour counts as black');
    assert.ok(WORK_FLOOR > 0 && WORK_FLOOR < 1);
});

test("the swamp's water is murky, every other preset's clear, and an area saved without a look keeps today's water", () => {
    for (const p of PRESETS) assert.equal(waterLook(copyPreset(p)).id, p.id === 'swamp' ? 'murky' : 'clear', p.id);
    const swamp = copyPreset(PRESETS.find(p => p.id === 'swamp'));
    assert.deepEqual(swamp.water, { texture: 'trm02_water01', tint: '#a09880' });
    // (a copy: changing the area's leaves the look alone)
    swamp.water.tint = '#000000';
    assert.equal(WATER_LOOKS.find(l => l.id === 'murky').water.tint, '#a09880');
    assert.equal(waterLook(swamp), null);
    assert.equal(waterView(swamp), WATER_LOOKS.find(l => l.id === 'murky').view);
    // An area from before looks: no `water`, drawn and exported as before.
    const old = { preset: 'swamp', time: 'cycle', fogClip: 150 };
    assert.equal(waterLook(old).id, 'clear');
    assert.deepEqual(waterView(old), { color: 0x2c6a86, opacity: 0.62 });
});

test('the dark looks keep the texture and tint the engine knows them by, and are drawn as its own water for them', () => {
    // (nwn-landscaper src/generator/water.rs OWN: each look's stock texture and tint, its deep and ripple colours)
    const own = {
        murky: [{ texture: 'trm02_water01', tint: '#a09880' }, [0.12, 0.14, 0.13], [0.58, 0.64, 0.7]],
        stagnant: [{ texture: 'tds01_water01', tint: '#948c70' }, [0.1, 0.14, 0.08], [0.46, 0.55, 0.52]],
        dark: [{ texture: 'ttf01_water01' }, [0.05, 0.06, 0.075], [0.42, 0.48, 0.58]],
    };
    const rgb = c => [c >> 16, (c >> 8) & 255, c & 255];
    for (const [id, [water, deep, sheen]] of Object.entries(own)) {
        const look = WATER_LOOKS.find(l => l.id === id);
        assert.deepEqual(look.water, water, id);
        // a fall into it takes its deep colour half way to its ripples' (water.rs fall_tint)
        assert.deepEqual(
            rgb(look.view.fall),
            deep.map((d, i) => Math.round(((d + sheen[i]) / 2) * 255)),
            id,
        );
        // the surface: dark, nearer its deep colour than its ripples', in its own hue
        const c = rgb(look.view.color);
        for (let i = 0; i < 3; i++) assert.ok(c[i] >= deep[i] * 255 - 1 && c[i] < (deep[i] + sheen[i]) * 127.5, `${id} ${i}`);
        assert.ok(look.view.opacity >= 0.95, id);
    }
    // Murky is grey-green, not brown: no more red than green
    const [r, g] = rgb(WATER_LOOKS.find(l => l.id === 'murky').view.color);
    assert.ok(r < g);
});

test("the game's grass is off in a new area and survives saving", () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(a.atmosphere.grass, undefined, 'off unless turned on');
    a.atmosphere.grass = { on: true, density: 6, height: 0.7 };
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(back.atmosphere.grass, { on: true, density: 6, height: 0.7 });
});

const { customLook, startedFrom } = await import('../js/atmosphere.js');

test('a look changed by hand remembers which one it was', () => {
    const a = copyPreset(PRESETS.find(p => p.id === 'dusk'));
    assert.equal(startedFrom(a).id, 'dusk');
    customLook(a);
    customLook(a);
    assert.deepEqual([a.preset, a.from, startedFrom(a).id], ['custom', 'dusk', 'dusk']);
    // An imported area's light came from no look, nor did one changed before looks were remembered.
    const imported = { preset: 'imported' };
    customLook(imported);
    assert.equal(startedFrom(imported), undefined);
    assert.equal(startedFrom({ preset: 'custom' }), undefined);
});
