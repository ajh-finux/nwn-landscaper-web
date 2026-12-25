// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// add_things and edit_thing set what list_blueprints offers: a creature's look and its name, as the export reads them.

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

before(async () => {
    engine = await fakeEngine(Area.create('farm', 3, 'flat', 5));
    const at = engineAt(engine.url),
        get = at.get;
    const kinds = [
        { kind: 'creature', fields: [{ label: 'Appearance_Type', type: 'w' }] },
        { kind: 'trigger', fields: [{ label: 'LinkedTo', type: 's' }] },
    ];
    at.get = path => (path === '/api/things-meta' ? { status: 200, body: { kinds } } : get(path));
    ctx = makeServer(at, { name: 'Claude' }).ctx;
    await call('join_area', { area: 'farm' });
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('a look from list_blueprints is placed with its fields and the name players see', async () => {
    const r = await call('add_things', {
        things: [{ kind: 'creature', blueprint: 'nw_raven', x: 5, y: 5, name: 'Child, Female', fields: { Appearance_Type: 242 } }],
    });
    assert.equal(r.changed, true, r.error);
    const t = ctx.p.area.things[0];
    assert.deepEqual([t.name, t.fields], ['Child, Female', { Appearance_Type: 242 }]);
    const seen = await call('inspect_region', { region: { x0: 0, y0: 0, x1: 10, y1: 10 } });
    assert.deepEqual([seen.things.listed[0].name, seen.things.listed[0].fields], ['Child, Female', { Appearance_Type: 242 }]);
});

test('edit_thing changes them, and null gives the blueprint’s own back', async () => {
    const { id } = ctx.p.area.things[0];
    const thing = () => ctx.p.area.things.find(t => t.id === id);
    assert.equal((await call('edit_thing', { id, name: 'Boy', fields: { Appearance_Type: 241 } })).changed, true);
    assert.deepEqual([thing().name, thing().fields], ['Boy', { Appearance_Type: 241 }]);
    assert.equal((await call('edit_thing', { id, fields: { Appearance_Type: null } })).changed, true);
    assert.equal(thing().fields, undefined);
});

test('a field the export would refuse is refused at once, naming those there are', async () => {
    const things = ctx.p.area.things.length;
    const r = await call('add_things', { things: [{ kind: 'creature', blueprint: 'nw_cow', x: 5, y: 5, fields: { Appearance: 3 } }] });
    assert.match(r.error, /a creature has no Appearance to set here: Appearance_Type/);
    assert.equal(ctx.p.area.things.length, things);
});

test('scatter with creatures places looks along a stroke, at most 20 a call, and its erase takes only creatures', async () => {
    const points = Array.from({ length: 12 }, (_, k) => ({ x: 2 + k * 2.3, y: 15 }));
    const r = await call('scatter', {
        points,
        radius: 12,
        seed: 4,
        creature_density: 1,
        creatures: [{ blueprint: 'nw_raven', name: 'Stag', fields: { Appearance_Type: 242 } }],
    });
    assert.equal(r.changed, true, r.error);
    assert.ok(r.creatures_added.length >= 3 && r.creatures_added.length <= 20, `${r.creatures_added.length}`);
    const added = ctx.p.area.things.filter(t => r.creatures_added.includes(t.id));
    assert.ok(added.every(t => t.kind === 'creature' && t.name === 'Stag' && t.fields.Appearance_Type === 242));
    const wrong = await call('scatter', { points, radius: 5, creatures: [{ blueprint: 'nw_cow', fields: { Appearance: 3 } }] });
    assert.match(wrong.error, /a creature has no Appearance/);
    await call('add_things', { things: [{ kind: 'waypoint', x: 15, y: 15 }] });
    const herd = ctx.p.area.things.filter(t => t.kind === 'creature').length;
    const gone = await call('scatter', { points: [{ x: 15, y: 15 }], radius: 30, erase: true, creatures: [] });
    assert.equal(gone.creatures_removed, herd);
    assert.deepEqual(
        ctx.p.area.things.map(t => t.kind),
        ['waypoint'],
    );
});
