// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A live session's undo of one's own change (revert.js): what a change carries (changeOf), and its revert put back only where
// the area still holds what the change left, for each kind of thing a command changes: heights, paint (by texture id), chasm,
// the band past the edge, water, entrances, ambience, lights, settings, and records found by id. A redo is the change flipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand, startCommand, endCommand, changeOf } = await import('../js/commands.js');
const { flip, carrySize } = await import('../js/revert.js');
const { fingerprint } = await import('../js/share.js');

const made = new Map();
/** An area as a save opens it (Area.create's, made once). */
function opened(...args) {
    const key = args.join();
    if (!made.has(key)) made.set(key, JSON.stringify(Area.create(...args).toJSON()));
    return Area.fromJSON(JSON.parse(made.get(key)));
}
const flat = () => opened('rv', 4, 'flat', 5);
const json = a => JSON.stringify(a.toJSON());
/** As json, without the counters that give records their ids: they only go up, so an id is never given twice. */
const content = a => JSON.stringify({ ...a.toJSON(), nextObjectId: 0, nextThingId: 0, entranceNextId: 0 });
const line = (x0, x1, y, n = 5) => Array.from({ length: n }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / (n - 1), y, dt: 0.1 }));
const stroke = (tool, points, more = {}) => ({ type: 'stroke', tool, radius: 4, strength: 0.6, points, ...more });

/** Applies `cmd` as edit() does; returns what it changed, as an undo of it carries it. */
function change(a, cmd) {
    const run = startCommand(a, cmd);
    endCommand(a, run);
    return JSON.parse(JSON.stringify(changeOf(a, run)));
}
const undo = (a, c) => applyCommand(a, { type: 'revert', ...c });
const redo = (a, c) => applyCommand(a, { type: 'revert', ...flip(c) });

test('a change undone with nothing else in between gives the area back exactly, and redone, the area after it', () => {
    const cmds = [
        stroke('raise', line(5, 30, 20)),
        stroke('paint', line(5, 30, 10), { texture: 'dirt', softness: 0.5 }),
        stroke('paint', line(5, 30, 10), { softness: 0.5, cover: { kind: 'grass', amount: 20, only: true } }),
        stroke('chasm', line(10, 20, 30), { fill: false }),
        { type: 'waterAdd', i: 32, j: 32, level: 6 },
        { type: 'entranceAdd', entrance: { x: 20, y: 39, dir: 1, width: 4, depth: 4, floor: 5, id: 1, rock: 'rock' } },
        { type: 'lightFill', pair: [3, 4] },
        { type: 'set', changes: [{ path: ['atmosphere', 'fog'], value: 0.5 }] },
        { type: 'set', changes: [{ path: ['settings'], value: { music: 3 } }] },
        { type: 'set', step: false, changes: [{ path: ['clearance'], value: 8 }] },
    ];
    for (const cmd of cmds) {
        const a = flat();
        const before = content(a);
        const c = change(a, cmd);
        assert.ok(c, `${cmd.type} ${cmd.tool ?? ''} carries something`);
        const after = content(a);
        undo(a, c);
        assert.equal(content(a), before, `${cmd.type} ${cmd.tool ?? ''} undone`);
        redo(a, c);
        assert.equal(content(a), after, `${cmd.type} ${cmd.tool ?? ''} redone`);
    }
});

test('cover someone painted over since stays theirs when the first is undone', () => {
    const a = flat(),
        cover = kind => ({ softness: 0, cover: { kind, amount: 20, only: true } }),
        at = (x, y) => {
            const { i, j } = a.sampleAt(x, y);
            return a.cover[j * a.nx + i];
        };
    const c = change(a, stroke('paint', line(5, 15, 10), cover('grass')));
    applyCommand(a, stroke('paint', line(15, 16, 10), cover('flowers')));
    undo(a, c);
    assert.equal(at(8, 10), 0);
    assert.equal(at(15, 10) >> 5, 4);
});

test("paint is put back by texture id: someone else's new texture moves no index, and the palette loses only unused ones", () => {
    const a = flat();
    const c = change(a, stroke('paint', line(5, 15, 10), { texture: 'dirt', softness: 0 }));
    assert.deepEqual(a.palette, ['grassMedium', 'dirt']);
    // Undone alone: the palette loses dirt too.
    const b = Area.fromJSON(JSON.parse(json(a)));
    undo(b, c);
    assert.deepEqual(b.palette, ['grassMedium']);
    // Someone paints sand elsewhere and dirt next to it: dirt stays in the palette, used; Ann's samples go back to grass.
    applyCommand(a, stroke('paint', line(25, 35, 30), { texture: 'sand', softness: 0 }));
    applyCommand(a, stroke('paint', line(25, 35, 20), { texture: 'dirt', softness: 0 }));
    const r = undo(a, c);
    assert.equal(r.result?.kept ?? 0, 0);
    assert.deepEqual(a.palette, ['grassMedium', 'dirt', 'sand']);
    assert.equal(a.textureAt(10, 10), 'grassMedium');
    assert.equal(a.textureAt(30, 20), 'dirt');
    assert.equal(a.textureAt(30, 30), 'sand');
    // Redone: dirt again, at the index it has now.
    redo(a, c);
    assert.equal(a.textureAt(10, 10), 'dirt');
});

