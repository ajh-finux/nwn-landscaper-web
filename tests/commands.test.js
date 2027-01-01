// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The edit commands (commands.js) and their log (edits.js): what each type does, one undo step each, and a mixed run of them
// (a stroke applied point by point as a drag applies it, live levels and moves, undo and redo) replayed from its log onto the
// area as it began comes out the same, byte for byte. Every logged command is plain JSON.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const area = await import('../js/area.js');
const { Area, toBase64 } = area;
const { applyCommand, pickWeighted, startCommand, extendStroke, updateCommand, endCommand, cancelCommand, recordChanges, COMMAND_TYPES } =
    await import('../js/commands.js');
const { editsFor, edit, editLive, editLog, finishEdit, replayEdits } = await import('../js/edits.js');

/** An area as a save opens it, made once (`start`: Area.create's) and the same each time after. */
const saved = new Map();
const opened = (...made) => {
    const key = made.join();
    if (!saved.has(key)) saved.set(key, JSON.stringify(Area.create(...made).toJSON()));
    return Area.fromJSON(JSON.parse(saved.get(key)));
};
/** A flat surface area at 5 m, `tiles` a side. */
const flat = (tiles = 4) => opened('cc', tiles, 'flat', 5);
/** A cave of `tiles` a side, all rock. */
const cave = (tiles = 4) => opened('cv', tiles, 'cave', 0);
const at = (a, x, y) => a.heights[Math.round(y / 0.625) * a.nx + Math.round(x / 0.625)];
const json = a => JSON.stringify(a.toJSON());
const stroke = (tool, points, more = {}) => ({ type: 'stroke', tool, radius: 4, strength: 0.6, points, ...more });
const line = (x0, x1, y, n = 6) => Array.from({ length: n }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / (n - 1), y, dt: 0.1 }));

test('sculpting strokes raise, lower, smooth and flatten the ground under the brush, one undo step each', () => {
    const a = flat();
    const r = applyCommand(a, stroke('raise', line(10, 30, 20)));
    assert.ok(at(a, 20, 20) > 5.1, 'raised');
    assert.equal(at(a, 2, 2), 5, 'away from the brush');
    assert.ok(r.rect.i0 <= 32 && r.rect.i1 >= 32);
    applyCommand(a, stroke('lower', line(10, 30, 20)));
    applyCommand(a, stroke('smooth', line(10, 30, 20)));
    applyCommand(a, stroke('flatten', line(10, 30, 20), { flattenTo: 7 }));
    assert.equal(a.undoStack.length, 4);
    const raised = flat();
    applyCommand(raised, stroke('raise', line(10, 30, 20)));
    a.undo();
    a.undo();
    a.undo();
    assert.equal(json(a), json(raised), 'undone back to the raise');
});

test('a paint stroke paints its texture, a mix its textures, and a stroke past the edge paints the band too', () => {
    const a = flat();
    applyCommand(a, stroke('paint', line(0, 20, 0), { texture: 'dirt', softness: 0 }));
    assert.equal(a.textureAt(10, 0), 'dirt');
    assert.ok(
        a.band.materials.some(m => a.palette[m] === 'dirt'),
        'the band past the edge',
    );
    applyCommand(
        a,
        stroke('paint', line(10, 30, 30), {
            strength: 1,
            mix: {
                textures: [
                    { id: 'sand', weight: 1 },
                    { id: 'rock', weight: 1 },
                ],
                patch: 4,
                soft: false,
                seed: 3,
            },
        }),
    );
    assert.ok(a.palette.includes('sand') && a.palette.includes('rock'));
    assert.ok(['sand', 'rock'].includes(a.textureAt(20, 30)));
});

const square = (x0, y0, x1, y1) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
];
const sandRock = {
    textures: [
        { id: 'sand', weight: 1 },
        { id: 'rock', weight: 1 },
    ],
    patch: 3,
    soft: true,
    seed: 5,
};
/** Each sample's [paint, blend] inside rectangle (x0..x1, y0..y1), metres. */
const paintIn = (a, x0, y0, x1, y1) => {
    const out = [];
    for (let j = Math.ceil(y0 / 0.625); j <= Math.floor(y1 / 0.625); j++)
        for (let i = Math.ceil(x0 / 0.625); i <= Math.floor(x1 / 0.625); i++) out.push([a.materials[j * a.nx + i], a.blend[j * a.nx + i]]);
    return out;
};

test('a shape paints inside its outline and nothing outside it, the same each time, one undo step', () => {
    const a = flat();
    const before = json(a);
    const tri = [
        { x: 5, y: 5 },
        { x: 30, y: 8 },
        { x: 12, y: 30 },
    ];
    const r = applyCommand(a, { type: 'shapePaint', points: tri, texture: 'dirt', fade: 0 });
    assert.ok(r.rect);
    assert.equal(r.band, false, 'inside the area: the band is left alone');
    assert.equal(a.textureAt(14, 12), 'dirt', 'inside');
    for (const [x, y] of [
        [3, 3],
        [30, 25],
        [2, 30],
        [38, 38],
    ])
        assert.notEqual(a.textureAt(x, y), 'dirt', `outside at ${x}, ${y}`);
    assert.equal(a.undoStack.length, 1);
    const b = flat();
    applyCommand(b, { type: 'shapePaint', points: tri, texture: 'dirt', fade: 0 });
    assert.equal(json(b), json(a), 'the same shape paints the same');
    a.undo();
    assert.equal(json(a), before, 'undone');
    a.redo();
    assert.equal(json(a), json(b), 'redone');
});

