// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { sampleCurve, handles, insertAnchor, generateShape, curvePoint, roadSamples } = await import('../js/paint-curve.js');
const { paintCurveEditor } = await import('../js/paint-curve-editor.js');
const THREE = await import('three');
const { defaultDrawProfile } = await import('../js/draw-tools.js');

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
    assert(editor.key({ key: 'Delete' }));
    assert.match($('statusMsg').textContent, /saved road/);
    assert.equal($('paintCurveDelete').disabled, true);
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

const removeRoad = (id, base = 'original') => ({
    type: 'brush',
    tool: 'paint',
    curve: { action: 'delete', id, base, version: 'removed' },
});

for (const order of [
    ['road', 'cross'],
    ['cross', 'road'],
]) {
    test(`delete crossing roads in order ${order.join(', ')} restores clean ground and manual paint through save and undo`, () => {
        let host = new CanvasDocument(area());
        host.area.objects.push({ id: 1, model: 'tree', x: 5, y: 5 });
        host.area.water.push({ i: 50, j: 50, level: 2, id: 1 });
        const base = structuredClone(host.area.toJSON());
        const horizontal = [
            { x: 2.5, y: 10 },
            { x: 20, y: 10 },
        ];
        const vertical = [
            { x: 10, y: 2.5 },
            { x: 10, y: 20 },
        ];
        host.apply({ ...brush, curve: { ...brush.curve, anchors: horizontal } });
        host.apply({ ...brush, texture: 'brick', curve: { ...brush.curve, id: 'cross', anchors: vertical } });
        for (const [x, y, texture] of [
            [10, 10, 'moss'],
            [5, 10, 'cobble'],
            [10, 15, 'brick'],
        ])
            host.apply({ type: 'brush', tool: 'paint', texture, radius: 0.5, strength: 1, points: [{ x, y, dt: 0.1 }] });
        host = new CanvasDocument(Area.fromJSON(JSON.parse(JSON.stringify(host.area))));
        const guest = new CanvasDocument(Area.fromJSON(structuredClone(host.area.toJSON())));
        const snap = () => structuredClone(host.area.toJSON());
        const tex = (x, y) => host.area.palette[host.area.materials[Math.round(y / 0.625) * host.area.nx + Math.round(x / 0.625)]];
        const apply = c => {
            const result = host.apply(c);
            assert.equal(result.changed, true);
            guest.patch(result.patch);
            assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
        };
        const before = snap();
        const palette = [...host.area.palette];
        const clean = palette[0];
        apply(removeRoad(order[0]));
        assert.deepEqual(
            host.area.paintCurves.map(c => c.id),
            [order[1]],
        );
        assert.equal(tex(9.375, 10), order[1] === 'road' ? 'cobble' : 'brick');
        assert.equal(tex(10, 10), 'moss');
        assert.equal(tex(5, 10), 'cobble'); // manual same-colour stroke
        assert.equal(tex(10, 15), 'brick');
        const middle = snap();
        apply(removeRoad(order[1]));
        assert.equal(host.area.paintCurves.length, 0);
        assert.equal(tex(9.375, 10), clean);
        assert.equal(tex(15, 10), clean);
        assert.equal(tex(10, 5), clean);
        assert.equal(tex(10, 10), 'moss');
        assert.equal(tex(5, 10), 'cobble');
        assert.equal(tex(10, 15), 'brick');
        assert.deepEqual(host.area.palette, palette);
        assert.deepEqual(host.area.toJSON().objects, base.objects);
        assert.deepEqual(host.area.toJSON().water, base.water);
        assert.deepEqual(host.area.toJSON().heights, base.heights);
        assert.equal(host.area.undoStack.length, 2);
        const after = snap();
        apply({ type: 'undo' });
        assert.deepEqual(snap(), middle);
        apply({ type: 'undo' });
        assert.deepEqual(snap(), before);
        apply({ type: 'redo' });
        apply({ type: 'redo' });
        assert.deepEqual(snap(), after);
        assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(host.area))).toJSON(), after);
    });
}

