// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's waterfalls (waterfalls.js) through the `curve` command: the record and its lip, what the export sends, what is
// refused, undo, saving and a canvas.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { fallsForExport, lipOf, validWaterfall } = await import('../js/waterfalls.js');
const { curvesOnto } = await import('../js/roads.js');

const flat = () => {
    const a = Area.create('wf', 4, 'flat', 5);
    a.created = 'test';
    a.undoStack = [];
    a.redoStack = [];
    return a;
};
const json = a => JSON.stringify(a.toJSON());
const fall = (more = {}) => ({
    type: 'curve',
    featureKind: 'waterfall',
    anchors: [
        { x: 10, y: 20 },
        { x: 14, y: 20 },
    ],
    ...more,
});

test('a waterfall is its lip: points half a metre apart along the line, its height and sound kept as given', () => {
    const a = flat();
    const r = applyCommand(a, fall({ height: 6, sound: false }));
    assert.equal(r.curve, 1);
    const c = a.curves[0];
    assert.equal(c.featureKind, 'waterfall');
    assert.deepEqual(c.lip[0], [10, 20]);
    assert.deepEqual(c.lip.at(-1), [14, 20]);
    assert.equal(c.lip.length, 9);
    assert.equal(c.height, 6);
    assert.equal(c.sound, false);
    assert.deepEqual(fallsForExport(a), [{ height: 6, lip: c.lip, sound: false }]);
    // No heights or paint changed.
    assert.ok(a.heights.every(v => v === 5));
    // By default: to the ground, with its sound; nothing kept for either.
    applyCommand(a, fall({ id: 1 }));
    assert.equal(a.curves.length, 1);
    assert.equal(a.curves[0].height, undefined);
    assert.equal(a.curves[0].sound, undefined);
    assert.deepEqual(fallsForExport(a), [{ height: 0, lip: a.curves[0].lip, sound: true }]);
    // A curved lip follows the curve.
    const curved = lipOf([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 0 },
    ]);
    assert.ok(curved.some(([, y]) => y > 4));
});

test('a waterfall saves, opens, undoes and is removed; none exports nothing', () => {
    const a = flat();
    assert.equal(fallsForExport(a), undefined);
    applyCommand(a, fall());
    const b = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(b), json(a));
    assert.ok(validWaterfall(b.curves[0]));
    applyCommand(a, { type: 'undo' });
    assert.equal(a.curves.length, 0);
    applyCommand(a, { type: 'redo' });
    assert.equal(a.curves.length, 1);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(a.curves.length, 0);
    applyCommand(a, { type: 'undo' });
    assert.equal(a.curves.length, 1);
});

test('a waterfall is refused when wrong, changing nothing; a bad saved one is left out', () => {
    const a = flat();
    for (const [cmd, why] of [
        [fall({ height: 500 }), /drops 0/],
        [fall({ height: -1 }), /drops 0/],
        [fall({ sound: 'yes' }), /sound/],
        [fall({ anchors: [{ x: 10, y: 20 }] }), /anchors/],
        [
            fall({
                anchors: [
                    { x: 10, y: 20 },
                    { x: 90, y: 20 },
                ],
            }),
            /inside the area/,
        ],
        [
            fall({
                anchors: [
                    { x: 10, y: 20 },
                    { x: 12, y: 20, section: { width: 3 } },
                    { x: 14, y: 20 },
                ],
            }),
            /no sections/,
        ],
    ])
        assert.throws(() => applyCommand(a, cmd), why);
    assert.equal(a.curves.length, 0);
    assert.equal(a.undoStack.length, 0);
    applyCommand(a, fall());
    const saved = a.toJSON();
    saved.curves[0].lip = 'no';
    assert.equal(Area.fromJSON(JSON.parse(JSON.stringify(saved))).curves.length, 0);
});

test("a waterfall's lip moves with it onto a canvas", () => {
    const a = flat();
    applyCommand(a, fall());
    const [c] = curvesOnto(a, a.nx + 32, a.ny + 32, 16);
    assert.deepEqual(c.lip[0], [20, 30]);
    assert.deepEqual(c.anchors[0], { x: 20, y: 30 });
});
