// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { Band } = await import('../../js/band.js');
const { bandStreaks, offGround, steepFaces, emptyCells, reviewShots, gameCheckBody } = await import('../review.js');

/** A 3-tile area whose edges are striped across with two textures, so its band shows how it carries them on. */
function striped() {
    const a = Area.create('rv', 3, 'flat', 5);
    const dirt = a.materialIndex('dirt');
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if ((i >> 2) % 2 || (j >> 2) % 2) a.materials[j * a.nx + i] = dirt;
    return a;
}

test('the edge carried straight out is streaked on every side; a band grown on from the ground is not', () => {
    const a = striped();
    a.band = Band.fill(a);
    assert.deepEqual(
        Object.values(bandStreaks(a)).map(s => s.streaked),
        [true, true, true, true],
    );
    a.band = Band.grown(a);
    assert.deepEqual(
        Object.values(bandStreaks(a)).map(s => s.streaked),
        [false, false, false, false],
    );
});

test('an object off the ground or into it is found; one on it, an import piece and one holding its height are not', () => {
    const a = Area.create('rv', 3, 'flat', 5);
    const o = (id, z, more = {}) => ({ id, model: 'rock', x: 10 + id, y: 10, z, bearing: 0, scale: 1, ...more });
    a.objects = [o(1, 5), o(2, 6), o(3, 4), o(4, 9, { fixed: true }), o(5, 9, { model: '@import:rv:0000' })];
    const r = offGround(a);
    assert.equal(r.floating, 1);
    assert.equal(r.sunk, 1);
    assert.deepEqual(
        r.worst.map(w => w.id),
        [2, 3],
    );
});

test('by its box, a wide plant set at its lowest corner on a steep slope is sunk; a small one there is not', () => {
    const a = Area.create('rv', 3, 'flat', 5);
    // Ground rising 1 m a metre eastward.
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + i * 0.625;
    const at = (id, half) => ({ id, model: `m${half}`, x: 15, y: 15, z: a.groundAt(15 - half, 15), bearing: 0, scale: 1 });
    a.objects = [at(1, 2.5), at(2, 0.2)];
    const box = o => {
        const h = Number(o.model.slice(1));
        return { min: [-h, -h, 0], max: [h, h, 0.6] };
    };
    const r = offGround(a, box);
    assert.deepEqual(
        r.worst.map(w => w.id),
        [1],
    );
    assert.equal(r.sunk, 1);
});

test('a steep face painted grass is a face with no rock; flat one-texture ground with nothing on it is empty', () => {
    const a = Area.create('rv', 3, 'flat', 5);
    // A 6 m step along x = 15 m.
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (i * 0.625 > 15) a.heights[j * a.nx + i] += 6;
    const faces = steepFaces(a, () => 'Grass');
    assert.ok(faces.cells >= 3, `faces along the step: ${faces.cells}`);
    assert.equal(faces.not_rock, faces.cells);
    assert.equal(steepFaces(a, () => 'Rock').not_rock, 0);
    const empty = emptyCells(a);
    assert.ok(empty.empty > 0 && empty.empty < empty.land_cells + 1);
    a.objects = [{ id: 1, model: 'rock', x: 5, y: 5, z: 5, bearing: 0, scale: 1 }];
    assert.equal(emptyCells(a).empty, empty.empty - 1, 'a cell with a rock in it');
});

test('the review looks at each transition from inside, past each edge, and along each road', () => {
    const a = Area.create('rv', 3, 'flat', 5);
    const shots = reviewShots(
        a,
        [{ name: 'north_exit', x: 15, y: 29 }],
        [
            {
                id: 1,
                anchors: [
                    { x: 2, y: 2 },
                    { x: 20, y: 20 },
                ],
            },
        ],
    );
    assert.deepEqual(
        shots.map(s => s.why),
        ['the way to north_exit', 'past the north edge', 'past the east edge', 'past the south edge', 'past the west edge', 'along road 1'],
    );
    assert.ok(shots[0].from.y < 29, 'from inside');
    for (const s of shots) assert.ok(s.from.x >= 0 && s.from.x <= 30 && s.from.y >= 0 && s.from.y <= 30, 'standing on the area');
    assert.deepEqual(shots[1].to, { x: 15, y: 65 }, 'looking out over the band');
});

