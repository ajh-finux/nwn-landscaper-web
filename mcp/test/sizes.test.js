// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The sizes list_placeables and list_blueprints give, from the models' own boxes, each model read once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Library } = await import('../library.js');
const { callTool } = await import('../tools.js');

let asked = [],
    busy = true;
const engine = {
    async get(path) {
        asked.push(path);
        if (path === '/api/placeables')
            return {
                status: 200,
                body: {
                    placeables: ['oak', 'gone', 'busy'].map((model, row) => ({ row, label: model, name: model, model, source: 'game' })),
                },
            };
        if (path.startsWith('/api/blueprints?'))
            return {
                status: 200,
                body: {
                    blueprints: [
                        { resref: 'plc_torch', name: 'Torch' },
                        { resref: 'plc_none', name: 'Nothing' },
                    ],
                },
            };
        if (path.startsWith('/api/blueprint-model')) return { status: 200, body: { model: path.includes('plc_torch') ? 'oak' : null } };
        if (path === '/api/model/oak') return { status: 200, body: { min: [-1.04, -2, -0.2], max: [1, 2, 7.8] } };
        if (path === '/api/model/busy' && !busy) return { status: 200, body: { min: [0, 0, 0], max: [1, 1, 1] } };
        return { status: path === '/api/model/busy' ? 502 : 404, body: { error: 'no' } };
    },
};
const ctx = { engine, lib: new Library(engine), p: {} };
const call = async (name, args) => JSON.parse((await callTool(ctx, name, args)).content[0].text);

test('each placeable has its size, east, north and up; one the engine can’t read has none', async () => {
    const { placeables } = await call('list_placeables', {});
    assert.deepEqual(
        placeables.map(p => p.size_m),
        [[2, 4, 8], undefined, undefined],
    );
});

test('a model is read once, but one the engine failed on is asked for again', async () => {
    asked = [];
    busy = false;
    const { placeables } = await call('list_placeables', {});
    assert.deepEqual(placeables[2].size_m, [1, 1, 1]);
    assert.deepEqual(asked, ['/api/model/busy']);
});

test('a placeable’s blueprint has the size of the model it is drawn as', async () => {
    const { blueprints } = await call('list_blueprints', { kind: 'placeable' });
    assert.deepEqual(blueprints, [
        { resref: 'plc_torch', name: 'Torch', size_m: [2, 4, 8] },
        { resref: 'plc_none', name: 'Nothing' },
    ]);
});
