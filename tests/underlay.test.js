// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The underlay (underlay.js): distances in metres or feet, scaling about a point, its first fit, and where it lies kept with
// the area through its JSON.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { CAVE_ROCK } = await import('../js/area.js');
const { parseDistance, scaleAbout, fitToArea, pictureToArea, underlayHeight } = await import('../js/underlay.js');

test('a distance is metres, or feet with ft', () => {
    assert.equal(parseDistance('30'), 30);
    assert.equal(parseDistance(' 1.5 m '), 1.5);
    assert.equal(parseDistance('2,5'), 2.5);
    assert.ok(Math.abs(parseDistance('5 ft') - 1.524) < 1e-9);
    assert.ok(Math.abs(parseDistance("10'") - 3.048) < 1e-9);
    for (const bad of ['', 'ten', '5 yards', '-3', '1 2']) assert.ok(Number.isNaN(parseDistance(bad)), bad);
});

test('scaling about a point keeps that point where it is on the picture', () => {
    const u = { x: 50, y: 40, w: 100, h: 50, angle: 0.3, opacity: 0.5, shown: true };
    const p = { x: 20, y: 30 };
    const s = scaleAbout(u, p, 2);
    assert.deepEqual([s.w, s.h, s.angle, s.opacity], [200, 100, 0.3, 0.5]);
    // p's offset from the middle, over the size, is the same before and after: the same spot of the picture.
    assert.ok(Math.abs((p.x - u.x) / u.w - (p.x - s.x) / s.w) < 1e-12);
    assert.ok(Math.abs((p.y - u.y) / u.h - (p.y - s.y) / s.h) < 1e-12);
});

test('a picture first lies over the whole area, as large as fits, its shape kept', () => {
    const a = Area.create('aa', 16, 'flat', 0, 8);
    assert.deepEqual(fitToArea(a, 4), { x: 80, y: 40, w: 160, h: 40, angle: 0, opacity: 0.6, shown: true });
    const tall = fitToArea(a, 0.5);
    assert.deepEqual([tall.w, tall.h], [40, 80]);
});

test('where the underlay lies is kept with the area: one picture as before, several as underlays', () => {
    const a = Area.create('aa', 4, 'flat', 0);
    assert.deepEqual(a.underlays, []);
    assert.equal(a.toJSON().underlay, null);
    const old = { x: 1, y: 2, w: 30, h: 20, angle: 0.5, opacity: 0.4, shown: false };
    // (an area saved with one underlay opens with it as picture main, and saves it as it was)
    const opened = Area.fromJSON({ ...JSON.parse(JSON.stringify(a.toJSON())), underlay: old });
    assert.deepEqual(opened.underlays, [{ id: 'main', order: 0, ...old }]);
    const saved = JSON.parse(JSON.stringify(opened.toJSON()));
    assert.deepEqual(saved.underlay, old);
    assert.equal(saved.underlays, undefined);
    opened.underlays.push({ id: 'p1', order: 1, x: 5, y: 5, w: 10, h: 10, angle: 0, opacity: 1, shown: true, name: 'map.png' });
    const two = JSON.parse(JSON.stringify(opened.toJSON()));
    assert.equal(two.underlay, undefined);
    assert.deepEqual(Area.fromJSON(two).underlays, opened.underlays);
    assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(Area.create('bb', 3, 'flat', 0).toJSON()))).underlays, []);
});

test('each spot of the picture lies where the old in-shader mapping put it, turned and scaled', () => {
    const u = { x: 50, y: 40, w: 100, h: 50, angle: 0.3, opacity: 0.5, shown: true };
    const c = Math.cos(u.angle),
        s = Math.sin(u.angle);
    // The mapping the ground's shader used: area metres to the picture's 0..1.
    const toPicture = p => [(c * (p.x - u.x) + s * (p.y - u.y)) / u.w + 0.5, (-s * (p.x - u.x) + c * (p.y - u.y)) / u.h + 0.5];
    for (const [a, b] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0.5, 0.5],
        [0.2, 0.7],
    ]) {
        const [a2, b2] = toPicture(pictureToArea(u, a, b));
        assert.ok(Math.abs(a2 - a) < 1e-12 && Math.abs(b2 - b) < 1e-12, `${a},${b}`);
    }
    assert.deepEqual(pictureToArea({ x: 10, y: 20, w: 4, h: 2 }, 1, 1), { x: 12, y: 21 });
});

test("the underlay lies at a cave's floor, dug or not, and at an outdoor area's mean height", () => {
    const cave = Area.create('cc', 4, 'cave', 5);
    assert.equal(underlayHeight(cave), cave.roof - CAVE_ROCK);
    // Dug floor counts, undug rock doesn't.
    cave.heights.fill(cave.roof - 4, 0, 10);
    assert.equal(underlayHeight(cave), cave.roof - 4);
    const hills = Area.create('hh', 4, 'flat', 3);
    hills.heights.fill(7, 0, hills.heights.length / 2);
    assert.ok(Math.abs(underlayHeight(hills) - 5) < 0.2);
});
