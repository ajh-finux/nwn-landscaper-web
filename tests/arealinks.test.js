// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Go to linked area (arealinks.js): only an exact tag of the right kind in another area counts, several are all offered, and
// nothing goes while the area open could lose an edit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entranceAreas, goRefusal, isTarget, linkedAreas } from '../js/arealinks.js';

const links = [
    { tag: 'wp_mine', area: 'mine', kind: 'waypoint', module: 'world', created: 'm1' },
    { tag: 'wp_mine', area: 'mine', kind: 'waypoint', module: 'world', created: 'm1' },
    { tag: 'WP_MINE', area: 'cave', kind: 'waypoint', module: 'world', created: 'c1' },
    { tag: 'wp_mine', area: 'town', kind: 'waypoint', module: 'world', created: 't1' },
    { tag: 'gate', area: 'mine', kind: 'door', module: 'world', created: 'm1' },
    { tag: 'gate', area: 'fort', kind: 'door', module: 'other', created: null },
    { tag: 'gate', area: 'bay', kind: 'waypoint', module: 'world', created: 'b1' },
    { tag: 'twn_ent2', area: 'town', kind: 'door', module: 'world', created: 't1' },
];

test('a transition leads to the areas whose waypoint has its tag exactly, not the area open', () => {
    assert.deepEqual(linkedAreas({ LinkedTo: 'wp_mine', LinkedToFlags: 2 }, links, 'town'), [
        { area: 'mine', module: 'world', created: 'm1' },
    ]);
    // (no match by case, name or part of a tag)
    assert.deepEqual(linkedAreas({ LinkedTo: 'wp_min', LinkedToFlags: 2 }, links, 'town'), []);
    assert.deepEqual(linkedAreas({ LinkedTo: 'mine', LinkedToFlags: 2 }, links, 'town'), []);
});

test('a door leads only to doors, and several matches are all offered by name', () => {
    assert.deepEqual(
        linkedAreas({ LinkedTo: 'gate', LinkedToFlags: 1 }, links, 'town').map(t => t.area),
        ['fort', 'mine'],
    );
    assert.deepEqual(
        linkedAreas({ LinkedTo: 'gate', LinkedToFlags: 2 }, links, 'town').map(t => t.area),
        ['bay'],
    );
});

test('a link that leads nowhere, or no links yet, offers nothing', () => {
    assert.deepEqual(linkedAreas({ LinkedTo: 'gate', LinkedToFlags: 0 }, links, 'town'), []);
    assert.deepEqual(linkedAreas({ LinkedTo: 'gate' }, links, 'town'), []);
    assert.deepEqual(linkedAreas({ LinkedTo: '', LinkedToFlags: 1 }, links, 'town'), []);
    assert.deepEqual(linkedAreas(undefined, links, 'town'), []);
    assert.deepEqual(linkedAreas({ LinkedTo: 'gate', LinkedToFlags: 1 }, undefined, 'town'), []);
});

test("an entrance leads to the area whose door has its link's tag", () => {
    assert.deepEqual(entranceAreas('twn_ent2', links, 'mine'), [{ area: 'town', module: 'world', created: 't1' }]);
    assert.deepEqual(entranceAreas('twn_ent2', links, 'town'), []);
    assert.deepEqual(entranceAreas(undefined, links, 'mine'), []);
});

test('nothing goes while an edit of the area open could be lost', () => {
    assert.equal(goRefusal({}), null);
    assert.equal(goRefusal({ live: { status: 'live', pending: 0 } }), null);
    assert.match(goRefusal({ owner: 'alice' }), /by invite/);
    assert.match(goRefusal({ stroke: true }), /stroke/);
    assert.match(goRefusal({ live: { status: 'live', pending: 2 } }), /not reached the session/);
    assert.match(goRefusal({ live: { status: 'offline', pending: 0 } }), /not reached the session/);
    assert.match(goRefusal({ unsaved: true }), /saving/);
    assert.match(goRefusal({ saveFailed: true }), /only in this browser/);
});

test('the area opened is kept only when it is the one offered', () => {
    const target = { area: 'mine', created: 'm1' };
    assert.equal(isTarget({ name: 'mine', created: 'm1' }, target), true);
    // Deleted and made again under its name since the list was read: another area.
    assert.equal(isTarget({ name: 'mine', created: 'm2' }, target), false);
    assert.equal(isTarget({ name: 'mine', created: null }, target), false);
    // An area made before ids, or imported, is known by its name only.
    assert.equal(isTarget({ name: 'fort', created: null }, { area: 'fort', created: null }), true);
    assert.equal(isTarget({ name: 'fort', created: 'f9' }, { area: 'fort', created: null }), false);
});