test('the band past the edge goes back with the ground, the same in an editor that loaded it from a save', () => {
    const a = flat();
    const fill = a.band.heights.slice();
    const c = change(a, stroke('raise', line(0, 20, 1)));
    assert.ok(c.band, 'the band changed too');
    // (a save keeps the band's heights to the centimetre, and doesn't keep its first fill)
    const loaded = Area.fromJSON(JSON.parse(json(a)));
    undo(a, c);
    undo(loaded, c);
    a.band.sync(a);
    assert.deepEqual(a.band.heights, fill, 'its samples as the fill made them');
    assert.equal(json(loaded), json(a), 'both save the band, so their saves are the same');
    assert.equal(fingerprint(loaded), fingerprint(a));
});

test("water bodies are found by id, so someone else's body before yours in the list doesn't move yours", () => {
    const a = flat();
    applyCommand(a, { type: 'waterAdd', i: 10, j: 10, level: 5.5 });
    applyCommand(a, { type: 'waterAdd', i: 50, j: 50, level: 5.5 });
    assert.deepEqual(
        a.water.map(w => w.id),
        [1, 2],
    );
    const c = change(a, { type: 'waterLevel', body: 1, level: 7 });
    // Someone drains the first body: Ann's is now first in the list, and her undo still finds it.
    applyCommand(a, { type: 'waterDrain', body: 0 });
    undo(a, c);
    assert.deepEqual(a.water, [{ i: 50, j: 50, level: 5.5, id: 2 }]);
    // A drain undone puts the body back at its place.
    const d = change(a, { type: 'waterDrain', body: 0 });
    assert.equal(a.water.length, 0);
    undo(a, d);
    assert.deepEqual(a.water, [{ i: 50, j: 50, level: 5.5, id: 2 }]);
});

test('an older save gets ids for its water, the same each time it is opened', () => {
    const a = flat();
    const o = a.toJSON();
    o.water = [
        { i: 1, j: 1, level: 5 },
        { i: 9, j: 9, level: 6, id: 4 },
        { i: 3, j: 3, level: 5 },
    ];
    const ids = x => Area.fromJSON(JSON.parse(JSON.stringify(x))).water.map(w => w.id);
    assert.deepEqual(ids(o), [5, 4, 6]);
    assert.deepEqual(ids(o), [5, 4, 6]);
});

test('ambience particles and tile lights go back one by one, keeping what others added', () => {
    const a = flat();
    const c = change(a, stroke('ambience', line(10, 20, 10), { kind: 'fireflies', density: 5, wind: 0, seed: 3 }));
    const mine = a.ambience.length;
    assert.ok(mine > 0);
    applyCommand(a, stroke('ambience', line(10, 30, 30), { kind: 'dust', density: 5, wind: 0, seed: 4 }));
    const theirs = a.ambience.length - mine;
    undo(a, c);
    assert.equal(a.ambience.length, theirs);
    assert.ok(a.ambience.every(p => p.kind === 'dust'));
    const l = change(a, { type: 'lightFill', pair: [2, 2] });
    applyCommand(a, stroke('light', [{ x: 5, y: 5 }], { pair: [7, 7], radius: 1 }));
    const r = startCommand(a, { type: 'revert', ...l });
    assert.equal(r.result.kept, 1, 'the tile someone lit since stays theirs');
    assert.deepEqual(a.lightAt(0, 0), [7, 7]);
    assert.deepEqual(a.lightAt(2, 2), [0, 0]);
});

test("a record's fields go back one by one; one changed since keeps its value, one removed since can't be changed", () => {
    const a = flat();
    applyCommand(a, {
        type: 'add',
        list: 'things',
        values: [{ id: 1, kind: 'creature', x: 3, y: 3, bearing: 0, vars: { hp: 3 }, fields: { Plot: 0, Tag: 'X' } }],
    });
    const c = change(a, {
        type: 'set',
        changes: [
            { path: ['things', { id: 1 }, 'fields', 'Plot'], value: 1 },
            { path: ['things', { id: 1 }, 'fields', 'Tag'], value: 'Y' },
        ],
    });
    applyCommand(a, { type: 'set', changes: [{ path: ['things', { id: 1 }, 'fields', 'Tag'], value: 'Z' }] });
    const r = startCommand(a, { type: 'revert', ...c });
    assert.deepEqual(a.things[0].fields, { Plot: 0, Tag: 'Z' });
    assert.deepEqual([r.result.done, r.result.kept], [1, 1]);
    applyCommand(a, { type: 'remove', list: 'things', ids: [1] });
    const g = startCommand(a, { type: 'revert', ...flip(c) });
    assert.deepEqual([g.result.done, g.result.kept], [0, 1]);
    assert.equal(a.things.length, 0);
});

