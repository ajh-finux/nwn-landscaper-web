// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { paintCurveEditor } = await import('../js/paint-curve-editor.js');
const { selectSpines, roadSpines, waterHandles } = await import('../js/select-spines.js');
const { handles, sampleCurve } = await import('../js/paint-curve.js');
const { TOOLS } = await import('../js/tools.js');
const { ICONS } = await import('../js/icons.js');
const THREE = await import('three');
const $ = id => document.getElementById(id);
function fixture() {
    const doc = new CanvasDocument(Area.create('select', 4, 'flat'));
    for (const [id, y, radius] of [
        ['south', 5, 1],
        ['north', 20, 1.5],
    ])
        doc.apply({
            type: 'brush',
            tool: 'paint',
            texture: 'cobble',
            radius,
            strength: 1,
            curve: {
                id,
                base: null,
                version: 'original',
                anchors: [
                    { x: 5, y },
                    { x: 20, y },
                ],
            },
        });
    const a = doc.area,
        scene = new THREE.Scene(),
        camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120);
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    const rect = { left: 100, top: 50, width: 400, height: 400 };
    const canvas = { getBoundingClientRect: () => rect, focus() {} };
    const slider = value => ({ value, addEventListener() {}, oninput() {} });
    let tool = 'select',
        texture = 'cobble';
    const sent = [];
    const ctx = {
        area: () => a,
        view: { scene, camera, renderer: { domElement: canvas } },
        tool: () => tool,
        selectTool: t => (tool = t),
        picking: () => false,
        library: { catalog: [{ id: 'cobble', name: 'Cobble' }] },
        sizeIn: slider(1),
        strengthIn: slider(1),
        paintTexture: () => texture,
        selectTexture: t => (texture = t),
    };
    $('btnPaintCurve').setAttribute = () => {};
    const editor = paintCurveEditor(ctx, async command => {
        sent.push(command);
        doc.apply(command);
    });
    const selection = selectSpines(ctx, [roadSpines(ctx, editor), waterHandles(ctx)]);
    selection.refresh();
    function event(x, y, height = a.heightAt(x, y) + 0.18) {
        const v = new THREE.Vector3(x, height, a.sizeY - y).project(camera);
        return { clientX: rect.left + ((1 + v.x) * rect.width) / 2, clientY: rect.top + ((1 - v.y) * rect.height) / 2, pointerId: 1 };
    }
    return { doc, a, ctx, scene, camera, rect, sent, editor, selection, event };
}

test('Select is a normal root tool and selection opens the right road without painting or adding undo', () => {
    assert.equal(TOOLS.select.label, 'Select');
    assert.equal(TOOLS.select.key, 'v');
    assert(ICONS.select);
    const f = fixture(),
        before = structuredClone(f.a.toJSON()),
        steps = f.a.undoStack.length;
    assert.equal(f.scene.children.length, 1);
    assert.equal(f.selection.down(f.event(12, 20)), true);
    assert.equal($('paintCurveList').value, 'north');
    assert.equal(f.ctx.tool(), 'select');
    assert.equal(+$('paintCurveWidth').value, 3);
    assert.equal($('paintCurveTools').hidden, false);
    assert.equal(f.scene.children.length, 2); // all other spines remain alongside the bright editor
    assert.equal(f.selection.down(f.event(35, 35)), 'empty');
    assert.equal($('paintCurveTools').hidden, true);
    assert.equal(f.scene.children.length, 1);
    assert.equal(f.sent.length, 0);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.a.undoStack.length, steps);
    f.selection.key({ key: 'Escape' });
    assert.deepEqual(f.a.toJSON(), before);
});

