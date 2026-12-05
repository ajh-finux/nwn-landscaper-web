// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Which keys the shortcuts leave to the focused element (keys.js): a tool's letter still works after a click on a slider, a
// radio button or a tick box (Sky & fog's), and never while typing. Then the registry of shortcuts: how a key is written and
// read from an event, the clashes it refuses, and a person's saved keys (some tests after ajh-finux's for his fork).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';

const { keyBelongsTo, ACTIONS, Keymap, eventChord, keyLabel, keysStorageKey, normalize } = await import('../js/keys.js');
const { hintTitle } = await import('../js/keysui.js');

/** A focused element: `tag` with input `type`, inside a container that `inside` names ('dialog', 'textarea'...) or none. */
function focused(tag, type, inside = null) {
    return {
        tagName: tag.toUpperCase(),
        type,
        closest: sel => (inside && sel.split(',').some(s => s.trim().startsWith(inside)) ? {} : null),
    };
}
const key = k => ({ key: k });

test("a tool's letter is a shortcut after a click on a slider, a radio button, a tick box, a colour or a button", () => {
    for (const t of [focused('input', 'range'), focused('input', 'radio'), focused('input', 'checkbox'), focused('input', 'color')]) {
        assert.equal(keyBelongsTo(t, key('b')), false, t.type);
        assert.equal(keyBelongsTo(t, key('a')), false, t.type);
    }
    assert.equal(keyBelongsTo(focused('button', 'button'), key('b')), false);
    assert.equal(keyBelongsTo({ tagName: 'BODY' }, key('b')), false);
});

test('a slider, a radio button and a tick box keep their own keys', () => {
    for (const k of ['ArrowLeft', 'ArrowUp', 'Home', 'End', 'PageUp', ' ', 'Enter', 'Escape']) {
        assert.equal(keyBelongsTo(focused('input', 'range'), key(k)), true, k);
        assert.equal(keyBelongsTo(focused('input', 'radio'), key(k)), true, k);
    }
    assert.equal(keyBelongsTo(focused('input', 'checkbox'), key(' ')), true);
});

test('a text or number box, a list, a text area, an editor and a dialog keep every key', () => {
    for (const type of ['text', 'number', 'search', 'email', 'password', '']) {
        assert.equal(keyBelongsTo(focused('input', type), key('b')), true, type);
        assert.equal(keyBelongsTo(focused('input', type), key('ArrowLeft')), true, type);
    }
    assert.equal(keyBelongsTo(focused('select', undefined, 'select'), key('a')), true);
    assert.equal(keyBelongsTo(focused('textarea', undefined, 'textarea'), key('a')), true);
    assert.equal(keyBelongsTo(focused('div', undefined, '[contenteditable]'), key('a')), true);
    // (A tick box in a dialog: the dialog's.)
    assert.equal(keyBelongsTo(focused('input', 'checkbox', 'dialog'), key('b')), true);
});

/** A key event: `key` as the browser names it, with the modifiers `mods` holds ('ctrl', 'shift', 'alt', 'meta'). */
const press = (k, ...mods) => ({
    key: k,
    ctrlKey: mods.includes('ctrl'),
    shiftKey: mods.includes('shift'),
    altKey: mods.includes('alt'),
    metaKey: mods.includes('meta'),
});

test('every default key is valid, and no two clash where both work', () => {
    const map = new Keymap();
    assert.equal(map.problem({}), undefined);
    assert.deepEqual(map.changes(), {});
    assert.equal(new Set(ACTIONS.map(a => a.id)).size, ACTIONS.length);
});

test('keys are written case-blind with short names, and read back the same from a key event', () => {
    assert.equal(normalize('ctrl+shift+Z'), 'Ctrl+Shift+z');
    assert.equal(normalize('Cmd+Y'), 'Ctrl+y');
    assert.equal(normalize('G'), 'g');
    assert.equal(normalize('left'), 'ArrowLeft');
    assert.equal(normalize('Esc'), 'Escape');
    assert.equal(normalize('+'), '+');
    assert.equal(normalize('Ctrl++'), 'Ctrl++');
    assert.equal(normalize('Comma'), ',');
    assert.equal(normalize('space'), 'Space');
    for (const bad of ['', 'Hyper+a', 'Ctrl+', 'Ctrl+Alt+x', 'Shift+=', 'Banana', 'Ctrl+Ctrl+a'])
        assert.throws(() => normalize(bad), /./, bad);
    assert.equal(eventChord(press('Z', 'ctrl', 'shift')), 'Ctrl+Shift+z');
    // (⌘ on a Mac is Ctrl; Caps Lock alone gives a capital without Shift)
    assert.equal(eventChord(press('z', 'meta')), 'Ctrl+z');
    assert.equal(eventChord(press('G')), 'g');
    // A symbol is the character typed: + is Shift+= on one keyboard and a key of its own on another; AltGr's [ is [.
    assert.equal(eventChord(press('+', 'shift')), '+');
    assert.equal(eventChord(press('[', 'ctrl', 'alt')), '[');
    assert.equal(eventChord(press('ArrowLeft', 'shift')), 'Shift+ArrowLeft');
    assert.equal(eventChord(press('Shift', 'shift')), null);
    assert.equal(eventChord({ ...press('a'), isComposing: true }), null);
    assert.equal(keyLabel('Ctrl+Shift+z'), 'Ctrl+Shift+Z');
    assert.equal(keyLabel('Shift+ArrowLeft'), 'Shift+Left');
    assert.equal(keyLabel(','), 'Comma');
    assert.equal(keyLabel('Ctrl++'), 'Ctrl++');
    for (const k of ['Ctrl+Shift+z', 'Shift+ArrowLeft', ',', '+', 'Ctrl++', 'F2']) assert.equal(normalize(keyLabel(k)), k, k);
});

