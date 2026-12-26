// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engine } from './browser.js';
import { components, queryComponents, resolveComponent, resolveTags } from '../js/great-room-catalog.js';
import { sampleGreatRoom, partGeometry } from '../js/architect-sample.js';
import { architectAdapter } from '../js/architect-companion.js';
import { libraryAdapter } from '../js/library-companion.js';
import { suiteRegistry, switcher } from '../js/suite.js';
import { initWorldBuilder } from '../js/suite-entry.js';

const { Area } = await import('../js/area.js');

test('Library references resolve only within the pinned sample and registered class version', async () => {
    let serial = 0;
    const parts = sampleGreatRoom(() => 'great-room-' + ++serial);
    assert.deepEqual(components.map(c => c.part), parts);
    for (const row of components) {
        assert.equal(resolveComponent(structuredClone(row.ref)), row);
        assert.deepEqual(row.shape, partGeometry(row.part));
        assert(Object.isFrozen(row.ref));
        assert(Object.isFrozen(row.shape.ports[0].point));
        assert(Object.isFrozen(row.part.metadata));
    }
    const { ref } = components[0];
    for (const patch of [{ scope: 'live' }, { id: 'great-room-36' }, { classId: 'unknown' },
        { classId: 'finux.geometry.prism' }, { version: 2 }, { version: '1' }, { area: {} }]) {
        const selection = Object.freeze({ ...ref, ...patch });
        for (const adapter of [architectAdapter, libraryAdapter])
            await assert.rejects(adapter.open({ signal: new AbortController().signal, selection }), /Unknown or stale/);
    }
    assert.equal(queryComponents({ query: 'BLOCK_upper-deck', finishRole: 'wall' }).length, 23);
    assert.equal(queryComponents({ classKey: 'finux.geometry.block v2' }).length, 0);
    assert.equal(queryComponents({ query: 'stone' }).length, 0);
});

// Mount the same JS entry as app.js in the fake page. No browser layout or native engine.
function mount(t) {
    engine.reset();
    document.createElementNS = (_, name) => document.createElement(name);
    t.after(() => { delete document.createElementNS; });
    const menu = document.createElement('div'), dialog = document.createElement('dialog');
    const list = document.createElement('div'), trigger = document.createElement('button');
    menu.querySelector = s => s === '.menu-btn' ? trigger : list;
    const editor = { busy: false, area: Area.create('original', 3, 'flat', 5) };
    initWorldBuilder(menu, dialog, () => editor.busy);
    const [bar, content] = dialog.children;
    const [title, status, back] = bar.children;
    const routes = Object.fromEntries(list.children.map(b => [b.dataset.route, b]));
    return { routes, editor, dialog, title, status, back, view: () => content.children[0] };
}

