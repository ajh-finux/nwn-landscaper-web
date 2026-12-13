// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw's water depth for a wet stream (streams.js wetStream, streamDepths, lowestDryGround): the level its water stands at
// comes from the lowest dry ground along its line, so its bed there is a dry bed's and its trench no wider than asked; and an
// open stream's depths come back from its level.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { lowestDryGround, wetStream, streamDepths } = await import('../js/streams.js');
const { curvePath } = await import('../js/roads.js');

const S = 0.625;
const ground = (f, tiles = 4) => {
    const a = Area.create('sd', tiles, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const anchors = [
    { x: 5, y: 20 },
    { x: 35, y: 20 },
];
/** How far across y the stream cut the ground at x (m), sample to sample. */
const across = (a, was, x) => {
    const i = Math.round(x / S);
    let n = 0;
    for (let j = 0; j < a.ny; j++) if (a.heights[j * a.nx + i] < was[j * a.nx + i] - 1e-3) n++;
    return n * S;
};
/** Draws a wet stream as the Draw panel does: its level from its water depth and the lowest ground along its line. */
const draw = (a, width, depth, water) => {
    const low = lowestDryGround(a, curvePath(anchors), width),
        held = wetStream(low, depth, water);
    applyCommand(a, { type: 'curve', featureKind: 'stream', anchors, width, ...held });
    return { low, held };
};

test("a full stream 1.25 m wide on high ground cuts a dry bed's trench, not a canyon down to a low level", () => {
    const a = ground(() => 18),
        was = a.heights.slice(),
        { held } = draw(a, 1.25, 1, 1);
    assert.deepEqual(held, { level: 18, depth: 1 });
    const k = Math.round(20 / S) * a.nx + Math.round(20 / S);
    assert.ok(Math.abs(a.heights[k] - 17) < 1e-4, 'its bed 1 m below the ground');
    assert.ok(across(a, was, 20) <= 1.25, `its trench ${across(a, was, 20)} m across`);
    assert.equal(a.waterLevel[k], 18, 'water to the brim');
});

test('shallower water lies lower in the same bed, its banks rising the rest of the depth', () => {
    const a = ground(() => 18),
        was = a.heights.slice(),
        { held } = draw(a, 2, 1.5, 0.5);
    assert.deepEqual(held, { level: 17, depth: 0.5 });
    const k = Math.round(20 / S) * a.nx + Math.round(20 / S);
    assert.ok(Math.abs(a.heights[k] - 16.5) < 1e-4, 'its bed 1.5 m below the ground');
    assert.equal(a.waterLevel[k], 17, 'water 0.5 m deep');
    assert.ok(across(a, was, 20) <= 2 + 2 * 1 + S, `its trench ${across(a, was, 20)} m across`);
});

test('the water depth is at least the least depth and at most the bed', () => {
    assert.deepEqual(wetStream(10, 1, 3), { level: 10, depth: 1 });
    assert.deepEqual(wetStream(10, 1, 0), { level: 9.25, depth: 0.25 });
});

test('the lowest ground along a sloping line sets the level: its water never stands over its bed', () => {
    const a = ground(x => 10 - 0.1 * x),
        { low, held } = draw(a, 2, 1, 1);
    assert.equal(low, 6.3, 'the ground round its low end (x 37 is 6.3 m)');
    assert.equal(held.level, 6.3);
    for (let x = 6; x <= 34; x += 4) {
        const k = Math.round(20 / S) * a.nx + Math.round(x / S),
            w = a.waterLevel[k];
        assert.ok(Number.isNaN(w) || w <= held.level + 1e-4, `no water over its level at x ${x}`);
    }
});

test("other water's bed under the line is not its ground; its own bed, cut again, is the ground it cut from", () => {
    const a = ground(() => 5);
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        anchors: [
            { x: 25, y: 12 },
            { x: 38, y: 12 },
            { x: 38, y: 28 },
            { x: 25, y: 28 },
        ],
        depth: 3,
        bank: 4,
        level: 4.5,
    });
    assert.equal(lowestDryGround(a, curvePath(anchors), 2), 5, "the lake's bed and banks are left out");
    const { held } = draw(a, 2, 1, 1);
    const s = a.curves.at(-1);
    const low = lowestDryGround(a, curvePath(anchors), 2, s);
    assert.equal(low, held.level, 'its own bed counts as the ground it cut');
    assert.deepEqual(streamDepths(low, s), { depth: 1, water: 1 }, 'opened again, its depths as drawn');
});

test("an open stream's depths come back from its level", () => {
    assert.deepEqual(streamDepths(18, { level: 17, depth: 0.5 }), { depth: 1.5, water: 0.5 });
    assert.deepEqual(streamDepths(18, { level: 1, depth: 1 }), { depth: 10, water: 1 }, 'an old canyon: its bed at most 10 m');
    assert.deepEqual(streamDepths(18, { level: 19, depth: 1 }), { depth: 1, water: 1 }, 'never shallower than its water');
});