test("a shape's soft edge fades in from its outline; a hard one doesn't", () => {
    const a = flat();
    applyCommand(a, { type: 'shapePaint', points: square(5, 5, 35, 35), texture: 'dirt', fade: 4 });
    const dirt = a.materialIndex('dirt');
    // A sample's share of dirt: all of it as its paint with no weight or pinned, else its share of the two.
    const share = (x, y) => {
        const k = Math.round(y / 0.625) * a.nx + Math.round(x / 0.625),
            m = a.materials[k],
            v = a.blend[k],
            w = (v >>> 8) / 255,
            s = v & 255;
        if (!w || s === m) return m === dirt ? 1 : 0;
        return (m === dirt ? 1 - w : 0) + (s === dirt ? w : 0);
    };
    assert.equal(share(20, 20), 1, 'the middle wholly');
    assert.equal(share(20, 10), 1, 'past the fade');
    const near = share(20, 5.625),
        mid = share(20, 6.875),
        far = share(20, 8.125);
    assert.ok(near < mid && mid < far && far < 1, `fades in: ${near}, ${mid}, ${far}`);
    assert.equal(share(20, 4.375), 0, 'outside');
    const h = flat();
    applyCommand(h, { type: 'shapePaint', points: square(5, 5, 35, 35), texture: 'dirt', fade: 0 });
    assert.equal(h.textureAt(20, 5.625), 'dirt', 'hard: the edge sample wholly');
});

test('a shape paints a mix in its patches, the same for the same seed, and runs on into the band past the edge', () => {
    const a = flat(),
        b = flat();
    const cmd = { type: 'shapePaint', points: square(-10, 10, 25, 30), mix: sandRock, fade: 2 };
    const r = applyCommand(a, cmd);
    applyCommand(b, cmd);
    assert.equal(json(a), json(b), 'the same seed, the same patches');
    assert.equal(r.band, true, 'the band past the west edge');
    const inside = paintIn(a, 3, 13, 22, 27).map(([m]) => a.palette[m]);
    assert.ok(inside.includes('sand') && inside.includes('rock'), 'both textures');
    assert.ok(
        inside.every(t => t === 'sand' || t === 'rock'),
        'nothing else inside',
    );
    const o = a.band.offset / 0.625;
    const bandInside = [];
    for (let j = Math.ceil(13 / 0.625); j <= Math.floor(27 / 0.625); j++)
        for (let i = Math.ceil(-8 / 0.625); i < 0; i++) bandInside.push(a.palette[a.band.materials[(j + o) * a.band.nx + i + o]]);
    assert.ok(
        bandInside.every(t => t === 'sand' || t === 'rock'),
        'the band inside the shape',
    );
    const c = flat();
    applyCommand(c, { ...cmd, mix: { ...sandRock, seed: 6 } });
    assert.notEqual(json(c), json(a), 'another seed, other patches');
    a.undo();
    assert.equal(json(a), json(flat()), 'undone, the band too');
});

test('a shape of fewer than three points is refused', () => {
    assert.throws(() =>
        applyCommand(flat(), {
            type: 'shapePaint',
            points: [
                { x: 1, y: 1 },
                { x: 5, y: 5 },
            ],
            texture: 'dirt',
        }),
    );
});

test('dig cuts a cave down to its floor; a chasm opens and fills in; light paints tiles', () => {
    const c = cave();
    applyCommand(c, stroke('dig', line(15, 25, 20), { texture: 'dirt', flattenTo: 0 }));
    assert.equal(at(c, 20, 20), 0);
    assert.equal(c.textureAt(20, 20), 'dirt');
    const a = flat();
    applyCommand(a, stroke('chasm', [{ x: 20, y: 20 }], { fill: false }));
    assert.ok(a.isChasm(32, 32));
    applyCommand(a, stroke('chasm', [{ x: 20, y: 20 }], { fill: true }));
    assert.ok(!a.isChasm(32, 32));
    const r = applyCommand(a, stroke('light', [{ x: 15, y: 15 }], { pair: [17, 2] }));
    assert.ok(r.changed);
    assert.deepEqual(a.lightAt(1, 1), [17, 2]);
});

test("a scatter mix picks by each model's share, and evenly for a stroke made before shares", () => {
    const even = [{ model: 'a' }, { model: 'b' }, { model: 'c' }, { model: 'd' }];
    for (const r of [0, 0.1, 0.3, 0.5, 0.74, 0.99]) assert.equal(pickWeighted(even, r), even[Math.floor(r * 4)]);
    const mix = [
        { model: 'willow', share: 5 },
        { model: 'birch', share: 20 },
        { model: 'oak', share: 0 },
    ];
    const counts = { willow: 0, birch: 0, oak: 0 };
    for (let k = 0; k < 1000; k++) counts[pickWeighted(mix, (k + 0.5) / 1000).model]++;
    assert.deepEqual(counts, { willow: 200, birch: 800, oak: 0 });
    assert.equal(pickWeighted(mix, 0.999999).model, 'birch');
    assert.equal(
        pickWeighted(
            [
                { model: 'a', share: 0 },
                { model: 'b', share: 0 },
            ],
            0.7,
        ).model,
        'b',
        'all at 0: evenly',
    );
    assert.equal(pickWeighted([{ model: 'a', share: 3 }, { model: 'b' }], 0.8).model, 'b', 'no share counts 1');
});

test('a scatter stroke with shares places by them, the same for the same seed', () => {
    const base = { min: [-0.2, -0.2], max: [0.2, 0.2] };
    const models = [
        { model: 'willow', appearance: 1, base, share: 1 },
        { model: 'birch', appearance: 2, base, share: 9 },
    ];
    const pts = [];
    for (let y = 5; y <= 35; y += 3) pts.push(...line(5, 35, y, 12));
    const cmd = stroke('scatter', pts, {
        erase: false,
        seed: 3,
        density: 40,
        min: 1,
        max: 1,
        steep: false,
        solid: true,
        models,
        radius: 6,
    });
    const a = flat(),
        b = flat();
    applyCommand(a, cmd);
    applyCommand(b, cmd);
    assert.deepEqual(a.objects, b.objects);
    const birch = a.objects.filter(o => o.model === 'birch').length;
    assert.ok(a.objects.length > 50, `${a.objects.length} placed`);
    assert.ok(birch / a.objects.length > 0.8, `${birch} of ${a.objects.length} are birch`);
});