test('suite entry browses real facets and previews and round-trips every component without touching the host', async t => {
    const { routes, editor, dialog, title, back, view } = mount(t);
    assert.deepEqual(Object.keys(routes), ['atlas', 'worldview', 'landscaper', 'architect', 'placeables', 'texture-foundry']);
    assert.deepEqual(Object.values(routes).filter(b => b.disabled).map(b => b.dataset.route), ['landscaper']);
    const area = editor.area;
    area.beginStroke();
    area.heights[12] = 9;
    const before = JSON.stringify(area.toJSON()), undo = area.undoStack;
    const storage = () => JSON.stringify([localStorage, sessionStorage]);
    const saved = storage();
    editor.busy = true;
    assert.equal(await routes.placeables.onclick(), false);
    editor.busy = false;
    assert(await routes.placeables.onclick());
    assert.equal(title.textContent, routes.placeables.title);
    const [, search, classes, floor, finish, count, picker, show, detail] = view().children;
    const options = group => group.children.slice(1).map(button => button.value);
    assert.deepEqual(options(classes), ['classKey:finux.geometry.block v1', 'classKey:finux.geometry.prism v1']);
    assert.deepEqual(options(floor), ['floorRole:upper-deck', 'floorRole:wall', 'floorRole:upper-roof', 'floorRole:ground-deck']);
    assert.deepEqual(options(finish), ['finishRole:wall', 'finishRole:roof']);
    const input = search.children[0].children[0];
    input.value = 'Triangular prism';
    input.oninput();
    assert.equal(count.textContent, '1 of 35 components');
    assert.equal(picker.children[0].value, 'great-room-11');
    assert.match(detail.children[0].textContent, /Triangular Prism/);
    assert.equal(detail.children[4].children[0].width, '10.5');
    assert.equal(detail.children[4].children[1].tagName, 'CIRCLE');
    assert.equal(detail.children[6].children[1].textContent, 'Y- · (0, 6, 0) m');
    finish.children.find(button => button.value === 'finishRole:wall').onclick();
    assert.equal(detail.children.length, 0);
    assert(show.disabled);
    assert(await back.onclick());
    assert(await routes.placeables.onclick());
    assert.equal(view().children[1].children[0].children[0].value, '');
    for (const { part } of components) {
        const select = view().children[6].children[0];
        select.value = part.id;
        select.onchange();
        const send = view().children[7].onclick;
        assert(await send());
        assert.equal(title.textContent, routes.architect.title);
        assert.equal(send(), false, 'a detached sender cannot navigate');
        const [, level, , plan, label, , browse] = view().children;
        assert.equal(label.children[0].value, part.id);
        assert.equal(level.value, String(part.metadata.floorY ?? (part.pose[1] === 2.25 ? 0 : part.pose[1])));
        assert.equal(plan.children.find(r => r.fill === '#e5b455')['data-part'], part.id);
        assert(await browse.onclick());
        assert.equal(view().children[6].children[0].value, part.id);
    }
    assert(await back.onclick());
    assert.equal(dialog.open, false);
    assert.equal(editor.area, area);
    assert.equal(JSON.stringify(area.toJSON()), before);
    assert.equal(area.undoStack, undo);
    assert(area.undo());
    assert.equal(area.heights[12], 5);
    assert.equal(storage(), saved);
    assert.deepEqual(engine.log, []);
});

test('return and Escape cancel pending Library entry and either handoff without late publication', async t => {
    const { routes, dialog, back, view } = mount(t);
    for (const source of [null, 'architect', 'placeables']) {
        if (source) assert(await routes[source].onclick());
        const opening = source ? view().children.find(e => e.tagName === 'BUTTON').onclick() : routes.placeables.onclick();
        assert(await (source ? dialog.oncancel({ preventDefault() {} }) : back.onclick()));
        assert.equal(await opening, false);
        assert.equal(dialog.open, false);
        assert.equal(view(), undefined);
    }
});

test('only the active peer can send a frozen selection and a rejected mount preserves its view', async t => {
    document.createElementNS = (_, name) => document.createElement(name);
    t.after(() => { delete document.createElementNS; });
    const shown = [];
    const nav = switcher(suiteRegistry([architectAdapter, libraryAdapter]), item => shown.push(item.id));
    const { ref } = components[0];
    assert.equal(await nav.select('placeables', ref), false);
    assert(await nav.select('architect'));
    assert.equal(await nav.select('placeables', { ...ref }), false);
    assert.equal(await nav.select('landscaper', ref), false);
    await assert.rejects(nav.select('placeables', Object.freeze({ ...ref, version: 0 })), /Unknown or stale/);
    assert.equal(nav.active(), 'architect');
    assert.deepEqual(shown, ['architect']);
    assert(await nav.select('placeables', ref));
    assert(await nav.select('landscaper'));
});

test('Great Room tag IDs are scoped and implications describe only the current nonempty result', () => {
    const selected = Object.freeze(['finishRole:wall', 'floorRole:wall']);
    const result = resolveTags({ selected });
    assert.deepEqual(result, resolveTags({ selected: [...selected].reverse() }));
    assert.deepEqual(result.rows, queryComponents({ floorRole: 'wall', finishRole: 'wall' }));
    const tags = result.groups.flatMap(group => group.options);
    assert.deepEqual(tags.filter(tag => tag.implied).map(tag => tag.id), ['classKey:finux.geometry.block v1']);
    assert.deepEqual(tags.filter(tag => tag.active).map(tag => tag.id).sort(), selected);
    assert.equal(resolveTags({ selected: ['classKey:finux.geometry.prism v1', 'classKey:finux.geometry.block v1'] }).rows.length, 35);
    for (const id of ['wall', 'material:wall', 'classKey:finux.geometry.block v2'])
        assert.throws(() => resolveTags({ selected: [id] }), /Unknown Great Room tag/);
    const none = resolveTags({ query: 'stone', selected });
    assert.deepEqual(none.rows, []);
    assert(none.groups.every(group => group.options.every(tag => !tag.implied && !tag.count)));
});

