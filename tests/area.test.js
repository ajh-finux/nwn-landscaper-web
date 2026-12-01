// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area (area.js): undo and redo, what an undo says changed, its JSON round trip, and its entrances' ids.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';

const { Area } = await import('../js/area.js');

/** Area `a` saved and read back, as the engine and this browser keep it (JSON text). */
const roundTrip = a => Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));

test('undo takes a step back and redo forward, and say which samples changed', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    a.beginStroke();
    a.heights[a.nx * 2 + 7] = 9;
    a.beginStroke();
    a.materials[a.nx * 4 + 3] = a.materialIndex('rock');
    assert.equal(a.undo(), true);
    assert.equal(a.materials[a.nx * 4 + 3], 0);
    assert.deepEqual(a.lastChange.rect, { i0: 3, i1: 3, j0: 4, j1: 4 });
    assert.equal(a.undo(), true);
    assert.equal(a.heights[a.nx * 2 + 7], 5);
    assert.deepEqual(a.lastChange.rect, { i0: 7, i1: 7, j0: 2, j1: 2 });
    assert.equal(a.undo(), false);
    assert.equal(a.redo(), true);
    assert.equal(a.heights[a.nx * 2 + 7], 9);
    // A new step forgets what could be redone.
    a.beginStroke();
    assert.equal(a.redo(), false);
});

test('undo keeps the last 40 steps', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    for (let k = 1; k <= 45; k++) {
        a.beginStroke();
        a.heights[0] = 5 + k;
    }
    let steps = 0;
    while (a.undo()) steps++;
    assert.equal(steps, 40);
    assert.equal(a.heights[0], 10);
});

test('the ceiling height comes back with an undo, and the whole area is redrawn', () => {
    const a = Area.create('cc', 3, 'cave');
    a.beginStroke();
    a.clearance = 4;
    a.undo();
    assert.equal(a.clearance, null);
    assert.deepEqual(a.lastChange.rect, { i0: 0, i1: a.nx - 1, j0: 0, j1: a.ny - 1 });
});

test("Sky & fog and the shadows' strength come back with an undo, and a change of strength redraws every shadow", () => {
    const a = Area.create('ss', 3, 'flat');
    const sky = structuredClone(a.atmosphere);
    a.beginStroke();
    a.atmosphere.preset = 'custom';
    a.atmosphere.sun.fog = '#ff0000';
    a.undo();
    assert.deepEqual(a.atmosphere, sky);
    assert.equal(a.lastChange.shadow, false);
    a.beginStroke();
    a.shadow = 0.2;
    a.undo();
    assert.equal(a.shadow, 0.6);
    assert.equal(a.lastChange.shadow, true);
    a.redo();
    assert.equal(a.shadow, 0.2);
});

test('a texture can be painted when the area has it or room for one more', () => {
    const a = Area.create('pp', 3, 'flat');
    a.palette = [a.palette[0], ...Array.from({ length: 254 }, (_, k) => `filler${k}`)];
    assert.equal(a.canPaint('filler3'), true);
    assert.equal(a.canPaint('rock'), false);
    assert.throws(() => a.materialIndex('rock'));
    a.palette.pop();
    assert.equal(a.canPaint('rock'), true);
});

test('an area read back from its JSON is the same area', () => {
    const a = Area.create('aa', 4, 'hills', 5, 3);
    a.materials[17] = a.materialIndex('rock');
    a.entrances.push({ id: a.newEntranceId(), x: 10, y: 10 });
    a.things.push({ id: a.nextThingId++, kind: 'creature', x: 3, y: 4 });
    a.module = 'mod';
    a.settings = { tag: 'aa' };
    const b = roundTrip(a);
    assert.equal(b.tiles, 4);
    assert.equal(b.tilesY, 3);
    assert.deepEqual(b.heights, a.heights);
    assert.deepEqual(b.materials, a.materials);
    assert.deepEqual(b.palette, a.palette);
    assert.deepEqual(b.entrances, a.entrances);
    assert.deepEqual(b.things, a.things);
    assert.equal(b.module, 'mod');
    assert.deepEqual(b.settings, { tag: 'aa' });
    assert.equal(b.entranceNextId, 2);
    assert.equal(b.nextThingId, 2);
    assert.deepEqual(b.toJSON(), a.toJSON());
});

