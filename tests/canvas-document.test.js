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
        { type: 'terrain', tool: 'raise', radius: 50.5, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] },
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

function synced(host, guest, command) {
    const result = host.apply(command);
    assert.equal(result.changed, true);
    guest.patch(result.patch);
    assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
}
test('water uses existing flood fill and stays identical through undo, redo and guest reconnect', () => {
    const host = setup(),
        guest = setup();
    synced(host, guest, { type: 'water', action: 'set', x: 4, y: 4, level: 5.3 });
    assert(host.area.depth(8, 8) > 0);
    synced(host, guest, { type: 'water', action: 'set', x: 4, y: 4, level: 6 });
    assert.equal(host.area.water.length, 1);
    synced(host, guest, { type: 'water', action: 'remove', x: 4, y: 4 });
    synced(host, guest, { type: 'undo' });
    assert.equal(host.area.water[0].level, 6);
    synced(host, guest, { type: 'redo' });
    assert.equal(host.area.water.length, 0);
});
test('paint, flatten, properties, placement, scatter and removal share patches and chronological undo', () => {
    const host = setup(),
        guest = setup();
    const commands = [
        { type: 'brush', tool: 'paint', texture: 'dirtDark', radius: 3, strength: 1, points: [{ x: 8, y: 8, dt: 0.1 }] },
        { type: 'brush', tool: 'flatten', level: 3, radius: 3, strength: 1, points: [{ x: 8, y: 8, dt: 0.1 }] },
        {
            type: 'properties',
            properties: { shadow: 0.2, settings: { tag: 'changed' }, atmosphere: { time: 'night', sun: { ambient: '#112233' } } },
        },
        { type: 'create', kind: 'object', properties: { model: 'rock', x: 10, y: 10, scale: 2 } },
        { type: 'create', kind: 'thing', properties: { kind: 'waypoint', x: 12, y: 12, tag: 'arrival', fields: { HasMapNote: 1 } } },
        { type: 'edit', identity: 'thing:1', properties: { name: 'Arrival', fields: { HasMapNote: 0 } } },
        {
            type: 'scatter',
            action: 'add',
            x: 10,
            y: 10,
            radius: 5,
            count: 4,
            seed: 32,
            spacing: 1,
            minScale: 0.5,
            maxScale: 1.5,
            models: [{ model: 'rock' }],
        },
        { type: 'remove', identity: 'thing:1' },
    ];
    // IDs are monotonic, including in fixtures.
    host.area.nextObjectId = guest.area.nextObjectId = 2;
    for (const c of commands) synced(host, guest, c);
    for (const c of commands) {
        void c;
        synced(host, guest, { type: 'undo' });
    }
    for (const c of commands) {
        void c;
        synced(host, guest, { type: 'redo' });
    }
    assert.deepEqual(new CanvasDocument(Area.fromJSON(host.area.toJSON())).area.toJSON(), host.area.toJSON());
});
test('cave dig, rooms, ramps, descents, ceilings and entrances use existing editor algorithms', () => {
    const a = Area.create('cave', 12, 'cave'),
        host = new CanvasDocument(a),
        guest = new CanvasDocument(Area.fromJSON(a.toJSON()));
    for (const c of [
        { type: 'brush', tool: 'dig', radius: 4, strength: 1, level: 0, texture: 'dirtDark', points: [{ x: 20, y: 20, dt: 0.1 }] },
        { type: 'room', from: { x: 10, y: 10 }, to: { x: 30, y: 30 }, level: 0, texture: 'dirtDark' },
        { type: 'ramp', from: { x: 12, y: 15 }, to: { x: 28, y: 15 }, width: 6, rise: 3, carve: true },
        { type: 'descent', from: { x: 10, y: 10 }, to: { x: 100, y: 100 }, floors: 3, drop: 3, clearance: 4, texture: 'dirtDark' },
        { type: 'properties', properties: { roof: 12, clearance: 5 } },
        { type: 'entrance', action: 'create', properties: { x: 15, y: 15, dir: 0, width: 3, depth: 4, floor: 0, rock: 'dirtDark' } },
        { type: 'entrance', action: 'remove', id: 1 },
        { type: 'undo' },
        { type: 'undo' },
        { type: 'redo' },
    ])
        synced(host, guest, c);
});
test('new command validation is atomic and leaves undo and redo unchanged', () => {
    const doc = setup(),
        before = doc.area.toJSON();
    for (const c of [
        { type: 'water', action: 'set', x: 4, y: 4, level: 4 },
        { type: 'water', action: 'remove', x: 4, y: 4 },
        { type: 'brush', tool: 'paint', texture: 'bad/path', radius: 3, strength: 1, points: [{ x: 4, y: 4, dt: 0.1 }] },
        { type: 'brush', tool: 'dig', level: 0, radius: 3, strength: 1, points: [{ x: 4, y: 4, dt: 0.1 }] },
        { type: 'create', kind: 'thing', properties: { kind: 'bad', x: 4, y: 4 } },
        { type: 'edit', identity: 'object:1', properties: { id: 99 } },
        { type: 'properties', properties: { name: 'overwrite' } },
        { type: 'properties', properties: { atmosphere: { sun: { ambient: 'red' } } } },
        { type: 'entrance', action: 'create', properties: { x: 4, y: 4, dir: 0, width: 99, depth: 4, floor: 0 } },
    ])
        assert.throws(() => doc.apply(c), JSON.stringify(c));
    assert.deepEqual(doc.area.toJSON(), before);
    assert.equal(doc.area.undoStack.length, 0);
});