test('a cave is looked at from its halls, standing on the floor; walls and entrances get a picture too', () => {
    const cave = Area.create('cv', 8, 'cave', 5);
    const dig = (x0, y0, x1, y1) => {
        for (let j = 0; j < cave.ny; j++)
            for (let i = 0; i < cave.nx; i++) {
                const [x, y] = [i * 0.625, j * 0.625];
                if (x > x0 && x < x1 && y > y0 && y < y1) cave.heights[j * cave.nx + i] = 5;
            }
    };
    dig(5, 5, 25, 25);
    dig(50, 45, 75, 70);
    dig(12, 24, 17, 60);
    dig(12, 55, 55, 60);
    const halls = reviewShots(cave, [], []);
    assert.ok(halls.length >= 2, `${halls.length}`);
    for (const s of halls) {
        const { i, j } = cave.sampleAt(s.from.x, s.from.y);
        assert.ok(cave.walkable(i, j), `${s.why}: from ${s.from.x}, ${s.from.y}`);
        assert.match(s.why, /^hall/);
    }
    const a = Area.create('gd', 8, 'flat', 5);
    const ring = [30, 50, 50, 30].map((x, k) => [x, k < 2 ? 30 : 50]);
    a.walls = [
        { id: 1, style: 'coursed', points: ring, closed: true },
        {
            id: 2,
            style: 'hedge',
            points: [
                [10, 70],
                [30, 70],
            ],
        },
    ];
    a.entrances = [{ id: 4, x: 70, y: 20, dir: 0 }];
    const of = Object.fromEntries(reviewShots(a, [], []).map(s => [s.why, s]));
    const within = of['inside wall 1 (coursed)'];
    for (const p of [within.from, within.to]) assert.ok(p.x > 30 && p.x < 50 && p.y > 30 && p.y < 50, JSON.stringify(within));
    assert.ok(Math.hypot(within.to.x - within.from.x, within.to.y - within.from.y) > 10);
    a.walls[0].points = [38, 42, 42, 38].map((x, k) => [x, k < 2 ? 38 : 42]);
    assert.deepEqual(reviewShots(a, [], []).find(s => s.why === 'over wall 1 (coursed)').to, { x: 40, y: 40 });
    assert.deepEqual(of['along wall 2 (hedge)'].to, { x: 20, y: 70 });
    assert.deepEqual(of['entrance 4'].from, { x: 61, y: 20 });
    assert.ok(of['past the west edge']);
});

test('the game check is sent the sky, every link and whether the import brought it, and the area’s own tags', () => {
    const a = Area.create('rv', 3, 'flat', 5);
    a.atmosphere = { time: 'night', skyRow: 13 };
    a.things.push(
        { id: 1, kind: 'trigger', tag: 'to_town', fields: { LinkedTo: 'wp_town', LinkedToFlags: 2 } },
        { id: 2, kind: 'waypoint', tag: 'wp_here' },
    );
    const originals = [
        { key: 'door1', kind: 'door', tag: 'd_inn', fields: { LinkedTo: 'd_inn_in', LinkedToFlags: '1' } },
        { key: 'plc', kind: 'placeable', tag: 'barrel', fields: {} },
    ];
    assert.deepEqual(gameCheckBody(a, originals), {
        kind: a.kind,
        atmosphere: { time: 'night', skyRow: 13 },
        links: [
            { what: 'd_inn', to: 'd_inn_in', flags: 1, original: true },
            { what: 'to_town', to: 'wp_town', flags: 2, original: false },
        ],
        waypoints: ['wp_here'],
        doors: ['d_inn'],
    });
});
