// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const THREE = await import('three');
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { selectObjects, projectedObjects, marquee, overlaps, enclosed, staleMembers } = await import('../js/select-objects.js');
const { matchKey, matchingObjects, renderedObjectIds } = await import('../js/select-match.js');

const $ = id => document.getElementById(id);
const rect = (x0, y0, x1, y1) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
];
document.body = document.createElement('body');
document.createElementNS = (_, name) => {
    const node = document.createElement(name);
    node.attributes = {};
    node.setAttribute = (name, value) => {
        node.attributes[name] = value;
    };
    return node;
};

function fixture(applyCommands = false) {
    const area = Area.create('objects', 4, 'flat'),
        scene = new THREE.Scene(),
        camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120),
        bounds = { left: 100, top: 50, width: 400, height: 400 },
        canvas = { getBoundingClientRect: () => bounds, setPointerCapture() {} },
        objectGroup = new THREE.Group(),
        thingGroup = new THREE.Group(),
        originalPreviewGroup = new THREE.Group(),
        originalPreviews = new Map(),
        originals = [{ key: 'door:7', kind: 'door', x: 30, y: 30, z: 0, bearing: 0.4, fields: { tag: 'entrance' } }];
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    scene.add(objectGroup, thingGroup, originalPreviewGroup);
    const first = { id: 1, model: 'house', x: 12, y: 12, z: 0, scale: 1, bearing: 0.7, metadata: { keep: true } },
        second = { id: 2, model: 'sign', x: 20, y: 20, z: 0, scale: 1, bearing: -0.3 },
        hidden = { id: 3, model: 'hidden', x: 5, y: 5, z: 0, scale: 1, bearing: 0 };
    area.objects.push(first, second, hidden);
    area.things.push(
        { id: 8, kind: 'waypoint', x: 25, y: 10, z: 0, bearing: 0 },
        { id: 9, kind: 'creature', x: 35, y: 10, z: 0, bearing: 0 },
    );
    function model(o, width, depth = width) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 3, depth), new THREE.MeshBasicMaterial());
        mesh.position.set(o.x, 1.5, area.sizeY - o.y);
        mesh.userData.object = o;
        objectGroup.add(mesh);
        return mesh;
    }
    model(first, 8, 6);
    model(second, 2);
    model(hidden, 2).visible = false;
    model({ id: 999, x: 6, y: 30 }, 3); // stale renderer entry has no document identity
    const door = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 1), new THREE.MeshBasicMaterial());
    door.position.set(30, 1.5, area.sizeY - 30);
    originalPreviewGroup.add(door);
    originalPreviews.set('door:7', { container: door });
    const markers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), 2);
    for (const [i, x] of [25, 35].entries()) markers.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0.5, area.sizeY - 10));
    markers.userData.things = [8, 9];
    thingGroup.add(markers);
    let tool = 'select',
        readOnly = false,
        connected = true;
    const view = {
        scene,
        camera,
        renderer: { domElement: canvas },
        objectGroup,
        originalPreviewGroup,
        originalPreviews,
        thingGroup,
        controls: { addEventListener() {} },
        pick: (x, y) => {
            const v = new THREE.Vector3(
                ((x - bounds.left) / bounds.width) * 2 - 1,
                1 - ((y - bounds.top) / bounds.height) * 2,
                0,
            ).unproject(camera);
            return { x: v.x, y: area.sizeY - v.z };
        },
    };
    const ctx = {
        area: () => area,
        tool: () => tool,
        readOnly: () => readOnly,
        connected: () => connected,
        view,
        thingsTool: { originals },
    };
    const sent = [],
        modes = [],
        doc = new CanvasDocument(area, originals);
    const controller = selectObjects(
        ctx,
        async c => {
            sent.push(c);
            return typeof applyCommands === 'function' ? applyCommands(c, doc) : applyCommands ? doc.apply(c) : {};
        },
        on => modes.push(on),
    );
    function event(x, y, extra = {}) {
        const v = new THREE.Vector3(x, 0, area.sizeY - y).project(camera);
        return {
            clientX: bounds.left + ((1 + v.x) * bounds.width) / 2,
            clientY: bounds.top + ((1 - v.y) * bounds.height) / 2,
            pointerId: 1,
            type: 'pointerup',
            ...extra,
        };
    }
    function shape(value = 'box') {
        $('selectionShape').value = value;
        $('selectionShape').onchange();
    }
    function drag(x0, y0, x1, y1, extra = {}) {
        controller.down(event(x0, y0, extra));
        controller.move(event(x1, y1, extra));
        controller.up(event(x1, y1, extra));
    }
    return {
        area,
        first,
        second,
        ctx,
        view,
        controller,
        sent,
        doc,
        modes,
        event,
        shape,
        drag,
        setTool: t => (tool = t),
        setReadOnly: on => (readOnly = on),
        setConnected: on => (connected = on),
    };
}

