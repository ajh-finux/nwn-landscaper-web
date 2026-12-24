// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// fill_ambience, place_ambience and clear_ambience against a fake engine with a small particle pack: mist goes on the water, a
// kind with no place says where it belongs, a bird stands where it is put and flies with the wind, and undo takes each back.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx;
let pack = true;

const call = async (name, args = {}) => {
    const r = await callTool(ctx, name, args);
    return { ...JSON.parse(r.content[0].text), isError: !!r.isError };
};
const kind = (id, live) => ({ id, name: id, where: `where ${id} goes`, shows: 'always', live });

before(async () => {
    const area = Area.create('vale', 8, 'flat', 5);
    engine = await fakeEngine(area);
    engine.e.routes = (_method, u) =>
        u.pathname === '/api/particles' && pack
            ? { body: { kinds: [kind('mist', { day: 18, night: 18 }), kind('snow', { day: 56, night: 56 }), kind('crows', {})] } }
            : null;
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: area.name });
    const lake = await call('draw_lake', {
        anchors: [
            { x: 20, y: 20 },
            { x: 60, y: 20 },
            { x: 60, y: 60 },
            { x: 20, y: 60 },
        ],
        depth: 2,
        level: 4.5,
    });
    assert.ok(lake.changed, JSON.stringify(lake));
});
after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('fill puts mist on the water, says where snow belongs, and undo takes it back', async () => {
    const r = await call('fill_ambience', { kinds: ['mist', 'snow'], seed: 7 });
    assert.equal(r.changed, true, JSON.stringify(r));
    const a = ctx.p.area;
    assert.ok(r.placed.mist > 3, JSON.stringify(r));
    for (const p of a.ambience) {
        const { i, j } = a.sampleAt(p.x, p.y);
        assert.ok(!Number.isNaN(a.waterLevel[j * a.nx + i]), `mist at ${p.x}, ${p.y} is on water`);
    }
    assert.equal(r.particles_alive.day, 18 * r.placed.mist);
    assert.equal(r.cost_no_particles, undefined);
    assert.match(r.no_place_for.snow, /where snow goes/);
    assert.deepEqual((await call('session_info')).ambience.placed, r.placed);
    await call('undo');
    assert.equal(a.ambience.length, 0);
});

test('a bird stands at its point and flies with the wind, one is enough, and erase and clear take it away', async () => {
    const at = { x: 40, y: 70 };
    let r = await call('place_ambience', { kind: 'crows', points: [at], wind: 'north' });
    assert.equal(r.added, 1, JSON.stringify(r));
    assert.deepEqual(r.particles_alive, { day: 0, night: 0 });
    assert.match(r.cost_no_particles, /^crows: in the game all the same/);
    const p = ctx.p.area.ambience[0];
    assert.deepEqual([p.x, p.y, p.bearing], [40, 70, 1.57]);
    r = await call('place_ambience', { kind: 'crows', points: [{ x: 45, y: 70 }] });
    assert.equal(r.added, 0);
    assert.match(r.note, /too near/);
    r = await call('place_ambience', { kind: 'crows', points: [at], radius: 5, erase: true });
    assert.equal(r.removed, 1);
    await call('place_ambience', { kind: 'crows', points: [at] });
    r = await call('clear_ambience');
    assert.equal(r.removed, 1);
    assert.deepEqual(r.placed, {});
    assert.equal((await call('clear_ambience')).changed, false);
});

test('an unknown kind names the ones there are, and an engine without a pack says so', async () => {
    assert.match(
        (await call('place_ambience', { kind: 'bats', points: [{ x: 5, y: 5 }] })).error,
        /no kind bats: there are mist, snow, crows/,
    );
    pack = false;
    ctx.lib.kinds = null;
    assert.match((await call('fill_ambience', { kinds: ['mist'] })).error, /no particle pack/);
    pack = true;
});

test('embers rise over a campfire placed as a thing, as over one placed as an object', async () => {
    const was = engine.e.routes;
    engine.e.routes = (method, u) => {
        if (u.pathname === '/api/particles') return { body: { kinds: [kind('embers', { day: 9, night: 9 })] } };
        if (u.pathname === '/api/blueprint-model')
            return { body: { model: u.searchParams.get('resref') === 'plc_campfr' ? 'plc_i06' : null } };
        return was(method, u);
    };
    const list = ctx.lib.placeableList;
    ctx.lib.placeableList = async () => [{ model: 'plc_i06', name: 'Campfire', label: 'Campfire' }];
    ctx.lib.kinds = null;
    try {
        const at = { x: 12, y: 70 };
        await call('add_things', { things: [{ kind: 'placeable', blueprint: 'plc_campfr', ...at }] });
        const r = await call('fill_ambience', { kinds: ['embers'] });
        assert.equal(r.placed.embers, 1, JSON.stringify(r));
        const p = ctx.p.area.ambience.find(p => p.kind === 'embers');
        assert.ok(Math.hypot(p.x - at.x, p.y - at.y) < 1);
    } finally {
        engine.e.routes = was;
        ctx.lib.placeableList = list;
        ctx.lib.kinds = null;
        await call('clear_ambience');
    }
});
