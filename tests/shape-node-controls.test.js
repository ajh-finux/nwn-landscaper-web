// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const THREE = await import('three');
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { curvePoint, filledSamples, generateShape, startingNodeCount } = await import('../js/paint-curve.js');
const { paintCurveEditor } = await import('../js/paint-curve-editor.js');
const $ = id => document.getElementById(id);
const a = { x: 5, y: 10 },
    b = { x: 35, y: 30 };
const close = (x, y, tolerance = 1e-6) => assert(Math.abs(x - y) < tolerance, `${x} differs from ${y}`);
const at = (area, x, y) => Math.round(y / 0.625) * area.nx + Math.round(x / 0.625);

test('ellipse starting counts give equal angles, bounded cubic approximation and filled noncrossing outlines', () => {
    const area = Area.create('shape', 4, 'flat');
    for (const end of [b, { x: 25, y: 30 }]) {
        const rx = (end.x - a.x) / 2,
            ry = (end.y - a.y) / 2,
            cx = a.x + rx,
            cy = a.y + ry;
        for (const n of [3, 4, 24, 128]) {
            const anchors = generateShape('ellipse', a, end, n);
            assert.equal(anchors.length, n);
            for (let i = 0; i < n; i++) {
                const angle = (2 * Math.PI * i) / n;
                close((anchors[i].x - cx) / rx, Math.sin(angle));
                close((anchors[i].y - cy) / ry, -Math.cos(angle));
                for (let j = 0; j <= 100; j++) {
                    const p = curvePoint(anchors, i, j / 100, true);
                    assert(Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1) < 0.002);
                }
            }
            const covered = filledSamples(area, anchors);
            assert(covered.has(at(area, cx, cy)));
            assert(!covered.has(at(area, a.x, a.y)));
        }
    }
    assert.equal(360 / startingNodeCount('ellipse', '24'), 15);
});

test('rectangles keep the exact four corners and unchanged footprint for odd and maximum counts', () => {
    const area = Area.create('shape', 4, 'flat');
    const base = filledSamples(area, generateShape('rectangle', a, b, 4));
    for (const n of [4, 5, 7, 23, 127, 128]) {
        const anchors = generateShape('rectangle', b, a, n);
        assert.equal(anchors.length, n);
        for (const [x, y] of [
            [a.x, a.y],
            [b.x, a.y],
            [b.x, b.y],
            [a.x, b.y],
        ])
            assert(anchors.some(p => p.x === x && p.y === y));
        assert(anchors.every(p => p.x === a.x || p.x === b.x || p.y === a.y || p.y === b.y));
        assert(anchors.every(p => p.x >= a.x && p.x <= b.x && p.y >= a.y && p.y <= b.y));
        assert.deepEqual(filledSamples(area, anchors), base);
    }
    const wide = generateShape('rectangle', { x: 2, y: 2 }, { x: 38, y: 5 }, 7);
    assert(wide.filter(p => p.x > 2 && p.x < 38).length === 3);
});

test('starting count rejects invalid, missing, fractional and out-of-range values', () => {
    for (const kind of ['ellipse', 'rectangle']) {
        for (const invalid of [undefined, null, '', ' ', NaN, Infinity, 'abc', 4.5, '4.5', 0, -1, 129, true, []])
            assert.throws(() => generateShape(kind, a, b, invalid), /whole number/);
        assert.throws(() => generateShape(kind, a, b, 2), /whole number/);
    }
    assert.throws(() => generateShape('rectangle', a, b, 3), /4–128/);
    assert.throws(() => generateShape('freeform', a, b, 4), /generated shapes/);
    assert.throws(() => generateShape('ellipse', a, a, 4), /opposite corner/);
});

function fixture() {
    const area = Area.create('shape', 4, 'flat'),
        doc = new CanvasDocument(area),
        scene = new THREE.Scene(),
        camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120);
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }), focus() {}, style: {} };
    const slider = value => ({ value, addEventListener() {}, oninput() {} });
    const state = { texture: 'cobble', readonly: false, connected: true, tool: 'paint', hold: null };
    const sent = [];
    $('btnPaintCurve').setAttribute = () => {};
    const editor = paintCurveEditor(
        {
            area: () => area,
            view: { scene, camera, renderer: { domElement: canvas } },
            picking: () => false,
            tool: () => state.tool,
            library: {
                catalog: [
                    { id: 'cobble', name: 'Cobble' },
                    { id: 'sand', name: 'Sand' },
                ],
            },
            sizeIn: slider(1),
            strengthIn: slider(1),
            paintTexture: () => state.texture,
            selectTexture: value => {
                state.texture = value;
            },
            readOnly: () => state.readonly,
            connected: () => state.connected,
        },
        async c => {
            sent.push(c);
            if (state.hold) await state.hold;
            return doc.apply(c);
        },
    );
    const event = (x, y) => ({ clientX: x * 10, clientY: (40 - y) * 10, pointerId: 1 });
    function click(x, y) {
        editor.down(event(x, y), { x, y });
        editor.release();
    }
    function choose(kind) {
        $('paintCurveKind').value = kind;
        $('paintCurveKind').onchange();
    }
    function count(value) {
        $('paintCurveStartingNodes').value = value;
        $('paintCurveStartingNodes').oninput();
    }
    function ghost() {
        return scene.children.flatMap(g => g.children).find(o => o.isPoints && o.material.size === 14);
    }
    $('btnPaintCurve').onclick();
    return { area, doc, scene, editor, event, click, choose, count, ghost, state, sent };
}