test('shape intersection handles crossed edges, touching bounds and concave lasso cutouts', () => {
    assert(overlaps(rect(0, 4, 10, 6), rect(4, 0, 6, 10))); // no corner is inside the other shape
    assert(overlaps(rect(0, 0, 2, 2), rect(2, 2, 3, 3)));
    assert(!overlaps(rect(0, 0, 1, 1), rect(2, 2, 3, 3)));
    const lasso = [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 7, y: 10 },
        { x: 7, y: 3 },
        { x: 3, y: 3 },
        { x: 3, y: 10 },
        { x: 0, y: 10 },
    ];
    assert(!overlaps(rect(4, 4, 6, 8), lasso));
    assert(!enclosed(rect(2, 2, 8, 8), lasso)); // all corners inside, but the edge crosses the notch
    assert(enclosed(rect(1, 1, 2, 2), lasso));
    assert(
        overlaps(
            marquee('circle', [
                { x: 0, y: 0 },
                { x: 5, y: 0 },
            ]),
            rect(4, -1, 6, 1),
        ),
    );
    assert(
        !overlaps(
            marquee('circle', [
                { x: 0, y: 0 },
                { x: 5, y: 0 },
            ]),
            rect(4.5, 4.5, 5, 5),
        ),
    );
});

test('real THREE projection selects model edges, native door previews and individual marker instances only', () => {
    const f = fixture(),
        objects = new CanvasDocument(f.area, f.ctx.thingsTool.originals).objects(),
        projected = projectedObjects(f.view, objects);
    assert.deepEqual([...projected.keys()].sort(), ['object:1', 'object:2', 'original:door:7', 'thing:8', 'thing:9']);
    const edge = f.event(8.5, 12),
        origin = f.event(12, 12);
    assert(overlaps(projected.get('object:1'), rect(edge.clientX - 1, edge.clientY - 1, edge.clientX + 1, edge.clientY + 1)));
    assert(Math.abs(edge.clientX - origin.clientX) > 20);
    const thing = projected.get('thing:8');
    assert(Math.max(...thing.map(p => p.x)) - Math.min(...thing.map(p => p.x)) < 11);
    f.view.thingGroup.visible = false;
    f.view.originalPreviewGroup.visible = false;
    assert.deepEqual([...projectedObjects(f.view, objects).keys()], ['object:1', 'object:2']);
});

test('Lines and handles stays default; box touching/enclosed, Shift Add and Alt Subtract do not change the map', () => {
    const f = fixture(),
        before = structuredClone(f.area.toJSON());
    assert.equal(f.controller.active(), false);
    assert.equal(f.controller.down(f.event(12, 12)), false);
    f.shape();
    f.drag(8.2, 11, 9, 13); // bounds touched, model origin outside
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    $('selectionMatch').value = 'enclosed';
    f.drag(8.2, 11, 9, 13);
    assert.match($('selectionObjectsCount').textContent, /^0 selected/);
    f.drag(7, 8, 17, 16);
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    f.drag(18, 18, 22, 22, { shiftKey: true });
    assert.match($('selectionObjectsCount').textContent, /^2 selected/);
    f.drag(7, 8, 17, 16, { altKey: true });
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.sent.length, 0);
    f.shape('lines');
    assert.equal(f.controller.active(), false);
    assert.deepEqual(f.modes, [true, false]);
});

test('circle and freehand lasso choose actual visible footprints', () => {
    const f = fixture();
    f.shape('circle');
    f.drag(6, 12, 9, 12); // radius3 touches house atx8; originx12 is outside
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    f.shape('lasso');
    f.controller.down(f.event(18, 18));
    for (const [x, y] of [
        [22, 18],
        [22, 22],
        [18, 22],
        [18, 18],
    ])
        f.controller.move(f.event(x, y));
    f.controller.up(f.event(18, 18));
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    $('selectionDeltaEast').value = '2';
    f.controller.key({ key: 'Enter' });
    assert.equal(f.sent[0].members[0].identity, 'object:2');
});

test('drag group preview and Cancel are mutation free; Apply submits one stale-guarded delta for all members', async () => {
    const f = fixture(),
        before = structuredClone(f.area.toJSON());
    f.shape();
    f.drag(7, 8, 32, 32); // two placeables, door and waypoint
    assert.match($('selectionObjectsCount').textContent, /^4 selected/);
    $('selectionObjectMode').value = 'move';
    f.drag(2, 2, 5, 6);
    assert.equal(+$('selectionDeltaEast').value, 3);
    assert(Math.abs(+$('selectionDeltaNorth').value - 4) < 1e-8);
    assert.equal(f.sent.length, 0);
    assert.deepEqual(f.area.toJSON(), before);
    assert(document.body.children.at(-1).children.some(n => n.attributes['stroke-dasharray']));
    $('selectionObjectsCancel').onclick();
    assert.equal(+$('selectionDeltaEast').value, 0);
    f.controller.down(f.event(2, 2));
    f.controller.move(f.event(5, 6));
    f.controller.up(f.event(5, 6, { type: 'pointercancel' }));
    assert.equal(+$('selectionDeltaEast').value, 0);
    assert.deepEqual(f.area.toJSON(), before);
    f.drag(2, 2, 5, 6);
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent.length, 1);
    const c = f.sent[0];
    assert.equal(c.type, 'move');
    assert.equal(c.dx, 3);
    assert(Math.abs(c.dy - 4) < 1e-8);
    assert.deepEqual(c.members.map(m => m.identity).sort(), ['object:1', 'object:2', 'original:door:7', 'thing:8']);
    assert.deepEqual(c.members.find(m => m.identity === 'object:1').expected, { x: 12, y: 12, z: 0, bearing: 0.7 });
    assert.equal(+$('selectionDeltaEast').value, 0);
    assert.deepEqual(f.area.toJSON(), before); // stub transport never mutates local preview state
});

