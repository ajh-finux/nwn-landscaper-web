// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Dry-stone walls (walls.js, walltool.js, commands.js `wall` and `wallRemove`): built, changed and taken away as one undo step
// each, saved as the engine reads them, asked for on the ground as it is, and drawn and reshaped with the pointer.

import './browser.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const {
    WALL_SETS,
    WALL_STYLES,
    wallMaterial,
    checkWall,
    gateAt,
    joinAt,
    nearestOnWall,
    wallAt,
    withGate,
    wallLength,
    wallLine,
    wallProfile,
    wallQuery,
    wallRecord,
    wallRuns,
} = await import('../js/walls.js');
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

test('wear and moss are kept and asked for, and none is left out of the save', () => {
    const old = wallRecord({ ...wall, wear: 0.3, moss: 1 });
    assert.deepEqual([old.wear, old.moss], [0.3, 1]);
    const bare = wallRecord({ ...wall, wear: 0, moss: 0 });
    assert.equal('wear' in bare || 'moss' in bare, false);
    const a = Area.create('w', 4, 'flat', 5);
    const asked = JSON.parse(new URL(wallQuery(a, old), 'http://x').searchParams.get('w'));
    assert.deepEqual([asked.wear, asked.moss], [0.3, 1]);
});

test('soil and weeds are kept for every style and asked for, and none is left out of the save', () => {
    const a = Area.create('w', 4, 'flat', 5);
    for (const style of WALL_STYLES) {
        const w = wallRecord({ ...wall, style, soil: 0.4, weeds: 0.25 });
        assert.deepEqual([w.soil, w.weeds], [0.4, 0.25]);
        const asked = JSON.parse(new URL(wallQuery(a, w), 'http://x').searchParams.get('w'));
        assert.deepEqual([asked.soil, asked.weeds], [0.4, 0.25]);
    }
    // (ivy climbs all but hedges)
    for (const style of WALL_STYLES)
        assert.equal(wallRecord({ ...wall, style, ivy: 0.5 }).ivy, ['hedge', 'deadhedge'].includes(style) ? undefined : 0.5);
    checkWall({ ...wall, style: 'iron', height: 2.5 });
    assert.throws(() => checkWall({ ...wall, ivy: 2 }), /ivy is 0 to 1/);
    // (only iron stands on a low wall, which may be mossy and leaves room for the fence)
    for (const style of WALL_STYLES) assert.equal(wallRecord({ ...wall, style, base: true }).base, style === 'iron' ? true : undefined);
    assert.equal(wallRecord({ ...wall, style: 'iron', base: true, moss: 0.5 }).moss, 0.5);
    checkWall({ ...wall, style: 'iron', base: true, height: 1 });
    assert.throws(() => checkWall({ ...wall, style: 'iron', base: true, height: 0.9 }), /on a low wall is 1 to 2.5 m high/);
    const bare = wallRecord({ ...wall, soil: 0, weeds: 0 });
    assert.equal('soil' in bare || 'weeds' in bare, false);
});

test('textures and brightness are kept and asked for, a wall with neither is as before, and every ready-made set can be saved', () => {
    const a = Area.create('w', 4, 'flat', 5);
    for (const style of WALL_STYLES)
        for (const [name, textures] of WALL_SETS[wallMaterial(style)]) {
            const w = wallRecord({ ...wall, style, textures, brightness: 0.7 });
            checkWall(w);
            const asked = JSON.parse(new URL(wallQuery(a, w), 'http://x').searchParams.get('w'));
            assert.deepEqual([asked.textures, asked.brightness], [textures, 0.7], name);
        }
    const bare = wallRecord({ ...wall, textures: [], brightness: 1 });
    assert.equal('textures' in bare || 'brightness' in bare, false);
});

test('a wall’s runs are what is between its gates', () => {
    const line = {
        ...wall,
        points: [
            [5, 5],
            [25, 5],
        ],
        closed: undefined,
        corners: undefined,
    };
    const ends = w =>
        wallRuns(w).map(({ path, closed }) =>
            [path[0], path.at(-1), closed].flat().map(v => (v === false ? v : Math.round(v * 100) / 100)),
        );
    assert.deepEqual(ends(line), [[5, 5, 25, 5, false]]);
    assert.deepEqual(ends({ ...line, gates: [{ id: 1, kind: 'gap', at: 0.5 }] }), [
        [5, 5, 14, 5, false],
        [16, 5, 25, 5, false],
    ]);
    // A ring's one gate leaves one run, on round past where it closes.
    const ring = {
        ...line,
        points: [
            [5, 5],
            [15, 5],
            [15, 15],
            [5, 15],
        ],
        closed: true,
        corners: [0, 1, 2, 3],
    };
    assert.equal(wallRuns(ring)[0].closed, true);
    const [run, more] = wallRuns({ ...ring, gates: [{ id: 1, kind: 'gap', at: 0.125 }] });
    assert.equal(more, undefined);
    const long = run.path.reduce((sum, p, k) => (k ? sum + Math.hypot(p[0] - run.path[k - 1][0], p[1] - run.path[k - 1][1]) : 0), 0);
    assert.ok(Math.abs(long - 38) < 0.01, `${long}`);
});

