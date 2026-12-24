// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// new_area against a fake engine that keeps a new area as the real one does: made as New area makes it, from any start, saved
// with new=1, joined, and refused when the name is taken unless `replace`.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { START_GROUPS } = await import('../../js/makearea.js');
const { shareEdits } = await import('../../js/edits.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx;
const saves = [];
/** The kind of area each start makes, where it isn't the surface. */
const KINDS = { cave: 'underground', 'descending-cave': 'underground', geomorphs: 'underground', interior: 'interior' };

const call = async (name, args) => {
    const r = await callTool(ctx, name, args);
    return { ...JSON.parse(r.content[0].text), isError: !!r.isError };
};

before(async () => {
    engine = await fakeEngine(Area.create('old', 8, 'flat', 5));
    const { e } = engine;
    e.routes = (method, u, body) => {
        if (method === 'GET' && u.pathname === '/api/things-meta')
            return {
                body: { kinds: [], template: { _note: 'x', scripts: { OnEnter: 'my_enter' }, weather: { rain: 0, snow: 0, wind: 0 } } },
            };
        if (u.pathname === '/api/skies')
            return { body: { skies: [{ id: 'golden-haze', name: 'Golden haze', preset: 'golden' }], game: [] } };
        if (method !== 'PUT' || u.pathname !== '/api/save') return null;
        saves.push(u.search);
        const name = u.searchParams.get('name');
        if (e.people.size && name === e.name) return { status: 409, body: { error: `${name} is shared live` } };
        if (name === e.name && u.searchParams.get('replace') !== '1')
            return { status: 409, body: { error: `there is already an area called ${name}` } };
        Object.assign(e, { name, text: body, log: [], savedSeq: 0 });
        return { body: { saved: 1, version: 'v1' } };
    };
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('new_area makes a blank area from the project’s template, saves it and joins it', async () => {
    const r = await call('new_area', { name: 'coast', tiles: 6, tiles_up: 4, height: 12, module: 'valley' });
    assert.equal(r.isError, false, r.error);
    assert.deepEqual(
        [r.area, r.start, r.module, r.size_m, r.ground_m],
        ['coast', 'flat', 'valley', { east: 60, north: 40 }, { low: 12, high: 12 }],
    );
    assert.equal(saves.at(-1), '?name=coast&new=1');
    const a = ctx.p.area;
    assert.equal(a.name, 'coast');
    assert.equal(a.settings.scripts.OnEnter, 'my_enter');
    assert.equal(a.settings.tag, 'coast');
    assert.equal(a.settings._note, undefined);
    assert.equal(a.origin.kind, 'new');
    assert.equal(
        (await call('stroke', { tool: 'raise', points: [{ x: 20, y: 20 }], radius: 4 })).isError,
        false,
        'it can be edited at once',
    );
});

test('a taken name is refused, and replaced when asked, though this participant is in it', async () => {
    assert.match((await call('new_area', { name: 'coast' })).error, /shared live|already/);
    assert.equal(ctx.p.area.name, 'coast', 'still in the area it was in');
    const r = await call('new_area', { name: 'coast', start: 'hills', replace: true });
    assert.equal(r.isError, false, r.error);
    assert.ok(r.ground_m.high > r.ground_m.low);
    assert.equal(ctx.p.area.tiles, 8);
});

test('with people in it, an area is replaced once one of them says yes, for everyone', async () => {
    const { e } = engine;
    const ann = makeServer(engineAt(engine.url), { name: 'Ann' }).ctx.p;
    ann.share.h.kind = undefined;
    // (one session's edits a process: this participant's, not Ann's)
    shareEdits(ctx.p.share);
    assert.deepEqual(await ann.join('coast'), {});
    await ctx.p.until(() => ctx.p.share.people.length === 2, 5000);
    const heard = async text => {
        await ann.say(text);
        await ctx.p.until(() => ctx.p.said.at(-1)?.text === text, 5000);
    };
    const over = () => call('new_area', { name: 'coast', tiles: 5, replace: true });
    await heard('yes, lovely');
    let r = await over();
    assert.match(r.asked, /May I start coast over\?/, JSON.stringify(r));
    assert.match((await over()).note, /no answer yet/);
    await heard('no, keep it');
    assert.match((await over()).error, /Ann said: no, keep it/);
    assert.equal(ctx.p.area.tiles, 8, 'still the old one');
    await heard('ok, start over');
    // (a new change is saved with the old area before it goes)
    r = await call('stroke', { tool: 'raise', points: [{ x: 20, y: 20 }], radius: 4 });
    assert.equal(r.isError, false, r.error);
    let old = null;
    e.replacing = text => (old = text);
    r = await over();
    assert.equal(r.isError, false, r.error);
    assert.deepEqual([r.tiles.east, ctx.p.area.tiles, r.note], [5, 5, 'It took the old one\u2019s place for everyone here.']);
    assert.ok(await ann.until(() => ann.share.status === 'live' && ann.area?.tiles === 5, 5000), 'Ann has the new one');
    assert.match(ann.notes.join(), /Claude put a new area in the place of this one: loading it/);
    assert.ok(Area.fromJSON(JSON.parse(old)).heightAt(20, 20) > ctx.p.area.heightAt(20, 20), 'the old one with its last change');
    // Nothing of the old one can be undone into it, and both go on in the new.
    assert.match((await call('undo')).error, /nothing/i);
    r = await call('stroke', { tool: 'raise', points: [{ x: 20, y: 20 }], radius: 4 });
    assert.equal(r.isError, false, r.error);
    assert.ok(await ann.until(() => ann.area.heightAt(20, 20) > 5, 5000), 'and hear of each other');
    assert.match((await over()).asked, /May I/, 'one yes, one replacement');
    await ann.leave();
    await ctx.p.until(() => ctx.p.share.people.length === 1, 5000);
    assert.equal(e.people.size, 1);
});

test('every start of New area makes an area, a landscape at its own size and painted from the library', async () => {
    for (const { value } of START_GROUPS.flatMap(g => g.starts)) {
        const r = await call('new_area', { name: 'each', start: value, replace: true });
        assert.equal(r.isError, false, `${value}: ${r.error}`);
        assert.equal(r.problem, undefined, value);
        assert.equal(r.kind, KINDS[value] ?? 'surface', value);
        if (value === 'canyon') assert.deepEqual(r.tiles, { east: 16, north: 12 });
        if (value === 'canyon') assert.equal(ctx.p.area.atmosphere.sky, 'golden-haze', 'the installed sky, not the game’s row');
        if (value === 'lake-valley') assert.equal(ctx.p.area.water.length, 1);
    }
    const { starts } = await call('list_starters', {});
    assert.equal(starts.length, 11);
    assert.deepEqual(starts.find(s => s.start === 'canyon').tiles, [16, 12]);
});

test('a landscape too small for its descent says so', async () => {
    const r = await call('new_area', { name: 'small', start: 'descending-cave', tiles: 3 });
    assert.equal(r.isError, false, r.error);
    assert.match(r.problem, /Too small for the sample descent/);
});

test('a cave starts with its floor at the height asked for, and a dig that opens nothing says so', async () => {
    const r = await call('new_area', { name: 'cave', start: 'cave', height: 20, replace: true });
    assert.equal(r.isError, false, r.error);
    assert.deepEqual([r.floor_m, r.roof_m], [20, 26]);
    assert.match(r.next, /solid rock up to 26 m/);
    const dig = to => call('stroke', { tool: 'dig', points: [{ x: 40, y: 40 }], radius: 5, texture: 'dirt', flatten_to: to });
    assert.match((await dig(26)).warning, /nothing opened/);
    assert.equal((await dig(20)).warning, undefined);
    // The roof, chosen at the start and raised later over what is dug.
    const tall = await call('new_area', { name: 'cave', start: 'cave', height: 20, roof_height: 10, replace: true });
    assert.equal(tall.isError || tall.replaced === false, false, tall.error ?? tall.note);
    assert.deepEqual([tall.floor_m, tall.roof_m], [20, 30]);
    assert.equal((await dig(20)).warning, undefined);
    assert.equal((await call('set_roof', { height: 14 })).isError, false);
    assert.deepEqual([ctx.p.area.roof, Math.round(ctx.p.area.heightAt(40, 40))], [34, 20]);
    // (a live session's undo of it: the rock back down with the roof)
    await call('undo');
    assert.deepEqual([ctx.p.area.roof, ctx.p.area.rock, ctx.p.area.heights[0], Math.round(ctx.p.area.heightAt(40, 40))], [30, 10, 30, 20]);
    assert.match((await call('set_roof', {})).error, /give a/);
    const own = await call('new_area', { name: 'cave', start: 'descending-cave', height: 20, replace: true });
    assert.match(own.height_note, /changed nothing/);
});
