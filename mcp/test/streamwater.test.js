// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// streamwater.js: a stream whose levels come from its ground holds water all the way down it; one cut too shallow for the levels it
// was given says where it stays dry, and by how much.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { applyCommand } = await import('../../js/commands.js');
const { waterReport, wetFields } = await import('../streamwater.js');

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
