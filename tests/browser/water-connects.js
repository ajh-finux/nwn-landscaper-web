// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Water connects in a real browser, drawn with Draw > Stream: a stream run off the west edge (its bed and water on into the
// band), a stream into a lake at the lake's level (one surface), one higher into it (a sill, then a fall), and a side
// stream into the first at its level; each checked in the area's data and screenshotted, then undone (the area exactly as
// before it, band included) and redone. Run: node tests/browser/water-connects.js [OUT]. Exit 1 on a failure. Prints the saved
// area's file, kept for an export, as `area: PATH`.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: true } });
/** The area as saved, band included, but for the next curve id (an undone curve's isn't given again): a digest. */
const state = () =>
    ed.eval(() => {
        const o = window.landscaper.area().toJSON();
        delete o.nextCurveId;
        const s = JSON.stringify(o);
        let h = 2166136261;
        for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619);
        return `${s.length}:${h >>> 0}`;
    });
/** The water at area point (x, y), past the edge the band's. */
const water = (x, y) =>
    ed.eval(
        ([x, y]) => {
            const a = window.landscaper.area(),
                b = a.band,
                i = Math.round(x / 0.625),
                j = Math.round(y / 0.625);
            const l = i < 0 || j < 0 || i >= a.nx || j >= a.ny ? b.waterLevel[(j + b.n) * b.nx + i + b.n] : a.waterLevel[j * a.nx + i];
            return Number.isNaN(l) ? null : l;
        },
        [x, y],
    );
const streams = () => ed.eval(() => window.landscaper.area().curves.filter(c => c.featureKind === 'stream').length);

/** Draws a wet stream through `points` with Draw > Stream, its bed `depth` below the lowest ground along it and its water
 *  `water` deep in it (on the 5 m ground, 1 and 0.5: water at 4.5 m), then checks undo gives back exactly what was and redo the
 *  stream. Returns the stream's record. */
async function stream(points, what, { depth = 1, water = 0.5 } = {}) {
    const before = await state(),
        n = await streams();
    await ed.frameAll({ top: true });
    await ed.clickElement('#drawStream');
    await ed.setInput('#drawWidth', 3);
    await ed.setInput('#drawDepth', depth);
    await ed.setInput('#drawWet', true);
    await ed.setInput('#drawWaterDepth', water);
    for (const [x, y] of points) await ed.clickGround(x, y);
    await ed.press('Enter');
    await ed.waitFor(m => window.landscaper.area().curves.filter(c => c.featureKind === 'stream').length === m, {
        arg: n + 1,
        what,
    });
    await ed.drawn();
    const after = await state();
    await ed.press('Control+z');
    await ed.waitFor(m => window.landscaper.area().curves.filter(c => c.featureKind === 'stream').length === m, {
        arg: n,
        what: `${what} undone`,
    });
    assert.equal(await state(), before, `${what}: undo gives back exactly what was`);
    await ed.press('Control+y');
    await ed.waitFor(m => window.landscaper.area().curves.filter(c => c.featureKind === 'stream').length === m, {
        arg: n + 1,
        what: `${what} redone`,
    });
    assert.equal(await state(), after, `${what}: redo gives it back`);
    await ed.drawn();
    return ed.eval(() => window.landscaper.area().curves.at(-1));
}

try {
    await ed.newArea('joins', { tiles: 6 });
    await ed.frameAll({ top: true });
    await ed.tool('draw');

    // A lake at 4.5 m, x 36 to 56, y 20 to 44 (on 5 m ground).
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        anchors: [
            { x: 36, y: 20 },
            { x: 56, y: 20 },
            { x: 56, y: 44 },
            { x: 36, y: 44 },
        ],
        depth: 3,
        bank: 4,
        level: 4.5,
    });
    await ed.screenshot(join(out, 'joins-0-lake.png'), { view: true });

    // 1. Off the west edge: its bed and water run on into the band.
    const edge = await stream(
        [
            [20, 52],
            [0.3, 52],
        ],
        'the stream off the edge',
    );
    assert.ok(edge.bandHeights, 'its bed runs on into the band');
    assert.equal(await water(10, 52), 4.5);
    assert.equal(await water(-3, 52), 4.5, 'its water past the edge');
    await ed.frameOn(8, 52, 30);
    await ed.screenshot(join(out, 'joins-1-edge.png'), { view: true });

    // 2. Into the lake at its level: one surface, no step.
    const into = await stream(
        [
            [8, 32],
            [40, 32],
        ],
        'the stream into the lake',
    );
    assert.ok(!into.mouths, 'no step');
    for (const x of [10, 30, 36, 40]) assert.equal(await water(x, 32), 4.5, `one surface at ${x}`);
    await ed.frameOn(32, 32, 30);
    await ed.screenshot(join(out, 'joins-2-into-lake.png'), { view: true });

    // 3. A side stream into it at its level.
    const side = await stream(
        [
            [20, 10],
            [20, 32],
        ],
        'the side stream',
    );
    assert.ok(!side.mouths);
    for (const y of [12, 20, 30]) assert.equal(await water(20, y), 4.5, `the side stream's water at ${y}`);
    await ed.frameOn(20, 24, 30);
    await ed.screenshot(join(out, 'joins-3-tributary.png'), { view: true });

    // 4. Into the lake from the south, higher, cut into a hill (its water from the lowest of the hill's ground beside the lake): it steps down at its mouth, over a sill, as a fall.
    for (let n = 0; n < 3; n++)
        await ed.apply({
            type: 'stroke',
            tool: 'raise',
            radius: 10,
            strength: 6,
            points: [50, 54, 58].map(y => ({ x: 46, y, dt: 3 })),
        });
    const high = await stream(
        [
            [46, 56],
            [46, 40],
        ],
        'the stream stepping down into the lake',
        { depth: 1, water: 1 },
    );
    assert.ok(high.mouths?.length, `a mouth: ${JSON.stringify(high.mouths)}`);
    const falls = await ed.eval(async () => {
        const { fallColumns } = await import('/js/falls.js');
        return fallColumns(window.landscaper.area()).filter(c => Math.abs(c.start[0] - 46) < 3 && c.wet).length;
    });
    assert.ok(falls > 0, 'a fall into the lake');
    await ed.frameOn(46, 46, 26);
    await ed.screenshot(join(out, 'joins-4-fall.png'), { view: true });
    await ed.frameAll({ top: false });
    await ed.screenshot(join(out, 'joins-5-whole.png'), { view: true });

    await ed.saved();
    console.log(`area: ${join(ed.engine.data, 'areas', 'joins.json')}`);
    console.log(`ok: streams off the edge, into a lake, as a side stream and stepping down, each undone and redone; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
