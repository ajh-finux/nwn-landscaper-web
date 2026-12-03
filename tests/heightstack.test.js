// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The curves' heights as one stack (stack.js, commands.js `curve` and `curveRemove`): each road levelled and stream cut a layer
// over the ground beneath it, in drawing order. Moving, reshaping or removing any of them lays the ones over it again, so the
// area is always as if they had been drawn in that order over the untouched ground; hand edits stay the builder's; a stream's
// water stops at a road above it and runs over one below it (a ford), and one it would run out along is refused; undo and an
// area saved before the stack (tests/fixtures/roadstreams-main.json) behave as they did.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { streamBodies } = await import('../js/streams.js');
const { roadHeightsOf } = await import('../js/roads.js');

const S = 0.625;
/** A valley along y = 20 running down to the east, its sides rising 0.5 m a metre. */
const valley = () => {
    const a = Area.create('hs', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 6 - 0.05 * i * S + 0.5 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
/** Flat ground at 5 m. */
const flat = () => Area.fromJSON(JSON.parse(JSON.stringify(Area.create('hf', 4, 'flat', 5).toJSON())));
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
/** The area's heights, paint (by texture, not its place in the palette, which the order textures came in sets) and water. */
const grids = a =>
    JSON.stringify([
        Array.from(a.heights),
        Array.from(a.materials, m => a.palette[m]),
        Array.from(a.blend, b => [a.palette[b & 255], b >> 8]),
        Array.from(a.surfaceLevel),
    ]);
const json = a => JSON.stringify(a.toJSON());
const along = (y, x0 = 5, x1 = 35) => [
    { x: x0, y },
    { x: x1, y },
];
const stream = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    anchors: along(20),
    width: 3,
    depth: 0.6,
    level: 4,
    texture: 'sand',
    fade: 0.5,
    ...more,
});
const road = (x, more = {}) => ({
    type: 'curve',
    featureKind: 'road',
    anchors: [
        { x, y: 5 },
        { x, y: 35 },
    ],
    width: 4,
    texture: 'cobble',
    fade: 1,
    level: true,
    ...more,
});
const remove = id => ({ type: 'curveRemove', id });
/** `cmds` applied to a fresh `make()`. */
const drawn = (cmds, make = valley) => {
    const a = make();
    for (const c of cmds) applyCommand(a, c);
    return a;
};

/** The samples within `r` metres of x = `x` (a road's middle, along y). */
const across = (a, x, r) => {
    const out = [];
    for (let q = 0; q < a.heights.length; q++) if (Math.abs((q % a.nx) * S - x) <= r) out.push(q);
    return out;
};

test('curves stack in drawing order: a road over a stream crosses it flat, a stream drawn later cuts the road', () => {
    const a = drawn([stream(), road(20)]),
        bare = drawn([road(20)]);
    for (const q of across(a, 20, 1.9)) assert.equal(a.heights[q], bare.heights[q], `sample ${q}: the road at its own level`);
    const q = k(a, 20, 20);
    assert.ok(a.heights[q] > 5, 'over the bed, above its water');
    assert.equal(a.textureAt(20, 20), 'cobble');
    const b = drawn([road(20), stream()]);
    assert.ok(b.heights[q] < 4, 'the stream cut through the road');
    assert.equal(b.textureAt(20, 20), 'sand');
    assert.ok(b.surfaceLevel[q] === Math.fround(4), 'its water through it');
});

test('a stream moved under a levelled road stays under it: the road levels over its new bed, as if drawn so', () => {
    for (const level of [4, undefined]) {
        const moved = along(20.75, 8, 34);
        const a = drawn([stream({ level }), road(20)]);
        applyCommand(a, stream({ level, id: 1, anchors: moved }));
        assert.deepEqual(
            a.curves.map(c => c.id),
            [1, 2],
        );
        const fresh = drawn([stream({ level, anchors: moved }), road(20)]);
        assert.equal(grids(a), grids(fresh), `${level ? 'wet' : 'dry'}: as if drawn there under the road`);
        assert.deepEqual(a.curves[0].bed, fresh.curves[0].bed);
    }
});

