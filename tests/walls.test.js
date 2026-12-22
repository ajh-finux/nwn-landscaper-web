// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Dry-stone walls (walls.js, walltool.js, commands.js `wall` and `wallRemove`): built, changed and taken away as one undo step
// each, saved as the engine reads them, asked for on the ground as it is, and drawn and reshaped with the pointer.

import './browser.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { checkWall, gateAt, nearestOnWall, wallAt, withGate, wallLength, wallLine, wallProfile, wallQuery, wallRecord } = await import(
    '../js/walls.js'
);
const { editsFor } = await import('../js/edits.js');
const { initSave } = await import('../js/save.js');
const { initWallTool, wallTool } = await import('../js/walltool.js');

const wall = {
    points: [
        [5, 5],
        [14, 8],
        [25, 5],
    ],
    height: 1.2,
    style: 'rough',
    seed: 3,
};
const flat = () => Area.create('w', 3, 'flat', 5);
const json = a => JSON.stringify(a.toJSON());

test('a wall is built, changed and taken away, one undo step each', () => {
    const a = flat(),
        empty = json(a);
    assert.equal(applyCommand(a, { type: 'wall', wall }).wall.id, 1);
    assert.deepEqual(a.walls, [{ id: 1, ...wall }]);
    const built = json(a);
    applyCommand(a, { type: 'wall', wall: { ...wall, id: 1, height: 0.8 } });
    applyCommand(a, { type: 'wallRemove', id: 1 });
    assert.equal(a.walls.length, 0);
    a.undo();
    a.undo();
    assert.equal(json(a), built);
    a.undo();
    assert.equal(json(a).replace(',"nextWallId":2', ''), empty);
    assert.equal(applyCommand(a, { type: 'wall', wall }).wall.id, 2, 'an id is never given twice');
    assert.throws(() => applyCommand(a, { type: 'wall', wall: { ...wall, id: 9 } }), /no wall 9/);
});

test('the save keeps walls, an area without any as before, and one that can’t be read is left out', () => {
    const a = flat();
    assert.equal('walls' in a.toJSON(), false);
    applyCommand(a, { type: 'wall', wall: { ...wall, points: [[5.00049, 5], ...wall.points.slice(1)], cap: 'pointed' } });
    const saved = JSON.parse(json(a));
    assert.deepEqual(saved.walls, [{ id: 1, ...wall }], 'to the millimetre, rubble without a coping');
    const back = Area.fromJSON({ ...saved, walls: [...saved.walls, { id: 2, points: [[1, 1]] }] });
    assert.deepEqual(back.walls, a.walls);
    assert.equal(back.nextWallId, 2);
    assert.match(back.openNotes.join(' '), /1 of its walls/);
    assert.deepEqual(wallRecord({ ...wall, style: 'coursed', cap: 'pointed', closed: true }), {
        points: wall.points,
        closed: true,
        height: 1.2,
        style: 'coursed',
        cap: 'pointed',
        seed: 3,
    });
});

test('what the engine can’t build is refused, saying why', () => {
    const no = (more, why) => assert.throws(() => checkWall({ ...wall, ...more }), why);
    no({ points: [[5, 5]] }, /2 to 64 points/);
    no({ points: wall.points.slice(0, 2), closed: true }, /3 to 64/);
    no({ height: 2 }, /0.6 to 1.8 m high/);
    no({ style: 'brick' }, /coursed or rough/);
    no({ cap: 'flat' }, /broad or pointed/);
    no({ seed: 1.5 }, /whole number/);
    const at = points => ({ points });
    no(
        at([
            [5, 5],
            [5.8, 5],
        ]),
        /at least 1.2 m/,
    );
    no(
        at([
            [5, 5],
            [15, 5],
            [15, 10],
            [10, 0],
        ]),
        /cross itself/,
    );
    no(
        at([
            [5, 5],
            [10, 5],
            [5, 5.6],
        ]),
        /too tight/,
    );
    checkWall({
        ...wall,
        closed: true,
        points: [
            [5, 5],
            [15, 5],
            [15, 15],
            [5, 15],
        ],
    });
});

test('its line runs through every point, and its ground is sent as it is now, to both sides', () => {
    const line = wallLine(wall.points, false);
    for (const p of wall.points) assert.ok(line.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9));
    const ring = wallLine(wall.points, true);
    assert.deepEqual(ring[0], ring.at(-1));
    const a = flat(),
        profile = wallProfile(a, wall);
    assert.equal(profile.length, Math.ceil(wallLength(wall) / 0.5) + 1);
    assert.deepEqual(profile[0], [5, 5, 5]);
    // Higher ground to the north of a wall running east is on its left.
    const step = {
        ...wall,
        points: [
            [5, 10],
            [20, 10],
        ],
    };
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (j * 0.625 > 10.2) a.heights[j * a.nx + i] = 8;
    const [left, , right] = wallProfile(a, step)[4];
    assert.ok(left > right, `${left} is over ${right}`);
    const sent = JSON.parse(decodeURIComponent(wallQuery(a, { id: 4, ...step }).split('w=')[1]));
    assert.equal('id' in sent, false, 'two walls alike are one model');
    assert.equal(sent.ground.length, 31);
});