test('stale and removed members block submission; tool switch cancels only the preview', async () => {
    const f = fixture();
    f.shape();
    f.drag(7, 8, 17, 16);
    f.first.x += 1;
    $('selectionDeltaEast').value = '2';
    f.controller.refresh();
    assert.match($('selectionObjectsCount').textContent, /1 changed or removed/);
    assert($('selectionObjectsApply').disabled);
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent.length, 0);
    assert.deepEqual(staleMembers(new Map([['object:missing', { x: 1, y: 1 }]]), []), ['object:missing']);
    f.setTool('paint');
    f.controller.refresh();
    assert.equal(+$('selectionDeltaEast').value, 0);
    assert.equal($('selectionObjects').hidden, true);
    f.setTool('select');
    f.controller.refresh();
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    $('selectionObjectsClear').onclick();
    assert.match($('selectionObjectsCount').textContent, /^0 selected/);
});

test('read-only and disconnected states keep previews available but disable Apply', () => {
    const f = fixture();
    f.shape();
    f.drag(7, 8, 17, 16);
    $('selectionDeltaEast').value = '2';
    f.setReadOnly(true);
    f.controller.refresh();
    assert($('selectionObjectsApply').disabled);
    f.setReadOnly(false);
    f.setConnected(false);
    f.controller.refresh();
    assert($('selectionObjectsApply').disabled);
    f.setConnected(true);
    f.controller.refresh();
    assert(!$('selectionObjectsApply').disabled);
});

test('selection Apply uses the real atomic backend, supports repeat moves and one global Undo per group', async () => {
    const f = fixture(true),
        before = structuredClone(f.area.toJSON());
    f.shape();
    f.drag(7, 8, 32, 32);
    assert.equal(f.area.undoStack.length, 0);
    $('selectionDeltaEast').value = '2';
    $('selectionDeltaNorth').value = '3';
    await $('selectionObjectsApply').onclick();
    assert.equal(f.area.undoStack.length, 1);
    assert.equal(f.sent.length, 1);
    for (const id of ['object:1', 'object:2', 'thing:8', 'original:door:7']) {
        const expected = f.sent[0].members.find(m => m.identity === id).expected,
            actual = f.doc.find(id);
        assert.equal(actual.x, expected.x + 2);
        assert.equal(actual.y, expected.y + 3);
        assert.equal(actual.bearing, expected.bearing);
    }
    assert.deepEqual(f.doc.find('object:1').metadata, { keep: true });
    assert.deepEqual(f.doc.find('original:door:7').fields, { tag: 'entrance' });
    assert.equal(f.doc.find('thing:9').x, 35);
    assert(!/changed or removed/.test($('selectionObjectsCount').textContent));
    $('selectionDeltaEast').value = '1';
    await $('selectionObjectsApply').onclick();
    assert.equal(f.area.undoStack.length, 2);
    assert.equal(f.doc.find('object:1').x, 15);
    f.doc.apply({ type: 'undo' });
    assert.equal(f.doc.find('object:1').x, 14);
    assert.equal(f.doc.find('original:door:7').x, 32);
    f.doc.apply({ type: 'undo' });
    assert.deepEqual(f.area.toJSON(), before);
    f.doc.apply({ type: 'redo' });
    assert.equal(f.doc.find('object:1').x, 14);
    assert.equal(f.doc.find('original:door:7').x, 32);
});

