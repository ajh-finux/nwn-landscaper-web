// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Falling water as the view shows it (falls.js, the engine's generator/falls.rs ported): found where a pond spills over a
// cliff into lower water, none over a bank or onto water as high, drawn along a waterfall's lip down to the ground or its
// height, and the view's strips.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { fallColumns, fallStrips, FLOW_ACROSS, march, MIN_DROP, ROWS, sheetColumns } = await import('../js/falls.js');

const S = 0.625;
/** A plateau at 8 m west of x = 20 with a pond in a notch (floor 7, a sill at x = 20), a cliff, and ground at 1 m east with a
 *  pool (floor 0.3) under it; the pond's water at `upper`, the pool's at 0.8. */
const cliffArea = (upper = 7.5) => {
    const a = Area.create('fl', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const x = i * S,
                y = j * S,
                inY = y >= 15 && y <= 25;
            a.heights[j * a.nx + i] =
                x < 20 ? (inY && x >= 10 ? 7 : 8) : x < 20.5 ? (inY ? 7.52 : 8) : inY && x >= 21.25 && x <= 30 ? 0.3 : 1;
        }
    a.water = [
        { i: Math.round(14 / S), j: Math.round(20 / S), level: upper, id: 1 },
        { i: Math.round(25 / S), j: Math.round(20 / S), level: 0.8, id: 2 },
    ];
    a.floodWater();
    a.undoStack = [];
    return a;
};

test('a pond spilling over a cliff into a pool below falls: a column a sample along its lip, from its level to the pool', () => {
    const a = cliffArea();
    const cols = fallColumns(a);
    assert.ok(cols.length >= 15, `${cols.length} columns`);
    for (const c of cols) {
        assert.deepEqual(c.dir, [1, 0]);
        assert.equal(c.wet, true);
        assert.equal(c.foot[2], Math.fround(0.8));
        assert.equal(c.points.length, ROWS);
        assert.ok(Math.abs(c.points[0][2] - 7.47) < 1e-4, 'starts a little under the upper water');
        // It falls, never back up (but onto its lip), and stays off the rock.
        for (let r = 1; r < ROWS; r++) assert.ok(c.points[r][2] <= c.points[r - 1][2] + 1e-4 || c.points[r][2] <= 7.55 + 1e-4);
        for (const p of c.points) if (p[0] > 20) assert.ok(p[2] >= a.heightAt(p[0], p[1]) - 1e-3, `in the rock at ${p}`);
    }
    // The view's sheet: each column from halfway to its neighbours, or to a half-sample edge at each side of the fall, then a
    // fringe fading out.
    const { pos, v, edge, uv } = fallStrips(cols, a.sizeY);
    assert.equal(pos.length, (cols.length + 2) * (ROWS - 1) * 18);
    assert.equal(v.length * 3, pos.length);
    assert.equal(edge.length, v.length);
    assert.equal(edge.filter(e => e === 1).length, 2 * (ROWS - 1) * 3, 'the fringes fade out at their outer edges');
    assert.equal(uv.length * 3, pos.length * 2);
    // The texture as the game has it: across, metres along the lip a repeat every FLOW_ACROSS; one coordinate at each
    // corner the sheets share; down, running on as it falls.
    const at = new Map();
    for (let k = 0; k < v.length; k++) {
        const p = pos
                .slice(k * 3, k * 3 + 3)
                .map(c => Math.round(c * 1000))
                .join(),
            t = [uv[k * 2], uv[k * 2 + 1]];
        if (at.has(p)) assert.ok(Math.hypot(at.get(p)[0] - t[0], at.get(p)[1] - t[1]) < 1e-4, `${at.get(p)} and ${t} at ${p}`);
        else at.set(p, t);
        // (a fall east: the lip runs north, u its y over the repeat; z in the view is sizeY - y; an open side wavers up to
        // 1.45 m off its own)
        assert.ok(Math.abs(t[0] - (a.sizeY - pos[k * 3 + 2]) / FLOW_ACROSS) < 1.5 / FLOW_ACROSS);
    }
    assert.ok(uv[uv.length - 1] < uv[1] - 1, 'further down the texture at the foot');
});

