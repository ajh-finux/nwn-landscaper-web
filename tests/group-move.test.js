// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './importmap.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
function setup() {
    const a = Area.create('group', 4, 'flat');
    a.created = 'group-test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 3 + i * 0.625 * 0.1 + j * 0.625 * 0.2;
    a.objects = [
        {
            id: 1,
            model: 'house',
            appearance: 800,
            x: 5,
            y: 5,
            z: 8,
            bearing: 0.5,
            scale: 1.2,
            solid: true,
            baked: false,
            tag: 'house',
            name: 'House',
            outline: [
                [4, 4],
                [6, 4],
                [6, 6],
            ],
            metadata: { source: 'authored' },
        },
    ];
    a.things = [
        {
            id: 2,
            kind: 'trigger',
            x: 8,
            y: 6,
            z: 7,
            bearing: 0.25,
            tag: 'threshold',
            outline: [
                [8, 6],
                [9, 6],
                [9, 7],
            ],
            fields: { LinkedTo: 'interior_door' },
            vars: [{ name: 'group', type: 'string', value: 'author-group' }],
            scripts: { OnClick: 'open_door' },
        },
    ];
    const originals = [
        {
            key: 'Placeable List:3:hall',
            kind: 'placeable',
            name: 'Hall',
            resref: 'hall',
            x: 12,
            y: 7,
            z: 9,
            bearing: 0.3,
            fields: { Appearance: 900, Useable: 0 },
            vars: [{ name: 'FXPG_SOURCE_ID', type: 'string', value: 'hall-source' }],
        },
        {
            key: 'Door List:4:door',
            kind: 'door',
            tag: 'hall_door',
            x: 13.5,
            y: 8,
            z: 11,
            bearing: 0.6,
            fields: { LinkedTo: 'hall_inside', LinkedToFlags: 2 },
            vars: [{ name: 'ls_orig', type: 'string', value: 'Door List:4:door' }],
        },
        { key: 'WaypointList:5:return', kind: 'waypoint', tag: 'hall_return', x: 14, y: 8, z: 11, bearing: 0 },
    ];
    a.originals.moved[originals[0].key] = {
        x: 13,
        y: 8,
        bearing: 0.6,
        z: 11,
        outline: [
            [12, 7],
            [14, 7],
            [14, 9],
        ],
        provenance: 'existing',
    };
    a.originals.edited[originals[0].key] = { name: 'Edited Hall', fields: { Useable: 0, Static: 0 } };
    return new CanvasDocument(a, originals);
}
const ids = ['object:1', 'thing:2', 'original:Placeable List:3:hall', 'original:Door List:4:door'];
function command(doc, identities = ids) {
    return {
        type: 'move',
        dx: 2.5,
        dy: 3,
        members: identities.map(identity => {
            const o = doc.find(identity);
            return {
                identity,
                expected: { x: o.x, y: o.y, ...(o.bearing != null ? { bearing: o.bearing } : {}), ...(o.z != null ? { z: o.z } : {}) },
            };
        }),
    };
}
const json = doc => structuredClone(doc.area.toJSON());

test('mixed group move matches single pose conventions and preserves metadata, outlines and native links', () => {
    const batch = setup(),
        singles = setup(),
        before = json(batch),
        originalSource = structuredClone(batch.originals);
    const c = command(batch),
        result = batch.apply(c);
    for (const member of c.members) {
        const o = singles.find(member.identity);
        singles.apply({ type: 'move', identity: member.identity, x: o.x + c.dx, y: o.y + c.dy });
    }
    assert.deepEqual(json(batch), json(singles));
    assert.equal(batch.area.undoStack.length, 1);
    assert.equal(singles.area.undoStack.length, 4);
    assert.equal(result.objects.length, 4);
    assert.equal(result.object, undefined);
    assert.deepEqual(
        result.objects.map(o => o.identity),
        ids,
    );
    const house = batch.find('object:1'),
        door = batch.find('original:Door List:4:door'),
        hall = batch.find('original:Placeable List:3:hall');
    assert(Math.abs(house.z - (8 + 0.25 + 0.6)) < 1e-5);
    assert.deepEqual(
        house.outline,
        before.objects[0].outline.map(([x, y]) => [x + c.dx, y + c.dy]),
    );
    assert.equal(house.metadata.source, 'authored');
    assert.equal(door.fields.LinkedTo, 'hall_inside');
    assert.equal(hall.provenance, 'existing');
    assert.equal(hall.z, 11);
    assert.equal(hall.fields.Static, 0);
    assert.equal(door.x - hall.x, 0.5);
    assert.equal(door.y - hall.y, 0);
    assert.deepEqual(batch.originals, originalSource);
    assert.equal(batch.find('original:WaypointList:5:return').x, 14); // unselected linked return does not move
    assert.equal(batch.area.nextObjectId, before.nextObjectId);
    assert.equal(batch.area.nextThingId, before.nextThingId);
});

