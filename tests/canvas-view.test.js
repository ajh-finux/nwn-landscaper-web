// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { engine } from './browser.js';
const THREE = await import('three');
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { initCanvas } = await import('../js/shared-canvas.js');
const { initPlace } = await import('../js/place.js');
const { shared } = await import('../js/canvas-state.js');
const $ = id => document.getElementById(id);
const pose = n => ({ position: [n, 30, 40], target: [n, 0, 0] });
const event = (seq, contributor, type, camera) => ({ seq, command: { type }, receipt: { contributor, result: { camera } } });

test('guest join and same-map reconnect preserve local UI; explicit follow and shared patches remain independent', async t => {
    engine.reset();
    const previous = { ...shared };
    Object.assign(shared, { active: false, host: false, connected: false });
    sessionStorage.setItem(
        'landscaper.canvas',
        JSON.stringify({ host: false, session: 'session', token: 'guest-token', contributor: 'guest' }),
    );
    t.after(() => {
        Object.assign(shared, previous);
        sessionStorage.removeItem('landscaper.canvas');
    });
    t.mock.method(globalThis, 'setInterval', () => 0);
    t.mock.method(globalThis, 'setTimeout', () => 0);
    globalThis.innerHeight = 900;
    document.body = { classList: { toggle() {} }, style: { setProperty() {} } };
    for (const id of ['canvasChatResize', 'btnPaintCurve']) $(id).setAttribute = () => {};
    $('canvasSearch').value = '';
    $('canvasObjects').value = '';
    Object.defineProperty($('canvasObjects'), 'options', {
        configurable: true,
        get() {
            return this.children;
        },
    });
    let area = Area.create('sharedmap', 3, 'flat'),
        tool = 'paint',
        texture = 'floorCobble';
    area.things = [{ id: 5, kind: 'waypoint', x: 4, y: 5, z: 0, name: 'My waypoint' }];
    const snapshot = area.toJSON();
    const listeners = [];
    const view = {
        selected: null,
        camera: { position: new THREE.Vector3(10, 50, 60) },
        controls: {
            target: new THREE.Vector3(10, 0, 0),
            enableDamping: true,
            addEventListener(type, fn) {
                if (type === 'change') listeners.push(fn);
            },
            update() {
                for (const fn of listeners) fn();
            },
        },
        renderer: { domElement: { addEventListener() {} } },
    };
    const slider = value => ({ value, addEventListener() {} });
    const ctx = {
        area: () => area,
        tool: () => tool,
        selectTool: value => {
            tool = value;
        },
        paintTexture: () => texture,
        selectTexture: value => {
            texture = value;
        },
        sizeIn: slider(7),
        strengthIn: slider(0.8),
        softnessIn: slider(0.35),
        view,
        library: { catalog: [{ id: 'floorCobble' }] },
        thingsTool: { originals: [], selectedId: 5, selectedKey: null, refresh() {}, async loadOriginals() {} },
        refreshAll() {},
        setArea(next) {
            area = next;
            view.camera.position.set(0, 100, 100);
            view.controls.target.set(0, 0, 0);
            view.controls.update();
            tool = 'raise';
            texture = 'grassMedium';
            ctx.sizeIn.value = 1;
            ctx.strengthIn.value = 1;
            ctx.softnessIn.value = 1;
            ctx.thingsTool.selectedId = null;
        },
    };
    const people = [
        { id: 'host', name: 'Host', connected: true, presence: { host: true, viewArea: 'sharedmap', view: pose(66), viewSeq: 1 } },
        { id: 'guest', name: 'Guest', connected: true, presence: {} },
    ];
    let state = {
        area: 'sharedmap',
        contributors: people,
        revision: 0,
        cursor: 1,
        originals: [],
        snapshot,
        view: pose(999),
        events: [event(1, 'host', 'camera', pose(66))],
    };
    engine.routes.set('GET /api/canvas', () => [state]);
    initPlace(ctx);
    await initCanvas(ctx);
    assert.equal(shared.connected, true);
    assert.deepEqual(view.camera.position.toArray(), [10, 50, 60]);
    assert.equal(tool, 'paint');
    assert.equal(texture, 'floorCobble');
    assert.equal(ctx.sizeIn.value, 7);
    assert.equal(ctx.strengthIn.value, 0.8);
    assert.equal(ctx.softnessIn.value, 0.35);
    assert.equal(ctx.thingsTool.selectedId, 5);
    assert.equal($('canvasViewFollow').value, '');
    view.camera.position.set(20, 60, 70);
    view.controls.update();
    await $('canvasReconnect').onclick();
    assert.deepEqual(view.camera.position.toArray(), [20, 60, 70]);
    assert.equal(ctx.softnessIn.value, 0.35);
    assert.equal(ctx.thingsTool.selectedId, 5);
    assert.equal(
        engine.log.some(path => path.startsWith('POST /api/canvas/command')),
        false,
    );
    $('canvasViewFollow').value = 'host';
    $('canvasViewFollow').onchange();
    assert.deepEqual(view.camera.position.toArray(), pose(66).position);
    assert.equal(view.controls.enableDamping, false);
    state = {
        area: 'sharedmap',
        contributors: people,
        revision: 0,
        events: [event(2, 'stranger', 'focus', pose(99)), event(3, 'host', 'camera', pose(70))],
    };
    await $('canvasReconnect').onclick();
    assert.deepEqual(view.camera.position.toArray(), pose(70).position);
    assert.equal(tool, 'paint');
    assert.equal(ctx.sizeIn.value, 7);
    view.camera.position.set(50, 80, 90);
    view.controls.update();
    assert.equal($('canvasViewFollow').value, '');
    assert.equal(view.controls.enableDamping, true);
    state.events = [event(4, 'host', 'focus', pose(80))];
    await $('canvasReconnect').onclick();
    assert.deepEqual(view.camera.position.toArray(), [50, 80, 90]);
    state.events = [event(5, 'guest', 'focus', pose(10)), event(6, 'guest', 'camera', pose(1))];
    await $('canvasReconnect').onclick();
    assert.deepEqual(view.camera.position.toArray(), pose(10).position);
    const hostDoc = new CanvasDocument(Area.fromJSON(area.toJSON()));
    const command = { type: 'terrain', tool: 'raise', points: [{ x: 5, y: 5, dt: 0.1 }], radius: 2, strength: 1 };
    const patch = hostDoc.apply(command).patch;
    state.events = [{ seq: 7, command, patch, receipt: { contributor: 'host', result: { changed: true } } }];
    state.revision = 1;
    await $('canvasReconnect').onclick();
    assert.deepEqual([...area.heights], [...hostDoc.area.heights]);
    assert.deepEqual(view.camera.position.toArray(), pose(10).position);
    assert.equal(shared.revision, 1);
    assert.equal(ctx.thingsTool.selectedId, 5);
    assert.equal(
        engine.log.some(path => path.includes('/api/save')),
        false,
    );

    // Same-document resync keeps the local choice only if its exact pose
    // still agrees with the host. Replacement and removed IDs are not choices
    // that can be carried forward, even when the name/ID are reused.
    async function resync(snapshot, events = []) {
        state = { ...state, snapshot, originals: [], events, cursor: (state.cursor ?? 7) + 1 };
        await $('canvasReconnect').onclick();
        assert.equal(shared.connected, true);
    }
    const current = () => structuredClone(area.toJSON({ exactObjects: true }));
    await resync(current());
    assert.equal(ctx.thingsTool.selectedId, 5);
    const peerMoved = current();
    peerMoved.things[0].x += 1;
    await resync(peerMoved);
    assert.equal(ctx.thingsTool.selectedId, null);
    assert.equal($('canvasSelection').textContent, 'No selection');

    ctx.thingsTool.selectedId = 5; // explicit new selection
    await resync(current());
    assert.equal(ctx.thingsTool.selectedId, 5);
    const reopened = current();
    await resync(reopened, [
        {
            seq: state.cursor + 1,
            command: { type: 'file', action: 'open', name: area.name },
            patch: { replacement: reopened },
            receipt: { contributor: 'host', result: { changed: true } },
        },
    ]);
    assert.equal(ctx.thingsTool.selectedId, null);

    ctx.thingsTool.selectedId = 5;
    const replacement = current();
    replacement.created = 'replacement-id';
    await resync(replacement);
    assert.equal(ctx.thingsTool.selectedId, null);

    ctx.thingsTool.selectedId = 5;
    const removed = current();
    removed.things = [];
    await resync(removed);
    assert.equal(ctx.thingsTool.selectedId, null);
});
