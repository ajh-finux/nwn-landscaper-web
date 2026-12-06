// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Falling water as the view shows it (falls.js, the engine's generator/falls.rs ported): found where a pond spills over a
// cliff into lower water, none over a bank or onto water as high, drawn along a waterfall's lip down to the ground or its
// height, and the view's strips.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { fallColumns, fallStrips, FLOW_ACROSS, MIN_DROP, ROWS, sheetColumns } = await import('../js/falls.js');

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
        assert.ok(Math.abs(c.points[0][2] - 7.52) < 1e-4, 'starts over the upper water');
        // It falls, never back up, and stays off the rock.
        for (let r = 1; r < ROWS; r++) assert.ok(c.points[r][2] <= c.points[r - 1][2] + 1e-4);
        for (const p of c.points) assert.ok(p[2] >= a.heightAt(p[0], p[1]) - 1e-3, `in the rock at ${p}`);
    }
    // The view's sheet: each column joined to the next, a half-sample edge at each side of the fall, then a fringe fading out.
    const { pos, v, edge, uv } = fallStrips(cols, a.sizeY);
    assert.equal(pos.length, (cols.length + 3) * (ROWS - 1) * 18);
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