test("a fall from a deep pool starts at its lip, not on the bed rising to it: the sheet lies under the pool's water up to there", () => {
    // (the engine's a_fall_from_a_deep_pool_starts_at_its_lip_not_on_the_bed_rising_to_it)
    const ground = x => (x < 0 ? 6 : x < 0.6 ? 6 + (1.52 * x) / 0.6 : x < 1.2 ? 7.52 : 0.3),
        t = { ground, water: x => (x < 0.3 ? 7.5 : x > 1.5 ? 0.8 : null) },
        c = march(t, [0, 0], [1, 0], 7.5);
    assert.equal(c.wet, true);
    for (const [x, , z] of c.points) {
        if (x < 0.55) assert.ok(Math.abs(z - 7.47) < 0.011, `under the pool's water at ${x}: ${z}`);
        else if (x > 0.65 && x < 1.1) assert.ok(z > ground(x) + 0.02, `over its lip at ${x}: ${z}`);
    }
});

/** An area `n` samples a side with heights `h` and water `w` (NaN: dry). */
const madeArea = (n, h, w) => {
    const a = Area.create('fl', (n - 1) / 16, 'flat', 5);
    a.heights.set(h);
    a.surfaceLevel = Float32Array.from(w);
    a.water = [{ i: 0, j: 0, level: 0, id: 1 }];
    return a;
};
test("a narrow channel's fall never folds back over itself", () => {
    const fx = JSON.parse(readFileSync(new URL('./fixtures/falls/channel.json', import.meta.url), 'utf8')),
        a = madeArea(
            fx.nx,
            fx.heights,
            fx.water.map(v => v ?? Number.NaN),
        ),
        cols = sheetColumns(a),
        { pos } = fallStrips(cols, a.sizeY),
        [dx, dy] = cols[0].dir,
        sides = [];
    assert.ok(cols.every(c => c.dir[0] * dx + c.dir[1] * dy > 0.99));
    // (every triangle faces the way the water falls, or up where it lies level: one turned round is a fold, drawn twice as pale)
    for (let k = 0; k < pos.length; k += 9) {
        const [p, q, r] = [0, 3, 6].map(o => [pos[k + o], a.sizeY - pos[k + o + 2], pos[k + o + 1]]),
            [u, v] = [q, r].map(b => b.map((c, i) => c - p[i])),
            out = (u[1] * v[2] - u[2] * v[1]) * dx + (u[2] * v[0] - u[0] * v[2]) * dy,
            up = u[0] * v[1] - u[1] * v[0];
        sides.push([out + up, p]);
    }
    const way = Math.sign(sides.reduce((n, [s]) => n + s, 0));
    for (const [s, p] of sides) assert.ok(s * way > -1e-4, `folded at ${p}: ${s}`);
});

/** The view's sheets' corners as [x, y, z] in the area. */
const cornersOf = (a, cols) => {
    const { pos } = fallStrips(cols, a.sizeY);
    return Array.from({ length: pos.length / 3 }, (_, k) => [pos[k * 3], a.sizeY - pos[k * 3 + 2], pos[k * 3 + 1]]);
};

test("a narrow channel's fall keeps inside it all the way down", () => {
    // (the engine's a_narrow_channels_fall_keeps_inside_it_all_the_way_down)
    const fx = JSON.parse(readFileSync(new URL('./fixtures/falls/channel.json', import.meta.url), 'utf8')),
        a = madeArea(
            fx.nx,
            fx.heights,
            fx.water.map(v => v ?? Number.NaN),
        ),
        drawn = cornersOf(a, sheetColumns(a)).filter(([, y, z]) => y > 9 && y < 13.4 && z > 6.6);
    assert.ok(drawn.length > 0);
    for (const p of drawn) assert.ok(p[0] > 13.9 && p[0] < 17.4, `out over the rock beside its channel at ${p}`);
});

