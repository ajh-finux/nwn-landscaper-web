// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// paint_lights against a fake engine: a look or named colours on the tiles meant and no others, turned off again, undone in one
// step, and a word when the area has daylight.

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
const lit = () => {
    const a = ctx.p.area,
        out = [];
    for (let y = 0; y < a.tilesY; y++) for (let x = 0; x < a.tiles; x++) if (a.lightAt(x, y).some(Boolean)) out.push(`${x},${y}`);
    return out;
};

before(async () => {
    const area = Area.create('vale', 6, 'flat', 5);
    engine = await fakeEngine(area);
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: area.name });
});
after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('a look lights the tiles under its points, and undo takes it back', async () => {
    const r = await call('paint_lights', {
        look: 'village',
        points: [
            { x: 12, y: 8 },
            { x: 45, y: 45 },
        ],
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    assert.deepEqual(r.lights, ['Pale orange', 'Pale dark orange']);
    assert.equal(r.tiles_lit, '2 of 36');
    assert.deepEqual(lit(), ['1,0', '4,4']);
    assert.ok(r.by_day, 'a day area is told so');
    assert.equal((await call('session_info')).tiles_lit, 2);
    await call('undo');
    assert.deepEqual(lit(), []);
});

test('a region lights the tiles with their middle in it, all lights every one, and none turns them off', async () => {
    let r = await call('paint_lights', { colours: ['dark blue'], region: { x0: 0, y0: 0, x1: 20, y1: 14 } });
    assert.deepEqual(r.lights, ['Dark blue', 'Black (off)']);
    assert.deepEqual(lit(), ['0,0', '1,0']);
    r = await call('paint_lights', { colours: [31, 'Dark orange'], all: true });
    assert.equal(r.tiles_lit, '36 of 36');
    assert.deepEqual(ctx.p.area.lightAt(3, 3), [31, 29]);
    r = await call('paint_lights', { look: 'none', all: true });
    assert.equal(r.tiles_lit, '0 of 36');
    assert.equal(r.by_day, undefined);
});

test('what it can’t do it refuses, and says what there is', async () => {
    assert.match((await call('paint_lights', { colours: ['mauve'], all: true })).error, /no tile light colour mauve.*Pale orange/);
    assert.match((await call('paint_lights', { look: 'moon' })).error, /say where/);
    assert.match((await call('paint_lights', { look: 'moon', all: true, points: [{ x: 1, y: 1 }] })).error, /say where/);
    assert.match((await call('paint_lights', { all: true })).error, /`look`/);
    assert.match((await call('paint_lights', { look: 'moon', region: { x0: 1, y0: 1, x1: 3, y1: 3 } })).error, /10 m/);
    assert.ok((await call('paint_lights', { look: 'moon', points: [{ x: 500, y: 5 }] })).error);
    assert.deepEqual(lit(), []);
});
