// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// review_area names what the path check found shut off, though every transition is joined.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { callTool } = await import('../tools.js');

test('a garden shut off by what was planted in it is a problem of the review', async () => {
    const report = {
        routes: { ok: 392, total: 400 },
        warnings: [{ kind: 'gate_not_reached', wall: 2, gate: 1, at: [105, 83.52], why: 'nothing can walk through gate 1 of wall 2' }],
        apart: [{ m2: 132, at: [111.5, 91.5], box: [100, 80, 116, 99] }],
    };
    const engine = {
        base: 'http://x',
        get: async () => ({ status: 200, body: { originals: [] } }),
        check: async () => ({ status: 200, body: report }),
        gameCheck: async () => ({ status: 200, body: { findings: [], skipped: [] } }),
    };
    const ctx = {
        engine,
        lib: { textures: async () => [], model: async () => null },
        looker: { shots: async () => ({ complete: true, undrawn: [], pictures: [] }) },
        originals: null,
        p: { area: new Area('meadow', 4), share: { seq: 1, pid: 'p' } },
    };
    const r = JSON.parse((await callTool(ctx, 'review_area', {})).content[0].text);
    assert.equal(r.paths.all_joined, true);
    assert.ok(
        r.problems.some(p => /gate at 105, 83\.5: nothing can walk/.test(p)),
        r.problems.join('\n'),
    );
    assert.ok(
        r.problems.some(p => /^132 m² .* 111\.5, 91\.5 can't be reached/.test(p)),
        r.problems.join('\n'),
    );
});