test('scatter keeps its distance from things, not from an import tile’s fixed part, which spans its tile', () => {
    const near = model => {
        const a = flat();
        a.objects.push({ id: a.nextObjectId++, model, x: 15, y: 15, z: 5, bearing: 0, scale: 1 });
        const models = [{ model: 'oak', appearance: 1, base: null }];
        // (2 per 100 m2: 7.1 m apart, more than a tile's middle is from its corners)
        const points = Array.from({ length: 40 }, () => ({ x: 15, y: 15 }));
        applyCommand(a, stroke('scatter', points, { radius: 5, seed: 3, density: 2, min: 1, max: 1, solid: true, models }));
        return a.objects.length - 1;
    };
    assert.ok(near('@import:center:0101') > 0, 'on a tile with a fixed part');
    assert.equal(near('@import:center:0101_0'), 0, 'not beside a thing');
});

test('scatter places the same objects for the same seed, on their ground, and Shift erases them', () => {
    const models = [{ model: 'rock_a', appearance: 3, base: { min: [-0.5, -0.5], max: [0.5, 0.5] } }];
    const cmd = stroke('scatter', line(10, 30, 20, 20), {
        erase: false,
        seed: 7,
        density: 4,
        min: 0.8,
        max: 1.2,
        steep: true,
        solid: true,
        models,
    });
    const a = flat(),
        b = flat();
    const r = applyCommand(a, cmd);
    applyCommand(b, cmd);
    assert.ok(r.added.length > 3);
    assert.deepEqual(a.objects, b.objects);
    assert.ok(a.objects.every(o => o.z === 5 && o.model === 'rock_a' && o.appearance === 3 && o.scale >= 0.8 && o.scale <= 1.2));
    assert.equal(a.nextObjectId, a.objects.length + 1);
    const other = flat();
    applyCommand(other, { ...cmd, seed: 8 });
    assert.notDeepEqual(other.objects, a.objects, 'another seed, other places');
    // (the objects Show hides are passed by: `keep`)
    const hidden = b.objects[0].id;
    const passed = applyCommand(b, stroke('scatter', [{ x: 20, y: 20 }], { radius: 40, erase: true, seed: 1, keep: [hidden] }));
    assert.equal(passed.removed.length, r.added.length - 1);
    assert.deepEqual(
        b.objects.map(o => o.id),
        [hidden],
    );
    const gone = applyCommand(a, stroke('scatter', [{ x: 20, y: 20 }], { radius: 40, erase: true, seed: 1 }));
    assert.equal(gone.removed.length, r.added.length);
    assert.equal(a.objects.length, 0);
});

test("ambience: the leaves brush keeps under the trees' crowns the stroke names, the same on every replica", () => {
    const a = flat();
    a.objects = [{ id: 1, model: 'oak_a', x: 10, y: 10, z: 5, bearing: 0, scale: 1, solid: true, baked: true }];
    const cmd = stroke('ambience', line(4, 36, 10), {
        radius: 4,
        kind: 'leaves',
        erase: false,
        density: 1,
        wind: 0,
        seed: 3,
        names: { oak_a: 'Tree, Oak' },
        crowns: { oak_a: 3 },
    });
    applyCommand(a, cmd);
    assert.ok(a.ambience.length > 0);
    for (const p of a.ambience) assert.ok(Math.hypot(p.x - 10, p.y - 10) <= 3 + 0.01, `${p.x}, ${p.y}`);
    const b = flat();
    b.objects = a.objects.map(o => ({ ...o }));
    applyCommand(b, cmd);
    assert.deepEqual(b.ambience, a.ambience);
});

test('ambience: the brush adds the kind by its seed and clears it; Fill and Clear', () => {
    const a = flat();
    const cmd = stroke('ambience', line(10, 30, 20), { kind: 'motes', erase: false, density: 1, wind: 0, seed: 5 });
    applyCommand(a, cmd);
    assert.ok(a.ambience.length > 0 && a.ambience.every(p => p.kind === 'motes'));
    const b = flat();
    applyCommand(b, cmd);
    assert.deepEqual(a.ambience, b.ambience);
    applyCommand(a, stroke('ambience', [{ x: 20, y: 20 }], { radius: 40, kind: 'motes', erase: true, density: 1, wind: 0, seed: 1 }));
    assert.equal(a.ambience.length, 0);
    a.objects = [{ id: 1, model: 'fp_a', x: 12, y: 12, z: 5, bearing: 0, scale: 1, solid: true, baked: true }];
    const fill = {
        type: 'ambienceFill',
        kinds: ['embers'],
        known: ['embers'],
        density: 1,
        wind: 0,
        seed: 2,
        names: { fp_a: 'Campfire' },
        crowns: {},
        categories: {},
    };
    const r = applyCommand(a, fill);
    assert.equal(r.byKind.embers, 1);
    assert.equal(a.ambience[0].kind, 'embers');
    assert.equal(applyCommand(a, { type: 'ambienceClear', kinds: ['embers'] }).removed, 1);
    assert.equal(applyCommand(a, { type: 'lightFill', pair: [3, 4] }).changed, true);
    assert.deepEqual(a.lightAt(3, 3), [3, 4]);
});

