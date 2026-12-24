// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames, smoke and glows in the 3D view: how many particles each emitter keeps alive, where they are drawn, what an older
// engine leaves to guess, and that an area without any never draws by itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const THREE = await import('three');
const { aliveOf, emitterOf, madeEachSecond, runsIn, stateOf } = await import('../js/emitters.js');
const { EffectsLayer, MOST, MOVES_WITHIN, particlesOf, STILL_AT } = await import('../js/effectsview.js');

/** The base game's free torch (plc_j03), as the engine sends it. */
const flame = (more = {}) => ({
    texture: 'fxpa_flame00',
    at: [0, -0.1, 3],
    emitter: {
        update: 'Fountain',
        render: 'Normal',
        blend: 'Lighten',
        x: [1, 0, 0],
        z: [0, 0, 1],
        rate: 4.5,
        life: 2,
        velocity: [0.1, 0],
        spread: 0.35,
        mass: 0,
        spin: 0,
        area: [0.1, 0.1],
        size: [0.5, 1, 0.5, 1],
        color: [
            [1, 1, 1],
            [1, 1, 1],
        ],
        alpha: [1, 0.1],
        grid: [4, 4],
        frames: [0, 15],
        fps: 24,
        random: true,
        blur: 0,
        tinted: false,
        p2p: false,
        chunk: false,
        ...more,
    },
});
const smoke = { ...flame({ blend: 'Normal' }), texture: 'fxpa_smoke01' };
const at = (x, y = 0, z = 0) => new THREE.Matrix4().makeTranslation(x, y, z);
/** Particle `k`'s numbers of kind `i` (particlesOf's data, by the shader's order). */
const row = (b, i, k = 0) => b.data[i].slice(k * 4, k * 4 + 4);

test('an emitter keeps as many particles alive as the client makes in their life', () => {
    // (made on a frame of 60 a second, what is left of the time forgotten)
    assert.equal(madeEachSecond({ rate: 5 }), 5);
    assert.equal(madeEachSecond({ rate: 40 }), 30);
    assert.equal(madeEachSecond({ rate: 60 }), 60);
    assert.equal(madeEachSecond({ rate: 130 }), 120);
    const { n, period } = aliveOf(emitterOf(flame({ rate: 5 })));
    assert.equal(n, 10);
    assert.equal(period, 2, 'a place is born again once its particle has died');
    assert.equal(aliveOf(emitterOf(flame({ life: 0 }))).n, 0, 'one that lives no time is never seen');
    assert.equal(aliveOf(emitterOf(flame({ update: 'Single', life: -1 }))).n, 1);
});

test('what the view can’t draw is told from what it can, and an older engine’s flame is guessed', () => {
    assert.ok(emitterOf(flame()));
    for (const more of [{ update: 'Lightning' }, { p2p: true }, { chunk: true }]) assert.equal(emitterOf(flame(more)), null);
    const old = texture => emitterOf({ texture, at: [0, 0, 0] });
    assert.deepEqual(old('fxpa_flame01').grid, [4, 4]);
    assert.equal(old('fxpa_smoke01').blend, 'Normal');
    assert.deepEqual(old('fxpa_cndl01').grid, [3, 3]);
    assert.equal(old('fxpa_ring02'), null);
});

test('a torch’s particles start at its flame, turned and sized with it', () => {
    const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(10, 2, 20),
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
        new THREE.Vector3(2, 2, 2),
    );
    const effect = { ...flame(), at: [1, 0, 3] };
    const { batches, near } = particlesOf([{ effects: [effect], matrix }]);
    assert.equal(batches.length, 1);
    const [x, y, z] = row(batches[0], 0);
    // (a quarter turn: the model's east is the area's north, which is -z in the view; twice the size)
    assert.deepEqual(
        [x, y, z].map(v => Math.round(v * 1000) / 1000),
        [10, 8, 18],
    );
    assert.deepEqual(row(batches[0], 5), [0.5, 1, 0.5, 1], 'half the width and height, twice the size');
    assert.ok(row(batches[0], 2)[1] > 0.999, 'they go up');
    assert.ok(near[0].center.distanceTo(new THREE.Vector3(10, 8, 18)) < 1e-6);
});

test('a hundred torches are one draw a texture and blend, the smoke first, no two burning alike', () => {
    const { batches } = particlesOf(Array.from({ length: 100 }, (_, k) => ({ effects: [flame(), smoke], matrix: at(k * 3) })));
    assert.deepEqual(
        batches.map(b => [b.texture, b.blend, b.count]),
        [
            ['fxpa_smoke01', 'normal', 900],
            ['fxpa_flame00', 'adds', 900],
        ],
    );
    const seeds = new Set(Array.from({ length: 900 }, (_, k) => row(batches[1], 0, k)[3]));
    assert.ok(seeds.size > 850, `${seeds.size} seeds`);
});

