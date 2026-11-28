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
    assert.equal($('paintCurveRemoveNode').disabled, false);
    assert.deepEqual(f.a.toJSON(), before);
    assert.equal(f.sent.length, 0);
    assert(f.editor.key({ key: 'Enter' }));
    await Promise.resolve();
    assert.equal(f.sent[0].curve.id, 'north');
    assert.equal(f.sent[0].curve.base, 'original');
    assert.equal(f.a.paintCurves.find(c => c.id === 'north').anchors.length, 3);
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
