// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// api(): while an admin looks at someone else's workspace, nothing that could change one is sent (the engine would apply it
// to the admin's own).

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
