// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Each tool's remembered brush size and strength, and the named presets (brush-settings.js). Tests written by ajh-finux for his
// fork, fitted to this editor's 0.5–50 m slider.

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';

const { BrushSettings, initBrushSettings, brushStorageKey, presetNameError, wheelSize } = await import('../js/brush-settings.js');
const $ = id => document.getElementById(id);
const tools = { raise: { label: 'Raise' }, smooth: { label: 'Smooth' }, paint: { label: 'Paint' } };

test('each tool keeps independent size and strength; defaults stay untouched and presets are tool-local', () => {
    const settings = new BrushSettings({ tools: Object.keys(tools) });
    assert.deepEqual(settings.get('raise'), { size: 6, strength: 0.5 });
    assert.equal(settings.set('raise', { size: 6, strength: 0.5 }), false);
    assert.deepEqual(JSON.parse(settings.serialize()).tools, {});
    settings.set('raise', { size: 12, strength: 0.8 });
    assert.deepEqual(settings.get('smooth'), { size: 6, strength: 0.5 });
    settings.save('raise', 'Fine', { size: 1, strength: 0.2 });
    settings.save('paint', 'Fine', { size: 3, strength: 0.9 });
    assert.deepEqual(settings.preset('raise', 'Fine'), { size: 1, strength: 0.2 });
    assert.deepEqual(settings.preset('paint', 'Fine'), { size: 3, strength: 0.9 });
    assert.equal(settings.remove('paint', 'Fine'), true);
    assert.deepEqual(settings.names('raise'), ['Fine']);
    const restored = new BrushSettings({ tools: [...Object.keys(tools), 'new-tool'] });
    assert.equal(restored.load(settings.serialize()), true);
    assert.deepEqual(restored.get('raise'), { size: 12, strength: 0.8 });
    assert.deepEqual(restored.get('new-tool'), { size: 6, strength: 0.5 });
    assert.throws(() => settings.save('raise', ' ', { size: 1, strength: 1 }));
    assert.ok(presetNameError('a'.repeat(41)));
    assert.ok(presetNameError('tab\there'));
});

test('stored values are clamped to the slider bounds and malformed data cannot affect other tools', () => {
    const settings = new BrushSettings({ tools: Object.keys(tools), limits: { size: [1, 20], strength: [0.1, 0.9] } });
    settings.load(
        JSON.stringify({
            version: 1,
            tools: { raise: { size: 100, strength: -1 }, smooth: { size: 'wrong', strength: 0.6 }, unknown: { size: 2 } },
            presets: { paint: { Wide: { size: 999, strength: 5 } } },
        }),
    );
    assert.deepEqual(settings.get('raise'), { size: 20, strength: 0.1 });
    assert.deepEqual(settings.get('smooth'), { size: 6, strength: 0.6 });
    assert.deepEqual(settings.preset('paint', 'Wide'), { size: 20, strength: 0.9 });
    assert.equal(settings.values.has('unknown'), false);
    for (const text of ['{', 'null', '[]', '{"version":2}']) {
        assert.equal(settings.load(text), false, text);
        assert.deepEqual(settings.get('raise'), { size: 6, strength: 0.5 });
    }
    assert.equal(settings.load('{"version":1,"tools":[]}'), true); // (nothing in it, nothing wrong with it)
    assert.deepEqual(settings.get('raise'), { size: 6, strength: 0.5 });
    assert.equal(settings.load(null), true);
    assert.notEqual(brushStorageKey({ team: true, user: 'alice' }), brushStorageKey({ team: true, user: 'bob' }));
    assert.equal(brushStorageKey({ team: true, user: 'alice', viewing: 'bob' }), 'landscaper.brush.alice');
    assert.equal(brushStorageKey({ team: false, user: 'local' }), 'landscaper.brush.local');
});

