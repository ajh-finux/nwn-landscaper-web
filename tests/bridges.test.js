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
const { bankHeights, bridgeAt, bridgeQuery, checkBridge, deckAlong, deckOutline, defaultDeck, groundProfile, ropeHang, textureParts } =
    await import('../js/bridges.js');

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
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, width: 1.5 } }), /2 to 10 m wide/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, to: [6, 15] } }), /at least 2 m long/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, style: 'vine' } }), /planks, arch, rope or kit/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, style: 'kit:a b' } }), /kit:<id>/);
    // A server's kit, by id: kept as given (a server without it builds planks).
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 7 } }), /no bridge 7/);
    assert.equal(a.undoStack.length, 0, 'a refused one takes no undo step');
    assert.throws(() => checkBridge({ ...plank, rails: 'yes' }), /rails or not/);
    applyCommand(a, { type: 'bridge', bridge: { ...plank, style: 'rope' } });
    assert.equal(a.bridges.at(-1).style, 'rope');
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

test("a stone bridge's arches are kept, saved and sent to the engine; one arch or another style keeps none", () => {
    const a = gully();
    const stone = { ...plank, style: 'arch', arches: 3 };
    applyCommand(a, { type: 'bridge', bridge: stone });
    assert.equal(a.bridges[0].arches, 3);
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(back.bridges[0].arches, 3);
    const sent = JSON.parse(decodeURIComponent(bridgeQuery(a, a.bridges[0]).split('b=')[1]));
    assert.equal(sent.arches, 3);
    // One arch is as a stone bridge was before piers: no field, the same model asked for.
    applyCommand(a, { type: 'bridge', bridge: { ...stone, id: 1, arches: 1 } });
    assert.equal('arches' in a.bridges[0], false);
    assert.equal(bridgeQuery(a, a.bridges[0]), bridgeQuery(a, { ...plank, style: 'arch' }));
    applyCommand(a, { type: 'bridge', bridge: { ...stone, id: 1, style: 'planks' } });
    assert.equal('arches' in a.bridges[0], false, 'planks have no arches');
    for (const n of [0, 9, 2.5, '3']) assert.throws(() => checkBridge({ ...stone, arches: n }), /1 to 8 arches/);
});