test('an object compares as a save keeps it: one loaded from the save (rounded, defaults filled) still matches', () => {
    const a = flat();
    const c = change(a, { type: 'add', list: 'objects', values: [{ id: 1, model: 'm', x: 1.23456789, y: 2, z: 5.0004 }] });
    const loaded = Area.fromJSON(JSON.parse(json(a)));
    undo(loaded, c);
    assert.equal(loaded.objects.length, 0);
    const m = change(loaded, { type: 'add', list: 'objects', values: [{ id: 2, model: 'm', x: 1, y: 2, z: 5 }] });
    const move = change(loaded, { type: 'set', changes: [{ path: ['objects', { id: 2 }, 'solid'], value: false }] });
    undo(loaded, move);
    assert.equal(loaded.objects[0].solid, true, 'its default back');
    undo(loaded, m);
    assert.equal(loaded.objects.length, 0);
});

test('an object moved back is a new record in its place: the view finds moved objects by comparing old with new', () => {
    const a = flat();
    applyCommand(a, {
        type: 'add',
        list: 'objects',
        values: [
            { id: 1, model: 'm', x: 6, y: 20, z: 5 },
            { id: 2, model: 'm', x: 9, y: 20, z: 5 },
        ],
    });
    const c = change(a, { type: 'set', changes: [{ path: ['objects', { id: 1 }, 'y'], value: 24 }] });
    const [was, other] = a.objects;
    undo(a, c);
    assert.notEqual(a.objects[0], was, 'a new record');
    assert.equal(was.y, 24, 'the old one as it was');
    assert.deepEqual([a.objects[0].id, a.objects[0].y], [1, 20]);
    assert.equal(a.objects[1], other, 'one not changed stays the same record');
});

test('what a change carries is small for a stroke, and a whole heightmap is too big for one command', () => {
    const a = flat();
    const c = change(a, stroke('raise', line(5, 15, 10)));
    assert.ok(carrySize(c) < 20000, `${carrySize(c)} bytes`);
    const big = opened('rvbig', 32, 'flat', 5);
    const h = new Float32Array(big.heights.length).map((_, k) => 6 + (k % 5) / 10);
    const bytes = new Uint8Array(h.buffer);
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    const hm = change(big, { type: 'heights', heights: btoa(bin) });
    assert.ok(carrySize(hm) > 2 << 20, `${carrySize(hm)} bytes`);
});

test("a brush over a stream's bed carries the samples it changed, not the whole bed, and goes back exactly", () => {
    const a = flat();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 35, y: 20 },
        ],
        width: 8,
        depth: 1,
        level: 4.5,
    });
    a.floodWater();
    const before = content(a),
        c = change(a, stroke('raise', line(18, 20, 20))),
        after = content(a);
    assert.ok(c.beds?.[0].e.length > 0 && !c.fields?.curves, 'only the bed samples');
    assert.ok(c.beds[0].e.length < a.curves[0].bed.length / 2);
    undo(a, c);
    assert.equal(content(a), before);
    redo(a, c);
    assert.equal(content(a), after);
    // (a sample someone lowered since stays as they left it, in the bed too)
    change(a, stroke('lower', line(18, 18, 20)));
    const r = undo(a, c);
    assert.ok(r.kept > 0 || r.result?.kept > 0);
});

test('a brush at the edge of a sea carries what the coast keeps past it, without its bed, and goes back exactly', () => {
    const a = flat();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        shape: 'coast',
        anchors: [
            { x: 0, y: 17 },
            { x: 40, y: 17 },
        ],
        sea: 'right',
        width: 30,
        bank: 6,
        depth: 3,
        level: 4,
    });
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 5, y: 32 },
            { x: 35, y: 32 },
        ],
        width: 3,
        texture: 'dirt',
        fade: 1,
    });
    a.floodWater();
    const before = content(a),
        c = change(a, stroke('raise', line(10, 14, 1))),
        after = content(a);
    assert.ok(c.beds && !c.fields?.curves);
    assert.notEqual(before, after);
    undo(a, c);
    assert.equal(content(a), before);
    redo(a, c);
    assert.equal(content(a), after);
});
