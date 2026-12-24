// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's forest edges (forests.js) through the `curve` command: placeables set beside a line or inside a closed
// outline on a lattice fixed to the area, kept by density and seed, a mix picked by shares, the same every time; what a forest
// owns (reshaping or removing it takes only the trees still as it placed them; one moved by hand stays and is kept clear of);
// water, other objects, refusals, undo, saving and canvases.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { forestRandom, validForest, FOREST_TREES_MAX } = await import('../js/forests.js');
const { CanvasArea } = await import('../js/canvas.js');

const saved = new Map();
const opened = (...made) => {
    const key = made.join();
    if (!saved.has(key)) saved.set(key, JSON.stringify(Area.create(...made).toJSON()));
    return Area.fromJSON(JSON.parse(saved.get(key)));
};
const flat = () => opened('forest', 4, 'flat', 5);
const state = a => {
    const o = a.toJSON();
    delete o.nextCurveId;
    delete o.nextObjectId;
    return JSON.stringify(o);
};
const oak = { model: 'oak', appearance: 11, base: null, share: 3 };
const pine = { model: 'pine', appearance: 12, base: null, share: 1 };
/** A forest edge along y = 20, west to east, on both sides, 8 m wide, a tree every 2 m at most. */
const forest = (more = {}) => ({
    type: 'curve',
    featureKind: 'forest-edge',
    anchors: [
        { x: 5, y: 20 },
        { x: 35, y: 20 },
    ],
    side: 'both',
    width: 8,
    spacing: 2,
    density: 0.6,
    seed: 7,
    models: [oak, pine],
    min: 0.8,
    max: 1.2,
    ...more,
});
const square = [
    { x: 10, y: 10 },
    { x: 30, y: 10 },
    { x: 30, y: 30 },
    { x: 10, y: 30 },
];
const ids = a => a.objects.map(o => o.id);
const move = (a, id, x, y) =>
    applyCommand(a, {
        type: 'set',
        changes: [
            { path: ['objects', { id }, 'x'], value: x },
            { path: ['objects', { id }, 'y'], value: y },
        ],
    });

test('a forest edge places trees beside its line, one to a cell at most, near its middle, at its density, the same each time', () => {
    const a = flat();
    const r = applyCommand(a, forest());
    assert.equal(r.curve, 1);
    assert.ok(r.added.length > 20, `${r.added.length} trees`);
    assert.deepEqual(
        ids(a),
        r.added.map(o => o.id),
    );
    const cells = new Set();
    for (const o of a.objects) {
        // (read at the nearest sample of its footprint: within half a sample of it)
        assert.ok(o.x >= 4.68 && o.x <= 35.32 && Math.abs(o.y - 20) <= 4.32, `in its strip: ${o.x}, ${o.y}`);
        // (a tree is set off its cell's middle by under a third of a cell)
        const cell = `${Math.round((o.x - 1) / 2)},${Math.round((o.y - 1) / 2)}`;
        assert.ok(!cells.has(cell), 'one tree to a cell');
        cells.add(cell);
        assert.ok(o.scale >= 0.8 && o.scale <= 1.2);
        assert.equal(o.z, 5, 'standing on the ground');
        assert.equal(o.baked, true);
        assert.ok(['oak', 'pine'].includes(o.model));
    }
    // About its density of the cells in its strip (30 m by 8 m, 2 m cells: 60).
    assert.ok(a.objects.length > 60 * 0.6 * 0.6 && a.objects.length < 60 * 0.6 * 1.4);
    const oaks = a.objects.filter(o => o.model === 'oak').length;
    assert.ok(oaks > a.objects.length / 2, 'oak has three shares to pine’s one');
    // The same command, the same trees; another seed, others.
    const b = flat();
    applyCommand(b, forest());
    assert.equal(JSON.stringify(b.objects), JSON.stringify(a.objects));
    const c = flat();
    applyCommand(c, forest({ seed: 8 }));
    assert.notEqual(JSON.stringify(c.objects.map(o => [o.x, o.y])), JSON.stringify(a.objects.map(o => [o.x, o.y])));
    assert.equal(typeof forestRandom(7, 1, 2), 'number');
});

