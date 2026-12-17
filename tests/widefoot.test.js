// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A wide object (an imported tile's rock formation, metres across) follows the ground under its whole base, not its origin
// alone (footing.js followFrom, the command's `bases`): ground raised unevenly under it leaves no part of its base hanging,
// where following its origin left a gap under its edge; ground lowered under one side doesn't bury it. Its base is its
// model's outline (outlineOf), not the box round it. The editor gives the edits that move the ground the bases of the wide
// objects near them (edits.js widesFrom), a stroke those its points reach as it goes, so a replay or another editor of a live
// session moves them alike; bases another editor sends that don't hold together are left out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, toBase64 } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { edit, editLive, editsFor, editLog, widesFrom, replayEdits, finishEdit } = await import('../js/edits.js');
const { footPoints, widesOf, outlineOf } = await import('../js/footing.js');

/** A 6 by 6 m base around its origin: a formation. */
const SQUARE = [
    [-3, -3],
    [3, -3],
    [3, 3],
    [-3, 3],
];
const bases = { formation: SQUARE };
const fresh = () => {
    const a = Area.create('wf', 4, 'flat', 5);
    a.created = 'test';
    a.undoStack = [];
    a.redoStack = [];
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    applyCommand(b, {
        type: 'add',
        list: 'objects',
        values: [
            { id: 1, model: 'formation', x: 20, y: 20, z: 5, bearing: 0.4, scale: 1, solid: true, baked: true },
            { id: 2, model: 'pebble', x: 30, y: 20, z: 5, bearing: 0, scale: 1, solid: true, baked: true },
        ],
    });
    // (as the editor opens it: from its JSON)
    return Area.fromJSON(JSON.parse(JSON.stringify(b.toJSON())));
};
const put = (a, o) => applyCommand(a, { type: 'add', list: 'objects', values: [{ bearing: 0, scale: 1, solid: true, baked: true, ...o }] });
const zOf = (a, id) => a.objects.find(o => o.id === id).z;
/** A brush stroke of `tool` over (x, y), its radius 4 m (unless `more` says), 30 points. */
const brush = (tool, x, y, more = {}) => ({
    type: 'stroke',
    tool,
    radius: 4,
    strength: 1,
    points: Array.from({ length: 30 }, () => ({ x, y, dt: 0.05 })),
    ...more,
});
/** How much the ground at each of object `id`'s foot points (its base `outline`) moved since `was`, and under its origin. */
function moved(a, was, id, outline = SQUARE) {
    const o = a.objects.find(q => q.id === id);
    return {
        under: footPoints(o, outline).map(([x, y]) => a.groundAt(x, y) - was.groundAt(x, y)),
        middle: a.groundAt(o.x, o.y) - was.groundAt(o.x, o.y),
    };
}

test('ground raised unevenly under a wide object leaves none of its base hanging; followed by its origin, its edge hung', () => {
    const a = fresh(),
        was = Area.fromJSON(a.toJSON());
    applyCommand(a, brush('raise', 20, 20, { radius: 9, bases }));
    const m = moved(a, was, 1),
        rose = zOf(a, 1) - 5;
    assert.ok(m.middle > 1, `the ground rose: ${m.middle}`);
    assert.ok(rose > 1 && rose < m.middle, `it rose, by less than the ground under its middle: ${rose}`);
    assert.ok(
        m.under.every(d => rose <= d + 1e-3),
        'no part of it hangs',
    );
    // Without its base, as before: it rose with its origin, and its edge hung over the ground.
    const b = fresh();
    applyCommand(b, brush('raise', 20, 20, { radius: 9 }));
    assert.ok(Math.abs(zOf(b, 1) - 5 - m.middle) < 2e-3);
    assert.ok(Math.min(...moved(b, was, 1).under) < m.middle - 0.3, 'followed by its origin it hung');
});

