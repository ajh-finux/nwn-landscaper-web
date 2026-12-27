// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The arrows on seats: which way a sitter faces by the game's rule, which things are seats, and what is drawn of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const THREE = await import('three');
const { SeatArrows, SeatBook, onTopOf, seatWords, sitterFaces } = await import('../js/seats.js');
const { View } = await import('../js/view.js');
const { ThingsTool } = await import('../js/things.js');
const { blueprintModel } = await import('../js/preview.js');
const { Area } = await import('../js/area.js');

const chair = { use: [[0, -0.35]] };
const flat = () => 0;
const at = (bearing, z = 0) => ({ x: 10, y: 10, z, bearing });
const degrees = f => Math.round((f.bearing * 180) / Math.PI) + 0;

test('a sitter faces from the centre towards the use point, turned with the seat', () => {
    assert.deepEqual(
        [0, 90, 180, 225].map(d => degrees(sitterFaces(chair, at((d * Math.PI) / 180), flat))),
        [-90, 0, 90, 135],
    );
    // (a two-sided bench: the point nearer its centre, the second in a tie)
    const bench = near => ({
        use: [
            [0, 0.85],
            [0, -near],
        ],
    });
    assert.equal(degrees(sitterFaces(bench(0.64), at(0), flat)), -90);
    assert.equal(degrees(sitterFaces(bench(1), at(0), flat)), 90);
    assert.equal(degrees(sitterFaces(bench(0.85), at(0), flat)), -90);
});

test('with no use point, or one too far below the seat, every sitter faces east', () => {
    for (const d of [0, 1, 2, 3]) assert.deepEqual(sitterFaces({ use: [] }, at(d), flat), { bearing: 0, fixed: true });
    // 0.35 m out: over 0.61 m up it is steeper than 60 degrees
    assert.equal(sitterFaces(chair, at(0, 0.5), flat).fixed, false);
    assert.equal(sitterFaces(chair, at(0, 0.7), flat).fixed, true);
    // (the second point alone is not used)
    const two = {
        use: [
            [0, -0.35],
            [0, 2],
        ],
    };
    assert.equal(sitterFaces(two, at(0, 0.7), flat).fixed, true);
});

test('a raised seat on a floor above the ground is measured from that floor', () => {
    const view = { area: { floorAt: flat } },
        on = (raise, level) => View.prototype.sitterOn.call(view, { seat: chair, ...at(0, 3 + raise), raise, level });
    assert.equal(on(0, true).fixed, false);
    assert.equal(on(0.5, true).fixed, false);
    assert.equal(on(0.7, true).fixed, true);
    assert.equal(on(0, false).fixed, true, 'three metres over the ground');
});

test('an arrow says the way it points', () => {
    assert.equal(seatWords({ bearing: -Math.PI / 2, fixed: false }), 'A sitter faces south');
    assert.equal(seatWords({ bearing: Math.PI, fixed: false }), 'A sitter faces west');
    assert.equal(seatWords({ bearing: -0.1, fixed: false }), 'A sitter faces east');
    assert.match(seatWords(sitterFaces({ use: [] }, at(0), flat)), /always faces east.*its model/);
    assert.match(seatWords(sitterFaces(chair, at(0, 0.7), flat)), /always faces east.*too high/);
});

test('a seat is asked for once, and again only when the engine was away', async () => {
    engine.reset();
    let asked = 0,
        down = true,
        changed = 0;
    engine.routes.set('GET /api/seat', u => {
        asked++;
        if (down) return [{ error: 'busy' }, 500];
        return [{ seat: u.searchParams.get('model') === 'plc_x02' ? chair : null }];
    });
    const book = new SeatBook(() => changed++);
    const settle = () => new Promise(ok => setTimeout(ok, 5));
    assert.equal(book.of('plc_x02'), undefined);
    await settle();
    down = false;
    for (let k = 0; k < 100; k++) book.of('plc_x02');
    book.of('plc_c05');
    await settle();
    assert.deepEqual(book.of('plc_x02'), chair);
    assert.equal(book.of('plc_c05'), null);
    assert.equal(book.of('@import:bay:0101'), null);
    assert.deepEqual([asked, changed], [3, 1]);
});

