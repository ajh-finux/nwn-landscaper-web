// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The soil at walls' feet as the ground's shader reads it (soil.js), against the engine's own numbers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { soilMap } from '../js/soil.js';

test('the soil is the engine’s, place by place', () => {
    // The walls, places and numbers of the engine's own test (wall/tests.rs, the_editor_works_out_the_same_soil).
    const walls = [
        {
            points: [
                [5, 5],
                [14, 8],
                [25, 5],
            ],
            style: 'rough',
            height: 1.2,
            seed: 3,
            soil: 0.6,
            gates: [{ id: 1, kind: 'garden', at: 0.3 }],
        },
        {
            points: [
                [8, 14],
                [18, 14],
                [18, 24],
                [8, 24],
            ],
            closed: true,
            corners: [0, 1, 2, 3],
            style: 'coursed',
            height: 0.9,
            seed: 7,
            soil: 1,
            gates: [{ id: 1, kind: 'field', at: 0.125 }],
        },
    ];
    const places = [
            [6.0625, 5.5625],
            [7.5625, 6.9375],
            [11.0625, 7.5625],
            [16.0625, 8.4375],
            [20.0625, 7.1875],
            [25.1875, 5.0625],
            [9.0625, 14.5625],
            [13.0625, 14.0625],
            [17.4375, 14.5625],
            [18.5625, 19.0625],
            [18.5625, 24.5625],
            [8.0625, 20.0625],
            [7.3125, 17.0625],
            [12.0625, 24.6875],
        ],
        engine = [58, 9, 0, 26, 57, 47, 84, 0, 84, 76, 29, 86, 12, 19];
    const { nx, step, data } = soilMap(walls, 30, 30);
    assert.equal(step, 0.125);
    const ours = places.map(([x, y]) => (data[Math.floor(y / step) * nx + Math.floor(x / step)] / 255) * 100);
    for (const [k, v] of ours.entries())
        assert.ok(Math.abs(v - engine[k]) <= 2, `${places[k]}: ${v.toFixed(1)}, the engine's ${engine[k]}`);
});

test('walls with none make no map, and a very large area a coarser one', () => {
    const w = {
        points: [
            [5, 5],
            [25, 5],
        ],
        style: 'rail',
        height: 1,
        seed: 1,
    };
    assert.equal(soilMap([w], 30, 30), null);
    const { nx, ny, step } = soilMap([{ ...w, soil: 0.5 }], 640, 320);
    assert.deepEqual([nx, ny, step], [4096, 2048, 0.15625]);
});
