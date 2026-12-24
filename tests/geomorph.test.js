// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Geomorphs (geomorph.js): cut, turned, mirrored and stamped back, with the seam blend and fresh ids and tags.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, VOID_BELOW } = await import('../js/area.js');
const { stamp } = await import('../js/tools.js');
const g = await import('../js/geomorph.js');
const { applyCommand } = await import('../js/commands.js');

/** A cave of `tiles` a side with an L of passage dug through its first 4 × 4 tiles, an object, a waypoint, an entrance and a
 *  light in it, painted two textures so a turn shows. */
function dugCave(tiles = 8) {
    const a = Area.create('geo1', tiles, 'cave');
    const dirt = a.materialIndex('dirt'),
        floor = a.roof - 6;
    for (let x = 0; x <= 20; x += 0.5) stamp(a, 'dig', x, 15, 4, 1, 1, floor, dirt);
    for (let y = 15; y <= 40; y += 0.5) stamp(a, 'dig', 20, y, 4, 1, 1, floor, a.materialIndex('stoneFloor'));
    a.objects.push({ id: a.nextObjectId++, model: 'plc_a', x: 12, y: 15, z: floor, bearing: 0.5, scale: 1, solid: true, baked: true });
    a.things.push({ id: a.nextThingId++, kind: 'waypoint', x: 20, y: 30, bearing: 1, tag: 'WP_geo1_1' });
    a.entrances.push({ id: a.newEntranceId(), x: 20, y: 35, dir: 1.2, width: 6, depth: 4, floor, rock: 'rock' });
    a.setLight(1, 1, [3, 4]);
    return a;
}

const same = (a, b) => assert.deepEqual(Array.from(a), Array.from(b));

test('a geomorph turned four times, or mirrored twice, is the one it was', () => {
    const a = dugCave(),
        gm = g.cutGeomorph(a, 0, 0, 4),
        ground = g.readGround(gm.ground);
    let t = ground;
    for (let k = 0; k < 4; k++) t = g.turnGround(t, 1, false);
    same(t.heights, ground.heights);
    same(t.materials, ground.materials);
    assert.deepEqual(t.lights, ground.lights);
    const m = g.turnGround(g.turnGround(ground, 0, true), 0, true);
    same(m.heights, ground.heights);
    // (a turn moves it)
    assert.notDeepEqual(Array.from(g.turnGround(ground, 1, false).heights), Array.from(ground.heights));
    let lists = gm.lists;
    for (let k = 0; k < 4; k++) lists = g.turnLists(lists, 4, 1, false);
    const r3 = v => Math.round(v * 1000) / 1000;
    assert.deepEqual(
        lists.objects.map(o => [o.x, o.y, r3(o.bearing)]),
        gm.lists.objects.map(o => [o.x, o.y, o.bearing]),
    );
    const twice = g.turnLists(g.turnLists(gm.lists, 4, 0, true), 4, 0, true);
    assert.deepEqual(
        twice.things.map(o => [o.x, o.y, r3(o.bearing)]),
        gm.lists.things.map(o => [o.x, o.y, o.bearing]),
    );
    let s = { n: [1, 2, 3, 4], e: [5, 6, 7, 8], s: [9, 10, 11, 12], w: [13, 14, 15, 16] };
    for (let k = 0; k < 4; k++) s = g.turnSockets(s, 1, false);
    assert.deepEqual(s, { n: [1, 2, 3, 4], e: [5, 6, 7, 8], s: [9, 10, 11, 12], w: [13, 14, 15, 16] });
});

test('turned sockets are the turned ground read again', () => {
    const a = dugCave(),
        gm = g.cutGeomorph(a, 0, 0, 4),
        ground = g.readGround(gm.ground),
        read = gr => g.readSockets(gr, a.roof, gm.base);
    for (const mirror of [false, true])
        for (let turn = 0; turn < 4; turn++)
            assert.deepEqual(
                read(g.turnGround(ground, turn, mirror)),
                g.turnSockets(read(ground), turn, mirror),
                `turn ${turn} mirror ${mirror}`,
            );
    // (the L opens west at its second tile's edge, at the floor's level)
    assert.equal(read(ground).w[1]?.level, 0);
    assert.equal(
        read(ground).e.every(x => x === null),
        true,
    );
});