test('an action matches its keys in its own scope, and a rebound key moves with it', () => {
    const map = new Keymap();
    assert.equal(map.match(press('1'), 'editor').id, 'tool.raise');
    assert.equal(map.match(press('z', 'ctrl'), 'editor').id, 'undo');
    assert.equal(map.match(press('Z', 'ctrl', 'shift'), 'editor').id, 'redo');
    assert.equal(map.match(press('1', 'ctrl'), 'editor'), null);
    // G draws over the map and moves a selected object: each scope has its own.
    assert.equal(map.match(press('g'), 'editor').id, 'tool.draw');
    assert.equal(map.match(press('g'), 'selected').id, 'selected.move');
    assert.equal(map.match(press('ArrowUp', 'shift'), 'camera').id, 'camera.orbit.forward');
    map.set({ 'tool.raise': ['F2'], 'tool.lower': ['1'] });
    assert.equal(map.match(press('F2'), 'editor').id, 'tool.raise');
    assert.equal(map.match(press('1'), 'editor').id, 'tool.lower');
    assert.equal(map.label('tool.raise'), 'F2');
    map.set({ frame: [] });
    assert.equal(map.label('frame'), 'no key');
    assert.equal(map.match(press('f'), 'editor'), null);
    map.reset();
    assert.equal(map.match(press('1'), 'editor').id, 'tool.raise');
});

test('a clash, a fixed key or a browser key is refused with a line that says which, and changes nothing', () => {
    const map = new Keymap();
    assert.match(map.problem({ 'tool.raise': ['2'] }), /^2 is already Lower; give Raise another key/);
    // (a selected object's keys win over the tools', but the camera's are read first, so they clash with both)
    assert.equal(map.problem({ 'selected.move': ['1'] }), undefined);
    assert.match(map.problem({ 'camera.top': ['q'] }), /Q is already Turn it 15° left/);
    assert.match(map.problem({ 'selected.move': ['q'] }), /Q is already Turn it 15° left/);
    assert.match(map.problem({ frame: ['Escape'] }), /Escape can't be Frame the area/);
    assert.match(map.problem({ frame: ['F1'] }), /F1 opens this list/);
    assert.match(map.problem({ frame: ['Ctrl+w'] }), /the browser keeps it/);
    assert.match(map.problem({ frame: ['Ctrl+r'] }), /reloads/);
    assert.match(map.problem({ frame: ['Delete'] }), /Draw and Fill a shape use it/);
    assert.match(map.problem({ frame: ['x', 'x'] }), /the same key twice/);
    assert.match(map.problem({ frame: ['a', 'b', 'c', 'd', 'e'] }), /at most 4/);
    assert.match(map.problem({ frame: ['Nope'] }), /no key is called Nope/);
    assert.throws(() => map.set({ 'tool.raise': ['2'] }));
    assert.equal(map.label('tool.raise'), '1');
    // Two keys swapped at once are no clash.
    assert.equal(map.problem({ 'tool.raise': ['2'], 'tool.lower': ['1'] }), undefined);
});

test("a person's keys are saved as their changes, per person, and a stale change falls back to its default", () => {
    const map = new Keymap();
    map.set({ 'tool.raise': ['F2'], redo: ['Ctrl+y'] });
    const text = map.serialize();
    assert.deepEqual(JSON.parse(text), { version: 1, keys: { 'tool.raise': ['F2'], redo: ['Ctrl+y'] } });
    const other = new Keymap();
    assert.equal(other.load(text), 0);
    assert.equal(other.label('tool.raise'), 'F2');
    assert.equal(other.label('redo'), 'Ctrl+Y');
    // An action since removed, and a key a default now holds: those two are left out, the rest kept.
    const stale = JSON.stringify({ version: 1, keys: { gone: ['x'], 'tool.raise': ['2'], frame: ['F3'] } });
    assert.equal(other.load(stale), 2);
    assert.equal(other.label('tool.raise'), '1');
    assert.equal(other.label('frame'), 'F3');
    for (const bad of ['{', 'null', '[]', '{"version":2,"keys":{}}', '{"version":1,"keys":[]}']) {
        assert.equal(other.load(bad), -1, bad);
        assert.deepEqual(other.changes(), {});
    }
    assert.equal(other.load(null), 0);
    assert.notEqual(keysStorageKey({ team: true, user: 'alice' }), keysStorageKey({ team: true, user: 'bob' }));
    assert.equal(keysStorageKey({ team: true, user: 'alice', viewing: 'bob' }), 'landscaper.keys.alice');
    assert.equal(keysStorageKey({ team: false }), 'landscaper.keys.local');
});

test("a button's title names the key in use where it named the default one", () => {
    assert.equal(hintTitle('New area (N)', 'N', 'F2'), 'New area (F2)');
    assert.equal(hintTitle('Pick from the ground (I, or Alt-click)', 'I', 'P'), 'Pick from the ground (P, or Alt-click)');
    assert.equal(hintTitle('Redo (Ctrl+Y)', 'Ctrl+Y', 'Ctrl+Y, Ctrl+Shift+Z'), 'Redo (Ctrl+Y, Ctrl+Shift+Z)');
    assert.equal(hintTitle('Underlay', 'U', 'U'), 'Underlay (U)');
});