for (const host of [true, false]) {
    test(`initCanvas ${host ? 'host' : 'guest'} routes shape Apply and Delete through shared.run despite direct editor write lock`, async t => {
        const { initCanvas } = await import('../js/shared-canvas.js'),
            { initPlace } = await import('../js/place.js'),
            { shared } = await import('../js/canvas-state.js'),
            previous = { ...shared };
        t.mock.method(globalThis, 'setInterval', () => 0);
        const keyListeners = [];
        t.mock.method(document, 'addEventListener', (type, fn, capture) => {
            if (type === 'keydown' && capture === true) keyListeners.push(fn);
        });
        Object.assign(shared, { active: false, host: false, connected: false });
        sessionStorage.removeItem('landscaper.canvas');
        t.after(() => Object.assign(shared, previous));
        const f = fixture(),
            listeners = new Map();
        f.view.renderer.domElement.addEventListener = (type, fn) => listeners.set(type, fn);
        f.view.select = () => {};
        f.view.controls.target = new THREE.Vector3(20, 0, 20);
        let viewing = false,
            selectionSettings;
        Object.assign(f.ctx, {
            editorSettings: {
                attachSelection: controller => {
                    selectionSettings = controller;
                },
            },
            readOnly: () => viewing || shared.active,
            canvasReadOnly: () => viewing,
            selectTool: f.setTool,
            refreshAll() {},
            picking: () => false,
            paintTexture: () => 'grass',
            library: { catalog: [] },
            sizeIn: { value: 1, addEventListener() {} },
            strengthIn: { value: 1, addEventListener() {} },
        });
        f.ctx.thingsTool.refresh = () => {};
        globalThis.innerHeight = 900;
        document.body.style.setProperty = () => {};
        $('btnPaintCurve').setAttribute = $('canvasChatResize').setAttribute = () => {};
        initPlace(f.ctx);
        await initCanvas(f.ctx);
        Object.assign(shared, { active: true, host, connected: true });
        const commands = [];
        shared.run = async c => {
            commands.push(c);
            return { result: f.doc.apply(c) };
        };
        const { EDITOR_DEFAULTS } = await import('../js/editor-settings.js');
        const beforeSettings = structuredClone(f.area.toJSON()),
            revision = shared.revision;
        assert.ok(selectionSettings);
        viewing = true;
        selectionSettings.apply({ ...EDITOR_DEFAULTS, shape: 'box', axis: 'east-west', nudge: 2 });
        assert.equal($('selectionShape').value, 'box');
        assert.equal($('selectionMoveAxis').value, 'east-west');
        assert.equal($('selectionNudgeStep').value, '2');
        assert.equal(shared.revision, revision);
        assert.equal(commands.length, 0);
        assert.equal(f.area.undoStack.length, 0);
        assert.deepEqual(f.area.toJSON(), beforeSettings);
        viewing = false;
        const e = (x, y, type) => f.event(x, y, { type, button: 0, preventDefault() {}, stopImmediatePropagation() {} });
        listeners.get('pointerdown')(e(7, 8, 'pointerdown'));
        listeners.get('pointermove')(e(32, 32, 'pointermove'));
        listeners.get('pointerup')(e(32, 32, 'pointerup'));
        assert.match($('selectionObjectsCount').textContent, /^4 selected/);
        $('selectionDeltaEast').value = '2';
        $('selectionDeltaEast').oninput();
        assert.equal(selectionSettings.busy(), true);
        assert.throws(() => selectionSettings.apply({ ...EDITOR_DEFAULTS, shape: 'lines' }), /active selection preview/);
        assert.equal($('selectionShape').value, 'box');
        assert.equal(Number($('selectionDeltaEast').value), 2);
        assert.equal(shared.revision, revision);
        assert.equal(commands.length, 0);
        assert.equal(f.ctx.readOnly(), true); // direct writes stay guarded in shared mode
        assert.equal($('selectionObjectsApply').disabled, false);
        viewing = true;
        $('selectionDeltaEast').oninput();
        assert.equal($('selectionObjectsApply').disabled, true); // actual viewer authorization is still respected
        await $('selectionObjectsApply').onclick();
        assert.equal(commands.length, 0);
        viewing = false;
        $('selectionDeltaEast').oninput();
        await $('selectionObjectsApply').onclick();
        assert.equal(commands.length, 1);
        assert.equal(commands[0].members.length, 4);
        assert.equal(f.area.undoStack.length, 1);
        assert.equal(f.doc.find('object:1').x, 14);
        assert.equal(f.doc.find('original:door:7').x, 32);
        const moved = structuredClone(f.area.toJSON());
        const item = shared.selectObjectMenu('object:1')[0];
        assert.equal(item.label, 'Delete 4 selected objects');
        viewing = true;
        assert.equal(shared.selectObjectMenu('object:1')[0].disabled, true);
        await item.run();
        assert.equal(commands.length, 1);
        viewing = false;
        await shared.selectObjectMenu('object:1')[0].run();
        assert.equal(commands.length, 2);
        assert.equal(commands[1].type, 'remove');
        assert.equal(commands[1].members.length, 4);
        assert.equal(f.area.undoStack.length, 2);
        assert.equal(f.ctx.tool(), 'select');
        assert.deepEqual(
            f.area.objects.map(o => o.id),
            [3],
        );
        assert.deepEqual(f.area.originals.removed, ['door:7']);
        f.doc.apply({ type: 'undo' });
        assert.deepEqual(f.area.toJSON(), moved);

        // Exercise the registered line pointer and key paths, not only a
        // direct call to the shape controller. Use a fresh imported override
        // with a non-rounded original elevation and the real context router.
        selectionSettings.apply({ ...EDITOR_DEFAULTS, shape: 'lines' });
        const original = f.ctx.thingsTool.originals[0];
        original.z = -0.47449183464050293;
        f.area.originals.moved[original.key] = { x: 31.36969929299653, y: 30.40512438118472, bearing: 0 };
        const lineBefore = structuredClone(f.area.toJSON({ exactObjects: true }));
        f.view.pickThing = () => original.key;
        f.view.pickObject = () => null;
        const selected = [];
        const { engine } = await import('./browser.js');
        engine.routes.set('POST /api/canvas/command', (_url, opts) => {
            const { op, command } = JSON.parse(opts.body);
            selected.push(command);
            return [{ status: 'queued', op }, 200];
        });
        t.after(() => engine.routes.delete('POST /api/canvas/command'));
        const lineKey = keyListeners.at(-1);
        assert.ok(lineKey);
        for (const key of ['Delete', 'Backspace']) {
            const previousCommands = commands.length;
            assert.equal(selectionSettings.busy(), false, 'previous removal receipt must have settled');
            listeners.get('pointerdown')(e(31, 30, 'pointerdown'));
            listeners.get('pointerup')(e(31, 30, 'pointerup'));
            let consumed = false;
            lineKey({
                key,
                target: { closest: () => null },
                preventDefault() {
                    consumed = true;
                },
                stopImmediatePropagation() {},
            });
            // The shared.run adapter adds another asynchronous receipt turn.
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(consumed, true);
            assert.equal(selectionSettings.busy(), false, `${key} receipt settled`);
            assert.equal(commands.length, previousCommands + 1, `${key} submitted a fresh removal`);
            assert.deepEqual(f.area.originals.removed, [original.key]);
            assert.equal(commands.at(-1).type, 'remove');
            assert.deepEqual(commands.at(-1).members[0].expected, {
                x: 31.36969929299653,
                y: 30.40512438118472,
                z: -0.47449183464050293,
                bearing: 0,
            });
            f.doc.apply({ type: 'undo' });
            assert.deepEqual(f.area.toJSON({ exactObjects: true }), lineBefore);
        }
        assert.equal(selected.filter(c => c.type === 'select').length, 2);
        const { selectContextItems } = await import('../js/select-context.js');
        const lineMenu = selectContextItems(f.ctx, shared, 0, 0);
        assert.equal(lineMenu[0].label, 'Delete');
        await lineMenu[0].run();
        assert.deepEqual(f.area.originals.removed, [original.key]);
        f.doc.apply({ type: 'undo' });
        assert.deepEqual(f.area.toJSON({ exactObjects: true }), lineBefore);
    });
}

