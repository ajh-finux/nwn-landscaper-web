// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What years do to a baked object (`age`): what an edit of it keeps, the model it draws as, and one undo step for many.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, drawnModel, patchAge } = await import('../js/area.js');
const { ageCommand } = await import('../js/aged.js');
const { applyCommand } = await import('../js/commands.js');

test('an age keeps what isn’t none, within bounds, and as new there is none', () => {
    const o = { id: 7, model: 'stone' };
    patchAge(o, { wear: 1.7, moss: 0.333, ivy: 0 });
    const { seed } = o.age;
    assert.deepEqual(o.age, { wear: 1, moss: 0.33, seed });
    patchAge(o, { state: 'ruined', wear: 0 });
    assert.deepEqual(o.age, { moss: 0.33, state: 'ruined', seed });
    patchAge(o, { shuffle: true });
    assert.notEqual(o.age.seed, seed);
    patchAge(o, { state: '', moss: 0 });
    assert.ok(!('age' in o));
    patchAge(o, { state: 'eaten' });
    assert.ok(!('age' in o), 'no such state');
    patchAge(o, { wear: Number.NaN });
    assert.ok(!('age' in o));
});

test('a baked object draws as the engine’s aged model, a placeable as its own', () => {
    const o = { id: 1, model: '@building:barn', age: { wear: 0.5, seed: 3 } };
    assert.equal(drawnModel(o), `@building:barn?age=${encodeURIComponent('{"wear":0.5,"seed":3}')}`);
    assert.equal(drawnModel({ ...o, baked: false }), '@building:barn');
    assert.equal(drawnModel({ id: 1, model: 'stone' }), 'stone');
});

test('many are aged in one undo step, each its own way, and saved so', () => {
    const area = Area.create('aged', 2, 'flat');
    area.objects = [1, 2, 3].map(id => ({ id, model: 'stone', x: id, y: 2, z: 5, bearing: 0, scale: 1, solid: true, baked: true }));
    area.nextObjectId = 4;
    const cmd = ageCommand(area.objects, { wear: 0.6, moss: 0.2 });
    applyCommand(area, cmd);
    assert.equal(new Set(area.objects.map(o => o.age.seed)).size, 3);
    assert.equal(ageCommand(area.objects, { wear: 0.6 }), null, 'nothing left to change');
    assert.deepEqual(Area.fromJSON(area.toJSON()).objects, area.objects);
    applyCommand(area, ageCommand(area.objects.slice(0, 1), { wear: 0, moss: 0 }));
    assert.deepEqual(
        area.objects.map(o => 'age' in o),
        [false, true, true],
    );
});