test("a bridge's own textures are kept, saved and sent to the engine; a bad one is refused", () => {
    const a = gully();
    // (given out of order, with an empty one: kept in one order, the empty left out)
    const own = { ...plank, textures: { wood: 'tcm02_wood03', deck: 'tcm02_planks01', rope: '' } };
    applyCommand(a, { type: 'bridge', bridge: own });
    assert.deepEqual(a.bridges[0].textures, { deck: 'tcm02_planks01', wood: 'tcm02_wood03' });
    assert.deepEqual(Object.keys(a.bridges[0].textures), ['deck', 'wood']);
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(back.bridges[0].textures, a.bridges[0].textures);
    const sent = JSON.parse(decodeURIComponent(bridgeQuery(a, a.bridges[0]).split('b=')[1]));
    assert.deepEqual(sent.textures, { deck: 'tcm02_planks01', wood: 'tcm02_wood03' });
    // None of its own: no field at all, as before, and the same model asked for.
    applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 1, textures: {} } });
    assert.equal('textures' in a.bridges[0], false);
    assert.equal(bridgeQuery(a, a.bridges[0]), bridgeQuery(a, { ...plank }));
    a.undo();
    assert.deepEqual(a.bridges[0].textures, { deck: 'tcm02_planks01', wood: 'tcm02_wood03' }, 'undone, its textures back');
    for (const [textures, why] of [
        [{ rail: 'x' }, /deck, wood, stone, rope/],
        [{ deck: 'Far_too_long_a_name' }, /texture's name/],
        [{ deck: '../x' }, /texture's name/],
        [['deck'], /deck, wood, stone, rope/],
    ])
        assert.throws(() => checkBridge({ ...plank, textures }), why);
    // Each style's parts, as the engine builds them; a kit's pieces keep their own.
    assert.deepEqual(
        textureParts('rope').map(p => p[0]),
        ['deck', 'rope', 'wood'],
    );
    assert.deepEqual(
        textureParts('arch').map(p => [p[0], p[2]]),
        [
            ['deck', 'tcm02_cobble01'],
            ['stone', 'trm02_wall01'],
        ],
    );
    assert.deepEqual(textureParts('kit:any'), []);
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

test('a rope bridge is kept clear of the water under it: the engine gets its surface between the ends', () => {
    const a = gully();
    // A pool 2 m deep in the gully, at 3 m.
    for (let k = 0; k < a.heights.length; k++) if (a.heights[k] === 1) a.surfaceLevel[k] = 3;
    const rope = { ...plank, style: 'rope' };
    const ground = groundProfile(a, rope);
    assert.deepEqual([ground[0], ground[20], ground.at(-1)], [5, 3, 5], 'its banks, the water over the gully');
    assert.equal(groundProfile(a, plank)[20], 1, 'planks stand their posts on the bed');
    const sent = JSON.parse(decodeURIComponent(bridgeQuery(a, rope).split('b=')[1]));
    assert.deepEqual([sent.style, sent.ground[20]], ['rope', 3]);
    const saved = Area.fromJSON(JSON.parse(JSON.stringify(applyCommand(a, { type: 'bridge', bridge: rope }) && a.toJSON())));
    assert.equal(saved.bridges[0].style, 'rope', 'saved and read back');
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

test("the deck's height along a bridge is the engine's (heightmap.rs Bridge::height_along)", () => {
    // (the engine's own numbers for a 28 m bridge at these steps along it)
    const at = [0, 3, 7.5, 14, 20, 26, 28];
    const engine = {
        'planks above both banks': ['planks', [8, 6], 10, [8, 9.05, 10, 10, 8.8, 6.7, 6]],
        "planks whose ramps don't reach the deck": ['planks', [2, 1], 13, [2, 3.05, 4.625, 5.9, 3.8, 1.7, 1]],
        'arch below both banks': ['arch', [8, 9], 5, [8, 6.95, 5.375, 5, 6.2, 8.3, 9]],
        'planks between the banks': ['planks', [4, 10], 7, [4, 5.05, 6.625, 7, 7.2, 9.3, 10]],
        'planks between, too steep to ramp': ['planks', [0, 12], 6, [0, 1.2857, 3.2143, 6, 8.5714, 11.1429, 12]],
        'planks with no deck': ['planks', [8, 4], null, [8, 7.5714, 6.9286, 6, 5.1429, 4.2857, 4]],
        'a kit with a deck': ['kit:k', [12, 11], 8, [8, 8, 8, 8, 8, 8, 8]],
        'a kit with no deck': ['kit:k', [7, 8], null, [7, 7.1071, 7.2679, 7.5, 7.7143, 7.9286, 8]],
        'a rope bridge, before the ground below is fitted': ['rope', [8, 4], 2, [8, 7.0166, 5.7911, 4.55, 3.9592, 3.901, 4]],
        'a style the editor does not know': ['zigzag', [8, 4], 2, [8, 7.5714, 6.9286, 6, 5.1429, 4.2857, 4]],
    };
    for (const [name, [style, banks, deck, want]] of Object.entries(engine)) {
        const b = { from: [16, 25], to: [44, 25], width: 4, deck, style, rails: true };
        for (const [i, s] of at.entries()) assert.ok(Math.abs(deckAlong(b, s, banks) - want[i]) < 1e-3, `${name}, ${s} m along`);
    }
});

test("a bridge's outline follows its deck, ramps and all", () => {
    const a = gully(),
        b = { ...plank, deck: 13 };
    const banks = bankHeights(a, b);
    assert.deepEqual(banks, [5, 5]);
    const ring = deckOutline(b, banks);
    // (closed; each side every metre, from the banks up the ramps to the deck)
    assert.deepEqual(ring.at(-1), ring[0]);
    assert.equal(ring.length, 2 * 21 + 1);
    assert.equal(ring[0].z, 5);
    assert.equal(ring[20].z, 5);
    assert.ok(Math.abs(ring[10].z - 8.5) < 1e-9, 'ramps 3.5 m in 10 m, never up to 13 m');
    for (const p of ring) assert.ok(Math.abs(p.z - deckAlong(b, p.x - 5, banks)) < 1e-9);
});

test('a kit with no deck height saves none, round trips and slopes from bank to bank; planks and arches still need one', () => {
    const a = gully();
    a.heights[Math.round(15 / 0.625) * a.nx + Math.round(25 / 0.625)] = 7;
    const kit = { ...plank, deck: null, style: 'kit:oak' };
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...kit, style: 'planks' } }), /deck height is in metres/);
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: { ...kit, style: 'arch' } }), /deck height is in metres/);
    assert.throws(() => checkBridge({ ...kit, deck: undefined }), /deck height is in metres/);
    applyCommand(a, { type: 'bridge', bridge: kit });
    const saved = JSON.parse(json(a));
    // (null, which the engine's bridges_of reads as no deck)
    assert.deepEqual(saved.bridges, [{ id: 1, from: [5, 15], to: [25, 15], width: 4, deck: null, style: 'kit:oak', rails: true }]);
    const back = Area.fromJSON(saved);
    assert.deepEqual(back.bridges, a.bridges);
    assert.equal(JSON.parse(decodeURIComponent(bridgeQuery(a, a.bridges[0]).split('b=')[1])).deck, null);
    // A saved kit with a height, cleared: one edit, undone and redone.
    applyCommand(a, { type: 'bridge', bridge: { ...kit, id: 1, deck: 6 } });
    applyCommand(a, { type: 'bridge', bridge: { ...kit, id: 1 } });
    assert.equal(a.bridges[0].deck, null);
    a.undo();
    assert.equal(a.bridges[0].deck, 6);
    a.redo();
    assert.equal(a.bridges[0].deck, null);
    // Its outline runs straight from one bank to the other.
    const banks = bankHeights(a, a.bridges[0]);
    assert.deepEqual(banks, [5, 7]);
    const ring = deckOutline(a.bridges[0], banks);
    assert.equal(ring[0].z, 5);
    assert.equal(ring[20].z, 7);
    for (const p of ring) assert.ok(Math.abs(p.z - (5 + (p.x - 5) / 10)) < 1e-9);
});