test('stale or invalid whole-road deletion changes no record, material, palette or undo', () => {
    const doc = new CanvasDocument(area());
    doc.apply(brush);
    const before = structuredClone(doc.area.toJSON());
    for (const c of [
        removeRoad('missing'),
        removeRoad('road', 'stale'),
        removeRoad('road', null),
        { ...removeRoad('road'), tool: 'raise' },
        { ...removeRoad('road'), tool: 'pullRoad' },
        { ...removeRoad('road'), conversion: {} },
        { ...removeRoad('road'), points: [{ x: 5, y: 5, dt: 0.1 }] },
        { ...removeRoad('road'), texture: 'unrelated' },
        { ...removeRoad('road'), curve: { ...removeRoad('road').curve, anchors } },
        { ...removeRoad('road'), curve: { ...removeRoad('road').curve, version: 'original' } },
    ]) {
        assert.throws(() => doc.apply(c));
        assert.deepEqual(doc.area.toJSON(), before);
        assert.equal(doc.area.undoStack.length, 1);
    }
    const saved = doc.area.paintCurves;
    doc.area.paintCurves = [...saved, structuredClone(saved[0])];
    const duplicate = structuredClone(doc.area.toJSON());
    assert.throws(() => doc.apply(removeRoad('road')), /Ambiguous/);
    assert.deepEqual(doc.area.toJSON(), duplicate);
    assert.equal(doc.area.undoStack.length, 1);
    doc.area.paintCurves = saved;
    doc.apply(removeRoad('road'));
    assert.throws(() => doc.apply(removeRoad('road')));
    assert.equal(doc.area.undoStack.length, 2);
});

test('deleting a fully manually protected road still removes its record in one undo step', () => {
    const doc = new CanvasDocument(area());
    doc.apply(brush);
    const a = doc.area;
    doc.apply({ type: 'brush', tool: 'paint', texture: 'moss', radius: 25, strength: 1, points: [{ x: 8, y: 8, dt: 0.1 }] });
    const before = structuredClone(a.toJSON());
    const deletion = doc.apply(removeRoad('road'));
    assert.equal(deletion.changed, true);
    assert.equal(deletion.patch.rect, null);
    assert.equal(a.paintCurves.length, 0);
    assert.equal(a.undoStack.length, 3);
    doc.apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), before);
});

const repaint = (id = 'road', base = 'original', version = 'repainted') => ({
    type: 'brush',
    tool: 'paint',
    curve: { action: 'repaint', id, base, version },
});
const at = (a, x, y) => Math.round(y / 0.625) * a.nx + Math.round(x / 0.625);
const materialAt = (a, x, y) => a.palette[a.materials[at(a, x, y)]];
const manual = (x, y, texture) => ({ type: 'brush', tool: 'paint', radius: 0.5, strength: 1, texture, points: [{ x, y, dt: 0.1 }] });

test('Repaint repairs manual clips without changing Apply no-op, and restores the captured manual underlay on later move or delete', () => {
    const host = new CanvasDocument(area()),
        a = host.area;
    a.objects.push({ id: 1, model: 'tree', x: 5, y: 5 });
    a.water.push({ i: 50, j: 50, level: 2, id: 1 });
    host.apply(brush);
    host.apply(manual(7.5, 5, 'moss'));
    host.apply(manual(2.5, 5, 'cobble')); // same colour still relinquishes ownership
    const clipped = structuredClone(a.toJSON()),
        steps = a.undoStack.length;
    assert.equal(host.apply({ ...brush, curve: { ...brush.curve, base: 'original', version: 'ordinary' } }).changed, false);
    assert.deepEqual(a.toJSON(), clipped);
    assert.equal(a.undoStack.length, steps);
    const guest = new CanvasDocument(Area.fromJSON(structuredClone(clipped)));
    function apply(c) {
        const result = host.apply(c);
        assert.equal(result.changed, true);
        guest.patch(result.patch);
        assert.deepEqual(guest.area.toJSON(), a.toJSON());
    }
    apply(repaint());
    assert.equal(materialAt(a, 7.5, 5), 'cobble');
    assert.equal(a.undoStack.length, steps + 1);
    assert.deepEqual(a.paintCurves[0].anchors, clipped.paintCurves[0].anchors);
    for (const field of ['heights', 'water', 'objects', 'things', 'originals', 'palette'])
        assert.deepEqual(a.toJSON()[field], clipped[field]);
    const repaired = structuredClone(a.toJSON());
    assert.equal(host.apply({ ...brush, curve: { ...brush.curve, base: 'repainted', version: 'ordinary-after' } }).changed, false);
    assert.deepEqual(a.toJSON(), repaired);
    assert.equal(a.undoStack.length, steps + 1);
    apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), clipped);
    apply({ type: 'redo' });
    assert.deepEqual(a.toJSON(), repaired);
    for (const command of [
        removeRoad('road', 'repainted'),
        { ...brush, curve: { ...brush.curve, base: 'repainted', version: 'moved', anchors: anchors.map(p => ({ x: p.x, y: p.y + 8 })) } },
    ]) {
        const reopened = new CanvasDocument(Area.fromJSON(JSON.parse(JSON.stringify(a))));
        reopened.apply(command);
        assert.equal(materialAt(reopened.area, 7.5, 5), 'moss');
        assert.equal(materialAt(reopened.area, 2.5, 5), 'cobble');
        assert.equal(materialAt(reopened.area, 15, 12.5), a.palette[0]);
    }
    host.apply(manual(7.5, 5, 'sand'));
    host.apply(removeRoad('road', 'repainted'));
    assert.equal(materialAt(a, 7.5, 5), 'sand');
});

