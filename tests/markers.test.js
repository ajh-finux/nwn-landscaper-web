// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The path check's warnings as map markers (markers.js): each kind at its place with its label, and a kind without a tile, or
// one this editor doesn't know, never breaks the map (a bridge not crossed did: no `tile`).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markerOf, onTheMap } from '../js/markers.js';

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
    assert.deepEqual(markerOf({ kind: 'unwalked_surface', surface: 17, rows: [], routes: 208, at: [86, 46] }), {
        at: [86, 46],
        label: 'Water not walked in the game: 208 routes stop',
        color: 0xe0402a,
    });
    assert.equal(
        label({ kind: 'unwalked_surface', surface: 17, rows: [], routes: 1, at: [1, 1] }),
        'Water not walked in the game: 1 route stops',
    );
    assert.equal(label({ kind: 'unwalked_surface', surface: 15, at: [1, 1] }), 'Ground not walked in the game');
    assert.equal(markerOf({ kind: 'expensive_crossing' }), null);
    assert.equal(markerOf({ kind: 'bridge_not_crossed', from: [1, 2] }), null);
});

test('routes stopped by ground the game does not walk are left to one marker on each stretch of it; other stops keep theirs', () => {
    const stretch = (k, at) => ({ kind: 'unwalked_surface', surface: 17, stretch: k, rows: [], routes: 1, at });
    const stop = (at, more = {}) => ({ kind: 'failed_route', from: [0, 0], to: [9, 9], stops_at: at, ...more });
    const warnings = [
        stretch(0, [50, 50]),
        stretch(1, [90, 70]),
        stop([48, 40], { cause: 'unwalked_surface', surface: 17, stretch: 0 }),
        stop([88, 70], { cause: 'unwalked_surface', surface: 17, stretch: 1 }),
        stop([10, 10]),
        // (a stretch the report doesn't carry: its route keeps its own marker)
        stop([20, 20], { cause: 'unwalked_surface', surface: 17, stretch: 5 }),
    ];
    assert.deepEqual(
        onTheMap(warnings).map(w => markerOf(w).at),
        [
            [50, 50],
            [90, 70],
            [10, 10],
            [20, 20],
        ],
    );
});

test('a wall’s gate the game misses is named', () => {
    const m = markerOf({ kind: 'gate_not_reached', wall: 3, gate: 2, at: [10, 20], why: '…' });
    assert.deepEqual([m.at, m.label], [[10, 20], 'Gate 2 of wall 3 missed: slide it along']);
});
