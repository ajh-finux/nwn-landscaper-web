// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The ground levelled under a placed object (pads.js): its height at the door or the ground's average, how level it is, its
// soft edge, and the ground given back when the object is moved, turned, taken out or its levelling turned off; undone and
// redone, saved and read back, cancelled mid-drag, and the same in a replay of its commands.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';

const { Area, SPACING } = await import('../js/area.js');
const { applyCommand, startCommand, updateCommand, endCommand, cancelCommand } = await import('../js/commands.js');
const { setLevel, padPlan, padHeights, PAD_MARGIN, EDGE_MAX, EDGE_GRADE, STEP_RADIUS } = await import('../js/pads.js');

/** A square base 6 m across, as footing.js outlineOf gives it (model metres), and its door in its south wall. */
const OUTLINE = [
    [-3, -3],
    [3, -3],
    [3, 3],
    [-3, 3],
];
const DOOR = [0, -3];

/** An area 6 tiles across sloping up to the east, 1 m in 5. */
function slope() {
    const a = Area.create('pads', 6, 'flat', 0);
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.fround(5 + i * SPACING * 0.2);
    a.asSaved();
    return a;
}

/** A building at (x, y) with its pad on at `amount`, with its door when `door`. */
function building(id, x, y, amount = 1, door = true) {
    const o = { id, model: '@building:test', x, y, z: 0, bearing: 0, scale: 1, solid: true, baked: true };
    setLevel(o, true, amount, OUTLINE, door ? DOOR : null);
    return o;
}

const add = (a, o) => applyCommand(a, { type: 'add', list: 'objects', values: [o] });
const set = (a, id, field, value) =>
    applyCommand(a, {
        type: 'set',
        changes: [value === undefined ? { path: ['objects', { id }, field] } : { path: ['objects', { id }, field], value }],
    });