test('unchanged water preserves undo/redo and invalid structured properties cannot corrupt a map', () => {
    const doc = setup();
    doc.apply({ type: 'water', action: 'set', x: 4, y: 4, level: 6 });
    const count = doc.area.undoStack.length;
    assert.equal(doc.apply({ type: 'water', action: 'set', x: 4, y: 4, level: 6 }).changed, false);
    assert.equal(doc.area.undoStack.length, count);
    const before = doc.area.toJSON();
    for (const properties of [{ vars: 'bad' }, { vars: [{ name: 'v', type: 'bad', value: 1 }] }, { fields: [] }, { inventory: 'bad' }])
        assert.throws(() => doc.apply({ type: 'edit', identity: 'object:1', properties }));
    assert.throws(() => doc.apply({ type: 'properties', properties: { settings: { vars: 'bad' } } }));
    assert.deepEqual(doc.area.toJSON(), before);
});
test('link-only entrance edits leave later terrain work intact, and original restore/revert preserves identity', () => {
    const doc = setup();
    doc.apply({ type: 'entrance', action: 'create', properties: { x: 5, y: 5, dir: 0, width: 3, depth: 4, floor: 5 } });
    doc.apply({ type: 'terrain', tool: 'raise', radius: 2, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] });
    const heights = doc.area.heights.slice();
    doc.apply({ type: 'entrance', action: 'update', id: 1, properties: { link: 'destination' } });
    assert.deepEqual(doc.area.heights, heights);
    doc.originals = [{ key: 'Placeable List:1', name: 'Original', kind: 'placeable', x: 4, y: 4 }];
    doc.apply({ type: 'edit', identity: 'Original', properties: { name: 'Changed' } });
    assert.equal(doc.find('Changed').identity, 'original:Placeable List:1');
    doc.apply({ type: 'remove', identity: 'Changed' });
    doc.apply({ type: 'restore', identity: 'original:Placeable List:1' });
    doc.apply({ type: 'revert', identity: 'original:Placeable List:1', part: 'all' });
    assert.equal(doc.find('Original').name, 'Original');
});