test('node options preview insertion/removal and apply only to the selected record', async () => {
    const f = fixture(),
        before = structuredClone(f.a.toJSON());
    f.selection.down(f.event(12, 20));
    assert.equal($('paintCurveRemoveNode').disabled, true);
    $('paintCurveRemoveNode').onclick();
    $('paintCurveAddNode').onclick();
    assert.equal(f.editor.inserting, true);
    assert.equal($('paintCurveRemoveNode').disabled, true);
    assert.equal(f.selection.down(f.event(8, 20)), false);
    f.editor.down(f.event(8, 20), { x: 8, y: 20 });
    assert.equal(f.editor.inserting, false);
    assert.equal($('paintCurveRemoveNode').disabled, false);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.sent.length, 0);
    assert(f.editor.key({ key: 'Enter' }));
    await Promise.resolve();
    assert.equal(f.sent[0].curve.id, 'north');
    assert.equal(f.sent[0].curve.base, 'original');
    assert.equal(f.a.paintCurves.find(c => c.id === 'north').anchors.length, 3);
    assert(Math.abs(f.a.paintCurves.find(c => c.id === 'north').anchors[1].x - 8) < 0.0001);
    assert.equal(f.a.paintCurves.find(c => c.id === 'south').anchors.length, 2);
    const original = sampleCurve(before.paintCurves.find(c => c.id === 'north').anchors, 0.2, f.a);
    const inserted = sampleCurve(f.a.paintCurves.find(c => c.id === 'north').anchors, 0.2, f.a);
    for (const p of inserted) assert(Math.abs(p.y - 20) < 1e-10);
    assert.equal(original[0].x, inserted[0].x);
    assert.equal(original.at(-1).x, inserted.at(-1).x);
    assert.equal($('paintCurveList').value, 'north');
    $('paintCurveRemoveNode').onclick();
    assert.equal(f.sent.length, 1);
    assert.equal(f.a.paintCurves.find(c => c.id === 'north').anchors.length, 3);
    f.selection.key({ key: 'Escape' });
    assert.equal(f.a.paintCurves.find(c => c.id === 'north').anchors.length, 3);
});

test('picking uses the current camera projection and refresh follows genuine saved spines', () => {
    const f = fixture(),
        before = structuredClone(f.a.toJSON());
    f.camera.zoom = 1.7;
    f.camera.updateProjectionMatrix();
    f.camera.position.set(25, 38, 32);
    f.camera.lookAt(20, 5, 20);
    f.camera.updateMatrixWorld();
    f.rect.left = 230;
    f.rect.top = 70;
    f.rect.width = 650;
    f.rect.height = 480;
    f.selection.down(f.event(12, 5));
    assert.equal($('paintCurveList').value, 'south');
    f.a.paintCurves = f.a.paintCurves.filter(c => c.id !== 'south');
    f.selection.refresh();
    assert.equal($('paintCurveTools').hidden, true);
    assert.match($('selectionSummary').textContent, /1 editable/);
    f.a.paintCurves = [
        ...f.a.paintCurves,
        {
            ...before.paintCurves[0],
            id: 'new',
            anchors: [
                { x: 25, y: 10 },
                { x: 35, y: 10 },
            ],
        },
    ];
    f.selection.refresh();
    f.selection.down(f.event(30, 10));
    assert.equal($('paintCurveList').value, 'new');
});

test('draft handles remain selectable away from the saved spine and cancel leaves source untouched', () => {
    const f = fixture(),
        before = structuredClone(f.a.toJSON());
    f.selection.down(f.event(12, 20));
    f.editor.down(f.event(5, 20), { x: 5, y: 20 });
    f.editor.move(f.event(5, 26), { x: 5, y: 26 });
    f.editor.release();
    assert.equal(f.selection.down(f.event(5, 26)), false);
    assert(f.editor.hit(f.event(5, 26)));
    f.selection.key({ key: 'Escape' });
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.sent.length, 0);
});

test('water shows real seed/bounds and level without creating a fictitious centreline', () => {
    const f = fixture();
    f.a.water = [{ i: 40, j: 40, level: 8, bounds: [36, 36, 44, 44] }];
    const before = structuredClone(f.a.toJSON());
    f.selection.refresh();
    f.selection.down(f.event(25, 25, 8.18));
    assert.equal($('selectionWater').hidden, false);
    assert.match($('selectionWaterInfo').textContent, /8.00 m/);
    assert.equal($('paintCurveTools').hidden, true);
    assert.equal(f.ctx.tool(), 'select');
    assert.equal(f.selection.key({ key: 'Delete' }), true);
    assert.match($('statusMsg').textContent, /not this selected line or water body/);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.sent.length, 0);
    $('selectionWaterEdit').onclick();
    assert.equal(f.ctx.tool(), 'water');
});