test('matching uses explicit model resrefs or type unions; labels and missing previews never group unrelated objects', () => {
    const all = [
        { identity: 'object:1', kind: 'placeable', model: 'PLC_BENCH.mdl', name: 'Seat' },
        { identity: 'original:bench', kind: 'placeable', preview: { model: 'plc_bench' }, name: 'Different label' },
        { identity: 'original:door', kind: 'door', preview: { model: 'door_wood' }, name: 'Seat' },
        { identity: 'thing:4', kind: 'waypoint', name: 'Seat' },
        { identity: 'original:unknown', kind: 'door', name: 'Seat', preview: { error: 'missing resource' } },
        { identity: 'object:6', kind: 'placeable', model: 'plc_lamp', name: 'Seat' },
    ];
    const displayed = new Set(all.map(o => o.identity)),
        seeds = new Set(['object:1', 'original:door']);
    assert.deepEqual(
        matchingObjects(all, seeds, displayed, 'model').map(o => o.identity),
        ['object:1', 'original:bench', 'original:door'],
    );
    assert.deepEqual(
        matchingObjects(all, seeds, displayed, 'type').map(o => o.identity),
        ['object:1', 'original:bench', 'original:door', 'original:unknown', 'object:6'],
    );
    assert.equal(matchKey(all[4], 'model'), null);
    assert.equal(matchKey({ model: '@original:map:key', name: 'door_wood' }, 'model'), null);
    displayed.delete('original:door');
    assert.deepEqual(
        matchingObjects(all, seeds, displayed, 'model').map(o => o.identity),
        ['object:1', 'original:bench'],
    );
});

test('Select same model reaches off-screen area objects and native previews while excluding hidden and removed IDs', () => {
    const f = fixture();
    function add(id, x, visible = true) {
        const object = { ...f.first, id, x, y: 35 },
            mesh = f.view.objectGroup.children[0].clone();
        mesh.userData = { object };
        mesh.position.set(x, 1.5, f.area.sizeY - 35);
        mesh.visible = visible;
        f.area.objects.push(object);
        f.view.objectGroup.add(mesh);
    }
    add(4, 35);
    add(5, 36, false);
    for (const key of ['house', 'removed-house']) {
        f.ctx.thingsTool.originals.push({ key, kind: 'placeable', preview: { model: 'house' }, x: 34, y: 34, z: 0, bearing: 0 });
        const container = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 2), new THREE.MeshBasicMaterial());
        container.position.set(34, 1.5, f.area.sizeY - 34);
        f.view.originalPreviewGroup.add(container);
        f.view.originalPreviews.set(key, { container });
    }
    f.area.originals.removed.push('removed-house');
    f.view.camera.left = -10;
    f.view.camera.right = 10;
    f.view.camera.top = 10;
    f.view.camera.bottom = -10;
    f.view.camera.updateProjectionMatrix();
    const all = f.doc.objects(),
        displayed = renderedObjectIds(f.view, all);
    assert(displayed.has('object:4'));
    assert(!projectedObjects(f.view, all).has('object:4'));
    assert(!displayed.has('object:5'));
    assert(!displayed.has('original:removed-house'));
    f.shape();
    assert($('selectionSameModel').disabled);
    assert($('selectionSameType').disabled);
    f.drag(9, 10, 15, 15);
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    const before = structuredClone(f.area.toJSON());
    $('selectionSameModel').onclick();
    assert.match($('selectionObjectsCount').textContent, /^3 selected/);
    $('selectionSameType').onclick();
    assert.match($('selectionObjectsCount').textContent, /^4 selected/);
    $('selectionOperation').value = 'subtract';
    $('selectionSameType').onclick();
    assert.match($('selectionObjectsCount').textContent, /^0 selected/);
    assert($('selectionSameModel').disabled);
    assert($('selectionSameType').disabled);
    assert.equal(f.sent.length, 0);
    assert.equal(f.area.undoStack.length, 0);
    assert.deepEqual(f.area.toJSON(), before);
});

test('matching Add preserves mixed seeds and explicitly reselects fresh expected poses', async () => {
    const f = fixture();
    f.shape();
    f.drag(7, 8, 22, 22);
    assert.match($('selectionObjectsCount').textContent, /^2 selected/);
    f.first.x += 1;
    f.controller.refresh();
    assert.match($('selectionObjectsCount').textContent, /changed or removed/);
    const before = structuredClone(f.area.toJSON());
    $('selectionOperation').value = 'add';
    $('selectionSameModel').onclick();
    assert.match($('selectionObjectsCount').textContent, /^2 selected$/);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.area.undoStack.length, 0);
    $('selectionDeltaEast').value = '1';
    await $('selectionObjectsApply').onclick();
    assert.deepEqual(
        f.sent[0].members.map(m => m.identity),
        ['object:1', 'object:2'],
    );
    assert.equal(f.sent[0].members[0].expected.x, 13);
});

