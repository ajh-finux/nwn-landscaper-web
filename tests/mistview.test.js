// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The view's mist (mistview.js), as the engine's src/mist.rs bakes it: where its sheets lie and how much covers each point.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { mistMesh, mistNoise } = await import('../js/mistview.js');
const { kindsOf, liveOf } = await import('../js/ambience.js');

const flat = () => Area.create('mv', 4, 'flat', 5);
const at = (m, x, y) => {
    for (let k = 0; k < m.cover.length; k++) if (m.position[k * 3] === x && m.position[k * 3 + 1] === y) return m.cover[k];
    return 0;
};

test('a placement covers the ground round it, whole at its middle and none past its reach', () => {
    const m = mistMesh(flat(), [{ x: 20, y: 20, scale: 1 }], 7);
    assert.ok(at(m, 20, 20) > 0.99);
    assert.ok(at(m, 25, 20) > 0 && at(m, 25, 20) < 1);
    assert.equal(at(m, 27.5, 20), 0);
    for (let k = 2; k < m.position.length; k += 3) assert.equal(m.position[k], 5);
    assert.equal(mistMesh(flat(), [], 7), null);
});

test('mist stays in its hollow: none up a bank over two metres high', () => {
    const a = flat();
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (i * 0.625 >= 22) a.heights[j * a.nx + i] = 9;
    const m = mistMesh(a, [{ x: 20, y: 20, scale: 1 }], 7);
    assert.equal(at(m, 25, 20), 0);
    assert.ok(at(m, 17.5, 20) > 0.5);
});

test('its noise spreads from 0 to 255 and meets at its edges', () => {
    const v = mistNoise();
    assert.deepEqual([v.length, Math.min(...v), Math.max(...v)], [65536, 0, 255]);
    for (let y = 0; y < 256; y++) assert.ok(Math.abs(v[y * 256 + 255] - v[y * 256]) < 24);
});

test('a kind drawn in sheets keeps no particles alive', () => {
    const live = { day: 18, night: 18 },
        kinds = kindsOf({
            kinds: [
                { id: 'mist', live, sheets: { reach: 7 } },
                { id: 'leaves', live },
            ],
        }); // prettier-ignore
    assert.deepEqual(liveOf([{ kind: 'mist' }, { kind: 'leaves' }], kinds), live);
});
