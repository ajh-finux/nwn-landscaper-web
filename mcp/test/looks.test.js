// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// list_looks and set_look against a fake engine with one sky pack: a look brings its own sky where it is installed, what is left
// out stays, names find rows, and what a roof can't have is refused.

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
const routes = (_method, u) =>
    ({
        '/api/skies': {
            body: {
                skies: [
                    { id: 'dawn-haze', name: 'Dawn haze', preset: 'dawn' },
                    { id: 'ls-evening', name: 'Evening', preset: 'dusk' },
                ],
                game: [
                    { row: 1, name: 'Grass Clear' },
                    { row: 2, name: 'Grass Storm' },
                ],
            },
        },
        '/api/area-lists': {
            body: {
                music: [
                    { row: 5, name: 'Forest Day 1' },
                    { row: 6, name: 'Forest Day 2' },
                    { row: 9, name: 'City Docks' },
                ],
                ambient: [{ row: 3, name: 'Sea waves' }],
            },
        },
    })[u.pathname] ?? null;

const start = async area => {
    engine = await fakeEngine(area);
    engine.e.routes = routes;
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: area.name });
};
const stop = async () => {
    await ctx.p.leave();
    await engine.close();
};

before(() => start(Area.create('vale', 6, 'flat', 5)));
after(stop);

test('list_looks says the sky each look gets here, and finds music by a word', async () => {
    const r = await call('list_looks');
    const sky = id => r.looks.find(l => l.look === id).sky;
    assert.deepEqual([sky('dawn'), sky('dusk'), sky('cave')], ['dawn-haze', 'ls-evening', null]);
    assert.deepEqual(
        r.skies.map(s => s.sky),
        ['dawn-haze', 'ls-evening', 1, 2],
    );
    assert.equal(r.now.look, 'clear');
    const m = await call('list_looks', { music: 'forest' });
    assert.deepEqual([m.music.found, m.music.rows[0], m.looks], [2, { row: 5, name: 'Forest Day 1' }, undefined]);
});

test('a look, weather and music are one undo step, and what is left out stays', async () => {
    await call('set_look', { grass: {} });
    const r = await call('set_look', {
        look: 'dawn',
        weather: { rain: 20 },
        music: { day: 'city docks' },
        sound: { day: 'sea', day_volume: 60 },
    });
    assert.equal(r.isError, false, r.error);
    const a = ctx.p.area;
    assert.deepEqual([a.atmosphere.preset, a.atmosphere.sky, a.atmosphere.skyRow], ['dawn', 'dawn-haze', undefined]);
    assert.deepEqual(a.atmosphere.grass, { on: true, density: 5, height: 0.9 }, 'a look leaves the grass');
    assert.deepEqual([a.settings.weather.rain, a.settings.music.day, a.settings.ambient.day, a.settings.ambient.dayVol], [20, 9, 3, 60]);
    await call('set_look', { weather: { wind: 2 } });
    assert.deepEqual([a.settings.weather, a.settings.music.day], [{ rain: 20, wind: 2 }, 9]);
    await call('undo');
    await call('undo');
    assert.equal(ctx.p.area.atmosphere.preset, 'clear');
    assert.ok(!ctx.p.area.settings?.weather?.rain);
});

test('a sky by name or row, water, and light by hand', async () => {
    const r = await call('set_look', { sky: 'Grass Storm', water: 'murky', sun: { diffuse: '#ffcc88', fog_amount: 12 } });
    assert.equal(r.isError, false, r.error);
    assert.deepEqual([r.now.sky, r.now.water, r.now.look, r.now.sun.fogAmount], ['Grass Storm', 'murky', 'custom', 12]);
    assert.equal((await call('set_look', { sky: 'dawn haze' })).now.sky, 'Dawn haze');
    assert.equal(ctx.p.area.atmosphere.skyRow, undefined);
    assert.equal((await call('set_look', { water: 'murky' })).changed, false, 'no edit when it is so already');
});

test('an evening that stays has an evening sky, and the answer says so', async () => {
    await call('set_look', { music: { day: 'city docks' }, sound: { day: 'sea', day_volume: 60 } });
    const sounds = structuredClone(ctx.p.area.settings);
    const { now } = await call('set_look', { look: 'dusk', time: 'day' });
    assert.deepEqual([now.look, now.started_from, now.sky], ['custom', 'dusk', 'Evening']);
    assert.equal(now.sky_in_game, 'an evening sky at every hour');
    assert.equal(now.sky_note, undefined);
    assert.deepEqual(ctx.p.area.settings, sounds, 'a look leaves the music and sound');
    // Changed again, it still says where it started.
    assert.equal((await call('set_look', { sun: { fog_amount: 5 } })).now.started_from, 'dusk');
    // A plain day over evening light is said, with the sky that goes with it.
    const off = (await call('set_look', { sky: 'Grass Clear' })).now;
    assert.match(off.sky_in_game, /^its day at every hour, never its dawn or dusk/);
    assert.match(off.sky_note, /dusk.*sky "ls-evening" goes with it/);
    const clear = (await call('set_look', { look: 'clear' })).now;
    assert.deepEqual([clear.started_from, clear.sky_note], [undefined, undefined]);
});

test('a look changed by hand says which it started from', async () => {
    const said = async args => (({ look, started_from }) => [look, started_from])((await call('set_look', args)).now);
    assert.deepEqual(await said({ look: 'dusk' }), ['dusk', undefined]);
    assert.deepEqual(await said({ time: 'day' }), ['custom', 'dusk']);
    assert.deepEqual(await said({ sun: { fog_amount: 5 } }), ['custom', 'dusk']);
});

test('what isn’t there, or could be several, is refused', async () => {
    const no = async (args, why) => assert.match((await call('set_look', args)).error, why);
    await no({}, /give a `look`/);
    await no({ sky: 'mars' }, /no sky called mars/);
    await no({ music: { day: 'forest' } }, /2 are called forest: Forest Day 1 \(5\)/);
    await no({ music: { day: 77 } }, /no music in row 77/);
    await no({ sun: { fog: 'grey' } }, /#rrggbb/);
});

test('under a roof there is no sky or weather', async () => {
    await stop();
    await start(Area.create('deep', 6, 'cave', 5));
    assert.match((await call('set_look', { look: 'torchlit', weather: { rain: 5 } })).error, /under a roof/);
    assert.equal((await call('set_look', { look: 'torchlit' })).now.sky, 'none: under a roof');
});