test('a narrow object under the brush and a small copy of a wide model follow the ground under their origin', () => {
    const a = fresh();
    // (a copy of the formation a tenth its size: 0.4 m across, narrow)
    put(a, { id: 3, model: 'formation', x: 31, y: 21, z: 5, scale: 0.1 });
    const was = Area.fromJSON(a.toJSON());
    applyCommand(a, brush('raise', 31, 20, { bases }));
    for (const id of [2, 3]) {
        const o = a.objects.find(q => q.id === id);
        const d = a.groundAt(o.x, o.y) - was.groundAt(o.x, o.y);
        assert.ok(d > 0.5, `the ground rose under ${id}: ${d}`);
        assert.ok(Math.abs(o.z - 5 - d) < 2e-3, `${id} rose with its origin`);
    }
});

test('a brush at its edge sinks that edge in; ground lowered under one corner leaves it where it stood', () => {
    const a = fresh();
    applyCommand(a, brush('raise', 23, 20, { bases }));
    assert.ok(a.groundAt(23, 20) > 6, 'the ground rose under its east edge');
    assert.ok(Math.abs(zOf(a, 1) - 5) < 2e-3, 'its west edge is where it was: it stays');
    // A 2 m lowering at its corner, its middle's ground not moved: it doesn't sink (it sank 4 m when it followed the deepest drop).
    const c = fresh(),
        was = Area.fromJSON(c.toJSON());
    const [cx, cy] = footPoints(c.objects[0], SQUARE)[1];
    applyCommand(c, brush('lower', cx, cy, { radius: 2.5, bases }));
    const m = moved(c, was, 1);
    assert.ok(Math.min(...m.under) < -1, `the ground went down under its corner: ${Math.min(...m.under)}`);
    assert.ok(Math.abs(m.middle) < 1e-3);
    assert.equal(zOf(c, 1), 5);
    // Lowered under all of it: down with it, by as much as under its middle.
    const d = fresh(),
        dwas = Area.fromJSON(d.toJSON());
    applyCommand(d, brush('lower', 20, 20, { radius: 12, bases }));
    const dm = moved(d, dwas, 1);
    assert.ok(dm.middle < -1);
    assert.ok(Math.abs(zOf(d, 1) - 5 - Math.max(Math.min(...dm.under), dm.middle)) < 2e-3, 'down by its middle’s drop');
});

test('ground raised under one side and lowered under the other: it stays at its middle’s and never sinks past it', () => {
    const a = fresh(),
        was = Area.fromJSON(a.toJSON());
    // One edit: the ground 2 m up west of x = 20, 2 m down east of it, a slope across its middle.
    const h = Float32Array.from(a.heights);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const x = i * 0.625;
            h[j * a.nx + i] = 5 - Math.max(-2, Math.min(2, (x - 20) * 0.8));
        }
    applyCommand(a, { type: 'heights', heights: toBase64(new Uint8Array(h.buffer)), bases });
    const m = moved(a, was, 1),
        d = zOf(a, 1) - 5;
    assert.ok(Math.max(...m.under) > 1.5 && Math.min(...m.under) < -1.5, 'up on one side, down on the other');
    assert.ok(Math.abs(d - Math.max(Math.min(...m.under), Math.min(m.middle, 0))) < 2e-3, `moved by ${d}`);
    assert.ok(d >= Math.min(m.middle, 0) - 2e-3, 'never further down than under its middle');
});

