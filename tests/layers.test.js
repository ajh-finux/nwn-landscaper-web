// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Design layers (layers.js) and the underlay's pictures (pictures.js): made, renamed, shown, locked, ordered and filled by the
// `layer` command, one undo step each and never refused in a live session; a curve or picture taken away leaves its layer; a
// live session's undo keeps what others changed since; layer files written and read into another area. After ajh-finux's
// authoring-layers and layer-interchange tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand, changeOf, startCommand, endCommand } = await import('../js/commands.js');
const { CanvasArea } = await import('../js/canvas.js');
const L = await import('../js/layers.js');
const P = await import('../js/pictures.js');

/** A cliff along y = `y`, west to east. */
const cliff = (y, more = {}) => ({
    type: 'curve',
    featureKind: 'cliff',
    anchors: [
        { x: 5, y },
        { x: 35, y },
    ],
    side: 'left',
    width: 6,
    height: 2,
    falloff: 0,
    rough: 0,
    ...more,
});
/** An area with three cliffs (curves 1, 2, 3) and a picture. */
function scene() {
    const a = Area.create('lay', 4, 'flat', 5);
    for (const y of [8, 18, 28]) applyCommand(a, cliff(y));
    applyCommand(a, { type: 'picture', action: 'put', id: 'main', value: { x: 20, y: 20, w: 40, h: 40 } });
    return a;
}
const layer = (a, cmd) => applyCommand(a, { type: 'layer', ...cmd });
const json = a => JSON.stringify(a.toJSON());

test('a layer is made on top, renamed, shown, locked, moved and removed, each one undo step; its items stay in the area', () => {
    const a = scene();
    const steps = a.undoStack.length;
    assert.equal(layer(a, { action: 'create', id: 'roads', name: '  Roads ', items: ['curve:1', 'curve:2'] }).layer.name, 'Roads');
    layer(a, { action: 'create', id: 'ref', name: 'Reference', items: ['picture:main', 'curve:2'] });
    // (a new layer goes on top; an item is in one layer: curve 2 moved)
    assert.deepEqual(
        a.layers.map(l => [l.id, l.order, l.items]),
        [
            ['ref', 0, ['picture:main', 'curve:2']],
            ['roads', 1, ['curve:1']],
        ],
    );
    layer(a, { action: 'show', id: 'roads', hidden: true });
    layer(a, { action: 'lock', id: 'ref', locked: true });
    assert.equal(L.itemShown(a, 'curve:1'), false);
    assert.equal(L.itemFree(a, 'curve:1'), false);
    assert.equal(L.itemFree(a, 'curve:2'), false, 'locked');
    assert.equal(L.itemShown(a, 'curve:2'), true);
    assert.equal(L.itemFree(a, 'curve:3'), true, 'in no layer');
    // A locked layer can't be renamed, moved, removed, or have items put in or taken out.
    assert.equal(layer(a, { action: 'rename', id: 'ref', name: 'X' }).layer, null);
    assert.equal(layer(a, { action: 'move', id: 'ref', before: null }).layer, null);
    assert.equal(layer(a, { action: 'remove', id: 'ref' }).layer, null);
    assert.equal(layer(a, { action: 'put', id: 'ref', items: ['curve:3'] }).moved, 0);
    assert.equal(layer(a, { action: 'put', id: null, items: ['curve:2'] }).moved, 0);
    layer(a, { action: 'move', id: 'roads', before: 'ref' });
    assert.deepEqual(
        a.layers.map(l => l.id),
        ['roads', 'ref'],
    );
    layer(a, { action: 'remove', id: 'roads' });
    assert.deepEqual(
        a.layers.map(l => [l.id, l.order]),
        [['ref', 0]],
    );
    assert.equal(a.curves.length, 3, 'the curves stay');
    assert.equal(a.undoStack.length, steps + 11, 'one step each');
    // Undo, step by step, back to no layers.
    while (a.layers.length) applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.layers, []);
});