test('matching refuses more than 1024 selections without changing existing membership or map', () => {
    const f = fixture();
    f.shape();
    f.drag(7, 8, 17, 16);
    for (let id = 10; id < 1034; id++) {
        const object = { ...f.first, id },
            mesh = f.view.objectGroup.children[0].clone();
        mesh.userData = { object };
        f.area.objects.push(object);
        f.view.objectGroup.add(mesh);
    }
    const before = structuredClone(f.area.toJSON());
    $('selectionSameModel').onclick();
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    assert.match($('statusMsg').textContent, /1024/);
    assert.equal(f.area.undoStack.length, 0);
    assert.deepEqual(f.area.toJSON(), before);
});

test('unknown native model disables only model matching; invisible materials never contribute candidates', () => {
    const f = fixture();
    f.shape();
    f.drag(29, 29, 31, 31);
    assert.match($('selectionObjectsCount').textContent, /^1 selected/);
    assert($('selectionSameModel').disabled);
    assert(!$('selectionSameType').disabled);
    const all = f.doc.objects();
    f.view.objectGroup.children[0].material.visible = false;
    f.view.objectGroup.children[1].material.transparent = true;
    f.view.objectGroup.children[1].material.opacity = 0;
    const displayed = renderedObjectIds(f.view, all);
    assert(!displayed.has('object:1'));
    assert(!displayed.has('object:2'));
    assert(displayed.has('original:door:7'));
});

test('Focus selection button and shortcut frame current selection without modifying the full map or submitting edits', () => {
    const f = fixture();
    f.shape();
    f.drag(7, 8, 32, 32);
    assert.match($('selectionObjectsCount').textContent, /^4 selected/);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 4000);
    camera.position.set(20, 50, 40);
    f.view.camera = camera;
    Object.assign(f.view.controls, {
        target: new THREE.Vector3(20, 0, 20),
        minDistance: 5,
        maxDistance: 220,
        enableDamping: true,
        update() {
            camera.lookAt(this.target);
            camera.updateMatrixWorld();
        },
    });
    f.view.controls.update();
    let exits = 0;
    f.ctx.beforeSelectionFocus = () => exits++;
    const before = structuredClone(f.area.toJSON()),
        originals = structuredClone(f.ctx.thingsTool.originals);
    $('selectionDeltaEast').value = '10';
    $('selectionFocus').onclick();
    assert.equal(exits, 1);
    assert.deepEqual(f.view.controls.target.toArray(), [19.5, 1.5, 20.25]);
    assert.equal($('selectionDeltaEast').value, '10');
    const e = { key: 'F', shiftKey: true };
    assert.equal(f.controller.key({ ...e, target: { closest: () => ({}) } }), false);
    assert.equal(exits, 1);
    assert.equal(f.controller.key(e), true);
    assert.equal(exits, 2);
    f.first.x += 1;
    f.view.originalPreviewGroup.visible = false;
    f.view.thingGroup.visible = false;
    const changed = structuredClone(f.area.toJSON());
    $('selectionFocus').onclick();
    assert.deepEqual(f.view.controls.target.toArray(), [20, 1.5, 20]);
    assert.deepEqual(f.area.toJSON(), changed);
    f.first.x -= 1;
    assert.deepEqual(f.area.toJSON(), before);
    assert.deepEqual(f.ctx.thingsTool.originals, originals);
    assert.equal(f.area.undoStack.length, 0);
    assert.equal(f.sent.length, 0);
    f.controller.clear();
    $('selectionFocus').onclick();
    assert.equal(exits, 3);
});

test('saved group selection expands a single building hit and submits rotation with all members', async () => {
    const f = fixture(true);
    f.area.groups = [{ id: 'house', name: 'House', members: ['object:1', 'thing:8', 'original:door:7'] }];
    f.shape();
    f.drag(11, 11, 13, 13);
    assert.match($('selectionObjectsCount').textContent, /^3 selected/);
    assert.equal($('savedGroup').value, 'house');
    $('savedGroupAngle').value = '90';
    $('savedGroupAngle').oninput();
    await $('selectionObjectsApply').onclick();
    assert.equal(f.sent[0].type, 'group-transform');
    assert.equal(f.sent[0].id, 'house');
    assert.equal(f.sent[0].angle, Math.PI / 2);
    assert.deepEqual(
        f.sent[0].members.map(m => m.identity),
        f.area.groups[0].members,
    );
});

test('Delete uses the selection binding, sends one removal, stays in Select and supports Undo', async () => {
    const f = fixture(true);
    f.shape();
    f.drag(8, 8, 23, 23);
    const key = { key: 'Delete', target: { closest: () => null } };
    for (const target of [
        { closest: () => ({}) },
        { isContentEditable: true, closest: () => null },
        { closest: selector => (selector === '#canvasChat' ? {} : null) },
    ])
        assert.equal(f.controller.key({ ...key, target }), false);
    assert.equal(f.controller.key({ ...key, isComposing: true }), false);
    assert.equal(f.controller.key({ ...key, repeat: true }), true);
    const querySelector = document.querySelector;
    try {
        document.querySelector = selector => (selector === 'dialog[open]' ? {} : null);
        assert.equal(f.controller.key(key), false);
    } finally {
        document.querySelector = querySelector;
    }
    assert.equal(f.sent.length, 0);
    const heights = [...f.area.heights];
    assert.equal(f.controller.key(key), true);
    await Promise.resolve();
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].type, 'remove');
    assert.deepEqual(f.sent[0].members.map(m => m.identity).sort(), ['object:1', 'object:2']);
    assert.equal(f.ctx.tool(), 'select');
    assert.equal(f.area.objects.length, 1);
    assert.deepEqual([...f.area.heights], heights);
    assert.equal(f.area.undoStack.length, 1);
    f.doc.apply({ type: 'undo' });
    assert.equal(f.area.objects.length, 3);
});

