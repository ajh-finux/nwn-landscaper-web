// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Creatures drawn as their baked models (preview.js creatureModel), and originals at their own height when they stand above the
// ground (on a dock), until moved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const { ThingsTool } = await import('../js/things.js');
const { creatureModel } = await import('../js/preview.js');

test('a creature names its blueprint as the model the view draws', () => {
    const t = Object.create(ThingsTool.prototype);
    assert.equal(t.modelOf({ kind: 'creature', blueprint: 'nw_goblina' }), 'creature:nw_goblina');
    assert.equal(t.modelOf({ kind: 'creature', resref: 'zep_crab2' }), 'creature:zep_crab2', "an original's resref");
    assert.equal(t.modelOf({ kind: 'creature' }), null, 'none to bake');
    assert.equal(t.modelOf({ kind: 'waypoint', resref: 'nw_waypoint001' }), null);
});

test('a creature given another look is drawn in it, and redrawn when it changes', () => {
    const t = Object.create(ThingsTool.prototype);
    const raven = { kind: 'creature', blueprint: 'nw_raven', fields: { Appearance_Type: 242 } };
    assert.equal(t.modelOf(raven), 'creature:nw_raven@242');
    raven.fields.Appearance_Type = '34';
    assert.equal(t.modelOf(raven), 'creature:nw_raven@34');
    raven.fields = { Plot: true };
    assert.equal(t.modelOf(raven), 'creature:nw_raven');
});

test('the engine is asked for the look; one that answers with the blueprint’s own is not drawn as it', async () => {
    engine.reset();
    const asked = [],
        key = 'a'.repeat(64);
    engine.routes.set('GET /api/preview/creature', u => {
        asked.push(u.search);
        return [u.searchParams.get('resref') === 'old_engine' ? { key } : { key, look: 242 }];
    });
    const mesh = { position: [0, 0, 0, 1, 0, 0, 0, 1, 0], normal: [0, 0, 1, 0, 0, 1, 0, 0, 1], uv: [0, 0, 1, 0, 0, 1], index: [0, 1, 2] };
    engine.routes.set(`GET /api/preview-file/${key}/scene.json`, () => [
        { meshes: [{ ...mesh, diffuse: [1, 1, 1], hint: 0, materialAlpha: 1 }] },
    ]);
    assert.equal((await creatureModel('nw_raven@242'))?.children.length, 1);
    assert.deepEqual(asked, ['?resref=nw_raven&look=242']);
    assert.equal(await creatureModel('old_engine@242'), null, 'no picture rather than a raven');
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