test('batch patch syncs guests and one Undo/Redo exactly restores all selected poses', () => {
    const host = setup(),
        guest = setup(),
        before = json(host);
    const moved = host.apply(command(host));
    guest.patch(moved.patch);
    const after = json(host);
    assert.deepEqual(json(guest), after);
    for (const [type, expected] of [
        ['undo', before],
        ['redo', after],
    ]) {
        guest.patch(host.apply({ type }).patch);
        assert.deepEqual(json(host), expected);
        assert.deepEqual(json(guest), expected);
    }
    assert.equal(host.area.undoStack.length, 1);
});

test('invalid or stale member rejects the entire batch before mutation or undo', () => {
    const changes = [
        c => (c.members = []),
        c => delete c.members[2],
        c => (c.members = Array(1025).fill(c.members[0])),
        c => (c.members[3].identity = 'original:missing'),
        c => (c.members[3].identity = c.members[0].identity),
        c => (c.members[3].identity = 'Hall'),
        c => delete c.members[3].expected,
        c => (c.members[3].expected.x += 1),
        c => (c.members[3].expected.bearing += 0.1),
        c => (c.members[3].expected.z += 1),
        c => (c.members[3].expected.x = NaN),
        c => (c.members[3].expected.z = Infinity),
        c => (c.dx = NaN),
        c => (c.dy = Infinity),
        c => (c.dx = 40),
        c => (c.dy = -40),
        c => (c.x = 3),
    ];
    for (const change of changes) {
        const doc = setup();
        doc.apply({ type: 'move', identity: 'object:1', x: 6, y: 5 });
        doc.apply({ type: 'undo' });
        const before = json(doc),
            undo = [...doc.area.undoStack],
            redo = [...doc.area.redoStack],
            c = command(doc);
        change(c);
        assert.throws(() => doc.apply(c));
        assert.deepEqual(json(doc), before);
        assert.deepEqual(doc.area.undoStack, undo);
        assert.deepEqual(doc.area.redoStack, redo);
    }
});

test('zero delta validates expected poses but leaves undo and redo unchanged', () => {
    const doc = setup();
    doc.apply({ type: 'move', identity: 'object:1', x: 6, y: 5 });
    doc.apply({ type: 'undo' });
    const before = json(doc),
        undo = [...doc.area.undoStack],
        redo = [...doc.area.redoStack],
        c = { ...command(doc), dx: 0, dy: 0 };
    assert.deepEqual(doc.apply(c), { changed: false });
    assert.deepEqual(json(doc), before);
    assert.deepEqual(doc.area.undoStack, undo);
    assert.deepEqual(doc.area.redoStack, redo);
    c.members[2].expected.y += 1;
    assert.throws(() => doc.apply(c), /selection changed/);
});

test('concurrent translation, rotation or elevation invalidates the corresponding expected pose', () => {
    for (const mutate of [
        doc => doc.apply({ type: 'move', identity: 'object:1', x: 6, y: 5 }),
        doc => doc.apply({ type: 'move', identity: 'object:1', x: 5, y: 5, bearing: 0.8 }),
        doc => (doc.area.objects[0].z += 2),
    ]) {
        const doc = setup(),
            c = command(doc);
        mutate(doc);
        const before = json(doc),
            steps = doc.area.undoStack.length;
        assert.throws(() => doc.apply(c), /selection changed/);
        assert.deepEqual(json(doc), before);
        assert.equal(doc.area.undoStack.length, steps);
    }
});

test('all outline and elevation preparation completes before any member is changed', () => {
    for (const mutate of [doc => (doc.area.things[0].outline = [[8, 6], null]), doc => (doc.area.heightAt = () => NaN)]) {
        const doc = setup(),
            c = command(doc);
        mutate(doc);
        const before = json(doc);
        assert.throws(() => doc.apply(c));
        assert.deepEqual(json(doc), before);
        assert.equal(doc.area.undoStack.length, 0);
    }
});

test('1024 explicit members are accepted and legacy named single moves keep their object result', () => {
    const doc = setup();
    doc.area.objects = Array.from({ length: 1024 }, (_, i) => ({ id: i + 1, model: 'post', name: `Post ${i + 1}`, x: 5, y: 5 }));
    const c = command(
            doc,
            doc.area.objects.map(o => `object:${o.id}`),
        ),
        r = doc.apply(c);
    assert.equal(r.objects.length, 1024);
    assert.equal(doc.area.undoStack.length, 1);
    assert(doc.area.objects.every(o => o.x === 7.5 && o.y === 8));
    const one = doc.apply({ type: 'move', identity: 'Post 1', x: 9, y: 10 });
    assert.equal(one.object.identity, 'object:1');
    assert.equal(one.objects, undefined);
});
