// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The World page's parts that draw nothing: the changes to the world file (js/world/edits.js), where the areas go
// (js/world/place.js), what the atlas says of them (js/world/atlas.js), and the name a copy is offered (js/world/details.js).

import './browser.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Atlas, modeOf } from '../js/world/atlas.js';
import { edited, idFor, joined, keepGroup, parted } from '../js/world/edits.js';
import { placed, rows, snapped } from '../js/world/place.js';
import { namedArea } from '../js/arealinks.js';

const { copyName } = await import('../js/world/details.js');

const area = (name, tiles = [16, 16], kind = 'surface') => ({ name, tiles, size: tiles.map(t => t * 10), tileset: 'ttr01', kind });

/** Harbour and coast road side by side, a moor alone, an inn in the harbour. */
const answer = (world = null) => ({
    module: 'isles.mod',
    areas: { harbour: area('Harbour'), coast: area('Coast Road', [8, 16]), moor: area('Moor'), inn: area('Inn', [4, 4], 'interior') },
    ways: [
        { from: 'harbour', to: 'coast', kind: 'trigger', n: 0, tag: 'a', at: [158, 80], lands: [2, 80] },
        { from: 'inn', to: 'harbour', kind: 'door', n: 0, tag: 'b', at: [5, 0], lands: [50, 50] },
    ],
    findings: [],
    layout: {
        at: { harbour: [0, 0], coast: [160, 0] },
        groups: [{ areas: ['harbour', 'coast'], kept: world ? 2 : 0, ...(world && { place: 'port' }) }],
        inside: { inn: 'harbour' },
        unplaced: { moor: 'No exit leads there.' },
        adrift: [],
    },
    start: 'harbour',
    copies: {},
    version: '',
    missing_haks: [],
    lost: [],
    gone: [],
    world,
});

test('an edit sets and takes out keys, keeps what it does not know, and drops a place nothing is in', () => {
    const file = {
        format: 'nwn-world',
        version: 1,
        'x-tool': 1,
        places: { port: { name: 'Port' }, isle: { name: 'Isle', pin: { x: 1, y: 2 } } },
        areas: { harbour: { place: 'port', at: [0, 0], 'x-note': 'kept' } },
    };
    const out = edited(file, { areas: { harbour: { place: null, at: null, region: 'north' } } });
    assert.deepEqual(out.areas.harbour, { 'x-note': 'kept', region: 'north' });
    assert.deepEqual(Object.keys(out.places), ['isle']); // (pinned: it says something)
    assert.equal(out['x-tool'], 1);
    assert.equal(file.areas.harbour.place, 'port'); // (a copy was changed)
    assert.deepEqual(edited(null, { areas: { moor: { region: null } } }), { format: 'nwn-world', version: 1, areas: {} });
});

test('a way is taken out as the engine names it, whatever the order of its keys', () => {
    const file = {
        ways: [
            { from: 'a', to: 'b' },
            { from: 'a', to: 'b', kind: 'ship', who: 'Ann' },
        ],
    }; // prettier-ignore
    assert.deepEqual(edited(file, { drop: { ways: [{ who: 'Ann', kind: 'ship', by: 'world', to: 'b', from: 'a' }] } }).ways, [
        { from: 'a', to: 'b' },
    ]);
    assert.equal(edited(file, { drop: { ways: [{ from: 'a', to: 'b', kind: 'script', by: 'world' }] } }).ways.length, 1);
});

test('an id is what the engine takes, and none that is there', () => {
    assert.equal(idFor("Port Llast - Kendrack's", {}), 'port-llast-kendrack-s');
    assert.equal(idFor('Port', { port: {}, 'port-2': {} }), 'port-3');
    assert.equal(idFor('!!', {}), 'place');
});

test('an area put beside another joins its place, and spots only worked out are written down with it', () => {
    const atlas = new Atlas(answer());
    const file = edited(null, joined(atlas, ['moor'], 'coast', { moor: [80, 0] }));
    assert.deepEqual(file.places, { harbour: { name: 'Harbour' } });
    assert.deepEqual(file.areas.moor, { place: 'harbour', at: [240, 0] });
    assert.deepEqual(file.areas.coast, { place: 'harbour', at: [160, 0] });
    // (beside an area in no group: a place of the two)
    const two = edited(null, joined(atlas, ['harbour', 'coast'], 'moor', { harbour: [-160, 0], coast: [0, 160] }));
    assert.deepEqual(two.areas, {
        moor: { place: 'moor', at: [0, 0] },
        harbour: { place: 'moor', at: [-160, 0] },
        coast: { place: 'moor', at: [0, 160] },
    });
});

