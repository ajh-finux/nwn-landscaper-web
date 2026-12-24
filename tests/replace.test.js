// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Replace… (rules.js `replace`, an edit by rule): every sample holding the picked texture repainted with one texture or
// a mix, over the area or inside an outline, its share of a blended sample handed over and its edge faded over the ground
// beside it; one undo step, the same each time.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, SPACING } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { blendValue, secondOf, weightOf, pinned } = await import('../js/blend.js');

const json = a => JSON.stringify(a.toJSON());
const square = (x0, y0, x1, y1) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
];
/** A flat 4 tile area whose west half (x < 20) is dirt, painted hard, the rest the area's own ground. */
function halves() {
    const a = Area.create('rep', 4, 'flat', 5);
    applyCommand(a, { type: 'shapePaint', points: square(-1, -1, 20, 41), texture: 'dirt', fade: 0 });
    return a;
}
const k = (a, x, y) => Math.round(y / SPACING) * a.nx + Math.round(x / SPACING);
const id = (a, x, y) => a.palette[a.materials[k(a, x, y)]];

test('replace repaints every sample of the picked texture and leaves the rest, one undo step', () => {
    const a = halves(),
        ground = id(a, 30, 20);
    const before = json(a);
    const steps = a.undoStack.length;
    const r = applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 0 });
    assert.ok(r.rect);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) assert.notEqual(a.palette[a.materials[j * a.nx + i]], 'dirt', `dirt left at ${i}, ${j}`);
    assert.equal(id(a, 10, 20), 'sand');
    assert.equal(id(a, 30, 20), ground, 'other ground is kept');
    assert.equal(a.blend[k(a, 30, 20)], 0);
    assert.equal(a.undoStack.length, steps + 1);
    const b = halves();
    applyCommand(b, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 0 });
    assert.deepEqual([b.materials, b.blend, b.palette], [a.materials, a.blend, a.palette], 'the same each time');
    a.undo();
    assert.equal(json(a), before, 'undone in one step');
});

test("a blended sample hands over the picked texture's share and keeps the other", () => {
    const a = halves();
    const grass = a.materials[k(a, 30, 20)],
        dirt = a.palette.indexOf('dirt');
    const s1 = k(a, 30, 30),
        s2 = k(a, 10, 30),
        s3 = k(a, 10, 10);
    a.blend[s1] = blendValue(dirt, 100); // grass, with dirt as its second
    a.blend[s2] = blendValue(grass, 60); // dirt, with grass as its second
    a.blend[s3] = pinned(dirt); // a soft brush's core
    applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 0 });
    const sand = a.palette.indexOf('sand');
    assert.equal(a.materials[s1], grass);
    assert.equal(secondOf(a.blend[s1]), sand);
    assert.ok(Math.abs(weightOf(a.blend[s1]) - 100) <= 1, 'the same share');
    assert.equal(a.materials[s2], sand);
    assert.equal(secondOf(a.blend[s2]), grass);
    assert.ok(Math.abs(weightOf(a.blend[s2]) - 60) <= 1);
    assert.equal(a.blend[s3], pinned(sand), 'pinned stays pinned');
});

test('a soft edge fades the new paint out over the ground beside it, as far as it says', () => {
    const a = halves();
    const ground = a.materials[k(a, 30, 20)];
    applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 3 });
    const sand = a.palette.indexOf('sand');
    const shareOfSand = (x, y) => {
        const s = k(a, x, y),
            v = a.blend[s];
        if (a.materials[s] === sand) return weightOf(v) && secondOf(v) !== sand ? 1 - weightOf(v) / 255 : 1;
        return secondOf(v) === sand ? weightOf(v) / 255 : 0;
    };
    assert.equal(shareOfSand(10, 20), 1);
    const near = shareOfSand(21, 20),
        mid = shareOfSand(22, 20);
    assert.ok(near > mid && mid > 0, `fades out: ${near} then ${mid}`);
    assert.equal(shareOfSand(24, 20), 0, 'none past the fade');
    assert.equal(a.materials[k(a, 30, 20)], ground);
});

test('an outline keeps the replace inside it', () => {
    const a = halves();
    applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 0, shape: square(0, 0, 10, 10) });
    assert.equal(id(a, 5, 5), 'sand');
    assert.equal(id(a, 15, 15), 'dirt', 'outside the outline');
    assert.equal(id(a, 5, 30), 'dirt');
});

test('a mix replaces with its textures in patches and leaves none of the old', () => {
    const a = halves();
    const mix = {
        textures: [
            { id: 'sand', weight: 1 },
            { id: 'rock', weight: 1 },
        ],
        patch: 3,
        soft: true,
        seed: 4,
    };
    applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', mix, fade: 0 });
    const seen = new Set();
    const dirt = a.palette.indexOf('dirt');
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < Math.floor(19 / SPACING); i++) {
            const s = j * a.nx + i;
            assert.notEqual(a.materials[s], dirt);
            assert.ok(!(weightOf(a.blend[s]) && secondOf(a.blend[s]) === dirt), 'no dirt as a second');
            seen.add(a.palette[a.materials[s]]);
        }
    assert.deepEqual([...seen].sort(), ['rock', 'sand']);
});

test('replace refuses what it cannot do, and finds nothing where the texture is not', () => {
    const a = halves();
    assert.throws(() => applyCommand(a, { type: 'rule', action: 'replace', texture: 'sand' }), /from/);
    assert.throws(() => applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt' }), /texture or a mix/);
    assert.throws(() => applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 99 }), /fade/);
    assert.throws(
        () => applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', shape: [{ x: 1, y: 1 }] }),
        /shape/,
    );
    const r = applyCommand(a, { type: 'rule', action: 'replace', from: 'snow', texture: 'sand' });
    assert.equal(r.rect, null);
});

test('with no outline the band past the edge is replaced too, and undo takes it back', () => {
    const a = halves();
    assert.ok(a.band, 'a surface area has a band');
    // (the fill reached past the west edge, so the band there is dirt too)
    const b = a.band,
        west = (Math.round(20 / SPACING) + b.n) * b.nx + b.n - 1;
    const dirt = a.palette.indexOf('dirt');
    assert.equal(b.materials[west], dirt);
    const before = b.materials.slice();
    const r = applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 0 });
    assert.equal(r.band, true);
    assert.equal(b.materials[west], a.palette.indexOf('sand'));
    assert.ok(!b.materials.includes(dirt), 'no dirt left in the band');
    a.undo();
    assert.deepEqual(a.band.materials, before, 'undone with the area');
    // (as the MCP tool sends it)
    applyCommand(a, { type: 'rule', action: 'replace', where: {}, from: 'dirt', texture: 'sand', fade: 0 });
    assert.ok(!a.band.materials.includes(dirt), 'no conditions are none');
});

test("an outline's edge fades in over the soft edge too", () => {
    const a = halves();
    applyCommand(a, { type: 'rule', action: 'replace', from: 'dirt', texture: 'sand', fade: 3, shape: square(0, 0, 15, 40) });
    const sand = a.palette.indexOf('sand');
    const sandShare = (x, y) => {
        const s = k(a, x, y),
            v = a.blend[s];
        if (a.materials[s] === sand) return weightOf(v) && secondOf(v) !== sand ? 1 - weightOf(v) / 255 : 1;
        return secondOf(v) === sand ? weightOf(v) / 255 : 0;
    };
    assert.equal(sandShare(5, 20), 1, 'well inside');
    const rim = sandShare(14.4, 20);
    assert.ok(rim > 0 && rim < 0.5, `fades in at the outline: ${rim}`);
    assert.equal(sandShare(16, 20), 0, 'outside');
});