test('a fence keeps its moss, a clipped hedge has none, and the engine is asked for each by its style', () => {
    const a = Area.create('w', 4, 'flat', 5);
    for (const style of ['rail', 'picket', 'wattle', 'zigzag', 'buck', 'iron', 'palisade', 'hedge', 'deadhedge']) {
        const w = wallRecord({ ...wall, style, cap: 'pointed', wear: 0.5, moss: 0.5 });
        assert.deepEqual([w.style, w.cap, w.wear, w.moss], [style, undefined, 0.5, ['hedge', 'iron'].includes(style) ? undefined : 0.5]);
        assert.equal(JSON.parse(new URL(wallQuery(a, w), 'http://x').searchParams.get('w')).style, style);
    }
});

test('what the engine can’t build is refused, saying why', () => {
    const no = (more, why) => assert.throws(() => checkWall({ ...wall, ...more }), why);
    no({ points: [[5, 5]] }, /2 to 64 points/);
    no({ points: wall.points.slice(0, 2), closed: true }, /3 to 64/);
    no({ height: 2 }, /0.6 to 1.8 m high/);
    no({ style: 'brick' }, /coursed, rough, rail, picket, wattle, zigzag, buck, iron, palisade, hedge, deadhedge/);
    no({ style: 'rail', height: 2 }, /a fence is 0.6 to 1.8 m high/);
    no({ style: 'hedge', height: 2.6 }, /a hedge is 0.6 to 2.5 m high/);
    checkWall({ ...wall, style: 'hedge', height: 2.5 });
    no({ style: 'palisade', height: 3.1 }, /a fence is 0.6 to 3 m high/);
    checkWall({ ...wall, style: 'palisade', height: 3 });
    no({ cap: 'flat' }, /broad or pointed/);
    no({ seed: 1.5 }, /whole number/);
    no({ wear: 1.2 }, /wear is 0 to 1/);
    no({ moss: -0.1 }, /moss is 0 to 1/);
    no({ soil: 2 }, /soil is 0 to 1/);
    no({ weeds: '1' }, /weeds is 0 to 1/);
    no({ textures: 'rock' }, /up to 3 names/);
    no({ textures: ['a', 'b', 'c', 'd'] }, /up to 3 names/);
    no({ textures: ['../rock'] }, /up to 16 letters/);
    no({ brightness: 2 }, /brightness is 0.4 to 1.6/);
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
        ['drawWallTextures', ''],
        ['drawWallBrightness', '100'],
    ])
        document.getElementById(id).value = value;
    document.getElementById('drawWallClosed').checked = false;
    document.getElementById('drawWallCorners').checked = false;
    let spots = null;
    const view = {
        screenAt: (x, y) => ({ x: x * 20, y: 1000 - y * 20 }),
        updateWalls: async () => {},
        setSpots: o => {
            spots = o;
        },
    };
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
        spots: () => spots,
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
    assert.throws(() => checkWall(straight([{ ...gate, kind: 'door' }])), /field, garden, iron, stockade, gap/);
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

test("a gate chosen lights where it goes on the open wall, red where it can't, and the pointer says so", () => {
    const a = flat(),
        t = tool(a),
        over = (x, y) => {
            const look = wallTool.cursor({ x, y }, { clientX: x * 20, clientY: 1000 - y * 20 });
            return [look, t.spots()];
        };
    applyCommand(a, { type: 'wall', wall: straight() });
    assert.equal(over(15, 5)[0], 'pointer', 'a wall to open');
    assert.equal(over(15, 12)[0], 'crosshair');
    t.click(15, 5);
    assert.deepEqual(over(15, 5), ['move', null]);
    assert.equal(over(...a.walls[0].points[0])[0], 'grab');
    document.getElementById('drawGateField').onclick();
    const [look, spots] = over(15, 5);
    assert.equal(look, 'pointer');
    assert.ok(!spots.bad && Math.abs((spots.at.ends[0][0] + spots.at.ends[1][0]) / 2 - 15) < 0.1);
    assert.deepEqual(over(15, 9), ['default', null]);
    t.click(15, 5);
    assert.equal(t.spots(), null, 'gone once it is placed');
    // (a wall too short for a field gate)
    t.key('Escape');
    t.key('Escape');
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...straight(),
            points: [
                [5, 15],
                [9, 15],
            ],
        },
    });
    t.click(7, 15);
    document.getElementById('drawGateField').onclick();
    assert.equal(over(7, 15)[0], 'not-allowed');
    assert.equal(t.spots().bad, true);
    t.key('Escape');
    assert.equal(t.spots(), null);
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
    press('drawGateStockade');
    assert.equal(gates()[0].kind, 'stockade');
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

