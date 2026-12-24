// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// draw_entrance and remove_entrance against a fake engine: an entrance cut into a cliff the way it rises, changed, moved, linked
// to another area's door and taken out again, and what is refused.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx, start;

const call = async (name, args = {}) => {
    const r = await callTool(ctx, name, args);
    return { ...JSON.parse(r.content[0].text), isError: !!r.isError };
};
const heights = () => [...ctx.p.area.heights];

before(async () => {
    // A plain at 5 m, a cliff from x = 45 m up to 17 m.
    const a = Area.create('vale', 8, 'flat', 5);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + 12 * Math.min(1, Math.max(0, (i * 0.625 - 45) / 5));
    // (and at its south end a ledge along the cliff's foot, 10 m over the ground before it)
    for (let j = 0; j * 0.625 < 14; j++)
        for (let i = 40; i * 0.625 < 45; i++) if (i * 0.625 < 38 || j * 0.625 > 9) a.heights[j * a.nx + i] = -5;
    a.module = 'valley';
    engine = await fakeEngine(a);
    engine.e.links = [
        { tag: 'under_ent1', area: 'under', kind: 'door', module: 'valley' },
        { tag: 'far_ent1', area: 'far', kind: 'door', module: 'other' },
    ];
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: 'vale' });
    start = heights();
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('an entrance faces into the cliff by itself, and says its door’s tag and where it leads', async () => {
    const r = await call('draw_entrance', { at: { x: 44, y: 35 }, leads_to: 'under_ent1' });
    assert.equal(r.isError, false, r.error);
    const e = r.entrance;
    assert.deepEqual([e.id, e.kind, e.door_tag, e.into_deg], [1, 'cave', 'vale_ent1', 0]);
    assert.deepEqual(e.leads_to, { tag: 'under_ent1', areas: ['under'] });
    assert.notDeepEqual(heights(), start);
    assert.deepEqual((await call('session_info')).entrances, [e]);
});

test('it is changed keeping what is left out, then moved with the ground behind it put back', async () => {
    const c = await call('draw_entrance', { id: 1, closure: 'vines', dressing: ['moss'] });
    assert.equal(c.isError, false, c.error);
    assert.deepEqual([c.entrance.closure, c.entrance.dressing, c.entrance.leads_to.tag], ['vines', ['moss'], 'under_ent1']);
    const m = await call('draw_entrance', { id: 1, at: { x: 44, y: 65 } });
    assert.equal(m.isError, false, m.error);
    assert.ok(Math.abs(m.entrance.y - 65) <= 1.01);
    assert.deepEqual([m.entrance.id, m.entrance.closure, m.entrance.leads_to.tag], [1, 'vines', 'under_ent1']);
    const { nx } = ctx.p.area;
    const row = j => heights().slice(j * nx, (j + 1) * nx);
    assert.deepEqual(row(56), start.slice(56 * nx, 57 * nx), 'the first place is a cliff again');
    const g = await call('draw_entrance', { id: 1, kind: 'gate', textures: { pillars: 'tin01_plank' } });
    assert.equal(g.isError, false, g.error);
    assert.deepEqual(
        [g.entrance.approach, g.entrance.textures],
        ['steps', { pillars: 'tin01_plank' }],
        'a new kind brings its own options',
    );
});

test('a link that can’t work is said, and one is taken away', async () => {
    assert.match((await call('draw_entrance', { id: 1, leads_to: 'far_ent1' })).notes.join(), /one module only/);
    assert.match((await call('draw_entrance', { id: 1, leads_to: 'none_ent1' })).notes.join(), /no saved area/);
    const r = await call('draw_entrance', { id: 1, leads_to: '' });
    assert.equal(r.isError, false, r.error);
    assert.equal(r.entrance.leads_to, null);
    assert.equal(r.notes, undefined);
});

test('what can’t be cut is refused, saying why', async () => {
    const no = async (args, why) => assert.match((await call('draw_entrance', args)).error, why);
    await no({}, /give `at`/);
    await no({ id: 9 }, /no entrance 9/);
    await no({ at: { x: 20, y: 20 } }, /into_deg/);
    await no({ at: { x: 44, y: 65 } }, /entrance 1 is there/);
    await no({ at: { x: 44, y: 35 }, kind: 'cave', textures: { pillars: 'tin01_plank' } }, /no pillars/);
    await no({ at: { x: 44, y: 35 }, kind: 'gate', size: 'maw' }, /natural cave/);
    const wide = await call('draw_entrance', { at: { x: 44, y: 35 }, width: 12 });
    assert.match(wide.error, /tile/);
    assert.ok(Array.isArray(wide.fits_at));
    // (a cave across the border at y = 40: a place it names takes one, facing the same way)
    const across = await call('draw_entrance', { at: { x: 44, y: 40 }, depth: 5, width: 6 });
    assert.match(across.error, /tile/);
    const there = await call('draw_entrance', { at: across.fits_at[0], into_deg: across.fits_at[0].into_deg, depth: 5, width: 6 });
    assert.equal(there.isError, false, there.error);
    assert.equal(there.entrance.into_deg, 0);
    await call('undo');
});

test('remove_entrance takes it out and puts the ground back', async () => {
    const r = await call('remove_entrance', { id: 1 });
    assert.equal(r.isError, false, r.error);
    assert.equal(ctx.p.area.entrances.length, 0);
    const now = heights();
    assert.ok(now.every((h, k) => Math.abs(h - start[k]) < 0.011));
    assert.equal((await call('undo')).isError, false);
    assert.equal(ctx.p.area.entrances.length, 1);
});

test('a pit goes down on flat ground the way it is told', async () => {
    const r = await call('draw_entrance', { at: { x: 15, y: 15 }, kind: 'sinkhole', into_deg: 90 });
    assert.equal(r.isError, false, r.error);
    assert.equal(r.entrance.approach, 'spiral');
    assert.ok(r.entrance.floor_m < 3);
});

test('it says when nobody can get to the mouth', async () => {
    const ledge = await call('draw_entrance', { at: { x: 44, y: 5 } });
    assert.equal(ledge.isError, false, ledge.error);
    assert.ok(
        ledge.notes?.some(n => /can’t get to its mouth: ground \d+ degrees steep/.test(n)),
        JSON.stringify(ledge),
    );
    const plain = await call('draw_entrance', { at: { x: 44, y: 45 } });
    assert.ok(!plain.notes?.some(n => /get to its mouth/.test(n)), JSON.stringify(plain));
});