test("refusals: a command's shape only, the same in every editor", () => {
    const a = scene();
    for (const bad of [
        { action: 'make', id: 'a', name: 'A' },
        { action: 'create', id: 'a b', name: 'A' },
        { action: 'create', id: 'a', name: '' },
        { action: 'create', id: 'a', name: 'n'.repeat(81) },
        { action: 'put', id: 'a', items: ['object:1'] },
        { action: 'put', id: 'a', items: [] },
        { action: 'show', id: 'a', hidden: 'yes' },
        { action: 'move', id: 'a', before: 3 },
    ])
        assert.throws(() => layer(a, bad), JSON.stringify(bad));
    // A change to a layer that isn't there does nothing; a create of a taken id takes the next free one.
    assert.equal(layer(a, { action: 'show', id: 'gone', hidden: true }).layer, null);
    layer(a, { action: 'create', id: 'x', name: 'One' });
    assert.equal(layer(a, { action: 'create', id: 'x', name: 'Two' }).layer.id, 'x-2');
    // Items not in the area aren't put anywhere.
    assert.equal(layer(a, { action: 'put', id: 'x', items: ['curve:99', 'picture:nope'] }).moved, 0);
});

test('a curve or picture taken away leaves its layer; undo brings both back', () => {
    const a = scene();
    layer(a, { action: 'create', id: 'all', name: 'All', items: ['curve:1', 'curve:2', 'picture:main'] });
    applyCommand(a, { type: 'curveRemove', id: 1 });
    applyCommand(a, { type: 'picture', action: 'remove', id: 'main' });
    assert.deepEqual(a.layers[0].items, ['curve:2']);
    applyCommand(a, { type: 'undo' });
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.layers[0].items, ['curve:1', 'curve:2', 'picture:main']);
    assert.equal(a.underlays.length, 1);
});

test('a new curve goes in the layer it names, while that layer is there and unlocked', () => {
    const a = scene();
    layer(a, { action: 'create', id: 'new', name: 'New' });
    applyCommand(a, cliff(34, { layer: 'new' }));
    assert.deepEqual(a.layers[0].items, ['curve:4']);
    layer(a, { action: 'lock', id: 'new', locked: true });
    applyCommand(a, cliff(36, { layer: 'new' }));
    assert.deepEqual(a.layers[0].items, ['curve:4']);
    applyCommand(a, cliff(38, { layer: 'gone' }));
    assert.equal(a.curves.length, 6);
    assert.throws(() => applyCommand(a, cliff(38, { layer: 'a b' })), /layer/);
});

test('two editors applying the same commands in the same order hold the same layers, whatever each found', () => {
    const a = scene(),
        b = Area.fromJSON(JSON.parse(json(a)));
    const cmds = [
        { type: 'layer', action: 'create', id: 'p', name: 'P', items: ['curve:1'] },
        { type: 'layer', action: 'create', id: 'p', name: 'Q', items: ['curve:1', 'curve:2'] },
        { type: 'curveRemove', id: 2 },
        { type: 'layer', action: 'put', id: 'p', items: ['curve:2', 'curve:3'] },
        { type: 'layer', action: 'move', id: 'p-2', before: null },
        { type: 'picture', action: 'put', id: 'p0', value: { x: 5, y: 5, w: 4, h: 4, name: 'map.png' } },
        { type: 'picture', action: 'move', id: 'p0', before: 'main' },
    ];
    for (const c of cmds) {
        applyCommand(a, c);
        applyCommand(b, c);
    }
    assert.equal(json(a), json(b));
    assert.deepEqual(
        a.layers.map(l => [l.id, l.items]),
        [
            ['p', ['curve:3']],
            ['p-2', ['curve:1']],
        ],
    );
    assert.deepEqual(
        a.underlays.map(u => u.id),
        ['p0', 'main'],
    );
});

