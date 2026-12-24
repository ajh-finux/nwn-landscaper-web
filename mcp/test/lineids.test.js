// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What draws a line answers with its id, the one session_info lists and its remove tool takes.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx;
const call = async (name, args = {}) => JSON.parse((await callTool(ctx, name, args)).content[0].text);
const line = (x0, x1, y) => [
    { x: x0, y },
    { x: x1, y },
];

before(async () => {
    engine = await fakeEngine(Area.create('lines', 8, 'flat', 5));
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: 'lines' });
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
});

for (const [tool, args, list, remove] of [
    ['draw_road', { anchors: line(5, 40, 70), width: 3, texture: 'dirt' }, 'roads', 'remove_road'],
    ['draw_stream', { anchors: line(5, 40, 20), width: 3, depth: 1 }, 'streams', 'remove_stream'],
    ['draw_cliff', { anchors: line(5, 40, 60), height: 5 }, 'cliffs', 'remove_cliff'],
    ['draw_coast', { anchors: line(5, 75, 15), sea: 'right', width: 12, depth: 2 }, 'coasts', 'remove_stream'],
    ['draw_waterfall', { anchors: line(50, 55, 40) }, 'waterfalls', 'remove_waterfall'],
    ['draw_lake', { anchors: [...line(50, 65, 50), { x: 65, y: 65 }, { x: 50, y: 65 }], depth: 2 }, 'lakes', 'remove_stream'],
    ['draw_forest_edge', { anchors: line(5, 40, 30), models: ['plc_oak'], spacing: 5 }, 'forest_edges', 'remove_forest_edge'],
])
    test(`${tool} says the id of what it made, and the same when it changes it`, async () => {
        const r = await call(tool, args);
        assert.equal(r.changed, true, r.error);
        assert.deepEqual(
            (await call('session_info'))[list].map(c => c.id),
            [r.id],
        );
        const again = await call(tool, { ...args, id: r.id });
        assert.deepEqual([again.changed, again.id], [true, r.id], again.error);
        assert.equal((await call(remove, { id: r.id })).changed, true);
        const refused = await call(tool, { ...args, id: 999 });
        assert.deepEqual([refused.changed, refused.id], [false, undefined]);
    });