test('a gate put on a slope too steep for it says how far it is off the ground', () => {
    const a = flat(),
        t = tool(a),
        said = () => document.getElementById('statusMsg').textContent;
    const slope = by => {
        for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + by * i * 0.625;
    };
    slope(0.2);
    applyCommand(a, { type: 'wall', wall: straight() });
    t.click(15, 5);
    document.getElementById('drawGateField').onclick();
    t.click(15, 5);
    assert.doesNotMatch(said(), /off the ground/, 'it follows a gentle one');
    t.key('Delete');
    slope(0.6);
    document.getElementById('drawGateField').onclick();
    t.click(15, 5);
    assert.match(said(), /Gate 1 is 5\d cm off the ground at one end/);
});

/** A garden 10 m by 8, square at its four corners. */
const garden = {
    ...wall,
    points: [
        [5, 5],
        [15, 5],
        [15, 13],
        [5, 13],
    ],
    closed: true,
    corners: [0, 1, 2, 3],
};
const elbow = (points, corners = [1]) => ({ ...wall, points, corners });

test('a wall turns at once at its corners, and is as long as its straight sides', () => {
    checkWall(garden);
    assert.ok(Math.abs(wallLength(garden) - 36) < 1e-9);
    const line = wallLine(garden.points, true, [1, 2]);
    assert.deepEqual([line[0], line.at(-1)], [garden.points[0], garden.points[0]], 'gates are measured from its first point');
    assert.ok(
        line.every(p => p[0] <= 15 + 1e-9),
        'no bulge between two corners',
    );
    const why = (w, re) => assert.throws(() => checkWall(w), re);
    why(
        elbow(
            [
                [5, 5],
                [15, 5],
                [15, 15],
            ],
            [0],
        ),
        /not of its ends/,
    );
    why(
        elbow(
            [
                [5, 5],
                [15, 5],
                [15, 15],
            ],
            [1, 1],
        ),
        /in order/,
    );
    why(
        elbow([
            [5, 5],
            [15, 5],
            [8, 7],
        ]),
        /too sharp/,
    );
    why(
        elbow(
            [
                [5, 5],
                [15, 5],
                [15, 6],
                [22, 6],
            ],
            [1, 2],
        ),
        /too near/,
    );
    why({ ...garden, gates: [{ id: 1, kind: 'gap', at: 1.9 / 36 }] }, /too near a corner/);
    assert.ok(withGate(garden, { id: 1, kind: 'gap', at: 0 }).gates[0].at * 36 > 2, 'slid clear of the corner');
    // Told as finely as the engine tells it: a bend of 0.35 m between corners, 0.39 m on the drawn line.
    const bent = [
        [43.5, 38.46],
        [41.516, 43.715],
        [37.159, 38.561],
        [39.888, 36.204],
    ];
    why({ ...wall, points: bent, closed: true, corners: [0, 2] }, /too tight/);
    // The bend a curve is refused is a corner's to make.
    const tight = [
        [5, 5],
        [10, 5],
        [10, 6.6],
    ];
    checkWall(elbow(tight));
    const a = flat();
    applyCommand(a, { type: 'wall', wall: garden });
    assert.deepEqual(Area.fromJSON(JSON.parse(json(a))).walls, a.walls);
    assert.deepEqual(JSON.parse(decodeURIComponent(wallQuery(a, a.walls[0]).split('w=')[1])).corners, [0, 1, 2, 3]);
});

test('an end put by another wall goes onto it, clear of its ends and gates', () => {
    const list = [{ id: 1, ...straight([{ id: 1, kind: 'field', at: 0.5 }]) }];
    assert.deepEqual(joinAt(list, { x: 9, y: 5.7 }), { id: 1, x: 9, y: 5 });
    assert.equal(joinAt(list, { x: 9, y: 7 }), null);
    assert.ok(Math.abs(joinAt(list, { x: 25, y: 5.2 }).x - 24.57) < 1e-9, 'flush with its end');
    assert.ok(Math.abs(joinAt(list, { x: 13, y: 5 }).x - 12.445) < 1e-9, 'beside its gate');
    assert.equal(joinAt(list, { x: 15, y: 5 }), null, 'not in its gateway');
    const ring = [{ id: 1, ...garden, gates: [{ id: 1, kind: 'gap', at: 5 / 36 }] }];
    assert.ok(Math.abs(joinAt(ring, { x: 5.2, y: 5.1 }).x - 5.2) < 1e-9, 'round where the ring closes');
});