test('with roads either side of a stream in the stack, moving it lays again only the ones over it', () => {
    const under = road(16, { texture: 'dirt' }),
        over = road(24);
    const a = drawn([under, stream(), over]);
    const moved = along(21, 6, 34);
    applyCommand(a, stream({ id: 2, anchors: moved }));
    assert.equal(grids(a), grids(drawn([under, stream({ anchors: moved }), over])));
    // Removing the road under it lays the stream again over the ground beneath it, and the road over that.
    applyCommand(a, remove(1));
    assert.equal(grids(a), grids(drawn([stream({ anchors: moved }), over])));
});

test('deleting the road shows the stream beneath; deleting the stream lets the road level over the ground', () => {
    const a = drawn([stream(), road(20)]);
    const b = Area.fromJSON(JSON.parse(json(a)));
    applyCommand(a, remove(2));
    assert.equal(grids(a), grids(drawn([stream()])), 'the bed, its paint and water as drawn');
    applyCommand(b, remove(1));
    assert.equal(grids(b), grids(drawn([road(20)])), 'the road as if drawn on the valley');
    assert.ok(b.surfaceLevel.every(Number.isNaN));
    applyCommand(b, remove(2));
    assert.equal(grids(b), grids(valley()));
});

test('a hand edit over a road on a stream stays the builder’s when the stream moves from under it, or either goes', () => {
    const a = drawn([stream(), road(20)]);
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1.2, strength: 1, points: [{ x: 20, y: 20, dt: 0.3 }] });
    const before = a.heights.slice(),
        laid = drawn([stream(), road(20)]).heights,
        raised = [];
    for (let q = 0; q < before.length; q++) if (before[q] !== laid[q]) raised.push(q);
    assert.ok(raised.length > 4);
    // (a new bed over its own ground changed by hand is refused, as before)
    assert.throws(() => applyCommand(a, stream({ id: 1, anchors: along(20.5) })), /over ground changed by hand since/);
    applyCommand(a, stream({ id: 1, anchors: along(20, 25, 35) }));
    assert.ok(a.heights[k(a, 30, 20)] < 4, 'moved');
    for (const q of raised) assert.equal(a.heights[q], before[q], `sample ${q} changed when the road levelled again`);
    applyCommand(a, remove(2));
    applyCommand(a, remove(1));
    for (const q of raised) assert.equal(a.heights[q], before[q], `sample ${q} went with the curves`);
});

test('water at a crossing: a 6 m road across a 5 m wide, 1 m deep stream on a slope stops it along the ground, both sides', () => {
    const wet = stream({ width: 5, depth: 1, texture: undefined, fade: undefined }),
        a = drawn([wet, road(20, { width: 6 })]),
        bare = drawn([road(20, { width: 6 })]);
    for (const q of across(a, 20, 2.9)) assert.equal(a.heights[q], bare.heights[q], `sample ${q}: flat across, at its own level`);
    // Wet over every sample of the bed under the water's level, the road's sides too, and nowhere else: its edge is where the
    // ground meets the water, not a body's straight edge.
    let pools = 0;
    for (const [q] of a.curves[0].bed) {
        const under = a.heights[q] < 4;
        assert.equal(a.surfaceLevel[q] === Math.fround(4), under, `sample ${q} (${a.heights[q]})`);
        pools += under;
    }
    assert.ok(pools > 200);
    assert.ok(Number.isNaN(a.surfaceLevel[k(a, 20, 20)]), 'the road is dry');
    for (const x of [12, 28]) assert.ok(a.surfaceLevel[k(a, x, 20)] === Math.fround(4), `water at x ${x}, either side`);
    assert.ok(
        a.water.every(b => a.curves[0].water.includes(b.id)),
        "every body the stream's",
    );
});