for (const order of [
    ['road', 'cross'],
    ['cross', 'road'],
]) {
    test(`Repaint preserves the crossing's layer and both deletion orders: ${order.join(', ')}`, () => {
        const doc = new CanvasDocument(area()),
            a = doc.area;
        doc.apply({
            ...brush,
            curve: {
                ...brush.curve,
                anchors: [
                    { x: 2.5, y: 10 },
                    { x: 20, y: 10 },
                ],
            },
        });
        doc.apply({
            ...brush,
            texture: 'brick',
            curve: {
                ...brush.curve,
                id: 'cross',
                anchors: [
                    { x: 10, y: 2.5 },
                    { x: 10, y: 20 },
                ],
            },
        });
        doc.apply(manual(10, 10, 'moss'));
        doc.apply(manual(5, 10, 'sand'));
        const cross = structuredClone(a.paintCurves[1]);
        doc.apply(repaint());
        assert.deepEqual(a.paintCurves[1], cross);
        assert.equal(materialAt(a, 9.375, 10), 'brick'); // still-owned upper layer
        assert.equal(materialAt(a, 10, 10), 'cobble'); // both roads relinquished this sample
        assert.equal(materialAt(a, 5, 10), 'cobble');
        assert.equal(materialAt(a, 10, 5), 'brick');
        for (const id of order) doc.apply(removeRoad(id, id === 'road' ? 'repainted' : 'original'));
        assert.equal(materialAt(a, 9.375, 10), a.palette[0]);
        assert.equal(materialAt(a, 10, 10), 'moss');
        assert.equal(materialAt(a, 5, 10), 'sand');
    });
}

test('Repaint restores exact saved mixed-material runs without expanding a converted road', () => {
    const doc = new CanvasDocument(area()),
        a = doc.area;
    a.palette.push('brick', 'cobble');
    const k = at(a, 5, 5),
        j = at(a, 10, 5);
    a.materials[k] = 1;
    a.materials[j] = 2;
    a.paintCurves = [
        {
            ...brush.curve,
            texture: 'cobble',
            radius: 1,
            strength: 1,
            runs: [
                [k, 1, 0, 1],
                [j, 1, 0, 2],
            ],
        },
    ];
    doc.apply(manual(5, 5, 'moss'));
    doc.apply(repaint());
    assert.equal(a.materials[k], 1);
    assert.equal(a.materials[j], 2);
    assert.equal(a.materials[at(a, 7.5, 5)], 0);
    doc.apply(removeRoad('road', 'repainted'));
    assert.equal(materialAt(a, 5, 5), 'moss');
    assert.equal(a.materials[j], 0);
});

