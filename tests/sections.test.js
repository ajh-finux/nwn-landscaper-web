// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Sections of a road or a stream (sections.js, through the `curve` command): a part with its own width (a stream's own depth
// and bank slope too), eased into from the part before; refused when wrong, changing nothing; saved, undone and replayed; and
// areas saved before sections open and change exactly as they did.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { editsFor, edit, editLog, finishEdit, replayEdits } = await import('../js/edits.js');
const { profileOf } = await import('../js/sections.js');
const { anchorsAlong } = await import('../js/roads.js');

const S = 0.625;
const json = a => JSON.stringify(a.toJSON());
const reopen = a => Area.fromJSON(JSON.parse(json(a)));
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const flat = () => {
    const a = Area.create('sc', 4, 'flat', 5);
    a.created = 'test';
    a.undoStack = [];
    return reopen(a);
};
/** A valley along y = 20 running down to the east, its sides rising 0.5 m a metre. */
const valley = () => {
    const a = Area.create('sv', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 6 - 0.05 * i * S + 0.5 * Math.abs(j * S - 20);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return reopen(a);
};
/** A road west to east along y = 20, 4 m wide, 16 m wide from x = 15 to x = 25 (`more`: the section's other values). */
const square = (more = {}, road = {}) => ({
    type: 'curve',
    featureKind: 'road',
    anchors: [
        { x: 3, y: 20 },
        { x: 15, y: 20, section: { width: 16, ...more } },
        { x: 25, y: 20, section: {} },
        { x: 37, y: 20 },
    ],
    width: 4,
    texture: 'cobble',
    ...road,
});
/** How far the paint of `tex` reaches north of y = 20 at `x`, metres. */
const reach = (a, x, tex = 'cobble') => {
    let y = 20;
    while (a.palette[a.materials[k(a, x, y + S)]] === tex) y += S;
    return y - 20;
};

test('a road widens into a section of its own and narrows back, easing between', () => {
    const a = flat();
    applyCommand(a, square({ ease: 6 }));
    // (half widths: 2 m on the road, 8 m in the square, eased over 6 m centred on each break)
    assert.ok(Math.abs(reach(a, 8) - 2) <= S, 'the road before');
    assert.ok(Math.abs(reach(a, 20) - 8) <= S, 'the square');
    assert.ok(Math.abs(reach(a, 32) - 2) <= S, 'the road after');
    // Through each ease the edge moves out (and back in) step by step, never jumping.
    let last = reach(a, 11);
    for (let x = 11 + S; x <= 19; x += S) {
        const r = reach(a, x);
        assert.ok(r >= last - 1e-9 && r - last <= 1.3, `widening at x ${x}: ${last} to ${r}`);
        last = r;
    }
    assert.ok(reach(a, 15) > 2 + S && reach(a, 15) < 8 - S, 'halfway at the break');
    // Ease 0: a step at the break.
    const b = flat();
    applyCommand(b, square({ ease: 0 }));
    assert.ok(Math.abs(reach(b, 14.4) - 2) <= S && Math.abs(reach(b, 15.6) - 8) <= S, 'a step');
});

test("a section's ease by default is as long as its width changes, 2 m at least", () => {
    const c = {
        width: 4,
        anchors: [
            { x: 0, y: 0 },
            { x: 10, y: 0, section: { width: 16 } },
            { x: 30, y: 0, section: { width: 5 } },
            { x: 40, y: 0 },
        ],
    };
    const p = profileOf(c, anchorsAlong(c.anchors));
    assert.equal(p.at(10 - 6).r, 2);
    assert.equal(p.at(10 + 6).r, 8);
    assert.ok(p.at(10).r > 2 && p.at(10).r < 8);
    assert.equal(p.at(30 + 5.5).r, 2.5);
    assert.equal(p.rMax, 8);
    assert.equal(
        profileOf(
            {
                width: 4,
                anchors: [
                    { x: 0, y: 0 },
                    { x: 9, y: 0 },
                ],
            },
            [0, 9],
        ),
        null,
        'none without sections',
    );
});

test('a levelled road with a wide section levels the wider ground there', () => {
    const a = valley();
    const was = a.heights.slice();
    const r = applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20, y: 2 },
            { x: 20, y: 12, section: { width: 14, ease: 4 } },
            { x: 20, y: 28, section: {} },
            { x: 20, y: 38 },
        ],
        width: 3,
        texture: 'cobble',
        level: true,
    });
    assert.ok(r.heights);
    // 5 m off the line: in the square levelled flat across, outside it (the road 1.5 m wide) eased only by its shoulder.
    const flatAcross = Math.abs(a.heights[k(a, 25, 18)] - a.heights[k(a, 20, 18)]);
    assert.ok(flatAcross < 0.05, `flat across the square: ${flatAcross}`);
    assert.ok(Math.abs(was[k(a, 15, 4)] - a.heights[k(a, 15, 4)]) < 1e-6, 'the narrow road leaves the ground 5 m off it');
});

