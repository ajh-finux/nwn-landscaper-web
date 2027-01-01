// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The MCP server against a fake engine (fakeengine.js), driven by the SDK's own client: it joins as an AI, its edits and a
// person's (an editor's share.js, as the page runs it) end with the same area in both, its map is a PNG of the size asked,
// chat goes both ways, look_in_game waits for its job, input out of bounds is refused by the schema, and a wide object moves alike
// in every editor whether or not it has the models.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
const { Area, SPACING } = await import('../../js/area.js');
const { Share, fingerprint } = await import('../../js/share.js');
const { startCommand, endCommand, counters, applyCommand } = await import('../../js/commands.js');
const { engineAt } = await import('../engine.js');
const { footPoints } = await import('../../js/footing.js');
const { makeServer } = await import('../serve.js');
const { decodePng } = await import('../png.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, client, ctx, human;
const start = Area.create('town', 3, 'flat', 5);

/** A person's editor: share.js with the engine's own transport, edits applied here and sent as the page sends them. */
function editor(url, name) {
    const h = { area: start, said: [] };
    h.share = new Share({
        transport: engineAt(url).transport,
        area: () => h.area,
        replace: a => {
            h.area = a;
        },
        editing: () => false,
        say: t => h.said.push(t),
        chat: list => h.said.push(...list.map(m => `${m.by}: ${m.text}`)),
    });
    h.edit = cmd => {
        const a = h.share.area,
            was = counters(a),
            run = startCommand(a, cmd);
        endCommand(a, run);
        h.share.done(a, run, was);
    };
    h.name = name;
    return h;
}

/** Tool `name`'s answer: its JSON, and its images. */
async function call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content.find(c => c.type === 'text')?.text ?? '{}';
    let v;
    try {
        v = JSON.parse(text);
    } catch {
        v = { error: text };
    }
    return { ...v, isError: !!r.isError, images: r.content.filter(c => c.type === 'image') };
}

/** Waits until `ok()` holds, up to `ms`. */
async function until(ok, ms = 5000) {
    const end = Date.now() + ms;
    while (!ok()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 20));
    }
}

before(async () => {
    engine = await fakeEngine(start);
    human = editor(engine.url, 'Ann');
    await human.share.start('Ann');
    await until(() => human.share.status === 'live');
    const made = makeServer(engineAt(engine.url), { name: 'Claude' });
    ctx = made.ctx;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await made.server.connect(a);
    client = new Client({ name: 'test', version: '1' });
    await client.connect(b);
});

after(async () => {
    await client.close();
    await ctx.p.leave();
    await human.share.stop();
    await engine.close();
});

test('the AI joins as an agent and the person sees it marked as one', async () => {
    const tools = (await client.listTools()).tools.map(t => t.name);
    for (const t of [
        'session_info',
        'view_map',
        'inspect_region',
        'stroke',
        'fill_shape',
        'draw_road',
        'remove_road',
        'draw_stream',
        'draw_lake',
        'draw_coast',
        'remove_stream',
        'draw_bridge',
        'find_game_textures',
        'remove_bridge',
        'draw_wall',
        'remove_wall',
        'draw_cliff',
        'remove_cliff',
        'draw_forest_edge',
        'remove_forest_edge',
        'draw_waterfall',
        'remove_waterfall',
        'draw_megalith',
        'place_objects',
        'age_objects',
        'level_objects',
        'scatter',
        'add_things',
        'set_area',
        'set_roof',
        'undo',
        'chat_send',
        'wait_for_chat',
        'look_in_game',
    ])
        assert.ok(tools.includes(t), t);
    const r = await call('join_area', { area: 'town' });
    assert.equal(r.error, undefined, JSON.stringify(r));
    assert.deepEqual(r.size_m, { east: 30, north: 30 });
    assert.deepEqual(
        r.participants.map(p => [p.name, p.kind, p.you]),
        [
            ['Ann', 'human', false],
            ['Claude', 'agent', true],
        ],
    );
    await until(() => human.share.people.some(p => p.by === 'Claude' && p.kind === 'agent'));
});

