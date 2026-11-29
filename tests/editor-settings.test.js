// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    EDITOR_DEFAULTS,
    EditorPreferences,
    cameraBounds,
    editorStorageKey,
    initEditorSettings,
    validateEditorSettings,
    writeSelectionDefaults,
} from '../js/editor-settings.js';

test('defaults retain map-relative far zoom and requested near and radius limits', () => {
    assert.deepEqual(cameraBounds(EDITOR_DEFAULTS, 320), { minDistance: 1, maxDistance: 1060, zoomSpeed: 1 });
    assert.equal(EDITOR_DEFAULTS.ceiling, 50);
    assert.deepEqual(cameraBounds({ ...EDITOR_DEFAULTS, near: 2, far: 400, wheel: 2 }, 320), {
        minDistance: 2,
        maxDistance: 400,
        zoomSpeed: 2,
    });
});
test('validation rejects nonfinite, inverted and out-of-range settings', () => {
    for (const patch of [
        { near: 0.5 },
        { near: 10, far: 5 },
        { far: 3001 },
        { wheel: NaN },
        { ceiling: 51 },
        { ceiling: 7.25 },
        { spacing: 0 },
        { nudge: 101 },
        { shape: 'triangle' },
        { match: 'other' },
        { operation: 'other' },
        { axis: 'other' },
        { snap: 'false' },
    ])
        assert.throws(() => validateEditorSettings({ ...EDITOR_DEFAULTS, ...patch }));
});
test('preferences persist independently for authenticated users, not the reviewed map owner', () => {
    const saved = new Map(),
        store = { get: k => saved.get(k) ?? null, set: (k, v) => (saved.set(k, v), true) };
    const p = new EditorPreferences(store);
    const alice = { team: true, user: 'alice', viewing: 'bob' },
        bob = { team: true, user: 'bob' };
    p.load(alice);
    assert.equal(saved.size, 0);
    p.save({ ...EDITOR_DEFAULTS, near: 2, shape: 'circle', snap: true });
    p.load(bob);
    assert.deepEqual(p.value, EDITOR_DEFAULTS);
    p.load(alice);
    assert.equal(p.value.near, 2);
    assert.equal(p.value.shape, 'circle');
    assert.equal(p.value.snap, true);
    p.save(EDITOR_DEFAULTS);
    assert.deepEqual(p.value, EDITOR_DEFAULTS);
    assert.equal(saved.has(editorStorageKey(bob)), false);
});
test('failed writes retain local preferences and malformed storage falls back safely', () => {
    const p = new EditorPreferences({ get: () => '{', set: () => false });
    p.load({ team: false });
    assert.match(p.message, /Invalid saved/);
    assert.equal(p.save({ ...EDITOR_DEFAULTS, wheel: 2 }), false);
    assert.equal(p.value.wheel, 2);
    assert.match(p.message, /storage is unavailable/);
});
test('selection default adapter updates the actual control value contract only', () => {
    const fields = Object.fromEntries(['shape', 'operation', 'match', 'axis', 'snap', 'spacing', 'nudge'].map(k => [k, {}]));
    const document = { revision: 12, map: { objects: [{ id: 1 }] } };
    const before = JSON.stringify(document);
    writeSelectionDefaults(fields, {
        ...EDITOR_DEFAULTS,
        shape: 'lasso',
        operation: 'subtract',
        match: 'enclosed',
        axis: 'east-west',
        snap: true,
        spacing: 2.5,
        nudge: 0.5,
    });
    assert.equal(fields.shape.value, 'lasso');
    assert.equal(fields.operation.value, 'subtract');
    assert.equal(fields.match.value, 'enclosed');
    assert.equal(fields.axis.value, 'east-west');
    assert.equal(fields.snap.checked, true);
    assert.equal(fields.spacing.value, '2.5');
    assert.equal(fields.nudge.value, '0.5');
    assert.equal(JSON.stringify(document), before);
});