/** A 6 m levelled road with a 2 m soft edge across a 5 m wide, 1 m deep wet stream cut 5 m into flat ground (8.4 m, its water
 *  at 4.5 m), the stream running east from x 5 to `x1`. */
const deep = () => Area.fromJSON(JSON.parse(JSON.stringify(Area.create('hc', 4, 'flat', 8.4).toJSON())));
const causeway = (x1 = 35) =>
    drawn([stream({ anchors: along(20, 5, x1), width: 5, depth: 1, level: 4.5 }), road(20, { width: 6, fade: 2 })], deep);

test('a levelled road across a deep stream stands on a causeway: 45 degree faces in the bed, its easing outside it as before', () => {
    const a = causeway(),
        bed = new Set(a.curves[0].bed.map(e => e[0])),
        alone = drawn([road(20, { width: 6, fade: 2 })], deep);
    for (const side of [-1, 1]) {
        // Down the stream's middle from the road's edge: straight down at 45 degrees to the bed, within the cut's depth out.
        let foot = null;
        for (let x = 20 + side * 3; Math.abs(x - 20) < 15; x += side * S) {
            const h = a.heights[k(a, x, 20)],
                next = a.heights[k(a, x + side * S, 20)];
            if (next === h) {
                if (h === Math.fround(3.5)) break;
                continue;
            }
            assert.ok(next < h, `x ${x}: the face goes down`);
            // (but for the step onto the bed, at its foot)
            if (next > Math.fround(3.5))
                assert.ok(Math.abs((h - next) / S - 1) < 0.05, `x ${x}: ${((h - next) / S).toFixed(2)} a metre, not 1`);
            foot = x + side * S;
        }
        assert.ok(foot !== null && Math.abs(foot - 20) - 3 < 5.5, `the face's foot ${foot} within 5.5 m of the road's edge`);
        assert.equal(a.textureAt(20 + side * 5, 20), 'cobble', "the face is the road's built embankment: its paint");
    }
    // Outside the stream's bed and banks the road eases into the ground beside it exactly as it does without the stream.
    for (let q = 0; q < a.heights.length; q++) if (!bed.has(q)) assert.equal(a.heights[q], alone.heights[q], `sample ${q} outside the bed`);
});

test("a stream's water runs to the foot of a causeway on both sides, and one ending near the road keeps its water", () => {
    for (const x1 of [35, 29]) {
        const a = causeway(x1),
            s = a.curves[0];
        // Wet wherever the bed is under the water's level, and nowhere it isn't: never standing above the ground beside it.
        for (const [q] of s.bed) assert.equal(a.surfaceLevel[q] === Math.fround(4.5), a.heights[q] < 4.5, `sample ${q}`);
        for (const side of [-1, 1]) {
            // (the face meets the water 3.9 m out from the road's edge, 4.5 m down from its 8.4 m)
            const x = 20 + side * (3 + 4.5);
            assert.ok(a.surfaceLevel[k(a, x, 20)] === Math.fround(4.5), `stream to x ${x1}: water at the face's foot, x ${x}`);
        }
        if (x1 === 29) for (const x of [28, 29, 30]) assert.ok(a.surfaceLevel[k(a, x, 20)] === Math.fround(4.5), `its end wet at x ${x}`);
    }
});