test('a lake spills no wider than its lip, none of it slantwise from its ends', () => {
    // (the engine's a_lake_spills_no_wider_than_its_lip_and_fades_out_at_its_sides)
    const n = 65,
        h = [],
        w = [];
    for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
            const x = i * S,
                y = j * S,
                lip = 8.82 + Math.max(0, Math.abs(x - 15) - 4) * 0.35;
            let g = Math.min(9, Math.max(7.2, lip - Math.max(0, y - 21.4) * 1.3));
            if (y < 16.9) g = 2;
            else if (y < 20.3) g = 2 + (y - 16.9) * 2;
            else if (Math.abs(x - 15) > 9.5 || y > 35) g = 9;
            h.push(g);
            w.push(g < 8.8 && y > 20.3 ? 8.8 : g < 2.8 ? 2.8 : Number.NaN);
        }
    const a = madeArea(n, h, w),
        cols = sheetColumns(a);
    assert.ok(cols.length > 8);
    for (const c of cols) assert.deepEqual([c.dir[0] + 0, c.dir[1]], [0, -1], `slantwise from ${c.start}`);
    const xs = cornersOf(a, cols)
        .filter(([, y]) => y > 20.4)
        .map(p => p[0]);
    assert.ok(Math.min(...xs) > 10.7 && Math.max(...xs) < 19.3, `over the lip from ${Math.min(...xs)} to ${Math.max(...xs)}`);
    assert.ok(Math.min(...xs) < 11.3 && Math.max(...xs) > 18.7, `short of its ends: ${Math.min(...xs)} to ${Math.max(...xs)}`);
});

test('no fall over a bank, onto water as high, or where the drop is short', () => {
    // The pond under its sill (a sample wide, 7.52 m): held back by a sill over 10 cm higher, every column alike; one lower
    // spills.
    assert.equal(fallColumns(cliffArea(7.3)).length, 0);
    assert.equal(fallColumns(cliffArea(7.41)).length, 0);
    assert.ok(fallColumns(cliffArea(7.45)).length >= 15);
    // A drop of less than MIN_DROP: a step, not a fall.
    const a = cliffArea();
    a.water[1].level = 7.5 - MIN_DROP + 0.2;
    for (let k = 0; k < a.heights.length; k++) if (a.heights[k] === 0.3) a.heights[k] = 6.4;
    a.floodWater();
    assert.equal(fallColumns(a).length, 0);
});

test('a drawn waterfall falls from its lip to the lower side, down to level ground or its height', () => {
    const a = cliffArea();
    a.water = [];
    a.floodWater();
    const lip = {
        anchors: [
            { x: 19.9, y: 30 },
            { x: 19.9, y: 33 },
        ],
    };
    applyCommand(a, { type: 'curve', featureKind: 'waterfall', ...lip });
    let cols = fallColumns(a);
    assert.equal(cols.length, 5);
    for (const c of cols) {
        assert.ok(c.dir[0] > 0.99, 'to the lower side, east');
        assert.equal(c.wet, false);
        assert.ok(Math.abs(c.foot[2] - 1) < 0.01, `lands on the ground: ${c.foot[2]}`);
    }
    applyCommand(a, { type: 'curve', featureKind: 'waterfall', id: 1, height: 3, ...lip });
    cols = fallColumns(a);
    assert.ok(
        cols.every(c => Math.abs(c.foot[2] - (8.04 - 3)) < 1e-3),
        `stops at its height: ${cols[0].foot}`,
    );
});

test('a stream stepping down at a cliff (a section at its own level) falls there', () => {
    const a = Area.create('fs', 4, 'flat', 5);
    a.created = 'test';
    const cliff = x => (x < 20 ? 10 : x < 22 ? 10 - 3.5 * (x - 20) : 3);
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = cliff(i * S) + 0.5 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 20, y: 20, section: { level: 2.5 } },
            { x: 35, y: 20 },
        ],
        width: 3,
        depth: 1,
        level: 9.5,
    });
    const cols = fallColumns(a);
    assert.ok(cols.length >= 2, `${cols.length} columns`);
    for (const c of cols) {
        assert.deepEqual(c.dir, [1, 0]);
        assert.equal(c.foot[2], Math.fround(2.5));
    }
});