test('its base is its model’s outline, not the box round it: the box’s corners, past a round rock, don’t hold it down', () => {
    // A round rock's foot: an octagon 6 m across, the ground raised most under its middle.
    const ring = Array.from({ length: 8 }, (_, k) => [
        3 * Math.cos((k * Math.PI) / 4 + Math.PI / 8),
        3 * Math.sin((k * Math.PI) / 4 + Math.PI / 8),
    ]);
    const flat = { footprint: ring.map((p, k) => [[0, 0], p, ring[(k + 1) % 8]]), positions: [], min: [0, 0, 0] };
    const outline = outlineOf(flat);
    assert.equal(outline.length, 8);
    const a = fresh();
    put(a, { id: 4, model: 'round', x: 10, y: 10, z: 5 });
    const was = Area.fromJSON(a.toJSON());
    applyCommand(a, brush('raise', 10, 10, { radius: 5, bases: { round: outline } }));
    const rose = zOf(a, 4) - 5,
        edge = Math.min(...moved(a, was, 4, outline).under),
        corner = a.groundAt(13, 13) - 5;
    assert.ok(Math.abs(rose - edge) < 2e-3, `with its own edge: ${rose} against ${edge}`);
    assert.ok(rose > corner + 0.3, `not held down to the box's corner: ${rose} against ${corner}`);
});

test('a base without width follows its line; bases that don’t hold together are left out', () => {
    const a = fresh(),
        was = Area.fromJSON(a.toJSON());
    const line = [
        [-3, 0],
        [3, 0],
    ];
    applyCommand(a, brush('raise', 20, 20, { radius: 12, strength: 3, bases: { formation: line } }));
    const m = moved(a, was, 1, line);
    assert.ok(Math.min(...m.under) > 2, 'the ground rose a lot under it');
    assert.ok(Math.abs(zOf(a, 1) - 5 - Math.min(...m.under)) < 2e-3, 'it rose with the least of it, not stuck where it was');
    // From another editor: an outline of strings, of too many points, out of reach, not a list; each left out, its objects
    // following their origin as with none.
    for (const bad of [
        { formation: [['a', 1]] },
        { formation: Array.from({ length: 40 }, (_, k) => [k / 10, 1]) },
        { formation: [[1e9, 0]] },
        { formation: 'square' },
        'bases',
        [SQUARE],
    ]) {
        const b = fresh(),
            c = fresh();
        applyCommand(b, brush('raise', 20, 20, { radius: 9, bases: bad }));
        applyCommand(c, brush('raise', 20, 20, { radius: 9 }));
        assert.equal(zOf(b, 1), zOf(c, 1), JSON.stringify(bad).slice(0, 40));
    }
});

test('the editor gives an edit the bases of the wide objects near it, a stroke those it reaches as it goes; its log replays', () => {
    const a = fresh();
    put(a, { id: 5, model: 'crag', x: 5, y: 35, z: 5 });
    editsFor(a, { keepStart: true });
    const outlines = {
        formation: SQUARE,
        crag: SQUARE,
        pebble: [
            [-0.2, -0.2],
            [0.2, -0.2],
            [0, 0.2],
        ],
    };
    widesFrom((area, box, skip) => widesOf(area, m => outlines[m] ?? null, box, skip));
    try {
        edit(a, brush('raise', 20, 20));
        edit(a, { type: 'add', list: 'objects', values: [{ id: 3, model: 'pebble', x: 35, y: 5, z: 5, bearing: 0, scale: 1 }] });
        const [raise, add] = editLog();
        assert.deepEqual(raise.bases, { formation: SQUARE }, 'the wide one near it alone, not the crag far off');
        assert.ok(!('bases' in add), 'an edit that moves no ground carries none');
        // A stroke dragged from far off over the formation: its base joins as the points reach it, and the stroke comes out as
        // the whole stroke applied at once.
        const live = editLive(a, { type: 'stroke', tool: 'raise', radius: 4, strength: 1, points: [] });
        for (let x = 2; x <= 22; x += 0.5) live.add([{ x, y: 20, dt: 0.05 }]);
        finishEdit();
        assert.deepEqual(editLog().at(-1).bases, { formation: SQUARE });
        const r = replayEdits();
        assert.equal(r.same, true, JSON.stringify(r));
        // Undo puts it back where it stood.
        const z = zOf(a, 1);
        applyCommand(a, { type: 'undo' });
        assert.notEqual(zOf(a, 1), z);
    } finally {
        widesFrom(null);
    }
});