function fixture({ storageAvailable = true } = {}) {
    const saved = new Map(),
        writes = [];
    const store = {
        get: key => saved.get(key) ?? null,
        set: (key, value) => {
            writes.push(key);
            if (storageAvailable) saved.set(key, value);
            return storageAvailable;
        },
    };
    const size = { value: 6, defaultValue: '6', min: '1', max: '50' },
        strength = { value: 0.5, defaultValue: '0.5', min: '0.05', max: '1' };
    let tool = 'raise',
        settings,
        name = 'Fine';
    const show = () => {};
    settings = initBrushSettings({ tools, tool: () => tool, size, strength, show, store, ask: async () => name });
    // What app.js's selectTool does around the change.
    const switchTool = id => {
        settings.remember(tool);
        tool = id;
        settings.select();
    };
    return { settings, size, strength, switchTool, saved, writes };
}

test('each tool comes back with its own size and strength, and startup defaults are never written', () => {
    const f = fixture();
    f.settings.load({ team: true, user: 'alice' });
    f.switchTool('smooth');
    f.switchTool('raise');
    assert.equal(f.writes.length, 0);
    f.size.value = 12;
    f.strength.value = 0.3;
    f.settings.remember('raise'); // a slider let go
    f.switchTool('smooth');
    assert.equal(f.size.value, 6);
    assert.equal(f.strength.value, 0.5);
    f.size.value = 4.5;
    f.strength.value = 0.8;
    f.switchTool('paint');
    f.switchTool('smooth');
    assert.equal(f.size.value, 4.5);
    assert.equal(f.strength.value, 0.8);
    f.switchTool('raise');
    assert.equal(f.size.value, 12);
    assert.equal(f.strength.value, 0.3);
});

test('another person on the same browser has their own settings', () => {
    const f = fixture();
    f.settings.load({ team: true, user: 'alice' });
    f.size.value = 13;
    f.strength.value = 0.3;
    f.settings.load({ team: true, user: 'bob' });
    assert.equal(f.size.value, 6);
    assert.equal(f.strength.value, 0.5);
    f.size.value = 2;
    f.settings.load({ team: true, user: 'alice' });
    assert.equal(f.size.value, 13);
    assert.equal(f.strength.value, 0.3);
    assert.ok(f.saved.has('landscaper.brush.alice'));
    assert.ok(f.saved.has('landscaper.brush.bob'));
});

test('settings saved in an earlier page come back, and bad saved text is ignored with a note', () => {
    const f = fixture();
    f.saved.set('landscaper.brush.local', JSON.stringify({ version: 1, tools: { raise: { size: 9, strength: 0.7 } }, presets: {} }));
    f.settings.load({ team: false, user: 'local' });
    assert.equal(f.size.value, 9);
    assert.equal(f.strength.value, 0.7);
    const g = fixture();
    g.saved.set('landscaper.brush.local', '{not json');
    g.settings.load({ team: false, user: 'local' });
    assert.equal(g.size.value, 6);
    assert.match($('brushPresetStatus').textContent, /ignored/);
});

test('named preset controls save, load, overwrite and delete only the current tool preferences', async () => {
    const f = fixture();
    f.settings.load({ team: false, user: 'local' });
    f.size.value = 8;
    f.strength.value = 0.75;
    await $('brushPresetSave').onclick();
    assert.equal($('brushPreset').value, 'Fine');
    assert.equal($('brushPresetDelete').disabled, false);
    f.size.value = 3;
    $('brushPreset').value = 'Fine';
    $('brushPreset').onchange();
    assert.equal(f.size.value, 8);
    assert.equal(f.strength.value, 0.75);
    f.size.value = 9;
    await $('brushPresetSave').onclick();
    f.switchTool('paint');
    assert.equal(
        $('brushPreset').children.some(option => option.value === 'Fine'),
        false,
    );
    f.switchTool('raise');
    $('brushPreset').value = 'Fine';
    $('brushPreset').onchange();
    assert.equal(f.size.value, 9);
    $('brushPresetDelete').onclick();
    assert.equal($('brushPresetDelete').disabled, true);
    assert.equal(f.size.value, 9); // Removing a preset leaves the current brush as it is.
    const data = JSON.parse(f.saved.get('landscaper.brush.local'));
    assert.deepEqual(data.presets.raise, {});
});

test('blocked browser storage is nonfatal and settings still work in memory', () => {
    const f = fixture({ storageAvailable: false });
    f.settings.load({ team: false, user: 'local' });
    f.size.value = 11;
    f.settings.remember('raise');
    assert.match($('brushPresetStatus').textContent, /storage is unavailable/);
    f.switchTool('paint');
    f.switchTool('raise');
    assert.equal(f.size.value, 11);
});