test("a live session's undo of a layer change keeps what someone else changed since", () => {
    const a = scene();
    layer(a, { action: 'create', id: 'r', name: 'Roads', items: ['curve:1'] });
    // Mine: hide it, and carry the change as a live session does.
    const run = startCommand(a, { type: 'layer', action: 'show', id: 'r', hidden: true });
    endCommand(a, run);
    const mine = changeOf(a, run);
    // Someone else's since: rename it, and put another curve in it.
    layer(a, { action: 'rename', id: 'r', name: 'Paths' });
    layer(a, { action: 'put', id: 'r', items: ['curve:3'] });
    applyCommand(a, { type: 'revert', ...mine });
    assert.deepEqual(a.layers[0], { id: 'r', name: 'Paths', order: 0, items: ['curve:1', 'curve:3'] });
});

test('layers and pictures are kept in saves and canvases; an area saved before them opens and saves as it was', () => {
    const a = scene();
    const before = JSON.parse(json(a));
    assert.equal('layers' in before, false);
    assert.equal(before.underlays, undefined, 'one picture, main: the old key');
    assert.deepEqual(before.underlay, { x: 20, y: 20, w: 40, h: 40, angle: 0, opacity: 0.6, shown: true });
    layer(a, { action: 'create', id: 'r', name: 'Roads', items: ['curve:1', 'picture:main'] });
    layer(a, { action: 'show', id: 'r', hidden: true });
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.deepEqual(back.layers, a.layers);
    const c = CanvasArea.fromArea(a, 'layc', 8);
    // (a canvas has its own pictures: the area's stay with it)
    assert.deepEqual(c.header().layers, [{ id: 'r', name: 'Roads', order: 0, items: ['curve:1'], hidden: true }]);
    // A save that wrote layers that aren't ones: read as far as they are.
    const odd = Area.fromJSON({
        ...JSON.parse(json(a)),
        layers: [{ id: 'q', name: 'Q', order: 0, items: ['curve:9', 'curve:2', 7] }, 'x'],
    });
    assert.deepEqual(odd.layers, [{ id: 'q', name: 'Q', order: 0, items: ['curve:2'] }]);
});

test('a layer file keeps what was drawn; read into another area, its curves are drawn there with new ids, as one edit', () => {
    const a = scene();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 4, y: 4 },
            { x: 30, y: 6 },
        ],
        width: 3,
        texture: 'dirt',
    });
    layer(a, { action: 'create', id: 'r', name: 'Survey', items: ['curve:1', 'curve:4'] });
    layer(a, { action: 'show', id: 'r', hidden: true });
    const file = L.layerFile(a, a.layers[0], [], 'test');
    // (hidden, it exports whole: hiding is organisation)
    assert.equal(file.curves.length, 2);
    assert.deepEqual(file.layer, { name: 'Survey', hidden: true });
    for (const c of file.curves) for (const k of ['id', 'runs', 'heights']) assert.equal(k in c, false, k);
    const text = JSON.stringify(file);
    const v = L.readLayerFile(text);
    // Another area, with curves of its own and no texture `dirt`.
    const b = Area.create('lay2', 4, 'flat', 5);
    applyCommand(b, cliff(10));
    applyCommand(b, cliff(20));
    const steps = b.undoStack.length;
    const plan = L.planLayerImport(b, v, t => t !== 'dirt');
    assert.equal(plan.curves.length, 1);
    assert.deepEqual(plan.refused, ['road 2: no texture dirt here.']);
    const out = applyCommand(b, {
        type: 'layerImport',
        id: 'imp',
        name: v.layer.name,
        hidden: true,
        curves: plan.curves.map(({ type, ...c }) => c),
        pictures: [],
    });
    assert.deepEqual(out.imported, ['curve:3']);
    assert.equal(b.undoStack.length, steps + 1);
    assert.deepEqual(b.layers, [{ id: 'imp', name: 'Survey', order: 0, items: ['curve:3'], hidden: true }]);
    assert.deepEqual(b.curves.at(-1).anchors, a.curves[0].anchors);
    applyCommand(b, { type: 'undo' });
    assert.equal(b.curves.length, 2);
    assert.deepEqual(b.layers, []);
    // A curve outside the area is left out.
    const far = {
        ...v,
        curves: [
            {
                ...v.curves[0],
                anchors: [
                    { x: 5, y: 5 },
                    { x: 500, y: 5 },
                ],
            },
        ],
    };
    assert.match(L.planLayerImport(b, far).refused[0], /outside this area/);
});

