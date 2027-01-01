// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// draw_descent against a fake engine: the halls it says are the halls it cut, one that can't be made is no edit; and no tool
// paints with a texture that isn't there.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx;

const call = async (name, args = {}) => {
    const r = await callTool(ctx, name, args);
    return { ...JSON.parse(r.content[0].text), isError: !!r.isError };
};
const box = { from: { x: 2, y: 3 }, to: { x: 78, y: 77 } };

before(async () => {
    engine = await fakeEngine(Area.create('deep', 8, 'cave', 20));
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: 'deep' });
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('a descent that can’t be made is refused before it is an edit', async () => {
    const no = async (args, why) => assert.match((await call('draw_descent', args)).error, why);
    await no({ ...box, floors: 6 }, /two tiles across/);
    await no({ from: { x: 0, y: 0 }, to: { x: 20, y: 30 } }, /./);
    await no({ ...box, texture: 'nosuch' }, /no texture nosuch/);
    assert.equal(engine.e.log.length, 0);
});

test('it cuts as many floors as the box holds, and says where each hall is', async () => {
    const r = await call('draw_descent', { ...box, texture: 'dirt', headroom: 5 });
    assert.equal(r.isError, false, r.error);
    assert.deepEqual(
        r.halls.map(h => h.floor_m),
        [20, 15, 10, 5],
    );
    const a = ctx.p.area;
    for (const h of r.halls) {
        const [x, y] = [(h.x0 + h.x1) / 2, (h.y0 + h.y1) / 2];
        assert.ok(Math.abs(a.heightAt(x, y) - h.floor_m) < 0.05, `the hall at ${x}, ${y}`);
        assert.equal(a.textureAt(x, y), 'dirt');
    }
    assert.ok(r.halls[0].y0 < r.halls[1].y0, 'from the south');
    assert.equal(a.clearance, 5);
    await call('undo');
    const n = await call('draw_descent', { ...box, from_far_side: true });
    assert.ok(n.halls[0].y0 > n.halls[1].y0, 'from the north');
});

test('what an AI does and takes back is noted in the area’s history as an AI’s', async () => {
    await ctx.p.history.flush();
    const [done, undone] = engine.e.history;
    assert.equal(done.head.kind, 'agent');
    assert.ok(done.record.change, 'with what it changed, to take it back later');
    assert.deepEqual(undone.head, { undo: [done.id] });
});

test('no brush paints with a texture that isn’t in the library, turned or not', async () => {
    const at = { points: [{ x: 40, y: 40 }], radius: 3, tool: 'paint' };
    assert.match((await call('stroke', { ...at, texture: 'grasMedium' })).error, /no texture grasMedium/);
    assert.equal((await call('stroke', { ...at, texture: 'dirt~90' })).isError, false);
});