test('a place by a wall finds it, and the point of the wall it is after', () => {
    const list = [{ id: 1, ...wall }];
    assert.equal(wallAt(list, { x: 14, y: 8.4 })?.id, 1);
    assert.equal(wallAt(list, { x: 14, y: 11 }), null);
    assert.equal(nearestOnWall(wall, { x: 9, y: 6.8 }).k, 0);
    assert.equal(nearestOnWall(wall, { x: 20, y: 7 }).k, 1);
    assert.equal(nearestOnWall({ ...wall, closed: true }, { x: 15, y: 3 }).k, 2);
});

/** Draw > Wall on area `a`, its view drawing a metre as 20 pixels. */
function tool(a) {
    editsFor(a);
    initSave({ readOnly: () => true, area: () => a });
    for (const [id, value] of [
        ['drawWallHeight', '1.2'],
        ['drawWallStyle', 'coursed'],
        ['drawWallCap', 'broad'],
    ])
        document.getElementById(id).value = value;
    document.getElementById('drawWallClosed').checked = false;
    const view = { screenAt: (x, y) => ({ x: x * 20, y: 1000 - y * 20 }), updateWalls: async () => {} };
    initWallTool({ area: () => a, view, refresh() {} });
    wallTool.close();
    const e = (x, y, more) => ({ clientX: x * 20, clientY: 1000 - y * 20, ...more });
    return {
        click(x, y, more) {
            wallTool.down(e(x, y, more), { x, y });
            wallTool.up();
        },
        drag([x, y], [u, v], more) {
            wallTool.down(e(x, y, more), { x, y });
            wallTool.move({ x: u, y: v }, e(u, v));
            wallTool.up();
        },
        key: k => wallTool.key({ key: k }),
    };
}

test('clicks lay its points, Enter builds it, and a click on the first point closes a ring', () => {
    const a = flat(),
        t = tool(a);
    t.click(5, 5);
    t.click(14, 8);
    t.click(20, 20);
    t.key('Backspace');
    t.click(25, 5);
    assert.equal(a.walls.length, 0, 'not built yet');
    t.key('Enter');
    assert.deepEqual(a.walls[0].points, wall.points);
    assert.equal(wallTool.openId(), 1);
    t.key('Escape');
    for (const p of [
        [5, 15],
        [15, 15],
        [15, 25],
        [5, 25],
    ])
        t.click(...p);
    t.click(5, 15);
    assert.equal(a.walls[1].closed, true);
    assert.equal(a.walls[1].points.length, 4);
});

test('an open wall is moved, its points moved, added and taken out, its fields changed, each one step', () => {
    const a = flat(),
        t = tool(a);
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...wall,
            points: [
                [5, 5],
                [25, 5],
            ],
        },
    });
    t.click(10, 5);
    assert.equal(wallTool.openId(), 1);
    assert.equal(document.getElementById('drawWallStyle').value, 'rough');
    t.drag([10, 5], [11, 7]);
    assert.deepEqual(a.walls[0].points, [
        [6, 7],
        [26, 7],
    ]);
    t.drag([26, 7], [26, 9]);
    assert.deepEqual(a.walls[0].points[1], [26, 9]);
    t.drag([16, 8], [16, 12], { shiftKey: true });
    assert.deepEqual(a.walls[0].points, [
        [6, 7],
        [16, 12],
        [26, 9],
    ]);
    t.click(16, 12, { shiftKey: true });
    assert.equal(a.walls[0].points.length, 2);
    document.getElementById('drawWallHeight').value = '0.8';
    document.getElementById('drawWallHeight').onchange();
    assert.equal(a.walls[0].height, 0.8);
    a.undo();
    wallTool.follow(a);
    assert.equal(document.getElementById('drawWallHeight').value, 1.2);
    // Beside it: it closes, and nothing is begun.
    t.click(5, 25);
    assert.equal(wallTool.isOpen(), false);
    t.click(12, 7.8);
    t.key('Delete');
    assert.equal(a.walls.length, 0);
});

test('a wall that can’t be built stays as drawn, and a built one stays as it was', () => {
    const a = flat(),
        t = tool(a);
    t.click(5, 5);
    t.click(5.8, 5);
    t.key('Enter');
    assert.equal(a.walls.length, 0);
    assert.equal(wallTool.isOpen(), true);
    t.click(15, 5);
    t.key('Enter');
    assert.equal(a.walls.length, 1);
    t.drag([15, 5], [5.9, 5.2]);
    assert.deepEqual(a.walls[0].points[2], [15, 5]);
});

/** A straight wall 20 m long with `gates`. */
const straight = gates => ({
    ...wall,
    points: [
        [5, 5],
        [25, 5],
    ],
    gates,
});

