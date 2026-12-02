// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { DRAW_TOOLS, createDrawProfiles, drawDestination, validDrawProfile } from '../js/draw-tools.js';

const vector = (id, name, extra = {}) => ({ id, name, kind: 'vector', visible: true, locked: false, ...extra });
const base = { id: 'base', name: 'Base terrain', kind: 'terrain', visible: true, locked: false };
const layers = [base, vector('roads', 'Roads'), vector('water', 'Streams'), vector('custom', 'My planning')];

test('Draw chooses named design destinations, custom vector overrides, never Base for designs', () => {
    assert.deepEqual(
        DRAW_TOOLS.map(x => x.id),
        ['road', 'stream', 'lake', 'coastline', 'forest-edge', 'cliff', 'shape'],
    );
    assert.equal(drawDestination(layers, 'road', 'base').id, 'roads');
    assert.equal(drawDestination(layers, 'stream', 'roads').id, 'water');
    assert.equal(drawDestination(layers, 'road', 'water').id, 'roads');
    assert.equal(drawDestination(layers, 'road', 'custom').id, 'custom');
    assert.equal(drawDestination(layers, 'shape', 'custom').id, 'base');
    const target = { id: 'terrain-features', name: 'Terrain features' };
    assert.deepEqual(drawDestination(layers, 'forest-edge', 'base'), target);
    assert.deepEqual(drawDestination(layers, 'cliff', 'base'), target);
    assert.deepEqual(drawDestination([...layers, vector('terrain-features', 'Terrain features')], 'cliff', 'base'), target);
    assert.equal(drawDestination(layers, 'lake', 'base').id, 'water');
    assert.equal(drawDestination(layers, 'coastline', 'base').id, 'water');
    assert.equal(drawDestination(layers, 'cliff', 'custom').id, 'custom');
});

test('Draw refuses hidden/locked or incompatible destinations', () => {
    assert.throws(
        () =>
            drawDestination(
                layers.map(l => (l.id === 'custom' ? { ...l, locked: true } : l)),
                'road',
                'custom',
            ),
        /My planning is locked\. Open Layers and turn off Lock/,
    );
    assert.throws(
        () =>
            drawDestination(
                layers.map(l => (l.id === 'water' ? { ...l, visible: false } : l)),
                'stream',
                'base',
            ),
        /Streams is hidden\. Open Layers and enable Show/,
    );
    assert.throws(
        () =>
            drawDestination(
                layers.map(l => (l.id === 'water' ? { ...l, locked: true } : l)),
                'stream',
                'base',
            ),
        /Streams is locked\. Open Layers and turn off Lock/,
    );
    assert.throws(
        () => drawDestination([...layers, vector('terrain-features', 'Terrain features', { kind: 'reference' })], 'cliff', 'base'),
        /Terrain features is not a vector layer\. Open Layers/,
    );
    assert.throws(
        () =>
            drawDestination(
                layers.filter(l => l.id !== 'water'),
                'stream',
                'base',
            ),
        /Missing destination layer: Streams\. Open Layers/,
    );
    assert.throws(() => drawDestination([{ ...base, locked: true }], 'shape', 'base'), /locked/);
});

test('Draw settings are independent per function and participant, bounded and copied', () => {
    const host = createDrawProfiles(),
        guest = createDrawProfiles();
    const road = { width: 8, height: 1, density: 0.25, side: 'left', blocking: true };
    const stream = { width: 2, height: 4, density: 0.9, side: 'right', blocking: false };
    host.remember('road', road);
    host.remember('stream', stream);
    assert.deepEqual(host.get('road'), road);
    assert.deepEqual(host.get('stream'), stream);
    assert.notDeepEqual(guest.get('road'), road);
    const copy = host.get('road');
    copy.width = 50;
    assert.equal(host.get('road').width, 8);
    assert.equal(validDrawProfile({ ...road, height: -1 }), false);
    assert.throws(() => host.remember('road', { ...road, width: 0 }), /Invalid/);
    assert.deepEqual(host.get('road'), road);
});