test('a wall is sent with the walls it meets, and is asked for again when one of them changes', () => {
    const a = flat(),
        sent = k => JSON.parse(decodeURIComponent(wallQuery(a, a.walls[k]).split('w=')[1])).others;
    applyCommand(a, { type: 'wall', wall: straight() });
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...wall,
            points: [
                [15, 5],
                [15, 14],
            ],
        },
    });
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...wall,
            points: [
                [5, 20],
                [25, 20],
            ],
        },
    });
    assert.equal(sent(2), undefined);
    assert.deepEqual([sent(0).length, sent(0)[0].later, sent(1).length, 'later' in sent(1)[0]], [1, true, 1, false]);
    const before = wallQuery(a, a.walls[1]);
    applyCommand(a, { type: 'wall', wall: { ...a.walls[0], height: 1.8 } });
    assert.notEqual(wallQuery(a, a.walls[1]), before);
});

test('a wall moved or bent takes the ends joined to it along, as one step', () => {
    const a = flat();
    applyCommand(a, { type: 'wall', wall: straight() });
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...wall,
            points: [
                [15, 5],
                [15, 14],
            ],
            gates: [{ id: 1, kind: 'gap', at: 0.5 }],
        },
    });
    const was = json(a);
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...a.walls[0],
            points: [
                [6, 7],
                [26, 7],
            ],
        },
    });
    assert.deepEqual(a.walls[1].points, [
        [16, 7],
        [15, 14],
    ]);
    a.undo();
    assert.equal(json(a), was);
    // One end moved: the joined end goes to where the line runs now, its gate stays put.
    const stood = a.walls[1].gates[0].at * 9;
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...a.walls[0],
            points: [
                [5, 5],
                [25, 9],
            ],
        },
    });
    const [x, y] = a.walls[1].points[0];
    assert.ok(nearestOnWall(a.walls[0], { x, y }).distance < 0.002 && y > 6.5, `${x} ${y}`);
    const from = nearestOnWall(a.walls[1], { x: 15, y: 5 + stood }).at;
    assert.ok(Math.abs(a.walls[1].gates[0].at - from) < 0.02);
    // A wall that only stands near it stays.
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...wall,
            points: [
                [8, 12],
                [8, 20],
            ],
        },
    });
    const third = a.walls[2];
    applyCommand(a, {
        type: 'wall',
        wall: {
            ...a.walls[0],
            points: [
                [5, 6],
                [25, 9],
            ],
        },
    });
    assert.deepEqual(a.walls[2], third);
});

test('corners are made with the pointer: at every point drawn, or at the one chosen', () => {
    const a = flat(),
        t = tool(a),
        $ = id => document.getElementById(id);
    $('drawWallCorners').checked = true;
    for (const p of garden.points) t.click(...p);
    t.click(5, 5);
    assert.deepEqual([a.walls[0].closed, a.walls[0].corners], [true, [0, 1, 2, 3]]);
    t.click(15, 13);
    $('drawWallCorner').onclick();
    assert.deepEqual(a.walls[0].corners, [0, 1, 3]);
    $('drawWallCorner').onclick();
    assert.deepEqual(a.walls[0].corners, [0, 1, 2, 3], 'the point stays chosen');
    // A point taken out: those after it are numbered back.
    t.click(10, 5, { shiftKey: true });
    assert.deepEqual([a.walls[0].points.length, a.walls[0].corners], [5, [0, 1, 2, 3, 4]]);
    t.click(10, 5, { shiftKey: true });
    assert.deepEqual([a.walls[0].points.length, a.walls[0].corners], [4, [0, 1, 2, 3]]);
    t.key('Escape');
    // One corner while drawing, then a curve; the end dropped by the garden's side joins it.
    $('drawWallCorners').checked = false;
    t.click(22, 20);
    t.click(22, 25);
    $('drawWallCorner').onclick();
    t.click(10, 25);
    t.click(7, 13.5);
    t.key('Enter');
    assert.deepEqual(a.walls[1].corners, [1]);
    assert.ok(nearestOnWall(a.walls[0], { x: a.walls[1].points[3][0], y: a.walls[1].points[3][1] }).distance < 0.002);
});

test('a slider and its number are one setting, and the wall follows once the slider is let go', () => {
    const a = flat(),
        t = tool(a),
        $ = id => document.getElementById(id);
    applyCommand(a, { type: 'wall', wall: straight() });
    t.click(15, 5);
    $('drawWallWear').value = '40';
    $('drawWallWear').onchange();
    assert.equal(a.walls[0].wear, 0.4);
    assert.equal(+$('drawWallWearSlide').value, 40);
    $('drawWallWearSlide').value = '70';
    $('drawWallWearSlide').oninput();
    assert.equal(+$('drawWallWear').value, 70);
    assert.equal(a.walls[0].wear, 0.4, 'still held');
    $('drawWallWearSlide').onchange();
    assert.equal(a.walls[0].wear, 0.7);
});
