// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Bridges (bridges.js, commands.js `bridge` and `bridgeRemove`): laid, changed, moved and taken away as one undo step each,
// kept in the area's save as the engine reads them, refused when out of bounds, and the ground under one handed to the engine
// for its model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand, counters, setCounters } = await import('../js/commands.js');
const { bridgeAt, bridgeQuery, checkBridge, defaultDeck, groundProfile } = await import('../js/bridges.js');

const json = a => JSON.stringify(a.toJSON());

/** A 3 by 3 tile area, flat at 5 m but for a gully 4 m deep from x = 10 to 20 m. */
function gully() {
    const a = Area.create('gully', 3, 'flat', 5);
    for (let k = 0; k < a.heights.length; k++) {
        const x = (k % a.nx) * 0.625;
        if (x >= 10 && x <= 20) a.heights[k] = 1;
    }
    return a;
}

const plank = { from: [5, 15], to: [25, 15], width: 4, deck: 5, style: 'planks', rails: true };

test('a bridge is laid, changed, moved and taken away, one undo step each', () => {
    const a = gully(),
        empty = json(a);
    const r = applyCommand(a, { type: 'bridge', bridge: plank });
    assert.equal(r.bridge.id, 1);
    assert.deepEqual(a.bridges, [{ id: 1, ...plank }]);
    const laid = json(a);
    applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 1, style: 'arch', width: 6.5 } });
    applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 1, style: 'arch', width: 6.5, from: [5, 20], to: [25, 20] } });
    assert.deepEqual(
        a.bridges.map(b => [b.id, b.style, b.width, b.from[1]]),
        [[1, 'arch', 6.5, 20]],
    );
    applyCommand(a, { type: 'bridgeRemove', id: 1 });
    assert.equal(a.bridges.length, 0);
    a.undo();
    a.undo();
    a.undo();
    assert.equal(json(a), laid, 'back to the bridge as laid');
    a.undo();
    // (all but the id counter, which only goes up)
    assert.equal(json(a).replace(',"nextBridgeId":2', ''), empty);
    a.redo();
    assert.equal(json(a), laid);
    // A new one never takes an id given before, undo or not.
    assert.equal(applyCommand(a, { type: 'bridge', bridge: plank }).bridge.id, 2);
});

test('a bridge is refused out of bounds, and when the one it changes is gone', () => {
    const a = gully();
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, width: 3 } }), /4 to 10 m wide/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, to: [6, 15] } }), /at least 2 m long/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, style: 'rope' } }), /planks or arch/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, style: 'kit:a b' } }), /kit:<id>/);
    // A server's kit, by id: kept as given (a server without it builds planks).
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 7 } }), /no bridge 7/);
    assert.equal(a.undoStack.length, 0, 'a refused one takes no undo step');
    assert.throws(() => checkBridge({ ...plank, rails: 'yes' }), /rails or not/);
    applyCommand(a, { type: 'bridge', bridge: { ...plank, style: 'kit:oak-trestle' } });
    assert.equal(a.bridges.at(-1).style, 'kit:oak-trestle');
});

test('two people laying a bridge at once each get their own id, the same in every editor', () => {
    const a = gully(),
        b = Area.fromJSON(JSON.parse(json(a)));
    const was = counters(a);
    applyCommand(a, { type: 'bridge', bridge: plank });
    // (a live session takes a's back and applies b's first: share.js)
    a.undo();
    setCounters(a, was);
    for (const x of [a, b]) {
        applyCommand(x, { type: 'bridge', bridge: { ...plank, from: [5, 25] } });
        applyCommand(x, { type: 'bridge', bridge: plank });
    }
    assert.equal(json(a), json(b));
    assert.deepEqual(
        a.bridges.map(x => x.id),
        [1, 2],
    );
});

test('the save keeps bridges as the engine reads them, and an area without any as before', () => {
    const a = gully();
    assert.equal('bridges' in a.toJSON(), false);
    applyCommand(a, { type: 'bridge', bridge: { ...plank, from: [5.00049, 15], deck: 5.12345 } });
    const saved = a.toJSON();
    assert.deepEqual(saved.bridges, [{ id: 1, from: [5, 15], to: [25, 15], width: 4, deck: 5.123, style: 'planks', rails: true }]);
    const back = Area.fromJSON(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(back.bridges, a.bridges);
    assert.equal(back.nextBridgeId, 2);
    // (one the editor can't read is left out, and said so)
    const bad = Area.fromJSON({ ...saved, bridges: [...saved.bridges, { id: 2, from: [0, 0] }] });
    assert.equal(bad.bridges.length, 1);
    assert.match(bad.openNotes.join(' '), /1 of its bridges/);
});

test('the deck is level with the higher bank, and the engine gets the ground along it', () => {
    const a = gully();
    a.heights[Math.round(15 / 0.625) * a.nx + Math.round(25 / 0.625)] = 6;
    assert.equal(defaultDeck(a, [5, 15], [25, 15]), 6);
    const ground = groundProfile(a, plank);
    assert.equal(ground.length, 41, 'every half metre of 20 m, both ends');
    assert.equal(ground[0], 5);
    assert.equal(ground[20], 1, 'the gully under its middle');
    // A chasm under it: null there, nothing to stand on.
    a.chasm = new Uint8Array(a.nx * a.ny);
    a.chasm[Math.round(15 / 0.625) * a.nx + Math.round(15 / 0.625)] = 1;
    assert.equal(groundProfile(a, plank)[20], null);
    const q = bridgeQuery(a, { id: 3, ...plank });
    const sent = JSON.parse(decodeURIComponent(q.split('b=')[1]));
    assert.equal(sent.id, undefined, 'the engine gets its fields, not its id');
    assert.deepEqual([sent.from, sent.style, sent.ground.length], [plank.from, 'planks', 41]);
    // A kit stands on its banks alone: the same request whatever the ground under its middle.
    const kit = { id: 4, ...plank, style: 'kit:oak' };
    const before = bridgeQuery(a, kit);
    assert.deepEqual(JSON.parse(decodeURIComponent(before.split('b=')[1])).ground, [5, 6]);
    a.heights[Math.round(15 / 0.625) * a.nx + Math.round(12 / 0.625)] = -3;
    assert.equal(bridgeQuery(a, kit), before);
});

test('a click on or next to a deck picks its bridge, the last laid first', () => {
    const list = [
        { id: 1, ...plank },
        { id: 2, ...plank, from: [5, 16], to: [25, 16] },
    ];
    assert.equal(bridgeAt(list, { x: 15, y: 15 }).id, 2);
    assert.equal(bridgeAt(list, { x: 15, y: 12.5 }).id, 1);
    assert.equal(bridgeAt(list, { x: 15, y: 10 }), null);
    assert.equal(bridgeAt(list, { x: 27, y: 15 }), null);
});
