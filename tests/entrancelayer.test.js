// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An entrance's carving as the topmost layer of the ground (entrancelayer.js): the stream it is cut under stays whole and can
// still be changed, and comes back when the entrance goes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { cutSamples, plan } = await import('../js/entrance.js');

const S = 0.625;
const STREAM = {
    type: 'curve',
    featureKind: 'stream',
    anchors: [
        { x: 4, y: 20 },
        { x: 19.6, y: 20, section: { level: 7.6 } },
        { x: 36, y: 20 },
    ],
    width: 4.5,
    depth: 1,
    level: 19.5,
};
/** A cliff 12 m high facing east at x 20 to 21.5 with a stream over it. */
function stream() {
    const a = Area.create('cw', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.min(20, Math.max(8, 20 - 8 * (i * S - 20)));
    a.floodWater();
    a.undoStack = [];
    applyCommand(a, structuredClone(STREAM));
    return a;
}
const cave = (a, x = 21.8) =>
    applyCommand(a, {
        type: 'entranceAdd',
        entrance: { ...plan(a, { x, y: 20 }, Math.PI, { kind: 'waterfall', size: 'person' }).entrance, id: 1 },
    });
const redraw = (a, over = {}) => applyCommand(a, { ...structuredClone(STREAM), id: a.curves[0].id, ...over });
const ground = a => [a.heights, a.materials, a.blend, a.waterLevel].map(g => Array.from(g));
const same = (a, was, what) =>
    ground(a).forEach((g, q) => {
        const off = g.filter((v, k) => !Object.is(v, was[q][k])).length;
        assert.equal(off, 0, `${what}: ${off} samples of ${['height', 'paint', 'softness', 'water'][q]}`);
    });

test('the stream over a cave stays its own: it is drawn again, widened and put back, the cave as it was cut', () => {
    const a = stream();
    cave(a);
    const cut = ground(a);
    assert.ok(
        a.curves[0].bed.every(b => b.length === 3),
        'no bed sample is the builder’s',
    );
    redraw(a);
    same(a, cut, 'drawn again');
    redraw(a, { width: 6 });
    assert.ok(
        a.heights.some((h, k) => h !== cut[0][k]),
        'wider',
    );
    redraw(a);
    same(a, cut, 'as wide as before');
});

test('water a cave parts or dries where it starts stays wherever the ground is still under it', () => {
    const a = stream(),
        was = a.waterLevel.slice();
    cave(a);
    const lost = [...was.keys()].filter(k => was[k] > a.heights[k] && Number.isNaN(a.waterLevel[k]));
    assert.equal(lost.length, 0, `${lost.length} samples dry`);
});

test('a cave taken away gives back the ground, the paint, the water and the stream, changed since or not', () => {
    const a = stream(),
        was = ground(a);
    cave(a);
    applyCommand(a, { type: 'entranceRemove', id: 1, restore: true });
    same(a, was, 'taken away');
    redraw(a);
    same(a, was, 'drawn again');
    // The stream moved while the cave was there: what comes back is the stream as moved.
    const b = stream();
    redraw(b, { width: 6 });
    const wide = ground(b);
    cave(a);
    redraw(a, { width: 6 });
    applyCommand(a, { type: 'entranceRemove', id: 1, restore: true });
    same(a, wide, 'widened under the cave');
});

test('what the builder changes over a cave’s carving stays when the stream under it is drawn again', () => {
    const a = stream();
    cave(a);
    // (a wall of the cave, over the stream's bed)
    const [k] = cutSamples(a, a.entrances[0]).find(([q, h]) => h > 9 && a.curves[0].bed.some(b => b[0] === q));
    a.heights[k] += 0.3;
    const h = a.heights[k];
    redraw(a, { width: 6 });
    assert.equal(a.heights[k], h);
});

test('a stream drawn where the builder filled a cave’s old approach is cut into the ground there now', () => {
    const a = stream();
    applyCommand(a, { type: 'curveRemove', id: a.curves[0].id });
    // (a pit in front of the mouth, which its carving fills to the floor)
    const pit = (i, j) => i * S > 22.5 && i * S < 27 && Math.abs(j * S - 20) < 6;
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (pit(i, j)) a.heights[j * a.nx + i] = 5;
    applyCommand(a, {
        type: 'entranceAdd',
        entrance: { ...plan(a, { x: 21.8, y: 20 }, Math.PI, { kind: 'waterfall', size: 'person' }).entrance, floor: 8, id: 1 },
    });
    const filled = cutSamples(a, a.entrances[0]).filter(([, , , , was]) => was === 5);
    assert.ok(filled.length > 0, 'the carving fills some of the pit');
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (pit(i, j)) a.heights[j * a.nx + i] = 8.2;
    a.floodWater();
    const was = ground(a);
    applyCommand(a, { ...structuredClone(STREAM), depth: 0.5 });
    const bed = new Map(a.curves[0].bed.map(e => [e[0], e]));
    for (const [k] of filled) {
        if (bed.has(k)) assert.ok(Math.abs(bed.get(k)[1] - 8.2) < 1e-5, `cut from ${bed.get(k)[1]}`);
        assert.ok(a.heights[k] > 7, `no pit at ${k}: ${a.heights[k]}`);
    }
    const [q] = filled.find(([k]) => bed.has(k));
    assert.ok(a.heights[q] < 8.2, 'the bed shows, not the ground it was cut into');
    applyCommand(a, { type: 'curveRemove', id: a.curves[0].id });
    same(a, was, 'the stream gone');
});

test('undo and redo over a cave and its stream', () => {
    const a = stream(),
        steps = [ground(a)];
    cave(a);
    steps.push(ground(a));
    redraw(a, { width: 6 });
    steps.push(ground(a));
    applyCommand(a, { type: 'undo' });
    same(a, steps[1], 'the stream back');
    applyCommand(a, { type: 'undo' });
    same(a, steps[0], 'the cave away');
    applyCommand(a, { type: 'redo' });
    applyCommand(a, { type: 'redo' });
    same(a, steps[2], 'both again');
});