test('context removal in Select uses the same submit path, targets only the clicked object outside the selection', async () => {
    const f = fixture(true);
    f.shape('box');
    f.drag(8, 8, 16, 16);
    const item = f.controller.menuFor('original:door:7')[0];
    assert.equal(item.label, 'Delete');
    f.setConnected(false);
    assert.equal(f.controller.menuFor('original:door:7')[0].disabled, true);
    await item.run();
    assert.equal(f.sent.length, 0);
    f.setConnected(true);
    await f.controller.menuFor('original:door:7')[0].run();
    assert.deepEqual(f.area.originals.removed, ['door:7']);
    assert.equal(f.area.objects.length, 3);
    assert.equal(f.ctx.tool(), 'select');
    assert.equal(f.sent[0].type, 'remove');
    assert.equal(f.sent[0].members[0].identity, 'original:door:7');
    f.doc.apply({ type: 'undo' });
    assert.deepEqual(f.area.originals.removed, []);
});

test('Lines and handles permits single-object deletion but does not delete a road or terrain on empty selection', async () => {
    const f = fixture(true);
    const key = { key: 'Delete', target: { closest: () => null } };
    assert.equal(f.controller.key(key), false);
    f.controller.pickLine('object:1');
    assert.equal(f.controller.key({ ...key, key: 'Escape' }), true);
    assert.equal(f.controller.key(key), false);
    f.controller.pickLine('object:1');
    f.setReadOnly(true);
    assert.equal(f.controller.key(key), true);
    assert.equal(f.sent.length, 0);
    f.setReadOnly(false);
    assert.equal(f.controller.key(key), true);
    await Promise.resolve();
    assert.equal(f.sent.length, 1);
    assert.equal(f.area.objects.length, 2);
    assert.equal(f.ctx.tool(), 'select');
    assert.equal($('selectionShape').value, 'lines');
});

test('fresh line deletion uses the authoritative imported pose through a preview metadata reload', async () => {
    const f = fixture(true),
        key = 'Placeable List:80:fixture_wall',
        identity = `original:${key}`,
        original = { key, kind: 'placeable', model: 'fixture_wall', x: 304, y: 181, z: -0.47449183464050293, bearing: 0 };
    f.ctx.thingsTool.originals.push(original);
    // The shared session document and the asynchronously loaded preview list
    // are distinct sources. No z override: the original GFF pose is inherited.
    f.doc.originals = structuredClone(f.ctx.thingsTool.originals);
    f.ctx.selectionObjects = () => f.doc.objects();
    f.area.originals.moved[key] = { x: 281.36969929299653, y: 180.40512438118472, bearing: 0 };
    const before = structuredClone(f.area.toJSON({ exactObjects: true }));
    for (const keypress of ['Delete', 'Backspace']) {
        original.z = -0.47449183464050293;
        f.controller.pickLine(identity);
        // Reproduce the reported neighbouring double on an independent
        // catalogue reload; the authoritative document has not changed.
        original.z = -0.474491834640503;
        assert.notEqual(original.z, f.doc.find(identity).z);
        assert.equal(Math.fround(original.z), f.doc.find(identity).z);
        f.controller.refresh();
        assert.equal(f.controller.key({ key: keypress }), true);
        await Promise.resolve();
        assert.equal(f.sent.at(-1).type, 'remove');
        assert.deepEqual(f.sent.at(-1).members, [
            {
                identity,
                expected: { x: 281.36969929299653, y: 180.40512438118472, z: -0.47449183464050293, bearing: 0 },
            },
        ]);
        assert.deepEqual(f.area.originals.removed, [key]);
        assert.equal(f.area.undoStack.length, 1);
        f.doc.apply({ type: 'undo' });
        assert.deepEqual(f.area.toJSON({ exactObjects: true }), before);
    }
    f.controller.pickLine(identity);
    await f.controller.menuFor(identity)[0].run();
    assert.deepEqual(f.area.originals.removed, [key]);
    f.doc.apply({ type: 'undo' });
    assert.deepEqual(f.area.toJSON({ exactObjects: true }), before);
});

