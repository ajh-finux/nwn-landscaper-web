// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { sampleCurve, handles, insertAnchor } = await import('../js/paint-curve.js');
const { paintCurveEditor } = await import('../js/paint-curve-editor.js');
const THREE = await import('three');

const anchors = [
    { x: 2.5, y: 5 },
    { x: 7.5, y: 5 },
    { x: 15, y: 12.5 },
];
const brush = {
    type: 'brush',
    tool: 'paint',
    texture: 'cobble',
    radius: 1.25,
    strength: 1,
    curve: { id: 'road', version: 'original', base: null, anchors },
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const area = () => Area.create('curves', 4, 'flat');
function bezier(points, i) {
    const vec = a => new THREE.Vector2(a.x, a.y);
    return new THREE.CubicBezierCurve(vec(points[i]), handles(points, i).outgoing, handles(points, i + 1).incoming, vec(points[i + 1]));
}

test('curves interpolate anchors, bound dab gaps and straighten two points', () => {
    const a = area();
    for (const input of [anchors, anchors.slice(0, 2), [anchors[0], anchors[0], anchors[2]]]) {
        const samples = sampleCurve(input, 0.25, a);
        for (const p of input) assert(samples.some(s => dist(p, s) < 1e-9));
        for (let i = 1; i < samples.length; i++) assert(dist(samples[i - 1], samples[i]) <= 0.2500001);
    }
    for (const p of sampleCurve(anchors.slice(0, 2), 0.2, a)) assert.equal(p.y.toFixed(8), '5.00000000');
    const bent = [{ ...anchors[0], outgoing: { x: 1, y: 4 } }, ...anchors.slice(1)];
    assert(bezier(bent, 0).getPoint(0.5).y > 6);
    const inserted = insertAnchor(bent, 0, 0.4);
    for (let i = 0; i <= 100; i++) {
        const t = i / 100;
        assert(
            dist(
                bezier(bent, 0).getPoint(t),
                t < 0.4 ? bezier(inserted, 0).getPoint(t / 0.4) : bezier(inserted, 1).getPoint((t - 0.4) / 0.6),
            ) < 1e-10,
        );
        assert(dist(bezier(bent, 1).getPoint(t), bezier(inserted, 2).getPoint(t)) < 1e-10);
    }
});

test('reopened curves reshape width and texture while preserving overlapping brush work, including same-colour strokes', () => {
    let host = new CanvasDocument(area());
    const guest = new CanvasDocument(Area.fromJSON(structuredClone(host.area.toJSON())));
    function apply(c) {
        const result = host.apply(c);
        assert(result.changed);
        guest.patch(result.patch);
        assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
    }
    apply(brush);
    assert.equal(host.area.undoStack.length, 1);
    const paint = (x, texture) => ({ type: 'brush', tool: 'paint', texture, radius: 0.625, strength: 1, points: [{ x, y: 5, dt: 0.1 }] });
    apply(paint(7.5, 'moss'));
    apply(paint(2.5, 'cobble'));
    host = new CanvasDocument(Area.fromJSON(JSON.parse(JSON.stringify(host.area))));
    const before = structuredClone(host.area.toJSON());
    const moved = {
        ...brush,
        radius: 2,
        texture: 'brick',
        curve: { ...brush.curve, version: 'revised', base: 'original', anchors: anchors.map(p => ({ x: p.x, y: p.y + 8 })) },
    };
    apply(moved);
    const tex = (x, y) => host.area.palette[host.area.materials[Math.round(y / 0.625) * host.area.nx + Math.round(x / 0.625)]];
    assert.equal(tex(2.5, 5), 'cobble');
    assert.equal(tex(7.5, 5), 'moss');
    assert.equal(tex(15, 12.5), host.area.palette[0]);
    assert.equal(tex(15, 20.625), 'brick');
    assert.equal(host.area.paintCurves[0].radius, 2);
    assert.throws(() => host.apply(moved), /changed/);
    assert.equal(host.area.undoStack.length, 1);
    apply({ type: 'undo' });
    assert.deepEqual(host.area.toJSON(), before);
    apply({ type: 'redo' });
    assert.equal(tex(15, 20.625), 'brick');
});

test('curve limits reject before any palette, ground or undo change', () => {
    const doc = new CanvasDocument(area()),
        before = structuredClone(doc.area.toJSON());
    for (const bad of [
        [],
        Array(49).fill(anchors[0]),
        [{ x: Infinity, y: 0 }, anchors[1]],
        [{ ...anchors[0], incoming: { x: NaN, y: 0 } }, anchors[1]],
    ]) {
        assert.throws(() => doc.apply({ ...brush, curve: { ...brush.curve, anchors: bad } }));
        assert.deepEqual(doc.area.toJSON(), before);
        assert.equal(doc.area.undoStack.length, 0);
    }
});

test('interactive anchors preview locally, cancel, reopen and only submit on commit', async () => {
    const host = new CanvasDocument(area()),
        scene = new THREE.Scene(),
        camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120);
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }), focus() {} };
    const slider = value => ({ value, addEventListener() {}, oninput() {} });
    const $ = id => document.getElementById(id);
    $('btnPaintCurve').setAttribute = () => {};
    const sent = [];
    const editor = paintCurveEditor(
        {
            view: { scene, camera, renderer: { domElement: canvas } },
            area: () => host.area,
            picking: () => false,
            tool: () => 'paint',
            library: { catalog: [{ id: 'cobble', name: 'Cobble' }] },
            sizeIn: slider(1),
            strengthIn: slider(1),
            paintTexture: () => 'cobble',
            selectTexture() {},
        },
        async c => {
            sent.push(c);
            host.apply(c);
        },
    );
    $('btnPaintCurve').onclick();
    function click(x, y) {
        editor.down({ clientX: x * 10, clientY: (40 - y) * 10, pointerId: 1 }, { x, y });
        editor.release();
    }
    click(5, 5);
    click(20, 5);
    assert.equal(scene.children.length, 1);
    assert.equal(sent.length, 0);
    assert(editor.key({ key: 'Escape' }));
    assert.equal(scene.children.length, 0);
    assert.equal(sent.length, 0);
    click(5, 5);
    click(20, 5);
    editor.down({ clientX: 125, clientY: 350, pointerId: 1 }, { x: 12.5, y: 5 });
    editor.move({ clientX: 125, clientY: 330, pointerId: 1 }, { x: 12.5, y: 7 });
    editor.release();
    assert.equal(sent.length, 0);
    assert(editor.doubleClick({ clientX: 125, clientY: 330 }));

    assert(editor.key({ key: 'Enter' }));
    await Promise.resolve();
    const bent = sent[0].curve.anchors;
    assert.equal(bent.length, 3);
    assert.deepEqual(
        bent.map(p => [+p.x.toFixed(2), +p.y.toFixed(2)]),
        [
            [5, 5],
            [12.5, 7],
            [20, 5],
        ],
    );
    assert.equal(scene.children.length, 0);
    $('paintCurveList').value = sent[0].curve.id;
    $('paintCurveList').onchange();
    const handle = handles(sent[0].curve.anchors, 0).outgoing;
    editor.down({ clientX: handle.x * 10, clientY: (40 - handle.y) * 10, pointerId: 1 }, handle);
    editor.move({ clientX: 90, clientY: 325, pointerId: 1 }, { x: 9, y: 7.5 });
    editor.release();
    assert.equal(sent.length, 1);
    $('paintCurveWidth').value = 7.5;
    $('paintCurveWidth').onchange();
    assert(editor.key({ key: 'Enter' }));
    await Promise.resolve();
    assert.equal(sent[1].radius, 3.75);
    assert.deepEqual(sent[1].curve.anchors[0].outgoing, { x: 4, y: 2.5 });
    assert.equal(sent[1].curve.base, sent[0].curve.version);
    editor.reset();
    assert.equal(scene.children.length, 0);
});

