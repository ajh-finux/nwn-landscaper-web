// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Each area has its own chat: what is said in one while the AI is in another is unread when it comes back, once.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx, ann;
const call = async (name, args = {}) => JSON.parse((await callTool(ctx, name, args)).content[0].text);
const heard = async () => (await call('wait_for_chat', { timeout_s: 1 })).messages.map(m => [m.area, m.text]);

before(async () => {
    engine = await fakeEngine(Area.create('cove', 3, 'flat', 5));
    const other = await fakeEngine(Area.create('cave', 3, 'flat', 5));
    // (two areas on one engine, each with its own session)
    const at = engineAt(engine.url),
        cove = at.transport,
        cave = engineAt(other.url).transport;
    at.transport = Object.fromEntries(
        Object.keys(cove).map(k => [k, (area, ...rest) => (area === 'cave' ? cave : cove)[k](area, ...rest)]),
    );
    engine.other = other;
    ctx = makeServer(at, { name: 'Claude' }).ctx;
    ann = await cove.join('cove', 'Ann', 'human');
    await cove.chat('cove', ann.body.pid, { text: 'before it came' });
    await call('join_area', { area: 'cove' });
});

after(async () => {
    await ctx.p.leave();
    await engine.other.close();
    await engine.close();
});

const say = text => engineAt(engine.url).transport.chat('cove', ann.body.pid, { text });

test('what was said before it first came is not news', async () => {
    assert.deepEqual(await heard(), []);
});

test('what is said while it is in another area is heard when it comes back, without its own words', async () => {
    assert.equal((await call('chat_send', { text: 'Off to the cave.' })).area, 'cove');
    await call('join_area', { area: 'cave' });
    await say('Bring a torch');
    const w = await call('wait_for_chat', { timeout_s: 1 });
    assert.deepEqual([w.messages, w.listening_in], [[], 'cave']);
    await call('join_area', { area: 'cove' });
    assert.deepEqual(await heard(), [['cove', 'Bring a torch']]);
    assert.deepEqual(await heard(), [], 'once');
    assert.ok(
        ctx.p.said.some(m => m.text === 'Bring a torch' && m.area === 'cove'),
        'the export reads it too',
    );
});

test('a message heard but not yet read is not lost by going to another area', async () => {
    await say('And rope');
    await ctx.p.until(() => ctx.p.unread.length, 3000);
    await call('join_area', { area: 'cave' });
    assert.deepEqual(await heard(), [['cove', 'And rope']]);
});
