// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's sums (selection.js): what a box, circle, lasso or click takes, Replace, Add and Subtract, the same model and
// type, the bounded and snapped move, and its edits: a move and turn of objects, things and originals as one set, and Delete as
// one removeMany, each one undo step. The shape cases follow ajh-finux's tests of his select-objects.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const {
    SELECT_MAX,
    hull,
    inside,
    overlaps,
    enclosed,
    marquee,
    hitsOf,
    combine,
    selectables,
    matchKey,
    matching,
    precisionStep,
    boundedDelta,
    pivotOf,
    moveCommand,
    removeCommand,
    unchanged,
} = await import('../js/selection.js');
const { ThingsTool } = await import('../js/things.js');

const sq = (x, y, s = 10) => [
    { x, y },
    { x: x + s, y },
    { x: x + s, y: y + s },
    { x, y: y + s },
];

test('shapes: a point inside or on the edge, overlap, enclosure, and the hull', () => {
    const box = sq(0, 0);
    assert.ok(inside({ x: 5, y: 5 }, box));
    assert.ok(inside({ x: 10, y: 5 }, box), 'on the edge counts');
    assert.ok(!inside({ x: 11, y: 5 }, box));
    assert.ok(overlaps(box, sq(9, 9)), 'corners overlapping');
    assert.ok(
        overlaps(box, [
            { x: -5, y: 5 },
            { x: 15, y: 5 },
            { x: 15, y: 6 },
            { x: -5, y: 6 },
        ]),
        'crossing, no corner inside',
    );
    assert.ok(!overlaps(box, sq(20, 20)));
    assert.ok(enclosed(sq(2, 2, 3), box));
    assert.ok(!enclosed(sq(8, 8, 5), box), 'sticking out');
    const h = hull([...sq(0, 0), { x: 5, y: 5 }, { x: 5, y: 0 }]);
    assert.equal(h.length, 4, 'the middle and an edge point are not corners');
});

test('marquee: a box between the ends, a circle round the start, the lasso as drawn', () => {
    const pts = [
        { x: 0, y: 0 },
        { x: 3, y: 1 },
        { x: 10, y: 4 },
    ];
    assert.deepEqual(marquee('box', pts), [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 4 },
        { x: 0, y: 4 },
    ]);
    const c = marquee('circle', pts);
    assert.equal(c.length, 64);
    for (const p of c) assert.ok(Math.abs(Math.hypot(p.x, p.y) - Math.hypot(10, 4)) < 1e-9);
    assert.equal(marquee('lasso', pts), pts);
});

test('hitsOf: a click takes the one under it; a shape takes what it touches, or only what is wholly inside', () => {
    const outlines = new Map([
        ['object:1', sq(0, 0)],
        ['object:2', sq(20, 0)],
        ['thing:3', sq(5, 5)],
    ]);
    assert.deepEqual(hitsOf(outlines, 'box', [{ x: 25, y: 5 }]), ['object:2']);
    assert.deepEqual(hitsOf(outlines, 'box', [{ x: 7, y: 7 }]), ['thing:3'], 'overlapping: the last drawn');
    assert.deepEqual(hitsOf(outlines, 'box', [{ x: 50, y: 50 }]), []);
    const drag = [
        { x: -1, y: -1 },
        { x: 12, y: 12 },
    ];
    assert.deepEqual(hitsOf(outlines, 'box', drag), ['object:1', 'thing:3']);
    assert.deepEqual(hitsOf(outlines, 'box', drag, 'enclosed'), ['object:1']);
    const lasso = [
        { x: 18, y: -2 },
        { x: 32, y: -2 },
        { x: 32, y: 12 },
        { x: 18, y: 12 },
    ];
    assert.deepEqual(hitsOf(outlines, 'lasso', lasso), ['object:2']);
});

test('combine: replace, add, subtract, and the most a selection holds', () => {
    const s = new Set(['a', 'b']);
    assert.deepEqual([...combine(s, ['c'], 'replace')], ['c']);
    assert.deepEqual([...combine(s, ['c'], 'add')], ['a', 'b', 'c']);
    assert.deepEqual([...combine(s, ['a'], 'subtract')], ['b']);
    assert.equal(
        combine(
            new Set(),
            Array.from({ length: SELECT_MAX + 1 }, (_, k) => k),
            'add',
        ),
        null,
    );
});

