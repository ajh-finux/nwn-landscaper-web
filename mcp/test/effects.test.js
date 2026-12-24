// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames and smoke the pictures leave out, named: what, where, and whether the game shows them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { inShots, leftOutEffects } = await import('../effects.js');

const effect = texture => ({ texture, at: [0, 0, 2] });
/** An effect as the engine sends it now, its emitter with it. */
const thrown = (texture, emitter = {}) => ({ ...effect(texture), emitter: { update: 'Fountain', p2p: false, chunk: false, ...emitter } });
const models = {
    fire: { effects: [effect('fxpa_flame00'), effect('fxpa_smoke01'), effect('fxpa_flame00')] },
    bracket: { effects: [effect('fxpa_flame00')] },
    stool: {},
    torch: { effects: [thrown('fxpa_flame00'), thrown('fxpa_smoke01')] },
    orb: { effects: [thrown('fxpa_flare'), thrown('fxpa_bolt', { update: 'Lightning' })] },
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

test('the editor’s view draws a torch’s flame, so only what it can’t draw is named there', async () => {
    const own = ['torch', 'orb'].map((model, x) => ({ kind: 'placeable', resref: model, model, x, y: 0 }));
    const a = { objects: [{ model: 'torch', x: 5, y: 5 }], things: [thing('plc_campfr', 1, 1)] };
    const r = await leftOutEffects(lib, a, own, { drawn: true });
    assert.deepEqual(
        r.effects_not_drawn.map(e => [e.of, e.what, !!e.baked]),
        [
            ['object torch', 'flame, smoke', true],
            ['placeable orb', 'particles', false],
        ],
        'a baked torch has no flame in the game; the campfire of an engine that sends no emitters is drawn by guess',
    );
    assert.match(r.effects_note, /no picture here can.*baking an object/);
    const game = await leftOutEffects(lib, a, own);
    assert.equal(game.effects_not_drawn.length, 4, 'the engine’s own picture draws none');
    assert.match(game.effects_note, /look_around shows them/);
});

test('a torch the game leaves dark is named as such: static, or placed unlit', async () => {
    const flame = states => ({ ...thrown('fxpa_flame00'), states });
    const models = { wall: { effects: [flame(['default', 'on'])] }, post: { effects: [flame(['on'])] } };
    const lib = {
        model: async m => models[m] ?? null,
        blueprintModel: async (_, resref) => resref,
        blueprintState: async (_, resref) => ({ state: 'default', static: resref === 'wall' }),
    };
    const a = {
        objects: [],
        things: [
            thing('wall', 1, 1),
            { ...thing('wall', 2, 2), fields: { Static: 0 } },
            thing('post', 3, 3),
            { ...thing('post', 4, 4), fields: { AnimationState: 4 } },
        ],
    };
    const r = await leftOutEffects(lib, a, [{ kind: 'placeable', model: 'post', resref: 'post', state: 'on', x: 9, y: 9 }], {
        drawn: true,
    });
    assert.deepEqual(
        r.effects_not_drawn.map(e => [e.of, e.at, !!e.static, !!e.unlit]),
        [
            ['placeable wall', [[1, 1]], true, false],
            ['placeable post', [[3, 3]], false, true],
        ],
    );
    assert.match(r.effects_note, /`Static` to 0.*"AnimationState": 4/);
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
