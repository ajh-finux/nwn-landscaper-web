// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { supportsWallExport, dryStoneExportRevision } = await import('../js/dry-stone-native.js');

test('export negotiates the oldest sufficient packet, including revision 4 engines', () => {
    const wall = (dryStone, n = 2) => ({ profile: { dryStone }, anchors: Array(n), shapePreset: n === 2 ? 'road' : 'open-polyline' });
    const walls = [wall({}), wall({ features: [{}, {}] }), wall({}, 3), wall({ terminations: [{ choice: 'wall-taper' }] })];
    for (let n = 1; n <= 4; n++) {
        const selection = walls.slice(0, n);
        assert.equal(dryStoneExportRevision(selection), n);
        for (let engine = 1; engine <= 4; engine++) assert.equal(supportsWallExport(engine, selection), engine >= n);
        for (const invalid of [null, 0, 1.5, '4', 5]) assert.equal(supportsWallExport(invalid, selection), false);
    }
});