test('a chasm round the edge, a room, a ramp and a descent', () => {
    const a = flat();
    applyCommand(a, { type: 'chasmEdge', width: 3 });
    assert.ok(a.isChasm(0, 0) && !a.isChasm(32, 32));
    const room = opened('rm', 4, 'interior', 0);
    const r = applyCommand(room, { type: 'room', from: { x: 12, y: 12 }, to: { x: 28, y: 28 }, texture: 'woodOld' });
    assert.equal(at(room, 20, 20), 0, 'cut down to the floor');
    assert.equal(room.textureAt(20, 20), 'woodOld');
    assert.ok(r.rect);
    const ramp = applyCommand(a, {
        type: 'ramp',
        from: { x: 10, y: 20 },
        to: { x: 30, y: 20 },
        rise: 2,
        keepWalkable: true,
        width: 6,
        step: null,
        carve: false,
    });
    assert.ok(ramp.rect.changed > 20);
    assert.ok(Math.abs(at(a, 30, 20) - 7) < 0.3, 'risen to the end');
    const c = cave(8);
    const d = applyCommand(c, {
        type: 'descent',
        from: { x: 1, y: 1 },
        to: { x: 79, y: 79 },
        floors: 2,
        drop: 3,
        flip: false,
        headroom: 4,
        texture: 'woodOld',
    });
    assert.equal(d.plan.error, undefined);
    assert.equal(c.clearance, 4);
    assert.ok(
        c.heights.some(h => Math.abs(h + 3) < 1e-6),
        'the lower floor',
    );
    const bad = applyCommand(flat(), {
        type: 'descent',
        from: { x: 1, y: 1 },
        to: { x: 30, y: 30 },
        floors: 2,
        drop: 3,
        flip: false,
        headroom: 4,
    });
    assert.ok(bad.plan.error);
});

test('entrances are carved with their ids and taken out; water is added, levelled and drained; heights come in whole', () => {
    const a = flat();
    for (let k = 0; k < a.heights.length; k++) a.heights[k] = 5 + (k % a.nx) * 0.1;
    const e = { x: 20, y: 20, dir: 0, width: 4, depth: 4, floor: 7, id: 1, rock: 'rock' };
    const r = applyCommand(a, { type: 'entranceAdd', entrance: e });
    assert.equal(a.entrances[0].id, 1);
    assert.equal(a.entranceNextId, 2);
    assert.ok(r.painted && r.rect);
    applyCommand(a, { type: 'entranceRemove', id: 1 });
    assert.equal(a.entrances.length, 0);
    a.undo();
    assert.equal(a.entrances[0].id, 1);
    assert.equal(a.entranceNextId, 2, 'the counter never goes back');

    const b = flat();
    for (let k = 0; k < b.heights.length; k++) b.heights[k] = 5 + (k % b.nx) * 0.1;
    b.asSaved();
    const [h0, m0] = [[...b.heights], [...b.materials].map(m => b.palette[m])];
    const ground = () => [[...b.heights], [...b.materials].map(m => b.palette[m])];
    for (let round = 0; round < 2; round++) {
        applyCommand(b, round ? { type: 'redo' } : { type: 'entranceAdd', entrance: e });
        assert.notDeepEqual(ground()[0], h0);
        applyCommand(b, { type: 'entranceRemove', id: 1, restore: true });
        assert.deepEqual(ground(), [h0, m0], 'restore puts back the ground, after an undo too');
        applyCommand(b, { type: 'undo' });
        assert.equal(b.entrances.length, 1);
        assert.notDeepEqual(ground()[0], h0);
        applyCommand(b, { type: 'undo' });
    }

    const w = flat();
    applyCommand(w, { type: 'waterAdd', i: 32, j: 32, level: 5.5 });
    assert.ok(w.depth(32, 32) > 0.4);
    applyCommand(w, { type: 'waterLevel', body: 0, level: 6 });
    assert.ok(Math.abs(w.depth(32, 32) - 1) < 1e-6);
    applyCommand(w, { type: 'waterDrain', body: 0 });
    assert.equal(w.water.length, 0);
    assert.equal(w.depth(32, 32), 0);

    const h = new Float32Array(w.heights.length).fill(9);
    applyCommand(w, { type: 'heights', heights: toBase64(new Uint8Array(h.buffer)) });
    assert.equal(at(w, 13, 17), 9);
    assert.throws(() => applyCommand(w, { type: 'heights', heights: toBase64(new Uint8Array(4)) }), /size/);
});

test('set changes fields by path and id, deletes, and refuses what it may not touch; add and remove keep their counters', () => {
    const a = flat();
    applyCommand(a, { type: 'add', list: 'things', values: [{ id: 3, kind: 'waypoint', x: 1, y: 2, bearing: 0, tag: 'WP' }] });
    assert.equal(a.nextThingId, 4);
    const t = a.things[0];
    applyCommand(a, {
        type: 'set',
        changes: [
            { path: ['things', { id: 3 }, 'fields', 'Plot'], value: 1 },
            { path: ['things', { id: 3 }, 'tag'] },
            { path: ['settings'], value: { tag: 'MINE' } },
            { path: ['originals', 'moved', 'Placeable List:2'], value: { x: 1, y: 1, bearing: 0 } },
        ],
    });
    assert.equal(a.things[0], t, 'the record keeps its identity');
    assert.deepEqual(t, { id: 3, kind: 'waypoint', x: 1, y: 2, bearing: 0, fields: { Plot: 1 } });
    assert.deepEqual(a.settings, { tag: 'MINE' });
    applyCommand(a, { type: 'set', changes: [{ path: ['things', { id: 3 }], value: { id: 3, kind: 'sound', x: 4, y: 4 } }] });
    assert.equal(a.things[0], t);
    assert.equal(t.kind, 'sound');
    for (const bad of [['heights'], ['name'], ['things', { id: 99 }, 'x'], ['settings', '__proto__', 'x'], ['palette', -1]])
        assert.throws(() => applyCommand(a, { type: 'set', changes: [{ path: bad, value: 1 }] }), bad.join('/'));
    assert.throws(() => applyCommand(a, { type: 'set', changes: [{ path: ['shadow'], value: Number.NaN }] }), /finite/);
    assert.throws(() => applyCommand(a, { type: 'nothing' }), /no such edit/);
    assert.throws(() => applyCommand(a, { type: 'add', list: 'water', values: [] }), /no list/);
    // `step: false` joins the step before.
    const steps = a.undoStack.length;
    applyCommand(a, { type: 'set', step: false, changes: [{ path: ['clearance'], value: 3 }] });
    assert.equal(a.undoStack.length, steps);
    applyCommand(a, { type: 'remove', list: 'things', ids: [3] });
    assert.equal(a.things.length, 0);
    assert.equal(a.nextThingId, 4);
    assert.deepEqual(recordChanges(['things', { id: 1 }], { a: 1, b: [1], c: 2 }, { a: 1, b: [2], d: 3 }), [
        { path: ['things', { id: 1 }, 'b'], value: [2] },
        { path: ['things', { id: 1 }, 'c'] },
        { path: ['things', { id: 1 }, 'd'], value: 3 },
    ]);
});

