// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A cave cut into a wall (issue #436): its mouth set back from the wall's foot to where the rock stands over its roof, its floor the
// ground at the foot (over the water at a pool's edge, with no earth ramp out into it), never moved further into the wall or out of
// it to fit a tile, slid along it a metre at most,
// made shallower (to 2 m) or refused; a fall drawn over it runs over its hood and lands before its mouth (falls.rs's test: the same cliff).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { plan, local, under, caveFits, fallLands, SLIDE } = await import('../js/entrance.js');
const { fallColumns, march } = await import('../js/falls.js');
const { applyCommand } = await import('../js/commands.js');
const { refusal } = await import('../js/entrancetool.js');

/** A 12 m cliff facing west, its foot at x `foot`; a pool (bed -1.5, water -0.3) before it when `pool`. */
function cliff(foot, pool = false) {
    const a = Area.create('cw', 6, 'flat', 0);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const x = i * 0.625,
                y = j * 0.625;
            const wet = pool && x >= 10 && x < foot && y > 13 && y < 37;
            a.heights[j * a.nx + i] = x < foot ? (wet ? -1.5 : 0) : Math.min(12, 6 * (x - foot));
        }
    if (pool) a.water = [{ i: Math.round(16 / 0.625), j: Math.round(25 / 0.625), level: -0.3, id: 1 }];
    a.floodWater();
    a.undoStack = [];
    return a;
}

// (this wall rises 6 m a metre: its rock stands over a person's roof, 4.5 m, 0.75 m in, so the mouth is set back about 0.64 m)
const BACK = 0.64;

test('a cave clicked on a wall or before it is cut just into its face, its floor the ground at its foot', () => {
    for (const x of [22.1, 22.9, 23.5, 24.3]) {
        const a = cliff(22.5);
        const { entrance: e, refused } = plan(a, { x, y: 25 }, 0, { kind: 'cave', size: 'person' });
        assert.equal(refused, null, `click at ${x}`);
        assert.ok(e.x > 22.1 + BACK && e.x <= 22.55 + BACK, `click at ${x}: the mouth at ${e.x}`);
        assert.ok(Math.abs(e.floor) < 0.15, `click at ${x}: the floor ${e.floor}`);
    }
});

test('a waterfall cave at a pool sits 0.2 m over its water, with no earth ramp out into it', () => {
    const a = cliff(22.5, true);
    const { entrance: e } = plan(a, { x: 24, y: 25 }, 0, { kind: 'waterfall', size: 'person' });
    assert.ok(Math.abs(e.floor - -0.1) < 1e-6, `the floor ${e.floor}`);
    e.id = a.entranceNextId;
    e.rock = 1;
    const bed = [];
    applyCommand(a, { type: 'entranceAdd', entrance: e });
    for (let u = -5; u <= -2; u += 0.5) bed.push(a.heightAt(e.x + u, e.y));
    assert.ok(
        bed.every(z => z < -1.4),
        `the pool's bed before the apron: ${bed}`,
    );
});