test('Repaint rejects stale, missing, duplicate and malformed saved identities or mixed commands without mutation', () => {
    const doc = new CanvasDocument(area()),
        a = doc.area;
    doc.apply(brush);
    const before = structuredClone(a.toJSON());
    for (const c of [
        repaint('missing'),
        repaint('road', 'stale'),
        repaint('road', null),
        repaint('road', 'original', 'original'),
        { ...repaint(), tool: 'pullRoad' },
        { ...repaint(), texture: 'moss' },
        { ...repaint(), curve: { ...repaint().curve, anchors } },
    ]) {
        assert.throws(() => doc.apply(c));
        assert.deepEqual(a.toJSON(), before);
        assert.equal(a.undoStack.length, 1);
    }
    const saved = a.paintCurves;
    a.paintCurves = [...saved, structuredClone(saved[0])];
    const duplicate = structuredClone(a.toJSON());
    assert.throws(() => doc.apply(repaint()), /Ambiguous/);
    assert.deepEqual(a.toJSON(), duplicate);
    a.paintCurves = [{ ...saved[0], runs: [[-1, 1, 0]] }];
    const malformed = structuredClone(a.toJSON());
    assert.throws(() => doc.apply(repaint()), /footprint/);
    assert.deepEqual(a.toJSON(), malformed);
    assert.equal(a.undoStack.length, 1);
});

for (const order of [
    ['road', 'cross'],
    ['cross', 'road'],
]) {
    test(`repainting both clipped crossings in order ${order.join(', ')} retains the manual underlay and original layer order`, () => {
        const doc = new CanvasDocument(area()),
            a = doc.area;
        doc.apply({
            ...brush,
            curve: {
                ...brush.curve,
                anchors: [
                    { x: 2.5, y: 10 },
                    { x: 20, y: 10 },
                ],
            },
        });
        doc.apply({
            ...brush,
            texture: 'brick',
            curve: {
                ...brush.curve,
                id: 'cross',
                anchors: [
                    { x: 10, y: 2.5 },
                    { x: 10, y: 20 },
                ],
            },
        });
        doc.apply(manual(10, 10, 'moss'));
        for (const id of order) doc.apply(repaint(id));
        assert.deepEqual(
            a.paintCurves.map(c => c.id),
            ['road', 'cross'],
        );
        assert.equal(materialAt(a, 10, 10), 'brick');
        const repaired = structuredClone(a.toJSON());
        // Both removal orders must recover the manual paint, not a departed road.
        for (const removal of [order, [...order].reverse()]) {
            const reopened = new CanvasDocument(Area.fromJSON(structuredClone(repaired)));
            for (const id of removal) reopened.apply(removeRoad(id, 'repainted'));
            assert.equal(materialAt(reopened.area, 10, 10), 'moss');
            assert.equal(materialAt(reopened.area, 9.375, 10), a.palette[0]);
        }
    });
}

test('soft paint is restored beneath a curve and shared through repaint, deletion and region undo', () => {
    let host = new CanvasDocument(area());
    const guest = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    const apply = c => {
        const result = host.apply(c);
        assert.equal(result.changed, true);
        guest.patch(result.patch);
        assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
        return result.patch;
    };
    const soft = (x, y, texture) => ({
        type: 'brush',
        tool: 'paint',
        texture,
        radius: 3,
        strength: 1,
        softness: 1,
        points: [{ x, y, dt: 0.1 }],
    });
    assert.ok(apply(soft(5, 5, 'moss')).blend.some(v => v > 0));
    const before = host.area.blend.slice();
    apply(brush);
    assert.ok(host.area.paintCurves[0].runs.some(r => r[4] > 0));
    assert.notDeepEqual(host.area.blend, before);
    const road = host.area.toJSON();
    apply({ type: 'undo' });
    assert.deepEqual(host.area.blend, before);
    apply({ type: 'redo' });
    assert.deepEqual(host.area.toJSON(), road);
    host = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    apply(soft(5, 5, 'sand'));
    const clipped = host.area.blend.slice();
    const clippedPaint = host.area.materials.slice();
    apply({ type: 'brush', tool: 'paint', curve: { id: 'road', action: 'repaint', base: 'original', version: 'repainted' } });
    apply({ type: 'brush', tool: 'paint', curve: { id: 'road', action: 'delete', base: 'repainted', version: 'deleted' } });
    const k = 8 * host.area.nx + 8;
    assert.equal(host.area.blend[k], clipped[k]);
    assert.equal(host.area.materials[k], clippedPaint[k]);
    assert.equal(host.area.paintCurves.length, 0);
});