test('Library chips rank alternatives, retain conflicting choices and restore keyboard focus through suite entry', async t => {
    const { routes, dialog, view } = mount(t);
    assert(await routes.placeables.onclick());
    const [, controls, classes, floor, finish, status, picker, show, detail] = view().children;
    const [label, clear] = controls.children;
    const input = label.children[0];
    const chips = group => group.children.slice(1);
    const chip = (group, id) => chips(group).find(button => button.value === id);
    const wall = chip(finish, 'finishRole:wall'), side = chip(floor, 'floorRole:wall');
    const upper = chip(floor, 'floorRole:upper-deck'), ground = chip(floor, 'floorRole:ground-deck');
    const prism = chip(classes, 'classKey:finux.geometry.prism v1');
    const all = [classes, floor, finish].flatMap(chips);
    assert.equal(new Set(all.map(button => button.id)).size, 8);
    for (const button of all) {
        assert.equal(button.tagName, 'BUTTON');
        assert.equal(button.type, 'button');
        assert.equal(button['aria-pressed'], 'false');
        assert(button['aria-label']);
    }
    for (const key of ['Enter', ' ']) {
        let stopped = false;
        dialog.onkeydown({ key, target: side, stopPropagation() { stopped = true; } });
        assert(stopped);
    }
    assert.equal(status.role, 'status');
    assert.equal(wall['aria-label'], 'Finish role wall');
    assert.equal(side['aria-label'], 'Floor role wall');
    assert.match(wall.textContent, /34/);
    assert.match(side.textContent, /10/);
    assert.equal(chips(floor)[0], upper);
    const expectRows = n => {
        assert.equal(picker.children[0].children.length, n);
        assert(status.textContent.startsWith(n + ' of 35 components'));
    };
    expectRows(35);
    wall.onclick();
    expectRows(34);
    assert.equal(wall['aria-pressed'], 'true');
    assert.match(chips(classes)[0].textContent, /Implied/);
    assert.equal(chips(classes)[0]['aria-pressed'], 'false');

    // The double has no browser focus management. Observe the restore call on the same node.
    let restored = 0;
    const id = side.id;
    side.focus = () => restored++;
    document.activeElement = side;
    t.after(() => { delete document.activeElement; });
    side.onclick();
    document.activeElement = null;
    assert.equal(restored, 1);
    assert.equal(chips(floor)[0], side);
    assert.equal(side.id, id);
    expectRows(10);
    assert.equal(upper['aria-description'], '23');
    assert.equal(ground['aria-description'], '1');
    upper.onclick();
    expectRows(33);
    assert.match(prism.textContent, /0 · No fit/);
    prism.onclick();
    expectRows(0);
    assert.match(status.textContent, /Conflict/);
    assert(picker.children[0].disabled && show.disabled);
    assert.equal(detail.children.length, 0);
    for (const button of [wall, side, upper, prism]) {
        assert.equal(button['aria-pressed'], 'true');
        assert.match(button.textContent, /No fit · Selected/);
        assert.equal(button.disabled, false);
    }
    prism.onclick();
    expectRows(33);
    assert(!show.disabled);
    input.value = 'upper-deck';
    input.oninput();
    expectRows(23);
    assert.match(side.textContent, /No fit · Selected/);
    assert.equal(side['aria-pressed'], 'true');
    assert.equal(upper['aria-description'], '23 · Selected');
    clear.onclick();
    expectRows(35);
    assert.equal(input.value, '');
    assert(all.every(button => button['aria-pressed'] === 'false'));
    input.value = 'Triangular prism';
    input.oninput();
    expectRows(1);
    assert.equal(chips(classes)[0], prism);
    assert.match(prism.textContent, /1 · Implied/);
    assert.equal(chips(floor)[0].value, 'floorRole:upper-roof');
    assert.equal(wall['aria-description'], '0 · No fit');
    assert.equal(chips(finish)[0].value, 'finishRole:roof');
    assert(await dialog.oncancel({ preventDefault() {} }));
    assert(all.every(button => button.onclick === null));
    assert.equal(clear.onclick, null);
    assert.equal(input.oninput, null);
    assert.equal(view(), undefined);
});
