// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Objects follow the ground a Draw curve changes (commands.js stacked, footing.js followGround): a cliff, a levelled road or a
// stream drawn, reshaped or removed under an object standing on the ground moves it up or down with it, one above the ground
// keeping its gap; a forest's trees stay its own; undo and redo put them back. And messages name the curve by its kind.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');

const S = 0.625;
const fresh = make => {
    const a = Area.create('fg', 4, 'flat', 5);
    a.created = 'test';
    if (make) for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = make(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const state = a => {
    const o = a.toJSON();
    delete o.nextCurveId;
    delete o.nextObjectId;
    return JSON.stringify(o);
};
const put = (a, id, x, y, z) => {
    applyCommand(a, {
        type: 'add',
        list: 'objects',
        values: [{ id, model: 'rock', appearance: 1, x, y, z, bearing: 0, scale: 1, solid: false, baked: true }],
    });
};
const zOf = (a, id) => a.objects.find(o => o.id === id).z;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1.5e-3, `${msg}: ${a} against ${b}`);
/** A cliff along y = `y`, west to east, raising its north `width` metres by `height`, sheer and smooth. */
const cliff = (y, more = {}) => ({
    type: 'curve',
    featureKind: 'cliff',
    anchors: [
        { x: 5, y },
        { x: 35, y },
    ],
    side: 'left',
    width: 10,
    height: 3,
    falloff: 0,
    rough: 0,
    ...more,
});

test('a cliff raised under an object standing on the ground lifts it; reshaped away or removed, it comes back down; undo too', () => {
    const a = fresh();
    put(a, 1, 20, 24, 5);
    put(a, 2, 22, 24, 12); // (hung 7 m above the ground)
    put(a, 3, 20, 10, 5);
    const was = state(a),
        g2 = a.groundAt(22, 24);
    const r = applyCommand(a, cliff(20));
    const d2 = a.groundAt(22, 24) - g2;
    assert.equal(zOf(a, 1), 8, 'lifted with the ground');
    assert.ok(d2 > 0, `the ground rose under the hung one: ${d2}`);
    near(zOf(a, 2), 12 + d2, 'above the ground: keeps its gap');
    assert.equal(zOf(a, 3), 5, 'off the cliff: stays');
    assert.deepEqual(
        r.objects.map(o => o.id),
        [1, 2],
    );
    const raised = state(a);
    applyCommand(a, { type: 'undo' });
    assert.equal(state(a), was, 'undo puts it back');
    applyCommand(a, { type: 'redo' });
    assert.equal(state(a), raised);
    // Reshaped north of it: the ground under it is back, and so is it.
    applyCommand(a, cliff(30, { id: 1, width: 5 }));
    assert.equal(zOf(a, 1), 5);
    applyCommand(a, cliff(20, { id: 1 }));
    assert.equal(zOf(a, 1), 8);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(zOf(a, 1), 5, 'removed: back down');
    assert.equal(zOf(a, 2), 12);
});

test('a levelled road and a stream move the objects standing on the ground they change, and put them back when they go', () => {
    // Rough ground: a levelled road changes it.
    const a = fresh((x, y) => 5 + ((Math.round(x / S) * 7 + Math.round(y / S) * 13) % 5) * 0.2);
    const g0 = Math.round(a.groundAt(20, 20) * 1000) / 1000;
    put(a, 1, 20, 20, g0);
    const r = applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20, y: 5 },
            { x: 20, y: 35 },
        ],
        width: 4,
        texture: 'floorCobble',
        level: true,
    });
    assert.ok(r.objects?.length === 1, 'moved');
    assert.ok(Math.abs(zOf(a, 1) - a.groundAt(20, 20)) < 1e-3, `on the road: ${zOf(a, 1)}, ground ${a.groundAt(20, 20)}`);
    assert.notEqual(zOf(a, 1), g0);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.ok(Math.abs(zOf(a, 1) - g0) < 1.5e-3, 'the road gone, back on the ground');

    // A dry stream's bed cut under one.
    const b = fresh();
    put(b, 1, 20, 20, 5);
    applyCommand(b, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 35, y: 20 },
        ],
        width: 3,
        depth: 0.6,
    });
    assert.ok(zOf(b, 1) < 4.5 && Math.abs(zOf(b, 1) - b.groundAt(20, 20)) < 1e-3, `in the bed: ${zOf(b, 1)}`);
    applyCommand(b, { type: 'undo' });
    assert.equal(zOf(b, 1), 5);
});

test("a cliff under a forest edge's trees lifts them, and they stay the forest's: removing it takes them all", () => {
    const a = fresh();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'forest-edge',
        anchors: [
            { x: 8, y: 25 },
            { x: 32, y: 25 },
        ],
        side: 'both',
        width: 4,
        spacing: 2,
        density: 1,
        seed: 3,
        models: [{ model: 'oak', appearance: 11, base: null, share: 1 }],
        min: 1,
        max: 1,
    });
    const n = a.objects.length;
    assert.ok(n > 10);
    // (its ends, which ease in over twice its height, past the forest's)
    applyCommand(
        a,
        cliff(20, {
            anchors: [
                { x: -5, y: 20 },
                { x: 45, y: 20 },
            ],
        }),
    );
    assert.ok(
        a.objects.every(o => o.z === 8),
        'every tree on the raised ground',
    );
    assert.ok(
        a.curves[0].trees.every(t => t[3] === 8),
        "the forest's record follows them",
    );
    // Saved and opened, reshaped away, still its own.
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    applyCommand(b, cliff(10, { id: 2, width: 5 }));
    assert.ok(b.objects.every(o => o.z === 5));
    assert.equal(applyCommand(b, { type: 'curveRemove', id: 1 }).removed.length, n);
    assert.equal(b.objects.length, 0);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.objects.length, 0, 'on the raised ground too');
});

test('messages name a curve by its kind: a cliff a stream would run out along, a forest edge that isn’t there', () => {
    const wet = {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 8, y: 20 },
            { x: 32, y: 20 },
        ],
        width: 10,
        depth: 1.5,
        level: 4.5,
    };
    // A ditch across the stream, lowered below its water.
    const ditch = {
        type: 'curve',
        featureKind: 'cliff',
        anchors: [
            { x: 20, y: 5 },
            { x: 20, y: 35 },
        ],
        side: 'both',
        width: 3,
        height: -1,
    };
    let a = fresh();
    applyCommand(a, ditch);
    assert.throws(
        () => applyCommand(a, wet),
        /^Error: cliff 1 lies below stream 2's water where they meet, .*raise the cliff there, or move it$/,
    );
    a = fresh();
    applyCommand(a, wet);
    assert.throws(() => applyCommand(a, ditch), /^Error: the cliff lies below stream 1's water where they meet/);
    assert.throws(() => applyCommand(a, { ...ditch, featureKind: 'forest-edge', id: 9 }), /no forest edge 9/);
});
