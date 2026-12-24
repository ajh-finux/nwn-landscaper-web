// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// ways.js: a ramp a player can walk, and those that stop them: too steep, too narrow on a cliff, ending against a wall.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { applyCommand } = await import('../../js/commands.js');
const { rampStops, roadStops, shutIn, stopsOf, stopsReport, tilesMayShut } = await import('../ways.js');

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

test('a way one sample wide out of a pit is found only when asked for thin ones', () => {
    const a = cliff(),
        at = { x: 20, y: 40 };
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const [x, y] = [i * 0.625, j * 0.625];
            // (the pit's wall, with a gap three samples wide: its middle one is walkable)
            if (Math.abs(Math.hypot(x - 20, y - 40) - 6) < 0.9 && !(x > 20 && Math.abs(y - 40) < 0.7)) a.heights[j * a.nx + i] = 30;
        }
    assert.ok(shutIn(a, at, 12));
    assert.equal(shutIn(a, at, 12, true), null);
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

test('a road a stream cuts is told, with where; one it fords, or crosses by a bridge, is not', () => {
    const road = {
            type: 'curve',
            featureKind: 'road',
            anchors: [
                { x: 10, y: 40 },
                { x: 70, y: 40 },
            ],
            width: 4,
            texture: 'dirt',
        },
        stream = {
            type: 'curve',
            featureKind: 'stream',
            anchors: [
                { x: 40, y: 10 },
                { x: 40, y: 70 },
            ],
            width: 6,
            depth: 2,
            level: 4.8,
        },
        plain = () => Area.create('vale', 8, 'flat', 5),
        after = more => {
            const a = plain();
            applyCommand(a, { ...road, ...more });
            const before = stopsOf(a);
            applyCommand(a, stream);
            return [a, stopsReport(a, before)];
        };
    const [a, cut] = after({});
    assert.equal(cut.stops_players?.length, 1, JSON.stringify(cut));
    const [stop] = cut.stops_players;
    assert.ok(Math.abs(stop.at.x - 38) < 2 && Math.abs(stop.at.y - 40) < 1 && stop.why === 'deep water', JSON.stringify(stop));
    assert.deepEqual(stopsReport(a, stopsOf(a)), {}, 'one there before the edit is not its doing');
    a.bridges.push({ id: 1, from: [35, 40], to: [45, 40], width: 4 });
    assert.deepEqual(roadStops(a, a.curves[0]), []);
    assert.deepEqual(after({ level: true, ford: true })[1], {});
    // (its far end in the water)
    const b = plain();
    applyCommand(b, stream);
    applyCommand(b, { ...road, anchors: [road.anchors[0], { x: 40, y: 40 }] });
    assert.equal(roadStops(b, b.curves.at(-1)).length, 1);
});