test('undo and redo are commands too', () => {
    const a = flat();
    applyCommand(a, stroke('raise', line(10, 30, 20)));
    const raised = json(a);
    assert.equal(applyCommand(a, { type: 'undo' }).done, true);
    assert.equal(at(a, 20, 20), 5);
    assert.equal(applyCommand(a, { type: 'redo' }).done, true);
    assert.equal(json(a), raised);
    assert.equal(applyCommand(a, { type: 'redo' }).done, false);
});

test('a deferred set is one undo step when it ends, and none when cancelled', () => {
    const a = flat();
    applyCommand(a, {
        type: 'add',
        list: 'objects',
        values: [{ id: 1, model: 'm', x: 5, y: 5, z: 5, bearing: 0, scale: 1, solid: true, baked: true }],
    });
    applyCommand(a, { type: 'undo' });
    assert.equal(a.redoStack.length, 1);
    applyCommand(a, { type: 'redo' });
    const move = x => ({ type: 'set', changes: [{ path: ['objects', { id: 1 }, 'x'], value: x }] });
    let run = startCommand(a, move(6), {}, { defer: true });
    updateCommand(a, run, move(8));
    assert.equal(a.objects[0].x, 8);
    cancelCommand(a, run);
    assert.equal(a.objects[0].x, 5);
    assert.equal(a.undoStack.length, 1, 'no step for a cancelled move');
    run = startCommand(a, move(6), {}, { defer: true });
    updateCommand(a, run, move(9));
    endCommand(a, run);
    assert.equal(a.undoStack.length, 2);
    a.undo();
    assert.equal(a.objects[0].x, 5);
});

test('a stroke applied point by point is the stroke applied whole', () => {
    const cmd = stroke('paint', line(0, 40, 20, 30), { texture: 'dirt', softness: 0.6 });
    const whole = flat();
    applyCommand(whole, cmd);
    const live = flat();
    const run = startCommand(live, { ...cmd, points: [] });
    for (let k = 0; k < cmd.points.length; k += 4) extendStroke(live, run, cmd.points.slice(k, k + 4));
    endCommand(live, run);
    assert.deepEqual(run.cmd, cmd);
    assert.equal(json(live), json(whole));
});

/** A mixed run of edits through the editor's log, as the tools make them. */
function session(a) {
    editsFor(a, { keepStart: true });
    // Sculpt and paint strokes, point by point; a radius changed part way.
    for (const [tool, more] of [
        ['raise', {}],
        ['flatten', { flattenTo: 6 }],
        ['paint', { texture: 'sand', softness: 0.5 }],
        ['smooth', {}],
    ]) {
        const s = editLive(a, stroke(tool, [], more));
        for (const [k, p] of line(2, 38, 18, 24).entries()) s.add([k > 12 ? { ...p, radius: 6 } : p]);
        s.end();
    }
    edit(a, stroke('chasm', [{ x: 35, y: 35 }], { fill: false }));
    edit(a, stroke('light', line(0, 40, 5), { pair: [9, 1] }));
    edit(a, {
        type: 'entranceAdd',
        entrance: { x: 30, y: 10, dir: 1, width: 4, depth: 4, floor: a.heightAt(30, 10), id: a.entranceNextId, rock: 'rock' },
    });
    // A body of water whose level a drag sets, in one edit.
    const w = editLive(a, { type: 'waterAdd', i: 30, j: 30, level: 5.2 });
    for (const level of [5.4, 5.8, 6.1]) w.update({ type: 'waterAdd', i: 30, j: 30, level });
    w.end();
    const scatter = editLive(
        a,
        stroke('scatter', [], {
            erase: false,
            seed: 11,
            density: 3,
            min: 0.7,
            max: 1.3,
            steep: true,
            solid: true,
            models: [{ model: 'tree_a', base: { min: [-0.4, -0.4], max: [0.4, 0.4] } }],
        }),
    );
    for (const p of line(5, 35, 32, 15)) scatter.add([p]);
    scatter.end();
    edit(a, stroke('ambience', line(5, 35, 25), { kind: 'motes', erase: false, density: 1, wind: 90, seed: 4 }));
    // A placed object turned by its drag, then moved by a transform (a deferred set), then sized.
    const id = a.nextObjectId,
        o = { id, model: 'rock_b', x: 12, y: 30, z: a.heightAt(12, 30), bearing: 0, scale: 1, solid: true, baked: true };
    const place = editLive(a, { type: 'add', list: 'objects', values: [o] });
    place.update({ type: 'add', list: 'objects', values: [{ ...o, bearing: 1.25 }] });
    place.end();
    const move = editLive(a, { type: 'set', changes: [{ path: ['objects', { id }, 'x'], value: 12 }] }, { defer: true });
    for (const x of [13, 14.5, 15]) move.update({ type: 'set', changes: [{ path: ['objects', { id }, 'x'], value: x }] });
    move.end();
    const cancelled = editLive(a, { type: 'set', changes: [{ path: ['objects', { id }, 'y'], value: 99 }] }, { defer: true });
    cancelled.cancel();
    edit(a, { type: 'set', changes: [{ path: ['objects', { id }, 'scale'], value: 1.5 }] });
    edit(a, { type: 'add', list: 'things', values: [{ id: a.nextThingId, kind: 'waypoint', x: 3, y: 3, bearing: 0, tag: 'WP_cc_1' }] });
    edit(a, { type: 'set', changes: [{ path: ['things', { id: 1 }, 'fields'], value: { Plot: 1 } }] });
    edit(a, {
        type: 'set',
        changes: [
            { path: ['atmosphere', 'fogClip'], value: 40 },
            { path: ['shadow'], value: 0.3 },
        ],
    });
    edit(a, { type: 'undo' });
    edit(a, { type: 'undo' });
    edit(a, { type: 'redo' });
    edit(a, { type: 'set', step: false, changes: [{ path: ['clearance'], value: null }] });
    edit(a, { type: 'remove', list: 'things', ids: [1] });
    edit(a, { type: 'undo' });
    edit(a, { type: 'ramp', from: { x: 5, y: 8 }, to: { x: 20, y: 8 }, rise: 1.5, keepWalkable: true, width: 6, step: 0.3, carve: false });
    finishEdit();
}