test('a save keeps anonymous scenery points to the millimetre and bearing and scale to a ten-thousandth, and leaves out defaults', () => {
    const a = Area.create('ob', 3, 'flat', 5);
    for (let k = 0; k < 200; k++)
        a.objects.push({
            model: 'plc_a01',
            appearance: 7,
            x: Math.random() * 30,
            y: Math.random() * 30,
            z: Math.random() * 10 - 2,
            bearing: k % 3 ? Math.random() * 2 * Math.PI : 0,
            scale: k % 4 ? 0.1 + Math.random() * 4.9 : 1,
            solid: k % 2 === 0,
            baked: k % 5 !== 0,
        });
    // Carry's objects have no id; an imported one may have fields of its own.
    a.objects.push({ model: 'tnp_tree_t21', x: 1.23456, y: 2, z: -0.0001, bearing: 0, scale: 1, solid: true, baked: true, note: 'x' });
    const saved = a.toJSON().objects;
    assert.deepEqual(saved.at(-1), { model: 'tnp_tree_t21', x: 1.235, y: 2, z: 0, note: 'x' });
    assert.ok(saved.every(o => o.bearing !== 0 && o.scale !== 1 && o.solid !== true && o.baked !== true));
    const b = roundTrip(a);
    const off = { x: 0.0005, y: 0.0005, z: 0.0005, bearing: 0.00005, scale: 0.00005 };
    for (const [k, o] of a.objects.entries()) {
        const back = b.objects[k];
        assert.deepEqual(Object.keys(back).sort(), Object.keys(o).sort());
        for (const f in o)
            if (f in off) assert.ok(Math.abs(back[f] - o[f]) <= off[f] + 1e-12, `${f}: ${back[f]} for ${o[f]}`);
            else assert.equal(back[f], o[f]);
    }
    // Saved again, the same: rounding twice changes nothing.
    assert.equal(JSON.stringify(roundTrip(b).toJSON()), JSON.stringify(b.toJSON()));
});

test('a new area has its own `created` id, kept in its saves; an area from before ids has none', () => {
    const a = Area.create('aa', 3, 'flat');
    const b = Area.create('aa', 3, 'flat');
    assert.match(a.created, /^[0-9a-f]{16}$/);
    assert.notEqual(a.created, b.created);
    assert.equal(roundTrip(a).created, a.created);
    const old = a.toJSON();
    delete old.created;
    assert.equal(Area.fromJSON(JSON.parse(JSON.stringify(old))).created, null);
});

test('entrances saved before ids get the number their door tag already had', () => {
    const a = Area.create('aa', 3, 'flat');
    const o = a.toJSON();
    o.entrances = [{ x: 1 }, { x: 2 }, { x: 3 }];
    delete o.entranceNextId;
    const b = Area.fromJSON(JSON.parse(JSON.stringify(o)));
    assert.deepEqual(
        b.entrances.map(e => e.id),
        [1, 2, 3],
    );
    assert.equal(b.entranceNextId, 4);
    assert.equal(b.doorTag(b.entrances[1]), 'aa_ent2');
});

test('an entrance without an id among ones with gets its place, or a new id when that is taken; the counter never goes down', () => {
    const a = Area.create('aa', 3, 'flat');
    const o = a.toJSON();
    o.entrances = [{ id: 2 }, { x: 0 }, { x: 1 }];
    o.entranceNextId = 7;
    const b = Area.fromJSON(JSON.parse(JSON.stringify(o)));
    assert.deepEqual(
        b.entrances.map(e => e.id),
        [2, 3, 4],
    );
    assert.equal(b.entranceNextId, 7);
});

test('undo puts an entrance back with its id, and its id is never given again', () => {
    const a = Area.create('aa', 3, 'flat');
    a.beginStroke();
    a.entrances.push({ id: a.newEntranceId(), x: 10, y: 10 });
    a.undo();
    assert.equal(a.entrances.length, 0);
    a.redo();
    assert.equal(a.entrances[0].id, 1);
    a.beginStroke();
    a.entrances.pop();
    a.undo();
    assert.equal(a.entrances[0].id, 1);
    assert.equal(a.newEntranceId(), 2);
});

test('an undo says apart which samples changed height, and which entrances it added or took out', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    a.beginStroke();
    a.materials[a.nx * 4 + 3] = a.materialIndex('rock');
    a.beginStroke();
    a.heights[a.nx * 2 + 7] = 9;
    a.entrances.push({ id: a.newEntranceId(), x: 10, y: 10, width: 4, depth: 4 });
    a.undo();
    assert.deepEqual(a.lastChange.heights, { i0: 7, i1: 7, j0: 2, j1: 2 });
    assert.deepEqual(
        a.lastChange.entrances.map(e => e.id),
        [1],
    );
    // Paint only: nothing for the shadows to follow.
    a.undo();
    assert.deepEqual(a.lastChange.rect, { i0: 3, i1: 3, j0: 4, j1: 4 });
    assert.equal(a.lastChange.heights, null);
    assert.deepEqual(a.lastChange.entrances, []);
});

