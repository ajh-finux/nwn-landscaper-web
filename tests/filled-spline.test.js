// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument, assertFillPayload } = await import('../js/canvas-document.js');
const { filledSamples, filledOutline, insertAnchor } = await import('../js/paint-curve.js');
const { paintCurveEditor } = await import('../js/paint-curve-editor.js');
const THREE = await import('three');

const corner = (x, y) => ({ x, y, incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 } });
const polygon = pairs => pairs.map(([x, y]) => corner(x, y));
const rectangle = (x0, y0, x1, y1) =>
    polygon([
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
    ]);
const command = (anchors, options = {}) => ({
    type: 'brush',
    tool: 'paint',
    texture: options.texture ?? 'cobble',
    radius: 1,
    strength: 1,
    curve: { id: options.id ?? 'yard', base: options.base ?? null, version: options.version ?? 'v1', anchors, fill: true },
});
const action = (id, base, version, action) => ({ type: 'brush', tool: 'paint', curve: { id, base, version, action } });
const manual = (x, y, texture) => ({ type: 'brush', tool: 'paint', texture, radius: 0.5, strength: 1, points: [{ x, y, dt: 0.1 }] });
const sample = (a, x, y) => Math.round(y / 0.625) * a.nx + Math.round(x / 0.625);
const tex = (a, x, y) => a.palette[a.materials[sample(a, x, y)]];
const snapshot = a => structuredClone(a.toJSON());
const reopen = a => Area.fromJSON(JSON.parse(JSON.stringify(a)));
function paired(a) {
    const host = new CanvasDocument(a),
        guest = new CanvasDocument(reopen(a));
    return {
        host,
        guest,
        apply(c) {
            const result = host.apply(c);
            if (result.changed) guest.patch(result.patch);
            assert.deepEqual(guest.area.toJSON(), a.toJSON());
            return result;
        },
    };
}

test('128-node concave multi-building lot exceeds the old road cap, with exact fill and shared move/undo/reopen', () => {
    const a = Area.create('lot', 32, 'flat');
    const points = [
        [10, 10],
        [300, 10],
        [300, 300],
        [180, 300],
        [180, 180],
        [130, 180],
        [130, 300],
        [10, 300],
    ];
    const anchors = points.flatMap(([x, y], i) => {
        const [nx, ny] = points[(i + 1) % points.length];
        return Array.from({ length: 16 }, (_, j) => corner(x + ((nx - x) * j) / 16, y + ((ny - y) * j) / 16));
    });
    assert.equal(anchors.length, 128);
    a.objects = [
        { id: 1, model: 'house', x: 40, y: 40 },
        { id: 2, model: 'inn', x: 250, y: 250 },
    ];
    a.things = [{ id: 3, kind: 'door', x: 42, y: 40, fields: { LinkedTo: 'inside', LinkedToFlags: 2 } }];
    a.water = [{ i: 8, j: 8, level: 6, id: 1 }];
    const initial = snapshot(a);
    const expected = filledSamples(a, anchors);
    assert(expected.size > 100000);
    const { host, apply } = paired(a);
    const result = apply(command(anchors));
    assert(result.changed);
    assert.equal(result.patch.heights, undefined);
    for (let k = 0; k < a.materials.length; k++) assert.equal(a.materials[k], expected.has(k) ? 1 : 0);
    assert.equal(tex(a, 40, 40), 'cobble');
    assert.equal(tex(a, 250, 250), 'cobble');
    assert.equal(tex(a, 155, 250), 'grassMedium');
    assert.equal(tex(a, 5, 40), 'grassMedium');
    const created = snapshot(a);
    assert.deepEqual(reopen(a).toJSON(), created);
    assert.equal(host.apply(command(anchors, { base: 'v1', version: 'noop' })).changed, false);
    assert.equal(a.undoStack.length, 1);
    const moved = anchors.map(p => ({ ...p, x: p.x + 5, y: p.y + 5 }));
    apply(command(moved, { base: 'v1', version: 'v2' }));
    assert.equal(tex(a, 10, 40), 'grassMedium');
    assert.equal(tex(a, 305, 40), 'cobble');
    assert.equal(a.undoStack.length, 2);
    const afterMove = snapshot(a);
    apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), created);
    apply({ type: 'redo' });
    assert.deepEqual(a.toJSON(), afterMove);
    apply(action('yard', 'v2', 'v3', 'delete'));
    assert.equal(a.paintCurves.length, 0);
    assert.equal(
        a.materials.some(x => x !== 0),
        false,
    );
    for (const field of ['heights', 'water', 'objects', 'things', 'originals', 'groups'])
        assert.deepEqual(a.toJSON()[field], initial[field]);
    apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), afterMove);
});