const at = (a, x, y) => a.heights[Math.round(y / SPACING) * a.nx + Math.round(x / SPACING)];
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} is not within ${eps} of ${b}`);

test('a building levels the ground under it to the height of the ground at its door, and stands on it', () => {
    const a = slope(),
        ground = a.heights.slice(),
        door = a.groundAt(20, 17);
    const r = add(a, building(1, 20, 20));
    assert.ok(r.pads && r.rect, 'it says what ground it changed');
    for (const [x, y] of [
        [17.5, 17.5],
        [22.5, 22.5],
        [20, 20],
        [17.5, 22.5],
    ])
        near(at(a, x, y), door, 1e-5, `level at (${x}, ${y})`);
    assert.equal(a.objects[0].z, Math.round(door * 1000) / 1000, 'the building stands at the door’s ground');
    // (far past its edge the ground is as it was)
    const far = Math.round(20 / SPACING) * a.nx + Math.round((20 + 3 + PAD_MARGIN + EDGE_MAX + 1) / SPACING);
    assert.ok(far % a.nx > 20 / SPACING, 'still on the row');
    assert.equal(a.heights[far], ground[far]);
    assert.ok(a.objects[0].levelled, 'it owns the heights it laid');
});

test('on ground already level it changes no height, but still stands the building at its level', () => {
    const a = Area.create('pads', 6, 'flat', 0);
    a.heights.fill(Math.fround(7.25));
    a.asSaved();
    add(a, { id: 1, model: '@building:test', x: 20, y: 20, z: 0, bearing: 0, scale: 1, solid: true, baked: true });
    const ground = a.heights.slice();
    set(a, 1, 'level', { amount: 1, outline: OUTLINE, door: DOOR });
    assert.deepEqual(a.heights, ground, 'no height changed');
    assert.equal(a.objects[0].z, 7.25, 'on its level');
    assert.ok(a.objects[0].levelled, 'laid, if empty');
    applyCommand(a, { type: 'undo' });
    assert.equal(a.objects[0].z, 0, 'undone');
});

test('without a door the pad lies at the average of the ground under its outline', () => {
    const a = slope();
    const plan = padPlan(a, building(1, 20, 20, 1, false));
    // (the slope is even: its average under a square centred on (20, 20) is the ground there)
    near(plan.level, a.groundAt(20, 20), 0.01, 'the average');
    add(a, building(1, 20, 20, 1, false));
    near(at(a, 18, 21), plan.level, 1e-5, 'flat at that height');
    near(a.objects[0].z, plan.level, 0.002, 'and it stands on it');
});

test('how level: at half the ground under it goes half way to the level, but the door’s step all the way', () => {
    const a = slope(),
        ground = a.heights.slice(),
        level = a.groundAt(20, 17);
    add(a, building(1, 20, 20, 0.5));
    const k = Math.round(21.25 / SPACING) * a.nx + Math.round(22.5 / SPACING);
    near(a.heights[k], ground[k] + (level - ground[k]) * 0.5, 1e-5, 'half way');
    near(at(a, 20, 17), level, 1e-5, 'the doorstep');
    near(at(a, 20.6, 16.4), level, 1e-5, 'beside the door, inside the step');
    // (and at 0 only the step is levelled)
    const b = slope();
    add(b, building(1, 20, 20, 0));
    assert.equal(at(b, 22.5, 22.5), ground[Math.round(22.5 / SPACING) * b.nx + Math.round(22.5 / SPACING)], 'nothing past the step');
    near(at(b, 20, 17), level, 1e-5, 'the step still');
});

test('the edge is a bank to the ground: no step, and no steeper than its grade or the ground', () => {
    for (const grade of [0.2, 0.3, 0.45, 0.7]) {
        const a = Area.create('pads', 6, 'flat', 0);
        for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.fround(5 + i * SPACING * grade);
        const ground = a.heights.slice();
        add(a, building(1, 30, 30));
        // Every slope between neighbours, either way: on ground well under the bank's grade, no steeper than that; on steeper
        // ground, as steep as meets the ground within the widest bank (on 0.45 in 1 the bank is 0.64), and still walkable.
        let worst = 0;
        for (let j = 0; j < a.ny - 1; j++)
            for (let i = 0; i < a.nx - 1; i++) {
                const k = j * a.nx + i;
                const h = a.heights;
                worst = Math.max(
                    worst,
                    Math.abs(h[k + 1] - h[k]) / SPACING,
                    Math.abs(h[k + a.nx] - h[k]) / SPACING,
                    Math.abs(h[k + a.nx + 1] - h[k]) / (SPACING * Math.SQRT2),
                    Math.abs(h[k + a.nx] - h[k + 1]) / (SPACING * Math.SQRT2),
                );
            }
        if (grade <= 0.3) assert.ok(worst <= EDGE_GRADE + 1e-3, `on ground ${grade} in 1, the steepest is ${worst.toFixed(2)} in 1`);
        // (walkable: the export's limit is 50 degrees)
        assert.ok(Math.atan(worst) < (50 * Math.PI) / 180, `on ground ${grade} in 1, the steepest is ${worst.toFixed(2)} in 1`);
        // Beyond its widest bank the pad changed nothing.
        const j = Math.round(30 / SPACING);
        for (let i = Math.ceil((33.8 + PAD_MARGIN + EDGE_MAX + SPACING) / SPACING); i < a.nx; i++)
            assert.equal(a.heights[j * a.nx + i], ground[j * a.nx + i]);
    }
});

test('moved, turned, sized, raised, taken out or turned off, the ground under it comes back as it was', () => {
    for (const [what, change] of [
        ['moved', a => set(a, 1, 'x', 30)],
        ['turned', a => set(a, 1, 'bearing', 1.2)],
        ['sized', a => set(a, 1, 'scale', 1.5)],
        ['raised', a => set(a, 1, 'lift', 0.5)],
        ['taken out', a => applyCommand(a, { type: 'remove', list: 'objects', ids: [1] })],
        ['turned off', a => set(a, 1, 'level')],
    ]) {
        const a = slope(),
            ground = a.heights.slice();
        add(a, building(1, 20, 20));
        change(a);
        const o = a.objects[0];
        if (!o?.level) {
            assert.deepEqual(a.heights, ground, `${what}: the ground is back`);
            assert.equal(o?.levelled, undefined, `${what}: it owns nothing`);
            continue;
        }
        // (laid again where it is now, over the ground as it was)
        const fresh = slope();
        add(fresh, structuredClone({ ...o, levelled: undefined }));
        assert.deepEqual(a.heights, fresh.heights, `${what}: the ground is as a pad laid there first makes it`);
        assert.equal(a.objects[0].z, fresh.objects[0].z, `${what}: it stands where that one stands`);
    }
});

test('raised with H, it stands that far above its pad', () => {
    const a = slope(),
        level = a.groundAt(20, 17);
    add(a, building(1, 20, 20));
    set(a, 1, 'lift', 0.75);
    near(a.objects[0].z, level + 0.75, 0.002, 'raised');
});

test('undo takes the pad back with the edit that laid it, and redo lays it again', () => {
    const a = slope(),
        ground = a.heights.slice();
    add(a, building(1, 20, 20));
    const levelled = a.heights.slice();
    set(a, 1, 'x', 40);
    const moved = a.heights.slice();
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.heights, levelled, 'the move undone');
    assert.equal(a.objects[0].x, 20);
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.heights, ground, 'the building undone');
    applyCommand(a, { type: 'redo' });
    applyCommand(a, { type: 'redo' });
    assert.deepEqual(a.heights, moved, 'both redone');
    // (and an edit after them still finds the pad it owns)
    applyCommand(a, { type: 'remove', list: 'objects', ids: [1] });
    assert.deepEqual(a.heights, ground, 'taken out after redo');
});

test('a drag that is cancelled gives the ground back, and each step of it lays the pad again from the ground as it was', () => {
    const a = slope(),
        ground = a.heights.slice();
    add(a, building(1, 20, 20));
    const levelled = a.heights.slice();
    const move = x => ({ type: 'set', changes: [{ path: ['objects', { id: 1 }, 'x'], value: x }] });
    const run = startCommand(a, move(25), {}, { defer: true });
    for (const x of [27, 30, 33]) updateCommand(a, run, move(x));
    const fresh = slope();
    add(fresh, { ...building(1, 33, 20) });
    assert.deepEqual(a.heights, fresh.heights, 'only where it is now');
    const back = cancelCommand(a, run);
    assert.ok(back.rect, 'it says what came back');
    assert.deepEqual(a.heights, levelled, 'cancelled: as before the drag');
    assert.equal(a.objects[0].x, 20);
    // (a drag ended is one undo step)
    const done = startCommand(a, move(30), {}, { defer: true });
    endCommand(a, done);
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.heights, levelled);
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(a.heights, ground);
});

test('ground the builder changed over a pad since stays theirs when the pad comes off', () => {
    const a = slope();
    add(a, building(1, 20, 20));
    const k = Math.round(20 / SPACING) * a.nx + Math.round(20 / SPACING);
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 0.4, strength: 1, points: [{ x: 20, y: 20, dt: 0.1 }] });
    const raised = a.heights[k];
    applyCommand(a, { type: 'remove', list: 'objects', ids: [1] });
    assert.equal(a.heights[k], raised, 'the raised sample kept');
    const off = Math.round(20 / SPACING) * a.nx + Math.round(22.5 / SPACING);
    assert.equal(a.heights[off], slope().heights[off], 'the rest given back');
});

test('pads over pads: either one taken out leaves the other as it was laid, and both give back the ground', () => {
    for (const first of [1, 2]) {
        const a = slope(),
            ground = a.heights.slice();
        add(a, building(1, 20, 20));
        add(a, building(2, 24, 22));
        const both = a.heights.slice();
        applyCommand(a, { type: 'remove', list: 'objects', ids: [first] });
        assert.notDeepEqual(a.heights, both);
        applyCommand(a, { type: 'remove', list: 'objects', ids: [3 - first] });
        assert.deepEqual(a.heights, ground, `taken out ${first} first, then the other: the ground is back`);
    }
});

test('a copy that brings its pad with it lays its own where it is, and the first keeps its pad', () => {
    const a = slope(),
        ground = a.heights.slice();
    add(a, building(1, 20, 20));
    const copy = { ...structuredClone(a.objects[0]), id: 2, x: 40 };
    add(a, copy);
    applyCommand(a, { type: 'remove', list: 'objects', ids: [2] });
    const only = slope();
    add(only, building(1, 20, 20));
    assert.deepEqual(a.heights, only.heights, 'the copy taken out: the first one’s pad as it was');
    applyCommand(a, { type: 'remove', list: 'objects', ids: [1] });
    assert.deepEqual(a.heights, ground);
});

test('an object standing on the ground a pad moves goes with it', () => {
    const a = slope();
    a.objects.push({ id: 9, model: 'rock', x: 24.5, y: 20, z: a.groundAt(24.5, 20), bearing: 0, scale: 1, solid: true, baked: true });
    a.nextObjectId = 10;
    const r = add(a, building(1, 20, 20));
    const rock = a.objects.find(o => o.id === 9);
    near(rock.z, a.groundAt(24.5, 20), 0.002, 'on the ground still');
    assert.ok(r.objects.includes(rock), 'it says the rock moved');
});

test('saved and read back, the pad still comes off and gives the ground back', () => {
    const a = slope(),
        ground = a.heights.slice();
    add(a, building(1, 20, 20));
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(b.heights, a.heights);
    const owned = r => {
        const { keys, under, own } = padHeights(r.levelled);
        return { keys, under, own };
    };
    assert.deepEqual(owned(b.objects[0]), owned(a.objects[0]));
    applyCommand(b, { type: 'remove', list: 'objects', ids: [1] });
    assert.deepEqual(b.heights, ground);
});

test('the same commands on the same area make the same ground (a live session’s other editors, a replay)', () => {
    const cmds = [
        { type: 'add', list: 'objects', values: [building(1, 20, 20, 0.6)] },
        { type: 'add', list: 'objects', values: [building(2, 26, 21, 1, false)] },
        { type: 'set', changes: [{ path: ['objects', { id: 1 }, 'bearing'], value: 0.7 }] },
        { type: 'set', changes: [{ path: ['objects', { id: 2 }, 'level', 'amount'], value: 0.3 }] },
        { type: 'remove', list: 'objects', ids: [1] },
    ];
    const a = slope(),
        b = Area.fromJSON(JSON.parse(JSON.stringify(slope().toJSON())));
    for (const c of cmds) {
        applyCommand(a, structuredClone(c));
        applyCommand(b, structuredClone(c));
        assert.deepEqual(a.heights, b.heights, c.type);
    }
    assert.deepEqual(a.objects, b.objects);
});

test('settings that aren’t a pad’s are no pad (another editor’s, or an AI’s)', () => {
    const a = slope(),
        ground = a.heights.slice();
    for (const level of [
        { amount: 2, outline: OUTLINE },
        { amount: 1, outline: [] },
        { amount: 1, outline: [[1e6, 0]] },
        { amount: 1, outline: OUTLINE, door: [0] },
        'yes',
    ])
        add(a, { ...building(a.nextObjectId, 20, 20), level });
    assert.deepEqual(a.heights, ground);
});

test('the door’s step reaches STEP_RADIUS round it at full level', () => {
    const a = slope(),
        level = a.groundAt(20, 17);
    add(a, building(1, 20, 20, 0));
    near(at(a, 20, 17 - STEP_RADIUS + SPACING), level, 1e-5, 'in front of the door');
});
