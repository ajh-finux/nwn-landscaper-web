// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Ground cover painted with the Paint panel: each kind, its plants drawn, undone, redone, taken off and read back.
// Usage: node tests/browser/cover.js [folder for the pictures]

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openEditor } from './driver.js';

const out = process.argv[2],
    ed = await openEditor(),
    // (the brush stamps once a frame: the pointer rests between moves, as a hand's does)
    brush = async y => {
        const m = ed.page.mouse,
            at = [];
        for (let x = 8; x <= 32; x += 3) at.push(await ed.screenPoint(x, y));
        await m.move(at[0].x, at[0].y);
        await m.down();
        for (const p of at) {
            await m.move(p.x, p.y);
            await ed.settle(2);
        }
        await m.up();
        await ed.settle(2);
    },
    look = () =>
        ed.eval(() => {
            const a = window.landscaper.area(),
                c = a.cover,
                kinds = {};
            for (const v of c ?? []) if (v) kinds[v >> 5] = (kinds[v >> 5] ?? 0) + 1;
            return { kinds, painted: a.palette.length };
        }),
    plants = () =>
        ed.eval(() => {
            let n = 0;
            window.landscaper.view.scene.traverse(o => {
                if (o.isMesh && o.visible && o.parent?.name === 'cover') n += o.geometry.attributes.position.count / 3;
            });
            return n;
        }),
    grown = async test => {
        for (let k = 0, last = -1; k < 100; k++) {
            await ed.settle(3);
            const n = await plants();
            if (n === last && test(n)) return n;
            last = n;
        }
        throw new Error(`the plants never came right (${await plants()} triangles)`);
    },
    picture = (name, opts) => (out ? ed.screenshot(join(out, `cover-${name}.png`), opts) : null);

try {
    await ed.newArea('cover', { tiles: 4 });
    await ed.tool('paint');
    await ed.frameOn(20, 20, 34);
    assert.equal(await ed.eval(() => document.getElementById('coverAmountRow').hidden), true);
    await ed.setInput('#coverOnly', true);
    let y = 6;
    for (const kind of ['pebbles', 'grass', 'weeds', 'flowers', 'mixed']) {
        await ed.clickElement(`#coverKinds [data-cover="${kind}"]`);
        await brush(y);
        y += 7;
    }
    let r = await look();
    assert.deepEqual(Object.keys(r.kinds), ['1', '2', '3', '4', '5']);
    const all = await grown(n => n > 0);
    await picture('panel');
    if (out)
        for (const [name, y] of [
            ['pebbles', 6],
            ['grass', 13],
            ['weeds', 20],
            ['flowers', 27],
            ['mixed', 34],
        ]) {
            await ed.frameOn(20, y, 5);
            await grown(n => n > 0);
            await picture(name, { view: true });
        }

    await ed.press('Control+z');
    assert.deepEqual(Object.keys((await look()).kinds), ['1', '2', '3', '4']);
    await grown(n => n > 0 && n < all);
    await ed.press('Control+y');
    assert.deepEqual((await look()).kinds, r.kinds);
    assert.equal(await grown(n => n > 0), all);

    // Taken off with None; the rest is what the engine keeps.
    await ed.frameOn(20, 20, 34);
    await ed.clickElement('#coverKinds [data-cover="none"]');
    await brush(13);
    r = await look();
    assert.equal(
        await ed.eval(() => {
            const a = window.landscaper.area(),
                { i, j } = a.sampleAt(20, 13);
            return a.cover[j * a.nx + i];
        }),
        0,
    );
    const left = await grown(n => n > 0 && n < all);
    await ed.saved();
    await ed.reload();
    assert.deepEqual((await look()).kinds, r.kinds);
    await ed.frameOn(20, 20, 34);
    assert.equal(await grown(n => n > 0), left);
    process.stdout.write(`cover: ok, ${all} triangles\n`);
} finally {
    await ed.close();
}
