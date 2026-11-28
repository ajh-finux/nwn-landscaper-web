// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const THREE = await import('three');
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { selectObjects } = await import('../js/select-objects.js');
const { precisionDelta, precisionStep } = await import('../js/selection-precision.js');
const { initBrushSettings } = await import('../js/brush-settings.js');
const $ = id => document.getElementById(id);
const near = (a, b) => assert(Math.abs(a - b) < 1e-10, `${a} != ${b}`);
const settings = { axis: 'free', snap: true, spacing: 1 };
const poses = [
        { x: 10.2, y: 10.3 },
        { x: 15.7, y: 17.6 },
    ],
    bounds = { sizeX: 40, sizeY: 40 };

document.createElementNS = (_, name) => {
    const node = document.createElement(name);
    node.attributes = {};
    node.setAttribute = (key, value) => (node.attributes[key] = value);
    return node;
};
function fixture() {
    document.body = document.createElement('body');
    const area = Area.create('precision', 4, 'flat'),
        doc = new CanvasDocument(area);
    area.objects = poses.map((p, i) => ({ id: i + 1, ...p, z: 0, bearing: i * 0.1, model: 'post', metadata: { preserve: i } }));
    const camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120),
        scene = new THREE.Scene(),
        objectGroup = new THREE.Group();
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    scene.add(objectGroup);
    for (const o of area.objects) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial());
        mesh.position.set(o.x, 1, 40 - o.y);
        mesh.userData.object = o;
        objectGroup.add(mesh);
    }
    const sent = [];
    let readonly = false,
        connected = true;
    const view = {
        scene,
        camera,
        objectGroup,
        renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }), setPointerCapture() {} } },
        controls: { addEventListener() {} },
        pick: (x, y) => ({ x: x / 10, y: 40 - y / 10 }),
    };
    const ctx = {
        area: () => area,
        view,
        tool: () => 'select',
        readOnly: () => readonly,
        connected: () => connected,
        thingsTool: { originals: [] },
    };
    const controller = selectObjects(
        ctx,
        async c => {
            sent.push(c);
            return doc.apply(c);
        },
        () => {},
    );
    const event = (x, y) => ({ clientX: x * 10, clientY: (40 - y) * 10, pointerId: 1, type: 'pointerup' });
    $('selectionShape').value = 'box';
    $('selectionShape').onchange();
    controller.down(event(8, 8));
    controller.move(event(18, 20));
    controller.up(event(18, 20));
    assert.match($('selectionObjectsCount').textContent, /^2 selected/);
    return { area, doc, sent, controller, event, readonly: on => (readonly = on), connected: on => (connected = on) };
}

test('world-grid snap uses one fractional-start reference and keeps unrequested axes still', () => {
    assert.deepEqual(precisionDelta({ dx: 0, dy: 0 }, settings, poses, bounds), { dx: 0, dy: 0 });
    const moved = precisionDelta({ dx: 1, dy: 2 }, settings, poses, bounds);
    near(moved.dx, 0.8);
    near(moved.dy, 1.7);
    near(poses[0].x + moved.dx, 11);
    near(poses[0].y + moved.dy, 12);
    near(poses[1].x + moved.dx - (poses[0].x + moved.dx), poses[1].x - poses[0].x);
    assert.notEqual(poses[1].x + moved.dx, Math.round(poses[1].x + moved.dx));
    assert.equal(precisionDelta({ dx: 0, dy: 2 }, settings, poses, bounds).dx, 0);
    assert.equal(precisionDelta({ dx: 0.1, dy: 0 }, settings, poses, bounds).dx, 0); // never nudge east toward a western grid point
});

test('constraints and bounds apply to the common delta, including decimal map-edge snapping', () => {
    assert.deepEqual(precisionDelta({ dx: 8, dy: 6 }, { ...settings, axis: 'east-west', snap: false }, poses, bounds), { dx: 8, dy: 0 });
    assert.deepEqual(precisionDelta({ dx: 8, dy: 6 }, { ...settings, axis: 'north-south', snap: false }, poses, bounds), { dx: 0, dy: 6 });
    for (const raw of [
        { dx: 1000, dy: 1000 },
        { dx: -1000, dy: -1000 },
    ]) {
        const moved = precisionDelta(raw, settings, poses, bounds);
        for (const p of poses) {
            assert(p.x + moved.dx >= 0 && p.x + moved.dx <= 40);
            assert(p.y + moved.dy >= 0 && p.y + moved.dy <= 40);
        }
        near(poses[0].x + moved.dx, Math.round(poses[0].x + moved.dx));
    }
    const edge = precisionDelta({ dx: 1, dy: 0 }, { ...settings, spacing: 0.1 }, [{ x: 39.7, y: 2 }], bounds);
    near(edge.dx, 0.3);
    assert(39.7 + edge.dx <= 40);
    for (const bad of [0, 0.09, 100.1, Infinity, NaN, '']) assert.throws(() => precisionStep(bad));
    assert.equal(precisionStep('0.25'), 0.25);
    assert.equal(precisionStep(100), 100);
});

