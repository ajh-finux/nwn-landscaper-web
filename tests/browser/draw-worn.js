// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall's Wear and Moss: a wall drawn, both set in the panel, each one undo step, and kept through a reload. Pictures of both
// styles from new to old are left in OUT, and the area file (worn.json) for an export. Run: node tests/browser/draw-worn.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const walls = () => L(() => window.landscaper.area().walls.map(w => ({ ...w })));
const click = async (x, y) => {
    const p = await ed.screenPoint(x, y);
    await ed.page.mouse.click(p.x, p.y);
};
/** Waits until the view shows every wall as it is now. */
const shown = () =>
    ed.waitFor(
        () => {
            const v = window.landscaper.view,
                n = window.landscaper.area().walls.length;
            return (v.wallGroup?.children.length ?? 0) === n && v.wallModels.size === n;
        },
        { what: 'the walls in view', timeout: 90000 },
    );
const look = async (name, from, at) => {
    await L(
        ([f, t]) => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            v.controls.target.set(t[0], t[2], sy - t[1]);
            v.camera.position.set(f[0], f[2], sy - f[1]);
            v.controls.update();
        },
        [from, at],
    );
    await ed.settle(20);
    await ed.screenshot(join(out, `${name}.png`));
};
try {
    await ed.newArea('worn', { tiles: 6 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    await ed.frameAll({ top: true });
    await ed.press('g');
    await ed.page.click('#drawWall');
    await click(8, 50);
    await click(24, 50);
    await ed.press('Enter');
    const [plain] = await walls();
    assert.deepEqual([plain.wear, plain.moss], [undefined, undefined]);
    await shown();
    const triangles = () =>
        L(() => window.landscaper.view.wallGroup.children[0].children.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0));
    const mossy = () => L(() => window.landscaper.view.wallGroup.children[0].children.some(m => m.geometry.attributes.aMoss));
    const whole = await triangles();
    assert.equal(await mossy(), false);
    const set = async (id, v) => {
        await ed.page.fill(id, String(v));
        await ed.page.press(id, 'Tab');
    };
    await set('#drawWallMoss', 60);
    assert.equal((await walls())[0].moss, 0.6);
    await shown();
    assert.equal(await mossy(), true);
    assert.equal(await triangles(), whole, 'moss adds no triangles');
    await set('#drawWallWear', 80);
    assert.equal((await walls())[0].wear, 0.8);
    await shown();
    assert.notEqual(await triangles(), whole);
    await ed.screenshot(join(out, 'worn-panel.png'));
    await ed.press('Escape');
    await ed.press('Control+z');
    assert.equal((await walls())[0].wear, undefined, 'one step each');
    await ed.press('Control+z');
    assert.deepEqual(await walls(), [plain]);
    // From new to old, both styles.
    const wall = (points, more) =>
        L(cmd => window.landscaper.apply(cmd), {
            type: 'wall',
            wall: { points, height: 1.2, seed: 1, ...more },
        });
    const g = await L(() => window.landscaper.area().heightAt(12, 12));
    const levels = [
        [0.3, 0.3],
        [0.6, 0.6],
        [1, 1],
        [0, 1],
        [1, 0],
    ];
    for (const [i, style] of ['coursed', 'rough'].entries())
        for (const [k, [wear, moss]] of levels.entries())
            await wall(
                [
                    [6 + 28 * i, 6 + 8 * k],
                    [18 + 28 * i, 6 + 8 * k],
                ],
                { style, wear, moss, seed: 1 + k },
            );
    await shown();
    for (const [i, style] of ['coursed', 'rough'].entries())
        for (const [k, [wear, moss]] of levels.entries())
            await look(`${style}-w${wear * 100}-m${moss * 100}`, [10 + 28 * i, 3 + 8 * k, g + 1.8], [12 + 28 * i, 6 + 8 * k, g + 0.6]);
    writeFileSync(join(out, 'worn.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    const all = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), all);
    await shown();
    console.log(`Draw > Wall's wear and moss: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'worn-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