test('a rope bridge sags from bank to bank, as the engine starts it', () => {
    const b = { from: [0, 0], to: [24, 0], width: 4, deck: 20, style: 'rope', rails: true };
    assert.equal(deckAlong(b, 0, [10, 10]), 10);
    assert.ok(Math.abs(deckAlong(b, 12, [10, 10]) - 8) < 1e-9);
    assert.equal(deckAlong(b, 24, [10, 10]), 10);
});

test("a rope bridge lies on its banks and hangs from their edges, as the engine's (bridge.rs's set-back gully)", () => {
    const b = { from: [16, 25], to: [44, 25], width: 4, deck: null, style: 'rope', rails: true };
    const profile = Array.from({ length: 57 }, (_, k) => (k >= 4 && k <= 51 ? -2 : 8));
    const { sag, hang } = ropeHang(b, [8, 8], profile);
    assert.deepEqual(hang, [3 / 56, 52 / 56]);
    assert.ok(Math.abs(sag - 24.5 / 12) < 1e-9);
    const banks = Object.assign([8, 8], { rope: { sag, hang } });
    for (const s of [0, 1, 1.5, 26, 28]) assert.equal(deckAlong(b, s, banks), 8);
    assert.ok(Math.abs(deckAlong(b, 13.75, banks) - (8 - 24.5 / 12)) < 1e-9);
});

