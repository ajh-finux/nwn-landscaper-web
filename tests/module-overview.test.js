// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { navigationAllowed, transitionTargets, unchangedForNavigation } from '../js/module-overview.js';

const town = { name: 'town', module: 'world', tags: [{ kind: 'door', tag: 'exit' }] };
const mine = { name: 'mine', module: 'world', tags: [{ kind: 'waypoint', tag: 'arrival' }] };
const other = { name: 'other', module: 'elsewhere', tags: [{ kind: 'waypoint', tag: 'arrival' }] };
const link = { kind: 'waypoint', tag: 'arrival' };

test('explicit links resolve in the same module only; no invented target', () => {
    assert.deepEqual(transitionTargets(town, link, [town, mine, other]), [mine]);
    assert.deepEqual(transitionTargets(town, link, [town, other]), []);
    assert.deepEqual(transitionTargets(town, { ...link, kind: 'door' }, [town, mine]), []);
    const duplicate = { ...mine, name: 'cave' };
    assert.deepEqual(transitionTargets(town, link, [mine, duplicate]), [mine, duplicate]);
    assert.equal(transitionTargets(town, link, [{ ...mine, tags: [...mine.tags, ...mine.tags] }]).length, 2);
});

test('selected authority and connected host constrain navigation', () => {
    const me = { user: 'alice' };
    assert.equal(navigationAllowed({ active: false }, me, 'alice'), true);
    assert.equal(navigationAllowed({ active: false }, me, 'bob'), false);
    assert.equal(navigationAllowed({ active: false }, { ...me, viewing: 'bob' }, 'bob'), true);
    assert.equal(navigationAllowed({ active: true, host: false, connected: true }, me, 'alice'), false);
    assert.equal(navigationAllowed({ active: true, host: true, connected: false }, me, 'alice'), false);
    assert.equal(navigationAllowed({ active: true, host: true, connected: true }, me, 'alice'), true);
    assert.equal(navigationAllowed({ active: true, host: true, connected: true }, { ...me, viewing: 'bob' }, 'bob'), false);
});

test('edits during load and unsaved work prevent replacement', () => {
    assert.equal(unchangedForNavigation('map', 'map', false), true);
    assert.equal(unchangedForNavigation('map', 'changed', false), false);
    assert.equal(unchangedForNavigation('map', 'map', true), false);
});