test('remapped road node keys edit only the preview and cancel preserves map and undo', t => {
    const f = fixture(),
        before = structuredClone(f.a.toJSON()),
        steps = f.a.undoStack.length;
    return import('../js/keybindings.js').then(({ bindings }) => {
        const previous = bindings.serialize();
        t.after(() => bindings.load(previous));
        bindings.apply({ 'curve.add': ['Ctrl+j'], 'curve.remove': ['Ctrl+k'] });
        $('paintCurveAddNode').click = () => $('paintCurveAddNode').onclick();
        $('paintCurveRemoveNode').click = () => $('paintCurveRemoveNode').onclick();
        f.selection.down(f.event(12, 20));
        assert.equal(f.editor.key({ key: 'j', ctrlKey: true }), true);
        assert.equal(f.editor.inserting, true);
        f.editor.down(f.event(15, 20), { x: 15, y: 20 });
        assert.equal($('paintCurveRemoveNode').disabled, false);
        assert.equal(f.editor.key({ key: 'j' }), false);
        assert.equal(f.editor.key({ key: 'k', ctrlKey: true }), true);
        assert.equal($('paintCurveRemoveNode').disabled, true);
        f.editor.key({ key: 'Escape' });
        assert.deepEqual(f.a.toJSON(), before);
        assert.equal(f.a.undoStack.length, steps);
        assert.equal(f.sent.length, 0);
    });
});

test('real Vector2 road handles follow terrain height instead of the Vector2 height alias', () => {
    const f = fixture();
    for (let j = 0; j < f.a.ny; j++) for (let i = 0; i < f.a.nx; i++) f.a.heights[j * f.a.nx + i] = 3 + i * 0.03 + j * 0.02;
    const north = f.a.paintCurves.find(curve => curve.id === 'north');
    const control = handles(north.anchors, 0).outgoing;
    assert(control instanceof THREE.Vector2);
    assert.equal(control.height, control.y); // Three exposes y through this getter.
    const before = structuredClone(f.a.toJSON()),
        steps = f.a.undoStack.length;
    f.selection.refresh();
    let vertices = 0;
    for (const child of f.scene.children[0].children) {
        const positions = child.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
            const x = positions.getX(i),
                y = f.a.sizeY - positions.getZ(i);
            const expected = f.a.heightAt(x, y) + 0.18;
            assert(
                Math.abs(positions.getY(i) - expected) < 1e-5,
                `Road vertex at ${x},${y} has height ${positions.getY(i)}; expected ${expected}`,
            );
            vertices++;
        }
    }
    assert(vertices > 20);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.a.undoStack.length, steps);
});