test('shared soft brush carries the halo through patch, undo, redo and reopen', () => {
    const host = new CanvasDocument(area());
    const guest = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    const old = host.area.band.blend.slice();
    const apply = cmd => {
        const r = host.apply(cmd);
        assert.ok(r.changed);
        assert.ok(r.patch.bandRuns?.length);
        guest.patch(r.patch);
        assert.deepEqual(guest.area.band.blend, host.area.band.blend);
        assert.deepEqual(guest.area.band.materials, host.area.band.materials);
    };
    apply({ type: 'brush', tool: 'paint', texture: 'moss', radius: 3, strength: 1, softness: 1, points: [{ x: 0, y: 10, dt: 0.1 }] });
    const painted = host.area.band.blend.slice();
    assert.notDeepEqual(painted, old);
    apply({ type: 'undo' });
    assert.deepEqual(host.area.band.blend, old);
    apply({ type: 'redo' });
    assert.deepEqual(host.area.band.blend, painted);
    assert.deepEqual(Area.fromJSON(host.area.toJSON()).band.blend, painted);
});

test('closed outlines preserve their closing edge, road width, ownership and exact host/guest round trips', () => {
    const host = new CanvasDocument(area()),
        a = host.area,
        guest = new CanvasDocument(Area.fromJSON(structuredClone(a.toJSON())));
    const initial = structuredClone(a.toJSON());
    const rectangle = generateShape('rectangle', { x: 5, y: 5 }, { x: 25, y: 25 }, 4);
    const outline = { ...brush, radius: 1, curve: { ...brush.curve, anchors: rectangle, closed: true } };
    function apply(c) {
        const result = host.apply(c);
        assert.equal(result.changed, true);
        guest.patch(result.patch);
        assert.deepEqual(guest.area.toJSON(), a.toJSON());
    }
    apply(outline);
    const painted = structuredClone(a.toJSON());
    assert.equal(a.paintCurves[0].closed, true);
    assert.equal(Object.hasOwn(a.paintCurves[0], 'fill'), false);
    assert.equal(materialAt(a, 5, 15), 'cobble'); // last-to-first edge
    assert.equal(materialAt(a, 5.625, 15), 'cobble'); // road width
    assert.equal(materialAt(a, 15, 15), a.palette[0]); // no interior fill
    assert.deepEqual(
        new Set(Array.from(a.materials).flatMap((v, k) => (v === a.palette.indexOf('cobble') ? [k] : []))),
        roadSamples(a, rectangle, 1, 1, true),
    );
    assert.equal(host.apply({ ...outline, curve: { ...outline.curve, base: 'original', version: 'unchanged' } }).changed, false);
    for (const mode of [{ fill: true }, {}]) {
        assert.throws(
            () => host.apply({ ...outline, curve: { id: 'road', base: 'original', version: 'convert', anchors: rectangle, ...mode } }),
            /Cannot change a saved curve/,
        );
        assert.deepEqual(a.toJSON(), painted);
        assert.equal(a.undoStack.length, 1);
    }
    apply(manual(5, 15, 'moss'));
    const clipped = structuredClone(a.toJSON());
    apply(repaint());
    const repaired = structuredClone(a.toJSON());
    assert.equal(materialAt(a, 5, 15), 'cobble');
    apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), clipped);
    apply({ type: 'redo' });
    assert.deepEqual(a.toJSON(), repaired);
    const reopened = new CanvasDocument(Area.fromJSON(JSON.parse(JSON.stringify(a))));
    assert.deepEqual(reopened.area.toJSON(), repaired);
    const moved = {
        ...outline,
        curve: { ...outline.curve, base: 'repainted', version: 'moved', anchors: rectangle.map(p => ({ ...p, x: p.x + 5 })) },
    };
    reopened.apply(moved);
    assert.equal(materialAt(reopened.area, 5, 15), 'moss');
    assert.equal(materialAt(reopened.area, 10, 15), 'cobble');
    reopened.apply(removeRoad('road', 'moved'));
    assert.equal(materialAt(reopened.area, 10, 15), initial.palette[0]);
    apply(removeRoad('road', 'repainted'));
    assert.equal(materialAt(a, 5, 15), 'moss');
    assert.equal(materialAt(a, 25, 15), initial.palette[0]);
    assert.equal(a.paintCurves.length, 0);
    apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), repaired);
});