test('an area moved within its group keeps the others where they are', () => {
    const atlas = new Atlas(answer());
    const file = edited(null, joined(atlas, ['coast'], 'harbour', { coast: [160, 10] }));
    assert.deepEqual(file.areas, { harbour: { place: 'harbour', at: [0, 0] }, coast: { place: 'harbour', at: [160, 10] } });
});

test('an area taken out of its group gets a place of its own; one in none has nothing to keep', () => {
    const atlas = new Atlas(answer());
    const file = edited(null, parted(atlas, ['coast']));
    assert.deepEqual(file.areas.coast, { place: 'coast-road', at: [0, 0] });
    assert.deepEqual(file.areas.harbour, { place: 'harbour', at: [0, 0] });
    assert.equal(parted(atlas, ['moor']), null);
    assert.equal(parted(atlas, ['harbour', 'coast']), null);
    assert.deepEqual(keepGroup(atlas, atlas.groups[0], 'The Port').edit.places, { 'the-port': { name: 'The Port' } });
});

test('areas lie on the page as in the world, north up, with the loose ones clear of them', () => {
    const atlas = new Atlas(answer());
    const { pos, titles } = placed(atlas, null, 1.5);
    assert.deepEqual([pos.coast[0] - pos.harbour[0], pos.coast[1] - pos.harbour[1]], [160, 0]);
    assert.ok(pos.moor[1] >= 160 || pos.moor[0] >= 240, `${pos.moor}`);
    assert.ok(!('inn' in pos));
    assert.equal(titles.length, 2);
    const boxes = Array.from({ length: 7 }, () => ({ w: 100, h: 100 }));
    const { at, w, h } = rows(boxes, 10, 10, 1.5);
    assert.equal(new Set(at.map(String)).size, 7);
    assert.ok(w > h);
});

test('an area held near another catches its edges, and one far from all is left', () => {
    const atlas = new Atlas(answer());
    const pos = { harbour: [0, 0], coast: [160, 0], moor: [-166, 7] };
    assert.deepEqual(snapped(atlas, pos, ['moor'], 20), { near: 'harbour', by: [6, -7] });
    assert.equal(snapped(atlas, { ...pos, moor: [-400, 0] }, ['moor'], 20).near, null);
    // (no edges level: whole tiles)
    assert.deepEqual(snapped(atlas, { ...pos, moor: [-158, 63] }, ['moor'], 20), { near: 'harbour', by: [-2, -3] });
});

test('an area inside another has its region and pin, and one without is shown at the pinned one it leads to', () => {
    const world = {
        format: 'nwn-world',
        version: 1,
        regions: { north: { name: 'The North' } },
        places: { port: { name: 'Port' } },
        areas: { harbour: { place: 'port', at: [0, 0], region: 'north' }, coast: { place: 'port', at: [160, 0], pin: { x: 5, y: 6 } } },
    };
    const atlas = new Atlas(answer(world));
    assert.equal(atlas.regionName(atlas.region('inn')), 'The North');
    assert.equal(atlas.pin('harbour'), null);
    assert.deepEqual(atlas.shownPin('harbour'), { x: 5, y: 6 });
    assert.equal(atlas.flat, true);
    assert.equal(atlas.groupName(atlas.groups[0]), 'Port');
    assert.deepEqual(['Ship', 'teleport', 'climb'].map(modeOf), ['ship', 'portal', 'foot']);
});

test("a copy's name is one the Landscaper takes, and free", () => {
    assert.equal(copyName('map_m2q5new', []), 'map_m2q5n');
    assert.equal(copyName('map_m2q5new', ['map_m2q5n']), 'map_m2q52');
    assert.equal(copyName('inn', ['inn', 'inn2']), 'inn3');
});

test('the address names an area of the Landscaper by a name it could have', () => {
    assert.deepEqual(namedArea('?debug&area=harbour'), { name: 'harbour', rest: '?debug=' });
    assert.deepEqual(namedArea('?area=inn2'), { name: 'inn2', rest: '' });
    for (const q of ['', '?area=', '?area=../x', '?area=Harbour', '?area=toolongname']) assert.equal(namedArea(q), null, q);
});
