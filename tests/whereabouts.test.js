// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where a live session's marks and Follow say someone works (whereabouts.js placeOf), from each shape of command.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { SPACING } = await import('../js/area.js');
const { placeOf } = await import('../js/whereabouts.js');

const area = Area.create('vale', 8, 'flat', 5);

test('a stroke, a curve and a pond are where their points are', () => {
    assert.deepEqual(
        placeOf(area, {
            type: 'stroke',
            radius: 5,
            points: [
                { x: 10, y: 20 },
                { x: 30, y: 20 },
            ],
        }),
        { x: 20, y: 20, size: 30 },
    );
    assert.deepEqual(placeOf(area, { type: 'wall', wall: { points: [{ x: 4, y: 4 }] }, was: { points: [{ x: 70, y: 70 }] } }), {
        x: 4,
        y: 4,
        size: 0,
    });
    assert.deepEqual(placeOf(area, { type: 'waterAdd', i: 8, j: 16 }), { x: 8 * SPACING, y: 16 * SPACING, size: 0 });
    assert.equal(placeOf(area, { type: 'stroke', radius: 5, points: [{ x: 500, y: -20 }] }).x, area.sizeX, 'kept on the area');
});

test('a change to a thing by its id is where the thing stands', () => {
    area.objects.push({ id: 7, model: 'plc_x', x: 33, y: 44 });
    const cmd = { type: 'set', changes: [{ path: ['objects', { id: 7 }, 'scale'], value: 2 }] };
    assert.deepEqual(placeOf(area, cmd), { x: 33, y: 44, size: 0 });
});

test('else it is what changed; a setting and the whole area are nowhere', () => {
    const p = placeOf(area, { type: 'undo' }, { i0: 0, i1: 16, j0: 8, j1: 16 });
    assert.deepEqual(p, { x: 8 * SPACING, y: 12 * SPACING, size: 16 * SPACING });
    assert.equal(placeOf(area, { type: 'set', changes: [{ path: ['atmosphere', 'time'], value: 'night' }] }, null), null);
    assert.equal(placeOf(area, { type: 'fill' }, { i0: 0, i1: area.nx - 1, j0: 0, j1: area.ny - 1 }), null);
    assert.equal(placeOf(area, { type: 'ambienceFill', crowns: { a: 2 }, names: { a: 'x' } }), null);
});