for (const host of [true, false]) {
    test(`registered Select pointer/key routes saved road Delete and Repaint through ${host ? 'host' : 'guest'} authority`, async t => {
        const { initCanvas } = await import('../js/shared-canvas.js');
        const { initPlace } = await import('../js/place.js');
        const { shared } = await import('../js/canvas-state.js');
        const previous = { ...shared };
        t.after(() => Object.assign(shared, previous));
        t.mock.method(globalThis, 'setInterval', () => 0);
        const keys = [];
        t.mock.method(document, 'addEventListener', (type, fn, capture) => {
            if (type === 'keydown' && capture) keys.push(fn);
        });
        Object.assign(shared, { active: false, host: false, connected: false });
        sessionStorage.removeItem('landscaper.canvas');
        const f = fixture(),
            listeners = new Map();
        const canvas = f.ctx.view.renderer.domElement;
        canvas.addEventListener = (type, fn) => listeners.set(type, fn);
        canvas.setPointerCapture = () => {};
        f.ctx.view.controls = { addEventListener() {}, target: new THREE.Vector3(20, 0, 20) };
        f.ctx.view.select = () => {};
        f.ctx.view.pick = (x, y) => ({ x: (x - f.rect.left) / 10, y: 40 - (y - f.rect.top) / 10 });
        f.ctx.view.pickObject = f.ctx.view.pickThing = () => null;
        let viewing = false;
        Object.assign(f.ctx, {
            readOnly: () => viewing || shared.active,
            canvasReadOnly: () => viewing,
            thingsTool: { originals: [], refresh() {} },
            refreshAll: () => shared.refreshSelection(),
        });
        document.body = document.createElement('body');
        document.body.style.setProperty = () => {};
        globalThis.innerHeight = 900;
        $('btnPaintCurve').setAttribute = $('canvasChatResize').setAttribute = () => {};
        $('paintCurveRemoveNode').click = () => $('paintCurveRemoveNode').onclick();
        initPlace(f.ctx);
        await initCanvas(f.ctx);
        Object.assign(shared, { active: true, host, connected: true });
        const authority = host ? f.doc : new CanvasDocument(Area.fromJSON(structuredClone(f.a.toJSON())));
        const sent = [];
        shared.run = async c => {
            sent.push(c);
            const result = authority.apply(c);
            if (!host) f.doc.patch(result.patch);
            f.ctx.refreshAll();
            return { result };
        };
        shared.refreshSelection();
        const hit = f.event(12, 20);
        const menu = () => shared.selectSplineMenu(hit.clientX, hit.clientY);
        assert.deepEqual(
            menu().map(item => item.label),
            ['Edit spline', 'Delete spline'],
        );
        assert(menu().every(item => !item.disabled)); // local readOnly is true in shared mode
        assert.equal(sent.length, 0);
        viewing = true;
        assert(menu().every(item => item.disabled));
        viewing = false;
        shared.connected = false;
        assert(menu().every(item => item.disabled));
        shared.connected = true;
        function pointer(type, x, y) {
            listeners.get(type)({ ...f.event(x, y), type, button: 0, preventDefault() {}, stopImmediatePropagation() {} });
        }
        function key(key = 'Delete', extra = {}) {
            let stopped = false;
            for (const fn of keys) {
                fn({
                    key,
                    target: { closest: () => null },
                    preventDefault() {},
                    stopImmediatePropagation() {
                        stopped = true;
                    },
                    ...extra,
                });
                if (stopped) break;
            }
            return stopped;
        }
        const open = () => {
            pointer('pointerdown', 12, 20);
            pointer('pointerup', 12, 20);
            assert.equal($('paintCurveList').value, 'north');
        };
        open();
        const before = structuredClone(f.a.toJSON());
        assert.equal(key('Delete', { target: { closest: () => ({}) } }), false);
        assert.equal(key('Delete', { target: { closest: selector => (selector === '#canvasChat' ? {} : null) } }), false);
        assert.equal(key('Delete', { isComposing: true }), false);
        assert.equal(key('Delete', { target: { isContentEditable: true, closest: () => null } }), false);
        const query = document.querySelector;
        try {
            document.querySelector = selector => (selector === 'dialog[open]' ? {} : null);
            assert.equal(key('Delete'), false);
        } finally {
            document.querySelector = query;
        }
        assert.equal(key('Delete', { repeat: true }), true);
        viewing = true;
        assert.equal(key(), true);
        viewing = false;
        shared.connected = false;
        assert.equal(key(), true);
        shared.connected = true;
        // Starting a drag must not remove the road before the pointer is released.
        pointer('pointerdown', 5, 20);
        assert.equal(key(), true);
        pointer('pointerup', 5, 20);
        assert.equal(sent.length, 0);
        $('paintCurveAddNode').onclick();
        pointer('pointermove', 8, 20);
        pointer('pointerdown', 8, 20);
        pointer('pointerup', 8, 20);
        assert.equal(key('Delete', { shiftKey: true }), true);
        $('paintCurveAddNode').onclick();
        pointer('pointerdown', 17, 20);
        pointer('pointerup', 17, 20);
        $('paintCurveAddNode').onclick();
        assert.equal(key('Escape'), true); // cancels insertion, not the modified draft
        assert.equal($('paintCurveList').value, 'north');
        assert.equal(key(), true); // a modified preview is not silently discarded
        assert.equal(sent.length, 0);
        assert.deepEqual(f.a.toJSON(), before);
        // An Apply receipt is pending: Delete must neither submit nor clear the draft.
        const run = shared.run;
        let rejectApply;
        shared.run = c => {
            assert.equal(c.curve.action, undefined);
            return new Promise((_, reject) => {
                rejectApply = reject;
            });
        };
        assert.equal(key('Enter'), true);
        assert.equal(key(), true);
        assert.equal($('paintCurveDelete').disabled, true);
        assert.equal($('paintCurveRepaint').disabled, true);
        await $('paintCurveRepaint').onclick();
        assert.equal(sent.length, 0);
        rejectApply(new Error('Test rejected Apply'));
        await Promise.resolve();
        await Promise.resolve();
        shared.run = run;
        assert.equal($('paintCurveList').value, 'north');
        $('paintCurveCancel').onclick();
        open();
        // A peer changed the road version since it was selected.
        const saved = f.a.paintCurves;
        f.a.paintCurves = saved.map(c => (c.id === 'north' ? { ...c, version: 'peer' } : c));
        assert.equal(key(), true);
        assert.match($('statusMsg').textContent, /changed/);
        await $('paintCurveRepaint').onclick();
        assert.match($('statusMsg').textContent, /changed/);
        assert.equal(sent.length, 0);
        f.a.paintCurves = saved;
        $('paintCurveCancel').onclick();
        open();
        // Repaint via the actual button wired by initCanvas, with the same shared
        // authority guard as deletion. A manual brush clipped the north road.
        const clip = { type: 'brush', tool: 'paint', texture: 'moss', radius: 0.5, strength: 1, points: [{ x: 10, y: 20, dt: 0.1 }] };
        const clippedResult = authority.apply(clip);
        if (!host) f.doc.patch(clippedResult.patch);
        shared.refreshSelection();
        const clipped = structuredClone(f.a.toJSON());
        const clippedSteps = authority.area.undoStack.length;
        const repaint = $('paintCurveRepaint');
        assert.equal(repaint.disabled, false);
        viewing = true;
        await repaint.onclick();
        viewing = false;
        shared.connected = false;
        await repaint.onclick();
        shared.connected = true;
        pointer('pointerdown', 5, 20);
        await repaint.onclick();
        pointer('pointerup', 5, 20);
        $('paintCurveAddNode').onclick();
        pointer('pointerdown', 8, 20);
        pointer('pointerup', 8, 20);
        assert.equal(repaint.disabled, true);
        await repaint.onclick();
        assert.equal(sent.length, 0);
        $('paintCurveCancel').onclick();
        open();
        // A rejected receipt leaves selection, preview and version usable.
        shared.run = async c => {
            assert.equal(c.curve.action, 'repaint');
            throw new Error('Test rejected Repaint');
        };
        await repaint.onclick();
        assert.match($('statusMsg').textContent, /Test rejected Repaint/);
        assert.equal(repaint.disabled, false);
        assert.equal($('paintCurveList').value, 'north');
        assert.deepEqual(f.a.toJSON(), clipped);
        let finish, delayedPatch;
        shared.run = async c => {
            sent.push(c);
            await new Promise(resolve => {
                finish = resolve;
            });
            const result = authority.apply(c);
            if (host) f.ctx.refreshAll();
            else delayedPatch = result.patch; // receipt can precede guest polling
            return { result };
        };
        const pending = repaint.onclick();
        assert.equal(repaint.disabled, true);
        await repaint.onclick();
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].curve, { action: 'repaint', id: 'north', base: 'original', version: sent[0].curve.version });
        finish();
        await pending;
        if (!host) {
            assert.equal(repaint.disabled, true);
            await repaint.onclick();
            assert.equal(sent.length, 1);
            assert.deepEqual(f.a.toJSON(), clipped);
            f.doc.patch(delayedPatch);
            f.ctx.refreshAll();
        }
        assert.equal(f.a.palette[f.a.materials[32 * f.a.nx + 16]], 'cobble');
        assert.equal(authority.area.undoStack.length, clippedSteps + 1);
        assert.equal(f.ctx.tool(), 'select');
        assert.equal($('paintCurveList').value, 'north');
        assert.equal(repaint.disabled, false);
        assert.deepEqual(f.a.toJSON(), authority.area.toJSON());
        // Undo proves restoration, then reset the clip to reuse the earlier deletion assertions.
        const undoRepaint = authority.apply({ type: 'undo' });
        if (!host) f.doc.patch(undoRepaint.patch);
        assert.deepEqual(f.a.toJSON(), clipped);
        const undoClip = authority.apply({ type: 'undo' });
        if (!host) f.doc.patch(undoClip.patch);
        assert.deepEqual(f.a.toJSON(), before);
        shared.run = run;
        sent.length = 0;
        $('paintCurveCancel').onclick();
        open();
        const steps = authority.area.undoStack.length;
        assert.equal(key('Backspace'), true);
        await Promise.resolve();
        assert.equal(sent.length, 1);
        assert.equal(sent[0].type, 'brush');
        assert.equal(sent[0].curve.action, 'delete');
        assert.equal(sent[0].curve.id, 'north');
        assert.equal(sent[0].curve.base, 'original');
        assert.equal(authority.area.undoStack.length, steps + 1);
        assert.deepEqual(
            f.a.paintCurves.map(c => c.id),
            ['south'],
        );
        assert.equal(f.ctx.tool(), 'select');
        assert.equal($('paintCurveTools').hidden, true);
        assert.deepEqual(f.a.toJSON(), authority.area.toJSON());
        const undo = authority.apply({ type: 'undo' });
        if (!host) f.doc.patch(undo.patch);
        assert.deepEqual(f.a.toJSON(), before);
        shared.refreshSelection();
        open();
        await $('paintCurveDelete').onclick();
        assert.equal(sent.length, 2);
        assert.equal(sent[1].curve.id, 'north');
        assert.deepEqual(
            f.a.paintCurves.map(c => c.id),
            ['south'],
        );
    });
}

