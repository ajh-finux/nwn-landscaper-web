// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engine, enabled } from './browser.js';

const { Area } = await import('../js/area.js');
const { initMenus } = await import('../js/menus.js');
const { initSuite, suiteRegistry } = await import('../js/suite.js');
const { atlasAdapter } = await import('../js/atlas-companion.js');
const { validateManifest, fitBounds, worldToScreen, screenToWorld, zoomAt } = await import('../atlas/atlas-layer-viewer.js');

const bytes = path => readFileSync(new URL('../' + path, import.meta.url));
const demo = 'atlas/viewer-manifest.json';
const region = 'demo/region.json';
const regionPin = 'd8507c06602c6529d7fa0c5645583bca807ab1569e41d7f253f8f1cc2146a64f';
const demoPin = '4a74595b31e152bdf6cb946e427e7a131ff21e9f861946b7f492014570338152';
const nodes = e => [e, ...e.children.flatMap(nodes)];
const tag = (e, name) => nodes(e).find(n => n.tagName === name);
const named = (e, name) => nodes(e).find(n => n['aria-label'] === name);

function fixtures() {
    engine.reset();
    for (const path of [demo, region]) engine.routes.set('GET /' + path, (url, options) => {
        assert.equal(url.search, '');
        assert.equal(options.headers.get('X-Landscaper'), '1');
        assert.equal(options.redirect, 'error');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.signal.aborted, false);
        return new Response(bytes(path));
    });
}

// Keep upstream's fake engine and elements. Record the actual canvas paths instead of comparing a second renderer.
function page(t) {
    fixtures();
    let paths = [], pending, disconnected = false;
    const ctx = {
        setTransform() {}, fillRect() { paths = []; }, save() {}, restore() {}, fill() {}, stroke() {}, closePath() {},
        beginPath() { paths.push({ points: [], opacity: this.globalAlpha }); },
        moveTo(...p) { paths.at(-1).points.push(p); },
        lineTo(...p) { paths.at(-1).points.push(p); },
    };
    const create = document.createElement;
    t.mock.method(document, 'createElement', name => {
        const e = create(name);
        e.focus = () => { document.activeElement = e; };
        e.addEventListener = (key, fn) => { e['on' + key] = fn; };
        e.getBoundingClientRect = () => ({ width: 400, height: 200, left: 0, top: 0 });
        e.getContext = type => type === '2d' ? ctx : null;
        e.getClientRects = () => [1];
        e.closest = () => null;
        return e;
    });
    globalThis.ResizeObserver = class {
        observe() {}
        disconnect() { disconnected = true; }
    };
    globalThis.devicePixelRatio = 1;
    globalThis.requestAnimationFrame = fn => { pending = fn; return 1; };
    globalThis.cancelAnimationFrame = () => { pending = null; };
    const menu = document.createElement('div'), dialog = document.createElement('dialog');
    const trigger = document.createElement('button'), list = document.createElement('div');
    list.hidden = true;
    menu.classList.contains = () => false;
    menu.querySelector = s => s === '.menu-btn' ? trigger : list;
    menu.append(trigger, list);
    document.querySelectorAll = s => s === '.menu' ? [menu] : [];
    list.querySelectorAll = () => list.children;
    const area = Area.create('original', 3, 'flat', 5);
    area.beginStroke();
    area.heights[12] = 9;
    const editor = { area, tool: 'raise', busy: false };
    const original = JSON.stringify(editor.area.toJSON());
    const undo = area.undoStack;
    initSuite(menu, dialog, suiteRegistry([atlasAdapter]), () => editor.busy);
    initMenus();
    return {
        dialog, menu, trigger, list, editor, atlas: list.children[0],
        draw() { const fn = pending; pending = null; fn(); return paths; },
        restored() {
            assert.equal(dialog.open, false);
            assert.equal(document.activeElement, trigger);
            assert.equal(tag(dialog, 'CANVAS'), undefined);
            assert.equal(disconnected, true);
            assert.equal(pending, null);
            assert.equal(editor.area, area);
            assert.equal(editor.tool, 'raise');
            assert.equal(JSON.stringify(area.toJSON()), original);
            assert.equal(area.undoStack, undo);
            assert.equal(area.undo(), true);
            assert.equal(area.heights[12], 5);
        },
    };
}

