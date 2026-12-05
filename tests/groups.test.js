// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Saved groups (groups.js): made, renamed and let go by the `group` command, one undo step each; a member in one group only;
// a deleted member leaves its group and a group under two members goes; undo brings both back; the first member is what a
// group turns round; and an area saved before groups opens and saves as it was. After ajh-finux's persistent-groups and
// group-move tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { CanvasArea } = await import('../js/canvas.js');
const { selectables, moveCommand, removeCommand, pivotOf } = await import('../js/selection.js');
const G = await import('../js/groups.js');

/** A house, its door and a return waypoint, a tree, and an imported door. */
function scene() {
    const a = Area.create('grp', 4, 'flat', 5);
    a.objects = [
        { id: 1, model: 'house_a', x: 10, y: 10, z: 5, bearing: 0, scale: 1 },
        { id: 2, model: 'tree_b', x: 30, y: 30, z: 5, bearing: 0, scale: 1 },
    ];
    a.nextObjectId = 3;
    a.things = [
        { id: 1, kind: 'door', blueprint: 'door_a', x: 12, y: 10, bearing: 0 },
        { id: 2, kind: 'waypoint', blueprint: 'nw_waypoint', x: 14, y: 10, bearing: 0 },
    ];
    a.nextThingId = 3;
    const ghosts = [{ key: 'Door List:4', kind: 'door', resref: 'door_b', x: 10, y: 14, bearing: 0 }];
    return { a, ghosts };
}
const HOUSE = ['object:1', 'thing:1', 'thing:2', 'original:Door List:4'];
const create = (a, members = HOUSE, id = 'house', name = 'House') =>
    applyCommand(a, { type: 'group', action: 'create', id, name, members });
const json = a => JSON.stringify(a.toJSON());

test('an area saved before groups opens and saves as it was, with no groups key', () => {
    const { a } = scene();
    const saved = a.toJSON();
    assert.equal('groups' in saved, false);
    const back = Area.fromJSON(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(back.groups, []);
    assert.deepEqual(back.toJSON(), saved);
});

test('areas saved before groups (the fixtures) open and save with no groups key, and save the same again', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const dir = new URL('./fixtures/', import.meta.url);
    for (const f of readdirSync(dir).filter(n => n.endsWith('.json'))) {
        const raw = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
        if (!raw.heights) continue;
        assert.equal('groups' in raw, false, `${f} is from before groups`);
        const once = Area.fromJSON(raw).toJSON();
        assert.equal('groups' in once, false, f);
        assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(once))).toJSON(), once, f);
    }
});

test('a group is made as one undo step, saved and read back, and undo and redo take it away and back', () => {
    const { a } = scene();
    const before = json(a),
        steps = a.undoStack.length;
    const r = create(a);
    assert.deepEqual(r.group, { id: 'house', name: 'House', members: HOUSE });
    assert.equal(a.undoStack.length, steps + 1);
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.deepEqual(back.groups, a.groups, 'saved and read back');
    assert.equal(json(back), json(a));
    a.undo();
    assert.equal(json(a), before, 'undo takes it away');
    a.redo();
    assert.deepEqual(a.groups, [{ id: 'house', name: 'House', members: HOUSE }]);
});

test('membership is explicit and exclusive: a member already grouped, or not in the area, is not taken', () => {
    const { a } = scene();
    create(a);
    // (the house is House's: the tree and the house make no group, as one alone is none)
    const r = applyCommand(a, { type: 'group', action: 'create', id: 'other', name: 'Other', members: ['object:1', 'object:2'] });
    assert.equal(r.group, null);
    assert.equal(a.groups.length, 1);
    const r2 = applyCommand(a, {
        type: 'group',
        action: 'create',
        id: 'other',
        name: 'Other',
        members: ['object:2', 'object:9', 'thing:1', 'thing:7'],
    });
    assert.equal(r2.group, null, 'only the tree is free and there');
    // A second group with House's id gets the next free one, the same in every editor.
    a.objects.push({ id: 3, model: 'rock', x: 1, y: 1, z: 5 });
    const r3 = create(a, ['object:2', 'object:3'], 'house', 'Rocks');
    assert.equal(r3.group.id, 'house-2');
    // Nothing is inferred: a waypoint tagged like the house, or standing beside it, is not a member.
    a.things.push({ id: 3, kind: 'waypoint', blueprint: 'nw_waypoint', x: 10.5, y: 10, bearing: 0, tag: 'house_a' });
    assert.deepEqual(G.withGroups(a, ['thing:3']), ['thing:3']);
});