test('the same things give the same particles, and one more torch leaves the others as they were', () => {
    const two = [at(1), at(9)].map(matrix => ({ effects: [flame()], matrix }));
    const a = particlesOf(two).batches[0],
        b = particlesOf([...two, { effects: [flame()], matrix: at(20) }]).batches[0];
    assert.deepEqual(particlesOf(two).batches[0], a);
    for (const [i, d] of a.data.entries()) assert.deepEqual(b.data[i].slice(0, d.length), d);
});

test('past the most it draws, every emitter gives up the same part', () => {
    const fog = flame({ rate: 60, life: 25 });
    const { batches, near } = particlesOf(Array.from({ length: 40 }, (_, k) => ({ effects: [fog], matrix: at(k) })));
    assert.equal(near.length, 40);
    assert.ok(batches[0].count <= MOST + 40 && batches[0].count > MOST * 0.9, `${batches[0].count}`);
});

test('a near flame in the picture moves; a far one, one behind the camera and none at all hold still', () => {
    const layer = new EffectsLayer(new THREE.Scene());
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 1000);
    camera.updateMatrixWorld();
    const show = z => layer.set([{ effects: [flame()], matrix: at(0, -3, z) }], () => new THREE.Texture());
    assert.equal(layer.moving(camera), false);
    show(-10);
    assert.equal(layer.moving(camera), true);
    assert.deepEqual(layer.size, { draws: 1, particles: 9, emitters: 1, lamps: 0 });
    show(10);
    assert.equal(layer.moving(camera), false);
    show(-MOVES_WITHIN - 10);
    assert.equal(layer.moving(camera), false);
    layer.set([], () => null);
    assert.equal(layer.group.children.length, 0);
});

test('the flames go on from where they were held, and start in mid-burn', () => {
    const layer = new EffectsLayer(new THREE.Scene());
    assert.equal(layer.uTime.value, STILL_AT);
    layer.frame(100, true);
    layer.frame(100.05, true);
    layer.frame(500, false);
    assert.ok(Math.abs(layer.uTime.value - STILL_AT - 0.05) < 1e-6);
    layer.frame(900, true);
    assert.ok(layer.uTime.value - STILL_AT < 0.2, 'no jump after a pause');
});

test('a flame burns in the states its model says: a static placeable’s is still, and an original’s edit counts', () => {
    const torch = { states: ['default', 'on'] };
    const of = (t, blueprint, edited) => runsIn(torch, stateOf({ kind: 'placeable', ...t }, blueprint, edited));
    assert.equal(of({}, { state: 'default', static: true }), false);
    assert.equal(of({ fields: { Static: 0 } }, { state: 'default', static: true }), true);
    assert.equal(of({ fields: { Static: 1 }, state: 'on' }), false);
    assert.equal(of({ fields: { Static: 1 }, state: 'on' }, undefined, { fields: { Static: 0 } }), true);
    assert.equal(of({ state: 'off', fields: { Static: 0 } }), false);
    assert.equal(of({ kind: 'door' }, { state: 'default', static: true }), true);
    const lantern = (t, blueprint, edited) => runsIn({ states: ['on'] }, stateOf({ kind: 'placeable', ...t }, blueprint, edited));
    assert.equal(lantern({}, { state: 'default' }), false);
    assert.equal(lantern({ fields: { AnimationState: 4 } }, { state: 'default' }), true, 'lit by the builder');
    assert.equal(lantern({ fields: { AnimationState: 5 } }, { state: 'on' }), false, 'and put out');
    assert.equal(lantern({ fields: { AnimationState: 4 } }, { state: 'default', static: true }), false, 'a static one never burns');
    assert.equal(lantern({ state: 'off' }, undefined, { fields: { AnimationState: 4 } }), true, 'an original lit');
    assert.equal(runsIn({}, 'still'), true, 'an older engine doesn’t say');
});

test('a lamp shines at its place in the model, all of them in one draw, and moves nothing', () => {
    const layer = new EffectsLayer(new THREE.Scene());
    const lamp = { color: [1.9, 1.9, 1], at: [1, 2, 3] };
    layer.set(
        [
            { effects: [], lamp, matrix: at(10, 5, -20) },
            { effects: [], lamp, matrix: at(12, 5, -20) },
        ],
        () => null,
    );
    assert.deepEqual(layer.size, { draws: 1, particles: 0, emitters: 0, lamps: 2 });
    // (a model's x east, y north, z up; last, the height of the ground it stands on)
    const { aLamp, aLight } = layer.group.children[0].geometry.attributes;
    assert.deepEqual([...aLamp.array.slice(0, 4)], [11, 8, -22, 5]);
    assert.equal(aLight.getY(1), Math.fround(1.9));
    assert.equal(layer.moving(new THREE.PerspectiveCamera()), false);
    layer.set([], () => null);
    assert.deepEqual(layer.size, { draws: 0, particles: 0, emitters: 0, lamps: 0 });
});