test('closed curved outline, closing segment insertion, and invalid shapes are bounded and atomic', () => {
    const a = Area.create('curved', 4, 'flat'),
        doc = new CanvasDocument(a);
    const k = ((4 * (Math.SQRT2 - 1)) / 3) * 10;
    const ellipse = [
        [20, 10, k, 0],
        [30, 20, 0, k],
        [20, 30, -k, 0],
        [10, 20, 0, -k],
    ].map(([x, y, hx, hy]) => ({
        x,
        y,
        incoming: { x: -hx, y: -hy },
        outgoing: { x: hx, y: hy },
    }));
    const outline = filledOutline(a, ellipse);
    assert.deepEqual([outline[0].x, outline[0].y], [outline.at(-1).x, outline.at(-1).y]);
    assert(outline.length > 16);
    const interior = filledSamples(a, ellipse);
    assert(interior.has(sample(a, 20, 20)));
    assert(!interior.has(sample(a, 10, 10)));
    const inserted = insertAnchor(ellipse, 3, 0.5, true);
    assert.equal(inserted.length, 5);
    assert.deepEqual(
        [...filledSamples(a, inserted)].sort((x, y) => x - y),
        [...interior].sort((x, y) => x - y),
    );
    doc.apply(command(ellipse));
    assert.equal(tex(a, 20, 20), 'cobble');
    assert.equal(tex(a, 10, 10), 'grassMedium');
    const before = snapshot(a);
    const bad = [
        polygon([
            [5, 5],
            [30, 30],
            [5, 30],
            [30, 5],
        ]),
        polygon([
            [5, 5],
            [10, 5],
            [15, 5],
        ]),
        polygon([
            [5, 5],
            [5, 5],
            [15, 15],
        ]),
        Array.from({ length: 129 }, (_, i) => corner(i % 20, 10)),
    ];
    for (const anchors of bad) {
        assert.throws(() => doc.apply(command(anchors, { base: 'v1', version: 'bad' })));
        assert.deepEqual(a.toJSON(), before);
        assert.equal(a.undoStack.length, 1);
    }
    assert.throws(() => doc.apply(command(ellipse, { base: 'stale', version: 'bad' })), /changed/);
    assert.throws(
        () =>
            doc.apply({
                ...command(ellipse, { base: 'v1', version: 'bad' }),
                curve: { ...command(ellipse, { base: 'v1', version: 'bad' }).curve, fill: false },
            }),
        /fill/,
    );
    const road = command(ellipse, { id: 'road' });
    delete road.curve.fill;
    doc.apply(road);
    assert.equal(Object.hasOwn(a.paintCurves.at(-1), 'fill'), false);
});

for (const order of [
    ['yard', 'road'],
    ['road', 'yard'],
]) {
    test('mixed road/shape crossing, manual protection, Repaint and exact deletion: ' + order.join(', '), () => {
        const a = Area.create('mixed', 4, 'flat'),
            { apply } = paired(a);
        const anchors = rectangle(5, 5, 25, 25),
            shape = command(anchors);
        const road = command(
            [
                { x: 2.5, y: 15 },
                { x: 35, y: 15 },
            ],
            { id: 'road', texture: 'brick' },
        );
        delete road.curve.fill;
        apply(shape);
        apply(road);
        apply(manual(15, 15, 'moss'));
        apply(manual(10, 10, 'sand'));
        apply(manual(20, 20, 'cobble')); // same-colour relinquishment
        const clipped = snapshot(a);
        apply(command(rectangle(5, 5, 26.25, 25), { base: 'v1', version: 'v2' }));
        assert.equal(tex(a, 15, 15), 'moss');
        assert.equal(tex(a, 10, 10), 'sand');
        const edited = snapshot(a);
        apply({ type: 'undo' });
        assert.deepEqual(a.toJSON(), clipped);
        apply({ type: 'redo' });
        assert.deepEqual(a.toJSON(), edited);
        apply({ type: 'undo' });
        apply(action('yard', 'v1', 'v3', 'repaint'));
        assert.equal(tex(a, 15, 15), 'cobble');
        assert.equal(tex(a, 10, 10), 'cobble');
        assert.equal(tex(a, 16.25, 15), 'brick');
        apply(action('road', 'v1', 'v4', 'repaint'));
        assert.equal(tex(a, 15, 15), 'brick');
        const repaired = snapshot(a);
        const reopened = paired(reopen(a));
        for (const id of order) reopened.apply(action(id, id === 'yard' ? 'v3' : 'v4', 'deleted', 'delete'));
        assert.equal(tex(reopened.host.area, 15, 15), 'moss');
        assert.equal(tex(reopened.host.area, 10, 10), 'sand');
        assert.equal(tex(reopened.host.area, 20, 20), 'cobble');
        assert.equal(tex(reopened.host.area, 16.25, 15), 'grassMedium');
        reopened.apply({ type: 'undo' });
        reopened.apply({ type: 'undo' });
        assert.deepEqual(reopened.host.area.toJSON(), repaired);
    });
}