test('a 1 m road reaches both edges of a 320 m area and can be pulled after opening its save', () => {
    const host = new CanvasDocument(Area.create('wide', 32, 'flat'));
    const straight = [
        { x: 0, y: 160 },
        { x: 320, y: 160 },
    ];
    const create = { ...brush, radius: 1, strength: (0.5 - 0.35) / 0.65, curve: { ...brush.curve, anchors: straight } };
    host.apply(create);
    const reopened = new CanvasDocument(Area.fromJSON(JSON.parse(JSON.stringify(host.area))));
    const a = reopened.area;
    const at = (x, y) => a.materials[Math.round(y / 0.625) * a.nx + Math.round(x / 0.625)];
    const index = a.palette.indexOf('cobble');
    for (let i = 0; i < a.nx; i++) assert.equal(at(i * 0.625, 160), index);
    const pulled = insertAnchor(a.paintCurves[0].anchors, 0, 0.5);
    pulled[1].y += 20;
    reopened.apply({ ...create, curve: { id: 'road', base: 'original', version: 'pulled', anchors: pulled } });
    for (const [x, y] of [
        [0, 160],
        [160, 180],
        [320, 160],
    ])
        assert.equal(at(x, y), index);
    assert.equal(at(160, 160), 0);
    assert.equal(reopened.area.undoStack.length, 1);
});