test('stamped turned and mirrored, then stamped back the other way, gives the same ground', () => {
    const a = dugCave();
    a.cover = new Uint8Array(a.nx * a.ny);
    for (let i = 10; i < 20; i++) a.cover[24 * a.nx + i] = (1 << 5) | 9;
    const gm = g.cutGeomorph(a, 0, 0, 4);
    const b = Area.create('geo2', 8, 'cave');
    applyCommand(b, { type: 'geomorphStamp', geomorph: gm, tx: 4, ty: 4, turn: 1, mirror: true });
    const back = g.cutGeomorph(b, 4, 4, 4);
    // (mirror then turn 1, undone by turn 3 then mirror: turn 1 mirrored is its own inverse)
    const c = Area.create('geo3', 4, 'cave');
    applyCommand(c, { type: 'geomorphStamp', geomorph: back, tx: 0, ty: 0, turn: 1, mirror: true });
    same(c.heights, g.readGround(gm.ground).heights);
    same(c.cover, g.readGround(gm.ground).cover);
});

test('a stamp maps paint by texture name, and gives fresh ids, tags and entrance ids', () => {
    const a = dugCave(),
        gm = g.cutGeomorph(a, 0, 0, 4);
    const b = Area.create('geo2', 8, 'cave');
    // (the target has its textures in another order)
    b.materialIndex('stoneFloor');
    b.entrances.push({ id: b.newEntranceId(), x: 70, y: 70, dir: 0, width: 6, depth: 4, floor: 0, rock: 'rock' });
    applyCommand(b, { type: 'geomorphStamp', geomorph: gm, tx: 0, ty: 0, turn: 0, mirror: false });
    applyCommand(b, { type: 'geomorphStamp', geomorph: gm, tx: 4, ty: 0, turn: 2, mirror: false });
    for (let k = 0; k < 65 * 65; k++) {
        const i = k % 65,
            j = Math.floor(k / 65);
        assert.equal(b.palette[b.materials[j * b.nx + i]], a.palette[a.materials[j * a.nx + i]]);
    }
    assert.equal(b.objects.length, 2);
    assert.notEqual(b.objects[0].id, b.objects[1].id);
    const tags = b.things.map(t => t.tag);
    assert.deepEqual(tags, ['WP_geo2_1', 'WP_geo2_2']);
    assert.deepEqual(
        b.entrances.map(e => b.doorTag(e)),
        ['geo2_ent1', 'geo2_ent2', 'geo2_ent3'],
    );
    // (turned half round about the second square's middle: 80 - x, 40 - y)
    assert.deepEqual([b.objects[1].x, b.objects[1].y], [80 - 12, 40 - 15]);
    assert.equal(b.lightAt(6, 2)[0], 3);
    assert.equal(g.freshTag('my_guard_3', 'x', 9), 'my_guard_9');
});

