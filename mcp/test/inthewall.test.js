// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What is placed in a cave's wall is named as it is placed, with the nearest floor, and in the review.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { inRock } = await import('../review.js');
const { fakeEngine } = await import('./fakeengine.js');

/** A cave of 60 by 60 m: a hall with its floor at 5 m from x = 20 to 40 m, its east wall rising over 2.5 m, rock all round. */
function cave() {
    const a = Area.create('den', 6, 'flat', 5);
    a.kind = 'underground';
    a.roof = 20;
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const x = i * 0.625,
                y = j * 0.625;
            const h = x >= 20 && y >= 15 && y <= 45 ? 5 + 15 * Math.max(0, Math.min(1, (x - 40) / 2.5)) : 20;
            a.heights[j * a.nx + i] = h;
        }
    return a;
}

let engine, ctx;
const call = async (name, args = {}) => JSON.parse((await callTool(ctx, name, args)).content[0].text);
const torch = (x, y) => ({ kind: 'placeable', blueprint: 'plc_freetorch', x, y });

before(async () => {
    engine = await fakeEngine(cave());
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: 'den' });
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('a torch in the rock and one on the wall’s face are named, one on the floor beside the wall is not', async () => {
    const r = await call('add_things', { things: [torch(50, 30), torch(41, 30), torch(39, 30)] });
    assert.equal(r.changed, true, r.error);
    assert.deepEqual(
        r.in_the_wall.map(s => s.id),
        [r.added[0], r.added[1]],
    );
    assert.match(r.in_the_wall[0].why, /inside the solid rock/);
    assert.match(r.in_the_wall[1].why, /on the wall's face, [\d.]+ m over the floor/);
    const [x, y] = r.in_the_wall[0].nearest_floor;
    assert.ok(x > 37 && x < 40 && Math.abs(y - 30) < 1, `${x}, ${y}`);
});

test('moving it out clears the note, moving it in brings it', async () => {
    const [{ id }] = ctx.p.area.things;
    assert.equal((await call('edit_thing', { id, x: 30, y: 30 })).in_the_wall, undefined);
    assert.equal((await call('edit_thing', { id, x: 10, y: 30 })).in_the_wall[0].id, id);
});

test('an object wholly in the rock is named; one half in it dresses the wall', async () => {
    const r = await call('place_objects', {
        objects: [
            { model: 'plc_rock', x: 50, y: 30 },
            { model: 'plc_rock', x: 42.2, y: 30, scale: 4 },
        ],
    });
    assert.equal(r.changed, true, r.error);
    assert.deepEqual(
        r.in_the_wall.map(s => s.id),
        [r.added[0]],
    );
});

test('a door, a sound and anything outdoors are left alone', () => {
    const a = cave(),
        at = kind => ({ id: 1, kind, x: 50, y: 30 });
    assert.equal(inRock(a, { things: [at('door'), at('sound'), at('creature')] }).length, 1);
    a.kind = 'surface';
    assert.deepEqual(inRock(a, { things: [at('creature')] }), []);
});
