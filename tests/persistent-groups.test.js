// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './importmap.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { groupPose, captureGroup, translateCapturedGroup } = await import('../js/persistent-groups.js');
const ids = ['object:1', 'original:Door List:4:door', 'thing:2'];
function fixture() {
    const a = Area.create('group', 4, 'flat');
    a.created = 'persistent-group-test';
    a.objects = [
        {
            id: 1,
            model: 'house',
            x: 10,
            y: 10,
            z: 0,
            bearing: 0,
            outline: [
                [9, 9],
                [11, 9],
                [11, 11],
            ],
        },
        { id: 3, model: 'tree', x: 20, y: 20 },
    ];
    a.things = [{ id: 2, kind: 'waypoint', x: 12, y: 10, z: 0, bearing: 0, tag: 'return' }];
    const originals = [
        {
            key: 'Door List:4:door',
            kind: 'door',
            x: 11,
            y: 10,
            z: 0,
            bearing: 0,
            fields: { LinkedTo: 'inside', LinkedToFlags: 2 },
            vars: [{ name: 'FXPG_SOURCE_ID', value: 'door-source' }],
        },
    ];
    return new CanvasDocument(a, originals);
}
const members = doc => ids.map(identity => ({ identity, expected: groupPose(doc.find(identity)) }));
const create = doc => doc.apply({ type: 'group', action: 'create', id: 'house', name: 'House', members: members(doc) });
const move = doc => ({ type: 'group-transform', id: 'house', members: members(doc), dx: 2, dy: 3, angle: Math.PI / 2 });
const snapshot = doc => structuredClone(doc.area.toJSON());
test('explicit group survives save/load, host patch, rotation, translation, undo and redo', () => {
    const host = fixture(),
        guest = fixture(),
        legacy = snapshot(host);
    assert.deepEqual(Area.fromJSON(legacy).toJSON(), legacy);
    guest.patch(create(host).patch);
    const before = snapshot(host);
    assert.deepEqual(snapshot(guest), before);
    const reopened = new CanvasDocument(Area.fromJSON(before), host.originals);
    assert.deepEqual(reopened.area.groups, host.area.groups);
    assert.deepEqual(reopened.area.objects, host.area.objects);
    const result = host.apply(move(host));
    guest.patch(result.patch);
    const after = snapshot(host);
    assert.deepEqual(snapshot(guest), after);
    const near = (a, b) => assert(Math.abs(a - b) < 1e-8);
    for (const [id, x, y] of [
        [ids[0], 12, 13],
        [ids[1], 12, 14],
        [ids[2], 12, 15],
    ]) {
        const o = host.find(id);
        near(o.x, x);
        near(o.y, y);
        near(o.bearing, Math.PI / 2);
    }
    assert.deepEqual(host.find(ids[1]).fields, { LinkedTo: 'inside', LinkedToFlags: 2 });
    assert.deepEqual(host.find(ids[1]).vars, host.originals[0].vars);
    assert.deepEqual(host.area.objects[1], legacy.objects[1]);
    near(host.find(ids[0]).outline[0][0], 13);
    near(host.find(ids[0]).outline[0][1], 12);
    assert.equal(host.area.undoStack.length, 2);
    guest.patch(host.apply({ type: 'undo' }).patch);
    assert.deepEqual(snapshot(host), before);
    assert.deepEqual(snapshot(guest), before);
    guest.patch(host.apply({ type: 'redo' }).patch);
    assert.deepEqual(snapshot(host), after);
    assert.deepEqual(snapshot(guest), after);
});
test('stale, missing, partial, duplicate and out-of-bounds group operations leave state and undo untouched', () => {
    const doc = fixture();
    create(doc);
    const verify = c => {
        const before = snapshot(doc),
            n = doc.area.undoStack.length;
        assert.throws(() => doc.apply(c));
        assert.deepEqual(snapshot(doc), before);
        assert.equal(doc.area.undoStack.length, n);
    };
    const stale = move(doc);
    stale.members[1].expected.x++;
    verify(stale);
    const partial = move(doc);
    partial.members.pop();
    verify(partial);
    const duplicate = move(doc);
    duplicate.members[2] = duplicate.members[1];
    verify(duplicate);
    verify({ ...move(doc), dx: 40 });
    verify({ type: 'move', identity: ids[0], x: 12, y: 12 });
    verify({ type: 'edit', identity: ids[0], properties: { bearing: 1 } });
    const missing = move(doc);
    doc.area.things = [];
    verify(missing);
});
test('rename and ungroup preserve objects and links and can be undone', () => {
    const doc = fixture();
    create(doc);
    doc.apply({ type: 'group', action: 'rename', id: 'house', name: 'Inn', expectedMembers: ids });
    const before = snapshot(doc);
    assert.equal(doc.area.groups[0].name, 'Inn');
    doc.apply({ type: 'group', action: 'ungroup', id: 'house', expectedMembers: ids });
    const after = snapshot(doc);
    assert.deepEqual(after.objects, before.objects);
    assert.deepEqual(Area.fromJSON(after).objects, doc.area.objects);
    assert.deepEqual(after.things, before.things);
    assert.deepEqual(after.originals, before.originals);
    assert.equal(doc.area.groups.length, 0);
    doc.apply({ type: 'undo' });
    assert.deepEqual(snapshot(doc), before);
});