test("a stream's section is its pool: wider, deeper, its own bank slope, and back to the stream past it", () => {
    const a = valley(),
        was = a.heights.slice();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 16, y: 20, section: { width: 10, depth: 1.5, bank: 0.5, ease: 4 } },
            { x: 24, y: 20, section: {} },
            { x: 35, y: 20 },
        ],
        width: 3,
        depth: 0.6,
        level: 4,
    });
    const cut = (x, y) => was[k(a, x, y)] - a.heights[k(a, x, y)];
    const c = a.curves[0];
    assert.equal(c.anchors[1].section.width, 10);
    // The pool's bed is deeper at its line and reaches 4 m out; the stream's is 1.5 m wide each side.
    assert.ok(
        a.heights[k(a, 20, 20)] < 4 - 1.5 + 1e-3 && a.heights[k(a, 20, 20)] > 4 - 1.5 - 0.05,
        `pool deep: ${a.heights[k(a, 20, 20)]}`,
    );
    assert.ok(a.heights[k(a, 9, 20)] > 4 - 0.6 - 1e-3, 'stream shallow');
    assert.ok(a.heights[k(a, 20, 24)] < 4, 'the pool bed reaches 4 m out, under the water');
    assert.ok(a.heights[k(a, 9, 24)] > 4, 'the stream bed not');
    // Its water lies over the pool's whole bed.
    const flooded = [...a.water].some(b => a.flood(b)[k(a, 20, 23.75)]);
    assert.ok(flooded, 'water in the pool');
    // A gentler bank reaches further than the stream's own at the same height above the water.
    assert.ok(cut(20, 28) > 0, "the pool's gentle bank cut back 8 m out");
    assert.ok(!(cut(9, 28) > 0), "the stream's steeper one not");
});

test('sections are refused where they are wrong, changing nothing', () => {
    const a = flat(),
        before = json(a);
    const at = (k, section, kind = 'road') => {
        const anchors = [
            { x: 3, y: 20 },
            { x: 15, y: 20 },
            { x: 37, y: 20 },
        ];
        anchors[k] = { ...anchors[k], section };
        return kind === 'road'
            ? { type: 'curve', featureKind: 'road', anchors, width: 4, texture: 'cobble' }
            : { type: 'curve', featureKind: 'stream', anchors, width: 3, depth: 1 };
    };
    assert.throws(() => applyCommand(a, at(0, { width: 8 })), /first or last/);
    assert.throws(() => applyCommand(a, at(2, { width: 8 })), /first or last/);
    assert.throws(() => applyCommand(a, at(1, { width: 40 })), /1 to 30/);
    assert.throws(() => applyCommand(a, at(1, { depth: 2 })), /no depth/);
    assert.throws(() => applyCommand(a, at(1, { ease: -1 })), /eases/);
    assert.throws(() => applyCommand(a, at(1, 'wide')), /a section is/);
    assert.throws(() => applyCommand(a, at(1, { width: 1 }, 'stream')), /1.25 to 30/);
    assert.throws(() => applyCommand(a, at(1, { bank: 9 }, 'stream')), /bank is/);
    a.undoStack.length = 0;
    assert.equal(json(a), before);
});

test('a road and a stream with sections save, open, undo and replay the same', () => {
    const a = valley();
    editsFor(a, { keepStart: true });
    edit(a, square({ ease: 4 }, { level: true, fade: 1 }));
    edit(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 28, y: 20, section: { width: 8, depth: 1.2 } },
            { x: 35, y: 20 },
        ],
        width: 3,
        depth: 0.6,
        level: 4,
        texture: 'sand',
    });
    const mid = json(a);
    // Changed: the square narrower, a section added and one taken away.
    edit(a, square({ width: 10 }, { id: 1, level: true }));
    edit(a, { type: 'undo' });
    assert.equal(json(a).replace(/"undoStack".*/, ''), mid.replace(/"undoStack".*/, ''), 'undone');
    edit(a, { type: 'redo' });
    assert.equal(a.curves.find(c => c.id === 1).anchors[1].section.width, 10);
    const back = reopen(a);
    assert.equal(json(back), json(a), 'saved and opened');
    assert.deepEqual(back.curves.find(c => c.id === 2).anchors[1].section, { width: 8, depth: 1.2 });
    finishEdit();
    assert.equal(editLog().length, 5);
    assert.deepEqual(replayEdits(), { same: true, commands: 5, differ: [], open: false });
});

test('a saved curve with a bad section is left out when the area opens', () => {
    const a = flat();
    applyCommand(a, square());
    const o = a.toJSON();
    o.curves[0].anchors[1].section = { width: 99 };
    assert.equal(Area.fromJSON(JSON.parse(JSON.stringify(o))).curves.length, 0);
});

test('an area saved before sections opens unchanged and its roads and streams change as they did', () => {
    const f = JSON.parse(readFileSync(new URL('./fixtures/sections-before.json', import.meta.url), 'utf8'));
    const a = Area.fromJSON(f.area);
    assert.equal(json(a), JSON.stringify(f.area), 'opened unchanged');
    for (const c of f.after) applyCommand(a, c);
    assert.equal(createHash('sha256').update(json(a)).digest('hex'), f.hash, 'redrawn as before');
});
