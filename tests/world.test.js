// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The World page's parts that draw nothing: the changes to the world file (js/world/edits.js), where the areas go
// (js/world/place.js), what the atlas says of them (js/world/atlas.js), and the name a copy is offered (js/world/details.js).

import './browser.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Atlas, modeOf } from '../js/world/atlas.js';
import { awayFrom, wayBack } from '../js/world/arrive.js';
import { edited, idFor, joined, keepGroup, parted, putBack, takenOut } from '../js/world/edits.js';
import { placed, rows, snapped } from '../js/world/place.js';
import { changedIn, doing, leftOut, listed } from '../js/world/make.js';
import { namedArea } from '../js/arealinks.js';

const { copyName } = await import('../js/world/details.js');
const { notesOf } = await import('../js/world/routes.js');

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

test('an exit led elsewhere is put back alone, and the list goes with the last one', () => {
    const change = (n, more = {}) => ({
        area: 'harbour',
        kind: 'trigger',
        n,
        tag: 'a',
        at: [158, 80],
        into: 'moor',
        to: 'WP_moor_1',
        ...more,
    });
    const world = { format: 'nwn-world', version: 1, exits: [change(0), change(1)] };
    const atlas = new Atlas({ ...answer(world), changes: [change(0), change(1, { stale: 'gone' })] });
    const one = edited(world, putBack(atlas, atlas.changes[0]));
    assert.deepEqual(one.exits, [change(1)]);
    assert.ok(!('exits' in edited(one, { exits: [] })));
    const way = { from: 'harbour', kind: 'trigger', n: 0, tag: 'a', linked_to: 'WP_moor_1', changed: true };
    assert.equal(atlas.changeOf(way), atlas.changes[0]);
    assert.equal(atlas.changeOf({ ...way, changed: false }), undefined);
});

test('a route taken out goes with its captain, unless that one offers another', () => {
    const route = (id, person) => ({ id, area: 'harbour', into: 'moor', mode: 'ship', ...(person && { person }) });
    const world = {
        format: 'nwn-world',
        version: 1,
        routes: [route('r1', 'p1'), route('r2', 'p1'), route('r3', 'p2'), route('r4')],
        people: [{ id: 'p1' }, { id: 'p2' }],
    };
    const atlas = new Atlas({ ...answer(world), routes: [] });
    const ids = list => list?.map(o => o.id);
    const one = edited(world, takenOut(atlas, 'r1'));
    assert.deepEqual(
        [ids(one.routes), ids(one.people)],
        [
            ['r2', 'r3', 'r4'],
            ['p1', 'p2'],
        ],
    );
    const other = edited(world, takenOut(atlas, 'r3'));
    assert.deepEqual([ids(other.routes), ids(other.people)], [['r1', 'r2', 'r4'], ['p1']]);
    const none = edited(world, { routes: [], people: [] });
    assert.ok(!('routes' in none) && !('people' in none));
});

test('what a route by somebody costs and who else gets it is said before it is added', () => {
    const crew = { can: 'add', cost: 40, ticket: '', count: 1, others: [], offers: [] };
    const name = r => r.toUpperCase();
    assert.match(notesOf({ ...crew, others: ['Ann', 'Bo'] }, name)[0], /^Ann and Bo here have the same conversation/);
    assert.match(notesOf(crew, name)[0], /^The price stays 40 gold/);
    assert.match(notesOf({ ...crew, cost: 0 }, name)[0], /^It stays free/);
    assert.match(notesOf({ ...crew, can: 'move', offers: [{ into: 'moor' }] }, name)[0], /^It leads to MOOR now/);
    assert.deepEqual(notesOf({ ...crew, fresh: {} }, name), ['It costs 40 gold.']);
});

test('the exit that leads back is the door one arrives at, else the closest transition within 15 m', () => {
    const shape = [
        [0, 10],
        [2, 10],
        [2, 30],
        [0, 30],
    ];
    const gate = { kind: 'trigger', n: 0, tag: 'gate', at: [1, 20], shape };
    const shed = { kind: 'door', n: 0, tag: 'shed', at: [9, 20] }; // (leads nowhere: no way back unless chosen)
    const inn = { kind: 'door', n: 1, tag: 'inn', at: [30, 20], to: 'x' };
    const post = { kind: 'waypoint', n: 0, tag: 'post', at: [8, 20] };
    const spots = [gate, shed, inn, post];
    assert.deepEqual([awayFrom(gate, [1, 12]), awayFrom(gate, [6, 28]), awayFrom(inn, [30, 23])], [0, 4, 3]);
    assert.equal(wayBack(spots, post, post.at), gate);
    assert.equal(wayBack(spots, shed, shed.at), shed);
    assert.equal(wayBack(spots, null, [28, 20]), inn);
    assert.equal(wayBack(spots, null, [28, 20], inn), null);
    assert.equal(wayBack(spots, null, [60, 60]), null);
});

test('what goes into the module made, and what does not, is said in words', () => {
    assert.deepEqual([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map(listed), ['', 'a', 'a and b', 'a, b and c']);
    assert.equal(changedIn({ exits: 2, routes: 1, arrivals: 0 }), '2 exits led elsewhere and 1 new route');
    assert.equal(changedIn({ exits: 0, routes: 0, arrivals: 0 }), '');
    const nameOf = r => r.toUpperCase();
    assert.deepEqual(leftOut({ kind: 'area', area: 'a', what: 'mine', why: 'fix this first: no way in' }, nameOf), {
        title: 'A',
        why: 'Fix this first: no way in.',
    });
    assert.equal(leftOut({ kind: 'exit', area: 'a', into: 'b', what: 'gate', why: 'x' }, nameOf).title, 'A to B, by “gate”');
    assert.equal(leftOut({ kind: 'route', area: 'a', into: 'b', what: 'Ada', why: 'x' }, nameOf).title, 'A to B, with Ada');
});

test('the job names the area exported with its step, and its own steps alone', () => {
    const tiles = { step: 'tiles', done: 3, total: 9 };
    assert.deepEqual(doing({ area: 'hill', progress: tiles }, ['hill']), { title: 'Exporting hill', step: 'Building the tiles: 3 of 9' });
    assert.deepEqual(doing({ area: 'hill', progress: { step: 'done' } }, ['hill']).step, '');
    assert.deepEqual(doing({ area: 'Writing the module', progress: tiles }, ['hill']), { title: 'Writing the module', step: '' });
    assert.match(doing({ area: 'x.mod', progress: { step: 'waiting' } }, []).title, /^Waiting for the engine/);
});