test('a captured single-member drag moves all explicit members and rejects a stale gesture', () => {
    const doc = fixture();
    create(doc);
    const drag = captureGroup(doc, ids[1]);
    assert.equal(drag.selected.x, 11);
    doc.apply(translateCapturedGroup(drag, 1, 2));
    assert.deepEqual(
        ids.map(id => [doc.find(id).x, doc.find(id).y]),
        [
            [11, 12],
            [12, 12],
            [13, 12],
        ],
    );
    const before = snapshot(doc),
        steps = doc.area.undoStack.length;
    assert.throws(() => doc.apply(translateCapturedGroup(drag, 1, 2)));
    assert.deepEqual(snapshot(doc), before);
    assert.equal(doc.area.undoStack.length, steps);
});
test('duplicate FXPG metadata or nearby objects never infer group membership', () => {
    const doc = fixture();
    doc.area.things.push({ id: 9, kind: 'door', x: 11.01, y: 10, vars: [{ name: 'FXPG_SOURCE_ID', value: 'door-source' }] });
    create(doc);
    assert.deepEqual(doc.area.groups[0].members, ids);
    const unrelated = structuredClone(doc.find('thing:9'));
    doc.apply(move(doc));
    assert.deepEqual(doc.find('thing:9'), unrelated);
});

test('malformed saved membership is rejected, and a missing member remains explicit on reopen', () => {
    const doc = fixture();
    create(doc);
    const saved = snapshot(doc);
    assert.throws(() => Area.fromJSON({ ...saved, groups: [{ id: 'bad', name: 'Bad', members: ['object:1', 'object:1'] }] }));
    assert.throws(() =>
        Area.fromJSON({ ...saved, groups: [...saved.groups, { id: 'other', name: 'Other', members: ['object:1', 'object:3'] }] }),
    );
    saved.things = [];
    const reopened = new CanvasDocument(Area.fromJSON(saved), doc.originals);
    assert.deepEqual(reopened.area.groups[0].members, ids);
    assert.throws(() => captureGroup(reopened, ids[0]));
});
test('rotation of a previously moved original outline uses its current, not imported, position', () => {
    const doc = fixture();
    doc.originals[0].outline = [
        [10, 9],
        [12, 9],
        [12, 11],
    ];
    doc.area.originals.moved[doc.originals[0].key] = { x: 13, y: 10, bearing: 0 };
    create(doc);
    doc.apply(move(doc));
    const point = doc.find(ids[1]).outline[0];
    assert(Math.abs(point[0] - 13) < 1e-8);
    assert(Math.abs(point[1] - 15) < 1e-8);
});

test('explicit removal updates only affected group membership and Undo restores it on host and guest', () => {
    const host = fixture(),
        guest = fixture();
    guest.patch(create(host).patch);
    const before = snapshot(host);
    const target = id => ({ identity: id, expected: groupPose(host.find(id)) });
    const stale = target(ids[1]);
    stale.expected.x++;
    assert.throws(() => host.apply({ type: 'remove', members: [target(ids[0]), stale] }));
    assert.throws(() => host.apply({ type: 'remove', members: [target(ids[0]), target(ids[0])] }));
    assert.throws(() => host.apply({ type: 'remove', members: [target(ids[0]), { identity: 'object:999', expected: {} }] }));
    assert.deepEqual(snapshot(host), before);
    assert.equal(host.area.undoStack.length, 1);
    guest.patch(host.apply({ type: 'remove', members: [target(ids[1])] }).patch);
    assert.deepEqual(host.area.groups[0].members, [ids[0], ids[2]]);
    assert.deepEqual(host.area.originals.removed, [host.originals[0].key]);
    assert.deepEqual(host.area.objects, before.objects);
    assert.deepEqual(host.area.things, before.things);
    assert.deepEqual(snapshot(guest), snapshot(host));
    const after = snapshot(host);
    guest.patch(host.apply({ type: 'undo' }).patch);
    assert.deepEqual(snapshot(host), before);
    assert.deepEqual(snapshot(guest), before);
    guest.patch(host.apply({ type: 'redo' }).patch);
    assert.deepEqual(snapshot(guest), after);
    guest.patch(host.apply({ type: 'remove', identity: ids[0] }).patch);
    assert.equal(host.area.groups.length, 0);
    assert.equal(host.area.things.length, 1);
    assert.deepEqual(snapshot(guest), snapshot(host));
});

test('cardinal turns at the map edge are exact, full turns are no-ops, and real overflow still fails', () => {
    const doc = fixture();
    Object.assign(doc.area.objects[0], { x: 10, y: 0 });
    Object.assign(doc.originals[0], { x: 20, y: 0 });
    Object.assign(doc.area.things[0], { x: 15, y: 0 });
    create(doc);
    const before = snapshot(doc),
        steps = doc.area.undoStack.length;
    for (const angle of [2 * Math.PI, -2 * Math.PI]) {
        assert.equal(doc.apply({ ...move(doc), dx: 0, dy: 0, angle }).changed, false);
        assert.deepEqual(snapshot(doc), before);
        assert.equal(doc.area.undoStack.length, steps);
    }
    assert.throws(() => doc.apply({ ...move(doc), dx: -0.001, dy: 0, angle: -Math.PI }));
    assert.deepEqual(snapshot(doc), before);
    assert.equal(doc.area.undoStack.length, steps);
    doc.apply({ ...move(doc), dx: 0, dy: 0, angle: -Math.PI });
    assert.deepEqual(
        ids.map(id => [doc.find(id).x, doc.find(id).y]),
        [
            [10, 0],
            [0, 0],
            [5, 0],
        ],
    );
    assert.equal(doc.area.undoStack.length, steps + 1);
    doc.apply({ type: 'undo' });
    assert.deepEqual(snapshot(doc), before);
    doc.apply({ ...move(doc), dx: 0, dy: 0, angle: Math.PI / 2 });
    assert.deepEqual(
        ids.map(id => [doc.find(id).x, doc.find(id).y]),
        [
            [10, 0],
            [10, 10],
            [10, 5],
        ],
    );
});