/** The ceiling fit as it was first written (one breadth-first search with a list of neighbours per sample), to hold the
 *  faster one to the same answer: which open sample gives the rock its ceiling depends on the order of the search. */
function ceilingFitAsWritten(area) {
    const { nx, ny, heights: h, roof } = area,
        n = nx * ny;
    const from = new Int32Array(n).fill(-1),
        queue = new Int32Array(n);
    let head = 0,
        tail = 0;
    for (let k = 0; k < n; k++)
        if (h[k] < roof - 0.3) {
            from[k] = k;
            queue[tail++] = k;
        }
    while (head < tail) {
        const k = queue[head++],
            i = k % nx,
            j = (k - i) / nx;
        for (const [a, b] of [
            [i + 1, j],
            [i - 1, j],
            [i, j + 1],
            [i, j - 1],
        ]) {
            if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
            const m = b * nx + a;
            if (from[m] < 0) {
                from[m] = from[k];
                queue[tail++] = m;
            }
        }
    }
    const ceiling = new Float32Array(n),
        shown = new Float32Array(h);
    for (let k = 0; k < n; k++) {
        ceiling[k] = from[k] < 0 ? roof : h[from[k]] + area.clearance;
        if (h[k] >= roof - 0.3) shown[k] = Math.min(ceiling[k], h[k]);
    }
    return { ceiling, shown };
}

test('a ceiling height fits the roof as the first search did, tie for tie', () => {
    const a = Area.create('cc', 4, 'cave', 5, 3);
    // Open floor in patches at different heights, so rock samples have open ground at the same distance on several sides.
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++)
            if ((Math.floor(i / 7) + Math.floor(j / 5)) % 3 === 0) a.heights[j * a.nx + i] = 4 + ((i * 7 + j * 13) % 11) / 10;
    a.clearance = 3;
    for (let k = 0; k < 2; k++) {
        const fit = a.ceilingFit(),
            was = ceilingFitAsWritten(a);
        assert.deepEqual(fit.ceiling, was.ceiling);
        assert.deepEqual(fit.shown, was.shown);
        // (the second time with the work arrays kept from the first)
        a.heights[40] = 2;
    }
    a.clearance = null;
    assert.equal(a.ceilingFit(), null);
});

test('a new hilly area that is not square spans the whole height of its hills, as a square one does', () => {
    for (const [start, amplitude] of [
        ['hills', 6],
        ['rough', 14],
    ]) {
        for (const [w, h] of [
            [8, 8],
            [8, 2],
            [2, 8],
        ]) {
            const a = Area.create('hh', w, start, 5, h);
            const low = a.heights.reduce((m, v) => Math.min(m, v), Infinity),
                high = a.heights.reduce((m, v) => Math.max(m, v), -Infinity);
            assert.ok(Math.abs(low - 5) < 1e-4, `${start} ${w}x${h}: lowest ${low}`);
            assert.ok(Math.abs(high - (5 + amplitude)) < 1e-4, `${start} ${w}x${h}: highest ${high}`);
        }
    }
});

test('snapshot heights and materials preserve standard base64 bytes including typed array offsets', () => {
    const a = Area.create('codec', 8, 'flat');
    const samples = new Float32Array(a.heights.length + 2);
    a.heights = samples.subarray(1, -1);
    for (let i = 0; i < a.heights.length; i++) {
        a.heights[i] = (i - 2000) / 11;
        a.materials[i] = i % 250;
    }
    const saved = a.toJSON();
    assert.equal(saved.heights, Buffer.from(a.heights.buffer, a.heights.byteOffset, a.heights.byteLength).toString('base64'));
    assert.equal(saved.materials, Buffer.from(a.materials).toString('base64'));
    const restored = Area.fromJSON(saved);
    assert.deepEqual(restored.heights, a.heights);
    assert.deepEqual(restored.materials, a.materials);
});

