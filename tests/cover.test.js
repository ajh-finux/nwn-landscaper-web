// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { coloursAs, COVER_FULL, coverFrom, coverShown, coverValue, CoverPaint, kindOf, tints } = await import('../js/cover.js');
const { pressed } = await import('../js/coverkey.js');
const { grow, newMesh, sheet, spot } = await import('../js/covergrowth.js');
const { applyCommand } = await import('../js/commands.js');

const GRASS = 2 << 5;

function flat() {
    const a = Area.create('t', 3, 'flat', 0);
    return a;
}

test('the same plants as the engine grows (its src/cover/tests.rs holds the same numbers)', () => {
    const grown = v => {
        const out = [];
        for (let j = -2; j < 6; j++)
            for (let i = -2; i < 6; i++) {
                const s = spot(i, j, () => v);
                if (s) out.push([i, j, Math.round(s.x * 1000), Math.round(s.y * 1000), s.kind - 1, Math.round(s.size * 1000)]);
            }
        return out;
    };
    assert.deepEqual(grown(GRASS | 8), [
        [4, -2, 2127, -914, 1, 889],
        [5, -2, 2696, -716, 1, 601],
        [1, -1, 786, -378, 1, 45],
        [3, -1, 1659, -120, 1, 791],
        [4, 0, 2047, 446, 1, 6],
        [5, 1, 2921, 725, 1, 512],
        [5, 2, 2537, 1273, 1, 446],
        [3, 3, 1822, 1620, 1, 930],
        [2, 4, 1201, 2094, 1, 751],
    ]);
    const mixed = grown((5 << 5) | 31);
    assert.equal(mixed.length, 43);
    assert.deepEqual(mixed.slice(0, 6), [
        [2, -2, 1089, -794, 0, 761],
        [3, -2, 1717, -859, 0, 494],
        [4, -2, 2127, -914, 2, 889],
        [5, -2, 2696, -716, 1, 601],
        [1, -1, 786, -378, 1, 45],
        [2, -1, 1394, -186, 3, 107],
    ]);
    // Each kind's first eight plants on level ground: triangles, and the sums of their corners' places, colours and normals.
    const sums = [1, 2, 3, 4, 6].map(kind => {
        const m = newMesh();
        for (let i = 0, n = 0; n < 8; i++) {
            const s = spot(i, -3, () => (kind << 5) | 31);
            if (!s) continue;
            grow(s, i, -3, [0, 0, 1], () => 2, m);
            n++;
        }
        return [m.positions.length / 9, ...[m.positions, m.uvs, m.normals].map(v => v.reduce((a, b) => a + b, 0))];
    });
    const engine = [
        [105, 1179.91, 446.16, 201.86],
        [256, 2932.68, 400.61, 718.09],
        [342, 3910.25, 770.47, 968.48],
        [344, 4006.79, 1090.35, 1021.85],
        [444, 5034.32, 883.22, 1007.78],
    ];
    engine.forEach((e, k) => {
        assert.equal(sums[k][0], e[0]);
        for (let n = 1; n < 4; n++) assert.ok(Math.abs(sums[k][n] - e[n]) < 0.02, `plant ${k}: ${sums[k]} against ${e}`);
    });
});

test('the colours are a sheet of gradients, foot to tip', () => {
    const s = sheet(),
        px = (x, y) => [...s.data.subarray((y * s.width + x) * 4, (y * s.width + x) * 4 + 3)];
    assert.deepEqual([s.width, s.height, s.data.length], [512, 64, 512 * 64 * 4]);
    assert.ok(s.data[1] < s.data[63 * 512 * 4 + 1], 'grass is lighter at its tip');
    // The first sixteen columns keep their middles from the sheet of sixteen (u = (c + 0.5) / 16), so tiles exported before
    // still find them: the buttercup's yellow, the dark stone's grey.
    assert.deepEqual(px(Math.round(((9 + 0.5) / 16) * 512), 31), [235, 195, 44]);
    assert.deepEqual(px(Math.round(((15 + 0.5) / 16) * 512) - 1, 31), [102, 101, 98]);
    // The added ones go between: the dandelion's head at u = 4 / 16.
    assert.deepEqual(px(4 * 32, 31), [246, 197, 28]);
});

test('a dandelion is toothed leaves low down and one to five stems, each with a yellow head or a bud', () => {
    const counts = new Set();
    for (let i = 0; i < 400; i++) {
        const s = spot(i, 7, () => (6 << 5) | 31);
        if (!s) continue;
        assert.equal(s.kind, 6);
        const m = newMesh();
        grow(s, i, 7, [0, 0, 1], () => 0, m);
        let high = 0,
            yellow = 0;
        for (let k = 0; k < m.positions.length; k += 3) high = Math.max(high, m.positions[k + 2]);
        for (let k = 0; k < m.uvs.length; k += 6) if (Math.abs(m.uvs[k] - 8 / 32) < 1e-9) yellow++;
        assert.ok(high > 0.05 && high < 0.42, `${high} m high`);
        // (seven rays a head, each counted once a triangle; buds have none)
        assert.equal(yellow % 7, 0);
        counts.add(m.positions.length / 9);
    }
    assert.ok(counts.size > 10, 'no two alike');
});

test('a library texture may carry its ground cover', async () => {
    const { carried } = await import('../js/coverpanel.js');
    assert.deepEqual(carried({ cover: { kind: 'dandelions', amount: 12.2 } }), { kind: 'dandelions', amount: 12 });
    assert.equal(carried({ cover: { kind: 'daisies', amount: 12 } }), null);
    assert.equal(carried({ cover: { kind: 'grass', amount: 40 } }), null);
    assert.equal(carried({ id: 'dirt' }), null);
    assert.equal(carried(undefined), null);
});