test('a cave is never moved further into its wall or out of it to fit a tile: slid along it a metre at most, else shallower, else refused', () => {
    // (a straight wall facing west: its foot's x sets whether the cave fits a tile; sliding along it changes nothing there)
    let placed = 0,
        shallower = 0;
    for (let foot = 20; foot < 30; foot += 0.5) {
        const a = cliff(foot);
        const { entrance: e, refused, moved, asked } = plan(a, { x: foot - 0.4, y: 25 }, 0, { kind: 'cave', size: 'person' });
        if (asked) {
            assert.equal(asked, 4, `foot ${foot}`);
            assert.ok(e.depth >= 2 && e.depth < 4, `foot ${foot}: ${e.depth} m deep`);
            shallower++;
        } else if (!refused) assert.equal(e.depth, 4, `foot ${foot}`);
        assert.ok(e.x > foot - 0.45 + BACK && e.x <= foot + 0.05 + BACK, `foot ${foot}: the mouth at ${e.x}`);
        assert.ok(moved <= SLIDE + 0.5, `foot ${foot}: moved ${moved}`);
        if (refused) {
            assert.ok(!caveFits(e, a.sizeX, a.sizeY), `foot ${foot}`);
            assert.match(refusal(refused.fits), /cross a tile's edge/);
        } else {
            assert.ok(caveFits(e, a.sizeX, a.sizeY), `foot ${foot}`);
            placed++;
        }
    }
    // (at full depth only with its mouth 0.5 to 1.3 m into a tile; 2 m deep, to 3.3 m)
    assert.equal(placed, 14, `${placed} of 20 placed`);
    assert.equal(shallower, 4);
    // (on a tile's edge across its way: slid along the wall, or refused with where it fits)
    const a = cliff(22.5);
    const onEdge = plan(a, { x: 22.3, y: 30 }, 0, { kind: 'cave', size: 'person' });
    assert.ok(onEdge.refused, 'a cave across a tile edge is refused');
    assert.deepEqual(
        onEdge.refused.fits.map(f => f.s),
        [2, -2],
    );
    assert.equal(
        refusal(onEdge.refused.fits),
        "This cave would cross a tile's edge here. Along this wall it fits 2.0 m to the left or 2.0 m to the right (marked green).",
    );
    const near = plan(a, { x: 22.3, y: 31.2 }, 0, { kind: 'cave', size: 'person' });
    assert.equal(near.refused, null);
    assert.ok(Math.abs(near.entrance.y - 31.95) < 0.06, `slid to ${near.entrance.y}`);
});

for (const order of ['the fall first', 'the cave first'])
    test(`a fall drawn over a cave runs over its hood and lands before its mouth (${order})`, () => {
        const a = cliff(22.5, true);
        const fall = () =>
            applyCommand(a, {
                type: 'curve',
                featureKind: 'waterfall',
                anchors: [
                    { x: 25, y: 21 },
                    { x: 25, y: 29 },
                ],
            });
        let e;
        const cave = () => {
            const p = plan(a, { x: 22.3, y: 25 }, 0, { kind: 'waterfall', size: 'person' }).entrance;
            p.id = a.entranceNextId;
            p.rock = 1;
            e = applyCommand(a, { type: 'entranceAdd', entrance: p }).entrance ?? p;
        };
        if (order === 'the fall first') {
            fall();
            cave();
        } else {
            cave();
            fall();
        }
        const over = fallColumns(a).filter(c => Math.abs(local(e, ...c.start)[1]) < e.width / 2);
        assert.ok(over.length >= 3, `${over.length} columns over the mouth`);
        for (const c of over) {
            const [u] = local(e, c.foot[0], c.foot[1]);
            assert.ok(u < 0, `lands at u ${u}, inside the cave`);
            for (const p of c.points) {
                const [pu, pv] = local(e, p[0], p[1]);
                const inside = pu > 0 && pu < e.depth && Math.abs(pv) < e.width / 2 && p[2] < e.floor + under(e, pu, pv);
                assert.ok(!inside, `runs inside the cave at u ${pu}`);
            }
        }
    });

test('a found fall lands on the dry floor cut before a cave behind it, not only in the pool beyond (falls.rs’s test)', () => {
    // A 12 m drop onto a shelf 8 m wide standing over the pool past it.
    const over = lands => ({
        ground: x => (x < 0.5 ? 11 : x < 8.5 ? 0.2 : -2),
        water: x => (x < 0.5 ? 12 : x < 8.5 ? null : 0),
        lands: () => lands,
    });
    assert.equal(march(over(false), [0, 0], [1, 0], 12), null, 'a ledge that long is dry ground');
    const c = march(over(true), [0, 0], [1, 0], 12);
    assert.ok(c.foot[0] > 1 && c.foot[0] < 4 && c.foot[2] === 0.2 && !c.wet, `${c.foot}`);
    assert.ok(c.points.at(-1)[2] < 0.4, 'down on it');
    const cave = { x: 0, y: 0, dir: 0, width: 4, depth: 3, floor: 0.2, kind: 'waterfall' };
    assert.equal(fallLands([cave], -2, 1, 0.2), true);
    assert.equal(fallLands([cave], -2, 1, 4), false, 'not the rock over it');
    assert.equal(fallLands([{ ...cave, kind: 'cave' }], -2, 1, 0.2), false, 'nor before a cave with no fall over it');
});
