// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge takes a bridge by its model (view.js pickBridge, bridgetool.js): a deck high over the ground, seen at an angle, is
// far on the page from the ground under it, so a press on the deck must take the bridge the model is of, and drag it at the
// deck's height; the ground under a deck still takes it while its model hasn't come.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const THREE = await import('three');
const { Area } = await import('../js/area.js');
const { View } = await import('../js/view.js');
const { editsFor } = await import('../js/edits.js');
const { initSave } = await import('../js/save.js');
const { applyCommand } = await import('../js/commands.js');
const { initBridgeTool, bridgeDown, bridgeMove, bridgeUp, closeBridge, openBridgeId, applyBridge, loadBridgeKits } = await import(
    '../js/bridgetool.js'
);

/** A 3 by 3 tile area, flat at 5 m, with a kit-like bridge whose deck is 8 m over the ground, running east from (5, 15). */
function area(style = 'planks') {
    const a = Area.create('pick', 3, 'flat', 5);
    applyCommand(a, { type: 'bridge', bridge: { from: [5, 15], to: [25, 15], width: 4, deck: 13, style, rails: false } });
    return a;
}

/** A camera 30 m south of the bridge's middle and 20 m up, looking at its deck, on a 1000 by 800 page. */
function camera(a) {
    const c = new THREE.PerspectiveCamera(50, 1000 / 800, 0.1, 1000);
    c.position.set(15, 25, a.sizeY - (15 - 30));
    c.lookAt(15, 13, a.sizeY - 15);
    c.updateMatrixWorld();
    return c;
}

/** The view, as much of it as picking needs: its camera, its page rectangle, the ground at 5 m, and the bridge models. */
function view(a) {
    const v = Object.create(View.prototype);
    Object.assign(v, {
        area: a,
        camera: camera(a),
        raycaster: new THREE.Raycaster(),
        renderer: {
            domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }) },
            shadowMap: {},
        },
        scene: new THREE.Scene(),
        models: { texture: () => null },
        // (flat ground: where the ray meets 5 m)
        groundHit(o, d) {
            const t = (5 - o.y) / d.y;
            return t > 0 ? o.clone().addScaledVector(d, t) : null;
        },
    });
    return v;
}

/** Where three.js point `p` (area metres x, y, height z) is on the view's page. */
function page(v, x, y, z) {
    const p = new THREE.Vector3(x, z, v.area.sizeY - y).project(v.camera);
    return { clientX: ((p.x + 1) / 2) * 1000, clientY: ((1 - p.y) / 2) * 800 };
}

/** The engine's model of a bridge: its deck as two triangles, a box 1 m deep under `deck`, the bridge's length and width. */
function model(b) {
    const [x0, x1] = [b.from[0], b.to[0]],
        [y0, y1] = [b.from[1] - b.width / 2, b.from[1] + b.width / 2],
        z = b.deck;
    return {
        groups: [['', 0, 2]],
        positions: [
            [x0, y0, z],
            [x1, y0, z],
            [x1, y1, z],
            [x0, y0, z],
            [x1, y1, z],
            [x0, y1, z],
        ],
        uvs: Array(6).fill([0, 0]),
    };
}

engine.routes.set('GET /api/bridge', u => [model(JSON.parse(u.searchParams.get('b')))]);

test("each bridge's model knows its bridge, and a pointer on it picks that bridge at the deck's height", async () => {
    const a = area(),
        v = view(a);
    await v.updateBridges();
    assert.equal(v.bridgeGroup.children.length, 1);
    assert.equal(v.bridgeGroup.children[0].userData.bridge, 1);
    const at = page(v, 15, 15, 13);
    const hit = v.pickBridge(at.clientX, at.clientY);
    assert.equal(hit.id, 1);
    assert.ok(Math.abs(hit.x - 15) < 0.01 && Math.abs(hit.y - 15) < 0.01 && Math.abs(hit.z - 13) < 0.01, JSON.stringify(hit));
    // The ground under the deck is far below it on the page: no model there.
    const under = page(v, 15, 15, 5);
    assert.ok(under.clientY - at.clientY > 100, 'the deck is well above the ground under it on the page');
    assert.equal(v.pickBridge(under.clientX, under.clientY), null);
    // Taken again after a change (a new model, a new group): still knows its bridge.
    applyCommand(a, { type: 'bridge', bridge: { ...a.bridges[0], width: 6 } });
    await v.updateBridges();
    assert.equal(v.bridgeGroup.children[0].userData.bridge, 1);
    assert.equal(v.pickBridge(at.clientX, at.clientY).id, 1);
});

test('ground in front of a model hides it from the pointer', async () => {
    const a = area(),
        v = view(a);
    await v.updateBridges();
    const at = page(v, 15, 15, 13);
    v.groundHit = (o, d) => o.clone().addScaledVector(d, 1);
    assert.equal(v.pickBridge(at.clientX, at.clientY), null);
});

/** Draw > Bridge on area `a` with view `v`: the Bridge panel's fields, the edit log, no saves. */
function tool(a, v) {
    editsFor(a);
    initSave({ readOnly: () => true, area: () => a });
    for (const [id, value] of [
        ['drawBridgeWidth', '4'],
        ['drawBridgeDeck', ''],
        ['drawBridgeStyle', 'planks'],
    ])
        document.getElementById(id).value = value;
    document.getElementById('drawBridgeStyle').options = [{ value: 'planks' }, { value: 'arch' }];
    initBridgeTool({ area: () => a, view: v, refresh() {} });
    closeBridge();
}