test('a bridge bends through its points: kept, saved, sent, walked round its curve; a bend too tight is refused', async () => {
    const { lineOf } = await import('../js/bridgeline.js');
    const a = gully();
    const bent = { ...plank, via: [[15, 22]] };
    applyCommand(a, { type: 'bridge', bridge: bent });
    assert.deepEqual(a.bridges[0].via, [[15, 22]]);
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.deepEqual(back.bridges[0].via, [[15, 22]]);
    const sent = JSON.parse(decodeURIComponent(bridgeQuery(a, a.bridges[0]).split('b=')[1]));
    assert.deepEqual(sent.via, [[15, 22]]);
    // Its ground profile and outline go round the bend; a click on the bend takes it, one on the straight line between its ends doesn't.
    assert.ok(sent.ground.length > groundProfile(a, plank).length, 'longer round its bend');
    const outline = deckOutline(a.bridges[0], bankHeights(a, a.bridges[0]));
    assert.ok(
        outline.some(p => Math.abs(p.x - 15) < 1 && p.y > 22),
        'its outline passes beyond its bend point',
    );
    assert.equal(bridgeAt(a.bridges, { x: 15, y: 22 })?.id, 1);
    assert.equal(bridgeAt(a.bridges, { x: 15, y: 15 }), null);
    // Straight again: no field, the same model asked for as before there were bends.
    applyCommand(a, { type: 'bridge', bridge: { ...bent, id: 1, via: [] } });
    assert.equal('via' in a.bridges[0], false);
    assert.equal(bridgeQuery(a, a.bridges[0]), bridgeQuery(a, { ...plank }));
    // The engine's curve: through each point, the same either way it is measured.
    const line = lineOf([16, 25], [[30, 35]], [44, 25]);
    const { along, across } = line.frame(30, 35);
    assert.ok(Math.abs(across) < 0.05 && Math.abs(along - line.length / 2) < 0.3);
    const [x, y] = line.at(9, 1.5);
    const f = line.frame(x, y);
    assert.ok(Math.abs(f.along - 9) < 0.05 && Math.abs(f.across - 1.5) < 0.05);
    assert.deepEqual(lineOf([0, 0], [], [10, 0]).frame(4, 1), { along: 4, across: 1 });
    // A hairpin, and too many bends.
    assert.throws(() => checkBridge({ ...plank, from: [5, 15], to: [6, 15], via: [[5.5, 18]] }), /too tight/);
    assert.throws(() => checkBridge({ ...plank, via: Array(17).fill([15, 20]) }), /up to 16 points/);
    assert.throws(() => checkBridge({ ...plank, via: [[15]] }), /up to 16 points/);
});

test("a bridge's turned deck and footsteps are kept and saved; only the turn changes its model", () => {
    const a = gully();
    applyCommand(a, { type: 'bridge', bridge: { ...plank, turn: true, surface: 4 } });
    assert.equal(a.bridges[0].turn, true);
    assert.equal(a.bridges[0].surface, 4);
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(back.bridges[0].turn, true);
    assert.equal(back.bridges[0].surface, 4);
    const sent = JSON.parse(decodeURIComponent(bridgeQuery(a, a.bridges[0]).split('b=')[1]));
    assert.equal(sent.turn, true);
    assert.equal('surface' in sent, false, "its footsteps don't change its model");
    // Neither: no fields at all, as before.
    applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 1, turn: false } });
    assert.equal('turn' in a.bridges[0], false);
    assert.equal('surface' in a.bridges[0], false);
    a.undo();
    assert.equal(a.bridges[0].surface, 4, 'undone, its footsteps back');
    // A kit's pieces keep their own textures: no turn; its footsteps are its own to choose.
    applyCommand(a, { type: 'bridge', bridge: { ...plank, id: 1, deck: null, style: 'kit:oak', turn: true, surface: 9 } });
    assert.equal('turn' in a.bridges[0], false);
    assert.equal(a.bridges[0].surface, 9);
    for (const [b, why] of [
        [{ turn: 'yes' }, /turned or not/],
        [{ surface: -1 }, /surfacemat/],
        [{ surface: 256 }, /surfacemat/],
        [{ surface: 2.5 }, /surfacemat/],
        [{ surface: '4' }, /surfacemat/],
    ])
        assert.throws(() => checkBridge({ ...plank, ...b }), why);
});

