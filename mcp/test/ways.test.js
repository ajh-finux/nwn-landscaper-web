// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// ways.js: a ramp a player can walk, and those that stop them: too steep, too narrow on a cliff, ending against a wall.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { applyCommand } = await import('../../js/commands.js');
const { rampStops, shutIn, tilesMayShut } = await import('../ways.js');

/** A plain at 5 m, and from x = 40 m a cliff up to `top`, over `run` m. */
function cliff(top = 13, run = 2) {
    const a = Area.create('vale', 8, 'flat', 5);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + (top - 5) * Math.min(1, Math.max(0, (i * 0.625 - 40) / run));
    return a;
}
const lay = (a, from, to, width, o = {}) => {
    applyCommand(a, { type: 'ramp', from, to, rise: null, keepWalkable: true, width, step: null, carve: true, ...o });
    return rampStops(a, from, to, width);
};

test('a ramp up a cliff can be walked, with steps too', () => {
    assert.deepEqual(lay(cliff(), { x: 30, y: 40 }, { x: 46, y: 40 }, 6), []);
    assert.deepEqual(lay(cliff(), { x: 30, y: 40 }, { x: 46, y: 40 }, 6, { step: 0.2 }), []);
});

test('it says where one stops a player, and why', () => {
    const steep = lay(cliff(25), { x: 36, y: 40 }, { x: 44, y: 40 }, 6, { keepWalkable: false });
    assert.match(steep[0].why, /degrees steep/, JSON.stringify(steep));
    const narrow = lay(cliff(), { x: 30, y: 40 }, { x: 46, y: 40 }, 2);
    assert.ok(narrow.length, 'too narrow for a creature on a cliff');
    // (eased: it ends in the cliff's face, under its top)
    const short = lay(cliff(25), { x: 32, y: 40 }, { x: 42, y: 40 }, 6);
    assert.ok(
        short.some(s => Math.abs(s.at.x - 42) < 1.5 && /degrees steep/.test(s.why)),
        JSON.stringify(short),
    );
});

test('a player shut in by cliffs is told', () => {
    const a = cliff();
    assert.equal(shutIn(a, { x: 20, y: 40 }, 12), null);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) if (Math.hypot(i * 0.625 - 20, j * 0.625 - 40) < 5) a.heights[j * a.nx + i] = 12;
    assert.match(shutIn(a, { x: 20, y: 40 }, 12), /degrees steep/);
});

test('a narrow ramp between drops is doubted where the engine shut it, and only there', () => {
    const doubted = (y0, y1, width, area = cliff()) => {
        const [from, to] = [
            { x: 30, y: y0 },
            { x: 46, y: y1 },
        ];
        assert.deepEqual(lay(area, from, to, width), []);
        return tilesMayShut(area, from, to, width);
    };
    // (as the engine's check_paths found each)
    for (const width of [5, 6]) {
        assert.equal(doubted(37, 43, width), true, `at an angle, ${width}`);
        assert.equal(doubted(38, 38, width), true, `beside a line, ${width}`);
        assert.equal(doubted(35, 35, width), false, `mid row, ${width}`);
        assert.equal(doubted(40, 40, width), false, `on a line, ${width}`);
    }
    assert.equal(doubted(37, 43, 8), false);
    assert.equal(doubted(37, 43, 5, cliff(5.5, 10)), false, 'open ground beside it');
});
