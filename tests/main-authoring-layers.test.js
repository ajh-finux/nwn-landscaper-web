// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { stateOf, curveLayer, identityEditable } = await import('../js/authoring-tools.js');
const { groupPose } = await import('../js/persistent-groups.js');
const { drawDestination } = await import('../js/draw-tools.js');

const fixture = () => new Area('test', 1);
const copy = x => structuredClone(x);
const layer = (d, op) => d.apply({ type: 'properties', layerOperation: op });
const update = (d, id, patch) => layer(d, { type: 'update', id, patch });
const profile = { width: 4, height: 2, density: 0.5, side: 'both', blocking: true };
const design = (d, id, kind, layerId, base = null, version = id + 'v', extra = {}) =>
    d.apply({
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        curve: {
            id,
            base,
            version,
            authoringOnly: true,
            featureKind: kind,
            layerId,
            anchors: [
                { x: 1, y: 1, outgoing: { x: 1, y: 0 } },
                { x: 8, y: 8, incoming: { x: -1, y: 0 } },
            ],
            profile,
            ...extra,
        },
    });
test('Draw creates named layers using authoritative undoable commands, not terrain', () => {
    const a = fixture(),
        d = new CanvasDocument(a),
        guest = new CanvasDocument(fixture());
    const before = { heights: [...a.heights], materials: [...a.materials], blend: [...a.blend] };
    const apply = command => {
        const receipt = d.apply(command);
        assert.equal(receipt.changed, true);
        guest.patch(receipt.patch);
    };
    for (const kind of ['forest-edge', 'cliff']) {
        const target = drawDestination(stateOf(a).layers, kind, 'base');
        assert.equal(target.id, 'terrain-features');
        assert.equal(target.create, undefined);
        assert.equal(drawDestination(stateOf(guest.area).layers, kind, 'base').id, target.id);
        const receipt = design(d, kind, kind, target.id);
        assert.equal(receipt.changed, true);
        guest.patch(receipt.patch);
    }
    assert.deepEqual(guest.area.paintCurves, a.paintCurves);
    assert.deepEqual(guest.area.authoringLayers, a.authoringLayers);
    assert.ok(a.paintCurves.every(c => c.authoringOnly && c.runs.length === 0));
    apply({ type: 'undo' });
    assert.equal(
        a.paintCurves.some(c => c.id === 'cliff'),
        false,
    );
    apply({ type: 'undo' });
    assert.equal(
        stateOf(a).layers.some(l => l.id === 'terrain-features'),
        false,
    );
    apply({ type: 'redo' });
    apply({ type: 'redo' });
    assert.equal(
        curveLayer(
            a,
            a.paintCurves.find(c => c.id === 'cliff'),
        ).id,
        'terrain-features',
    );
    assert.deepEqual([...a.heights], before.heights);
    assert.deepEqual([...a.materials], before.materials);
    assert.deepEqual([...a.blend], before.blend);
});
test('legacy area does not acquire metadata until an explicit edit', () => {
    const a = fixture(),
        d = new CanvasDocument(a);
    assert.equal(a.toJSON().authoringLayers, undefined);
    assert.equal(stateOf(a).layers.find(l => l.id === 'water').name, 'Streams');
    update(d, 'roads', { visible: false });
    assert.equal(stateOf(a).layers.find(l => l.id === 'roads').visible, false);
    assert.equal(d.apply({ type: 'undo' }).changed, true);
    assert.equal(a.authoringLayers, null);
    assert.equal(d.apply({ type: 'redo' }).changed, true);
    assert.deepEqual(Area.fromJSON(a.toJSON()).authoringLayers, a.authoringLayers);
});
test('design curves and layer visibility, locks, profiles and undo leave base grids alone', () => {
    const a = fixture(),
        d = new CanvasDocument(a),
        guest = new CanvasDocument(fixture());
    const base = [...a.heights],
        materials = [...a.materials],
        blend = [...a.blend];
    for (const [id, kind, l] of [
        ['r', 'road', 'roads'],
        ['s', 'stream', 'water'],
        ['f', 'forest-edge', 'roads'],
        ['c', 'cliff', 'roads'],
    ]) {
        const result = design(d, id, kind, l);
        assert.equal(result.changed, true);
        guest.patch(result.patch);
    }
    assert.deepEqual(guest.area.authoringLayers, a.authoringLayers);
    assert.deepEqual(guest.area.paintCurves, a.paintCurves);
    assert.equal(curveLayer(a, a.paintCurves[1]).id, 'water');
    assert.deepEqual([...a.heights], base);
    assert.deepEqual([...a.materials], materials);
    assert.deepEqual([...a.blend], blend);
    assert.ok(a.paintCurves.every(c => c.authoringOnly && c.runs.length === 0));
    const before = copy(a.paintCurves);
    update(d, 'water', { locked: true });
    assert.throws(() => design(d, 's', 'stream', 'water', 'sv', 'sv2'), /locked/);
    update(d, 'roads', { visible: false });
    assert.throws(() => design(d, 'r', 'road', 'roads', 'rv', 'rv2'), /hidden/);
    update(d, 'roads', { visible: true });
    const edit = design(d, 'r', 'road', 'roads', 'rv', 'rv2', { profile: { ...profile, height: 5 } });
    assert.equal(edit.changed, true);
    const after = copy(a.paintCurves);
    d.apply({ type: 'undo' });
    assert.deepEqual(a.paintCurves, before);
    d.apply({ type: 'redo' });
    assert.deepEqual(a.paintCurves, after);
    const save = Area.fromJSON(a.toJSON());
    assert.deepEqual(save.paintCurves, after);
    assert.deepEqual(save.authoringLayers, a.authoringLayers);
    assert.deepEqual([...a.heights], base);
    assert.deepEqual([...a.materials], materials);
    assert.deepEqual([...a.blend], blend);
    d.apply({ type: 'brush', tool: 'paint', radius: 2, strength: 1, texture: 'dirt', points: [{ x: 3, y: 3, dt: 0.1 }] });
    assert.deepEqual(a.paintCurves, after);
    d.apply({ type: 'brush', tool: 'paint', curve: { id: 'r', base: 'rv2', version: 'rv3', action: 'delete' } });
    assert.equal(
        a.paintCurves.some(c => c.id === 'r'),
        false,
    );
    d.apply({ type: 'undo' });
    assert.deepEqual(a.paintCurves, after);
});
test('locked group member blocks atomic movement without changing stable identities', () => {
    const a = fixture(),
        d = new CanvasDocument(a);
    a.objects = [{ id: 1, model: 'hall', x: 2, y: 2, z: 0, bearing: 0, scale: 1, baked: false, solid: true }];
    a.things = [{ id: 2, kind: 'door', blueprint: 'door', x: 3, y: 3, bearing: 0 }];
    a.groups = [{ id: 'g', name: 'Hall', members: ['object:1', 'thing:2'] }];
    layer(d, { type: 'assign', collection: 'things', id: 2, layerId: 'water' });
    const members = d.objects().map(o => ({ identity: o.identity, expected: groupPose(o) }));
    const command = { type: 'group-transform', id: 'g', members, dx: 1, dy: 1, angle: 0 };
    update(d, 'water', { locked: true });
    assert.equal(identityEditable(a, 'object:1'), false);
    assert.throws(() => d.apply(command), /locked/);
    assert.equal(a.objects[0].x, 2);
    update(d, 'water', { locked: false });
    assert.equal(d.apply(command).changed, true);
    assert.equal(a.objects[0].x, 3);
    assert.equal(a.things[0].x, 4);
    assert.equal(a.objects[0].id, 1);
    assert.equal(a.objects[0].baked, false);
    assert.deepEqual(a.groups, [{ id: 'g', name: 'Hall', members: ['object:1', 'thing:2'] }]);
    d.apply({ type: 'undo' });
    assert.equal(a.objects[0].x, 2);
    assert.equal(a.things[0].x, 3);
});
test('two image identities, transforms, guest patches, lock and undo', () => {
    const a = fixture(),
        d = new CanvasDocument(a),
        g = new CanvasDocument(fixture());
    const apply = op => {
        const r = layer(d, op);
        g.patch(r.patch);
    };
    apply({ type: 'add', layer: { id: 'ref', name: 'References', kind: 'reference' } });
    const image = id => ({ id, layerId: 'ref', source: { kind: 'underlay', name: 'test', layer: id }, x: 4, y: 5, w: 8, h: 6, angle: 0 });
    apply({ type: 'putImage', image: image('i1') });
    apply({ type: 'putImage', image: image('i2') });
    apply({ type: 'putImage', image: { ...image('i2'), x: 7, angle: 0.5 } });
    assert.deepEqual(g.area.authoringLayers, a.authoringLayers);
    assert.deepEqual(Area.fromJSON(a.toJSON()).authoringLayers, a.authoringLayers);
    apply({ type: 'update', id: 'ref', patch: { locked: true } });
    assert.throws(() => layer(d, { type: 'removeImage', id: 'i1' }), /locked/);
    apply({ type: 'update', id: 'ref', patch: { locked: false } });
    assert.throws(() => layer(d, { type: 'putImage', image: { ...image('i2'), source: image('i1').source } }), /source/);
    apply({ type: 'removeImage', id: 'i1' });
    g.patch(d.apply({ type: 'undo' }).patch);
    assert.deepEqual(g.area.authoringLayers, a.authoringLayers);
    assert.equal(a.authoringLayers.images.length, 2);
    assert.equal(a.authoringLayers.images.find(i => i.id === 'i2').angle, 0.5);
});

