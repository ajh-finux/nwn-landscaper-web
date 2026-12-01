// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Keybindings, ACTIONS, bindings, normalize, eventChord, refreshBindingHints, bindingStorageKey } = await import(
    '../js/keybindings.js'
);
const event = (key, more = {}) => ({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: { closest: () => null },
    ...more,
});

test('defaults resolve Select V, modifier aliases and contextual actions without stealing paste', () => {
    const b = new Keybindings();
    assert.equal(b.match(event('v'), 'editor', true).tool, 'select');
    assert.equal(b.match(event('v', { ctrlKey: true }), 'editor', true), null);
    assert.equal(b.match(event('v', { metaKey: true }), 'editor', true), null);
    assert.equal(b.match(event('V', { shiftKey: true }), 'editor'), null);
    assert.equal(b.match(event('V'), 'editor').tool, 'select');
    assert.equal(b.match(event('z', { metaKey: true }), 'editor').id, 'undo');
    assert.equal(b.match(event('Z', { ctrlKey: true, shiftKey: true }), 'editor').id, 'redo');
    assert.equal(b.match(event('g'), 'place', true), null);
    assert.equal(b.match(event('g'), 'place', false).id, 'place.move');
    assert.equal(b.match(event('n'), 'editor', true), null);
    assert.equal(b.match(event('w'), 'editor', true).id, 'walk');
    assert.equal(b.match(event('F1'), 'fixed').id, 'help');
    assert.equal(b.is('reload', event('r', { ctrlKey: true })), true);
    assert.equal(b.is('reload', event('F5')), true);
    assert.equal(b.is('reload', event('r', { ctrlKey: true, shiftKey: true })), true);
    assert.equal(b.is('reload', event('F5', { shiftKey: true })), true);
    assert.equal(b.is('reload', event('F5', { ctrlKey: true })), true);
});

test('custom Select key dispatches its action in shared mode and restore defaults restores V', () => {
    const b = new Keybindings();
    b.apply({ 'tool.select': ['j'] });
    assert.equal(b.match(event('j'), 'editor', true).tool, 'select');
    assert.equal(b.match(event('v'), 'editor', true), null);
    assert.equal(b.match(event('j', { ctrlKey: true }), 'editor', true), null);
    b.reset();
    assert.equal(b.match(event('v'), 'editor', true).tool, 'select');
    assert.equal(b.match(event('j'), 'editor', true), null);
});

test('text fields, dialogs, contenteditable and IME bypass editor dispatch', () => {
    const b = new Keybindings();
    for (const key of ['v', 'c', 'x', 'z', 'ArrowLeft'])
        for (const ctrlKey of [false, true]) {
            assert.equal(b.match(event(key, { ctrlKey, target: { closest: () => ({}) } }), 'editor', true), null);
        }
    assert.equal(b.match(event('v', { isComposing: true }), 'editor'), null);
    assert.equal(b.is('selection.delete', event('Delete', { ctrlKey: true })), false);
});

test('normalisation handles key case, modifier order and shifted punctuation', () => {
    assert.equal(normalize('Shift+Cmd+Z'), 'Ctrl+Shift+z');
    assert.equal(normalize('+'), 'Shift+=');
    assert.equal(normalize('Ctrl++'), 'Ctrl+Shift+=');
    assert.equal(normalize('Comma'), ',');
    assert.equal(eventChord(event('+', { shiftKey: true })), 'Shift+=');
    assert.equal(eventChord(event('{', { shiftKey: true })), 'Shift+[');
    assert.equal(new Keybindings().match(event('+', { shiftKey: true })).id, 'camera.in');
    assert.throws(() => normalize('Ctrl+Ctrl+z'));
    assert.throws(() => normalize('Ctrl+MadeUp'));
    assert.throws(() => normalize('__proto__+b'));
    assert.throws(() => normalize('toString+b'));
});