test('a mixed run of edits replayed from its log onto the area as it began is the same area, its undo too', () => {
    const start = flat(4),
        startText = json(start);
    session(start);
    const log = editLog();
    assert.equal(log.length, 23, 'the cancelled move is not logged');
    assert.ok(new Set(log.map(c => c.type)).size >= 9);
    for (const cmd of log) assert.deepEqual(JSON.parse(JSON.stringify(cmd)), cmd, `${cmd.type} is plain JSON`);
    assert.deepEqual(replayEdits(), { same: true, commands: log.length, differ: [], open: false });
    // Replayed by hand onto a fresh copy: the same JSON, and the same history to undo through.
    const copy = Area.fromJSON(JSON.parse(startText));
    for (const cmd of JSON.parse(JSON.stringify(log))) applyCommand(copy, cmd);
    assert.equal(json(copy), json(start));
    for (let k = 0; k < 6; k++) {
        applyCommand(copy, { type: 'undo' });
        applyCommand(start, { type: 'undo' });
        assert.equal(json(copy), json(start), `undo ${k + 1}`);
    }
});

test('the log starts again for another area, and an edit begun while another is live ends that one first', () => {
    const a = flat(),
        b = flat();
    editsFor(a);
    const s = editLive(a, stroke('raise', []));
    s.add(line(10, 20, 10, 3));
    edit(a, { type: 'lightFill', pair: [1, 1] });
    assert.equal(s.open, false);
    assert.deepEqual(
        editLog().map(c => c.type),
        ['stroke', 'lightFill'],
    );
    assert.equal(editLog()[0].points.length, 3);
    assert.equal(s.add(line(10, 20, 12, 3)), null, 'an ended edit takes no more');
    edit(b, { type: 'lightFill', pair: [2, 2] });
    assert.equal(editLog().length, 1);
    assert.equal(replayEdits().error !== undefined, true, 'no start kept for it');
});