test('the brush goes to 50 metres and no further', () => {
    const settings = new BrushSettings({ tools: ['raise'] });
    settings.set('raise', { size: 50, strength: 1 });
    assert.equal(settings.get('raise').size, 50);
    settings.save('raise', 'Wide', { size: 51, strength: 1 });
    assert.equal(settings.preset('raise', 'Wide').size, 50);
});

test('Alt+wheel sizes the brush a tenth a notch, a trackpad by its deltas added up, within the slider', () => {
    // (up the wheel is a negative deltaY: larger)
    assert.deepEqual(wheelSize(6, -100), { size: 6.5, rest: 0 });
    assert.deepEqual(wheelSize(20, 100), { size: 18, rest: 0 });
    assert.deepEqual(wheelSize(6, -3, 1), { size: 6.5, rest: 20 });
    const a = wheelSize(6, -60);
    assert.deepEqual(a, { size: 6, rest: 60 });
    assert.deepEqual(wheelSize(a.size, -60, 0, a.rest), { size: 6.5, rest: 20 });
    assert.equal(wheelSize(49.5, -300).size, 50);
    assert.equal(wheelSize(0.5, 300).size, 0.5);
});

test('a Scatter preset keeps the Scatter panel and brings it back; one saved before keeps working and leaves the panel', async () => {
    const clean = v => (v && typeof v === 'object' && Array.isArray(v.mix) ? { mix: v.mix, density: v.density } : null);
    // A preset saved before presets kept a panel.
    const old = JSON.stringify({ version: 1, tools: {}, presets: { scatter: { Wide: { size: 30, strength: 0.5 } } } });
    const saved = new Map([['landscaper.brush.local', old]]);
    const store = {
        get: key => saved.get(key) ?? null,
        set: (key, value) => {
            saved.set(key, value);
            return true;
        },
    };
    const size = { value: 6, defaultValue: '6', min: '0.5', max: '50' },
        strength = { value: 0.5, defaultValue: '0.5', min: '0.05', max: '1' };
    let panel = { mix: [['tree_a', 5]], density: 12 };
    const applied = [],
        dialogs = [];
    const settings = initBrushSettings({
        tools: { scatter: { label: 'Scatter' }, raise: { label: 'Raise' } },
        tool: () => 'scatter',
        size,
        strength,
        show: () => {},
        store,
        ask: async q => {
            dialogs.push(q.text);
            return 'Ferns';
        },
        panels: { scatter: { clean, read: () => panel, apply: p => applied.push(p), says: 'the Scatter panel' } },
    });
    settings.load({ team: false, user: 'local' });
    $('brushPreset').value = 'Wide';
    $('brushPreset').onchange();
    assert.equal(size.value, 30);
    assert.deepEqual(applied, [], 'an old preset leaves the panel as it is');

    panel = {
        mix: [
            ['fern_a', 10],
            ['fern_b', 20],
        ],
        density: 0.2,
    };
    size.value = 45.5;
    await $('brushPresetSave').onclick();
    assert.match(dialogs[0], /and the Scatter panel/);
    // (a later page, from what was stored)
    const back = new BrushSettings({ tools: ['scatter', 'raise'], panels: { scatter: clean } });
    assert.equal(back.load(saved.get('landscaper.brush.local')), true);
    assert.deepEqual(back.preset('scatter', 'Ferns'), { size: 45.5, strength: 0.5, panel });
    assert.deepEqual(back.preset('scatter', 'Wide'), { size: 30, strength: 0.5 });
    panel = { mix: [], density: 12 };
    $('brushPreset').value = 'Ferns';
    $('brushPreset').onchange();
    assert.equal(size.value, 45.5);
    assert.deepEqual(applied, [
        {
            mix: [
                ['fern_a', 10],
                ['fern_b', 20],
            ],
            density: 0.2,
        },
    ]);
    // (a tool without a panel keeps none, whatever it is given)
    back.save('raise', 'Fine', { size: 2, strength: 1, panel: { mix: [] } });
    assert.deepEqual(back.preset('raise', 'Fine'), { size: 2, strength: 1 });
});