test('conflicts and reserved browser, clipboard, help and reload shortcuts are rejected atomically', () => {
    const b = new Keybindings(),
        before = b.serialize();
    assert.throws(() => b.apply({ 'tool.select': ['1'] }), /conflicts/);
    assert.throws(() => b.apply({ 'tool.select': ['b'] }), /conflicts/);
    assert.equal(b.match(event('b'), 'editor').tool, 'light');
    assert.throws(() => b.apply({ 'tool.select': ['Escape'] }), /conflicts/);
    for (const key of [
        'Ctrl+c',
        'Cmd+v',
        'Ctrl+Shift+x',
        'Ctrl+w',
        'Ctrl+Shift+t',
        'Ctrl+n',
        'Ctrl+l',
        'Tab',
        'Ctrl+Tab',
        'Alt+F4',
        'Alt+ArrowLeft',
        'F1',
        'F5',
        'Ctrl+r',
    ]) {
        assert.throws(() => b.apply({ 'tool.select': [key] }), /Reserved/, key);
    }
    assert.throws(() => b.apply({ help: ['b'] }), /Invalid binding/);
    assert.equal(b.serialize(), before);
    b.apply({ 'tool.select': [] });
    assert.equal(b.label('tool.select'), 'Unbound');
});

test('stored preferences validate all data and fall back to defaults without executing anything', () => {
    const b = new Keybindings();
    b.apply({ 'tool.select': ['j'] });
    const copy = new Keybindings();
    assert.equal(copy.load(b.serialize()), true);
    assert.equal(copy.match(event('j'), 'editor', true).tool, 'select');
    for (const text of [
        '{',
        'null',
        '[]',
        '{"version":2,"bindings":{}}',
        '{"version":1,"bindings":{"tool.select":["Ctrl+v"]}}',
        '{"version":1,"bindings":{"tool.select":[12]}}',
        '{"version":1,"bindings":{"unknown":["b"]}}',
    ]) {
        assert.equal(copy.load(text), false);
        assert.equal(copy.match(event('v'), 'editor', true).tool, 'select');
    }
    assert.notEqual(bindingStorageKey({ team: true, user: 'alice' }), bindingStorageKey({ team: true, user: 'bob' }));
    assert.equal(bindingStorageKey({ team: true, user: 'alice', viewing: 'bob' }), 'landscaper.keys.alice');
});

test('live hints and context bindings use the same registry values', t => {
    const previous = bindings.serialize();
    t.after(() => bindings.load(previous));
    const hint = { textContent: '' },
        tool = { querySelector: () => hint },
        node = { querySelector: () => null };
    const root = {
        querySelectorAll: q => (q === '[data-tool="select"]:not([data-tool-group])' ? [tool] : []),
        getElementById: id => (id === 'paintCurveAddNode' ? node : null),
    };
    bindings.apply({ 'tool.select': ['j'], 'curve.add': ['Ctrl+j'] });
    refreshBindingHints(root);
    assert.match(tool.title, /J|j/);
    assert.equal(hint.textContent, 'j');
    assert.match(node.title, /Ctrl\/Cmd\+j/);
    assert.equal(bindings.is('curve.add', event('j', { ctrlKey: true })), true);
    assert.equal(bindings.is('curve.add', event('j')), false);
    assert.equal(
        ACTIONS.filter(a => a.context === 'editor').every(
            a =>
                a.tool ||
                a.camera ||
                ['undo', 'redo', 'picker', 'brush.smaller', 'brush.larger', 'walk', 'sky', 'markers', 'frame', 'new', 'open'].includes(
                    a.id,
                ),
        ),
        true,
    );
});

test('configured Ctrl selection commands work in Things while unrelated modifiers stay native', async t => {
    const { ThingsTool } = await import('../js/things.js');
    const previous = bindings.serialize();
    t.after(() => bindings.load(previous));
    bindings.apply({ 'selection.left': ['Ctrl+j'] });
    const { Area } = await import('../js/area.js');
    const area = Area.create('keys', 3, 'flat');
    const item = { id: 7, kind: 'waypoint', x: 5, y: 5, bearing: 0 };
    area.things = [item];
    area.nextThingId = 8;
    let changes = 0;
    const tool = {
        transformer: { active: false },
        selected: () => item,
        selectedKey: null,
        draft: null,
        area: () => area,
        changed: () => changes++,
    };
    assert.equal(ThingsTool.prototype.key.call(tool, event('j', { ctrlKey: true })), true);
    assert.ok(item.bearing > 0);
    assert.equal(changes, 1);
    assert.equal(area.undoStack.length, 1);
    assert.equal(ThingsTool.prototype.key.call(tool, event('j')), false);
    assert.equal(ThingsTool.prototype.key.call(tool, event('v', { ctrlKey: true })), false);
    assert.equal(changes, 1);
    assert.equal(area.undoStack.length, 1);
    assert.equal(area.undo(), true);
    assert.equal(area.things[0].bearing, 0);
});