test('gates stand where there is room for them, and are saved and sent with their wall', () => {
    const gate = { id: 1, kind: 'field', at: 0.5 };
    checkWall(straight([gate]));
    assert.throws(() => checkWall(straight([{ ...gate, at: 0.1 }])), /gate 1 needs 1.2 m of wall/);
    assert.throws(() => checkWall(straight([gate, { id: 2, kind: 'gap', at: 0.65 }])), /needs 1.2 m of wall/);
    assert.throws(() => checkWall(straight([gate, { ...gate, at: 0.2 }])), /its own number/);
    assert.throws(() => checkWall(straight([{ ...gate, kind: 'door' }])), /field, garden, iron, gap/);
    const corner = {
        ...wall,
        points: [
            [5, 5],
            [15, 5],
            [15, 15],
        ],
        gates: [gate],
    };
    assert.throws(() => checkWall(corner), /gate 1 is on a bend/);
    // Slid along to the nearest room there is, and no farther than that.
    const slid = withGate(straight([]), { ...gate, at: 0.1 });
    assert.ok(Math.abs(slid.gates[0].at * 20 - (2.125 + 1.21)) < 0.11, JSON.stringify(slid.gates));
    assert.throws(() => withGate(corner, gate, 0.5), /on a bend/);
    // Round the end of a ring's line, it has the wall on both sides of it.
    const ring = {
        ...wall,
        closed: true,
        points: [
            [5, 5],
            [15, 5],
            [25, 5],
            [25, 25],
            [5, 25],
        ],
    };
    checkWall({ ...ring, gates: [{ id: 1, kind: 'gap', at: nearestOnWall(ring, { x: 15, y: 5 }).at }] });
    assert.equal(gateAt(straight([gate]), { x: 16.5, y: 5.2 })?.id, 1);
    assert.equal(gateAt(straight([gate]), { x: 18, y: 5.2 }), null);
    const a = flat();
    applyCommand(a, { type: 'wall', wall: straight([{ ...gate, flip: true, junk: 1 }]) });
    assert.deepEqual(a.walls[0].gates, [{ ...gate, flip: true }]);
    const sent = JSON.parse(decodeURIComponent(wallQuery(a, a.walls[0]).split('w=')[1]));
    assert.deepEqual(sent.gates, [{ ...gate, flip: true }]);
    assert.deepEqual(Area.fromJSON(JSON.parse(json(a))).walls, a.walls);
});

test('a gate is put in the open wall, slid, changed, turned and taken out, each one step', () => {
    const a = flat(),
        t = tool(a),
        gates = () => a.walls[0].gates ?? [],
        press = id => document.getElementById(id).onclick();
    applyCommand(a, { type: 'wall', wall: straight() });
    press('drawGateIron');
    t.click(10, 5);
    assert.equal(gates().length, 0, 'no wall was open: the click opened it');
    press('drawGateIron');
    t.click(12, 5.1);
    assert.deepEqual(gates(), [{ id: 1, kind: 'iron', at: 0.35 }]);
    t.drag([12, 5], [14, 6]);
    assert.equal(gates()[0].at, 0.45);
    assert.deepEqual(a.walls[0].points, straight().points, 'the wall stays');
    // As far as there is room for it.
    t.drag([14, 5], [24.9, 5]);
    assert.ok(gates()[0].at > 0.85 && gates()[0].at < 0.87, `${gates()[0].at}`);
    a.undo();
    wallTool.follow(a);
    press('drawGateField');
    assert.equal(gates()[0].kind, 'field');
    press('drawGateFlip');
    assert.equal(gates()[0].flip, true);
    // A second one, then the wall's far end bent: both stay where they are.
    t.key('Escape');
    assert.equal(wallTool.isOpen(), true, 'Escape leaves the gate, not the wall');
    press('drawGateGap');
    t.click(8, 5);
    assert.deepEqual([gates()[1].id, gates()[1].kind, gates()[1].at], [2, 'gap', 0.15]);
    t.drag([25, 5], [35, 5]);
    assert.ok(Math.abs(gates()[1].at * 30 - 3) < 0.01 && Math.abs(gates()[0].at * 30 - 9) < 0.01, JSON.stringify(gates()));
    t.click(8, 5);
    t.key('Delete');
    assert.deepEqual(
        gates().map(g => g.id),
        [1],
    );
    assert.equal(a.walls.length, 1);
    t.key('Delete');
    assert.equal(a.walls.length, 0);
});

test('a gate put on a slope says how far it hangs off it', () => {
    const a = flat(),
        t = tool(a),
        said = () => document.getElementById('statusMsg').textContent;
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + 0.2 * i * 0.625;
    applyCommand(a, { type: 'wall', wall: straight() });
    t.click(15, 5);
    document.getElementById('drawGateField').onclick();
    t.click(15, 5);
    assert.match(said(), /Gate 1 hangs level, 4\d cm off this slope/);
});