test('generated ellipse closing segment can be subdivided exactly with fill off, including more than 48 anchors', () => {
    const a = area();
    const ellipse = generateShape('ellipse', { x: 5, y: 5 }, { x: 25, y: 25 }, 64);
    const closing = ellipse.length - 1;
    const split = insertAnchor(ellipse, closing, 0.4, true);
    assert.equal(split.length, 65);
    for (let i = 0; i <= 100; i++) {
        const t = i / 100;
        const expected = curvePoint(ellipse, closing, t, true);
        const actual = t < 0.4 ? curvePoint(split, closing, t / 0.4, true) : curvePoint(split, closing + 1, (t - 0.4) / 0.6, true);
        assert(dist(expected, actual) < 1e-9);
    }
    const host = new CanvasDocument(a);
    host.apply({ ...brush, curve: { ...brush.curve, closed: true, anchors: split } });
    assert.equal(a.paintCurves[0].anchors.length, 65);
    assert.equal(materialAt(a, 15, 15), a.palette[0]);
});

test('closed outline and old filled shape preserve crossing order and restore their own paint on deletion', () => {
    for (const first of ['road', 'lot']) {
        const host = new CanvasDocument(area()),
            a = host.area;
        const outline = {
            ...brush,
            curve: { ...brush.curve, closed: true, anchors: generateShape('rectangle', { x: 5, y: 5 }, { x: 25, y: 25 }, 4) },
        };
        const filled = {
            ...brush,
            texture: 'brick',
            curve: {
                ...brush.curve,
                id: 'lot',
                fill: true,
                anchors: generateShape('rectangle', { x: 15, y: 10 }, { x: 30, y: 20 }, 4),
            },
        };
        for (const c of first === 'road' ? [outline, filled] : [filled, outline]) host.apply(c);
        assert.equal(materialAt(a, 25, 15), first === 'road' ? 'brick' : 'cobble');
        const guest = new CanvasDocument(Area.fromJSON(JSON.parse(JSON.stringify(a))));
        assert.deepEqual(guest.area.toJSON(), a.toJSON());
        assert.equal(guest.area.paintCurves.find(c => c.id === 'lot').fill, true);
        assert.equal(
            Object.hasOwn(
                guest.area.paintCurves.find(c => c.id === 'lot'),
                'closed',
            ),
            false,
        );
        const receipt = host.apply(removeRoad(first));
        guest.patch(receipt.patch);
        assert.deepEqual(guest.area.toJSON(), a.toJSON());
        assert.equal(materialAt(a, 25, 15), first === 'road' ? 'brick' : 'cobble');
        host.apply(removeRoad(first === 'road' ? 'lot' : 'road'));
        assert.equal(materialAt(a, 25, 15), a.palette[0]);
    }
});