test('an import’s water, a body a tile, joins into one body that runs on to the edge; one undo step', () => {
    const a = flat();
    // A trough 2 m deep across the area at y 10 to 15 m, and its water a body for each half, each held to its half.
    for (let j = 16; j <= 24; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 3;
    a.undoBase = null;
    const half = Math.floor(a.nx / 2);
    a.water = [
        { id: 1, i: 5, j: 20, level: 4, bounds: [0, 0, half - 1, a.ny - 1] },
        { id: 2, i: half + 5, j: 20, level: 4, bounds: [half, 0, a.nx - 1, a.ny - 1] },
        { id: 3, i: 6, j: 20, level: 3.5, bounds: [0, 0, half - 1, a.ny - 1] },
    ];
    a.floodWater();
    const was = json(a);
    applyCommand(a, { type: 'waterJoin' });
    assert.deepEqual(
        a.water.map(b => [b.id, b.bounds]),
        [
            [1, undefined],
            [3, undefined],
        ],
        'one body a level, unbounded',
    );
    assert.equal(a.depth(a.nx - 1, 20), 1, 'water to the far edge');
    a.undo();
    assert.equal(json(a), was, 'undone');
});

test('a band fill grows the band from the ground near the edge as it is now, as an export builds it; one undo step', () => {
    const a = flat();
    applyCommand(a, stroke('raise', line(0.5, 0.5, 20, 2), { radius: 3, strength: 1 }));
    const k = a.band.n * a.band.nx + a.band.n - 4 + Math.round(20 / 0.625) * a.band.nx;
    const before = a.band.heights[k],
        was = json(a);
    const r = applyCommand(a, { type: 'bandFill' });
    assert.equal(r.band, true);
    assert.ok(a.band.heights[k] > before, `the raised edge carried out: ${a.band.heights[k]} against ${before}`);
    assert.equal(a.band.shaped(a), true, 'left as shaped, so an import’s export sends it');
    a.undo();
    assert.equal(json(a), was, 'undone');
    assert.equal(applyCommand(cave(), { type: 'bandFill' }).band, true, 'a cave has one too');
    const bare = flat();
    bare.band = null;
    assert.throws(() => applyCommand(bare, { type: 'bandFill' }), /no band/);
});

test('an entrance changed is carved again from the ground it was carved from, and undo brings back the first', () => {
    const a = flat();
    // (a slope, not a cliff: one cut into a cliff's face takes the face's own paint)
    for (let k = 0; k < a.heights.length; k++) a.heights[k] = 5 + Math.min(6, Math.max(0, Math.floor(k / a.nx) * 0.625 - 20));
    const ground = Float32Array.from(a.heights);
    const e = { x: 20, y: 19, dir: Math.PI / 2, width: 8, depth: 4, floor: 5, id: 1, rock: 'rock', kind: 'cave' };
    applyCommand(a, { type: 'entranceAdd', entrance: e });
    assert.equal(typeof a.entrances[0].was, 'string', 'the ground it changed is kept with it');
    const wide = Float32Array.from(a.heights);
    // Narrower: what the wide one cut beyond the narrow one's notch is ground again.
    applyCommand(a, { type: 'entranceSet', id: 1, entrance: { ...a.entrances[0], width: 2.5, kind: 'gate', closure: 'stone' } });
    assert.equal(a.entrances[0].kind, 'gate');
    assert.equal(a.entrances[0].id, 1);
    const side = Math.round(22 / 0.625) * a.nx + Math.round(22.8 / 0.625);
    assert.notEqual(wide[side], a.heights[side]);
    // Back to nothing: taken out and the ground put back is the ground as it was.
    applyCommand(a, { type: 'entranceSet', id: 1, entrance: { ...a.entrances[0], width: 4, kind: 'cave' } });
    const k0 = Math.round(19 / 0.625) * a.nx + Math.round(20 / 0.625);
    assert.equal(a.heights[k0], 5);
    a.undo();
    assert.equal(a.entrances[0].kind, 'gate');
    a.undo();
    assert.equal(a.entrances[0].kind, 'cave');
    assert.deepEqual(Array.from(a.heights), Array.from(wide));
    assert.ok(ground.length);
    assert.throws(() => applyCommand(a, { type: 'entranceSet', id: 1, entrance: { ...a.entrances[0], width: 40 } }), /1 to 16 m in width/);
});

test("a natural entrance's rock changed paints its cut walls in the new rock, and undo brings back the first", async () => {
    const { reshaped, natural } = await import('../js/entrance.js');
    const a = flat();
    // (a slope, not a cliff: one cut into a cliff's face takes the face's own paint)
    for (let k = 0; k < a.heights.length; k++) a.heights[k] = 5 + Math.min(6, Math.max(0, Math.floor(k / a.nx) * 0.625 - 20));
    const e = { x: 20, y: 19, dir: Math.PI / 2, width: 4, depth: 4, floor: 5, id: 1, rock: 'rock', kind: 'cave' };
    applyCommand(a, { type: 'entranceAdd', entrance: e });
    // (a cut wall beside the floor, painted with the cave's rock)
    const wall = Math.round(22 / 0.625) * a.nx + Math.round(22.3 / 0.625);
    assert.equal(a.palette[a.materials[wall]], 'rock');
    const was = json(a);
    const f = { ...a.entrances[0], closure: 'open', approach: 'level', dressing: [], rock: 'swampRock' };
    const r = applyCommand(a, { type: 'entranceSet', id: 1, entrance: reshaped(a, a.entrances[0], f) });
    assert.equal(r.painted, true);
    assert.equal(a.entrances[0].rock, 'swampRock');
    assert.equal(a.palette[a.materials[wall]], 'swampRock');
    // (another field changed keeps the rock)
    assert.equal(reshaped(a, a.entrances[0], { ...f, rock: null, width: 3 }).rock, 'swampRock');
    a.undo();
    assert.equal(a.entrances[0].rock, 'rock');
    assert.equal(json(a), was, 'undone');
    assert.ok(natural('cave') && natural('sinkhole') && natural('waterfall') && !natural('gate') && !natural('adit'));
    assert.throws(() => applyCommand(a, { type: 'entranceSet', id: 1, entrance: { ...a.entrances[0], rock: 7 } }), /rock is a texture/);
});

test('every command type is covered here', () => {
    assert.deepEqual(
        new Set(COMMAND_TYPES),
        new Set([
            'stroke',
            'shapePaint',
            // (geomorph.test.js)
            'geomorphStamp',
            'geomorphLayout',
            'curve',
            'curveRemove',
            // (share.test.js: a live session's undo of a curve too big to carry)
            'curveBack',
            'chasmEdge',
            'entranceSet',
            'room',
            'ramp',
            'descent',
            // (roof.test.js)
            'roof',
            'entranceAdd',
            'entranceRemove',
            // (bridges.test.js)
            'bridge',
            'bridgeRemove',
            // (walls.test.js)
            'wall',
            'wallRemove',
            'waterAdd',
            'waterLevel',
            'waterDrain',
            'waterJoin',
            'bandFill',
            'heights',
            // (groundcopy.test.js)
            'groundPaste',
            'rule',
            'lightFill',
            'ambienceFill',
            'ambienceClear',
            'set',
            'add',
            'remove',
            'legacyPurge',
            'removeMany',
            'moveMany',
            // (tilefits.test.js)
            'tileSwap',
            'megalith',
            'group',
            'layer',
            'picture',
            'layerImport',
            'revert',
            'undo',
            'redo',
        ]),
    );
});

test('Megalith places a native stone circle and its saved group as one undo step', () => {
    const a = Area.create('stones', 4, 'flat', 2);
    const command = {
        type: 'megalith',
        blueprint: 'rock01',
        groupId: 'stone-circle',
        centre: { x: 20, y: 20 },
        rim: { x: 26, y: 20 },
        count: 8,
    };
    const result = applyCommand(a, command);
    assert.equal(a.undoStack.length, 1);
    assert.equal(result.added.length, 8);
    assert.ok(a.things.every(t => t.kind === 'placeable' && t.blueprint === 'rock01'));
    assert.ok(a.things.every(t => t.bearing === Math.round(t.bearing * 1000) / 1000));
    for (const t of a.things) assert.ok(Math.abs(Math.hypot(t.x - 20, t.y - 20) - 6) < 1e-9);
    assert.deepEqual(
        a.groups[0].members,
        a.things.map(t => `thing:${t.id}`),
    );

    const reopened = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(reopened.things, a.things);
    assert.deepEqual(reopened.groups, a.groups);
    assert.throws(() => applyCommand(a, { ...command, rim: { x: 45, y: 20 } }), /inside the area/);
    assert.throws(() => applyCommand(a, { ...command, count: 65 }), /Choose 3/);
    assert.equal(a.undoStack.length, 1);
    assert.deepEqual(a.things, reopened.things);
    a.undo();
    assert.equal(a.things.length, 0);
    assert.equal(a.groups.length, 0);
    a.redo();
    assert.deepEqual(a.things, reopened.things);
    assert.deepEqual(a.groups, reopened.groups);
});

test('Megalith labels its stones with the blueprint’s name, as the Things tool does', () => {
    const a = Area.create('stones', 4, 'flat', 2);
    const cmd = { type: 'megalith', blueprint: 'rock01', groupId: 'g1', centre: { x: 20, y: 20 }, rim: { x: 26, y: 20 }, count: 4 };
    applyCommand(a, { ...cmd, label: 'Standing stone' });
    assert.ok(a.things.every(t => t.label === 'Standing stone'));
    assert.throws(() => applyCommand(a, { ...cmd, groupId: 'g2', label: 5 }), /label/);
});

test('scatter: a lean tilts each object within it and moves nothing else of an old stroke', () => {
    const stroke = more => {
        const a = new Area('leaning', 4);
        const cmd = {
            type: 'stroke',
            tool: 'scatter',
            radius: 8,
            erase: false,
            seed: 11,
            density: 12,
            min: 0.8,
            max: 1.2,
            steep: false,
            solid: true,
            models: [{ model: 'stone', appearance: 3, base: null, share: 1 }],
            points: [{ x: 20, y: 20, dt: 0.1 }],
            ...more,
        };
        edit(a, cmd);
        return a.objects;
    };
    const [plain, leaning] = [stroke({}), stroke({ lean: 0.2 })];
    assert.ok(plain.length && plain.every(o => !('pitch' in o) && !('roll' in o)));
    assert.deepEqual([leaning[0].x, leaning[0].y, leaning[0].bearing], [plain[0].x, plain[0].y, plain[0].bearing]);
    const by = leaning.map(o => Math.hypot(o.pitch ?? 0, o.roll ?? 0));
    assert.ok(by.every(v => v <= 0.2001) && by.some(v => v > 0.01), `${by}`);
});

test('a thing’s size is one undo step, left out at 1 and kept within 0.1 to 5', () => {
    const { setScale } = area;
    const a = flat();
    applyCommand(a, {
        type: 'add',
        list: 'things',
        values: [{ id: 1, kind: 'creature', blueprint: 'nw_goblina', x: 4, y: 4, bearing: 0 }],
    });
    const sized = to => {
        const next = structuredClone(a.things[0]);
        setScale(next, to);
        applyCommand(a, { type: 'set', changes: recordChanges(['things', { id: 1 }], a.things[0], next) });
    };
    sized(0.35);
    assert.equal(a.things[0].scale, 0.35);
    sized(1);
    assert.ok(!('scale' in a.things[0]), 'its own size is no field');
    a.undo();
    assert.equal(a.things[0].scale, 0.35);
    a.undo();
    assert.ok(!('scale' in a.things[0]));
    a.redo();
    assert.equal(a.things[0].scale, 0.35);
    for (const [v, want] of [
        [0.01, 0.1],
        [9, 5],
        [Number.NaN, undefined],
        [0.123456, 0.1235],
    ]) {
        const t = {};
        setScale(t, v);
        assert.equal(t.scale, want, `${v}`);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(a.toJSON().things)), [{ ...a.things[0] }], 'saved as it is');
});