test('gear preview guard distinguishes a clean saved road from active, dirty, new and pending drafts', async () => {
    const f = fixture(),
        before = structuredClone(f.a.toJSON());
    assert.equal(f.editor.hasPreview, false);
    assert.equal(f.editor.open('north'), true);
    assert.equal(f.editor.hasPreview, false);
    f.editor.down(f.event(5, 20), { x: 5, y: 20 });
    assert.equal(f.editor.hasPreview, true);
    f.editor.release();
    assert.equal(f.editor.hasPreview, false);
    $('paintCurveAddNode').onclick();
    assert.equal(f.editor.hasPreview, true);
    assert.deepEqual(f.a.toJSON(), before);
    f.editor.reset();
    assert.equal(f.editor.hasPreview, false);
    f.editor.open('north');
    assert.equal(f.editor.hasPreview, false);
    f.ctx.strengthIn.value = 0.5;
    assert.equal(f.editor.hasPreview, true);
    f.editor.reset();
    $('btnPaintCurve').onclick();
    assert.equal(f.editor.hasPreview, false);
    f.editor.down(f.event(8, 8), { x: 8, y: 8 });
    f.editor.release();
    assert.equal(f.editor.hasPreview, true);
    f.editor.reset();
    assert.equal(f.editor.hasPreview, false);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.sent.length, 0);

    let resolve;
    const pending = paintCurveEditor(
        f.ctx,
        () =>
            new Promise(r => {
                resolve = r;
            }),
    );
    f.ctx.selectTool('select');
    pending.open('north');
    assert.equal(pending.hasPreview, false);
    $('paintCurveApply').onclick();
    assert.equal(pending.hasPreview, true);
    resolve();
    await Promise.resolve();
    assert.equal(pending.hasPreview, false);
});