test('a press on the deck opens the bridge, and a drag moves it with the pointer at the deck height', async () => {
    const a = area(),
        v = view(a);
    await v.updateBridges();
    tool(a, v);
    const at = page(v, 15, 15, 13);
    // The ground under the pointer: well beyond the bridge, which the old footprint test missed.
    const ground = v.pick(at.clientX, at.clientY);
    assert.ok(ground.y > 20, `the ground under the deck's middle is past the bridge: ${JSON.stringify(ground)}`);
    assert.equal(bridgeDown(at, ground), true);
    assert.equal(openBridgeId(), 1);
    // Dragged to where the deck 4 m east and 2 m north would be on the page: the bridge goes there.
    const to = page(v, 19, 17, 13);
    bridgeMove(v.pick(to.clientX, to.clientY), to);
    assert.equal(bridgeUp(), true);
    const b = a.bridges[0];
    assert.ok(Math.abs(b.from[0] - 9) < 0.01 && Math.abs(b.from[1] - 17) < 0.01, JSON.stringify(b));
    assert.ok(Math.abs(b.to[0] - 29) < 0.01 && Math.abs(b.to[1] - 17) < 0.01, JSON.stringify(b));
    assert.equal(b.deck, 13, 'its deck as it was');
});

test("an open bridge's end is taken where it is drawn, at the deck's height, or on the ground", async () => {
    // (a kit: its deck is level at 13 m to its ends, where the overlay draws them)
    const a = area('kit:pick'),
        v = view(a);
    await v.updateBridges();
    tool(a, v);
    const mid = page(v, 15, 15, 13);
    bridgeDown(mid, v.pick(mid.clientX, mid.clientY));
    bridgeUp();
    // The east end where the overlay draws it (13 m up), and dragged 3 m further east on the ground.
    const end = page(v, 25, 15, 13);
    assert.equal(bridgeDown(end, v.pick(end.clientX, end.clientY)), true);
    const to = page(v, 28, 15, 5);
    bridgeMove(v.pick(to.clientX, to.clientY), to);
    bridgeUp();
    const b = a.bridges[0];
    assert.deepEqual(b.from, [5, 15], 'the other end stays');
    assert.ok(Math.abs(b.to[0] - 28) < 0.01 && Math.abs(b.to[1] - 15) < 0.01, JSON.stringify(b));
    // ...or where its ramp meets the ground, the model's own end.
    const foot = page(v, 5, 15, 5);
    assert.equal(bridgeDown(foot, v.pick(foot.clientX, foot.clientY)), true);
    const west = page(v, 3, 15, 5);
    bridgeMove(v.pick(west.clientX, west.clientY), west);
    bridgeUp();
    assert.ok(Math.abs(a.bridges[0].from[0] - 3) < 0.01, JSON.stringify(a.bridges[0]));
    assert.ok(Math.abs(a.bridges[0].to[0] - 28) < 0.01, 'the other end stays');
});

test('with no model yet, the ground under a deck still opens it', () => {
    const a = area(),
        v = view(a);
    tool(a, v);
    const under = page(v, 12, 15, 5);
    assert.equal(bridgeDown(under, v.pick(under.clientX, under.clientY)), true);
    assert.equal(openBridgeId(), 1);
    // ...and moves it on the ground.
    const to = page(v, 14, 15, 5);
    bridgeMove(v.pick(to.clientX, to.clientY), to);
    bridgeUp();
    assert.ok(Math.abs(a.bridges[0].from[0] - 7) < 0.01, JSON.stringify(a.bridges[0]));
});

test("a kit bridge's Deck cleared saves no deck, so the engine slopes it; undone, it is level again", async () => {
    engine.routes.set('GET /api/bridge-kits', () => [{ kits: [{ id: 'kit:pick', name: 'Pick', width: 4 }] }]);
    const a = area('kit:pick'),
        v = view(a);
    tool(a, v);
    document.getElementById('drawBridgeStyle').options.push({ value: 'kit:pick' });
    await loadBridgeKits();
    // (a kit saved before: its deck a number, shown in Deck)
    const under = page(v, 12, 15, 5);
    bridgeDown(under, v.pick(under.clientX, under.clientY));
    bridgeUp();
    const deck = document.getElementById('drawBridgeDeck');
    assert.equal(deck.value, 13);
    assert.equal(deck.placeholder, 'slopes');
    deck.value = '';
    applyBridge();
    assert.equal(a.bridges[0].deck, null);
    assert.equal(JSON.parse(JSON.stringify(a.toJSON())).bridges[0].deck, null);
    assert.equal(deck.value, '');
    a.undo();
    assert.equal(a.bridges[0].deck, 13);
    // Planks keep filling an empty Deck with the higher bank.
    document.getElementById('drawBridgeStyle').value = 'planks';
    applyBridge();
    assert.equal(a.bridges[0].deck, 5);
    assert.equal(deck.placeholder, 'higher bank');
});