test('a bad group command is refused before it takes an undo step', () => {
    const { a } = scene();
    const steps = a.undoStack.length;
    for (const [cmd, why] of [
        [{ action: 'create', id: 'x y', name: 'A', members: HOUSE }, /id/],
        [{ action: 'create', id: 'x', name: ' ', members: HOUSE }, /name/],
        [{ action: 'create', id: 'x', name: 'A', members: ['object:1'] }, /2 to/],
        [{ action: 'create', id: 'x', name: 'A', members: ['object:1', 'object:1'] }, /twice/],
        [{ action: 'create', id: 'x', name: 'A', members: ['object:1', 'tree'] }, /identity/],
        [{ action: 'rename', id: 'x', name: 'n'.repeat(81) }, /name/],
        [{ action: 'merge', id: 'x' }, /no group action/],
    ])
        assert.throws(() => applyCommand(a, { type: 'group', ...cmd }), why);
    assert.equal(a.undoStack.length, steps);
    // (someone else's in a live session may find the group gone: never refused there, it does nothing)
    const was = json(a);
    assert.deepEqual(applyCommand(a, { type: 'group', action: 'rename', id: 'gone', name: 'X' }).group, null);
    assert.deepEqual(applyCommand(a, { type: 'group', action: 'ungroup', id: 'gone' }).group, null);
    assert.equal(json(a), was);
});

test('rename and ungroup: one step each; of a group no longer there, nothing', () => {
    const { a } = scene();
    create(a);
    applyCommand(a, { type: 'group', action: 'rename', id: 'house', name: '  The   inn ' });
    assert.equal(a.groups[0].name, 'The inn', 'one line, trimmed');
    const placed = JSON.stringify(a.objects);
    applyCommand(a, { type: 'group', action: 'ungroup', id: 'house' });
    assert.deepEqual(a.groups, []);
    assert.equal(JSON.stringify(a.objects), placed, 'its members stay where they are');
    a.undo();
    assert.equal(a.groups[0].name, 'The inn', 'undo groups them again');
    a.undo();
    assert.equal(a.groups[0].name, 'House');
});

test('clicking a member takes the whole group; a group is whole only with every member there', () => {
    const { a } = scene();
    create(a);
    assert.deepEqual(G.withGroups(a, ['thing:2']), HOUSE, "in the group's own order");
    assert.deepEqual(G.withGroups(a, ['object:2', 'thing:1']), ['object:2', ...HOUSE]);
    assert.equal(G.wholeGroup(a, HOUSE)?.id, 'house');
    assert.equal(G.wholeGroup(a, [...HOUSE, 'object:2']), null);
    assert.deepEqual(
        G.partGroups(a, ['object:1']).map(p => [p.group.id, p.missing]),
        [['house', 3]],
    );
});

test('a group turns round its first member; moved and turned as one moveMany, one undo step', () => {
    const { a, ghosts } = scene();
    create(a);
    const list = selectables(a, ghosts).filter(s => HOUSE.includes(s.identity));
    // (in the group's order, as the Select tool takes them)
    list.sort((p, q) => HOUSE.indexOf(p.identity) - HOUSE.indexOf(q.identity));
    const pivot = G.groupPivot(a, list);
    assert.deepEqual(pivot, { x: 10, y: 10 }, 'the house, not the middle');
    assert.notDeepEqual(pivot, pivotOf(list));
    const before = json(a);
    applyCommand(a, moveCommand(a, list, { dx: 5, dy: 0, angle: Math.PI / 2, pivot }));
    assert.deepEqual([a.objects[0].x, a.objects[0].y], [15, 10], 'the house turns in place');
    assert.deepEqual([a.things[0].x, a.things[0].y], [15, 12], 'its door goes round it');
    assert.deepEqual([a.things[1].x, a.things[1].y], [15, 14]);
    assert.deepEqual(a.originals.moved['Door List:4'], { x: 11, y: 10, bearing: 1.571 });
    assert.deepEqual(a.groups[0].members, HOUSE, 'a move keeps the group');
    a.undo();
    assert.equal(json(a), before);
});