test("the AI's edits and the person's, made at once, end with the same area everywhere", async () => {
    // Ann paints while the AI raises a hill near the middle; both go into one order.
    human.edit({
        type: 'stroke',
        tool: 'paint',
        radius: 3,
        strength: 1,
        texture: 'dirt',
        softness: 0,
        points: [{ x: 16, y: 14, dt: 0.1 }],
    });
    const hill = await call('stroke', { tool: 'raise', points: [{ x: 15, y: 15 }], radius: 6, strength: 1, repeat: 10 });
    assert.equal(hill.changed, true, JSON.stringify(hill));
    assert.ok(hill.seq >= 1);
    assert.ok(hill.heights_m.max > 8.9 && hill.heights_m.max < 9.1, `a 4 m hill on 5 m ground: ${JSON.stringify(hill.heights_m)}`);
    const paint = await call('stroke', { tool: 'paint', points: [{ x: 15, y: 15 }], radius: 2, texture: 'grassMedium', strength: 1 });
    assert.equal(paint.changed, true);
    const placed = await call('place_objects', { objects: [{ model: 'plc_oak', x: 20, y: 20, bearing_deg: 90 }] });
    assert.deepEqual(placed.added, [1]);
    human.edit({ type: 'stroke', tool: 'lower', radius: 2, strength: 1, points: [{ x: 5, y: 5, dt: 0.1 }] });
    await until(() => human.share.seq === engine.e.log.length && ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(engine.e.log.length, 5);
    const replay = Area.fromJSON(start.toJSON());
    for (const x of engine.e.log) applyCommand(replay, x.cmd);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(fingerprint(ctx.p.area), fingerprint(replay), 'the log replayed is the same area');
    const o = ctx.p.area.objects[0];
    // (as a save keeps them, which every editor holds: a bearing to a ten-thousandth, a point to the millimetre)
    assert.ok(Math.abs(o.bearing - Math.PI / 2) <= 5e-5 && Math.abs(o.z - ctx.p.area.groundAt(20, 20)) <= 5e-4, JSON.stringify(o));
    // What the AI sees of it.
    const near = await call('inspect_region', { region: { x0: 12, y0: 12, x1: 18, y1: 18 } });
    assert.ok(near.heights_m.max > 8.9, JSON.stringify(near.heights_m));
    assert.equal(near.textures[0].id, 'grassMedium');
});

test('a building is placed baked, never as a placeable', async () => {
    const inn = { model: '@building:cityinn', x: 22, y: 8 };
    const refused = await call('place_objects', { objects: [{ ...inn, baked: false }] });
    assert.match(refused.error, /baked only/);
    const put = await call('place_objects', { objects: [inn] });
    assert.ok(!put.error, put.error);
    const { added } = put;
    const o = ctx.p.area.objects.find(x => x.id === added[0]);
    assert.equal(o.baked, true);
    assert.ok(!('appearance' in o) || o.appearance === undefined);
    assert.ok((await call('remove_objects', { ids: added })).changed);
});

test('objects are placed aged and aged later, each its own way', async () => {
    const stone = { model: 'plc_oak', x: 21, y: 9 };
    assert.match((await call('place_objects', { objects: [{ ...stone, baked: false, age: { wear: 1 } }] })).error, /only a baked/);
    const { added } = await call('place_objects', {
        objects: [
            { ...stone, age: { wear: 0.5, state: 'ruined' } },
            { ...stone, x: 23 },
            { ...stone, x: 25, baked: false },
        ],
    });
    const at = k => ctx.p.area.objects.find(o => o.id === added[k]);
    assert.equal(at(0).age.wear, 0.5);
    assert.equal(at(0).age.state, 'ruined');
    const r = await call('age_objects', { ids: [...added, 9999], moss: 0.4, state: 'standing' });
    assert.equal(r.changed, true, JSON.stringify(r));
    assert.deepEqual([r.cannot_age, r.not_there], [[added[2]], [9999]]);
    assert.deepEqual([at(0).age.wear, at(0).age.moss, at(0).age.state], [0.5, 0.4, undefined]);
    assert.notEqual(at(0).age.seed, at(1).age.seed);
    assert.equal(at(2).age, undefined);
    const listed = (await call('inspect_region', { x0: 20, y0: 8, x1: 24, y1: 10 })).objects.listed;
    assert.equal(listed.find(o => o.id === added[1]).age.moss, 0.4);
    const seed = at(1).age.seed;
    assert.ok((await call('age_objects', { ids: [added[1]], reshuffle: true })).changed);
    assert.notEqual(at(1).age.seed, seed);
    assert.equal((await call('age_objects', { ids: [added[1]], moss: 0.4 })).changed, false);
    assert.ok((await call('age_objects', { ids: added.slice(0, 2), wear: 0, moss: 0 })).changed);
    assert.ok(!('age' in at(0)) && !('age' in at(1)), 'as new again');
    assert.match((await call('age_objects', { ids: [added[2]], ivy: 1 })).error, /only what is baked/);
    assert.ok((await call('remove_objects', { ids: added })).changed);
});

test('a building placed with level_pct levels the ground under it at its door, the same in every editor, and gives it back', async () => {
    const a = ctx.p.area,
        ground = a.heights.slice();
    // (on the side of the hill an earlier test raised, while Ann paints elsewhere)
    human.edit({
        type: 'stroke',
        tool: 'paint',
        radius: 2,
        strength: 1,
        texture: 'dirt',
        softness: 0,
        points: [{ x: 25, y: 25, dt: 0.1 }],
    });
    const put = await call('place_objects', { objects: [{ model: '@building:cityinn', x: 11, y: 15, level_pct: 100 }] });
    assert.ok(!put.error, put.error);
    assert.ok(put.region, 'it says what ground it levelled');
    const o = a.objects.find(x => x.id === put.added[0]);
    assert.deepEqual([o.level.amount, o.level.door], [1, [0, -0.5]]);
    const door = o.levelled.level;
    assert.equal(a.heightAt(11, 15).toFixed(3), door.toFixed(3), 'flat at the door’s height under it');
    assert.equal(o.z, Math.round(door * 1000) / 1000, 'and it stands there');
    await until(() => human.share.seq === engine.e.log.length && ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const half = await call('level_objects', { ids: [o.id, 9999], level_pct: 50 });
    assert.equal(half.changed, true, JSON.stringify(half));
    assert.deepEqual(half.not_there, [9999]);
    assert.equal((await call('level_objects', { ids: [o.id], level_pct: 50 })).changed, false);
    assert.ok((await call('level_objects', { ids: [o.id], level_pct: null })).changed);
    const back = a.objects.find(x => x.id === o.id);
    assert.equal(back.level, undefined);
    const k = Math.round(15 / SPACING) * a.nx + Math.round(11 / SPACING);
    assert.equal(a.heights[k], ground[k], 'off: the ground under it is back');
    await until(() => human.share.seq === engine.e.log.length && ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.ok((await call('remove_objects', { ids: [o.id] })).changed);
});

test('inspect_region and view_map take a rectangle’s corners bare or as a region, and say what is missing', async () => {
    const box = { x0: 12, y0: 12, x1: 18, y1: 18 };
    const bare = await call('inspect_region', box);
    assert.equal(bare.error, undefined);
    assert.deepEqual(bare, await call('inspect_region', { region: box }));
    assert.deepEqual((await call('view_map', box)).region, box);
    // (a small one, and a point, as they are: none of the ground round them)
    const a = ctx.p.area,
        at = (x, y) => Math.round(a.heights[Math.round(y / 0.625) * a.nx + Math.round(x / 0.625)] * 100) / 100;
    const small = await call('inspect_region', { x0: 14.9, y0: 14.9, x1: 15.1, y1: 15.1 });
    assert.deepEqual([small.samples, small.heights_m.min, small.heights_m.max], [1, at(15, 15), at(15, 15)]);
    const spot = await call('inspect_region', { x0: 12.3, y0: 15, x1: 12.3, y1: 15 });
    assert.deepEqual([spot.samples, spot.heights_m.mean], [1, at(12.3, 15)]);
    assert.match((await call('inspect_region', { x0: 1, y0: 1, x1: 5 })).error, /all four of x0, y0, x1 and y1/);
    assert.match((await call('inspect_region')).error, /give the rectangle: x0, y0, x1 and y1/);
});

test('undo takes back only the AI’s own last change', async () => {
    const before = fingerprint(ctx.p.area);
    const r = await call('stroke', { tool: 'raise', points: [{ x: 25, y: 5 }], radius: 2, strength: 1 });
    assert.equal(r.changed, true);
    human.edit({ type: 'stroke', tool: 'paint', radius: 2, strength: 1, texture: 'dirt', softness: 0, points: [{ x: 5, y: 25, dt: 0.1 }] });
    await until(() => ctx.p.share.seq === engine.e.log.length && human.share.seq === engine.e.log.length);
    const u = await call('undo');
    assert.equal(u.changed, true, JSON.stringify(u));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.notEqual(fingerprint(ctx.p.area), before, "Ann's paint stays");
    assert.equal(ctx.p.area.heightAt(25, 5).toFixed(3), '5.000');
});

test('fill_shape paints the inside of its outline for everyone', async () => {
    const r = await call('fill_shape', {
        points: [
            { x: 2, y: 2 },
            { x: 10, y: 2 },
            { x: 10, y: 8 },
            { x: 2, y: 8 },
        ],
        texture: 'sand',
        fade: 1,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(human.share.area.textureAt(6, 5), 'sand');
    assert.notEqual(human.share.area.textureAt(14, 5), 'sand');
});

test('stroke and fill_shape grow cover for everyone, alone or with a texture', async () => {
    const points = [
        { x: 12, y: 12 },
        { x: 28, y: 12 },
        { x: 28, y: 28 },
        { x: 12, y: 28 },
    ];
    let r = await call('fill_shape', { points, fade: 0, cover: 'grass', cover_amount: 20, cover_only: true });
    assert.equal(r.changed, true, JSON.stringify(r));
    const inside = { x0: 14, y0: 14, x1: 26, y1: 26 };
    assert.equal((await call('inspect_region', { region: inside })).cover.grass, 1);
    r = await call('stroke', { tool: 'paint', radius: 16, points: [{ x: 20, y: 20 }], cover: 'none', cover_only: true, softness: 0 });
    assert.equal(r.changed, true, JSON.stringify(r));
    assert.equal((await call('inspect_region', { region: inside })).cover, undefined);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.match((await call('stroke', { tool: 'paint', radius: 2, points: [{ x: 28, y: 5 }] })).error, /texture/);
});

test('edit_by_rule replace repaints one texture with another for everyone, and nothing else', async () => {
    // (the sand fill_shape laid at 2..10, 2..8)
    assert.equal(ctx.p.area.textureAt(6, 5), 'sand');
    const other = ctx.p.area.textureAt(20, 20);
    const r = await call('edit_by_rule', { action: 'replace', from: 'sand', texture: 'grassMedium', fade: 0 });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(human.share.area.textureAt(6, 5), 'grassMedium');
    assert.equal(human.share.area.textureAt(20, 20), other);
    assert.match((await call('edit_by_rule', { action: 'replace', texture: 'sand' })).error, /from and texture/);
});

test('draw_road paints a road for everyone, and remove_road gives the ground back', async () => {
    const before = ctx.p.area.textureAt(20, 12);
    const r = await call('draw_road', {
        anchors: [
            { x: 4, y: 12 },
            { x: 20, y: 12 },
            { x: 27, y: 14 },
        ],
        width: 3,
        texture: 'dirt',
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(human.share.area.textureAt(20, 12), 'dirt');
    const id = (await call('session_info', {})).roads.at(-1).id;
    assert.equal((await call('remove_road', { id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.textureAt(20, 12), before);
    assert.equal(human.share.area.curves.length, 0);
});

test('draw_stream cuts a stream for everyone, and remove_stream gives the ground back', async () => {
    const before = ctx.p.area.groundAt(20, 20);
    const r = await call('draw_stream', {
        anchors: [
            { x: 6, y: 20 },
            { x: 30, y: 20 },
        ],
        width: 3,
        depth: 1,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.ok(human.share.area.groundAt(20, 20) < before - 0.5);
    const id = (await call('session_info', {})).streams.at(-1).id;
    assert.match((await call('remove_stream', { id: 999 })).error, /no stream, lake or coast 999/);
    assert.equal((await call('remove_stream', { id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.groundAt(20, 20), before);
    // Its bed painted, soft at the banks, and the paint gone with it.
    const grass = ctx.p.area.textureAt(18, 20);
    const p = await call('draw_stream', {
        anchors: [
            { x: 6, y: 20 },
            { x: 30, y: 20 },
        ],
        width: 3,
        depth: 1,
        texture: 'sand',
        fade: 0.5,
    });
    assert.equal(p.changed, true, JSON.stringify(p));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(human.share.area.textureAt(18, 20), 'sand');
    const s = (await call('session_info', {})).streams.at(-1);
    assert.deepEqual([s.texture, s.fade], ['sand', 0.5]);
    assert.equal((await call('remove_stream', { id: s.id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.textureAt(18, 20), grass);
});

test('draw_wall builds a wall for everyone, changes only what it is given by id, and remove_wall takes it away', async () => {
    const points = [
        { x: 5, y: 5 },
        { x: 14, y: 8 },
        { x: 25, y: 5 },
    ];
    const r = await call('draw_wall', { points, style: 'rough', height: 0.9 });
    assert.equal(r.changed, true, JSON.stringify(r));
    await human.settled?.();
    const id = r.wall.id;
    assert.equal((await call('session_info')).walls.find(w => w.id === id).style, 'rough');
    const c = await call('draw_wall', { id, height: 1.5 });
    assert.deepEqual([c.wall.style, c.wall.height, c.wall.points], ['rough', 1.5, points.map(p => [p.x, p.y])]);
    const mid = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const g = await call('draw_wall', { id, gates: [{ kind: 'gap', ...mid }] });
    assert.deepEqual([g.wall.gates[0].id, g.wall.gates[0].kind, g.wall.height], [1, 'gap', 1.5], JSON.stringify(g));
    assert.equal((await call('draw_wall', { id, height: 1.2 })).wall.gates.length, 1, 'a gate stays when it isn’t named');
    assert.equal((await call('draw_wall', { id, gates: [] })).wall.gates, undefined);
    const old = await call('draw_wall', { id, wear: 0.5, moss: 0.7 });
    assert.deepEqual([old.wall.wear, old.wall.moss], [0.5, 0.7]);
    assert.equal((await call('draw_wall', { id, height: 1.1 })).wall.moss, 0.7, 'moss stays when it isn’t named');
    assert.equal((await call('draw_wall', { id, wear: 0, moss: 0 })).wall.moss, undefined);
    const slate = await call('draw_wall', { id, look: 'Slate', brightness: 0.8 });
    assert.deepEqual([slate.wall.textures[0], slate.wall.brightness], ['ttu01_rock3', 0.8], JSON.stringify(slate));
    assert.equal((await call('draw_wall', { id, style: 'coursed' })).wall.textures.length, 3, 'stone stays stone');
    assert.match((await call('draw_wall', { id, look: 'autumn' })).error, /dark stone, slate/);
    assert.deepEqual((await call('draw_wall', { id, textures: ['my_rock'] })).wall.textures, ['my_rock']);
    const hedge = await call('draw_wall', { id, style: 'hedge', height: 2.2 });
    assert.equal(hedge.wall.textures, undefined, 'a hedge isn’t made of stone');
    assert.deepEqual([hedge.wall.style, hedge.wall.height], ['hedge', 2.2], JSON.stringify(hedge));
    assert.match((await call('draw_wall', { id, style: 'rail' })).error, /a fence is 0.6 to 1.8 m high/);
    assert.equal((await call('draw_wall', { id, style: 'picket', height: 1.1 })).wall.style, 'picket');
    // A new palisade stands over anyone's head.
    const stockade = await call('draw_wall', {
        points: [
            { x: 5, y: 20 },
            { x: 15, y: 20 },
        ],
        style: 'palisade',
    });
    assert.deepEqual([stockade.wall.style, stockade.wall.height], ['palisade', 2.6], JSON.stringify(stockade));
    assert.equal((await call('draw_wall', { id: stockade.wall.id, height: 3 })).wall.height, 3);
    await call('remove_wall', { id: stockade.wall.id });
    const sharp = await call('draw_wall', { id, corners: [1] });
    assert.deepEqual(sharp.wall.corners, [1], JSON.stringify(sharp));
    assert.equal((await call('draw_wall', { id, corners: [] })).wall.corners, undefined);
    // An end near another wall goes onto it.
    const first = points[0],
        near = { x: first.x + 2, y: first.y + 0.4 },
        t = await call('draw_wall', { points: [near, { x: near.x, y: near.y + 6 }] });
    assert.notDeepEqual(t.wall.points[0], [near.x, near.y], JSON.stringify(t));
    assert.deepEqual(t.wall.points[1], [near.x, near.y + 6]);
    await call('remove_wall', { id: t.wall.id });
    assert.match((await call('draw_wall', { height: 1 })).error, /needs its points/);
    assert.match((await call('draw_wall', { points: [...points, { x: 15, y: 0.5 }, { x: 10, y: 12 }] })).error, /cross itself|too tight/);
    assert.equal((await call('remove_wall', { id })).changed, true);
    assert.match((await call('remove_wall', { id })).error, /no wall/);
});

test('draw_bridge builds a bridge for everyone, changes it by id, and remove_bridge takes it away', async () => {
    const r = await call('draw_bridge', { from: { x: 5, y: 15 }, to: { x: 25, y: 15 }, width: 5, style: 'arch' });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const [b] = human.share.area.bridges;
    assert.deepEqual([b.from, b.to, b.width, b.style, b.rails], [[5, 15], [25, 15], 5, 'arch', true]);
    // (its deck level with the higher bank: the flat ground's)
    assert.equal(b.deck, Math.round(ctx.p.area.groundAt(25, 15) * 1000) / 1000);
    const info = await call('session_info', {});
    assert.equal(info.bridges[0].id, b.id);
    assert.equal(
        (await call('draw_bridge', { id: b.id, from: { x: 5, y: 10 }, to: { x: 25, y: 10 }, deck: 9, rails: false })).changed,
        true,
    );
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.deepEqual(
        human.share.area.bridges.map(x => [x.id, x.from[1], x.deck, x.rails, x.style]),
        [[b.id, 10, 9, false, 'planks']],
    );
    // Aged, a part at a time: what is left out stays, and so do the footsteps it was given in the editor.
    human.edit({ type: 'bridge', bridge: { ...human.share.area.bridges[0], surface: 4 } });
    await until(() => ctx.p.area.bridges[0].surface === 4);
    const over = { id: b.id, from: { x: 5, y: 10 }, to: { x: 25, y: 10 }, deck: 9 };
    assert.equal((await call('draw_bridge', { ...over, age: { wear: 0.6, seed: 7 } })).changed, true);
    assert.equal((await call('draw_bridge', { ...over, age: { moss: 0.4 } })).changed, true);
    await until(() => human.share.area.bridges[0].age?.moss);
    assert.deepEqual(human.share.area.bridges[0].age, { wear: 0.6, moss: 0.4, seed: 7 });
    assert.equal(human.share.area.bridges[0].surface, 4);
    assert.ok((await call('draw_bridge', { ...over, age: { wear: 2 } })).isError, 'more than worn out');
    assert.equal((await call('draw_bridge', { ...over, age: { wear: 0, moss: 0 } })).changed, true);
    await until(() => !human.share.area.bridges[0].age);
    // A kit with no deck height: none saved, so the engine slopes it from bank to bank; everyone gets the same.
    assert.equal((await call('draw_bridge', { id: b.id, from: { x: 5, y: 10 }, to: { x: 25, y: 10 }, style: 'kit:oak' })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.deepEqual(
        human.share.area.bridges.map(x => [x.id, x.deck, x.style]),
        [[b.id, null, 'kit:oak']],
    );
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.match((await call('draw_bridge', { from: { x: 5, y: 10 }, to: { x: 5.5, y: 10 } })).error, /at least 2 m long/);
    assert.ok((await call('draw_bridge', { from: { x: 5, y: 10 }, to: { x: 25, y: 10 }, width: 1.5 })).isError, 'under 2 m wide: refused');
    const rope = await call('draw_bridge', { from: { x: 5, y: 20 }, to: { x: 25, y: 20 }, style: 'rope' });
    assert.equal(rope.changed, true, JSON.stringify(rope));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.bridges.at(-1).style, 'rope');
    assert.ok((await call('draw_bridge', { from: { x: 5, y: 20 }, to: { x: 25, y: 20 }, style: 'vine' })).isError, 'no such style');
    // The game's textures by name and colour, for a bridge's own.
    const woods = await call('find_game_textures', { query: 'wood' });
    assert.deepEqual(woods.textures, [
        { name: 'tcm02_wood01', source: 'game', colour: '#28a03c' },
        { name: 'ttr01_wood02', source: 'game', colour: '#28a03c' },
    ]);
    assert.equal((await call('remove_bridge', { id: human.share.area.bridges.at(-1).id })).changed, true);
    assert.match((await call('remove_bridge', { id: 999 })).error, /no bridge 999/);
    assert.equal((await call('remove_bridge', { id: b.id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.bridges.length, 0);
});

test('draw_lake and draw_coast cut for everyone; remove_stream gives the ground back', async () => {
    const before = ctx.p.area.groundAt(13, 13);
    const r = await call('draw_lake', {
        anchors: [
            { x: 8, y: 8 },
            { x: 18, y: 8 },
            { x: 18, y: 18 },
            { x: 8, y: 18 },
        ],
        depth: 2,
        profile: 'capped',
        floor: 1,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    const c = await call('draw_coast', {
        anchors: [
            { x: 24, y: -5 },
            { x: 24, y: 35 },
        ],
        sea: 'right',
        width: 4,
        depth: 2,
    });
    assert.equal(c.changed, true, JSON.stringify(c));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.ok(Math.abs(human.share.area.groundAt(13, 13) - (before - 1)) < 0.05);
    const info = await call('session_info', {});
    assert.deepEqual([info.lakes.length, info.coasts.length, info.lakes[0].floor, info.coasts[0].sea], [1, 1, 1, 'right']);
    assert.ok(!info.streams.some(s => s.id === info.lakes[0].id));
    for (const id of [info.lakes[0].id, info.coasts[0].id]) assert.equal((await call('remove_stream', { id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.groundAt(13, 13), before);
});

test('draw_road and draw_stream take sections: a square on the road, a pool in the stream, the same for everyone', async () => {
    const r = await call('draw_road', {
        anchors: [
            { x: 4, y: 8 },
            { x: 13, y: 8, section: { width: 10, ease: 0 } },
            { x: 19, y: 8, section: {} },
            { x: 27, y: 8 },
        ],
        width: 2,
        texture: 'dirt',
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(human.share.area.textureAt(16, 12), 'dirt', 'the square');
    assert.notEqual(human.share.area.textureAt(8, 12), 'dirt', 'the road beside it');
    const road = (await call('session_info', {})).roads.at(-1);
    assert.deepEqual(road.anchors[1].section, { width: 10, ease: 0 });
    assert.match(
        (
            await call('draw_road', {
                anchors: [
                    { x: 4, y: 8, section: { width: 5 } },
                    { x: 27, y: 8 },
                ],
                width: 2,
                texture: 'dirt',
            })
        ).error,
        /first or last/,
    );
    assert.equal((await call('remove_road', { id: road.id })).changed, true);
    const before = ctx.p.area.groundAt(18, 22.5);
    const p = await call('draw_stream', {
        anchors: [
            { x: 6, y: 20 },
            { x: 15, y: 20, section: { width: 8, depth: 1.5 } },
            { x: 21, y: 20, section: {} },
            { x: 30, y: 20 },
        ],
        width: 2,
        depth: 0.5,
    });
    assert.equal(p.changed, true, JSON.stringify(p));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.ok(human.share.area.groundAt(18, 22.5) < before - 0.2, 'the pool cut 2.5 m out');
    const s = (await call('session_info', {})).streams.at(-1);
    assert.equal((await call('remove_stream', { id: s.id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(human.share.area.groundAt(18, 22.5), before);
});

test('draw_cliff raises a cliff and a plateau for everyone, and remove_cliff gives the ground back', async () => {
    const sync = () => until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    const before = ctx.p.area.groundAt(15, 18);
    const r = await call('draw_cliff', {
        anchors: [
            { x: 4, y: 16 },
            { x: 26, y: 16 },
        ],
        height: 3,
        width: 6,
        falloff: 2,
        rough: 0,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await sync();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.ok(Math.abs(human.share.area.groundAt(15, 18) - before - 3) < 0.01, 'its left (north) side up 3 m');
    const c = (await call('session_info', {})).cliffs.at(-1);
    assert.deepEqual([c.side, c.width, c.height, c.falloff, c.rough, c.closed], ['left', 6, 3, 2, 0, false]);
    assert.match((await call('remove_cliff', { id: 999 })).error, /no cliff 999/);
    const withSection = [
        { x: 4, y: 16 },
        { x: 15, y: 16, section: { width: 10 } },
        { x: 26, y: 16 },
    ];
    assert.match((await call('draw_cliff', { anchors: withSection, height: 3, width: 6 })).error, /section/, 'a cliff has no sections');
    assert.match(
        (await call('draw_forest_edge', { anchors: withSection, models: ['plc_oak'], spacing: 2 })).error,
        /section/,
        'nor a forest edge',
    );
    assert.equal((await call('remove_cliff', { id: c.id })).changed, true);
    await sync();
    assert.equal(human.share.area.groundAt(15, 18), before);
    const flat = ctx.p.area.groundAt(14, 12);
    const p = await call('draw_cliff', {
        anchors: [
            { x: 8, y: 8 },
            { x: 20, y: 8 },
            { x: 14, y: 20 },
        ],
        closed: true,
        height: 2,
    });
    assert.equal(p.changed, true, JSON.stringify(p));
    await sync();
    assert.ok(Math.abs(human.share.area.groundAt(14, 12) - flat - 2) < 0.01, 'a plateau');
    const pc = (await call('session_info', {})).cliffs.at(-1),
        id = pc.id;
    assert.deepEqual([pc.falloff, pc.rough], [0, 1], 'a plateau: sheer and rough unless told');
    assert.equal((await call('remove_cliff', { id })).changed, true);
    await sync();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('draw_waterfall pours a waterfall for everyone, and remove_waterfall takes it away', async () => {
    const sync = () => until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    const r = await call('draw_waterfall', {
        anchors: [
            { x: 4, y: 20 },
            { x: 8, y: 20 },
        ],
        height: 3,
        sound: false,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await sync();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const w = (await call('session_info', {})).waterfalls.at(-1);
    assert.deepEqual([w.height, w.sound, w.anchors.length], [3, false, 2]);
    assert.equal(human.share.area.curves.find(c => c.id === w.id).lip.length, 9);
    assert.match((await call('remove_waterfall', { id: 999 })).error ?? '', /no waterfall/);
    assert.equal((await call('remove_waterfall', { id: w.id })).changed, true);
    await sync();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('draw_megalith places a stone circle and its group for everyone, and one undo takes them all back', async () => {
    const sync = () => until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    const things = ctx.p.area.things.length,
        groups = ctx.p.area.groups.length;
    const r = await call('draw_megalith', {
        centre: { x: 15, y: 15 },
        rim: { x: 21, y: 15 },
        count: 6,
        blueprint: 'plc_stone',
        name: 'Standing stone',
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await sync();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const stones = human.share.area.things.slice(things);
    assert.equal(stones.length, 6);
    for (const t of stones) {
        assert.deepEqual([t.kind, t.blueprint], ['placeable', 'plc_stone']);
        assert.ok(Math.abs(Math.hypot(t.x - 15, t.y - 15) - 6) < 1e-9);
        assert.equal(t.bearing, Math.round(t.bearing * 1000) / 1000);
    }
    const g = human.share.area.groups.at(-1);
    assert.equal(human.share.area.groups.length, groups + 1);
    assert.deepEqual(
        g.members,
        stones.map(t => `thing:${t.id}`),
    );
    assert.match(
        (await call('draw_megalith', { centre: { x: 8, y: 15 }, rim: { x: 20, y: 15 }, blueprint: 'plc_stone' })).error ?? '',
        /inside the area/,
    );
    assert.equal(
        (await call('draw_megalith', { centre: { x: 15, y: 15 }, rim: { x: 21, y: 15 }, count: 2, blueprint: 'plc_stone' })).isError,
        true,
    );
    assert.equal((await call('undo', {})).changed, true);
    await sync();
    assert.deepEqual([human.share.area.things.length, human.share.area.groups.length], [things, groups]);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('draw_forest_edge plants trees for everyone, and remove_forest_edge takes them away', async () => {
    const sync = () => until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    const objects = ctx.p.area.objects.length;
    const r = await call('draw_forest_edge', {
        anchors: [
            { x: 4, y: 24 },
            { x: 26, y: 24 },
        ],
        models: ['plc_oak', 'plc_rock'],
        shares: [3, 1],
        spacing: 2.5,
        density: 0.8,
        width: 4,
        seed: 5,
        steep: false,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await sync();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const f = (await call('session_info', {})).forest_edges.at(-1);
    assert.ok(f.trees > 5, JSON.stringify(f));
    assert.equal(human.share.area.objects.length, objects + f.trees);
    assert.deepEqual([f.seed, f.models, f.side], [5, ['plc_oak', 'plc_rock'], 'both']);
    assert.match(
        (
            await call('draw_forest_edge', {
                anchors: [
                    { x: 4, y: 4 },
                    { x: 9, y: 4 },
                ],
                models: ['nope'],
                spacing: 2,
            })
        ).error,
        /nope/,
    );
    assert.equal((await call('remove_forest_edge', { id: f.id })).changed, true);
    await sync();
    assert.equal(human.share.area.objects.length, objects);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('draw_road takes a soft edge and levels the ground, the same for everyone', async () => {
    const r = await call('draw_road', {
        anchors: [
            { x: 4, y: 24 },
            { x: 28, y: 26 },
        ],
        width: 4,
        texture: 'dirt',
        fade: 1.5,
        level: true,
    });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const road = (await call('session_info', {})).roads.at(-1);
    assert.deepEqual([road.fade, road.level], [1.5, true]);
    assert.equal((await call('remove_road', { id: road.id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('draw_road fords a stream: it dips onto the bed, the same for everyone; a ford needs a level', async () => {
    const synced = () => until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    const across = [
        { x: 18, y: 6 },
        { x: 18, y: 28 },
    ];
    const no = await call('draw_road', { anchors: across, width: 4, texture: 'dirt', ford: true });
    assert.match(no.error, /a ford is a levelled road/);
    const s = await call('draw_stream', {
        anchors: [
            { x: 6, y: 16 },
            { x: 28, y: 16 },
        ],
        width: 3,
        depth: 1,
    });
    assert.equal(s.changed, true, JSON.stringify(s));
    const bed = ctx.p.area.groundAt(18, 16);
    const r = await call('draw_road', { anchors: across, width: 4, texture: 'dirt', level: true, ford: true });
    assert.equal(r.changed, true, JSON.stringify(r));
    await synced();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const info = await call('session_info', {}),
        road = info.roads.at(-1);
    assert.deepEqual([road.level, road.ford], [true, true]);
    assert.ok(Math.abs(human.share.area.groundAt(18, 16) - bed) < 0.3, 'the road lies on the bed, not over it');
    assert.equal((await call('remove_road', { id: road.id })).changed, true);
    assert.equal((await call('remove_stream', { id: info.streams.at(-1).id })).changed, true);
    await synced();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('draw_stream says where it left a road a player can’t walk along, and keeps its own levels from drying a rise', async () => {
    const anchors = [
        { x: 18, y: 6 },
        { x: 18, y: 28 },
    ];
    const road = await call('draw_road', { anchors, width: 4, texture: 'dirt' });
    assert.equal(road.changed, true, JSON.stringify(road));
    assert.equal(road.stops_players, undefined);
    const level = Math.min(...[6, 12, 18, 24, 28].flatMap(x => [11, 16, 21].map(y => ctx.p.area.groundAt(x, y)))) - 0.2,
        s = await call('draw_stream', {
            anchors: [
                { x: 6, y: 16 },
                { x: 24, y: 16, section: { level: level - 1.5 } },
                { x: 28, y: 16 },
            ],
            width: 6,
            depth: 2,
            level,
        });
    assert.equal(s.changed, true, JSON.stringify(s));
    assert.deepEqual(
        s.stops_players?.map(p => [p.at.x, p.why]),
        [[18, 'deep water']],
        JSON.stringify(s),
    );
    const { id, faces } = ctx.p.area.curves.at(-1);
    assert.equal(faces, 2);
    assert.equal((await call('remove_stream', { id })).changed, true);
    const { roads } = await call('session_info', {});
    assert.equal((await call('remove_road', { id: roads.at(-1).id })).changed, true);
    await until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('paint, fill_shape and the draw tools lay a texture turned and mirrored, the same for everyone', async () => {
    const synced = () => until(() => human.share.seq === engine.e.log.length && !human.share.pending.length);
    const square = (x, y) => [0, 1, 2, 3].map(k => ({ x: x + (k === 1 || k === 2 ? 4 : 0), y: y + (k >= 2 ? 4 : 0) }));
    const r = await call('fill_shape', { points: square(2, 22), texture: 'sand', turn: 90, mirror: true });
    assert.equal(r.changed, true, JSON.stringify(r));
    const s = await call('stroke', { tool: 'paint', points: [{ x: 15, y: 24 }], radius: 1.5, strength: 1, texture: 'dirt', turn: 180 });
    assert.equal(s.changed, true, JSON.stringify(s));
    const road = await call('draw_road', {
        anchors: [
            { x: 4, y: 28 },
            { x: 26, y: 28 },
        ],
        width: 3,
        texture: 'dirt',
        turn: 270,
    });
    assert.equal(road.changed, true, JSON.stringify(road));
    await synced();
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    assert.equal(human.share.area.textureAt(4, 24), 'sand~90m');
    assert.equal(human.share.area.textureAt(15, 24), 'dirt~180');
    assert.equal(human.share.area.textureAt(15, 28), 'dirt~270');
    // Turn 0 without a mirror is the texture itself; the list marks a texture the area paints turned as in the area.
    const plain = await call('fill_shape', { points: square(20, 20), texture: 'rock', turn: 0, mirror: false });
    assert.equal(plain.changed, true, JSON.stringify(plain));
    await synced();
    assert.equal(human.share.area.textureAt(22, 22), 'rock');
    const listed = await call('list_textures', {});
    if (listed.textures?.length) assert.ok(listed.textures.filter(t => t.id === 'sand').every(t => t.in_area));
    // Free angles are refused by the schema, before anything is sent.
    const head = engine.e.log.length;
    for (const turn of [45, -90, 360])
        assert.ok((await call('fill_shape', { points: square(2, 2), texture: 'sand', turn })).isError, `turn ${turn}`);
    assert.ok((await call('draw_road', { anchors: square(2, 2).slice(0, 2), width: 3, texture: 'dirt', mirror: 'yes' })).isError);
    // A texture already turned takes no turn or mirror on top (no `dirt~90~180`), and only paint's stroke turns one.
    const twice = await call('fill_shape', { points: square(2, 2), texture: 'dirt~90', turn: 180 });
    assert.match(twice.error ?? '', /already turned/);
    assert.match(
        (await call('draw_road', { anchors: square(2, 2).slice(0, 2), width: 3, texture: 'dirt~m', mirror: true })).error ?? '',
        /already turned/,
    );
    const dig = await call('stroke', { tool: 'dig', points: [{ x: 5, y: 5 }], radius: 1, flatten_to: 0, texture: 'dirt', turn: 90 });
    assert.match(dig.error ?? '', /turn and mirror are for paint, not dig/);
    assert.match((await call('stroke', { tool: 'raise', points: [{ x: 5, y: 5 }], radius: 1, mirror: false })).error ?? '', /for paint/);
    assert.equal(engine.e.log.length, head, 'nothing was sent');
    for (let k = 0; k < 4; k++) await call('undo', {});
    await synced();
});

test('view_map is a PNG of the size asked, of the area or a region', async () => {
    const m = await call('view_map', { size: 300 });
    assert.equal(m.images.length, 1);
    const png = decodePng(Buffer.from(m.images[0].data, 'base64'));
    assert.deepEqual([png.width, png.height, m.width, m.height], [300, 300, 300, 300]);
    // The hill's top is lit, its north-west side brighter than its south-east (the sun from the north-west).
    const px = (x, y) => {
        const k = (Math.round(300 - (y / 30) * 300) * 300 + Math.round((x / 30) * 300)) * 4;
        return png.rgba[k] + png.rgba[k + 1] + png.rgba[k + 2];
    };
    assert.ok(px(12, 18) > px(18, 12), `${px(12, 18)} vs ${px(18, 12)}`);
    const r = await call('view_map', { region: { x0: 10, y0: 10, x1: 30, y1: 20 }, size: 200, grid: false });
    const part = decodePng(Buffer.from(r.images[0].data, 'base64'));
    assert.deepEqual([part.width, part.height], [200, 100]);
});

test('view_map pins a settled revision and gives exact pixel-centre coordinates', async () => {
    const args = { region: { x0: 10, y0: 11, x1: 29, y1: 25 }, size: 201, grid: false };
    const first = await call('view_map', args);
    assert.deepEqual(first.revision, { area: 'town', session: ctx.p.share.session, seq: first.seq });
    const step = 19 / 201;
    assert.deepEqual(first.pixel_to_world, {
        east_m: 10 + step / 2,
        north_m: 25 - step / 2,
        east_m_per_column: step,
        north_m_per_row: -step,
    });
    const same = await call('view_map', { ...args, expected_revision: first.revision });
    assert.equal(same.images[0].data, first.images[0].data);
    const other = await call('view_map', { ...args, expected_revision: { ...first.revision, session: 'a-different-session' } });
    assert.ok(other.isError);
    assert.equal(other.images.length, 0);
    const moved = await call('stroke', { tool: 'raise', points: [{ x: 13, y: 13 }], radius: 2 });
    assert.ok(moved.changed);
    await until(() => ctx.p.share.settled() && human.share.seq === ctx.p.share.seq);
    const stale = await call('view_map', { ...args, expected_revision: first.revision });
    assert.match(stale.error, /revision changed/);
    assert.equal(stale.images.length, 0);
    const next = await call('view_map', args);
    assert.equal(next.revision.seq, moved.seq);
    assert.notEqual(next.images[0].data, first.images[0].data);
    await call('undo');
    await until(() => ctx.p.share.settled() && human.share.seq === ctx.p.share.seq);
});

test('view_map waits a moment for live edits to settle instead of refusing', async () => {
    const settled = ctx.p.share.settled;
    let ready = false;
    ctx.p.share.settled = () => ready && settled.call(ctx.p.share);
    setTimeout(() => {
        ready = true;
    }, 300);
    try {
        const view = await call('view_map', { size: 64 });
        assert.ok(!view.isError, view.error);
        assert.equal(view.images.length, 1);
    } finally {
        ctx.p.share.settled = settled;
    }
});

test('view_map cannot label a frame with a revision that changed while preparing it', async () => {
    const colour = ctx.lib.coloursOf;
    const seq = ctx.p.share.seq;
    ctx.lib.coloursOf = async function (...args) {
        const result = await colour.apply(this, args);
        ctx.p.share.seq++;
        return result;
    };
    try {
        const view = await call('view_map', { size: 64 });
        assert.match(view.error, /revision changed while preparing/);
        assert.equal(view.images.length, 0);
    } finally {
        ctx.lib.coloursOf = colour;
        ctx.p.share.seq = seq;
    }
});

test('an import’s own objects: its transitions in session_info, where they lead; in inspect_region and on the map', async () => {
    const s = await call('session_info');
    assert.deepEqual(s.counts.originals, { trigger: 1, placeable: 1 });
    assert.equal(s.transitions.length, 1);
    const t = s.transitions[0];
    assert.equal(t.tag, 'town_to_bay');
    assert.deepEqual(t.leads_to, { tag: 'bay_from_town', to: 'waypoint', areas: ['bay'] });
    assert.equal(t.outline.length, 4);
    const r = await call('inspect_region', { region: { x0: 10, y0: 10, x1: 20, y1: 20 } });
    assert.deepEqual(
        r.originals.listed.map(o => o.tag),
        ['well'],
    );
    // The transition's outline is yellow on the map (its corner at 0.5 m, 1 m from the area's south-west, is on it).
    const m = await call('view_map', { region: { x0: 0, y0: 0, x1: 10, y1: 10 }, size: 200, grid: false, objects: false });
    const png = decodePng(Buffer.from(m.images[0].data, 'base64'));
    const yellow = [];
    for (let y = 0; y < png.height; y++)
        for (let x = 0; x < png.width; x++) {
            const k = (y * png.width + x) * 4;
            if (png.rgba[k] === 255 && png.rgba[k + 1] === 215 && png.rgba[k + 2] === 0) yellow.push([x, y]);
        }
    assert.ok(yellow.length > 100, `${yellow.length} yellow pixels`);
    // (its outline runs from 0.5 m to 4 m: pixels 10 to 80, the top edge at 4 m north, pixel 120)
    assert.ok(yellow.every(([x, y]) => x >= 9 && x <= 81 && y >= 119 && y <= 191));
});

test('chat goes both ways, and wait_for_chat returns what a person said', async () => {
    const sent = await call('chat_send', { text: 'Raised a hill at (15, 15).' });
    assert.equal(sent.sent, true);
    await until(() => human.said.includes('Claude: Raised a hill at (15, 15).'));
    const waiting = call('wait_for_chat', { timeout_s: 10 });
    await new Promise(r => setTimeout(r, 100));
    await human.share.say('Lovely, now some trees on it');
    const w = await waiting;
    assert.equal(w.timed_out, false);
    assert.deepEqual(
        w.messages.map(m => [m.by, m.kind, m.text]),
        [['Ann', 'human', 'Lovely, now some trees on it']],
    );
    const none = await call('wait_for_chat', { timeout_s: 1 });
    assert.deepEqual([none.messages, none.timed_out], [[], true]);
});

test('look_in_game waits for the engine’s job, then answers from its cache', async () => {
    const first = await call('look_in_game', { view: 'top', wait_s: 5 });
    assert.equal(first.ready, true, JSON.stringify(first));
    assert.equal(first.images.length, 1);
    const again = await call('look_in_game', { view: 'top' });
    assert.equal(again.cached, true);
    engine.e.noGame = true;
    const no = await call('look_in_game', { view: 'sw' });
    assert.equal(no.no_game, true);
    assert.ok(no.isError);
    engine.e.noGame = false;
});

test('input out of bounds is refused by the schema, before anything is sent', async () => {
    const head = engine.e.log.length;
    const bad = [
        ['stroke', { tool: 'raise', points: [{ x: 1, y: 1 }], radius: 60 }],
        ['stroke', { tool: 'raise', points: [{ x: 1, y: 1 }], radius: 0.2 }],
        ['stroke', { tool: 'raise', points: Array.from({ length: 2001 }, () => ({ x: 1, y: 1 })), radius: 2 }],
        ['stroke', { tool: 'carve', points: [{ x: 1, y: 1 }], radius: 2 }],
        ['stroke', { tool: 'raise', points: [{ x: 1, y: 1 }], radius: 2, strength: 3 }],
        ['stroke', { tool: 'raise', points: [{ x: 1, y: 1 }], radius: 2, colour: 'red' }],
        ['chat_send', { text: 'x'.repeat(2001) }],
        ['view_map', { size: 5000 }],
        ['join_area', { area: '../etc' }],
        ['wait_for_chat', { timeout_s: 3600 }],
    ];
    for (const [name, args] of bad) {
        const r = await call(name, args);
        assert.ok(r.isError, `${name} ${JSON.stringify(args).slice(0, 80)}: ${JSON.stringify(r).slice(0, 200)}`);
    }
    // Within the schema but off the area, or too many points once repeated.
    const off = await call('stroke', { tool: 'raise', points: [{ x: 500, y: 5 }], radius: 2 });
    assert.match(off.error, /off the area/);
    // (a picture may stand in the scenery past the edge, and look out to sea; not beyond it)
    const shot = await call('look_around', { shots: [{ from: { x: -60, y: 5 }, to: { x: -20, y: 5 } }] });
    assert.match(shot.error, /\(-60, 5\) is off the area/);
    const many = await call('stroke', {
        tool: 'raise',
        points: Array.from({ length: 100 }, () => ({ x: 1, y: 1 })),
        radius: 2,
        repeat: 21,
    });
    assert.match(many.error, /at most 2000/);
    assert.equal(engine.e.log.length, head, 'nothing was sent');
});

test('a wide object follows the ground under its whole base when the AI raises it, the same in every editor', async () => {
    // Ann's editor here has no models, as one that hasn't drawn them yet: her edits carry no bases. The AI asks the engine.
    const id = human.share.area.nextObjectId;
    human.edit({
        type: 'add',
        list: 'objects',
        values: [
            { id, model: 'plc_crag', x: 8, y: 22, z: human.share.area.groundAt(8, 22), bearing: 0, scale: 1, solid: true, baked: true },
        ],
    });
    await until(() => ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    const box = [
        [-3, -3],
        [3, -3],
        [3, 3],
        [-3, 3],
    ];
    const crag = a => a.objects.find(o => o.id === id);
    const was = Area.fromJSON(ctx.p.area.toJSON()),
        z0 = crag(was).z;
    // Raised at its west edge: the ground rises most there, least to its east.
    const r = await call('stroke', { tool: 'raise', points: [{ x: 5, y: 22 }], radius: 6, strength: 1, repeat: 10 });
    assert.equal(r.changed, true, JSON.stringify(r));
    await until(() => human.share.seq === engine.e.log.length && ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.deepEqual(engine.e.log.at(-1).cmd.bases, { plc_crag: box }, 'the AI’s edit carries the wide one’s base');
    const replay = Area.fromJSON(start.toJSON());
    for (const x of engine.e.log) applyCommand(replay, x.cmd);
    for (const a of [human.share.area, replay]) assert.equal(crag(a).z, crag(ctx.p.area).z, 'the same height in every editor');
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
    const a = ctx.p.area,
        rose = crag(a).z - z0;
    assert.ok(a.groundAt(8, 22) - was.groundAt(8, 22) > rose + 0.5, 'it rose by less than the ground under its middle');
    for (const [x, y] of footPoints(crag(a), box))
        assert.ok(rose <= a.groundAt(x, y) - was.groundAt(x, y) + 1e-3, `none of it hangs at (${x}, ${y})`);
    // The AI's undo, live: the crag back where it stood, in both editors and in the log replayed.
    const u = await call('undo');
    assert.equal(u.changed, true, JSON.stringify(u));
    await until(() => human.share.seq === engine.e.log.length && ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(crag(ctx.p.area).z, z0);
    assert.equal(crag(human.share.area).z, z0);
    const again = Area.fromJSON(start.toJSON());
    for (const x of engine.e.log) applyCommand(again, x.cmd);
    // (the ground and the objects: the things earlier tests here add aren't all in the log)
    const kept = a => JSON.stringify([a.toJSON().objects, Array.from(a.heights)]);
    assert.equal(kept(again), kept(ctx.p.area), 'the log with its undo replayed has the same ground and objects');
    // Ann's own raise, made without the models: whatever it carries, both editors end with the same heights.
    human.edit({ type: 'stroke', tool: 'raise', radius: 4, strength: 1, points: [{ x: 11, y: 22, dt: 0.5 }] });
    await until(() => ctx.p.share.seq === engine.e.log.length && !human.share.pending.length);
    assert.equal(crag(ctx.p.area).z, crag(human.share.area).z);
    assert.equal(fingerprint(ctx.p.area), fingerprint(human.share.area));
});

test('the AI remembers a model the engine refuses for a while, not one it fails on, and forgets a swapped tile’s', async () => {
    const p = ctx.p,
        a = Area.fromJSON(p.area.toJSON());
    a.objects = [
        { id: 1, model: 'plc_bad', x: 10, y: 10, z: 5, bearing: 0, scale: 1 },
        { id: 2, model: 'plc_flaky', x: 11, y: 10, z: 5, bearing: 0, scale: 1 },
        { id: 3, model: 'plc_crag', x: 29, y: 29, z: 5, bearing: 0, scale: 1 },
    ];
    for (const m of ['plc_bad', 'plc_flaky', 'plc_crag']) p.bases.delete(m);
    await p.loadBases(a, { type: 'stroke', tool: 'raise', radius: 2, points: [{ x: 10, y: 10 }] });
    assert.equal(p.bases.get('plc_bad').outline, null);
    assert.ok(Number.isFinite(p.bases.get('plc_bad').until), 'refused: asked again in a while');
    assert.ok(!p.bases.has('plc_flaky'), 'failed: none for this edit only');
    assert.ok(!p.bases.has('plc_crag'), 'far from the edit: not asked for');
    // A tile swapped (by anyone): its pieces' bases are asked for again.
    p.bases.set('@import:town:0102_0', { outline: [[0, 0]], until: Infinity });
    p.bases.set('@import:town:0103_0', { outline: [[0, 0]], until: Infinity });
    p.forgetSwapped();
    p.share.applied.push({ type: 'tileSwap', import: 'town', tx: 1, ty: 2 });
    p.forgetSwapped();
    p.share.applied.pop();
    p.swapsSeen--;
    assert.ok(!p.bases.has('@import:town:0102_0'));
    assert.ok(p.bases.has('@import:town:0103_0'));
});

test('the server over standard input and output joins the area it is given, and leaves when its client goes', async () => {
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [new URL('../server.js', import.meta.url).pathname, '--engine', engine.url, '--name', 'Helper', '--area', 'town'],
        stderr: 'pipe',
    });
    const c = new Client({ name: 'test', version: '1' });
    await c.connect(transport);
    const r = await c.callTool({ name: 'session_info', arguments: {} });
    const info = JSON.parse(r.content[0].text);
    assert.equal(info.area, 'town');
    assert.ok(info.participants.some(p => p.name === 'Helper' && p.kind === 'agent' && p.you));
    await until(() => human.share.people.some(p => p.by === 'Helper'));
    await c.close();
    await until(() => !human.share.people.some(p => p.by === 'Helper'));
});

test('things are raised as they are added and edited, and inspect_region says by how much', async () => {
    const a = ctx.p.area;
    const added = await call('add_things', {
        things: [
            { kind: 'waypoint', x: 5, y: 6, tag: 'up_high', raise_m: 3.5 },
            { kind: 'waypoint', x: 6, y: 6, tag: 'as_it_was' },
        ],
    });
    assert.equal(added.changed, true, JSON.stringify(added));
    const of = tag => a.things.find(t => t.tag === tag);
    assert.deepEqual([of('up_high').raise, 'raise' in of('as_it_was')], [3.5, false]);
    const { id } = of('up_high');
    assert.equal((await call('edit_thing', { id, raise_m: -0.5 })).changed, true);
    assert.equal(of('up_high').raise, -0.5);
    const seen = (await call('inspect_region', { x0: 4, y0: 5, x1: 7, y1: 7 })).things.listed;
    assert.deepEqual([seen.find(t => t.tag === 'up_high').raise_m, 'raise_m' in seen.find(t => t.tag === 'as_it_was')], [-0.5, false]);
    assert.equal((await call('edit_thing', { id, raise_m: 0 })).changed, true);
    assert.ok(!('raise' in of('up_high')));
    await call('remove_things', { ids: [id, of('as_it_was').id] });
});

test('taking away ids that are not there says which, and nothing at all is an error', async () => {
    const a = ctx.p.area;
    const added = await call('add_things', { things: [{ kind: 'waypoint', x: 5, y: 5, tag: 'gone_soon' }] });
    assert.equal(added.changed, true, JSON.stringify(added));
    const id = a.things.find(t => t.tag === 'gone_soon').id;
    const r = await call('remove_things', { ids: [id, 9999] });
    assert.deepEqual([r.changed, r.removed, r.not_there], [true, 1, [9999]]);
    assert.match((await call('remove_objects', { ids: [9999] })).error, /no objects 9999/);
});