test('layer reorder is one shared metadata edit with exact undo, redo and save', () => {
    const a = fixture(),
        d = new CanvasDocument(a),
        g = new CanvasDocument(fixture());
    const apply = op => {
        const receipt = layer(d, op);
        assert.equal(receipt.changed, true);
        g.patch(receipt.patch);
    };
    apply({ type: 'add', layer: { id: 'ref', name: 'References', kind: 'reference' } });
    apply({
        type: 'putImage',
        image: { id: 'i', layerId: 'ref', source: { kind: 'underlay', name: 'test', layer: 'i' }, x: 1, y: 1, w: 2, h: 2, angle: 0 },
    });
    g.patch(design(d, 'r', 'road', 'roads').patch);
    const before = copy(a.authoringLayers);
    const expected = before.layers.map(({ id, order }) => ({ id, order })).sort((x, y) => x.order - y.order);
    const op = { type: 'reorder', id: 'ref', beforeId: 'roads', expected };
    apply(op);
    const after = copy(a.authoringLayers);
    assert.deepEqual(after.assignments, before.assignments);
    assert.deepEqual(after.images, before.images);
    assert.deepEqual(g.area.authoringLayers, after);
    assert.throws(() => layer(d, op), /order changed/);
    g.patch(d.apply({ type: 'undo' }).patch);
    assert.deepEqual(a.authoringLayers, before);
    assert.deepEqual(g.area.authoringLayers, before);
    g.patch(d.apply({ type: 'redo' }).patch);
    assert.deepEqual(a.authoringLayers, after);
    assert.deepEqual(g.area.authoringLayers, after);
    assert.deepEqual(Area.fromJSON(a.toJSON()).authoringLayers, after);
});