test('one side only, and inside a closed outline', () => {
    let a = flat();
    applyCommand(a, forest({ side: 'left', width: 6 }));
    assert.ok(a.objects.length > 10 && a.objects.every(o => o.y >= 20 - 0.7 && o.y <= 26 + 0.7), 'north of the line');
    a = flat();
    applyCommand(a, forest({ side: 'right', width: 6 }));
    assert.ok(a.objects.length > 10 && a.objects.every(o => o.y <= 20 + 0.7), 'south of it');
    a = flat();
    applyCommand(a, forest({ anchors: square, closed: true, side: undefined, width: undefined, spacing: 3, density: 1 }));
    // (round its anchors the outline is smooth, bulging out to 7.5 and 32.5 at the middle of each side)
    assert.ok(a.objects.length > 40);
    assert.ok(
        a.objects.every(o => Math.hypot(o.x - 20, o.y - 20) < 14.5),
        'inside the outline',
    );
    assert.equal(a.curves[0].closed, true);
});

test('the lattice is fixed to the area: a forest drawn longer keeps the trees it had where it overlaps', () => {
    const a = flat(),
        b = flat();
    applyCommand(
        a,
        forest({
            anchors: [
                { x: 5, y: 20 },
                { x: 20, y: 20 },
            ],
        }),
    );
    applyCommand(b, forest());
    const at = o => `${o.x},${o.y},${o.model},${o.bearing}`;
    const longer = new Set(b.objects.map(at));
    const kept = a.objects.filter(o => o.x < 17 && longer.has(at(o)));
    assert.ok(kept.length >= a.objects.filter(o => o.x < 17).length - 1);
});

test('reshaping a forest edge places it anew; a tree moved by hand stays where it was put, and the new trees keep clear', () => {
    const a = flat();
    applyCommand(a, forest());
    const moved = a.objects[3].id;
    move(a, moved, 20, 30);
    const n = a.objects.length;
    const r = applyCommand(
        a,
        forest({
            id: 1,
            anchors: [
                { x: 5, y: 32 },
                { x: 35, y: 32 },
            ],
        }),
    );
    assert.equal(r.removed.length, n - 1, 'every tree but the moved one taken away');
    assert.ok(!r.removed.some(o => o.id === moved));
    const still = a.objects.find(o => o.id === moved);
    assert.deepEqual([still.x, still.y], [20, 30]);
    const fresh = a.objects.filter(o => o.id !== moved);
    assert.ok(
        fresh.every(o => o.y > 27 && Math.hypot(o.x - 20, o.y - 30) >= 1),
        'new trees half a cell from it at least',
    );
    assert.ok(!a.curves[0].trees.some(t => t[0] === moved), 'not the forest’s any more');
    // A tree whose model was changed by hand stays too.
    const other = a.curves[0].trees[0][0];
    applyCommand(a, { type: 'set', changes: [{ path: ['objects', { id: other }, 'model'], value: 'birch' }] });
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.deepEqual(a.objects.map(o => o.id).sort(), [moved, other].sort());
    assert.equal(a.curves.length, 0);
});

test('undo and redo take a forest edge back and bring it again; undoing its removal brings its trees back, still its own', () => {
    const a = flat(),
        was = state(a);
    applyCommand(a, forest());
    const drawn = state(a);
    applyCommand(a, { type: 'undo' });
    assert.equal(state(a), was);
    assert.equal(a.objects.length, 0);
    applyCommand(a, { type: 'redo' });
    assert.equal(state(a), drawn);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.objects.length, 0);
    applyCommand(a, { type: 'undo' });
    assert.equal(state(a), drawn);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.objects.length, 0, 'still its own after undo');
});

