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
    bindings.apply({ 'tool.lower': ['j'] });
    assert.match(hint.textContent, /Lower · j/);
    assert.match(elevation.title, /Lower \(j\)/);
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

test('Draw is second, opens without switching tools, and keeps the real key registry', async t => {
    const handlers = {};
    t.mock.method(document, 'addEventListener', (type, fn) => {
        handlers[type] = fn;
    });
    const root = document.createElement('div'),
        panels = document.createElement('div'),
        bindings = new Keybindings();
    let selected = 'select',
        active = null,
        calls = 0,
        blocked = false;
    const toolbox = createToolbox({
        root,
        panels,
        tools: TOOLS,
        bindings,
        setIcon: (node, id) => {
            node.dataset.icon = id;
        },
        select(id) {
            selected = id;
            active = null;
            toolbox.sync(id);
        },
        draw: {
            active: () => active,
            async choose(kind) {
                calls++;
                if (blocked) return false;
                selected = 'paint';
                active = kind;
                toolbox.sync(selected);
                return true;
            },
        },
    });
    toolbox.sync(selected);
    const draw = root.children[1],
        panel = panels.children.find(p => p.id === 'drawPanel');
    assert.equal(root.children[0].dataset.tool, 'select');
    assert.equal(draw.dataset.toolGroup, 'draw');
    assert.equal(root.children[2].dataset.toolGroup, 'elevation');
    assert.equal(root.children.length, Object.keys(TOOLS).length - 1);
    const options = panel.children.find(e => e.className === 'tool-group-options').children;
    assert.deepEqual(
        options.map(b => b.dataset.draw),
        ['road', 'stream', 'lake', 'coastline', 'forest-edge', 'cliff', 'shape'],
    );
    draw.onclick();
    assert.equal(panel.hidden, false);
    assert.equal(calls, 0);
    assert.equal(selected, 'select');
    draw.onclick();
    assert.equal(panel.hidden, true);
    draw.onclick();
    let stopped = false;
    handlers.pointerdown({
        button: 0,
        target: { closest: selector => (selector === 'canvas' ? {} : null) },
        preventDefault() {},
        stopImmediatePropagation() {
            stopped = true;
        },
    });
    assert.equal(stopped, true);
    assert.equal(calls, 0);
    draw.onclick();
    await options[1].onclick();
    assert.equal(panel.hidden, true);
    assert.equal(active, 'stream');
    assert.equal(draw.children.find(e => e.className === 'icon').dataset.icon, 'draw-stream');
    assert.equal(draw.children.find(e => e.className === 'key').textContent, 'Stream');
    assert.equal(draw['aria-pressed'], 'true');
    assert.match(draw.title, /Stream/);
    assert.match(draw['aria-label'], /Stream/);
    assert.equal(options[1].children[1].textContent, 'Stream');
    blocked = true;
    draw.onclick();
    await options[6].onclick();
    assert.equal(active, 'stream');
    assert.equal(draw.children.find(e => e.className === 'key').textContent, 'Stream');
    assert.equal(panel.hidden, false);
    assert.match(panel.children.find(e => e.role === 'alert').textContent, /Draw could not start/);
    handlers.keydown({ key: 'Escape', target: { closest: () => null }, preventDefault() {}, stopImmediatePropagation() {} });
    assert.equal(panel.hidden, true);
    assert.equal(active, 'stream');
    assert.equal(bindings.match({ key: '5', target: { closest: () => null } }, 'editor', true).tool, 'paint');
    assert.equal(bindings.match({ key: 'v', target: { closest: () => null } }, 'editor', true).tool, 'select');
    assert.equal(bindings.match({ key: '3', target: { closest: () => null } }, 'editor', true).tool, 'smooth');
    assert.equal(Object.hasOwn(TOOLS, 'draw'), false);
});

test('Draw failures remain visible, preserve the previous draft, and prevent duplicate pending choices', async () => {
    const root = document.createElement('div'),
        panels = document.createElement('div'),
        bindings = new Keybindings();
    const draft = [{ x: 3, y: 4 }];
    const before = structuredClone(draft);
    let active = 'road',
        calls = 0,
        finish,
        selected = 'paint';
    const toolbox = createToolbox({
        root,
        panels,
        tools: TOOLS,
        bindings,
        setIcon() {},
        select(id) {
            selected = id;
        },
        draw: {
            active: () => active,
            choose(kind) {
                calls++;
                return new Promise((resolve, reject) => {
                    finish = success => {
                        if (!success) return reject(new Error('Streams is hidden. Open Layers and enable Show.'));
                        active = kind;
                        toolbox.sync(selected);
                        resolve(true);
                    };
                });
            },
        },
    });
    toolbox.sync(selected);
    const button = root.children[1],
        panel = panels.children.find(p => p.id === 'drawPanel');
    const options = panel.children.find(e => e.className === 'tool-group-options');
    const alert = panel.children.find(e => e.role === 'alert');
    assert.ok(alert);
    button.onclick();
    const first = options.children[1].onclick();
    assert.equal(panel.hidden, false);
    assert.equal(options['aria-busy'], 'true');
    assert.ok(options.children.every(e => e.disabled));
    await options.children[1].onclick();
    await options.children[4].onclick();
    assert.equal(calls, 1);
    finish(false);
    await first;
    assert.equal(panel.hidden, false);
    assert.equal(button['aria-expanded'], 'true');
    assert.equal(alert.textContent, 'Streams is hidden. Open Layers and enable Show.');
    assert.equal(active, 'road');
    assert.equal(selected, 'paint');
    assert.deepEqual(draft, before);
    assert.equal(button.children.find(e => e.className === 'key').textContent, 'Road');
    assert.ok(options.children.every(e => !e.disabled));
    const retry = options.children[1].onclick();
    assert.equal(alert.textContent, '');
    finish(true);
    await retry;
    assert.equal(active, 'stream');
    assert.equal(panel.hidden, true);
    assert.equal(alert.textContent, '');
    assert.equal(options['aria-busy'], 'false');
    assert.equal(calls, 2);
});
