// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A leave lost with its connection is sent again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '../modules.js';

const { engineAt } = await import('../engine.js');

test('a leave whose connection drops is sent once more', async () => {
    let asked = 0;
    const server = createServer((req, res) => {
        if (++asked === 1) return req.socket.destroy();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"left":true}');
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const { transport } = engineAt(`http://127.0.0.1:${server.address().port}`);
    const r = await transport.leave('old', 'p1');
    server.closeAllConnections();
    server.close();
    assert.deepEqual([r.status, asked], [200, 2]);
});
