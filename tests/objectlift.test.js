// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A placed object's height above the ground (`lift`): set in the Place panel or with H, kept when it is moved, turned or the
// ground under it changes, undone in one step, and saved.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const THREE = await import('three');
const { Area } = await import('../js/area.js');
const place = await import('../js/place.js');
const { initPlace, selectObject, changeSelected, footing, placing, setLift } = place;
const { applyCommand } = await import('../js/commands.js');
const { standing, followFrom } = await import('../js/footing.js');
// (saving is another test's: here it saves nothing)
(await import('../js/save.js')).initSave({ readOnly: () => true });

const GROUND = 3;
const tick = () => new Promise(r => setTimeout(r, 5));
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} is not ${b}`);

/** The Place tool over a stand-in view, on a flat area GROUND m high with one rock. */
function placeTool() {
    engine.reset();
    engine.routes.set('GET /api/model/rock', () => [{ positions: [], min: [0, 0, 0], max: [1, 1, 1] }]);
    const area = Area.create('lift', 4, 'flat', GROUND);
    area.objects = [{ id: 1, model: 'rock', x: 10, y: 10, z: GROUND, bearing: 0, scale: 1, solid: true, baked: true }];
    area.nextObjectId = 2;
    const view = {
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(50, 1, 0.5, 4000),
        controls: { enabled: true },
        area,
        selected: null,
        select(o) {
            this.selected = o;
        },
        // (a set replaces the record: the view follows it, as the real one does)
        moveObject() {
            this.selected = area.objects.find(o => o.id === this.selected?.id) ?? null;
        },
        pick: () => null,
    };
    view.camera.position.set(10, GROUND + 10, 32 - 10);
    initPlace({ view, area: () => area, tool: () => 'place', readOnly: () => false });
    return { area, view };
}

test('the Height field raises the selected object above the ground, in one undo step, and 0 stands it back on it', async () => {
    const { area, view } = placeTool();
    selectObject(area.objects[0]);
    document.getElementById('objLift').value = '0.75';
    await document.getElementById('objLift').onchange();
    const o = area.objects[0];
    near(o.z, GROUND + 0.75, 'raised');
    assert.equal(o.lift, 0.75);
    assert.equal(document.getElementById('objLift').value, '0.75');
    assert.equal(area.undoStack.length, 1, 'one undo step');
    area.undo();
    assert.equal(area.objects[0].z, GROUND);
    assert.ok(!('lift' in area.objects[0]), 'undo takes the height back off');
    area.redo();
    near(area.objects[0].z, GROUND + 0.75, 'redone');
    view.selected = area.objects[0];
    document.getElementById('objLift').value = '-0.4';
    await document.getElementById('objLift').onchange();
    near(area.objects[0].z, GROUND - 0.4, 'sunk');
    document.getElementById('objLift').value = '0';
    await document.getElementById('objLift').onchange();
    assert.equal(area.objects[0].z, GROUND);
    assert.ok(!('lift' in area.objects[0]), 'no height left on the record at 0');
});

test('a raised object keeps its height when it is moved, turned or sized, and when the Select tool works out where it goes', async () => {
    const { area } = placeTool();
    selectObject(area.objects[0]);
    await changeSelected(o => setLift(o, 1.2));
    await changeSelected(o => {
        o.x = 20;
        o.bearing = 1;
        o.scale = 2;
    });
    near(area.objects[0].z, GROUND + 1.2, 'moved, turned and sized');
    near(await footing({ ...area.objects[0], x: 30, y: 5 }), GROUND + 1.2, "the Select tool's move");
});

test('H raises the selected object by the mouse or a typed number; Esc puts it back with no undo step', async () => {
    const { area, view } = placeTool();
    selectObject(area.objects[0]);
    const keys = await import('../js/keys.js');
    const h = keys.keymap.match({ key: 'h', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }, 'selected');
    assert.equal(h?.id, 'selected.lift');
    const { transformer } = place;
    const kinds = [];
    transformer.group.traverse(m => m.userData.handle && kinds.push(m.userData.handle.kind));
    assert.ok(kinds.includes('lift'), 'an upward arrow');
    transformer.last = { clientX: 100, clientY: 500 };
    assert.ok(transformer.begin('lift'));
    transformer.move({ clientX: 100, clientY: 400, shiftKey: false, ctrlKey: false });
    await tick();
    assert.ok(view.selected.lift > 0.5, `the pointer up the screen raises it (${view.selected.lift})`);
    transformer.key({ key: 'Escape' });
    await tick();
    assert.equal(area.objects[0].z, GROUND);
    assert.equal(area.undoStack.length, 0, 'a cancelled height takes no undo step');
    assert.ok(transformer.begin('lift'));
    for (const key of ['-', '0', '.', '5', 'Enter']) transformer.key({ key });
    await tick();
    near(area.objects[0].z, GROUND - 0.5, 'typed');
    assert.equal(area.objects[0].lift, -0.5);
    assert.equal(area.undoStack.length, 1, 'one undo step');
    area.undo();
    assert.equal(area.objects[0].z, GROUND);
    assert.ok(!('lift' in area.objects[0]));
});

test('a raised object follows the ground when it changes, and its height is saved and opened again', () => {
    const area = Area.create('lift', 4, 'flat', GROUND);
    area.objects = [{ id: 1, model: 'rock', x: 10, y: 10, z: GROUND + 2, lift: 2, bearing: 0, scale: 1, solid: true, baked: true }];
    const start = standing(area);
    area.heights.fill(GROUND + 1);
    followFrom(area, start);
    near(area.objects[0].z, GROUND + 3, 'kept 2 m above the raised ground');
    const back = Area.fromJSON(JSON.parse(JSON.stringify(area.toJSON())));
    assert.equal(back.objects[0].lift, 2);
    near(back.objects[0].z, GROUND + 3, 'saved');
});

test('a set without a height takes it off the record, also after it travels as text to another editor', () => {
    const area = Area.create('lift', 4, 'flat', GROUND);
    area.objects = [{ id: 1, model: 'rock', x: 1, y: 1, z: GROUND + 1, lift: 1 }];
    const cmd = placing({ id: 1, x: 1, y: 1, z: GROUND }, ['z', 'lift']);
    applyCommand(area, JSON.parse(JSON.stringify(cmd)));
    assert.equal(area.objects[0].z, GROUND);
    assert.ok(!('lift' in area.objects[0]));
});
