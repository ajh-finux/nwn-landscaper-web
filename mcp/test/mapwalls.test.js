// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// view_map's picture of what is built: walls, fences and hedges each in their colour, their gates, and bridges.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { drawMap } = await import('../mapview.js');
const { decodePng } = await import('../png.js');

const a = Area.create('mw', 3, 'flat', 5);
const wall = (id, style, y, more = {}) => ({
    id,
    style,
    height: 1.2,
    seed: 1,
    points: [
        [3, y],
        [27, y],
    ],
    ...more,
});
a.walls = [
    wall(1, 'coursed', 5, {
        gates: [
            { id: 1, kind: 'iron', at: 0.25 },
            { id: 2, kind: 'gap', at: 0.75 },
        ],
    }),
    wall(2, 'rail', 10),
    wall(3, 'hedge', 15),
];
a.bridges = [{ id: 1, from: [5, 25], to: [20, 25], width: 4, deck: 6, style: 'planks', rails: true }];

/** The colour at (x, y) metres of the map drawn with `opts`. */
function at(x, y, opts = {}) {
    const m = drawMap(a, () => [100, 100, 100], { size: 300, grid: false, ...opts }),
        png = decodePng(m.png),
        k = (Math.floor(300 - y * 10) * 300 + Math.floor(x * 10)) * 4;
    return [...png.rgba.slice(k, k + 3)];
}
const ground = at(1, 1);

test('a wall, a fence and a hedge are drawn, each in its own colour', () => {
    const seen = [5, 10, 15].map(y => at(15, y));
    for (const c of seen) assert.notDeepEqual(c, ground);
    assert.equal(new Set(seen.map(String)).size, 3);
    assert.deepEqual(at(15, 7.5), ground, 'nothing between them');
});

test('a gate with a door shows in the line; an open gap is a gap in it', () => {
    const [stone, gate] = [at(15, 5), at(9, 5)];
    assert.notDeepEqual(gate, stone);
    assert.notDeepEqual(gate, ground);
    assert.deepEqual(at(21, 5), ground);
});

test('a bridge is drawn as wide as it is, and all of them go with the objects', () => {
    assert.notDeepEqual(at(12, 26.5), ground);
    assert.deepEqual(at(12, 28), ground);
    assert.deepEqual(at(15, 5, { objects: false }), ground);
});