test("an interior's wall tops move onto their foot's line, as the game draws them upright", async () => {
    const { uprightShift, SPACING } = await import('../js/area.js');
    const { roomRect, cutRoom } = await import('../js/tools.js');
    const a = Area.create('up', 4, 'interior');
    cutRoom(a, roomRect({ x: 10, y: 10 }, { x: 30, y: 26.25 }, a.sizeX, a.sizeY), a.roof - 6);
    const at = (x, y) => uprightShift(a.heights, a.nx, a.ny, Math.round(x / SPACING), Math.round(y / SPACING));
    // The west wall's top (a sample out from the floor) goes east onto the room's edge, the east wall's west, the south's north.
    assert.deepEqual(at(10 - SPACING, 18), [SPACING, 0]);
    assert.deepEqual(at(30 + SPACING, 18), [-SPACING, 0]);
    assert.deepEqual(at(20, 10 - SPACING), [0, SPACING]);
    // The floor, the rock behind the top and the rock off a corner stay.
    for (const [x, y] of [
        [10, 18],
        [20, 20],
        [10 - 2 * SPACING, 18],
        [10 - SPACING, 10 - SPACING],
    ])
        assert.deepEqual(at(x, y), [0, 0]);
    // The floor's edge is each wall's foot (the view paints the wall in its top's paint down to it); the floor and rock aren't.
    const { uprightFoot } = await import('../js/area.js');
    const foot = (x, y) => uprightFoot(a.heights, a.nx, a.ny, Math.round(x / SPACING), Math.round(y / SPACING));
    assert.deepEqual([foot(10, 18), foot(30, 18), foot(20, 10), foot(20, 26.25)], [true, true, true, true]);
    assert.deepEqual(
        [foot(10 + SPACING, 18), foot(20, 20), foot(10 - SPACING, 18), foot(10 - 2 * SPACING, 18)],
        [false, false, false, false],
    );
    // A door pushed into a wall goes onto its foot, and anything there stands on the floor, as the game places them.
    assert.deepEqual(a.wallFoot(9.8, 18), [10, 18]);
    assert.equal(a.floorAt(9.8, 18), a.roof - 6);
    assert.equal(a.floorAt(10 - 1.5 * SPACING, 18), a.roof);
    // A wall one sample thick between two rooms: its top can't go to both feet.
    cutRoom(a, { x0: 0, x1: 10 - 2 * SPACING, y0: 10, y1: 26.25 }, a.roof - 6);
    assert.deepEqual(at(10 - SPACING, 18), [0, 0]);
});

test('grouped objects keep exact poses through compact area saves', () => {
    const a = Area.create('group', 3, 'flat');
    const object = {
        id: 7,
        model: 'house',
        x: 10.123456789,
        y: 12.345678901,
        z: 5,
        bearing: 0.123456789,
        scale: 1,
        solid: true,
        baked: true,
    };
    a.objects = [object];
    a.things = [{ id: 9, kind: 'door', x: 11.123456789, y: 12.345678901 }];
    a.groups = [{ id: 'g', name: 'House', members: ['object:7', 'thing:9'] }];
    const b = roundTrip(a);
    assert.deepEqual(b.objects, a.objects);
    assert.deepEqual(b.things, a.things);
    assert.deepEqual(b.groups, a.groups);
});

test('identified and retained import records preserve every value and explicit default independently of groups', () => {
    const a = Area.create('exact', 3, 'flat');
    a.objects = [
        {
            id: 1,
            model: 'house',
            x: 10.123456789,
            y: 12.345678901,
            z: 5.123456789,
            bearing: 0,
            scale: 1,
            solid: true,
            baked: true,
            provenance: { resref: 'house' },
        },
        { id: 2, model: 'tree', x: 11.123456789, y: 13.345678901, bearing: 0.123456789 },
        { id: 3, model: 'rock', x: 20, y: 21 },
        { model: '@import:exact:0001', x: 1.123456789, y: 2, bearing: 0, source: 'original' },
    ];
    const exact = structuredClone(a.objects);
    assert.deepEqual(a.toJSON().objects, exact);
    assert.deepEqual(roundTrip(a).objects, exact);
    a.groups = [{ id: 'g', name: 'Group', members: ['object:1', 'object:2'] }];
    assert.deepEqual(roundTrip(a).objects, exact);
    a.groups = [];
    assert.deepEqual(roundTrip(a).objects, exact);
});

test('a walkable top is saved with its surface, and an object without one saves as before', async () => {
    const { setWalkTop } = await import('../js/area.js');
    const a = Area.create('wt', 4, 'flat', 5);
    const o = { id: 1, model: 'plc_rock01', x: 5, y: 5, z: 0, bearing: 0, scale: 1, solid: true, baked: true };
    a.objects.push(o, { ...o, id: 2 });
    setWalkTop(o, true, 'wood');
    setWalkTop(a.objects[1], true, 'stone');
    const saved = a.toJSON().objects;
    assert.deepEqual(saved[0], { ...o, walkTop: true, walkSurface: 'wood' });
    // Stone is the engine's default: left out.
    assert.deepEqual(saved[1], { ...a.objects[1], walkTop: true });
    setWalkTop(o, false);
    assert.deepEqual(a.toJSON().objects[0], {
        id: 1,
        model: 'plc_rock01',
        x: 5,
        y: 5,
        z: 0,
        bearing: 0,
        scale: 1,
        solid: true,
        baked: true,
    });
});