test('a stroke takes each sample towards its amount once, however long it is held', () => {
    const a = flat(),
        p = new CoverPaint(a, { kind: 'grass', amount: 20 });
    const r = p.stamp(15, 15, 4, 0.4);
    assert.ok(r);
    const once = a.cover.slice();
    assert.equal(a.cover[24 * a.nx + 24], coverValue(2, 20));
    assert.equal(p.stamp(15, 15, 4, 0.4), null);
    assert.deepEqual(a.cover, once);
    // Another kind starts past the middle of the fade; taking it off leaves none.
    new CoverPaint(a, { kind: 'flowers', amount: 10 }).stamp(15, 15, 2, 0);
    assert.equal(a.cover[24 * a.nx + 24], coverValue(4, 10));
    new CoverPaint(a, { kind: 'none' }).stamp(15, 15, 8, 0);
    assert.ok(a.cover.every(v => v === 0));
    // Nothing to take off where there never was any.
    const b = flat();
    assert.equal(new CoverPaint(b, { kind: 'none' }).stamp(15, 15, 8, 0), null);
    assert.equal(b.cover, null);
});

const stroke = cover => ({
    type: 'stroke',
    tool: 'paint',
    radius: 4,
    strength: 1,
    texture: 'dirt',
    softness: 0.5,
    cover,
    points: [{ x: 15, y: 15 }],
});

test('cover is painted with the texture or alone, undone, redone and saved', () => {
    const a = flat(),
        mid = 24 * a.nx + 24;
    applyCommand(a, stroke({ kind: 'weeds', amount: 12, only: true }));
    assert.equal(a.cover[mid], coverValue(3, 12));
    assert.deepEqual(a.palette, ['grassMedium'], 'the ground keeps its texture, and the palette gains none');
    const saved = JSON.parse(JSON.stringify(a));
    assert.deepEqual(Area.fromJSON(saved).cover, a.cover);
    a.undo();
    assert.equal(a.cover, null);
    assert.ok(!('cover' in a.toJSON()));
    a.redo();
    assert.equal(a.cover[mid], coverValue(3, 12));
    // A texture painted with no cover takes the plants off.
    applyCommand(a, stroke({ kind: 'none' }));
    assert.equal(a.cover[mid], 0);
    assert.equal(a.palette[a.materials[mid]], 'dirt');
    // A stroke from before there was cover leaves it.
    a.undo();
    applyCommand(a, stroke(undefined));
    assert.equal(a.cover[mid], coverValue(3, 12));
});

test('a shape is filled with cover', () => {
    const a = flat(),
        points = [
            { x: 5, y: 5 },
            { x: 20, y: 5 },
            { x: 20, y: 20 },
            { x: 5, y: 20 },
        ];
    applyCommand(a, { type: 'shapePaint', points, texture: 'dirt', fade: 0, cover: { kind: 'pebbles', amount: 9, only: true } });
    assert.equal(a.cover[20 * a.nx + 20], coverValue(1, 9));
    assert.equal(a.cover[2 * a.nx + 2], 0);
    assert.ok(a.materials.every(m => m === 0));
});

test('a road keeps its ground clear and gives the cover back', () => {
    const a = flat();
    a.cover = new Uint8Array(a.nx * a.ny).fill(GRASS | 9);
    a.curves = [{ id: 1, runs: [[10, 5, 0]] }];
    assert.deepEqual(
        [...coverShown(a).subarray(8, 17)].map(v => +(v > 0)),
        [1, 1, 0, 0, 0, 0, 0, 1, 1],
    );
    a.curves = [];
    assert.deepEqual(coverShown(a), a.cover);
});

test('a save with cover of the wrong size or no known kind opens without it', () => {
    assert.equal(coverFrom(new Uint8Array(5).fill(GRASS | 1), 4), null);
    assert.equal(coverFrom(new Uint8Array(4), 4), null);
    assert.deepEqual([...coverFrom(Uint8Array.from([GRASS | 1, (7 << 5) | 3, GRASS, 0]), 4)], [GRASS | 1, 0, 0, 0]);
    assert.deepEqual([...coverFrom(Uint8Array.from([(6 << 5) | 3]), 1)], [(6 << 5) | 3], 'dandelions');
    assert.equal(kindOf('none'), 0);
});

test('the overlay tints a sample by its kind, stronger where there is more, and leaves the rest clear', () => {
    const linear = coloursAs(c => [1, 3, 5].map(i => Number.parseInt(c.slice(i, i + 2), 16) / 255));
    const grass = kindOf('grass');
    const data = tints(Uint8Array.of(0, coverValue(grass, 1), coverValue(grass, COVER_FULL)), linear);
    assert.deepEqual([...data.slice(0, 4)], [0, 0, 0, 0]);
    assert.ok(data[7] > 45 && data[11] > data[7] * 2, `${data}`);
    // (the colour times the strength)
    assert.equal(data[10], Math.round(linear[grass - 1][2] * 0.65 * 255));
    assert.equal(tints(Uint8Array.of(0, 0, 0), linear, data), data, 'the same bytes again');
    assert.ok(data.every(v => v === 0));
});

test("the overlay's key turns off what shows, and painting cover has its own", () => {
    const off = { on: false, hidden: false };
    assert.deepEqual(pressed(off, false), { on: true, hidden: false });
    assert.deepEqual(pressed(off, true), { on: false, hidden: true });
    assert.deepEqual(pressed({ on: false, hidden: true }, true), off);
    assert.deepEqual(pressed({ on: true, hidden: false }, true), { on: false, hidden: true });
    assert.deepEqual(pressed({ on: true, hidden: true }, false), { on: false, hidden: true });
});
