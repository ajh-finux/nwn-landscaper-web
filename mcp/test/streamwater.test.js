// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// streamwater.js: a stream whose levels come from its ground holds water all the way down it; one cut too shallow for the levels it
// was given says where it stays dry, and by how much; levels given by hand leave no dry ledge on a rise away from their steps; a
// lake's outlet starts at the lake's level; and water that falls out over its bank is told.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { applyCommand } = await import('../../js/commands.js');
const { waterReport, wetFields } = await import('../streamwater.js');
const { facesFor } = await import('../../js/streamsteps.js');

/** Ground `f(y)` metres high, 80 m a side. */
function ground(f) {
    const a = Area.create('vale', 8, 'flat', 5);
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(j * 0.625);
    return a;
}
const LINE = [
    { x: 40, y: 70 },
    { x: 34, y: 45 },
    { x: 42, y: 12 },
];
const cut = (a, fields) => {
    applyCommand(a, { type: 'curve', featureKind: 'stream', width: 4, depth: 1, anchors: LINE, ...fields });
    return waterReport(a, a.curves.at(-1));
};

test('water down a slope steps by itself and leaves nothing dry', () => {
    const a = ground(y => 5 + y / 10),
        r = cut(a, wetFields(a, LINE, { width: 4, depth: 1, water: 0.8 }));
    assert.ok(r.water.levels_m.length > 2, JSON.stringify(r));
    assert.deepEqual(
        r.water.levels_m,
        [...r.water.levels_m].sort((x, y) => y - x),
    );
    assert.equal(r.dry, undefined);
});

test('on the level it keeps one level, and leaves out the levels its sections had', () => {
    const a = ground(() => 8),
        line = LINE.map((p, n) => (n === 1 ? { ...p, section: { level: 3 } } : p)),
        fields = wetFields(a, line, { width: 4, depth: 1, water: 0.8 });
    assert.deepEqual(cut(a, fields), { water: { levels_m: [7.8] } });
});

test('a part cut too shallow for its level is told as dry', () => {
    // (its ground stands 1.3 m over 7.7 m, and the bed is 1 m deep; then the face down to 6 m)
    const a = ground(y => (y > 40 ? 9 : 6)),
        line = LINE.map((p, n) => (n === 1 ? { x: 40, y: 43, section: { level: 5.7 } } : { ...p, x: 40 })),
        r = cut(a, { anchors: line, level: 7.7 });
    assert.equal(r.dry.length, 1, JSON.stringify(r));
    assert.ok(r.dry[0].from.y > 69 && r.dry[0].to.y < 45 && r.dry[0].ground_over_water_m >= 1.3, JSON.stringify(r.dry));
    assert.ok(!('water' in waterReport(a, { level: null })), 'nothing of a dry one');
});

test('levels given by hand run through a rise away from their steps, and down a face only below one', () => {
    // (a ledge 1.3 m over the water, halfway to the step, the bed 1.2 m deep)
    const f = y => (y > 40 ? (y > 52 && y < 60 ? 9 : 8.2) : 6),
        line = [
            { x: 40, y: 70 },
            { x: 40, y: 43, section: { level: 5.7, depth: 1 } },
            { x: 40, y: 12 },
        ],
        bare = cut(ground(f), { anchors: line, level: 7.7, depth: 1.2 }),
        r = cut(ground(f), { anchors: line, level: 7.7, depth: 1.2, faces: facesFor(line, 1.2) });
    assert.ok(bare.dry?.[0].ground_over_water_m >= 1.3, 'dry without: the ledge is taken for a cliff');
    assert.equal(r.dry, undefined, JSON.stringify(r));
    assert.deepEqual(r.water.levels_m, [7.7, 5.7]);
    assert.equal(facesFor(line, 0.5), 1, 'the deepest part');
    assert.equal(facesFor(LINE, 1), null, 'none without a step');
});

/** Ground falling 1 m in 10 to the south, with a lake at its top (y 60 up) its water at `level`. */
const byLake = level => {
    const a = ground(y => (y > 58 ? 9.3 : 9.3 - (58 - y) / 10));
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        profile: 'bell',
        anchors: [
            { x: 28, y: 62 },
            { x: 52, y: 62 },
            { x: 52, y: 76 },
            { x: 28, y: 76 },
        ],
        depth: 3,
        bank: 4,
        level,
    });
    return a;
};
const OUTLET = [
    { x: 40, y: 68 },
    { x: 36, y: 40 },
    { x: 40, y: 10 },
];

test('a stream out of a lake starts at its level, drawn from either end, and again', () => {
    for (const line of [OUTLET, [...OUTLET].reverse()]) {
        const a = byLake(8.8),
            size = { width: 4, depth: 1.2, water: 0.5 },
            fields = wetFields(a, line, size),
            levels = [fields.level, ...fields.anchors.flatMap(p => p.section?.level ?? [])],
            r = cut(a, { ...fields, width: 4 });
        assert.equal(line === OUTLET ? levels[0] : levels.at(-1), 8.8, JSON.stringify(levels));
        assert.ok(levels.length > 2 && !r.dry && !r.spills, JSON.stringify(r));
        const own = a.curves.at(-1),
            again = wetFields(a, line, size, own);
        assert.deepEqual([again.level, again.anchors], [fields.level, fields.anchors]);
    }
});

test('water that falls out over its bank is told, with where it lands; its own steps are not', () => {
    // (along the top of a slope and back along its foot, three parts, the third below the first)
    const a = ground(() => 9);
    for (let k = 0; k < a.heights.length; k++) a.heights[k] = 9 - Math.min(3, Math.max(0, (k % a.nx) * 0.625 - 33) * 0.9);
    const line = [
            { x: 30, y: 60 },
            { x: 30, y: 30, section: { level: 7 } },
            { x: 33, y: 21, section: { level: 5.4 } },
            { x: 40, y: 27 },
            { x: 40, y: 60 },
        ],
        r = cut(a, { anchors: line, level: 8.5, faces: facesFor(line, 1) });
    assert.equal(r.spills, undefined, JSON.stringify(r));
    // (the bank between them dug away)
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++)
            if (Math.abs(j * 0.625 - 45) < 2 && i * 0.625 > 31.5 && i * 0.625 < 38.5)
                a.heights[j * a.nx + i] = Math.min(a.heights[j * a.nx + i], 7.9 - (i * 0.625 - 31.5) / 2.5);
    const { spills } = waterReport(a, a.curves.at(-1));
    assert.equal(spills?.length, 1, JSON.stringify(spills));
    assert.ok(
        Math.abs(spills[0].from.y - 45) < 2.5 && spills[0].from.x < 32.5 && spills[0].to.x > 36 && spills[0].drop_m > 3,
        JSON.stringify(spills),
    );
});