test('generated stream patches expose one saved spline, while ordinary water keeps its own handle', () => {
    const f = fixture();
    f.doc.apply({
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        curve: {
            id: 'generated-stream',
            version: 'v1',
            base: null,
            authoringOnly: true,
            featureKind: 'stream',
            layerId: 'water',
            anchors: [
                { x: 5, y: 12.5 },
                { x: 20, y: 12.5 },
            ],
            profile: { width: 4, height: 1, side: 'both', density: 0.5, blocking: false },
        },
    });
    // Model the core's saved ownership metadata without importing generation code.
    const stream = f.a.paintCurves.find(c => c.id === 'generated-stream');
    stream.generation = { kind: 'stream', version: 1 };
    const patches = Array.from({ length: 64 }, (_, k) => ({
        i: 8 + (k % 16),
        j: 18 + Math.floor(k / 16),
        level: 0.5,
        bounds: [8 + (k % 16), 18 + Math.floor(k / 16), 8 + (k % 16), 18 + Math.floor(k / 16)],
        authoringCurveId: stream.id,
    }));
    const ordinary = { i: 40, j: 40, level: 8, bounds: [36, 36, 44, 44] };
    f.a.water = [...patches, ordinary];

    const curves = roadSpines(f.ctx, f.editor)();
    assert.equal(curves.filter(c => c.id === 'road:generated-stream').length, 1);
    const water = waterHandles(f.ctx)();
    assert.deepEqual(
        water.map(w => w.id),
        ['water:40:40:36,36,44,44'],
    );
    f.selection.refresh();
    assert.match($('selectionSummary').textContent, /^4 editable/); // two legacy roads, one stream, one ordinary water body
    assert.equal(f.selection.down(f.event(12, 12.5)), true);
    assert.equal(f.selection.selectedId, 'road:generated-stream');
    assert.equal($('paintCurveList').value, stream.id);
    assert.equal($('selectionWater').hidden, true);
    assert.equal($('paintCurveTools').hidden, false);
    f.selection.down(f.event(25, 25, 8.18));
    assert.equal(f.selection.selectedId, water[0].id);
    assert.equal($('selectionWater').hidden, false);
    assert.match($('selectionWaterInfo').textContent, /8.00 m/);
    $('selectionWaterEdit').onclick();
    assert.equal(f.ctx.tool(), 'water');
    assert.equal(f.sent.length, 0);

    // The filter does not hide ordinary or unmatched water records.
    f.a.water.push({ ...ordinary, i: 48, authoringCurveId: 'unknown-curve' });
    assert.equal(waterHandles(f.ctx)().length, 2);
});