test('a seam between two flat floors at the same level changes nothing; rock is never lowered', () => {
    const flat = Area.create('flat', 4, 'cave');
    flat.heights.fill(flat.roof - 6);
    const gm = g.cutGeomorph(flat, 0, 0, 4);
    const b = Area.create('geo2', 8, 'cave');
    b.heights.fill(b.roof - 6);
    const was = b.heights.slice();
    applyCommand(b, { type: 'geomorphStamp', geomorph: gm, tx: 2, ty: 2, turn: 1, mirror: false });
    same(b.heights, was);
    assert.equal(
        b.blend.some(v => v >= 256),
        false,
    );
    // A floor 1 m higher stamped beside rock and beside floor: the floor eases, the rock stays at the roof.
    const high = Area.create('high', 4, 'cave');
    high.heights.fill(high.roof - 5);
    const c = Area.create('geo3', 8, 'cave');
    // (the west half floor, the east half rock)
    for (let j = 0; j < c.ny; j++) for (let i = 0; i < 64; i++) c.heights[j * c.nx + i] = c.roof - 6;
    const rockWas = [];
    for (let j = 0; j < c.ny; j++) for (let i = 65; i < c.nx; i++) rockWas.push(c.heights[j * c.nx + i]);
    applyCommand(c, { type: 'geomorphStamp', geomorph: g.cutGeomorph(high, 0, 0, 4), tx: 0, ty: 4, turn: 0, mirror: false });
    const rockNow = [];
    for (let j = 0; j < c.ny; j++) for (let i = 65; i < c.nx; i++) rockNow.push(c.heights[j * c.nx + i]);
    assert.deepEqual(rockNow, rockWas);
    // (on the south seam the shared row is the mean, half a tile in eased, 8 samples out untouched)
    const at = (i, j) => c.heights[j * c.nx + i];
    assert.ok(Math.abs(at(20, 64) - (c.roof - 5.5)) < 1e-5);
    assert.ok(at(20, 66) > at(20, 64) && at(20, 66) < c.roof - 5);
    assert.ok(Math.abs(at(20, 72) - (c.roof - 5)) < 1e-5);
    assert.ok(at(20, 62) < at(20, 64) && at(20, 62) > c.roof - 6);
    assert.ok(Math.abs(at(20, 56) - (c.roof - 6)) < 1e-5);
});

test('a layout is kept with the area, its edited slots told, and undone in one step', () => {
    const a = dugCave(),
        gm = g.cutGeomorph(a, 0, 0, 4);
    const b = Area.create('gen', 8, 'cave');
    const layout = {
        set: 'starter',
        seed: 7,
        settings: {},
        size: 4,
        origin: [0, 0],
        slots: [
            { x: 0, y: 0, id: 'l', turn: 0, mirror: false },
            { x: 1, y: 0, id: 'l', turn: 1, mirror: false },
            { x: 0, y: 1, id: 'l', turn: 2, mirror: true },
            { x: 1, y: 1, id: 'l', turn: 3, mirror: false },
        ],
    };
    const rock = b.heights.slice();
    applyCommand(b, { type: 'geomorphLayout', layout, geomorphs: { l: gm } });
    assert.equal(b.layout.slots.length, 4);
    assert.equal(
        b.layout.slots.some(s => g.slotEdited(b, s)),
        false,
    );
    const back = Area.fromJSON(JSON.parse(JSON.stringify(b)));
    assert.deepEqual(back.layout, b.layout);
    stamp(b, 'raise', 60, 60, 3, 1, 1);
    assert.deepEqual(
        b.layout.slots.map(s => g.slotEdited(b, s)),
        [false, false, false, true],
    );
    b.undo();
    same(b.heights, rock);
    assert.equal(b.layout, null);
    assert.equal(b.objects.length, 0);
});

test('a stamp of another kind, or past the edge, is refused', () => {
    const gm = g.cutGeomorph(dugCave(), 0, 0, 4);
    assert.throws(() => applyCommand(Area.create('i', 8, 'interior'), { type: 'geomorphStamp', geomorph: gm, tx: 0, ty: 0 }), /cave/);
    assert.throws(() => applyCommand(Area.create('c', 8, 'cave'), { type: 'geomorphStamp', geomorph: gm, tx: 5, ty: 0 }), /fit/);
});