test('a stream stepping down where its upper water runs in a cut falls there: no dry strip at its lip stands over that water', () => {
    // (the ground past the section's point stands over the upper water a while before the cliff, as at a forest's step)
    const a = Area.create('fs', 4, 'flat', 5);
    a.created = 'test';
    const cliff = x => (x < 20 ? 10 : x < 22 ? 10.5 : x < 24 ? 10.5 - 3.75 * (x - 22) : 3);
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = cliff(i * S) + 0.1 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 20, y: 20, section: { level: 2.5 } },
            { x: 35, y: 20 },
        ],
        width: 3,
        depth: 0.6,
        level: 9.5,
    });
    const j = Math.round(20 / S);
    for (let i = Math.round(20 / S); i <= Math.round(23 / S); i++)
        assert.ok(a.heights[j * a.nx + i] <= Math.fround(9.5) + 0.02 + 1e-6, `bed ${a.heights[j * a.nx + i]} at x ${i * S}`);
    const cols = fallColumns(a);
    assert.ok(cols.length >= 2, `${cols.length} columns`);
    for (const c of cols) {
        assert.deepEqual(c.dir, [1, 0]);
        assert.equal(c.foot[2], Math.fround(2.5));
    }
});

/** A stream from (5, 20) at level 9.5, 3 wide and 0.6 deep, over ground `h(x)` rising 0.1 a metre from y = 20, with `sections`. */
const steppedStream = (tiles, h, sections, end) => {
    const a = Area.create('fs', tiles, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = h(i * S) + 0.1 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [{ x: 5, y: 20 }, ...sections.map(([x, level]) => ({ x, y: 20, section: { level } })), { x: end, y: 20 }],
        width: 3,
        depth: 0.6,
        level: 9.5,
    });
    return a;
};
const bedAt = (a, x) => a.heights[Math.round(20 / S) * a.nx + Math.round(x / S)];

test("a ridge on a stream's lower part, past its step's face, keeps the bed it cuts as any stream's, not one at the water above", () => {
    // (the land below the cliff at the lower water's banks or over them, the ridge far down or close below the cliff)
    for (const [land, from, to] of [
        [3, 50, 56],
        [4, 50, 56],
        [5, 50, 56],
        [4, 28, 34],
    ]) {
        const cliff = x => (x < 20 ? 10 : x < 22 ? 10.5 : x < 24 ? 10.5 - ((7.5 - land) / 2) * (x - 22) : x >= from && x <= to ? 16 : land);
        const a = steppedStream(8, cliff, [[20, 2.5]], 70),
            mid = (from + to) / 2;
        assert.ok(bedAt(a, mid) > 15, `land at ${land}: bed ${bedAt(a, mid)} on the ridge at ${mid}`);
        assert.ok(bedAt(a, 21) <= Math.fround(9.5) + 0.02 + 1e-6, `land at ${land}: bed ${bedAt(a, 21)} at the lip`);
        // (over the lower water's banks the land keeps that section a dry groove, as on any stream: no water to fall into)
        if (land === 3)
            assert.ok(
                fallColumns(a).some(c => c.foot[2] === Math.fround(2.5)),
                'a fall',
            );
    }
});

test('a stream drawn from its low end, stepping up at a cliff, pours over the step from its upper water as one drawn down it does', () => {
    const cliff = x => (x < 20 ? 10 : x < 22 ? 10.5 : x < 24 ? 10.5 - 3.75 * (x - 22) : 3);
    const a = Area.create('fs', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = cliff(i * S) + 0.1 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 35, y: 20 },
            { x: 20, y: 20, section: { level: 9.5 } },
            { x: 5, y: 20 },
        ],
        width: 3,
        depth: 0.6,
        level: 2.5,
    });
    for (let x = 20; x <= 22; x += S) assert.ok(bedAt(a, x) <= Math.fround(9.5) + 0.02 + 1e-6, `bed ${bedAt(a, x)} at x ${x}`);
    const cols = fallColumns(a);
    assert.ok(cols.length >= 2, `${cols.length} columns`);
    for (const c of cols) assert.equal(c.foot[2], Math.fround(2.5));
});

