// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Scatter's Creatures mode (creaturescatter.js, as commands.js applies it): placed creatures strewn by a stroke, kept off ground
// they can't stand on, capped, erased by Shift, and one undo step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { editsFor, editLive, editLog, finishEdit, replayEdits } = await import('../js/edits.js');
const { CREATURE_CAP, creatureFits } = await import('../js/creaturescatter.js');
const { mixEntry } = await import('../js/creaturemix.js');

const flat = (tiles = 4) => Area.create('cc', tiles, 'flat', 5);
const line = (x0, x1, y, n = 12) => Array.from({ length: n }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / (n - 1), y, dt: 0.1 }));
const deer = { blueprint: 'nw_deer', label: 'Deer', share: 10 };
const look = mixEntry({
    resref: 'nw_deer',
    name: 'Stag',
    source: 'look',
    look: 40,
    thing: { name: 'Stag', fields: { Appearance_Type: 40 } },
});
const creatures = (points, more = {}) => ({
    type: 'stroke',
    tool: 'scatter',
    kind: 'creature',
    radius: 8,
    erase: false,
    seed: 5,
    density: 1,
    cap: CREATURE_CAP,
    creatures: [deer, look],
    points,
    ...more,
});

test('a creature stroke places creatures of its mix, each facing its own way, the same for the same seed', () => {
    const a = flat(),
        b = flat();
    const cmd = creatures(line(5, 35, 20));
    const r = applyCommand(a, cmd);
    applyCommand(b, structuredClone(cmd));
    assert.ok(r.things.length >= 4, `placed ${r.things.length}`);
    assert.deepEqual(a.things, b.things);
    assert.equal(a.objects.length, 0, 'no scenery');
    assert.ok(a.things.every(t => t.kind === 'creature' && t.blueprint === 'nw_deer'));
    assert.equal(new Set(a.things.map(t => t.bearing)).size, a.things.length, 'each its own facing');
    // (a look comes as the Things tool places one: its stock creature, named and wearing it)
    const stag = a.things.find(t => t.label === 'Stag');
    assert.ok(stag, 'the look picked too');
    assert.deepEqual(stag.fields, { Appearance_Type: 40 });
    assert.equal(stag.name, 'Stag');
    // (no two nearer than the density's spacing: 10 m at 1 per 100 m²)
    for (const t of a.things) for (const u of a.things) if (t !== u) assert.ok(Math.hypot(t.x - u.x, t.y - u.y) >= 10);
    assert.equal(a.nextThingId, a.things.length + 1);
});

test('a creature stroke places at most its cap, and never more than 1 per 100 m²', () => {
    const a = flat(16);
    // (a long stroke over 160 m with a wide brush: room for far more)
    const r = applyCommand(a, creatures(line(5, 155, 80, 80), { radius: 40, density: 50, cap: 500 }));
    assert.equal(r.things.length, CREATURE_CAP);
    for (const t of a.things) for (const u of a.things) if (t !== u) assert.ok(Math.hypot(t.x - u.x, t.y - u.y) >= 10);
});

test('creatures keep off chasms, water, steep ground and rock', () => {
    // (a chasm over the brush's whole reach)
    const c = flat();
    for (const p of line(4, 36, 20, 12)) applyCommand(c, { type: 'stroke', tool: 'chasm', radius: 12, fill: false, points: [p] });
    assert.equal(applyCommand(c, creatures(line(10, 30, 20))).things.length, 0, 'chasm');
    // (a lake under the brush)
    const w = flat();
    for (let k = 0; k < 8; k++) applyCommand(w, { type: 'stroke', tool: 'lower', radius: 14, strength: 1, points: line(10, 30, 20, 6) });
    applyCommand(w, { type: 'waterAdd', i: 32, j: 32, level: 4.9 });
    const wet = applyCommand(w, creatures([{ x: 20, y: 20, dt: 0.1 }], { radius: 3 })).things;
    assert.ok(w.firmAt(20, 20) === false, 'the middle is under water');
    assert.equal(wet.length, 0, 'water');
    // (a cave: rock everywhere)
    const r = Area.create('cv', 4, 'cave', 0);
    assert.equal(applyCommand(r, creatures(line(5, 35, 20))).things.length, 0, 'rock');
    // (a spike of ground: its sides too steep to walk)
    const s = flat();
    for (let k = 0; k < 30; k++)
        applyCommand(s, { type: 'stroke', tool: 'raise', radius: 3, strength: 1, points: [{ x: 20, y: 20, dt: 0.1 }] });
    const side = [];
    for (let j = 0; j < s.ny; j++) for (let i = 0; i < s.nx; i++) if (!s.walkable(i, j)) side.push([i * 0.625, j * 0.625]);
    assert.ok(side.length > 20, 'steep sides');
    assert.ok(side.every(([x, y]) => !creatureFits(s, x, y)));
    assert.ok(creatureFits(s, 5, 5));
    applyCommand(s, creatures(line(14, 26, 20, 40), { radius: 6, density: 1 }));
    assert.ok(s.things.every(t => creatureFits(s, t.x, t.y)));
    // (every one placed on rough hills stands on walkable dry ground)
    const h = Area.create('hh', 6, 'rough', 5);
    applyCommand(h, creatures(line(5, 55, 30, 30), { radius: 25 }));
    assert.ok(h.things.length > 0);
    assert.ok(h.things.every(t => creatureFits(h, t.x, t.y)));
});

test('Shift erases only the creatures within the brush, and passes by those kept', () => {
    const a = flat(8);
    applyCommand(a, creatures(line(5, 35, 20)));
    const id = a.nextThingId;
    applyCommand(a, {
        type: 'add',
        list: 'things',
        values: [
            { id, kind: 'waypoint', x: 20, y: 20, bearing: 0, tag: 'WP' },
            { id: id + 1, kind: 'creature', blueprint: 'nw_wolf', x: 70, y: 70, bearing: 0 },
        ],
    });
    applyCommand(a, {
        type: 'add',
        list: 'objects',
        values: [{ id: a.nextObjectId, model: 'rock_a', x: 20, y: 21, z: 5, bearing: 0, scale: 1, solid: true, baked: true }],
    });
    const scattered = a.things.filter(t => t.kind === 'creature' && t.blueprint === 'nw_deer').map(t => t.id);
    const kept = scattered[0];
    const r = applyCommand(a, creatures([{ x: 20, y: 20, dt: 0.1 }], { radius: 30, erase: true, creatures: [], keep: [kept] }));
    assert.equal(r.thingsRemoved.length, scattered.length - 1);
    assert.deepEqual(
        a.things.map(t => t.kind).sort(),
        ['creature', 'creature', 'waypoint'],
        'the kept one, the wolf outside, the waypoint',
    );
    assert.equal(a.objects.length, 1, 'scenery stays');
});

test('a creature stroke drawn point by point is one undo step, and replays the same from the log', () => {
    const a = flat();
    editsFor(a, { keepStart: true });
    const s = editLive(a, creatures([]));
    for (const p of line(5, 35, 20)) s.add([p]);
    s.end();
    finishEdit();
    assert.ok(a.things.length >= 4);
    assert.deepEqual(replayEdits(), { same: true, commands: 1, differ: [], open: false });
    assert.deepEqual(JSON.parse(JSON.stringify(editLog()[0])), editLog()[0], 'plain JSON');
    applyCommand(a, { type: 'undo' });
    assert.equal(a.things.length, 0);
    applyCommand(a, { type: 'redo' });
    assert.ok(a.things.length >= 4);
});