test('Fill checkbox previews a closed road exactly, keeps shape controls and locks saved paint mode', async () => {
    const host = new CanvasDocument(area()),
        guest = new CanvasDocument(Area.fromJSON(structuredClone(host.area.toJSON()))),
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
    let preview = new Set();
    const editor = paintCurveEditor(
        {
            view: {
                scene,
                camera,
                renderer: { domElement: canvas },
                setCurveFillPreview(samples) {
                    preview = new Set(samples);
                },
                clearCurveFillPreview() {
                    preview.clear();
                },
            },
            area: () => guest.area,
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
            const receipt = host.apply(c);
            if (receipt.changed) guest.patch(receipt.patch);
            return receipt;
        },
    );
    $('btnPaintCurve').onclick();
    $('paintCurveKind').value = 'rectangle';
    $('paintCurveKind').onchange();
    const fill = $('paintCurveFill');
    assert.equal(fill.checked, true);
    assert.equal($('paintCurveWidthLabel').hidden, true);
    function click(x, y) {
        editor.down({ clientX: x * 10, clientY: (40 - y) * 10, pointerId: 1 }, { x, y });
        editor.release();
    }
    click(5, 5);
    click(25, 25);
    const middle = at(guest.area, 15, 15);
    assert(preview.has(middle));
    fill.checked = false;
    fill.onchange();
    assert.equal($('paintCurveWidthLabel').hidden, false);
    assert.equal($('paintCurveShapeActions').hidden, false);
    assert.equal($('paintCurveMove').disabled, false);
    assert.equal(preview.has(middle), false);
    assert(preview.has(at(guest.area, 5, 15)));
    const wider = at(guest.area, 6.875, 15);
    assert.equal(preview.has(wider), false);
    $('paintCurveWidth').value = 4;
    $('paintCurveWidth').onchange();
    assert(preview.has(wider));
    assert.equal(preview.has(middle), false);
    assert(editor.doubleClick({ clientX: 50, clientY: 250 }));
    const exact = new Set(preview);
    assert.equal(sent.length, 0);
    await $('paintCurveApply').onclick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].curve.closed, true);
    assert.equal(Object.hasOwn(sent[0].curve, 'fill'), false);
    assert.equal(sent[0].curve.anchors.length, 5);
    assert.equal(sent[0].radius, 2);
    assert.deepEqual(
        exact,
        new Set(Array.from(host.area.materials).flatMap((v, k) => (v === host.area.palette.indexOf('cobble') ? [k] : []))),
    );
    assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
    assert.equal(fill.disabled, true);
    assert.equal(fill.checked, false);
    fill.checked = true;
    fill.onchange();
    assert.equal(fill.checked, false);
    assert.equal(editor.hasPreview, false);
    await $('paintCurveApply').onclick();
    assert.equal(host.area.undoStack.length, 1);
    assert(editor.open(sent[0].curve.id));
    assert.equal(fill.checked, false);
    assert.equal(fill.disabled, true);
    assert.equal($('paintCurveWidthLabel').hidden, false);
    const legacy = {
        ...brush,
        curve: {
            ...brush.curve,
            id: 'old-lot',
            fill: true,
            anchors: generateShape('rectangle', { x: 10, y: 10 }, { x: 20, y: 20 }, 4),
        },
    };
    guest.patch(host.apply(legacy).patch);
    const saved = structuredClone(guest.area.toJSON());
    assert(editor.open('old-lot'));
    assert.equal(fill.checked, true);
    assert.equal(fill.disabled, true);
    assert.equal($('paintCurveWidthLabel').hidden, true);
    fill.checked = false;
    fill.onchange();
    assert.equal(fill.checked, true);
    assert.equal(editor.hasPreview, false);
    await $('paintCurveApply').onclick();
    assert.deepEqual(guest.area.toJSON(), saved);
    assert.deepEqual(host.area.toJSON(), saved);
    editor.reset();
});

test('closed outline restores blended underlay along its closing edge through shared region undo, repaint, move and deletion', () => {
    let host = new CanvasDocument(area());
    const guest = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    const apply = c => {
        const result = host.apply(c);
        assert.equal(result.changed, true);
        guest.patch(result.patch);
        assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
        return result.patch;
    };
    const soft = texture => ({
        type: 'brush',
        tool: 'paint',
        texture,
        radius: 3,
        strength: 1,
        softness: 1,
        points: [{ x: 3.75, y: 15, dt: 0.1 }],
    });
    const rectangle = generateShape('rectangle', { x: 5, y: 5 }, { x: 25, y: 25 }, 4);
    const outline = { ...brush, radius: 1, curve: { ...brush.curve, anchors: rectangle, closed: true } };
    apply(soft('moss'));
    const k = at(host.area, 5, 15);
    const before = structuredClone(host.area.toJSON());
    const underBlend = host.area.blend[k];
    const underMaterial = host.area.materials[k];
    const band = host.area.band;
    const halo = {
        nx: band.nx,
        ny: band.ny,
        heights: band.heights.slice(),
        materials: band.materials.slice(),
        blend: band.blend.slice(),
    };
    assert.ok(underBlend > 0);
    assert.ok(apply(outline).blend.length);
    assert.equal(host.area.blend[k], 0);
    assert.equal(materialAt(host.area, 5, 15), 'cobble');
    assert.ok(host.area.paintCurves[0].runs.some(r => r[0] <= k && k < r[0] + r[1] && r[4] === underBlend));
    const painted = structuredClone(host.area.toJSON());
    apply({ type: 'undo' });
    assert.deepEqual(host.area.toJSON(), before);
    apply({ type: 'redo' });
    assert.deepEqual(host.area.toJSON(), painted);
    host = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    assert.equal(host.area.paintCurves[0].closed, true);

    const moved = {
        ...outline,
        curve: { ...outline.curve, base: 'original', version: 'moved', anchors: rectangle.map(p => ({ ...p, x: p.x + 5 })) },
    };
    const movedDoc = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    movedDoc.apply(moved);
    assert.equal(movedDoc.area.blend[k], underBlend);
    assert.equal(movedDoc.area.materials[k], underMaterial);
    assert.equal(materialAt(movedDoc.area, 10, 15), 'cobble');
    movedDoc.apply(removeRoad('road', 'moved'));
    assert.equal(movedDoc.area.blend[k], underBlend);
    assert.equal(movedDoc.area.materials[k], underMaterial);

    apply(soft('sand'));
    const clipped = structuredClone(host.area.toJSON());
    const clippedBlend = host.area.blend[k];
    const clippedMaterial = host.area.materials[k];
    assert.ok(clippedBlend > 0);
    apply(repaint());
    assert.equal(host.area.blend[k], 0);
    const repaired = structuredClone(host.area.toJSON());
    apply({ type: 'undo' });
    assert.deepEqual(host.area.toJSON(), clipped);
    apply({ type: 'redo' });
    assert.deepEqual(host.area.toJSON(), repaired);
    apply(removeRoad('road', 'repainted'));
    assert.equal(host.area.blend[k], clippedBlend);
    assert.equal(host.area.materials[k], clippedMaterial);
    assert.ok(host.area.band.same(halo, host.area));
    assert.equal(host.area.paintCurves.length, 0);
});