test('a stream drawn from its low end lays the same ground and water as one drawn down it, a cliff starting at its step or past it', () => {
    // (on the canyon, the cliff starts right at the section's point: the sample there is the step's lower side either way)
    for (const [name, h] of [
        ['canyon', x => (x < 20 ? 10 : x < 22 ? 10 - 3.5 * (x - 20) : 3)],
        ['strip', x => (x < 20 ? 10 : x < 22 ? 10.5 : x < 24 ? 10.5 - 3.75 * (x - 22) : 3)],
    ])
        for (const depth of [1, 0.6]) {
            const laid = (anchors, level) => {
                const a = Area.create('fs', 4, 'flat', 5);
                a.created = 'test';
                for (let j = 0; j < a.ny; j++)
                    for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = h(i * S) + 0.5 * Math.abs(j * S - 20);
                a.floodWater();
                applyCommand(a, { type: 'curve', featureKind: 'stream', anchors, width: 3, depth, level });
                return JSON.stringify([Array.from(a.heights), Array.from(a.surfaceLevel)]);
            };
            const down = laid(
                    [
                        { x: 5, y: 20 },
                        { x: 20, y: 20, section: { level: 2.5 } },
                        { x: 35, y: 20 },
                    ],
                    9.5,
                ),
                up = laid(
                    [
                        { x: 35, y: 20 },
                        { x: 20, y: 20, section: { level: 9.5 } },
                        { x: 5, y: 20 },
                    ],
                    2.5,
                );
            assert.equal(up, down, `${name}, ${depth} m deep`);
        }
});

test('a stream stepping down twice close together pours over each step: no dry strip at either lip', () => {
    // (the upper step's face runs on past halfway to the lower step)
    const ground = x =>
        x < 20 ? 10 : x < 24 ? 10.5 : x < 25 ? 10.5 - 4 * (x - 24) : x < 26 ? 6.5 : x < 28 ? 7 : x < 29 ? 7 - 4 * (x - 28) : 3;
    const a = steppedStream(
        4,
        ground,
        [
            [20, 6],
            [26, 2.5],
        ],
        35,
    );
    for (let x = 20; x <= 24; x += S) assert.ok(bedAt(a, x) <= Math.fround(9.5) + 0.02 + 1e-6, `bed ${bedAt(a, x)} at x ${x}`);
    for (let x = 26; x <= 28; x += S) assert.ok(bedAt(a, x) <= Math.fround(6) + 0.02 + 1e-6, `bed ${bedAt(a, x)} at x ${x}`);
    const feet = new Set(fallColumns(a).map(c => c.foot[2]));
    assert.ok(feet.has(Math.fround(6)) && feet.has(Math.fround(2.5)), `falls onto ${[...feet]}`);
});

test('the view draws no fall over a dry hump past a step, standing over the water above, but one over a hump at that water', () => {
    // (level past the step, a dip, a hump, then the cliff: the dip stops the stream's run, so the hump stays above the water)
    const ground = hump => x => (x < 20 ? 10 : x < 22.8 ? 10.5 : x < 23.5 ? 9 : x < 25 ? hump : x < 27 ? hump - 3.75 * (x - 25) : 3);
    const a = steppedStream(4, ground(10.5), [[20, 2.5]], 35);
    assert.ok(bedAt(a, 24.375) > 9.5 + 0.1, `the hump at ${bedAt(a, 24.375)}`);
    const over = sheetColumns(a).filter(c => c.points.some(p => p[0] > 23.6 && p[0] < 24.9));
    assert.equal(over.length, 0, `${over.length} columns across the hump`);
    // (as high as the water there: it runs over it, and falls)
    const level = steppedStream(4, ground(9.5), [[20, 2.5]], 35);
    assert.ok(
        sheetColumns(level).some(c => c.wet && c.points.some(p => p[0] > 23.6 && p[0] < 24.9)),
        'no fall over a hump at the water',
    );
});