test('dialog is local, preserves previews, reuses Help and presets, and resets only on Apply', () => {
    const elements = new Map();
    const get = id => {
        if (!elements.has(id))
            elements.set(id, {
                value: '',
                checked: false,
                textContent: '',
                open: false,
                focused: false,
                showModal() {
                    this.open = true;
                },
                close() {
                    this.open = false;
                },
                focus() {
                    this.focused = true;
                },
            });
        return elements.get(id);
    };
    const previousDocument = globalThis.document;
    globalThis.document = { getElementById: get };
    try {
        const area = { sizeX: 320, sizeY: 320, objects: [{ id: 1 }] },
            shared = { revision: 27, readOnly: true, commands: [] },
            before = JSON.stringify({ area, shared }),
            saved = new Map(),
            store = { get: k => saved.get(k) ?? null, set: (k, v) => (saved.set(k, v), true) };
        let brushValue = { size: 12, strength: 0.8 },
            ceiling,
            camera,
            selected,
            help = 0,
            preview = false;
        const settings = initEditorSettings({
            view: {
                area,
                camera: { position: { distanceTo: () => 20 } },
                controls: { target: {} },
                setEditorCamera: p => {
                    camera = p;
                },
            },
            brush: {
                current: () => ({ ...brushValue }),
                maxSize: v => Math.min(v, 25),
                setCeiling: v => {
                    ceiling = v;
                },
                setCurrent: v => {
                    brushValue = v;
                },
                saved: () => true,
            },
            keys: {
                show: () => {
                    help++;
                },
            },
            store,
            busy: () => false,
        });
        settings.load({ team: true, user: 'alice', viewing: 'bob' });
        settings.attachSelection({
            busy: () => preview,
            apply: p => {
                selected = p;
            },
        });
        assert.equal(ceiling, 50);
        assert.equal(camera.near, 1);
        get('btnEditorSettings').onclick();
        assert.equal(saved.size, 0);
        assert.equal(get('editorBrushRadius').max, '25');
        get('editorBrushRadius').value = '40';
        get('editorSettingsApply').onclick();
        assert.match(get('editorSettingsStatus').textContent, /25/);
        assert.equal(saved.size, 0);
        assert.equal(brushValue.size, 12);
        get('editorBrushRadius').value = '12';
        get('editorPref-ceiling').value = '20';
        get('editorPref-ceiling').oninput();
        assert.equal(get('editorBrushRadius').max, '20');
        get('editorPref-ceiling').value = '50';
        get('editorPref-ceiling').oninput();
        get('editorPref-shape').value = 'circle';
        get('editorPref-axis').value = 'east-west';
        get('editorPref-near').value = '2';
        preview = true;
        get('editorSettingsApply').onclick();
        assert.match(get('editorSettingsStatus').textContent, /active editing preview/);
        assert.equal(saved.size, 0);
        assert.equal(selected.shape, 'lines');
        assert.equal(camera.near, 1);
        preview = false;
        get('editorSettingsApply').onclick();
        assert.equal(selected.shape, 'circle');
        assert.equal(selected.axis, 'east-west');
        assert.equal(camera.near, 2);
        assert.equal(brushValue.size, 12);
        get('editorPref-far').value = '10';
        get('editorSettingsApply').onclick();
        assert.match(get('editorSettingsStatus').textContent, /zoom into range/);
        assert.equal(camera.far, null);
        get('editorSettingsReset').onclick();
        assert.equal(camera.near, 2);
        get('editorSettingsApply').onclick();
        assert.equal(camera.near, 1);
        assert.equal(selected.shape, 'lines');
        assert.deepEqual(brushValue, { size: 6, strength: 0.5 });
        get('editorSettingsKeys').onclick();
        assert.equal(help, 1);
        assert.equal(get('editorSettingsDialog').open, false);
        get('btnEditorSettings').onclick();
        get('editorSettingsPresets').onclick();
        assert.equal(get('brushPreset').focused, true);
        assert.equal(JSON.stringify({ area, shared }), before);
        assert.deepEqual([...saved.keys()], ['landscaper.editor.alice']);
    } finally {
        globalThis.document = previousDocument;
    }
});
