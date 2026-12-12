// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The geomorph tools against the fake engine with the geomorph routes as the engine's contract gives them: a square saved,
// listed, stamped turned, a layout generated and kept with the area, a slot rerolled and locked, the same area for the person
// in the session as for the AI.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const { Area } = await import('../../js/area.js');
const { Share, fingerprint } = await import('../../js/share.js');
const { applyCommand } = await import('../../js/commands.js');
const { readGround, readSockets } = await import('../../js/geomorph.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { fakeEngine } = await import('./fakeengine.js');

const start = Area.create('gcave', 12, 'cave', 0);
// (a cross dug in the first square: passages through the middle of its second tiles)
for (const [a, b] of [
    [
        [0, 15],
        [40, 15],
    ],
    [
        [15, 0],
        [15, 40],
    ],
])
    applyCommand(start, {
        type: 'stroke',
        tool: 'dig',
        radius: 3.5,
        strength: 1,
        texture: 'dirt',
        flattenTo: 0,
        points: Array.from({ length: 81 }, (_, k) => ({ x: a[0] + ((b[0] - a[0]) * k) / 80, y: a[1] + ((b[1] - a[1]) * k) / 80, dt: 1 })),
    });

let engine, client, ctx, share, human;
const sets = new Map();

/** The geomorph routes, kept in memory; generate fills every slot with the set's first geomorph, mirrored like a chess board. */
async function routes(method, u, body) {
    const q = u.searchParams,
        set = sets.get(q.get('set'));
    if (u.pathname === '/api/geomorphs')
        return { body: { sets: [...sets.values()].map(s => ({ name: s.name, size: s.size, kind: s.kind, count: s.geomorphs.length })) } };
    if (u.pathname === '/api/geomorph-set') return set ? { body: set } : { status: 404, body: { error: 'no such set' } };
    if (u.pathname === '/api/geomorph' && method === 'GET') {
        const { ground, ...geomorph } = set.geomorphs.find(g => g.id === q.get('id'));
        return { body: { geomorph, ground } };
    }
    if (u.pathname === '/api/geomorph-save') {
        const b = JSON.parse(body);
        const s = sets.get(q.get('set')) ?? { name: q.get('set'), size: b.size, kind: b.kind, roof: b.roof, geomorphs: [] };
        const g = {
            id: q.get('id'),
            name: b.name,
            base: 0,
            sockets: readSockets(readGround(b.ground), b.roof, 0),
            palette: b.palette,
            lists: b.lists,
            ground: b.ground,
        };
        s.geomorphs = [...s.geomorphs.filter(x => x.id !== g.id), g];
        sets.set(s.name, s);
        return { body: { geomorph: { ...g, ground: undefined } } };
    }
    if (u.pathname === '/api/geomorph-generate') {
        const b = JSON.parse(body),
            slots = [];
        for (let y = 0; y < b.slots[1]; y++)
            for (let x = 0; x < b.slots[0]; x++)
                slots.push(
                    b.locked.find(l => l.x === x && l.y === y) ?? {
                        x,
                        y,
                        id: set.geomorphs[0].id,
                        turn: (b.seed + x) % 4,
                        mirror: (x + y) % 2 === 1,
                        level: 0,
                    },
                );
        return { body: { layout: { set: set.name, size: set.size, seed: b.seed, settings: b, slots, links: [] } } };
    }
    return null;
}

async function call(name, args = {}) {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content.find(c => c.type === 'text')?.text ?? '{}';
    return { ...JSON.parse(text), isError: !!r.isError };
}

async function until(ok, ms = 5000) {
    const end = Date.now() + ms;
    while (!ok()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 20));
    }
}

before(async () => {
    engine = await fakeEngine(start);
    engine.e.routes = routes;
    human = { area: start };
    share = new Share({
        transport: engineAt(engine.url).transport,
        area: () => human.area,
        replace: a => {
            human.area = a;
        },
        editing: () => false,
        say: () => {},
        chat: () => {},
    });
    await share.start('Ann');
    await until(() => share.status === 'live');
    const made = makeServer(engineAt(engine.url), { name: 'Claude' });
    ctx = made.ctx;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await made.server.connect(a);
    client = new Client({ name: 'test', version: '1' });
    await client.connect(b);
    await call('join_area', { area: 'gcave' });
});

after(async () => {
    await client.close();
    await ctx.p.leave();
    await share.stop();
    await engine.close();
});

test('save_geomorph reads the sockets; list_geomorphs lists the set and its geomorphs', async () => {
    const r = await call('save_geomorph', { set: 'dug', id: 'cross', name: 'Crossing', tx: 0, ty: 0, size: 4 });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.deepEqual(Object.fromEntries(Object.entries(r.sockets).map(([s, l]) => [s, l.map(x => (x ? 1 : 0)).join('')])), {
        n: '0100',
        e: '0100',
        s: '0100',
        w: '0100',
    });
    assert.deepEqual((await call('list_geomorphs')).sets, [{ name: 'dug', size: 4, kind: 'underground', count: 1 }]);
    assert.equal((await call('list_geomorphs', { set: 'dug' })).geomorphs[0].name, 'Crossing');
});

test('stamp_geomorph stamps it turned for everyone, and generate and reroll keep the layout with the area', async () => {
    const r = await call('stamp_geomorph', { set: 'dug', id: 'cross', tx: 8, ty: 8, turn: 1 });
    assert.equal(r.isError, false, JSON.stringify(r));
    const a = ctx.p.area;
    // (turned a quarter: the passage north and south now runs 15 m from the square's east side, at x = 105)
    assert.ok(a.heights[(8 * 16 + 8) * a.nx + 16 * 10.5] < a.roof - 1, 'the turned cross is dug where its turn puts it');
    const g = await call('generate_geomorphs', { set: 'dug', slots: [3, 3], seed: 2 });
    assert.equal(g.isError, false, JSON.stringify(g));
    assert.equal(ctx.p.area.layout.slots.length, 9);
    assert.equal((await call('lock_geomorph_slot', { x: 0, y: 0 })).isError, false);
    assert.equal(ctx.p.area.layout.slots[0].locked, true);
    const rr = await call('reroll_geomorph_slot', { x: 1, y: 1 });
    assert.equal(rr.isError, false, JSON.stringify(rr));
    assert.equal((await call('reroll_geomorph_slot', { x: 0, y: 0 })).error, 'that slot is locked');
    await until(() => fingerprint(share.area) === fingerprint(ctx.p.area));
    assert.deepEqual(share.area.layout, ctx.p.area.layout);
});