test('over a diagonal lip the view draws one sheet falling straight off it, not panes along the grid crossing at each step', () => {
    // A pond on a plateau south-west of the line x + y = 30, its edge a staircase of samples; a pool under the cliff.
    const a = Area.create('fd', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const d = i * S + j * S,
                inside = Math.abs(i * S - j * S) < 12;
            a.heights[j * a.nx + i] = d < 30 ? (inside && d > 14 ? 7 : 8) : d < 30.7 ? (inside ? 7.52 : 8) : inside && d > 31.5 ? 0.3 : 1;
        }
    a.water = [
        { i: Math.round(11 / S), j: Math.round(11 / S), level: 7.5, id: 1 },
        { i: Math.round(18 / S), j: Math.round(18 / S), level: 0.8, id: 2 },
    ];
    a.floodWater();
    const found = fallColumns(a),
        cols = sheetColumns(a, found);
    assert.ok(found.length > 20, `${found.length} found`);
    assert.ok(cols.length < found.length * 0.75, `${cols.length} of ${found.length}: one a sample`);
    const diagonal = cols.filter(c => Math.abs(c.dir[0] - Math.SQRT1_2) < 0.05 && Math.abs(c.dir[1] - Math.SQRT1_2) < 0.05);
    assert.ok(diagonal.length > cols.length * 0.6, `${diagonal.length} of ${cols.length} fall straight off the lip`);
    // One sheet: its two ends fade out, not every step's pane.
    const { edge } = fallStrips(cols, a.sizeY);
    assert.ok(edge.filter(e => e === 1).length <= 4 * (ROWS - 1) * 3, `${edge.filter(e => e === 1).length / ((ROWS - 1) * 3)} open sides`);
});

test('a fall beside a higher bank stays under its water, not lifted up the bank', () => {
    // (a pool at 7.2 m west of x = 9.5, a sill to 10.5, a cliff to 12.5 down to a pool at 0.7 m, and a wall to 12 m along its
    // north side within its width: the sheet once climbed it, metres over the pool it fell from)
    const cliff = x => (x < 9.5 ? 6.6 : x < 10.5 ? 7.22 : x < 12.5 ? 7.22 - ((x - 10.5) / 2) * 7.22 : 0),
        t = {
            ground: (x, y) => (y > 0.6 && x >= 9 && x < 14 ? 12 : cliff(x)),
            water: x => (x < 9.5 ? 7.2 : x >= 12.5 ? 0.7 : null),
        },
        c = march(t, [9.4, 0], [1, 0], 7.2);
    assert.ok(c?.wet, 'a fall');
    const top = Math.max(...c.points.map(p => p[2]));
    assert.ok(top <= 7.2 + 0.12 + 0.1 + 1e-4, `up to ${top}`);
});

test('low banks beside a narrow stream’s brink don’t lift its water', () => {
    // (the same pool and cliff, its sill at 7.22 between banks 8 cm over the water: it stood 20 cm over the stream)
    const cliff = x => (x < 9.5 ? 6.6 : x < 10.5 ? 7.22 : x < 12.5 ? 7.22 - ((x - 10.5) / 2) * 7.22 : 0),
        t = {
            ground: (x, y) => (Math.abs(y) > 0.4 && x >= 8 && x < 11.5 ? 7.28 : cliff(x)),
            water: x => (x < 9.5 ? 7.2 : x >= 12.5 ? 0.7 : null),
        },
        c = march(t, [9.4, 0], [1, 0], 7.2);
    assert.ok(c?.wet, 'a fall');
    const top = Math.max(...c.points.map(p => p[2]));
    assert.ok(top <= 7.22 + 0.03 + 1e-4, `up to ${top}`);
});