test('trees stay out of water and clear of other objects', () => {
    const a = flat();
    a.objects.push({ id: 99, model: 'rock', x: 20, y: 20, z: 5, bearing: 0, scale: 1, solid: true, baked: true });
    a.nextObjectId = 100;
    // A pond under the east half: the ground down to 3 there, water at 4.
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) if (i * 0.625 > 25 && i * 0.625 < 35) a.heights[j * a.nx + i] = 3;
    a.water.push({ i: 48, j: 32, level: 4, id: a.newWaterId() });
    a.floodWater();
    applyCommand(a, forest({ density: 1 }));
    const trees = a.objects.filter(o => o.id !== 99);
    assert.ok(trees.length > 20);
    assert.ok(
        trees.every(o => !(o.x > 25.4 && o.x < 34.6)),
        'none in the water',
    );
    assert.ok(
        trees.every(o => Math.hypot(o.x - 20, o.y - 20) >= 1),
        'clear of the rock',
    );
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.deepEqual(ids(a), [99], 'the rock was never the forest’s');
});

test('a forest edge plants round the middle of an import’s tile, whose fixed part spans it', () => {
    const plain = flat(),
        tiled = flat();
    for (const [x, y] of [
        [0, 0],
        [1, 1],
        [2, 1],
        [1, 2],
        [2, 2],
    ])
        tiled.objects.push({ id: tiled.nextObjectId++, model: `@import:center:0${x}0${y}`, x: x * 10 + 5, y: y * 10 + 5, z: 5 });
    applyCommand(plain, forest({ density: 1 }));
    applyCommand(tiled, forest({ density: 1 }));
    assert.equal(tiled.objects.length - 5, plain.objects.length);
});

test('a forest edge that can’t be made is refused and changes nothing', () => {
    const a = flat(),
        was = state(a);
    for (const [bad, why] of [
        [{ spacing: 0.5 }, /0.625 to 20 m/],
        [{ spacing: 25 }, /0.625 to 20 m/],
        [{ density: 1.5 }, /density/],
        [{ seed: 1.5 }, /seed/],
        [{ models: [] }, /model/],
        [{ width: 0 }, /wide/],
        [{ side: 'up' }, /side/],
        [
            {
                closed: true,
                anchors: [
                    { x: 1, y: 1 },
                    { x: 9, y: 9 },
                ],
            },
            /3 anchors/,
        ],
        [{ id: 4 }, /no forest edge 4/],
        [
            {
                anchors: [
                    { x: 5, y: 20 },
                    { x: 20, y: 20, section: { width: 12 } },
                    { x: 35, y: 20 },
                ],
            },
            /a forest edge has no sections/,
        ],
        [
            {
                spacing: 0.625,
                density: 1,
                width: 100,
                anchors: [
                    { x: 0, y: 20 },
                    { x: 40, y: 20 },
                ],
            },
            new RegExp(`${FOREST_TREES_MAX}`),
        ],
    ])
        assert.throws(() => applyCommand(a, forest(bad)), why, JSON.stringify(bad));
    assert.equal(state(a), was);
});

test('a forest edge saves, opens, and still owns its trees; on a canvas too', () => {
    const a = flat();
    applyCommand(a, forest());
    const f = a.curves[0];
    assert.equal(validForest(f), true);
    assert.equal(validForest({ ...f, anchors: [f.anchors[0], { x: 20, y: 20, section: {} }, f.anchors[1]] }), false, 'not with a section');
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(back.curves, a.curves);
    applyCommand(back, { type: 'curveRemove', id: 1 });
    assert.equal(back.objects.length, 0, 'opened again, its trees are its own');
    const c = CanvasArea.fromArea(a, 'focv', 6);
    assert.equal(c.curves[0].trees[0][1], a.curves[0].trees[0][1] + 60, 'its trees moved with the objects');
    const reopened = CanvasArea.fromHeader({ header: JSON.parse(JSON.stringify(c.header())), version: 'v', blocks: {} }, {});
    assert.deepEqual(reopened.curves, c.curves);
    applyCommand(c, { type: 'curveRemove', id: 1 });
    assert.equal(c.objects.length, 0, 'removed on the canvas');
});
