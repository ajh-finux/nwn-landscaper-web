// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// api(): while an admin looks at someone else's workspace, nothing that could change one is sent (the engine would apply it
// to the admin's own); on a page that edits someone's area by invite, each request names their workspace.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const { api, viewing } = await import('../js/api.js');

test("in someone else's workspace, only reads and the requests that change nothing are sent", async () => {
    engine.reset();
    viewing.user = 'bob';
    const refused = await api('/api/script-save?resref=my_spawn', { method: 'POST', body: '// x' });
    assert.equal(refused.status, 503);
    assert.match((await refused.json()).error, /bob's workspace is read-only/);
    await api('/api/new-blueprint-delete?ext=utc&resref=guard01', { method: 'post' });
    await api('/api/areas');
    await api('/api/check?name=aa', { method: 'POST' });
    await api('/api/view-as?user=', { method: 'POST' });
    assert.deepEqual(engine.log, ['GET /api/areas', 'POST /api/check?name=aa', 'POST /api/view-as?user=']);
    viewing.user = null;
    await api('/api/script-save?resref=my_spawn', { method: 'POST', body: '// x' });
    assert.equal(engine.log.at(-1), 'POST /api/script-save?resref=my_spawn');
});

test('a request its caller cancels rejects, and leaves the engine counted as up', async () => {
    engine.reset();
    const { engine: up } = await import('../js/api.js');
    // (an answer that never comes, as a live session's event stream before the engine answers it)
    engine.routes.set(
        'GET /api/session/events',
        (_, opts) => new Promise((_, fail) => opts.signal.addEventListener('abort', () => fail(new DOMException('aborted', 'AbortError')))),
    );
    const ctl = new AbortController();
    const stream = api('/api/session/events?area=aa&pid=p1', { signal: ctl.signal });
    ctl.abort();
    await assert.rejects(stream, { name: 'AbortError' });
    assert.equal(up.up, true);
    await api('/api/session/join?area=aa', { method: 'POST' });
    assert.equal(engine.log.at(-1), 'POST /api/session/join?area=aa', 'the next request is sent, not refused as "no engine"');
});

test("a page editing someone's area by invite sends each request for their workspace, but those about one's own", async () => {
    engine.reset();
    const { guest } = await import('../js/guest.js');
    guest.owner = 'alice';
    guest.area = 'town';
    await api('/api/session/join?area=town', { method: 'POST' });
    await api('/api/export/job?name=town', { method: 'POST' });
    await api('/api/areas', { own: true });
    await api('/api/invites/shared', { own: true });
    guest.owner = null;
    guest.area = null;
    await api('/api/areas');
    assert.deepEqual(engine.log, [
        'POST /api/session/join?area=town&in=alice',
        'POST /api/export/job?name=town&in=alice',
        'GET /api/areas',
        'GET /api/invites/shared',
        'GET /api/areas',
    ]);
});

test('a request the sign-in proxy redirects says the sign-in ran out, and leaves the engine counted as up', async () => {
    engine.reset();
    const { engine: up, signIn } = await import('../js/api.js');
    let changes = 0;
    signIn.onChange = () => changes++;
    // (as the browser does: followed, the redirect to the sign-in page on another site fails as no answer at all)
    engine.routes.set('POST /api/script-save', (_, opts) => {
        if (opts.redirect !== 'manual') throw new TypeError('Failed to fetch');
        const r = new Response(null, { status: 200 });
        Object.defineProperty(r, 'type', { value: 'opaqueredirect' });
        return r;
    });
    const res = await api('/api/script-save?resref=a', { method: 'POST', body: '//' });
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /sign-in ran out/);
    assert.equal(up.up, true);
    assert.equal(signIn.out, true);
    await api('/api/areas');
    assert.equal(engine.log.at(-1), 'GET /api/areas', 'the next request is sent, not refused as "no engine"');
    assert.equal(signIn.out, false, 'an answer from the engine means signed in again');
    assert.equal(changes, 2);
    signIn.onChange = null;
});
