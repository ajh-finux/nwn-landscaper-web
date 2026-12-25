// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The scatter tool's density reaches as low as the Scatter panel's: 0.1 per 100 m², about 32 m apart.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { callTool } = await import('../tools.js');

const ctx = { engine: { get: async () => ({ status: 404, body: {} }) }, lib: null, p: {} };
const call = async args =>
    JSON.parse((await callTool(ctx, 'scatter', { points: [{ x: 5, y: 5 }], radius: 20, erase: true, ...args })).content[0].text);

test('scatter takes a density down to 0.1 per 100 m², and none under it', async () => {
    for (const density of [0.1, 0.2, 0.5, 60]) assert.doesNotMatch(String((await call({ density })).error), /bad input/, `${density}`);
    for (const density of [0.05, 61]) assert.match((await call({ density })).error, /bad input/, `${density}`);
});