test('repainting the same texture preserves redo and paint-only guest patches leave shadows alone', () => {
    const host = setup(),
        guest = setup();
    const c = { type: 'brush', tool: 'paint', texture: 'floorCobble', radius: 2, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] };
    guest.patch(host.apply(c).patch);
    assert(guest.area.lastChange.rect);
    assert.equal(guest.area.lastChange.heights, null);
    assert.equal(guest.area.lastChange.shadow, false);
    host.apply({ type: 'move', identity: 'object:1', x: 9, y: 5 });
    host.apply({ type: 'undo' });
    assert.deepEqual(host.apply(c), { changed: false });
    assert.equal(host.area.undoStack.length, 1);
    assert.equal(host.area.redoStack.length, 1);
});

test('half-metre brushes edit a single grid sample, sync and undo', () => {
    const detail = Area.create('detail', 4, 'flat');
    detail.heights.fill(0);
    const host = new CanvasDocument(detail);
    const guest = new CanvasDocument(Area.fromJSON(host.area.toJSON()));
    for (const type of ['brush', 'terrain']) {
        const before = structuredClone(host.area.toJSON());
        const result = host.apply({ type, tool: 'raise', radius: 0.5, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] });
        guest.patch(result.patch);
        assert.deepEqual(guest.area.toJSON(), host.area.toJSON());
        assert.equal(host.area.heightAt(5, 5), Math.fround(0.4));
        assert.equal(host.area.heightAt(5.625, 5), 0);
        const undo = host.apply({ type: 'undo' });
        guest.patch(undo.patch);
        assert.deepEqual(host.area.toJSON(), before);
        assert.deepEqual(guest.area.toJSON(), before);
    }
});

test('50 m brush radius clips to the area and both shared command forms reject larger values', () => {
    for (const type of ['terrain', 'brush']) {
        const doc = setup();
        const c = { type, tool: 'raise', radius: 50, strength: 1, points: [{ x: 0, y: 0, dt: 0.1 }] };
        assert.equal(doc.apply(c).changed, true);
        assert.equal(doc.area.heights.length, doc.area.nx * doc.area.ny);
        assert(doc.area.heights.every(Number.isFinite));
        const before = doc.area.toJSON();
        assert.throws(() => doc.apply({ ...c, radius: 50.5 }), /radius/);
        assert.deepEqual(doc.area.toJSON(), before);
    }
});

test('local stamp at 50 m has the same edge result as shared terrain and rejects >50 m', async () => {
    const { stamp } = await import('../js/tools.js');
    for (const tool of ['raise', 'lower', 'smooth']) {
        const doc = setup(),
            local = setup();
        doc.area.heights[0] = local.area.heights[0] = 8;
        const c = { type: 'terrain', tool, radius: 50, strength: 1, points: [{ x: 0, y: 0, dt: 0.1 }] };
        doc.apply(c);
        stamp(local.area, tool, 0, 0, 50, 1, 0.1);
        assert.deepEqual(local.area.heights, doc.area.heights);
        assert.throws(() => stamp(local.area, tool, 0, 0, 50.5, 1, 0.1), /50 m/);
    }
});

