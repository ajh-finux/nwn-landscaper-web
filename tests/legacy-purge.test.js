// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The legacy tile purge (legacy-purge.js and its command): what the plan takes and what it leaves, one undo step, a replay of
// the command making the same area, and a road over the old ground that can't bring it back once moved or removed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { planPurge, purgeRefusal } = await import('../js/legacy-purge.js');

const KEYS = ['0000', '0000_0', '0000_1', '0100', '0001'];
/** An imported 2 by 2 tile area as the engine writes one: the ground picture as palette 0, the tiles' objects ids 1 to 5. */
function imported0() {
    const a = Area.create('imp', 2, 'flat', 5);
    a.palette = ['@import:imp'];
    a.materials.fill(0);
    a.blend.fill(0);
    a.objects = KEYS.map((key, n) => ({
        id: n + 1,
        model: `@import:imp:${key}`,
        x: 5 + n,
        y: 5,
        z: 5,
        bearing: 0,
        scale: 1,
        solid: true,
        baked: true,
    }));
    a.nextObjectId = KEYS.length + 1;
    return a;
}
const made = JSON.stringify(imported0().toJSON());
function imported() {
    return Area.fromJSON(JSON.parse(made));
}
const source = (more = {}) => ({ name: 'imp', available: true, kind: 'surface', tiles: 2, tilesY: 2, keys: KEYS, note: '', ...more });
const json = a => JSON.stringify(a.toJSON());

test('the plan takes the ground picture and the tiles’ objects, and keeps copies, placeables and the builder’s objects', () => {
    const a = imported();
    // A copy of a tile tree (same model, new id), one made a placeable, one of another import, and the builder's own.
    a.objects.push({ ...a.objects[1], id: 6, x: 20 });
    a.objects[2].baked = false;
    a.objects.push({ ...a.objects[0], id: 7, model: '@import:other:0000' });
    a.objects.push({ id: 8, model: 'tree01', x: 3, y: 3, z: 5, bearing: 0, scale: 1, solid: true, baked: true });
    a.nextObjectId = 9;
    // The builder's paint on one sample, and a soft edge over the picture on another.
    a.materials[10] = a.materialIndex('dirt');
    a.blend[11] = (128 << 8) | a.materialIndex('dirt');
    const plan = planPurge(a, source(), { grass: 'grass1', scenery: true });
    assert.equal(plan.refused, undefined);
    assert.deepEqual(
        plan.removed.map(o => [o.id, o.key]),
        [
            [1, '0000'],
            [2, '0000_0'],
            [4, '0100'],
            [5, '0001'],
        ],
    );
    assert.deepEqual(
        plan.kept.map(o => [o.id, o.why]),
        [
            [3, 'made a placeable'],
            [6, 'a copy, or not from the tiles'],
            [7, "another import's"],
        ],
    );
    assert.equal(plan.ground.samples, a.materials.length - 1, 'every sample but the dirt one');
    const before = json(a);
    const r = applyCommand(a, plan.command);
    const g = a.palette.indexOf('grass1');
    assert.ok(g > 0);
    assert.equal(a.materials[10], a.palette.indexOf('dirt'), 'the builder’s paint stays');
    assert.equal(a.materials[11], g, 'the picture under a soft edge is grass now');
    assert.equal(a.blend[11], (128 << 8) | a.palette.indexOf('dirt'), 'the soft edge stays');
    assert.ok(a.materials.every((m, k) => k === 10 || m === g));
    assert.deepEqual(
        a.objects.map(o => o.id),
        [3, 6, 7, 8],
    );
    assert.equal(r.removed.length, 4);
    // One undo step puts it all back.
    assert.equal(applyCommand(a, { type: 'undo' }).done, true);
    assert.equal(json(a), before);
});

test('a replay of the logged command makes the same area; a plan applied on ground changed since leaves the change', () => {
    const a = imported(),
        b = imported();
    const plan = planPurge(a, source(), { grass: 'grass1', scenery: true });
    const cmd = JSON.parse(JSON.stringify(plan.command));
    applyCommand(a, plan.command);
    applyCommand(b, cmd);
    assert.equal(json(a), json(b), 'byte for byte');
    // Someone painted and took a tile object out before the plan reached them.
    const c = imported();
    c.materials[0] = c.materialIndex('dirt');
    applyCommand(c, { type: 'remove', list: 'objects', ids: [1] });
    applyCommand(c, cmd);
    assert.equal(c.materials[0], c.palette.indexOf('dirt'));
    assert.equal(c.objects.length, 0);
});

