// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Creatures drawn as their baked models (preview.js creatureModel), and originals at their own height when they stand above the
// ground (on a dock), until moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { ThingsTool } = await import('../js/things.js');

test('a creature names its blueprint as the model the view draws', () => {
    const t = Object.create(ThingsTool.prototype);
    assert.equal(t.modelOf({ kind: 'creature', blueprint: 'nw_goblina' }), 'creature:nw_goblina');
    assert.equal(t.modelOf({ kind: 'creature', resref: 'zep_crab2' }), 'creature:zep_crab2', "an original's resref");
    assert.equal(t.modelOf({ kind: 'creature' }), null, 'none to bake');
    assert.equal(t.modelOf({ kind: 'waypoint', resref: 'nw_waypoint001' }), null);
});

test('a moved original stands on the ground, as the export puts it', () => {
    const moved = {};
    const t = Object.create(ThingsTool.prototype);
    Object.assign(t, {
        area: () => ({ originals: { removed: [], moved, edited: {} } }),
        originals: [{ key: 'creature:0', kind: 'creature', resref: 'shop', x: 20, y: 78, z: 6.6, bearing: 0 }],
    });
    assert.equal(t.ghosts()[0].z, 6.6, 'on the dock');
    moved['creature:0'] = { x: 30, y: 70 };
    assert.equal(t.ghosts()[0].z, undefined, 'moved: the ground');
});