test('owned lake patches do not create standalone editable water handles', () => {
    const f = fixture();
    const corners = [
        [25, 25],
        [35, 25],
        [35, 35],
        [25, 35],
    ].map(([x, y]) => ({
        x,
        y,
        incoming: { x: 0, y: 0 },
        outgoing: { x: 0, y: 0 },
    }));
    f.doc.apply({
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        curve: {
            id: 'lake',
            version: 'v1',
            base: null,
            authoringOnly: true,
            generate: true,
            featureKind: 'lake',
            layerId: 'water',
            anchors: corners,
            fill: true,
            profile: { width: 4, height: 2, bankWidth: 2, waterMode: 'source', waterLevel: 5 },
        },
    });
    assert(f.a.water.some(b => b.authoringCurveId === 'lake'));
    f.a.water.push({ i: 1, j: 1, level: 6, bounds: [1, 1, 2, 2] });
    assert.equal(waterHandles(f.ctx)().length, 1);
    assert.equal(roadSpines(f.ctx, f.editor)().filter(entry => entry.id === 'road:lake').length, 1);
});

test('spline context hit is inert until chosen, and deletion uses the existing saved-curve command', async () => {
    const f = fixture(),
        before = structuredClone(f.a.toJSON()),
        steps = f.a.undoStack.length;
    const items = f.selection.contextItems(f.event(12, 20), () => true);
    assert.deepEqual(
        items.map(i => i.label),
        ['Edit spline', 'Delete spline'],
    );
    assert.equal(f.selection.selectedId, null);
    assert.equal(f.sent.length, 0);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.a.undoStack.length, steps);
    assert.deepEqual(
        f.selection.contextItems(f.event(35, 35), () => true),
        [],
    );
    items[0].run();
    assert.equal(f.selection.selectedId, 'road:north');
    assert.equal($('paintCurveList').value, 'north');
    assert.equal(f.ctx.tool(), 'select');
    assert.equal(f.sent.length, 0);
    await items[1].run();
    assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].curve.action, 'delete');
    assert.equal(f.sent[0].curve.id, 'north');
    assert.equal(f.sent[0].curve.base, 'original');
    assert.equal(f.a.undoStack.length, steps + 1);
});

test('spline context actions recheck access and record version without selecting stale or unavailable targets', () => {
    const f = fixture(),
        event = f.event(12, 20);
    let writable = false;
    const menu = () => f.selection.contextItems(event, () => writable);
    const blocked = menu();
    assert(blocked.every(i => i.disabled));
    blocked[0].run();
    assert.equal(f.selection.selectedId, null);
    writable = true;
    const items = menu();
    const north = f.a.paintCurves.find(c => c.id === 'north');
    north.version = 'changed'; // even an in-place update must invalidate the captured target
    items[0].run();
    items[1].run();
    assert.equal(f.selection.selectedId, null);
    assert.equal(f.sent.length, 0);
    assert.deepEqual(menu(), []);
    f.selection.refresh();
    const fresh = menu();
    writable = false;
    fresh[1].run();
    assert.equal(f.sent.length, 0);
    assert.equal(f.selection.selectedId, null);
});

test('hidden or locked spline layers cannot open or execute a stale context menu', async () => {
    const { createAuthoringLayers } = await import('../js/authoring-layers.js');
    const f = fixture();
    f.a.authoringLayers ??= createAuthoringLayers();
    const base = f.a.authoringLayers.layers.find(l => l.id === 'base');
    const menu = () => f.selection.contextItems(f.event(12, 20), () => true);
    for (const property of ['visible', 'locked']) {
        const previous = base[property];
        const items = menu();
        assert.equal(items.length, 2);
        base[property] = !previous;
        assert.deepEqual(menu(), []);
        items[0].run();
        items[1].run();
        assert.equal(f.selection.selectedId, null);
        assert.equal(f.sent.length, 0);
        f.selection.refresh();
        assert.deepEqual(menu(), []);
        base[property] = previous;
        f.selection.refresh();
    }
});