test("a stream's water runs over a road below it within its banks (a ford), and is refused where it would run out along one", () => {
    const a = drawn([stream({ anchors: along(20, 8, 32), width: 10, depth: 1.5, level: 4.5, texture: undefined, fade: undefined })], flat),
        s = a.curves[0],
        keys = new Set(s.bed.map(e => e[0])),
        road = { id: 7 };
    // A road's ground across the bed, a little under the water within the stream's banks.
    const ground = Object.create(a);
    ground.heights = a.heights.slice();
    for (const q of across(a, 20, 1.5)) if (keys.has(q)) ground.heights[q] = 4.3;
    const bodies = streamBodies(ground, s, q => (ground.heights[q] === Math.fround(4.3) ? road : null));
    assert.ok(bodies.length > 0);
    // Past its banks too: refused, naming it.
    for (const q of across(a, 20, 1.5)) if (Math.abs(Math.floor(q / a.nx) * S - 20) < 9) ground.heights[q] = 4.3;
    assert.throws(
        () => streamBodies(ground, s, q => (ground.heights[q] === Math.fround(4.3) ? road : null)),
        /road 7 lies below stream 1's water where they meet, and the water would run out along the road/,
    );
});

test('Ctrl+Z steps back through drawing, moving under and removing each, and Ctrl+Y forward again', () => {
    // (undo keeps the palette's new textures and the next id, as for every edit)
    const state = a => grids(a) + JSON.stringify([a.curves, a.water]);
    const a = valley(),
        states = [state(a)];
    for (const c of [
        stream(),
        road(20),
        stream({ id: 1, anchors: along(20.5, 8, 34) }),
        road(20, { id: 2, width: 6 }),
        remove(2),
        remove(1),
    ]) {
        applyCommand(a, c);
        states.push(state(a));
    }
    assert.equal(states.at(-1), states[0], 'both gone: the valley again');
    assert.equal(new Set(states).size, states.length - 1, 'each other step changed the area');
    for (let n = states.length - 2; n >= 0; n--) {
        a.undo();
        assert.equal(state(a), states[n], `undone to step ${n}`);
    }
    for (let n = 1; n < states.length; n++) {
        a.redo();
        assert.equal(state(a), states[n], `redone to step ${n}`);
    }
});

test('an area saved before the stack opens, saves and changes as it did; a stream taken from under its road lets it level', () => {
    const text = readFileSync(new URL('./fixtures/roadstreams-main.json', import.meta.url), 'utf8');
    const open = () => Area.fromJSON(JSON.parse(text));
    const saved = o => {
        const j = o.toJSON();
        delete j.band;
        return j;
    };
    assert.deepEqual(saved(open()), JSON.parse(text));
    const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);
    // What main's code made of it (hashes of its heights, its paint and its water, saved when the fixture was).
    const before = {
        opened: ['6c1cc591d65c', '04e0b70a2bdd', '8a943e1f6fd4'],
        roadGone: ['5e51efee14c9', '416c803957e6', '146cf3fd091a'],
        // (moved, the road crosses the stream flat now: below; and its faces in the bed take its paint, main's the bed's)
        roadMoved: [null, '968f656b63d3', null],
        allGone: ['ab8e8c0b1fb5', '9436ec3cb0da', 'cba577021805'],
    };
    const cmds = {
        opened: [],
        roadGone: [remove(3)],
        roadMoved: [road(26, { id: 3 })],
        allGone: [remove(3), remove(1), remove(2)],
    };
    for (const [name, [h, p, w]] of Object.entries(before)) {
        const b = open();
        for (const c of cmds[name]) applyCommand(b, c);
        if (h) assert.equal(hash(Array.from(b.heights)), h, `${name}: heights`);
        assert.equal(hash([Array.from(b.materials), Array.from(b.blend)]), p, `${name}: paint`);
        if (w) assert.equal(hash(Array.from(b.surfaceLevel)), w, `${name}: water`);
    }
    // Moved, the road crosses stream 1 flat, above its water, and leaves its water over all its bed below the level (main's
    // left a piece cut off from its body dry).
    const m = open();
    applyCommand(m, cmds.roadMoved[0]);
    assert.ok(m.heights[k(m, 26, 20)] > 4.6 && Number.isNaN(m.surfaceLevel[k(m, 26, 20)]), 'flat across, dry');
    for (const x of [14, 32]) assert.ok(m.surfaceLevel[k(m, x, 20)] === Math.fround(4), `water at x ${x}`);
    for (const [q, , , kept] of m.curves[0].bed)
        if (kept !== 0 && m.heights[q] < 4 && !m.curves.at(-1).heights.runs.some(([f, n]) => q >= f && q < f + n))
            assert.ok(m.surfaceLevel[q] === Math.fround(4), `sample ${q}`);
    // Stream 1 taken from under road 3: the road levels over the valley, its water gone.
    const s = open(),
        q = k(s, 20, 20),
        was = s.heights[q];
    applyCommand(s, remove(1));
    assert.ok(was < 4.5 && s.heights[q] > 4.9, `the road over the valley at the crossing (${was} to ${s.heights[q]})`);
    assert.ok(s.surfaceLevel.every(Number.isNaN));
});