test("a thing is a seat by its own script, else its blueprint's, and a static one is none", async () => {
    engine.reset();
    engine.routes.set('GET /api/blueprint-model', () => [{ model: 'plc_x02', static: true, used: 'sit_down' }]);
    await blueprintModel('placeable', 'my_chair');
    const asked = [],
        edited = {};
    const tool = {
        area: () => ({ originals: { edited } }),
        modelOf: () => 'plc_x02',
        ctx: { view: { seatBook: { of: (_, s) => asked.push(s) && chair } } },
    };
    const seat = t => ThingsTool.prototype.seatOf.call(tool, { kind: 'placeable', blueprint: 'my_chair', ...t });
    assert.equal(seat({}), null);
    assert.equal(seat({ kind: 'door' }), null);
    assert.equal(seat({ fields: { Static: 0 } }), chair);
    assert.equal(seat({ fields: { Static: 0, OnUsed: 'other' } }), chair);
    // (the export writes a sized or tilted one not static)
    assert.equal(seat({ scale: 1.5 }), chair);
    assert.deepEqual(asked, ['sit_down', 'other', 'sit_down']);
    // An original's own fields, then what the editor changed of them.
    const own = { key: 'k', fields: { Static: 1, OnUsed: 'a' }, scale: 2 };
    assert.equal(seat(own), null);
    edited.k = { fields: { Static: 0, OnUsed: 'b' } };
    assert.equal(seat(own), chair);
    assert.equal(asked.at(-1), 'b');
});

test('a placeable off the ground stands on a walkable top or a bridge under it, or on nothing', () => {
    const area = Area.create('seats', 4, 'flat', 0);
    const o = { id: 1, model: 'plc_x02', x: 10, y: 10, z: area.floorAt(10, 10) + 1, scale: 1 };
    const models = { loadedFlat: () => ({ min: [-2, -2, 0], max: [2, 2, 1] }) };
    area.objects = [o];
    assert.equal(onTopOf(area, o, models), false);
    area.objects = [o, { id: 2, model: 'dock', x: 11, y: 10, z: 0, scale: 1, walkTop: true }];
    assert.equal(onTopOf(area, o, models), true);
    area.objects[1].x = 14;
    assert.equal(onTopOf(area, o, models), false);
    area.bridges = [{ id: 1, from: [5, 10], to: [15, 10], width: 3 }];
    assert.equal(onTopOf(area, o, models), true);
});

test('the arrows are one draw for each kind, point the way they say and go when their seats do', () => {
    const arrows = new SeatArrows();
    const seat = (x, bearing, fixed = false) => ({ position: new THREE.Vector3(x, 0, 0), faces: { bearing, fixed } });
    arrows.set(Array.from({ length: 100 }, (_, k) => seat(k * 3, Math.PI / 2, k % 10 === 0)));
    assert.deepEqual(arrows.group.children.map(c => c.count).sort(), [10, 90]);
    const m = new THREE.Matrix4();
    arrows.meshes[0].getMatrixAt(0, m);
    const tip = new THREE.Vector3(1, 0, 0).transformDirection(m);
    assert.ok(tip.distanceTo(new THREE.Vector3(0, 0, -1)) < 1e-6, 'north is into the view');
    arrows.group.updateMatrixWorld(true);
    const down = new THREE.Raycaster(new THREE.Vector3(3, 5, -0.6), new THREE.Vector3(0, -1, 0));
    assert.equal(arrows.says(down), 'A sitter faces north');
    arrows.set([]);
    assert.equal(arrows.says(down), '');
    assert.ok(arrows.group.children.every(c => !c.visible));
});