test('layer files: their format, version and size are checked before anything is read', () => {
    const ok = { format: 'ls-layer', version: 1, layer: { name: 'A' }, curves: [], pictures: [] };
    L.readLayerFile(JSON.stringify(ok));
    for (const [bad, why] of [
        ['nope', /isn't JSON/],
        [JSON.stringify({ ...ok, format: 'finux-layer' }), /isn't a layer file/],
        [JSON.stringify({ ...ok, version: 2 }), /version 2/],
        [JSON.stringify({ ...ok, layer: { name: '' } }), /name/],
        [JSON.stringify({ ...ok, curves: {} }), /curves/],
        [JSON.stringify({ ...ok, pictures: [{ data: 'x', x: 1, y: 1, w: 0, h: 1 }] }), /picture/],
    ])
        assert.throws(() => L.readLayerFile(bad), why);
});

test('pictures: several, each its own place, order and showing; at most 16', () => {
    const a = Area.create('pic', 2, 'flat', 0);
    applyCommand(a, { type: 'picture', action: 'put', id: 'main', value: { x: 1, y: 1, w: 2, h: 2 } });
    applyCommand(a, { type: 'picture', action: 'put', id: 'p1', value: { x: 3, y: 3, w: 2, h: 2, opacity: 2 } });
    assert.equal(a.underlays[1].opacity, 1);
    applyCommand(a, { type: 'picture', action: 'put', id: 'p1', value: { shown: false } });
    assert.equal(a.underlays[1].shown, false);
    applyCommand(a, { type: 'picture', action: 'move', id: 'p1', before: 'main' });
    assert.deepEqual(
        a.underlays.map(u => [u.id, u.order]),
        [
            ['p1', 0],
            ['main', 1],
        ],
    );
    for (let k = 2; k < 20; k++) applyCommand(a, { type: 'picture', action: 'put', id: `p${k}`, value: { x: 1, y: 1, w: 1, h: 1 } });
    assert.equal(a.underlays.length, P.PICTURES_MAX);
    assert.throws(() => applyCommand(a, { type: 'picture', action: 'put', id: 'P', value: {} }), /id/);
    assert.throws(() => applyCommand(a, { type: 'picture', action: 'put', id: 'p1', value: { w: -1 } }), /size/);
    // A put of a new picture without a place does nothing.
    const b = Area.create('pic2', 2, 'flat', 0);
    assert.equal(applyCommand(b, { type: 'picture', action: 'put', id: 'q', value: { opacity: 0.5 } }).picture, null);
});

/** Command `cmd` applied, and its change as a live session's undo carries it. */
function carried(a, cmd) {
    const run = startCommand(a, cmd);
    endCommand(a, run);
    return changeOf(a, run);
}

test("a live undo doesn't put a curve back in a layer when someone has placed it in another since", () => {
    const a = scene();
    for (const [id, items] of [
        ['L', ['curve:3']],
        ['M', []],
        ['N', []],
    ])
        layer(a, { action: 'create', id, name: id, items });
    const mine = carried(a, { type: 'layer', action: 'put', id: 'M', items: ['curve:3'] });
    layer(a, { action: 'put', id: 'N', items: ['curve:3'] });
    applyCommand(a, { type: 'revert', ...mine });
    const holders = a.layers.filter(l => l.items.includes('curve:3')).map(l => l.id);
    assert.deepEqual(holders, ['N'], 'only where the other person put it');
    // Undoing a layer's removal likewise: the layer comes back without the curve placed elsewhere since.
    const b = scene();
    layer(b, { action: 'create', id: 'N', name: 'N' });
    layer(b, { action: 'create', id: 'L', name: 'L', items: ['curve:3', 'curve:1'] });
    const removal = carried(b, { type: 'layer', action: 'remove', id: 'L' });
    layer(b, { action: 'put', id: 'N', items: ['curve:3'] });
    applyCommand(b, { type: 'revert', ...removal });
    assert.deepEqual(
        b.layers.map(l => [l.id, l.items]),
        [
            ['L', ['curve:1']],
            ['N', ['curve:3']],
        ],
    );
});

test("at the most pictures or layers, a live undo gives way to someone else's newer one", () => {
    const a = Area.create('full', 2, 'flat', 0);
    for (let k = 0; k < P.PICTURES_MAX; k++)
        applyCommand(a, { type: 'picture', action: 'put', id: `p${k}`, value: { x: 1, y: 1, w: 1, h: 1 } });
    const mine = carried(a, { type: 'picture', action: 'remove', id: 'p0' });
    applyCommand(a, { type: 'picture', action: 'put', id: 'q', value: { x: 1, y: 1, w: 1, h: 1 } });
    applyCommand(a, { type: 'revert', ...mine });
    const ids = a.underlays.map(u => u.id);
    assert.equal(ids.length, P.PICTURES_MAX);
    assert.ok(ids.includes('q'), "the other person's newer picture stays");
    assert.ok(!ids.includes('p0'), 'the undo gave way');
    const b = Area.create('fullb', 2, 'flat', 0);
    for (let k = 0; k < L.LAYERS_MAX; k++) layer(b, { action: 'create', id: `l${k}`, name: `L${k}` });
    const removal = carried(b, { type: 'layer', action: 'remove', id: 'l0' });
    layer(b, { action: 'create', id: 'new', name: 'New' });
    applyCommand(b, { type: 'revert', ...removal });
    assert.equal(b.layers.length, L.LAYERS_MAX);
    assert.ok(b.layers.some(l => l.id === 'new'));
});

test("a removed picture's file is pruned only once nothing can bring it back", () => {
    const a = Area.create('prune', 2, 'flat', 0);
    applyCommand(a, { type: 'picture', action: 'put', id: 'main', value: { x: 1, y: 1, w: 1, h: 1 } });
    applyCommand(a, { type: 'picture', action: 'put', id: 'p1', value: { x: 1, y: 1, w: 1, h: 1 } });
    applyCommand(a, { type: 'picture', action: 'remove', id: 'p1' });
    // (an upload whose edit hasn't arrived, `p9`, has no record: here, alone, it is pruned; live, nothing is)
    assert.deepEqual(P.prunable(a, ['main', 'p1', 'p9']), ['p9'], 'Ctrl+Z can still bring p1 back');
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(P.prunable(a, ['main', 'p1']), []);
    applyCommand(a, { type: 'redo' });
    assert.deepEqual(P.prunable(a, ['main', 'p1']), [], 'nor while Ctrl+Z can');
    a.undoStack = [];
    a.redoStack = [];
    a.undoBase = null;
    assert.deepEqual(P.prunable(a, ['main', 'p1']), ['p1']);
});

test("a layer file's picture is checked whole before any bytes are sent", () => {
    const ok = { format: 'ls-layer', version: 1, layer: { name: 'A' }, curves: [] };
    const pic = { data: 'AAAA', x: 1, y: 1, w: 2, h: 2, angle: 0 };
    L.readLayerFile(JSON.stringify({ ...ok, pictures: [{ ...pic, opacity: 0.5, name: 'map.png', shown: false }] }));
    for (const bad of [{ opacity: null }, { name: 5 }, { shown: 'yes' }])
        assert.throws(() => L.readLayerFile(JSON.stringify({ ...ok, pictures: [{ ...pic, ...bad }] })), /picture/, JSON.stringify(bad));
    assert.deepEqual(L.pictureValue({ ...pic, mime: 'image/png', id: 'x', order: 3 }), { x: 1, y: 1, w: 2, h: 2, angle: 0 });
});