test('Draw remembers actual profile control input and change events when switching modes', () => {
    const host = new CanvasDocument(area()),
        scene = new THREE.Scene(),
        canvas = { focus() {} },
        slider = value => ({ value, addEventListener() {}, oninput() {} }),
        $ = id => document.getElementById(id);
    let kind = 'stream',
        readOnly = false;
    const editor = paintCurveEditor(
        {
            view: { scene, renderer: { domElement: canvas } },
            area: () => host.area,
            picking: () => false,
            tool: () => 'paint',
            drawKind: () => kind,
            readOnly: () => readOnly,
            connected: () => true,
            library: { catalog: [{ id: 'cobble', name: 'Cobble' }] },
            sizeIn: slider(1),
            strengthIn: slider(1),
            paintTexture: () => 'cobble',
            selectTexture() {},
        },
        () => assert.fail('Profile preferences alone must not submit a command'),
    );
    const start = next => {
        kind = next;
        editor.startDesign(kind, kind === 'stream' ? 'water' : 'roads', defaultDrawProfile(kind));
    };
    const depth = $('drawHeight'),
        width = $('drawWidth'),
        density = $('drawDensity'),
        side = $('drawSide'),
        blocking = $('drawBlocking');
    start('stream');
    assert.equal(Number(depth.value), 2);
    assert.equal(depth.disabled, false);

    // Browser fill emits input; it must be retained even if a later change
    // event never arrives before the controls are reused.
    depth.value = '4';
    depth.oninput();
    assert.equal(editor.hasPreview, false);
    start('road');
    assert.equal(Number(depth.value), 0);
    width.value = '9';
    width.onchange();
    start('stream');
    assert.equal(Number(depth.value), 4);
    assert.equal(Number(width.value), 3);
    assert.equal($('drawHeightLabel').textContent, 'Depth (m)');

    // A transient invalid edit must not replace the last valid preference.
    depth.value = '';
    depth.oninput();
    assert.equal(depth.value, '');
    depth.onchange();
    assert.equal(Number(depth.value), 4);

    density.value = '0.75';
    density.oninput();
    side.value = 'left';
    side.onchange();
    blocking.checked = true;
    blocking.oninput();
    start('road');
    assert.equal(Number(width.value), 9);
    assert.equal(Number(depth.value), 0);
    start('stream');
    assert.equal(Number(depth.value), 4);
    assert.equal(Number(density.value), 0.75);
    assert.equal(side.value, 'left');
    assert.equal(blocking.checked, true);

    readOnly = true;
    editor.refreshDelete();
    assert.equal(depth.disabled, true);
    depth.value = '7';
    depth.oninput();
    readOnly = false;
    start('road');
    start('stream');
    assert.equal(Number(depth.value), 4);
    assert.equal(host.area.paintCurves.length, 0);
    editor.reset();
});