test('deleting a member drops it from its group, a group under two goes, and undo brings both back', () => {
    const { a, ghosts } = scene();
    create(a);
    const pick = (...ids) => selectables(a, ghosts).filter(s => ids.includes(s.identity));
    const start = json(a);
    applyCommand(a, removeCommand(pick('object:1')));
    assert.deepEqual(a.groups[0].members, ['thing:1', 'thing:2', 'original:Door List:4'], 'the next is now the first');
    applyCommand(a, removeCommand(pick('thing:1', 'original:Door List:4')));
    assert.deepEqual(a.groups, [], 'one left is no group');
    a.undo();
    assert.equal(a.groups[0].members.length, 3);
    a.undo();
    assert.equal(json(a), start, 'undo restores the group whole');
    // Any edit that takes a member out does it: the Things tool's remove too.
    applyCommand(a, { type: 'remove', list: 'things', ids: [2] });
    assert.deepEqual(a.groups[0].members, ['object:1', 'thing:1', 'original:Door List:4']);
    // An original put back by itself doesn't come back into its group.
    applyCommand(a, removeCommand(pick('original:Door List:4')));
    applyCommand(a, { type: 'set', changes: [{ path: ['originals', 'removed'], value: [] }] });
    assert.deepEqual(a.groups[0].members, ['object:1', 'thing:1']);
});

test('a save with groups that are not ones reads those that are', () => {
    const { a } = scene();
    const saved = a.toJSON();
    saved.groups = [
        { id: 'a', name: 'A', members: ['object:1', 'thing:1', 'thing:1', 'bad'] },
        { id: 'b', name: 'B', members: ['thing:1', 'thing:2'] },
        { id: 'c', name: '', members: ['object:2', 'thing:2'] },
        { id: 'a', name: 'Again', members: ['object:2', 'thing:2'] },
        { id: 'd', name: 'D', members: ['object:2', 'object:99'] },
        'nonsense',
    ];
    const back = Area.fromJSON(saved);
    assert.deepEqual(back.groups, [{ id: 'a', name: 'A', members: ['object:1', 'thing:1'] }], 'B left with one; the rest not groups');
    assert.deepEqual(Area.fromJSON({ ...saved, groups: 'x' }).groups, []);
});

test('a canvas made from an area keeps its groups but imported objects; its header keeps them, none when there are none', () => {
    const { a } = scene();
    create(a);
    create(a, ['object:2', 'original:Door List:4'], 'pair', 'Pair');
    assert.equal(a.groups.length, 1, 'the imported door is House’s');
    const c = CanvasArea.fromArea(a, 'grpc', 8);
    assert.deepEqual(c.groups, [{ id: 'house', name: 'House', members: ['object:1', 'thing:1', 'thing:2'] }]);
    assert.deepEqual(c.header().groups, c.groups);
    const plain = scene().a;
    assert.equal('groups' in CanvasArea.fromArea(plain, 'grpd', 8).header(), false);
});

test("a set or a revert can't leave groups that aren't ones: they are read as a save is, so later edits and saves go on", () => {
    const { a } = scene();
    // (no members: tidy() once threw on every later command)
    applyCommand(a, { type: 'set', changes: [{ path: ['groups'], value: [{ id: 'x', name: 'x' }] }] });
    assert.deepEqual(a.groups, []);
    assert.equal(create(a).group?.id, 'house', 'the next edit works');
    applyCommand(a, { type: 'set', changes: [{ path: ['groups'], value: 'nonsense' }] });
    assert.deepEqual(a.groups, []);
    // A revert carrying a group whose name the engine refuses (over 80 characters): not kept.
    applyCommand(a, {
        type: 'revert',
        records: { groups: [{ id: 'long', b: { id: 'long', name: 'n'.repeat(500), members: ['object:1', 'object:2'] }, bi: 0 }] },
    });
    assert.deepEqual(a.groups, []);
    assert.equal('groups' in a.toJSON(), false);
});
