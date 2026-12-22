// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall with the pointer on a new hilly area: a rough wall clicked along a curve, a coursed ring closed on its first point,
// each shown as the engine lays it; one moved, bent with Shift+click, changed from the panel, raised with the ground under it,
// taken away and put back. The area file is left in OUT (walls.json) for an export. Run: node tests/browser/draw-wall.js [OUT]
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
const click = async (x, y, shift) => {
    const p = await ed.screenPoint(x, y);
    if (shift) await ed.page.keyboard.down('Shift');
    await ed.page.mouse.click(p.x, p.y);
    if (shift) await ed.page.keyboard.up('Shift');
};
const drag = async (from, to) => {
    const [a, b] = [await ed.screenPoint(...from), await ed.screenPoint(...to)];
    await ed.page.mouse.move(a.x, a.y);
    await ed.page.mouse.down();
    await ed.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await ed.page.mouse.move(b.x, b.y, { steps: 4 });
    await ed.page.mouse.up();
};
/** Waits until the view shows `n` walls, every one as it is now. */
const shown = n =>
    ed.waitFor(
        n => {
            const v = window.landscaper.view;
            return (v.wallGroup?.children.length ?? 0) === n && v.wallModels.size === n;
        },
        { arg: n, what: `${n} walls in view`, timeout: 60000 },
    );
/** The top of wall `id`'s model (m). */
const top = id =>
    L(id => {
        const g = window.landscaper.view.wallGroup.children.find(c => c.userData.wall === id);
        for (const m of g.children) m.geometry.computeBoundingBox();
        return Math.max(...g.children.map(m => m.geometry.boundingBox.max.y));
    }, id);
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
    await ed.newArea('walls', { tiles: 4 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    const g = await L(() => window.landscaper.area().heightAt(20, 20));
    await ed.frameAll();
    await ed.press('g');
    await ed.page.click('#drawWall');
    await ed.page.selectOption('#drawWallStyle', 'rough');
    for (const p of [
        [6, 8],
        [16, 11],
        [34, 8],
    ])
        await click(...p);
    await ed.press('Enter');
    let [w] = await walls();
    assert.equal(w.style, 'rough');
    assert.equal(w.points.length, 3);
    await shown(1);
    await look('wall-rough', [18, -2, g + 7], [18, 11, g]);
    await ed.frameAll();
    await ed.press('Escape');
    // A coursed ring, closed on its first point.
    await ed.page.selectOption('#drawWallStyle', 'coursed');
    for (const p of [
        [12, 20],
        [26, 20],
        [26, 32],
        [12, 32],
        [12, 20],
    ])
        await click(...p);
    [, w] = await walls();
    assert.equal(w?.closed, true, JSON.stringify(await walls()));
    await shown(2);
    await ed.press('Escape');
    // The first again: moved by its middle, bent, lowered from the panel.
    const before = (await walls())[0];
    await drag([16, 11], [16, 13]);
    const now = (await walls())[0];
    assert.ok(Math.abs(now.points[0][1] - before.points[0][1] - 2) < 0.4, JSON.stringify(now.points));
    await shown(2);
    const mid = await L(() => window.landscaper.area().walls[0].points);
    await click((mid[1][0] + mid[2][0]) / 2, (mid[1][1] + mid[2][1]) / 2 + 0.2, true);
    assert.equal((await walls())[0].points.length, 4);
    await ed.page.fill('#drawWallHeight', '0.8');
    await ed.page.press('#drawWallHeight', 'Tab');
    assert.equal((await walls())[0].height, 0.8);
    await shown(2);
    await look('wall-panel', [30, -4, g + 14], [20, 18, g]);
    // The ground under the ring rises (the Raise tool): its wall with it.
    const high = await top(2);
    await ed.frameAll({ top: true });
    await ed.press('Escape');
    await ed.press('1');
    await ed.setInput('#brushSize', '14');
    await ed.dragGround([
        [18, 26],
        [20, 26],
    ]);
    await ed.waitFor(
        ([id, high]) => {
            const g = window.landscaper.view.wallGroup.children.find(c => c.userData.wall === id);
            if (!g) return false;
            for (const m of g.children) m.geometry.computeBoundingBox();
            return Math.max(...g.children.map(m => m.geometry.boundingBox.max.y)) > high + 0.4;
        },
        { arg: [2, high], what: 'the ring on its higher ground', timeout: 60000 },
    );
    await ed.press('g');
    await ed.page.click('#drawWall');
    await look('wall-raised', [36, 8, g + 10], [19, 26, g + 1]);
    writeFileSync(join(out, 'walls.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    // Delete, and back.
    await ed.frameAll();
    await click(...(await walls())[0].points.at(-1));
    await ed.press('Delete');
    assert.equal((await walls()).length, 1);
    await shown(1);
    await ed.press('Control+z');
    assert.equal((await walls()).length, 2);
    await shown(2);
    // Saved, and there after a reload.
    const kept = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), kept);
    await shown(2);
    await look('wall-reloaded', [30, -4, g + 14], [20, 18, g]);
    console.log(`Draw > Wall: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'wall-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
