// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The path check's warnings as map markers (markers.js): each kind at its place with its label, and a kind without a tile, or
// one this editor doesn't know, never breaks the map (a bridge not crossed did: no `tile`).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markerOf } from '../js/markers.js';

test("every kind of the path check's warnings has a marker at its place, and one without a place none", () => {
    const at = w => markerOf(w)?.at;
    const label = w => markerOf(w)?.label;
    assert.deepEqual(at({ kind: 'failed_route', from: [1, 1], to: [9, 9], stops_at: [2, 2] }), [2, 2]);
    assert.equal(label({ kind: 'closed_passage', at: [3, 4] }), 'Passage closed');
    assert.equal(label({ kind: 'expensive_crossing', tile: [8, 2], from: [89, 20], to: [80, 25] }), 'Tile 8,2: too winding');
    const bridge = { kind: 'bridge_not_crossed', bridge: 0, from: [80, 80], to: [70, 40], why: '…' };
    assert.deepEqual(markerOf(bridge), { at: [75, 60], label: 'Bridge not crossed', color: 0xff9a1f });
    assert.equal(label({ kind: 'ambience_skipped', at: [5, 5], count: 3 }), 'Ambience left out');
    assert.equal(label({ kind: 'some_new_check', at: [1, 2] }), 'some new check');
    assert.deepEqual(markerOf({ kind: 'unwalked_surface', surface: 17, at: [86, 46] }), {
        at: [86, 46],
        label: 'Water not walked in the game',
        color: 0xe0402a,
    });
    assert.equal(label({ kind: 'unwalked_surface', surface: 15, at: [1, 1] }), 'Not walked in the game');
    assert.equal(markerOf({ kind: 'expensive_crossing' }), null);
    assert.equal(markerOf({ kind: 'bridge_not_crossed', from: [1, 2] }), null);
});