test('a thing’s raise is one undo step, left out at 0, and stays with it when it is moved among others', () => {
    const { setRaise, RAISE_MAX } = area;
    const a = flat();
    const at = (id, x) => ({ id, kind: 'door', blueprint: 'nw_door_normal', x, y: 4, bearing: 0 });
    applyCommand(a, { type: 'add', list: 'things', values: [at(1, 4), at(2, 8)] });
    const raised = to => {
        const next = structuredClone(a.things[0]);
        setRaise(next, to);
        applyCommand(a, { type: 'set', changes: recordChanges(['things', { id: 1 }], a.things[0], next) });
    };
    raised(1.25);
    assert.equal(a.things[0].raise, 1.25);
    raised(0);
    assert.ok(!('raise' in a.things[0]), 'none is no field');
    a.undo();
    assert.equal(a.things[0].raise, 1.25);
    a.undo();
    assert.ok(!('raise' in a.things[0]));
    a.redo();
    applyCommand(a, {
        type: 'moveMany',
        things: [
            { id: 1, x: 5, y: 5 },
            { id: 2, x: 9, y: 5 },
        ],
    });
    assert.deepEqual([a.things[0].x, a.things[0].raise, a.things[1].raise], [5, 1.25, undefined]);
    for (const [v, want] of [
        [-0.5, -0.5],
        [1e6, RAISE_MAX],
        [-1e6, -RAISE_MAX],
        [Number.NaN, undefined],
        [0.0004, undefined],
        [0.12345, 0.123],
    ]) {
        const t = {};
        setRaise(t, v);
        assert.equal(t.raise, want, `${v}`);
    }
    assert.equal(Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON()))).things[0].raise, 1.25, 'saved and opened again');
});