test('shared atmosphere edits preserve upstream sky and ground fields and clear only explicit options', () => {
    const host = setup(),
        guest = setup();
    const before = structuredClone(host.area.toJSON());
    const originalRow = host.area.atmosphere.skyRow;
    assert.ok(Number.isInteger(originalRow));
    synced(host, guest, { type: 'properties', properties: { atmosphere: { sun: { ambient: '#112233' } } } });
    assert.equal(host.area.atmosphere.skyRow, originalRow);
    synced(host, guest, {
        type: 'properties',
        properties: {
            atmosphere: {
                sky: 'dusk',
                water: { texture: 'trm02_water01', tint: '#a09880' },
                grass: { on: true, density: 6, height: 0.7 },
                ground: 'blended',
                download: 'smaller',
            },
        },
    });
    assert.equal(host.area.atmosphere.sky, 'dusk');
    assert.equal(host.area.atmosphere.skyRow, undefined);
    const full = structuredClone(host.area.toJSON());
    synced(host, guest, { type: 'properties', properties: { atmosphere: { sky: null, skyRow: 2, water: null } } });
    assert.equal(host.area.atmosphere.sky, undefined);
    assert.equal(host.area.atmosphere.skyRow, 2);
    assert.equal(host.area.atmosphere.water, undefined);
    assert.deepEqual(host.area.atmosphere.grass, { on: true, density: 6, height: 0.7 });
    assert.equal(host.area.atmosphere.ground, 'blended');
    assert.equal(host.area.atmosphere.download, 'smaller');
    const after = structuredClone(host.area.toJSON());
    const steps = host.area.undoStack.length;
    for (const atmosphere of [{ water: { texture: '../bad' } }, { sky: 'dusk', skyRow: 2 }, { unknown: true }])
        assert.throws(() => host.apply({ type: 'properties', properties: { atmosphere } }));
    assert.equal(host.area.undoStack.length, steps);
    assert.deepEqual(host.area.toJSON(), after);
    synced(host, guest, { type: 'undo' });
    assert.deepEqual(host.area.toJSON(), full);
    synced(host, guest, { type: 'redo' });
    assert.deepEqual(host.area.toJSON(), after);
    for (let i = 0; i < 3; i++) synced(host, guest, { type: 'undo' });
    assert.deepEqual(host.area.toJSON(), before);
});

test('weighted shared scatter validates weights and preserves legacy equal-weight replay', () => {
    const host = setup(),
        guest = setup(),
        legacy = setup(),
        equal = setup();
    const c = {
        type: 'scatter',
        action: 'add',
        x: 10,
        y: 10,
        radius: 7,
        count: 12,
        seed: 17,
        spacing: 0.5,
        minScale: 1,
        maxScale: 1,
        avoidSteep: false,
        models: [
            { model: 'oak', share: 0 },
            { model: 'pine', share: 100 },
        ],
    };
    const before = structuredClone(host.area.toJSON());
    synced(host, guest, c);
    assert.equal(host.area.objects.length, 13);
    assert(host.area.objects.slice(1).every(o => o.model === 'pine' && !Object.hasOwn(o, 'share')));
    const after = structuredClone(host.area.toJSON());
    assert.ok(after.nextObjectId > before.nextObjectId);
    assert.ok(host.area.objects.every(o => o.id < after.nextObjectId));
    synced(host, guest, { type: 'undo' });
    const undone = host.area.toJSON();
    // Undo restores content, but must never make allocated identities reusable.
    assert.equal(undone.nextObjectId, after.nextObjectId);
    assert.deepEqual(undone, { ...before, nextObjectId: after.nextObjectId });
    assert.deepEqual(guest.area.toJSON(), undone);
    synced(host, guest, { type: 'redo' });
    assert.equal(host.area.toJSON().nextObjectId, after.nextObjectId);
    assert.deepEqual(host.area.toJSON(), after);
    assert.deepEqual(guest.area.toJSON(), after);
    const steps = host.area.undoStack.length;
    for (const share of [-1, Infinity, NaN, 1001, '2']) {
        assert.throws(() => host.apply({ ...c, models: [{ model: 'oak', share }] }));
        assert.deepEqual(host.area.toJSON(), after);
        assert.equal(host.area.undoStack.length, steps);
    }
    legacy.apply({ ...c, models: [{ model: 'oak' }, { model: 'pine' }] });
    equal.apply({
        ...c,
        models: [
            { model: 'oak', share: 1 },
            { model: 'pine', share: 1 },
        ],
    });
    assert.deepEqual(legacy.area.objects, equal.area.objects);
    assert.throws(
        () =>
            host.apply({
                type: 'shapePaint',
                points: [
                    { x: 2, y: 2 },
                    { x: 4, y: 2 },
                    { x: 4, y: 4 },
                ],
                texture: 'grass',
            }),
        /local-only|unknown|unsupported/i,
    );
    assert.deepEqual(host.area.toJSON(), after);
});
