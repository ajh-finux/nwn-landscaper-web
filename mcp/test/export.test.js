// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// export_area against a fake engine: nothing is built until a person in the chat asks for it or says yes, one yes is one export,
// and another AI's yes counts for nothing. And the request it and check_paths send holds the area's walls and bridges.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { requestOf } = await import('../../js/arearequest.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { answerTo, YES_MS } = await import('../consent.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx;
let started = 0,
    polls = 0;

const call = async (name, args = {}) => {
    const r = await callTool(ctx, name, args);
    return { ...JSON.parse(r.content[0].text), isError: !!r.isError };
};
/** `by` says `text` in the chat, as the session hands it to the participant. */
const says = (text, by = 'Ann', kind = 'human') => ctx.p.heard([{ no: 1, at: Date.now(), pid: `p-${by}`, by, kind, text }]);
const RESULT = { name: 'vale', module: '/work/vale.mod', routes: { ok: 9, total: 10 }, warnings: [{ kind: 'failed_route' }] };

before(async () => {
    const area = Area.create('vale', 4, 'flat', 5);
    engine = await fakeEngine(area);
    engine.e.routes = (method, u) => {
        if (u.pathname !== '/api/export/job') return null;
        if (method === 'POST') {
            started++;
            polls = 0;
            return { status: 202, body: { running: true, progress: { step: 'tiles', done: 1, total: 16 } } };
        }
        return {
            body: ++polls < 2 ? { running: true, progress: { step: 'tiles', done: 9, total: 16 } } : { running: false, result: RESULT },
        };
    };
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    await call('join_area', { area: area.name });
});
after(async () => {
    await ctx.p.leave();
    await engine.close();
});

test('it asks in the chat first, and exports only on a person’s yes, once', async () => {
    says('nice hill');
    let r = await call('export_area');
    assert.match(r.asked, /May I export vale\?/, JSON.stringify(r));
    assert.match(engine.e.chat.at(-1).text, /May I export vale\?/);
    says('yes, go', 'Other', 'agent');
    r = await call('export_area');
    assert.match(r.note, /no answer yet/);
    assert.equal(started, 0, 'nothing built on an AI’s word');
    says('no, wait for the bridge');
    r = await call('export_area');
    assert.match(r.error, /Ann said: no, wait/);
    says('ok now');
    r = await call('export_area', { wait_s: 0 });
    assert.equal(started, 1);
    assert.match(r.still_going, /tiles: 1 of 16/);
    r = await call('export_area', { wait_s: 10 });
    assert.equal(r.exported, true, JSON.stringify(r));
    assert.equal(r.module, 'vale');
    assert.deepEqual(r.warnings, { failed_route: 1 });
    r = await call('export_area');
    assert.ok(r.asked, 'the yes is spent');
    assert.equal(started, 1);
});

test('what counts as a yes', () => {
    const now = 1e9,
        m = (text, heard = now - 1000, kind = 'human') => ({ by: 'Ann', kind, text, heard });
    const said = (list, o = {}) => answerTo(list, { now, ...o })?.said ?? null;
    assert.equal(said([m('Looks good, export it')]), 'yes', 'asked for unprompted');
    assert.equal(said([m('yes')]), null, 'a yes to something else');
    assert.equal(said([m('yes')], { askedAt: now - 2000 }), 'yes');
    assert.equal(said([m('what does the export do?')]), null);
    assert.equal(said([m("don't export yet")]), 'no');
    assert.equal(said([m('export it'), m('wait')], { askedAt: now - 2000 }), 'no', 'the last word counts');
    assert.equal(said([m('export it', now - YES_MS - 1)]), null, 'too long ago');
    assert.equal(said([m('export it', now - 5000)], { usedAt: now - 4000 }), null, 'spent');
    assert.equal(said([m('export it', now - 1000, 'agent')]), null);
});

test('the request holds the walls and bridges', () => {
    const a = Area.create('vale', 4, 'flat', 5);
    a.walls = [{ id: 1, points: [] }];
    a.bridges = [{ id: 2 }];
    const { body } = requestOf(a);
    const text = new TextDecoder().decode(body.subarray(body.length - 6000));
    assert.match(text, /"walls":\[\{"id":1/);
    assert.match(text, /"bridges":\[\{"id":2/);
});
