// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// export_area against a fake engine: nothing is built until a person in the chat asks for it or says yes, a yes covers the
// areas it was asked for or names, and another AI's yes counts for nothing. And the request it and check_paths send holds the
// area's walls and bridges.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { requestOf } = await import('../../js/arearequest.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { Consent, REPLACE, YES_MS } = await import('../consent.js');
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

test('it asks in the chat first, and exports only on a person’s yes, which covers an export again', async () => {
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
    r = await call('export_area', { wait_s: 10 });
    assert.equal(r.exported, true, 'again, after a fix');
    assert.equal(started, 2);
    says('stop, no more exports');
    r = await call('export_area');
    assert.match(r.error, /Ann said: stop/);
    assert.equal(started, 2);
});

test('what counts as a yes, and for which areas', () => {
    const now = 1e9,
        all = ['cove', 'covecave', 'vale'],
        m = (text, o = {}) => ({ by: 'Ann', kind: 'human', text, heard: now - 1000, area: 'cove', ...o });
    /** The areas allowed after `list`, with the question out for `asked` since a moment before. */
    const allowed = (list, asked) => {
        const c = new Consent();
        if (asked) c.asked = { at: now - 2000, areas: asked };
        c.hear(list, all);
        return all.filter(a => c.allows(a, now)).join();
    };
    assert.equal(allowed([m('Looks good, export it')]), 'cove', 'asked for unprompted: the area it was said in');
    assert.equal(allowed([m('yes')]), '', 'a yes to something else');
    assert.equal(allowed([m('yes')], ['cove', 'covecave']), 'cove,covecave', 'all it was asked for');
    assert.equal(allowed([m('yes, covecave')], ['cove', 'covecave']), 'covecave', 'only the one named');
    assert.equal(allowed([m('Export both areas')]), all.join());
    assert.equal(allowed([m('export covecave')]), 'covecave', 'not the one it was said in');
    assert.equal(allowed([m('what does the export do?')]), '');
    assert.equal(allowed([m("don't export yet")]), '');
    assert.equal(allowed([m('export it'), m('wait')], ['cove']), '', 'a plain stop takes it back');
    assert.equal(allowed([m('export it'), m("I don't like that wall")]), 'cove', 'about something else');
    assert.equal(allowed([m('export it'), m('no more exports')]), '', 'the last word counts');
    assert.equal(allowed([m("don't export yet"), m('ok, now')]), 'cove');
    assert.equal(allowed([m('export it', { heard: now - YES_MS - 1 })]), '', 'too long ago');
    assert.equal(allowed([m('export it', { kind: 'agent' })]), '');
});

test('a word about exporting allows no new area in this one’s place, and the other way round', () => {
    const says = text => [{ by: 'Ann', kind: 'human', text, heard: 1000, area: 'cove' }];
    const allowed = (about, text) => {
        const c = new Consent(about);
        c.hear(says(text), ['cove']);
        return c.allows('cove', 2000);
    };
    assert.equal(allowed(REPLACE, 'yes, export it'), false);
    assert.equal(allowed(REPLACE, 'ok, start over'), true);
    assert.equal(allowed(REPLACE, "don't start over"), false);
    assert.equal(allowed(undefined, 'replace the area'), false);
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

test('check_paths names the gates that can’t be used, the ground cut off, and the other warnings', async () => {
    const routes = engine.e.routes;
    engine.e.routes = (method, u) =>
        u.pathname !== '/api/check'
            ? routes(method, u)
            : {
                  body: {
                      routes: { ok: 5, total: 9 },
                      fixed: { points: [{ tag: 'start', at: [20, 20], walkmesh: true }], joined: [] },
                      apart: [{ m2: 420, at: [30.04, 33], box: [20, 25, 40, 40] }],
                      warnings: [
                          { kind: 'failed_route', from: [1, 1], to: [30, 30], stops_at: [9, 9] },
                          { kind: 'gate_not_reached', wall: 1, gate: 2, at: [12.34, 8], why: 'slide it' },
                          { kind: 'closed_passage', at: [5.55, 6], why: 'too tight' },
                          { kind: 'expensive_crossing', tile: [2, 3], why: 'slow' },
                          {
                              kind: 'failed_route',
                              from: [1.23456, 2],
                              to: [28, 28],
                              stops_at: [24.04, 30],
                              why: 'partial line (tile route out of calls)',
                          },
                      ],
                  },
              };
    const r = await call('check_paths');
    engine.e.routes = routes;
    assert.deepEqual(r.gates, [{ wall: 1, gate: 2, at: [12.3, 8], why: 'slide it' }], JSON.stringify(r));
    assert.deepEqual(r.cut_off_ground, [{ m2: 420, at: [30, 33], box: [20, 25, 40, 40] }]);
    assert.deepEqual(r.other_warnings.closed_passage, { count: 1, first: [{ at: [5.6, 6], why: 'too tight' }] });
    assert.deepEqual(r.other_warnings.expensive_crossing, { count: 1, tiles: [[2, 3]], first: [{ at: 'tile 2, 3', why: 'slow' }] });
    const f = r.failed_routes.at(-1);
    assert.deepEqual(
        [f.from, f.stops_at, f.costly_tile_near],
        [
            [1.2, 2],
            [24, 30],
            [2, 3],
        ],
    );
    assert.match(f.why, /search gives up/);
});