test('each half alone: the ground without the scenery, the scenery without the ground', () => {
    const a = imported();
    applyCommand(a, planPurge(a, source(), { grass: 'grass1' }).command);
    assert.equal(a.objects.length, KEYS.length);
    const b = imported();
    applyCommand(b, planPurge(b, source(), { scenery: true }).command);
    assert.equal(b.objects.length, 0);
    assert.deepEqual(b.palette, ['@import:imp'], 'no texture added');
    assert.ok(b.materials.every(m => m === 0));
});

test('a road over the old ground keeps it no more: moved or removed, grass shows where it was', () => {
    const a = imported();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 4, y: 10 },
            { x: 26, y: 10 },
        ],
        width: 4,
        fade: 1,
        texture: 'floorCobble',
    });
    const road = a.curves[0];
    const plan = planPurge(a, source(), { grass: 'grass1' });
    assert.deepEqual(plan.ground.curves, [road.id]);
    assert.ok(plan.ground.curved > 0);
    applyCommand(a, plan.command);
    const g = a.palette.indexOf('grass1'),
        cobble = a.palette.indexOf('floorCobble');
    assert.ok(
        a.materials.every(m => m === g || m === cobble),
        'the road shows where it is, grass elsewhere',
    );
    applyCommand(a, { type: 'curveRemove', id: road.id });
    assert.ok(
        a.materials.every(m => m === g),
        'removed, the road gives back grass',
    );
    assert.ok(
        a.blend.every(b => !(b >> 8) || (b & 255) !== 0),
        'no soft edge onto the old ground',
    );
});

test('refused: an interior or underground area, missing or stale import records, and nothing chosen', () => {
    const a = imported();
    assert.match(planPurge(a, source(), {}).refused, /choose/);
    assert.match(planPurge(a, null, { scenery: true }).refused, /record/);
    assert.match(planPurge(a, source({ available: false, note: 'no kept original' }), { scenery: true }).refused, /no kept/);
    assert.match(planPurge(a, source({ kind: 'interior' }), { scenery: true }).refused, /interior/);
    assert.match(planPurge(a, source({ tiles: 3 }), { scenery: true }).refused, /size/);
    const cave = Area.create('cv', 2, 'cave', 0);
    cave.palette[0] = '@import:cv';
    assert.match(purgeRefusal(cave), /outdoor/);
    assert.throws(() => applyCommand(cave, { type: 'legacyPurge', from: '@import:cv', grass: null, samples: [], objects: [] }), /outdoor/);
    assert.match(purgeRefusal(Area.create('x', 2, 'flat', 5)), /imported/);
});

test('no proven record of the objects: none is taken, all are listed as kept', () => {
    const a = imported();
    const none = planPurge(a, source({ keys: null, note: 'damaged' }), { scenery: true });
    assert.equal(none.command, null);
    assert.deepEqual(new Set(none.kept.map(o => o.why)), new Set(['damaged']));
    // Keys in another order: only an object whose id and model agree with it is taken.
    const plan = planPurge(a, source({ keys: [...KEYS].reverse() }), { scenery: true });
    assert.deepEqual(
        plan.removed.map(o => o.id),
        [3],
    );
    // An id the import gave, given again (the counter not past the import's): untrusted.
    a.nextObjectId = 2;
    assert.equal(planPurge(a, source(), { scenery: true }).command, null);
});

test('a malformed command is refused before it changes anything', () => {
    const a = imported(),
        before = json(a);
    for (const bad of [
        { from: 'dirt', grass: 'grass1', samples: [], objects: [] },
        { from: '@import:imp', grass: '../x', samples: [], objects: [] },
        {
            from: '@import:imp',
            grass: 'g',
            samples: [
                [5, 2],
                [0, 1],
            ],
            objects: [],
        },
        { from: '@import:imp', grass: 'g', samples: [[0, 1e9]], objects: [] },
        { from: '@import:imp', grass: null, samples: [], objects: [{ id: 'x' }] },
    ])
        assert.throws(() => applyCommand(a, { type: 'legacyPurge', ...bad }));
    assert.equal(json(a), before);
});