test('nudge, snapping and axis controls only preview until one atomic Apply; Cancel is a no-op', async () => {
    const f = fixture(),
        before = structuredClone(f.area.toJSON());
    $('selectionGridSnap').checked = true;
    $('selectionGridSnap').onchange();
    assert.equal(Number($('selectionDeltaEast').value), 0);
    assert.equal(Number($('selectionDeltaNorth').value), 0);
    assert($('selectionObjectsApply').disabled);
    $('selectionNudgeEast').onclick();
    near(Number($('selectionDeltaEast').value), 0.8);
    $('selectionNudgeNorth').onclick();
    near(Number($('selectionDeltaNorth').value), 0.7);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.sent.length, 0);
    assert.equal(f.area.undoStack.length, 0);
    assert.match($('selectionObjectsPreview').textContent, /Grid reference: \(10.20, 10.30\)/);
    $('selectionObjectsCancel').onclick();
    assert.equal(Number($('selectionDeltaEast').value), 0);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.area.undoStack.length, 0);
    $('selectionMoveAxis').value = 'east-west';
    $('selectionMoveAxis').onchange();
    assert($('selectionNudgeNorth').disabled);
    $('selectionNudgeNorth').onclick();
    assert.equal(Number($('selectionDeltaNorth').value), 0);
    $('selectionNudgeEast').onclick();
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent.length, 1);
    near(f.sent[0].dx, 0.8);
    assert.equal(f.sent[0].dy, 0);
    assert.equal(f.area.undoStack.length, 1);
    near(f.area.objects[1].x - f.area.objects[0].x, poses[1].x - poses[0].x);
    assert.deepEqual(f.area.objects[0].metadata, before.objects[0].metadata);
    f.doc.apply({ type: 'undo' });
    assert.deepEqual(f.area.toJSON(), before);
});

test('drag and numeric movement obey the same axis clamp and preserve authorization/stale guards', async () => {
    const f = fixture();
    $('selectionMoveAxis').value = 'north-south';
    $('selectionMoveAxis').onchange();
    $('selectionDeltaEast').value = '7';
    $('selectionDeltaNorth').value = '2.5';
    $('selectionDeltaNorth').onchange();
    assert.equal(Number($('selectionDeltaEast').value), 0);
    near(Number($('selectionDeltaNorth').value), 2.5);
    $('selectionObjectsCancel').onclick();
    $('selectionObjectMode').value = 'move';
    $('selectionObjectMode').onchange();
    f.controller.down(f.event(10, 10));
    f.controller.move(f.event(14, 13));
    f.controller.up(f.event(14, 13));
    assert.equal(Number($('selectionDeltaEast').value), 0);
    near(Number($('selectionDeltaNorth').value), 3);
    f.readonly(true);
    f.controller.refresh();
    assert($('selectionObjectsApply').disabled);
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent.length, 0);
    f.readonly(false);
    f.connected(false);
    f.controller.refresh();
    assert($('selectionObjectsApply').disabled);
    f.connected(true);
    f.area.objects[0].x += 1;
    f.controller.refresh();
    assert($('selectionObjectsApply').disabled);
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent.length, 0);
});

test('invalid step and form/browser keys never submit a group move or steal camera arrows', async () => {
    const f = fixture(),
        before = structuredClone(f.area.toJSON());
    $('selectionNudgeStep').value = '0';
    $('selectionNudgeStep').oninput();
    $('selectionNudgeEast').onclick();
    assert($('selectionObjectsApply').disabled);
    assert.deepEqual(f.area.toJSON(), before);
    $('selectionNudgeStep').value = '1';
    $('selectionNudgeStep').onchange();
    $('selectionNudgeEast').onclick();
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) assert.equal(f.controller.key({ key }), false);
    for (const extra of [
        { target: { closest: () => ({}) } },
        { target: { isContentEditable: true } },
        { isComposing: true },
        { defaultPrevented: true },
        { ctrlKey: true },
        { metaKey: true },
        { altKey: true },
    ])
        assert.equal(f.controller.key({ key: 'Enter', ...extra }), false);
    assert.equal(f.sent.length, 0);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.controller.key({ key: 'Enter' }), true);
    await Promise.resolve();
    assert.equal(f.sent.length, 1);
    assert.equal(f.area.undoStack.length, 1);
});

test('matching selection, snapped nudge and local brush presets coexist with one atomic move', async () => {
    const f = fixture(),
        before = structuredClone(f.area.toJSON()),
        saved = new Map();
    const size = { min: '0.5', max: '30', defaultValue: '6', value: 6 };
    const strength = { min: '0.05', max: '1', defaultValue: '0.5', value: 0.5 };
    const brushes = initBrushSettings({
        tools: { select: { label: 'Select' } },
        tool: () => 'select',
        size,
        strength,
        show() {},
        store: {
            get: key => saved.get(key),
            set: (key, value) => {
                saved.set(key, value);
                return true;
            },
        },
        ask: async () => 'Fine selection',
    });
    brushes.load({ team: false });
    size.value = 2;
    strength.value = 0.25;
    brushes.remember('select');
    await $('brushPresetSave').onclick();
    $('selectionObjectsClear').onclick();
    f.controller.down(f.event(9, 9));
    f.controller.move(f.event(12, 12));
    f.controller.up(f.event(12, 12));
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    $('selectionSameModel').onclick();
    assert.match($('selectionObjectsCount').textContent, /^2 selected/);
    $('selectionGridSnap').checked = true;
    $('selectionGridSnap').onchange();
    $('selectionMoveAxis').value = 'east-west';
    $('selectionMoveAxis').onchange();
    $('selectionNudgeEast').onclick();
    near(Number($('selectionDeltaEast').value), 0.8);
    size.value = 9;
    strength.value = 0.8;
    brushes.remember('select');
    $('brushPreset').value = 'Fine selection';
    $('brushPreset').onchange();
    assert.equal(size.value, 2);
    assert.equal(strength.value, 0.25);
    near(Number($('selectionDeltaEast').value), 0.8);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.area.undoStack.length, 0);
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].members.length, 2);
    assert.equal(f.area.undoStack.length, 1);
    near(f.area.objects[0].x, 11);
    near(f.area.objects[1].x, 16.5);
    f.doc.apply({ type: 'undo' });
    assert.deepEqual(f.area.toJSON(), before);
    assert(JSON.parse(saved.get('landscaper.brush.local')).presets.select['Fine selection']);
});
