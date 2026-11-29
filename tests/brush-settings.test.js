// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { BrushSettings, initBrushSettings, brushStorageKey, presetNameError } = await import('../js/brush-settings.js');
const $ = id => document.getElementById(id);
const tools = {
    raise: { label: 'Raise' },
    smooth: { label: 'Smooth' },
    paint: { label: 'Paint' },
    ramp: { label: 'Ramp' },
    pullRoad: { label: 'Pull' },
};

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
});

test('stored values are clamped to actual slider bounds and malformed data cannot affect other tools', () => {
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
    for (const text of ['{', 'null', '[]', '{"version":2}', '{"version":1,"tools":[]}']) {
        settings.load(text);
        assert.deepEqual(settings.get('raise'), { size: 6, strength: 0.5 });
    }
    assert.notEqual(brushStorageKey({ team: true, user: 'alice' }), brushStorageKey({ team: true, user: 'bob' }));
    assert.equal(brushStorageKey({ team: true, user: 'alice', viewing: 'bob' }), 'landscaper.brush.alice');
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
    const size = { value: 6, defaultValue: '6', min: '0.5', max: '50' },
        strength = { value: 0.5, defaultValue: '0.5', min: '0.05', max: '1' };
    let tool = 'raise',
        settings,
        name = 'Fine';
    const show = () => settings?.remember(tool);
    settings = initBrushSettings({ tools, tool: () => tool, size, strength, show, store, ask: async () => name });
    const switchTool = id => {
        settings.remember(tool);
        tool = id;
        settings.select();
    };
    return {
        settings,
        size,
        strength,
        show,
        switchTool,
        saved,
        writes,
        setName: value => {
            name = value;
        },
    };
}

test('slider/keyboard callbacks and programmatic values survive tool switches without storing startup defaults', () => {
    const f = fixture();
    f.settings.load({ team: true, user: 'alice' });
    f.switchTool('smooth');
    f.switchTool('raise');
    assert.equal(f.writes.length, 0);
    f.size.value = 12;
    f.strength.value = 0.3;
    f.show(); // direct slider callback
    f.size.value = +f.size.value + 1;
    f.show(); // existing keyboard path calls the same callback
    f.switchTool('smooth');
    assert.equal(f.size.value, 6);
    assert.equal(f.strength.value, 0.5);
    f.size.value = 4.125;
    f.strength.value = 0.8; // programmatic curve/selection settings without an input event
    f.switchTool('paint');
    f.switchTool('smooth');
    assert.equal(f.size.value, 4.125);
    assert.equal(f.strength.value, 0.8);
    f.switchTool('raise');
    assert.equal(f.size.value, 13);
    assert.equal(f.strength.value, 0.3);
    f.settings.load({ team: true, user: 'bob' });
    assert.equal(f.size.value, 6);
    assert.equal(f.strength.value, 0.5);
    f.size.value = 2;
    f.show();
    f.settings.load({ team: true, user: 'alice' });
    assert.equal(f.size.value, 13);
    assert.equal(f.strength.value, 0.3);
    assert.ok(f.saved.has('landscaper.brush.alice'));
    assert.ok(f.saved.has('landscaper.brush.bob'));
});

test('named preset controls save, load, overwrite and delete only the current tool preferences', async () => {
    const f = fixture();
    f.settings.load({ team: false, user: 'local' });
    f.size.value = 8;
    f.strength.value = 0.75;
    f.show();
    await $('brushPresetSave').onclick();
    assert.equal($('brushPreset').value, 'Fine');
    assert.equal($('brushPresetDelete').disabled, false);
    f.size.value = 3;
    f.show();
    $('brushPreset').value = 'Fine';
    $('brushPreset').onchange();
    assert.equal(f.size.value, 8);
    assert.equal(f.strength.value, 0.75);
    f.size.value = 9;
    f.show();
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
    assert.equal(f.size.value, 9); // Removing a preset leaves the current brush unchanged.
    const data = JSON.parse(f.saved.get('landscaper.brush.local'));
    assert.deepEqual(data.presets.raise, {});
});

test('blocked browser storage is nonfatal and settings still work in memory', () => {
    const f = fixture({ storageAvailable: false });
    f.settings.load({ team: false, user: 'local' });
    f.size.value = 11;
    f.show();
    assert.match($('brushPresetStatus').textContent, /storage is unavailable/);
    f.switchTool('paint');
    f.switchTool('raise');
    assert.equal(f.size.value, 11);
});

test('default brush settings retain six metres and support presets up to 50 metres', () => {
    const settings = new BrushSettings({ tools: ['raise'] });
    assert.equal(settings.get('raise').size, 6);
    settings.set('raise', { size: 50, strength: 1 });
    assert.equal(settings.get('raise').size, 50);
    settings.save('raise', 'Wide', { size: 51, strength: 1 });
    assert.equal(settings.preset('raise', 'Wide').size, 50);
});

test('geometry tools retain their explicit smaller limit without shrinking the terrain slider', () => {
    const f = fixture();
    f.settings.load({ team: false });
    f.size.value = 50;
    f.show();
    f.switchTool('ramp');
    assert.equal(f.size.max, '25');
    f.size.value = 50;
    f.show();
    f.switchTool('pullRoad');
    assert.equal(f.size.max, '25');
    f.switchTool('raise');
    assert.equal(f.size.max, '50');
    assert.equal(f.size.value, 50);
    f.switchTool('ramp');
    assert.equal(f.size.value, 25);
});

test('configured brush limits can lower but never exceed the hard radius cap', () => {
    const settings = new BrushSettings({
        tools: ['raise', 'ramp'],
        limits: { size: [0.5, 100], strength: [0.05, 1] },
    });
    assert.equal(settings.maxSize('raise'), 50);
    assert.equal(settings.maxSize('ramp'), 25);
    settings.set('raise', { size: 75, strength: 1 });
    assert.equal(settings.get('raise').size, 50);
    settings.save('raise', 'Wide', { size: 75, strength: 1 });
    assert.equal(settings.preset('raise', 'Wide').size, 50);
    const smaller = new BrushSettings({ tools: ['raise'], limits: { size: [0.5, 20], strength: [0.05, 1] } });
    assert.equal(smaller.maxSize('raise'), 20);
});
