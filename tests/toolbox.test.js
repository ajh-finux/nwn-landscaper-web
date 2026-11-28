// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { createToolbox } = await import('../js/toolbox.js');
const { Keybindings } = await import('../js/keybindings.js');
const { TOOLS } = await import('../js/tools.js');

test('Elevation keeps actual tools, configurable shortcuts and last-used mode while freeing root slots', t => {
    const handlers = {};
    t.mock.method(document, 'addEventListener', (type, fn) => {
        handlers[type] = fn;
    });
    const make = document.createElement;
    t.mock.method(document, 'createElement', tag => {
        const node = make(tag),
            classes = new Set();
        node.attributes = {};
        node.setAttribute = (key, value) => {
            node.attributes[key] = value;
        };
        node.classList = { toggle: (key, on) => (on ? classes.add(key) : classes.delete(key)), contains: key => classes.has(key) };
        return node;
    });
    const root = document.createElement('div'),
        panels = document.createElement('div'),
        bindings = new Keybindings();
    let selected = 'raise';
    const select = id => {
        selected = id;
        toolbox.sync(id);
    };
    const toolbox = createToolbox({
        root,
        panels,
        tools: TOOLS,
        bindings,
        setIcon: (e, id) => {
            e.dataset.icon = id;
        },
        select,
    });
    toolbox.sync(selected);
    const elevation = root.children.find(b => b.dataset.toolGroup === 'elevation');
    const panel = panels.children[0],
        options = panel.children.find(e => e.className === 'tool-group-options').children;
    const icon = elevation.children.find(e => e.className === 'icon'),
        hint = elevation.children.find(e => e.className === 'key');
    assert.equal(root.children.length, Object.keys(TOOLS).length - 2);
    assert.deepEqual(
        options.map(b => b.dataset.tool),
        ['raise', 'lower', 'smooth'],
    );
    assert.ok(root.children.some(b => b.dataset.tool === 'flatten'));
    assert.equal(elevation.attributes['aria-controls'], panel.id);
    assert.equal(panel.hidden, true);
    assert.equal(elevation.attributes['aria-expanded'], 'false');
    elevation.onclick();
    assert.equal(panel.hidden, false);
    assert.equal(elevation.attributes['aria-expanded'], 'true');
    options[1].onclick();
    assert.equal(panel.hidden, true);
    assert.equal(elevation.attributes['aria-expanded'], 'false');
    assert.equal(selected, 'lower');
    assert.equal(elevation.dataset.tool, 'lower');
    assert.equal(icon.dataset.icon, 'lower');
    assert.match(hint.textContent, /Lower/);
    assert.equal(elevation.classList.contains('active'), true);
    assert.equal(options[1].attributes['aria-pressed'], 'true');
    root.children.find(b => b.dataset.tool === 'flatten').onclick();
    assert.equal(panel.hidden, true);
    assert.equal(elevation.attributes['aria-expanded'], 'false');
    assert.equal(elevation.classList.contains('active'), false);
    elevation.onclick();
    assert.equal(selected, 'lower');
    assert.equal(panel.hidden, false);
    bindings.apply({ 'tool.lower': ['b'] });
    assert.match(hint.textContent, /Lower · b/);
    assert.match(elevation.title, /Lower \(b\)/);
    const action = bindings.match({ key: '3', target: { closest: () => null } }, 'editor', true);
    select(action.tool);
    assert.equal(selected, 'smooth');
    assert.equal(icon.dataset.icon, 'smooth');
    assert.equal(elevation.dataset.tool, 'smooth');
    assert.equal(panel.hidden, true);
    toolbox.sync('smooth', true);
    assert.equal(panel.hidden, true);
    assert.equal(elevation.attributes['aria-expanded'], 'false');
    elevation.onclick();
    assert.equal(panel.hidden, false);
    assert.match(elevation.attributes['aria-label'], /Elevation: Smooth/);
    elevation.onclick();
    assert.equal(panel.hidden, true); // Root button toggles without changing the active mode.
    assert.equal(selected, 'smooth');
    elevation.onclick();
    handlers.pointerdown({ target: { closest: selector => (selector === '#elevationPanel' ? panel : null) } });
    assert.equal(panel.hidden, false);
    handlers.pointerdown({ target: { closest: () => null } });
    assert.equal(panel.hidden, true);
    elevation.onclick();
    let dismissedWithoutPainting = false;
    handlers.pointerdown({
        button: 0,
        target: { closest: selector => (selector === 'canvas' ? {} : null) },
        preventDefault() {},
        stopImmediatePropagation() {
            dismissedWithoutPainting = true;
        },
    });
    assert.equal(panel.hidden, true);
    assert.equal(dismissedWithoutPainting, true);
    assert.equal(selected, 'smooth');
    elevation.onclick();
    let prevented = false;
    handlers.keydown({
        key: 'Escape',
        target: { closest: () => null },
        preventDefault() {
            prevented = true;
        },
        stopImmediatePropagation() {},
    });
    assert.equal(panel.hidden, true);
    assert.equal(prevented, true);
    assert.equal(elevation.dataset.tool, 'smooth');
    assert.equal(elevation.classList.contains('active'), true);
});