/** A flat 4-tile area (40 m) with two rocks, a baked tree, a placeable, two things and an imported original. */
function scene() {
    const a = Area.create('cc', 4, 'flat', 5);
    a.objects = [
        { id: 1, model: 'rock_a', x: 10, y: 10, z: 5, bearing: 0, scale: 1 },
        { id: 2, model: 'Rock_A.mdl', x: 14, y: 10, z: 5, bearing: 0, scale: 1 },
        { id: 3, model: 'tree_b', x: 20, y: 20, z: 5, bearing: 0, scale: 1 },
        { id: 4, model: 'chest', x: 30, y: 30, z: 5, bearing: 0, scale: 1, baked: false },
    ];
    a.nextObjectId = 5;
    a.things = [
        { id: 1, kind: 'waypoint', blueprint: 'nw_waypoint', x: 12, y: 14, bearing: 0 },
        {
            id: 2,
            kind: 'trigger',
            blueprint: 'newtrigger',
            x: 5,
            y: 5,
            bearing: 0,
            outline: [
                [5, 5],
                [8, 5],
                [8, 8],
            ],
        },
    ];
    a.nextThingId = 3;
    const ghosts = [{ key: 'door:7', kind: 'door', resref: 'door_a', x: 25, y: 5, bearing: 0 }];
    return { a, ghosts };
}

test('selectables: objects, things and originals, with what Same model and Same type compare', () => {
    const { a, ghosts } = scene();
    const all = selectables(a, ghosts);
    assert.deepEqual(
        all.map(s => s.identity),
        ['object:1', 'object:2', 'object:3', 'object:4', 'thing:1', 'thing:2', 'original:door:7'],
    );
    const by = new Map(all.map(s => [s.identity, s]));
    assert.equal(matchKey(by.get('object:2'), 'model'), 'rock_a', 'case and .mdl aside');
    assert.equal(matchKey(by.get('object:4'), 'type'), 'placeable');
    assert.equal(matchKey(by.get('object:1'), 'type'), 'scenery');
    assert.equal(matchKey(by.get('original:door:7'), 'type'), 'door');
    assert.equal(matchKey({ model: '@import:tile3:2' }, 'model'), null, "an imported tile's scenery matches nothing");
    const shown = new Set(all.map(s => s.identity));
    assert.deepEqual(matching(all, new Set(['object:1']), shown, 'model'), ['object:1', 'object:2']);
    assert.deepEqual(matching(all, new Set(['object:1']), shown, 'type'), ['object:1', 'object:2', 'object:3']);
    shown.delete('object:2');
    assert.deepEqual(matching(all, new Set(['object:1']), shown, 'model'), ['object:1'], 'only what is shown');
});

test('boundedDelta: kept to an axis, snapped, and held inside where each may stand', () => {
    const { a, ghosts } = scene();
    const all = selectables(a, ghosts),
        pick = (...ids) => all.filter(s => ids.includes(s.identity));
    const rocks = pick('object:1', 'object:2');
    assert.deepEqual(boundedDelta(a, rocks, { dx: 3, dy: 4 }), { dx: 3, dy: 4 });
    assert.deepEqual(boundedDelta(a, rocks, { dx: 3, dy: 4, axis: 'east-west' }), { dx: 3, dy: 0 });
    assert.deepEqual(boundedDelta(a, rocks, { dx: 3.3, dy: 0, snap: true, spacing: 2 }), { dx: 4, dy: 0 }, 'the first one on the grid');
    // A placeable stays inside the area; a baked rock may go onto the band.
    const chest = pick('object:4');
    assert.equal(boundedDelta(a, chest, { dx: 50, dy: 0 }).dx, 10);
    const band = a.band?.offset ?? 0;
    assert.equal(boundedDelta(a, pick('object:3'), { dx: 500, dy: 0 }).dx, 20 + band);
    // A trigger's corners stay inside too.
    assert.equal(boundedDelta(a, pick('thing:2'), { dx: -10, dy: 0 }).dx, -5);
    assert.throws(() => boundedDelta(a, rocks, { dx: Number.NaN, dy: 0 }), /finite/);
    assert.throws(() => precisionStep('0.01', 'Grid'), /0.1 to 100/);
    assert.deepEqual(pivotOf(rocks), { x: 12, y: 10 });
});

