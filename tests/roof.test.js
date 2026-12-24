// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A cave's roof height (roof.js): the rock moves with the roof, the ground dug out of it stays, and what is dug next still
// goes down to the same floor.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { capDrop, digFloor, roofProblem } = await import('../js/roof.js');
const { cutGeomorph, fitToSet, stampGeomorph, slotEdited, slotSum, readGround } = await import('../js/geomorph.js');
const { makeArea } = await import('../js/makearea.js');

const room = (x0, y0, x1, y1) => ({ type: 'room', from: { x: x0, y: y0 }, to: { x: x1, y: y1 }, texture: 'dirt' });
const reopened = a => Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));

/** A cave, floor at 5 and roof at 11, with a hall dug in it. */
function hall() {
    const a = Area.create('tall', 6, 'cave', 5);
    applyCommand(a, room(12, 12, 30, 30));
    return a;
}

test('the roof goes up with all its rock; the floor, its paint and what is dug next stay at the same level', () => {
    const a = hall(),
        was = a.heights.slice(),
        paint = a.materials.slice();
    applyCommand(a, { type: 'roof', height: 14 });
    assert.deepEqual([a.roof, a.rock, digFloor(a)], [19, 14, 5]);
    for (let k = 0; k < was.length; k++) assert.equal(a.heights[k], was[k] === 11 ? 19 : was[k]);
    assert.deepEqual(a.materials, paint);
    // (a new room far from the first starts at the floor, not 6 m under the new roof)
    applyCommand(a, room(40, 40, 52, 52));
    assert.equal(a.heightAt(46, 46), 5);
    const b = reopened(a);
    assert.deepEqual([b.roof, b.rock], [19, 14]);
    a.undo();
    a.undo();
    assert.deepEqual([a.roof, a.rock], [11, 6]);
    assert.deepEqual(a.heights, was);
    a.redo();
    assert.deepEqual([a.roof, a.rock, a.heights[0]], [19, 14, 19]);
});

test('under a tall roof the black rock tops are drawn 6 m over the floor, where the engine puts them', () => {
    const a = hall();
    assert.equal(capDrop(a), null);
    applyCommand(a, { type: 'roof', height: 14 });
    assert.equal(capDrop(a)(19), 8);
    // (the ceiling 9 m over each floor, and over a floor so high that the roof cuts it off)
    a.clearance = 9;
    assert.deepEqual([capDrop(a)(14), capDrop(a)(19)], [3, 3]);
    a.clearance = 4;
    assert.equal(capDrop(a), null);
    assert.equal(capDrop(Area.create('out', 4, 'flat', 5)), null);
});

test('a ceiling higher than the roof stops at it, its rock tops still void', () => {
    const a = hall();
    a.clearance = 10;
    const fit = a.ceilingFit();
    assert.equal(Math.max(...fit.ceiling), 11);
    assert.equal(fit.shown[0], 11);
});

test('a cave at the usual height saves as before, and an older file has the usual rock', () => {
    const a = hall();
    assert.ok(!('rock' in a.toJSON()));
    assert.equal(reopened(a).rock, 6);
});

test('up and down again is where it was, from a height that isn’t a whole number too', () => {
    const a = Area.create('frac', 4, 'cave', 5.3);
    applyCommand(a, room(8, 8, 24, 24));
    const was = a.heights.slice();
    applyCommand(a, { type: 'roof', height: 9.7 });
    applyCommand(a, { type: 'roof', height: 6 });
    for (let k = 0; k < was.length; k++) assert.ok(Math.abs(a.heights[k] - was[k]) < 1e-5);
    assert.ok(a.void(0, 0) && !a.void(24, 24));
});

test('a roof is never lowered onto a floor, and only a cave or interior has one', () => {
    const a = hall();
    applyCommand(a, { type: 'roof', height: 12 });
    // (a platform 7 m over the floor: its roof can't go back to 6)
    for (let j = 24; j < 40; j++) for (let i = 24; i < 40; i++) a.heights[j * a.nx + i] = 12;
    assert.match(roofProblem(a, 6), /needs a roof of 9 m/);
    assert.throws(() => applyCommand(a, { type: 'roof', height: 6 }), /needs a roof of 9 m/);
    assert.equal(a.rock, 12);
    applyCommand(a, { type: 'roof', height: 9 });
    assert.equal(a.heightAt(20, 20), 12);
    for (const h of [2, 21, NaN, null]) assert.match(roofProblem(a, h), /Between 3 and 20/);
    assert.match(roofProblem(Area.create('out', 4, 'flat', 5), 8), /Only a cave/);
    assert.throws(() => applyCommand(a, { type: 'set', changes: [{ path: ['roof'], value: 30 }] }), /can't set/);
});

test('an entrance changed or taken out after the roof went up leaves rock up to the new roof', () => {
    const a = hall();
    const entrance = { x: 21, y: 29, dir: 0, width: 4, depth: 4, floor: 5, id: 1, rock: 'rock' };
    const before = a.heights.slice();
    applyCommand(a, { type: 'entranceAdd', entrance });
    applyCommand(a, { type: 'roof', height: 10 });
    applyCommand(a, { type: 'entranceRemove', id: 1, restore: true });
    for (let k = 0; k < before.length; k++) assert.equal(a.heights[k], before[k] === 11 ? 15 : before[k]);
});

test('a generated slot isn’t taken for an edited one because the roof moved', () => {
    const a = hall();
    a.layout = {
        set: 's',
        size: 3,
        origin: [0, 0],
        floor: 5,
        slots: [
            { x: 0, y: 0, id: 'a' },
            { x: 1, y: 1, id: 'a' },
        ],
    };
    for (const s of a.layout.slots) s.sum = slotSum(a, a.layout, s);
    applyCommand(a, room(36, 36, 50, 50));
    applyCommand(a, { type: 'roof', height: 10 });
    assert.deepEqual(
        a.layout.slots.map(s => slotEdited(a, s)),
        [false, true],
    );
});

test('geomorphs join by their floors, whatever the roof of the cave they came from', () => {
    const tall = hall();
    applyCommand(tall, { type: 'roof', height: 12 });
    const gm = cutGeomorph(tall, 0, 0, 4);
    const low = Area.create('low', 6, 'cave', 0);
    stampGeomorph(low, gm, { tx: 0, ty: 0 });
    assert.equal(low.heightAt(20, 20), 0);
    assert.equal(low.heights[0], 6);
    // Into a set of the usual height, floor at 0.
    const fit = fitToSet(gm, { roof: 6 }),
        h = readGround(fit.ground).heights;
    assert.deepEqual([Math.min(...h), Math.max(...h), fit.roof, fit.base], [0, 6, 6, 0]);
    // (a platform higher than the set's roof has no place in it)
    for (let k = 0; k < tall.heights.length; k++) if (tall.heights[k] === 5) tall.heights[k] = 13;
    assert.throws(() => fitToSet(cutGeomorph(tall, 0, 0, 4), { roof: 6 }), /higher than this set's roof, 6 m/);
});

test('New area takes a roof height for a cave and an interior only', () => {
    const made = (start, roof) => makeArea({ name: 'n', start, w: 4, h: 4, roof, library: { byId: new Map() } }).area;
    assert.deepEqual([made('cave', 12).roof, made('interior', 8).rock], [17, 8]);
    assert.equal(made('cave').roof, 11);
    assert.equal(made('cave', 0).roof, 11);
    assert.equal(made('descending-cave', 12).rock, 6);
});
