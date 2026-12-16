// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Area settings dialog (settings.js): a field that can't be shown leaves the sections after it, a stored value of the
// wrong shape doesn't stop OK, and what it asks the engine is asked once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine, stub } from './browser.js';

stub('scripts.js');
// (what the dialog uses of <select> and <option>, beyond the fake page's elements)
globalThis.Option = function Option(text, value) {
    return { tagName: 'OPTION', textContent: String(text), value: String(value) };
};
const create = document.createElement;
document.createElement = tag => {
    const e = create(tag);
    if (tag === 'select')
        e.add = function (o) {
            this.children.push(o);
        };
    return e;
};
const { openSettings } = await import('../js/settings.js');
const { Area } = await import('../js/area.js');
const { ThingsTool } = await import('../js/things.js');

const LISTS = {
    music: [{ row: 0, name: 'None' }],
    ambient: [{ row: 0, name: 'None' }],
    env: [{ row: 0, name: 'None' }],
    loadScreen: [{ row: 0, name: 'Random' }],
};
/** The dialog's section headings, and the labels' texts under each. */
function shown() {
    const out = {};
    let h = null;
    for (const k of document.getElementById('settingsBody').children) {
        if (k.tagName === 'H4') {
            h = k.textContent;
            out[h] = [];
        } else for (const l of k.children ?? []) if (l.tagName === 'LABEL') out[h].push(l.children[0].textContent);
    }
    return out;
}
/** Opens the dialog on `area`; returns OK's click. */
function open(area, lists = LISTS) {
    document.getElementById('settingsBody').textContent = '';
    document.getElementById('settingsBody').children = [];
    document.getElementById('settingsDialog').querySelector = () => ({ reportValidity: () => true });
    const errors = [];
    const was = console.error;
    console.error = (...a) => errors.push(a.join(' '));
    try {
        openSettings(area, {}, lists, () => {});
    } finally {
        console.error = was;
    }
    return { errors, ok: () => document.getElementById('settingsOk').onclick({ preventDefault() {} }) };
}

test('every section is shown for an imported area', () => {
    const a = Area.create('vv', 3, 'flat', 5);
    a.settings = { weather: { rain: 10, snow: 10, lightning: 5, wind: 1 }, music: { day: 181, night: 180 }, vars: [] };
    const { errors } = open(a);
    assert.deepEqual(errors, []);
    const s = shown();
    assert.deepEqual(Object.keys(s), ['The area', 'Scripts', 'Rules', 'Weather', 'Music and sound', 'Look', 'Local variables']);
    assert.deepEqual(s.Weather, ['Chance of rain %', 'Chance of snow %', 'Chance of lightning %', 'Wind']);
});

test("a field that can't be shown says so, and the sections after it are still there", () => {
    const a = Area.create('vv', 3, 'flat', 5);
    a.settings = { weather: { rain: 10, snow: 0, lightning: 0, wind: 0 }, music: { day: 3 }, loadScreen: 2, vars: [] };
    // (a list with a broken row: the music fields can't be built from it)
    const { errors, ok } = open(a, { ...LISTS, music: [null] });
    assert.equal(errors.length, 3, errors.join('\n'));
    const s = shown();
    assert.deepEqual(Object.keys(s), ['The area', 'Scripts', 'Rules', 'Weather', 'Music and sound', 'Look', 'Local variables']);
    assert.match(s['Music and sound'][0], /^Music, day: can't be shown/);
    assert.deepEqual(s.Look, ['Load screen']);
    ok();
    // (the fields not shown keep the area's values)
    assert.equal(a.settings.music.day, 3);
    assert.equal(a.settings.loadScreen, 2);
    assert.equal(a.settings.weather.rain, 10);
});

test('a group stored as a plain value is replaced on OK, not an error', () => {
    const a = Area.create('vv', 3, 'flat', 5);
    a.settings = { weather: 5, vars: {} };
    const { errors, ok } = open(a);
    assert.deepEqual(errors, []);
    assert.deepEqual(shown().Weather.length, 4);
    ok();
    assert.deepEqual(a.settings.weather, { rain: 0, snow: 0, lightning: 0, wind: 0 });
    assert.deepEqual(a.settings.vars, []);
});

test('the things meta asked twice while the first answer is coming is asked of the engine once', { timeout: 5000 }, async () => {
    engine.reset();
    let answer;
    engine.routes.set('GET /api/things-meta', () => new Promise(r => (answer = r)));
    const t = Object.create(ThingsTool.prototype);
    const both = Promise.all([t.loadMeta(), t.loadMeta()]);
    await new Promise(r => setTimeout(r, 10));
    answer([{ kinds: [], template: { pvp: 3 } }]);
    const [a, b] = await both;
    assert.equal(a.template.pvp, 3);
    assert.equal(b, a);
    assert.deepEqual(
        engine.log.filter(l => l.includes('things-meta')),
        ['GET /api/things-meta'],
    );
    // (a failed answer is asked again next time)
    const u = Object.create(ThingsTool.prototype);
    engine.routes.set('GET /api/things-meta', () => [{ error: 'no' }, 500]);
    assert.deepEqual(await u.loadMeta(), { kinds: [], template: {} });
    engine.routes.set('GET /api/things-meta', () => [{ kinds: [], template: { pvp: 1 } }]);
    assert.equal((await u.loadMeta()).template.pvp, 1);
});