test('actual full grid fill and UTF-8 relay preflight; oversized edit restores undo and state', () => {
    const a = Area.create('full', 32, 'flat'),
        doc = new CanvasDocument(a);
    const result = doc.apply(command(rectangle(0, 0, 320, 320)));
    assert.equal(a.materials.length, 263169);
    assert(a.materials.every(x => x === 1));
    assert.equal(result.patch.materials.length, 263169);
    assert.equal(result.patch.heights, undefined);
    assert.doesNotThrow(() => assertFillPayload(a.toJSON(), result.patch, { changed: true }));
    const small = Area.create('wire', 3, 'flat'),
        other = new CanvasDocument(small);
    small.objects.push({ id: 1, model: 'house', x: 10, y: 10, name: 'é'.repeat(2200000) });
    const before = snapshot(small);
    assert.throws(() => other.apply(command(rectangle(5, 5, 25, 25))), /8 MiB/);
    assert.deepEqual(small.toJSON(), before);
    assert.equal(small.undoStack.length, 0);
    assert.equal(small.redoStack.length, 0);
    assert.equal(small.lastChange, undefined);
});

test('rectangle/ellipse preview follows selected texture, Cancel is local, whole-shape move and retry preserve identity', async () => {
    const a = Area.create('ui', 4, 'flat'),
        doc = new CanvasDocument(a);
    const scene = new THREE.Scene(),
        camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120);
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }), focus() {} };
    const slider = value => ({ value, addEventListener() {}, oninput() {} });
    const $ = id => document.getElementById(id);
    $('btnPaintCurve').setAttribute = () => {};
    let preview = null,
        texture = 'cobble',
        readonly = false,
        loseReceipt = false;
    const sent = [];
    const editor = paintCurveEditor(
        {
            view: {
                scene,
                camera,
                renderer: { domElement: canvas },
                setCurveFillPreview(samples, id) {
                    preview = { samples: new Set(samples), id };
                },
                clearCurveFillPreview() {
                    preview = null;
                },
            },
            area: () => a,
            picking: () => false,
            tool: () => 'paint',
            library: {
                catalog: [
                    { id: 'cobble', name: 'Cobble' },
                    { id: 'sand', name: 'Sand' },
                ],
            },
            sizeIn: slider(1),
            strengthIn: slider(1),
            paintTexture: () => texture,
            selectTexture(id) {
                texture = id;
            },
            readOnly: () => readonly,
        },
        async (c, op) => {
            sent.push({ c, op });
            if (loseReceipt) {
                loseReceipt = false;
                throw Error('lost receipt');
            }
            return doc.apply(c);
        },
    );
    const choose = kind => {
        $('paintCurveKind').value = kind;
        $('paintCurveKind').onchange();
    };
    const pointer = (x, y) => ({ clientX: x * 10, clientY: (40 - y) * 10, pointerId: 1 });
    const click = (x, y) => {
        editor.down(pointer(x, y), { x, y });
        editor.release();
    };
    $('btnPaintCurve').onclick();
    const before = snapshot(a);
    choose('rectangle');
    click(5, 5);
    click(25, 25);
    assert(preview.samples.has(sample(a, 15, 15)));
    assert(!preview.samples.has(sample(a, 30, 15)));
    assert.equal(preview.id, 'cobble');
    $('paintCurveMaterial').value = 'sand';
    $('paintCurveMaterial').onchange();
    assert.equal(preview.id, 'sand');
    assert.deepEqual(a.toJSON(), before);
    $('paintCurveCancel').onclick();
    assert.equal(preview, null);
    assert.equal(sent.length, 0);
    choose('ellipse');
    click(5, 5);
    click(25, 25);
    assert(preview.samples.has(sample(a, 15, 15)));
    assert(!preview.samples.has(sample(a, 5, 5)));
    readonly = true;
    await $('paintCurveApply').onclick();
    assert.equal(sent.length, 0);
    readonly = false;
    loseReceipt = true;
    await $('paintCurveApply').onclick();
    assert.equal(a.paintCurves.length, 0);
    await $('paintCurveApply').onclick();
    assert.deepEqual(sent[0], sent[1]);
    const saved = a.paintCurves[0];
    assert.equal(saved.fill, true);
    assert.equal($('paintCurveList').value, saved.id);
    assert.equal(preview, null);
    $('paintCurveMove').onclick();
    editor.down(pointer(15, 5), { x: 15, y: 5 });
    editor.move(pointer(20, 10), { x: 20, y: 10 });
    editor.release();
    assert.equal($('paintCurveRepaint').disabled, true);
    await $('paintCurveApply').onclick();
    assert.equal(a.paintCurves[0].id, saved.id);
    assert.equal(a.paintCurves[0].anchors[0].x, saved.anchors[0].x + 5);
    assert.equal(a.paintCurves[0].anchors[0].y, saved.anchors[0].y + 5);
    assert.equal($('paintCurveList').value, saved.id);
    await $('paintCurveRepaint').onclick();
    assert.equal(sent.at(-1).c.curve.action, 'repaint');
    await $('paintCurveDelete').onclick();
    assert.equal(a.paintCurves.length, 0);
    assert.equal(a.undoStack.length, 4);
    editor.reset();
});