test('starting count and shape lock at first corner, invalid input leaves draft empty, texture survives', async () => {
    const f = fixture();
    f.choose('freeform');
    assert.equal($('paintCurveStartingNodesLabel').hidden, true);
    assert.match($('paintCurveStartingNodesHint').textContent, /clicking/);
    f.choose('ellipse');
    assert.equal($('paintCurveStartingNodes').value, '4');
    f.count('');
    f.click(5, 5);
    assert.equal(f.editor.hasPreview, false);
    assert.match($('statusMsg').textContent, /whole number/);
    f.count('24');
    assert.match($('paintCurveStartingNodesHint').textContent, /15°/);
    f.state.texture = 'sand';
    f.click(5, 5);
    assert.equal($('paintCurveStartingNodes').disabled, true);
    f.count('3');
    f.choose('rectangle');
    assert.equal($('paintCurveKind').value, 'ellipse');
    assert.equal($('paintCurveStartingNodes').value, '24');
    f.click(25, 25);
    f.count('4');
    assert.equal(f.sent.length, 0);
    assert.equal(f.area.paintCurves.length, 0);
    await $('paintCurveApply').onclick();
    const record = f.area.paintCurves[0];
    assert.equal(record.anchors.length, 24);
    assert.equal(record.texture, 'sand');
    assert.equal($('paintCurveStartingNodesLabel').hidden, true);
    f.count('128');
    assert.deepEqual(f.area.paintCurves[0], record);
    assert.equal(f.editor.hasPreview, false);
    f.editor.reset();
});

test('click insertion selects different and closing segments, preserves the draft on Escape and exact geometry', async () => {
    const f = fixture();
    f.choose('rectangle');
    f.click(5, 5);
    f.click(25, 25);
    const before = structuredClone(f.area.toJSON());
    const add = $('paintCurveAddNode');
    add.onclick();
    assert.equal(f.editor.inserting, true);
    f.editor.move(f.event(5, 17.3), { x: 5, y: 17.3 });
    const ghost = f.ghost();
    assert(ghost);
    close(ghost.geometry.attributes.position.getX(0), 5, 1e-5);
    close(40 - ghost.geometry.attributes.position.getZ(0), 17.3, 1e-5);
    f.editor.leave();
    assert(!f.ghost());
    f.click(5, 17.3);
    assert.equal(f.editor.inserting, false);
    add.onclick();
    f.click(13.7, 5);
    add.onclick();
    f.editor.move(f.event(25, 12), { x: 25, y: 12 });
    assert(f.ghost());
    assert(f.editor.key({ key: 'Escape' }));
    assert.equal(f.editor.inserting, false);
    assert(!f.ghost());
    assert(f.editor.hasPreview);
    assert.deepEqual(f.area.toJSON(), before);
    assert.equal(f.sent.length, 0);
    await $('paintCurveApply').onclick();
    const anchors = f.sent[0].curve.anchors;
    assert.equal(anchors.length, 6);
    close(anchors[1].x, 13.7, 1e-5);
    close(anchors[1].y, 5);
    close(anchors.at(-1).x, 5);
    close(anchors.at(-1).y, 17.3, 1e-5);
    assert.deepEqual(
        filledSamples(f.area, anchors),
        filledSamples(f.area, generateShape('rectangle', { x: 5, y: 5 }, { x: 25, y: 25 }, 4)),
    );
    assert.equal(f.area.undoStack.length, 1);
    f.editor.reset();
});

test('insertion guards cap, pending, readonly, disconnect and stale identity; double click remains available', async () => {
    const f = fixture();
    f.choose('ellipse');
    f.count('128');
    f.click(5, 5);
    f.click(25, 25);
    const add = $('paintCurveAddNode');
    assert.equal(add.disabled, true);
    add.onclick();
    assert.equal(f.editor.inserting, false);
    $('paintCurveCancel').onclick();
    f.choose('rectangle');
    f.click(5, 5);
    f.click(25, 25);
    f.state.readonly = true;
    add.onclick();
    assert.equal(f.editor.inserting, false);
    assert.equal(f.editor.doubleClick(f.event(10, 5)), false);
    f.state.readonly = false;
    f.state.connected = false;
    add.onclick();
    assert.equal(f.editor.inserting, false);
    f.state.connected = true;
    f.editor.refreshDelete();
    add.onclick();
    assert(f.editor.inserting);
    f.state.connected = false;
    f.editor.refreshDelete();
    assert.equal(f.editor.inserting, false);
    f.state.connected = true;
    f.editor.refreshDelete();
    assert(f.editor.doubleClick(f.event(15, 5)));
    let finish;
    f.state.hold = new Promise(resolve => {
        finish = resolve;
    });
    const pending = $('paintCurveApply').onclick();
    assert.equal(add.disabled, true);
    add.onclick();
    assert.equal(f.editor.inserting, false);
    assert.equal(f.editor.doubleClick(f.event(25, 15)), false);
    finish();
    await pending;
    assert.equal(f.area.paintCurves[0].anchors.length, 5);
    const record = f.area.paintCurves[0];
    f.area.paintCurves = [{ ...record, version: 'peer' }];
    add.onclick();
    assert.equal(f.editor.inserting, false);
    assert.match($('statusMsg').textContent, /changed/);
    f.editor.open(record.id);
    add.onclick();
    assert(f.editor.inserting);
    $('paintCurveClose').onclick();
    assert.equal(f.editor.inserting, false);
    assert.equal(f.scene.children.length, 0);
});