for (const host of [true, false]) {
    test(`Lines own move receipt advances only its current selection (${host ? 'host' : 'guest patch'})`, async () => {
        let hostDoc;
        const f = fixture(c => {
            const result = hostDoc.apply(c);
            if (!host && result.patch) f.doc.patch(JSON.parse(JSON.stringify(result.patch)));
            return { result };
        });
        const identity = 'original:door:7';
        f.ctx.thingsTool.originals[0].z = -0.47449183464050293;
        f.area.originals.moved['door:7'] = { x: 29.36969929299653, y: 30.40512438118472, bearing: 0 };
        hostDoc = host
            ? f.doc
            : new CanvasDocument(
                  Area.fromJSON(structuredClone(f.area.toJSON({ exactObjects: true }))),
                  structuredClone(f.ctx.thingsTool.originals),
              );
        f.ctx.selectionObjects = () => f.doc.objects();
        f.controller.pickLine(identity);
        const select = { type: 'select', identity };
        const pick = f.controller.beginLineCommand(select);
        assert.ok(pick);
        assert.equal(f.controller.finishLineCommand(pick, hostDoc.apply(select)), true);
        const move = { type: 'move', identity, x: 31.36969929299653, y: 31.40512438118472 };
        const token = f.controller.beginLineCommand(move);
        assert.ok(token);
        const result = hostDoc.apply(move);
        if (!host) f.doc.patch(JSON.parse(JSON.stringify(result.patch)));
        f.controller.refresh(); // redraw/patch occurs before the receipt
        await assert.rejects(f.controller.removeSelection(), /move to finish/);
        assert.equal(f.sent.length, 0);
        assert.equal(f.controller.finishLineCommand(token, JSON.parse(JSON.stringify(result))), true);
        const moved = structuredClone(hostDoc.area.toJSON({ exactObjects: true }));
        await f.controller.removeSelection();
        assert.deepEqual(f.sent[0].members[0].expected, {
            x: move.x,
            y: move.y,
            z: -0.47449183464050293,
            bearing: 0,
        });
        assert.deepEqual(hostDoc.area.originals.removed, ['door:7']);
        assert.equal(hostDoc.area.undoStack.length, 2);
        const undo = hostDoc.apply({ type: 'undo' });
        if (!host) f.doc.patch(JSON.parse(JSON.stringify(undo.patch)));
        assert.deepEqual(hostDoc.area.toJSON({ exactObjects: true }), moved);
        assert.deepEqual(f.doc.area.toJSON({ exactObjects: true }), moved);
    });
}

test('peer movement or removal does not rebase an existing line selection or an open menu', async () => {
    const f = fixture(true),
        identity = 'original:door:7';
    f.controller.pickLine(identity);
    const token = f.controller.beginLineCommand({ type: 'select', identity });
    const menu = f.controller.menuFor(identity)[0];
    // Even a delayed response to our select must not bless a peer's move.
    f.doc.apply({ type: 'move', identity, x: 29, y: 29 });
    f.controller.refresh();
    assert.equal(f.controller.finishLineCommand(token, f.doc.apply({ type: 'select', identity })), false);
    await assert.rejects(f.controller.removeSelection(), /Selection changed or was removed/);
    await menu.run();
    assert.match($('statusMsg').textContent, /Selection changed or was removed/);
    assert.equal(f.sent.length, 0);
    // A new right click is a new explicit hit, not the old left-click snapshot.
    const fresh = f.controller.menuFor(identity)[0];
    await fresh.run();
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].members[0].expected.x, 29);
    f.doc.apply({ type: 'undo' });
    f.controller.pickLine(identity);
    const oldMenu = f.controller.menuFor(identity)[0];
    f.doc.apply({ type: 'remove', identity });
    f.controller.refresh();
    await assert.rejects(f.controller.removeSelection(), /Selection changed or was removed/);
    await oldMenu.run();
    assert.equal(f.sent.length, 1);
});

test('a receipt from an earlier hit cannot override a newer line selection', async () => {
    const f = fixture(true);
    f.controller.pickLine('object:1');
    const token = f.controller.beginLineCommand({ type: 'select', identity: 'object:1' });
    f.controller.pickLine('original:door:7');
    assert.equal(f.controller.finishLineCommand(token, f.doc.apply({ type: 'select', identity: 'object:1' })), false);
    await f.controller.removeSelection();
    assert.equal(f.sent[0].members[0].identity, 'original:door:7');
    assert.equal(f.area.objects.length, 3);
});

test('same-name replacement invalidates an open menu and old line receipt; host checks map identity too', async () => {
    const f = fixture(true),
        identity = 'original:door:7';
    f.controller.pickLine(identity);
    const token = f.controller.beginLineCommand({ type: 'select', identity });
    const oldResult = f.doc.apply({ type: 'select', identity });
    const oldMenu = f.controller.menuFor(identity)[0],
        before = structuredClone(f.area.toJSON({ exactObjects: true })),
        replacement = Area.fromJSON(structuredClone(before));
    assert.equal(replacement.name, f.area.name);
    assert.equal(replacement.created, f.area.created);
    f.ctx.area = () => replacement;
    f.doc.area = replacement;
    await oldMenu.run();
    assert.match($('statusMsg').textContent, /Map changed/);
    assert.equal(f.controller.finishLineCommand(token, oldResult), false);
    assert.equal(f.controller.key({ key: 'Delete' }), false);
    assert.equal(f.sent.length, 0);
    assert.deepEqual(f.area.toJSON({ exactObjects: true }), before);
    assert.deepEqual(replacement.toJSON({ exactObjects: true }), before);
    f.controller.pickLine(identity);
    const expected = { x: 30, y: 30, z: 0, bearing: 0.4 };
    assert.deepEqual(f.controller.lineSelection, { identity, expected, busy: false });
    // Reconstructing an unchanged line selection cannot revive its old
    // context menu or selection receipt from the replaced Area instance.
    await oldMenu.run();
    assert.match($('statusMsg').textContent, /Map changed/);
    assert.equal(f.controller.finishLineCommand(token, oldResult), false);
    assert.equal(f.sent.length, 0);
    assert.throws(() => f.doc.apply({ type: 'remove', mapCreated: 'other-map', members: [{ identity, expected }] }), /Map changed/);
    assert.equal(replacement.undoStack.length, 0);
    await f.controller.removeSelection();
    assert.deepEqual(replacement.originals.removed, ['door:7']);
    assert.deepEqual(f.area.toJSON({ exactObjects: true }), before);
});
