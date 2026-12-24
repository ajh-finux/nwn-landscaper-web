// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A cave mouth cut behind a stream's fall: the fall whole over it, in one sheet thrown clear of the rock over the mouth.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { curtain, local, plan, top, scenery } = await import('../js/entrance.js');
const { coverCaves, fallColumns } = await import('../js/falls.js');

const S = 0.625;
/** A cliff 12 m high facing east from x 20 (to 21.5, `slope` metres down a metre out), a stream over it down the middle (y 20), level 19.5 above and 7.6 below. */
function stream(slope = 8) {
    const a = Area.create('cw', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.min(20, Math.max(8, 20 - slope * (i * S - 20)));
    a.floodWater();
    a.undoStack = [];
    applyCommand(a, {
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
    });
    return a;
}
/** A cave behind falling water cut into it at the fall's foot. */
function cave(a) {
    const was = a.surfaceLevel.slice(),
        p = plan(a, { x: 21.8, y: 20 }, Math.PI, { kind: 'waterfall', size: 'person' });
    applyCommand(a, { type: 'entranceAdd', entrance: { ...p.entrance, id: 1 } });
    // (the pool before the mouth as it was, where the cave dries a part of it: only the fall is looked at here)
    for (const [k, level] of was.entries()) if (level > a.heights[k]) a.surfaceLevel[k] = level;
    return a.entrances[0];
}
const over = a => fallColumns(a).filter(c => c.start[0] < 23);

test('a cave cut behind a stream’s fall leaves every part of the fall, down before its mouth in one piece', () => {
    const a = stream(),
        before = over(a).length;
    assert.ok(before >= 5, `${before} columns`);
    const e = cave(a),
        cols = over(a);
    assert.equal(cols.length, before);
    for (const c of cols) {
        const [u] = local(e, c.foot[0], c.foot[1]);
        assert.ok(u < 0, `lands at u ${u.toFixed(2)}`);
        // Off the edge it falls free: no ledge half way down that it runs level over.
        const air = c.points.filter(p => p[2] < 18.5 && p[2] > c.foot[2] + 1);
        assert.ok(air.length > 4);
        for (const p of air)
            assert.ok(p[2] > e.floor + top(e, ...local(e, p[0], p[1]), a.heightAt.bind(a)) || local(e, p[0], p[1])[0] < -0.6);
        for (let r = 1; r < air.length; r++) {
            const run = Math.hypot(air[r][0] - air[r - 1][0], air[r][1] - air[r - 1][1]);
            assert.ok(air[r - 1][2] - air[r][2] > run, `level at ${air[r]}`);
        }
    }
    // One sheet: neighbours land within half a metre of each other.
    const feet = cols.map(c => c.foot).sort((p, q) => p[1] - q[1]);
    for (let k = 1; k < feet.length; k++) assert.ok(Math.abs(feet[k][0] - feet[k - 1][0]) < 0.5, `${feet[k - 1]} then ${feet[k]}`);
});

test('a mouth the area’s fall covers has no water of its own; one beside the fall has', () => {
    const a = stream(),
        e = cave(a),
        height = (x, y) => a.heightAt(x, y);
    assert.equal(coverCaves(a), true);
    assert.equal(curtain(e, height).length, 0);
    assert.equal(coverCaves(a), false, 'nothing changed since');
    const dry = stream(),
        p = plan(dry, { x: 21.8, y: 32 }, Math.PI, { kind: 'waterfall', size: 'person' });
    applyCommand(dry, { type: 'entranceAdd', entrance: { ...p.entrance, id: 1 } });
    coverCaves(dry);
    assert.ok(curtain(dry.entrances[0], (x, y) => dry.heightAt(x, y)).length > 0);
});

test('the roof of a cave cut into a cliff is the cliff’s own top and face, so nothing stands over a stream’s bed on it', () => {
    const a = stream(),
        ground = a.heights.slice(),
        e = cave(a),
        height = (x, y) => a.heightAt(x, y);
    const b = Area.create('cw', 4, 'flat', 5);
    b.heights.set(ground);
    for (let u = 2.2; u < e.depth; u += 0.2)
        for (let v = -e.width / 2; v <= e.width / 2; v += 0.25) {
            const x = e.x + Math.cos(e.dir) * u - Math.sin(e.dir) * v,
                y = e.y + Math.sin(e.dir) * u + Math.cos(e.dir) * v,
                was = b.heightAt(x, y);
            assert.ok(Math.abs(e.floor + top(e, u, v, height) - was) < 0.1, `u ${u} v ${v}: ${e.floor + top(e, u, v, height)} was ${was}`);
        }
});

test('the ragged rock over the mouth never comes through the fall, on its columns or between them', () => {
    const a = stream(4),
        e = cave(a),
        height = (x, y) => a.heightAt(x, y),
        cols = over(a).sort((p, q) => p.start[1] - q.start[1]);
    coverCaves(a);
    // (how far along the way in, u, the water is at height `z`)
    const sheet = (c, z) => {
        const k = c.points.findIndex(p => p[2] < z),
            [p, q] = [c.points[k - 1], c.points[k]],
            f = (p[2] - z) / (p[2] - q[2]);
        return local(e, p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f)[0];
    };
    const rock = scenery(e, height).rock;
    let looked = 0;
    for (let k = 0; k < rock.length; k += 3) {
        const [x, y, z] = rock.slice(k, k + 3),
            n = cols.findIndex(c => c.start[1] > y);
        if (n < 1 || z < e.floor + 1) continue;
        const [p, q] = [cols[n - 1], cols[n]],
            f = (y - p.start[1]) / (q.start[1] - p.start[1]),
            water = sheet(p, z) * (1 - f) + sheet(q, z) * f,
            u = local(e, x, y)[0];
        assert.ok(u - water > 0.02, `rock at ${[x, y, z].map(v => v.toFixed(2))} is ${(u - water).toFixed(2)} m behind the water`);
        looked++;
    }
    assert.ok(looked > 50, `${looked} points of rock`);
});