test('a slot is stamped at its level over the layout floor, its rock at the area roof', () => {
    const src = Area.create('src', 4, 'cave', 0);
    const gm = g.cutGeomorph(src, 0, 0, 4);
    // (a floor at 0, a strip dug into it)
    for (let k = 0; k < src.nx; k++) src.heights[32 * src.nx + k] = 0;
    const dug = g.cutGeomorph(src, 0, 0, 4);
    const b = Area.create('lvl', 4, 'cave', 0);
    b.roof = 16;
    b.heights.fill(16);
    applyCommand(b, { type: 'geomorphStamp', geomorph: dug, tx: 0, ty: 0, level: 2 });
    assert.equal(b.heights[32 * b.nx + 5], 10);
    assert.equal(b.heights[5], 16);
    assert.ok(gm.roof - VOID_BELOW > 0);
});

test('paint across a seam is softened over half a tile each side, and not past it', () => {
    const src = Area.create('src', 4, 'cave', 0);
    src.heights.fill(0);
    src.materials.fill(src.materialIndex('stoneFloor'));
    const b = Area.create('soft', 8, 'cave', 0);
    b.heights.fill(0);
    applyCommand(b, { type: 'geomorphStamp', geomorph: g.cutGeomorph(src, 0, 0, 4), tx: 4, ty: 0 });
    const w = i => b.blend[20 * b.nx + i] >> 8,
        second = i => b.palette[b.blend[20 * b.nx + i] & 255];
    // (the shared column is 64: the stamp's west edge)
    assert.equal(w(64), 127);
    assert.equal(second(64), 'rock');
    assert.ok(w(60) > 0 && w(60) < 127 && second(60) === 'stoneFloor');
    assert.ok(w(68) > 0 && w(68) < 127 && second(68) === 'rock');
    assert.equal(w(56), 0);
    assert.equal(w(72), 0);
});

test('a reroll asks for the same plan with another fill, its entrance and exit kept; a reroll of all a new seed and the locks', () => {
    const layout = {
        set: 'caves',
        size: 4,
        seed: 9,
        settings: { slots: [2, 1], entrance: null, exit: { side: 'e', index: 0 }, seed: 9, fill_seed: 3, locked: [] },
        entrance: { x: 0, y: 0, side: 'w' },
        exit: { x: 1, y: 0, side: 'e' },
        slots: [
            { x: 0, y: 0, id: 'bend', turn: 1, mirror: true, level: 0, locked: true },
            { x: 1, y: 0, id: 'tee', turn: 0, mirror: false, level: 0 },
        ],
    };
    const one = g.rerollBody(layout, layout.slots[1], 77);
    assert.equal(one.seed, 9);
    assert.equal(one.fill_seed, 77);
    assert.deepEqual(one.entrance, { side: 'w', index: 0 });
    assert.deepEqual(one.exit, { side: 'e', index: 0 });
    assert.deepEqual(one.locked, [{ x: 0, y: 0, id: 'bend', turn: 1, mirror: true, level: 0 }]);
    const all = g.rerollAllBody(layout, 123);
    assert.equal(all.seed, 123);
    assert.equal('fill_seed' in all, false);
    assert.deepEqual(all.locked, [{ x: 0, y: 0, id: 'bend', turn: 1, mirror: true, level: 0 }]);
});

test('mirrored, a tilted object leans the mirrored way', () => {
    const up = o => {
        // Where its up points: Rz(bearing) Rx(pitch) Ry(roll).
        const [x, y] = [Math.sin(o.roll ?? 0), -Math.sin(o.pitch ?? 0) * Math.cos(o.roll ?? 0)];
        const [c, s] = [Math.cos(o.bearing), Math.sin(o.bearing)];
        return [c * x - s * y, s * x + c * y];
    };
    const o = { id: 1, model: 'm', x: 3, y: 4, z: 0, bearing: 0.7, pitch: 0.4, roll: -0.3 };
    const [m] = g.turnLists({ objects: [o] }, 2, 0, true).objects;
    const [a, b] = [up(o), up(m)];
    assert.ok(Math.abs(a[0] + b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5, `${a} ${b}`);
    const [t] = g.turnLists({ objects: [o] }, 2, 1, false).objects;
    assert.deepEqual([t.pitch, t.roll], [0.4, -0.3]);
});
