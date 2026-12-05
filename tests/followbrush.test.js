// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Objects follow the ground a brush or another height edit moves (commands.js grounded, footing.js followFrom): raise, lower,
// smooth, flatten, a ramp, a room, a heightmap move an object standing on the ground with it, one above it stays; a stroke
// applied point by point comes out as the whole stroke applied at once; undo and redo put them back; a forest's trees stay its
// own (issue 257 of the engine's repository).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, toBase64 } = await import('../js/area.js');
const { applyCommand, startCommand, extendStroke, endCommand } = await import('../js/commands.js');

const fresh = () => {
    const a = Area.create('fb', 4, 'flat', 5);
    a.created = 'test';
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const state = a => JSON.stringify(a.toJSON());
const put = (a, id, x, y, z) => {
    applyCommand(a, {
        type: 'add',
        list: 'objects',
        values: [{ id, model: 'rock', appearance: 1, x, y, z, bearing: 0, scale: 1, solid: false, baked: true }],
    });
};
const zOf = (a, id) => a.objects.find(o => o.id === id).z;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1.5e-3, `${msg}: ${a} against ${b}`);
/** A sculpting stroke of `n` points at (x, y). */
const stroke = (tool, x, y, n = 20, more = {}) => ({
    type: 'stroke',
    tool,
    radius: 5,
    strength: 1,
    points: Array.from({ length: n }, (_, k) => ({ x: x + (k % 3) * 0.3, y, dt: 0.05 })),
    ...more,
});

test('raising the ground under an object standing on it lifts it; one above the ground keeps its gap, one away stays; undo, redo', () => {
    const a = fresh();
    put(a, 1, 20, 20, 5);
    put(a, 2, 21, 20, 9); // (hung 4 m above the ground)
    put(a, 3, 35, 35, 5);
    const was = state(a),
        g2 = a.groundAt(21, 20);
    const r = applyCommand(a, stroke('raise', 20, 20));
    const g = a.groundAt(20, 20),
        d2 = a.groundAt(21, 20) - g2;
    assert.ok(g > 6, `the ground rose: ${g}`);
    assert.ok(d2 > 0, `the ground rose under the hung one: ${d2}`);
    near(zOf(a, 1), g, 'on the raised ground');
    near(zOf(a, 2), 9 + d2, 'above the ground: keeps its gap');
    assert.equal(zOf(a, 3), 5, 'away from the brush: stays');
    assert.deepEqual(
        r.objects.map(o => o.id),
        [1, 2],
    );
    const raised = state(a);
    applyCommand(a, { type: 'undo' });
    assert.equal(state(a), was, 'undo puts it back');
    applyCommand(a, { type: 'redo' });
    assert.equal(state(a), raised, 'redo lifts it again');
});

test('lowering, smoothing and flattening move it too; one sunk into the ground keeps its depth', () => {
    const a = fresh();
    put(a, 1, 20, 20, 5);
    put(a, 2, 22, 20, 4.5); // (half a metre into the ground)
    applyCommand(a, stroke('lower', 21, 20));
    const g1 = a.groundAt(20, 20),
        g2 = a.groundAt(22, 20);
    assert.ok(g1 < 4, `the ground sank: ${g1}`);
    near(zOf(a, 1), g1, 'down with it');
    near(zOf(a, 2), g2 - 0.5, 'still half a metre in');
    applyCommand(a, stroke('smooth', 21, 20, 40));
    near(zOf(a, 1), a.groundAt(20, 20), 'smoothed');
    applyCommand(a, stroke('flatten', 21, 20, 40, { flattenTo: 7 }));
    near(zOf(a, 1), a.groundAt(20, 20), 'flattened');
});

test('a stroke applied point by point, as the brush draws it, leaves the objects as the whole stroke applied at once', () => {
    const cmd = stroke('raise', 20, 20, 60);
    const a = fresh(),
        b = fresh();
    for (const x of [a, b]) {
        put(x, 1, 20, 20, 5);
        put(x, 2, 19.3, 21.1, 4.9871);
    }
    applyCommand(a, cmd);
    const run = startCommand(b, { ...cmd, points: [] });
    for (const p of cmd.points) {
        const r = extendStroke(b, run, [p]);
        assert.ok(r.objects?.length, 'each point moves them');
    }
    endCommand(b, run);
    assert.equal(state(b), state(a));
    // (from where they stood when it began, rounded once: no point's rounding adds up)
    near(zOf(b, 2) - b.groundAt(19.3, 21.1), 4.9871 - 5, 'its depth kept to the millimetre');
});

test('a ramp and a heightmap move the objects standing on the ground they change', () => {
    const a = fresh();
    put(a, 1, 20, 20, 5);
    const h = new Float32Array(a.heights.length).fill(8);
    const r = applyCommand(a, { type: 'heights', heights: toBase64(new Uint8Array(h.buffer)) });
    assert.equal(zOf(a, 1), 8);
    assert.equal(r.objects.length, 1);
    applyCommand(a, { type: 'undo' });
    assert.equal(zOf(a, 1), 5);

    const b = fresh();
    put(b, 1, 20, 20, 5);
    applyCommand(b, { type: 'ramp', from: { x: 15, y: 20 }, to: { x: 25, y: 20 }, rise: 3, keepWalkable: false, width: 4 });
    const g = b.groundAt(20, 20);
    assert.ok(Math.abs(g - 5) > 0.1, `the ramp changed the ground: ${g}`);
    near(zOf(b, 1), g, 'on the ramp');
});

test("a brush under a forest edge's trees moves them, and they stay the forest's", () => {
    const a = fresh();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'forest-edge',
        anchors: [
            { x: 15, y: 20 },
            { x: 25, y: 20 },
        ],
        side: 'both',
        width: 3,
        spacing: 2,
        density: 1,
        seed: 3,
        models: [{ model: 'oak', appearance: 11, base: null, share: 1 }],
        min: 1,
        max: 1,
    });
    const n = a.objects.length;
    assert.ok(n > 4);
    applyCommand(a, stroke('raise', 20, 20, 30, { radius: 12 }));
    assert.ok(
        a.objects.every(o => o.z > 5 && Math.abs(o.z - a.groundAt(o.x, o.y)) <= 1.5e-3),
        'every tree on the raised ground',
    );
    assert.equal(applyCommand(a, { type: 'curveRemove', id: 1 }).removed.length, n, "removing it takes them all: they're its own");
});

test('past the edge, on the band, an object follows the brush too', () => {
    const a = fresh();
    assert.ok(a.band, 'the area has a band');
    put(a, 1, -2, 20, a.groundAt(-2, 20));
    applyCommand(a, stroke('raise', 0.5, 20, 30));
    near(zOf(a, 1), a.groundAt(-2, 20), 'on the raised band');
    assert.ok(zOf(a, 1) > 5.5);
});