test('a move and turn of objects, things and an original is one set, one undo step, and undo puts all back', () => {
    const { a, ghosts } = scene();
    const all = selectables(a, ghosts);
    const before = JSON.stringify(a.toJSON());
    const steps = a.undoStack?.length;
    const list = all.filter(s => ['object:1', 'object:2', 'thing:1', 'thing:2', 'original:door:7'].includes(s.identity));
    const cmd = moveCommand(a, list, { dx: 2, dy: 1, angle: Math.PI / 2, pivot: { x: 10, y: 10 } }, s =>
        s.record.id === 1 ? 6.5 : undefined,
    );
    assert.equal(cmd.type, 'moveMany');
    assert.deepEqual(JSON.parse(JSON.stringify(cmd)), cmd, 'plain JSON');
    const was = a.objects[0];
    applyCommand(a, cmd);
    assert.notEqual(a.objects[0], was, 'a moved object is a new record, which the view redraws (view.js syncObjects)');
    const o1 = a.objects.find(o => o.id === 1),
        o2 = a.objects.find(o => o.id === 2);
    assert.deepEqual([o1.x, o1.y, o1.z], [12, 11, 6.5], 'the pivot turns in place, then moves; its footing height');
    assert.deepEqual([o2.x, o2.y, o2.z], [12, 15, 5], 'a quarter turn round the pivot is exact; height kept');
    assert.ok(Math.abs(o2.bearing - Math.PI / 2) < 1e-4, 'each turns by the angle too');
    const t2 = a.things.find(t => t.id === 2);
    assert.deepEqual(t2.outline, [
        [17, 6],
        [17, 9],
        [14, 9],
    ]);
    assert.deepEqual([t2.x, t2.y], [17, 6], "a trigger's place is its first corner");
    assert.deepEqual(a.originals.moved['door:7'], { x: 17, y: 26, bearing: 1.571 });
    if (steps !== undefined) assert.equal(a.undoStack.length, steps + 1);
    a.undo();
    assert.equal(JSON.stringify(a.toJSON()), before, 'undo puts every one back');
});

test('Delete takes objects, things and originals out as one removeMany, one undo step', () => {
    const { a, ghosts } = scene();
    a.originals.moved['door:7'] = { x: 26, y: 6, bearing: 0 };
    const before = JSON.stringify(a.toJSON());
    const all = selectables(a, ghosts);
    const cmd = removeCommand(all.filter(s => ['object:2', 'object:4', 'thing:1', 'original:door:7'].includes(s.identity)));
    assert.deepEqual(cmd, { type: 'removeMany', objects: [2, 4], things: [1], originals: ['door:7'] });
    const r = applyCommand(a, cmd);
    assert.deepEqual(
        a.objects.map(o => o.id),
        [1, 3],
    );
    assert.deepEqual(
        a.things.map(t => t.id),
        [2],
    );
    assert.deepEqual(a.originals.removed, ['door:7']);
    assert.equal(a.originals.moved['door:7'], undefined, 'as Take out leaves it');
    assert.equal(r.removed.length, 3);
    a.undo();
    assert.equal(JSON.stringify(a.toJSON()), before);
    assert.throws(() => applyCommand(a, { type: 'removeMany', objects: ['x'] }), /by its id/);
    assert.equal(JSON.stringify(a.toJSON()), before, 'a refused one changes nothing');
});

test('a moved imported object is the same member when read again, so it can be moved again; a moved or removed one is not', () => {
    const { a } = scene();
    // (the Things tool's own ghosts(), given only what it reads: the area and the imported originals)
    const tool = { area: () => a, originals: [{ key: 'door:7', kind: 'door', resref: 'door_a', x: 25, y: 5, bearing: 0 }] };
    tool.ghosts = ThingsTool.prototype.ghosts;
    a.originals.moved['door:7'] = { x: 26, y: 6, bearing: 0 };
    // (ghosts() makes a new copy of a moved original each time it is asked)
    const before = selectables(a, tool.ghosts()),
        again = selectables(a, tool.ghosts());
    assert.ok(unchanged(before, again), 'the same selection, read twice');
    a.originals.moved['door:7'] = { x: 30, y: 6, bearing: 0 };
    assert.ok(!unchanged(before, selectables(a, tool.ghosts())), 'moved meanwhile: changed');
    a.objects = a.objects.filter(o => o.id !== 2);
    assert.ok(!unchanged(before, selectables(a, tool.ghosts())), 'one removed: changed');
});