test('an old bridge keeps its age, with a seed of its own, and asks for its model so', () => {
    const a = gully(),
        lay = b => applyCommand(a, { type: 'bridge', bridge: { ...plank, ...b } }).bridge;
    const one = lay({ age: { wear: 0.5, moss: 1.4, ivy: 0, state: 'ruined' } });
    assert.deepEqual([one.age.wear, one.age.moss, 'ivy' in one.age, 'state' in one.age], [0.5, 1, false, false]);
    const two = lay({ from: [5, 20], to: [25, 20], age: { wear: 0.5 } });
    assert.notEqual(one.age.seed, two.age.seed, 'two alike age differently');
    const asked = b => JSON.parse(decodeURIComponent(bridgeQuery(a, b).split('?b=')[1]));
    assert.deepEqual(asked(one).age, one.age);
    // Changed again it keeps its seed; as new it has no age at all, as a bridge from before there was any.
    assert.equal(lay({ ...one, width: 5 }).age.seed, one.age.seed);
    assert.equal('age' in lay({ ...one, age: { ...one.age, wear: 0, moss: 0 } }), false);
    a.undo();
    assert.deepEqual(a.bridges[0].age, one.age);
    for (const age of [null, 3, [1]]) assert.throws(() => checkBridge({ ...plank, age }), /wear, moss, ivy/);
});

test('a bridge laid or moved takes away the plants in its way and what reaches into its deck, as one undo step', async () => {
    const { clearedBy } = await import('../js/bridges.js');
    const a = gully();
    // Sizes by model: a bush 0.8 m tall, a tree 8 m tall and 1.5 m across, a rock 1 m tall.
    const sizes = {
        bush: { bottom: 0, top: 0.8, reach: 0.5 },
        tree: { bottom: 0, top: 8, reach: 1.5 },
        rock: { bottom: 0, top: 1, reach: 0.5 },
    };
    const sizeOf = o => sizes[o.model] ?? null;
    const put = (model, x, y, z, more = {}) => a.objects.push({ id: a.nextObjectId++, model, x, y, z, bearing: 0, scale: 1, ...more });
    put('bush', 6, 15, 5); // 1: on the bank under the deck's end
    put('bush', 6, 17.3, 5); // 2: 0.3 m past its side
    put('bush', 6, 19, 5); // 3: well beside it
    put('tree', 15, 15, 1); // 4: in the gully, up through the deck
    put('rock', 15, 15.5, 1); // 5: in the gully, 3 m under the deck: room over it
    put('tree', 15, 20, 1); // 6: in the gully beside the bridge, its crown 1.5 m from it: not in the deck
    put('bush', 18, 15, 5, { lift: 4 }); // 7: set on the deck
    put('mystery', 7, 15, 5); // 8: a model not known yet
    put('@import:t:1', 8, 15, 5); // 9: an imported tile's piece
    assert.deepEqual(clearedBy(a, plank, sizeOf), [1, 2, 4]);
    const ids = () => a.objects.map(o => o.id);
    const r = applyCommand(a, { type: 'bridge', bridge: plank, clear: clearedBy(a, plank, sizeOf) });
    assert.deepEqual(
        r.removed.map(o => o.id),
        [1, 2, 4],
    );
    assert.deepEqual(
        a.objects.map(o => o.id),
        [3, 5, 6, 7, 8, 9],
    );
    // Moved across the bush beside it, it takes that too; undo puts it back, and undo again the first three and no bridge.
    const moved = { ...plank, id: 1, from: [5, 19], to: [25, 19] };
    applyCommand(a, { type: 'bridge', bridge: moved, clear: clearedBy(a, moved, sizeOf) });
    assert.ok(!a.objects.some(o => o.id === 3));
    applyCommand(a, { type: 'undo' });
    assert.ok(a.objects.some(o => o.id === 3));
    applyCommand(a, { type: 'undo' });
    assert.deepEqual(ids(), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(a.bridges, []);
    // A bad list is refused.
    assert.throws(() => applyCommand(a, { type: 'bridge', bridge: plank, clear: ['x'] }), /list of their ids/);
});
