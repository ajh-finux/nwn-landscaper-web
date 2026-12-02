// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './importmap.js';
import { prepareNativeWater } from '../procedural/native-water.js';
const { Area, WET_DEPTH } = await import('../js/area.js');

test('32x32 native grid: preserve 198 existing bodies and represent more than 512 exact sloping patches', () => {
    const nx = 513,
        ny = 513,
        count = nx * ny;
    const baseHeights = new Float32Array(count).fill(10),
        heights = baseHeights.slice();
    const sourceBodies = [];
    for (let n = 0; n < 198; n++) {
        const i = 2 + (n % 99) * 5,
            j = 2 + Math.floor(n / 99) * 5;
        sourceBodies.push({ id: n + 1, i, j, level: 11 + n / 1024, bounds: [i, j, i + 1, j + 1], opaque: { n } });
    }
    const mask = new Uint8Array(count),
        surface = new Array(count).fill(null);
    // More than 512 distinct Float32 surfaces: two separated runs per
    // column. No coalescing different levels, no full-grid/body preflight.
    for (let i = 1; i <= 511; i++)
        for (const j of [150, 350]) {
            const k = j * nx + i;
            mask[k] = 1;
            heights[k] = 8;
            surface[k] = Math.fround(9 + i / 1024 + j / 4096);
        }
    const route = { id: 'slope', kind: 'river', provenance: { original: true } };
    const options = {
        regionId: 'region',
        areaId: 'large',
        sourceSha256: 'a'.repeat(64),
        datum: 19,
        nx,
        ny,
        baseHeights,
        heights,
        chasm: null,
        sourceBodies,
        footprints: [{ route, mask, surface, count: 1022 }],
        covered: mask,
    };
    const result = prepareNativeWater(options);
    assert.equal(result.summary.sourceBodyCount, 198);
    assert.equal(result.summary.generatedBodyCount, 1022);
    assert.equal(result.summary.generatedSamples, 1022);
    assert.deepEqual(result.bodies.slice(0, 198), sourceBodies);
    assert.deepEqual(prepareNativeWater(options), result);
    // Actual Area flood kernel (without the unrelated exterior scenery halo).
    const area = new Area('large', 32, heights);
    area.water = result.bodies;
    area.floodWater();
    const original = new Area('large', 32, baseHeights);
    original.water = sourceBodies;
    original.floodWater();
    for (let k = 0; k < count; k++) {
        const expected = surface[k] === null ? original.surfaceLevel[k] : surface[k];
        assert.equal(area.surfaceLevel[k], expected, 'surface ' + k);
        assert.equal(area.waterLevel[k], expected - heights[k] < WET_DEPTH ? NaN : expected, 'wet ' + k);
    }
    const changed = heights.slice();
    changed[2 * nx + 2] = 30;
    assert.throws(() => prepareNativeWater({ ...options, heights: changed }), /changes existing water/);
    const reset = prepareNativeWater({ ...options, heights: baseHeights, footprints: [], covered: new Uint8Array(count) });
    assert.deepEqual(reset.bodies, sourceBodies);
    assert.equal(reset.summary.generatedBodyCount, 0);
});