test("a soft road's edge over another road blends over the ground again when that one goes", () => {
    const first = road(18, { texture: 'dirt', level: false, fade: 2 }),
        second = road(20, { level: false, fade: 2 });
    const a = drawn([first, second], flat);
    applyCommand(a, remove(1));
    assert.equal(grids(a), grids(drawn([second], flat)));
});

/** A 6 m cliff's top (3 m first) 10 m deep along y = 20 on flat ground, a levelled road up onto it ending on its back. */
const cliffRoad = () => {
    const a = Area.fromJSON(JSON.parse(JSON.stringify(Area.create('hc', 6, 'flat', 5).toJSON())));
    const c = {
        type: 'curve',
        featureKind: 'cliff',
        anchors: [
            { x: 4, y: 20 },
            { x: 56, y: 20 },
        ],
        side: 'left',
        width: 10,
        height: 3,
        falloff: 3,
        rough: 0,
    };
    applyCommand(a, c);
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 30, y: 3 },
            { x: 30, y: 26 },
        ],
        width: 5,
        texture: 'cobble',
        level: true,
    });
    return { a, taller: { ...c, id: a.curves[0].id, height: 6 } };
};
/** The highest rise (m) between two samples side by side across rows y0 to y1, x0 to x1. */
const stepAcross = (a, x0, x1, y0, y1) => {
    let most = 0;
    for (let y = y0; y <= y1; y += S)
        for (let x = x0; x < x1; x += S) most = Math.max(most, Math.abs(a.heights[k(a, x + S, y)] - a.heights[k(a, x, y)]));
    return most;
};

test('a levelled road laid again over a cliff made taller eases its wider bank out within its own ground, no step where it stopped', () => {
    const { a, taller } = cliffRoad();
    const owned = new Set(roadHeightsOf(a.curves[1]).area.keys);
    applyCommand(a, taller);
    // Its bank beside its end on the cliff's back: a 3.4 m step at x 23 where its old bank stopped, before.
    const most = stepAcross(a, 18, 42, 28, 33);
    assert.ok(most < 1, `a ${most.toFixed(2)} m step beside the road's end`);
    // No new ground taken.
    const cliffNow = new Set(roadHeightsOf(a.curves[0]).area.keys);
    for (const q of roadHeightsOf(a.curves[1]).area.keys) assert.ok(owned.has(q) || cliffNow.has(q), `sample ${q} taken`);
});

test('a hand edit beside a levelled road stays the builder’s when the road is laid again over a cliff made taller', () => {
    const { a, taller } = cliffRoad();
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1.2, strength: 1, points: [{ x: 22, y: 31, dt: 0.3 }] });
    const before = a.heights.slice(),
        laid = cliffRoad().a.heights,
        raised = [];
    for (let q = 0; q < before.length; q++) if (before[q] !== laid[q]) raised.push(q);
    assert.ok(raised.length > 4);
    applyCommand(a, taller);
    for (const q of raised) assert.equal(a.heights[q], before[q], `sample ${q} changed when the road was laid again`);
});
