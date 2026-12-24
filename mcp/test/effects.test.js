// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames and smoke the pictures leave out, named: what, where, and whether the game shows them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { inShots, leftOutEffects } = await import('../effects.js');

const effect = texture => ({ texture, at: [0, 0, 2] });
const models = {
    fire: { effects: [effect('fxpa_flame00'), effect('fxpa_smoke01'), effect('fxpa_flame00')] },
    bracket: { effects: [effect('fxpa_flame00')] },
    stool: {},
};
const lib = {
    model: async m => models[m] ?? null,
    blueprintModel: async (_, resref) => ({ plc_campfr: 'fire', plc_stool: 'stool' })[resref] ?? null,
};
const thing = (blueprint, x, y) => ({ kind: 'placeable', blueprint, x, y });

test('a campfire’s flame and smoke are named once, with where they are; a stool has none', async () => {
    const a = { objects: [], things: [thing('plc_campfr', 10, 10), thing('plc_campfr', 20, 10), thing('plc_stool', 5, 5)] };
    const r = await leftOutEffects(lib, a, []);
    assert.deepEqual(r.effects_not_drawn, [
        {
            of: 'placeable plc_campfr',
            what: 'flame, smoke',
            count: 2,
            at: [
                [10, 10],
                [20, 10],
            ],
        },
    ]);
    assert.doesNotMatch(r.effects_note, /baking/);
});

test('an import’s own torch counts, by the model it has', async () => {
    const own = [{ kind: 'placeable', resref: 'any', model: 'bracket', x: 3, y: 4 }];
    const r = await leftOutEffects(lib, { objects: [], things: [] }, own);
    assert.deepEqual(r.effects_not_drawn, [{ of: 'placeable any', what: 'flame', count: 1, at: [[3, 4]] }]);
});

test('a baked fire loses its flame in the game too; one placed as a placeable keeps it', async () => {
    const a = {
        objects: [
            { model: 'fire', x: 1, y: 1, baked: true },
            { model: 'fire', x: 2, y: 2, baked: false },
        ],
        things: [],
    };
    const r = await leftOutEffects(lib, a, []);
    assert.deepEqual(
        r.effects_not_drawn.map(e => !!e.baked),
        [true, false],
    );
    assert.match(r.effects_note, /baking an object leaves its particles out/);
});

test('nothing burning: nothing said', async () => {
    assert.deepEqual(await leftOutEffects(lib, { objects: [], things: [thing('plc_stool', 1, 1)] }, []), {});
});

test('only what a shot faces, within reach', () => {
    const shots = [{ from: { x: 0, y: 0 }, to: { x: 0, y: 10 }, fov: 60 }];
    assert.equal(inShots({ x: 1, y: 20 }, shots, 1.6), true);
    assert.equal(inShots({ x: 0, y: -20 }, shots, 1.6), false);
    assert.equal(inShots({ x: 0, y: 90 }, shots, 1.6), false);
});