test('upstream menu opens the pinned unequal frame, draws distinct footprints and isolates visibility and opacity', async t => {
    const p = page(t);
    const { dialog, list, atlas, trigger } = p;
    assert.deepEqual(enabled(list), [atlas]);
    let stopped = 0;
    const event = { key: 'ArrowDown', preventDefault() {}, stopPropagation() { stopped++; } };
    trigger.onkeydown(event);
    assert.equal(list.hidden, false);
    assert.equal(document.activeElement, atlas);
    for (const key of ['Enter', ' ']) p.menu.onkeydown({ ...event, key });
    assert.equal(stopped, 3);
    p.editor.busy = true;
    assert.equal(await atlas.onclick(), false);
    assert.deepEqual(engine.log, []);
    p.editor.busy = false;
    const opening = atlas.onclick();
    list.onclick({ target: atlas });
    assert.equal(list.hidden, true);
    assert.equal(dialog.open, true);
    assert.equal(await opening, true);
    assert.equal(document.activeElement, tag(dialog, 'CANVAS'));
    assert.equal(tag(dialog, 'SMALL').title, regionPin);
    assert.equal(tag(dialog, 'SELECT').value, 'perf-4');
    const paths = p.draw();
    assert.equal(paths.length, 6);
    assert.deepEqual(paths[0].points, [[0, 200], [200, 200], [200, 0], [0, 0]]);
    assert.deepEqual(paths[1].points, [[200, 200], [400, 200], [400, 50], [200, 50]]);
    assert.deepEqual(paths[2].points, [[40, 150], [360, 150]]);
    assert.deepEqual(paths[3].points, [[40, 100], [180, 100]]);
    assert.equal(paths[2].opacity, 0.8);
    const roads = named(dialog, 'Show Roads and water');
    roads.checked = false;
    roads.onchange();
    assert.deepEqual(p.draw(), paths.slice(0, 2));
    const opacity = named(dialog, 'Opacity Area footprints');
    opacity.value = '35';
    opacity.oninput();
    assert.equal(p.draw()[0].opacity, 0.35);
    const selector = tag(dialog, 'SELECT');
    selector.value = 'demo';
    selector.onchange();
    assert.equal(tag(dialog, 'SMALL').title, demoPin);
    assert.equal(named(dialog, 'Show Roads and water'), undefined);
    const equal = p.draw();
    assert.equal(equal.length, 3);
    assert.deepEqual(equal[1].points[2], [400, 0]);
    assert.deepEqual(equal[2].points, [[0, 170], [100, 80], [240, 100], [400, 60]]);
    selector.value = 'perf-4';
    selector.onchange();
    assert.equal(p.draw().length, 2);
    assert.equal(named(dialog, 'Show Roads and water').checked, false);
    assert.deepEqual(enabled(dialog).filter(n => n.tagName === 'BUTTON').map(n => n.textContent),
        ['Return to Landscaper', 'Fit all', 'Fit width', 'Fit height', 'Zoom in', 'Zoom out']);
    assert.deepEqual(engine.log, ['GET /' + demo, 'GET /' + region]);
    await tag(dialog, 'BUTTON').onclick();
    p.restored();
});

test('keyboard pan and zoom affect the actual paths, modal cancel restores focus and pending redraw is cancelled', async t => {
    const p = page(t);
    await p.atlas.onclick();
    const canvas = tag(p.dialog, 'CANVAS');
    let prevented = 0, stopped = 0;
    for (const key of ['ArrowRight', '+', '-', 'Enter']) {
        const e = { key, preventDefault() { prevented++; }, stopPropagation() { stopped++; } };
        canvas.onkeydown(e);
        p.dialog.onkeydown(e);
        if (key === 'ArrowRight') assert.deepEqual(p.draw()[0].points[0], [-60, 200]);
        if (key === '+') assert.deepEqual(p.draw()[0].points[0], [-125, 225]);
    }
    assert.equal(prevented, 3);
    assert.equal(stopped, 4);
    await p.dialog.oncancel({ preventDefault() { prevented++; } });
    assert.equal(prevented, 4);
    p.restored();
});

test('cancel during the actual API request aborts it and cannot reopen the dialog', async t => {
    const p = page(t);
    const started = Promise.withResolvers(), late = Promise.withResolvers();
    engine.routes.set('GET /' + demo, (_, options) => {
        started.resolve(options.signal);
        return late.promise;
    });
    const opened = p.atlas.onclick();
    const signal = await started.promise;
    await tag(p.dialog, 'BUTTON').onclick();
    assert.equal(signal.aborted, true);
    late.resolve(new Response(bytes(demo)));
    assert.equal(await opened, false);
    assert.equal(p.dialog.open, false);
    assert.equal(document.activeElement, p.trigger);
    assert.deepEqual(engine.log, ['GET /' + demo]);
});

test('a substituted map or a byte change with intact IDs fails closed, with return still available', async t => {
    const p = page(t);
    for (const path of [demo, region]) {
        fixtures();
        engine.routes.set('GET /' + path, () => new Response(path === demo ? bytes(region) : bytes(region) + ' '));
        assert.equal(await p.atlas.onclick(), false);
        assert.equal(tag(p.dialog, 'SPAN').textContent, 'Atlas map identity mismatch');
        assert.equal(tag(p.dialog, 'CANVAS'), undefined);
        await tag(p.dialog, 'BUTTON').onclick();
        assert.equal(p.dialog.open, false);
    }
});

test('vector registration rejects duplicate identities, invalid extents, points, rasters and tiles', () => {
    for (const change of [
        m => m.frames.push(m.frames[0]), m => m.layers.push(m.layers[0]), m => { m.layers[0].frame = 'other'; },
        m => { m.layers[0].bounds[2]++; }, m => { m.layers[0].features[0].points[0][0] = -1; },
        m => { m.layers[0].type = 'raster'; }, m => { m.layers[0].tiles = []; },
    ]) {
        const m = JSON.parse(bytes(demo));
        m.frames[0].pin = demoPin;
        validateManifest(m);
        change(m);
        assert.throws(() => validateManifest(m));
    }
});

test('north-up transforms round trip and cursor zoom preserves its metre coordinate', () => {
    const view = fitBounds([0, 0, 40, 20], 600, 400);
    const pixel = worldToScreen(view, [40, 15], 600, 400);
    assert.deepEqual(pixel, [600, 125]);
    const zoom = zoomAt(view, pixel, 600, 400, 2, 1, 100);
    assert.deepEqual(screenToWorld(zoom, pixel, 600, 400), [40, 15]);
});
