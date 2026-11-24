// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
function setup() {
    const a = Area.create('test', 2, 'flat');
    a.created = 'test-id';
    a.objects.push({ id: 1, model: 'house', x: 5, y: 5, z: 0 });
    return new CanvasDocument(a);
}
test('stable identities, arrival order, global undo/redo and guest patches', () => {
    const host = setup(),
        guest = setup();
    for (const c of [
        { type: 'move', identity: 'object:1', x: 8, y: 7 },
        { type: 'move', identity: 'object:1', x: 9, y: 6 },
        { type: 'undo' },
        { type: 'redo' },
    ]) {
        const r = host.apply(c);
        guest.patch(r.patch);
        assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
    }
    assert.equal(host.area.objects[0].x, 9);
});
test('overlapping terrain uses the existing brush and each command is one undo boundary', () => {
    const host = setup(),
        guest = setup(),
        before = host.area.heights.slice();
    const c = { type: 'terrain', tool: 'raise', radius: 3, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] };
    guest.patch(host.apply(c).patch);
    const rise = host.area.heights.slice();
    guest.patch(host.apply({ ...c, tool: 'lower', strength: 0.5 }).patch);
    assert(host.area.heightAt(5, 5) > before[8 * host.area.nx + 8]);
    guest.patch(host.apply({ type: 'undo' }).patch);
    assert.deepEqual(host.area.heights, rise);
    assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
    const reconnect = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    assert.deepEqual(reconnect.area.heights, host.area.heights);
});
test('invalid inputs cannot mutate state or add undo steps', () => {
    const doc = setup(),
        before = doc.area.toJSON();
    for (const c of [
        { type: 'move', identity: 'object:1', x: NaN, y: 3 },
        { type: 'terrain', tool: 'raise', radius: 26, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] },
        { type: 'terrain', tool: 'smooth', radius: 3, strength: 1, points: [{ x: 1, y: 1, dt: Infinity }] },
    ])
        assert.throws(() => doc.apply(c));
    assert.deepEqual(doc.area.toJSON(), before);
    assert.equal(doc.area.undoStack.length, 0);
});
test('original instance movement preserves identity, fields, outline and provenance', () => {
    const doc = setup();
    doc.originals = [
        { key: 'Placeable List:0:home', name: 'Home', x: 2, y: 3, outline: [[2, 3]], fields: { Appearance: 800 }, resref: '' },
    ];
    doc.apply({ type: 'move', identity: 'Home', x: 4, y: 5 });
    assert.equal(doc.find('Home').identity, 'original:Placeable List:0:home');
    assert.equal(doc.originals[0].fields.Appearance, 800);
    assert.equal(doc.originals[0].resref, '');
    doc.apply({ type: 'undo' });
    assert.equal(doc.find('Home').x, 2);
});
