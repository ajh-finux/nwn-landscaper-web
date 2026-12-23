// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall's looks: a ready-made set, any other texture and Bright %, each one undo step and drawn as chosen; a fence doesn't keep
// stone's. Pictures of every set are left in OUT, and the area file (looks.json) for an export.
// Run: node tests/browser/draw-looks.js [OUT] (README.md here). Exit 1 on a failure.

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
const shown = () =>
    ed.waitFor(
        () => {
            const v = window.landscaper.view,
                n = window.landscaper.area().walls.length;
            return (v.wallGroup?.children.length ?? 0) === n && v.wallModels.size === n;
        },
        { what: 'the walls in view', timeout: 90000 },
    );
/** The first wall's meshes: how bright each is drawn (1: as its texture is). */
const bright = () => L(() => window.landscaper.view.wallGroup.children[0].children.map(m => m.material.color.r));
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
    await ed.settle(4);
    await ed.screenshot(join(out, `${name}.png`));
};
try {
    await ed.newArea('looks', { tiles: 6 });
    await L(() => document.querySelector('#softGpu button')?.click());
    await ed.frameAll({ top: true });
    await ed.press('g');
    await ed.page.click('#drawWall');
    await click(8, 50);
    await click(24, 50);
    await ed.press('Enter');
    const [plain] = await walls();
    assert.deepEqual([plain.textures, plain.brightness], [undefined, undefined]);
    await shown();
    assert.ok((await bright()).every(v => v === 1));
    // A ready-made set, then darker.
    await ed.page.click('.wall-look:has-text("Slate")');
    assert.equal((await walls())[0].textures[0], 'ttu01_rock3');
    assert.equal(await ed.page.getAttribute('.wall-look:has-text("Slate")', 'aria-pressed'), 'true');
    await ed.page.fill('#drawWallBrightness', '60');
    await ed.page.press('#drawWallBrightness', 'Tab');
    assert.equal((await walls())[0].brightness, 0.6);
    await shown();
    assert.ok((await bright()).every(v => Math.abs(v - 0.6 ** 2.2) < 1e-3));
    await ed.screenshot(join(out, 'looks-panel.png'));
    // (each tile's pictures stay in it)
    assert.ok(
        await L(() => [...document.querySelectorAll('.wall-look')].every(b => b.scrollWidth <= b.clientWidth + 1)),
        'a tile spills over',
    );
    // Any other texture.
    await ed.page.click('#drawWallLookOther');
    await ed.page.fill('.bridge-picker-search', 'tdt01_rock01');
    await ed.page.click('.bridge-picker-tile[data-texture="tdt01_rock01"]', { timeout: 20000 });
    assert.deepEqual((await walls())[0].textures, ['tdt01_rock01']);
    assert.match(await ed.page.textContent('#drawWallLookOther'), /tdt01_rock01/);
    // A hedge has leaves, and is offered only cut-out ones.
    await ed.page.selectOption('#drawWallStyle', 'hedge');
    const [hedge] = await walls();
    assert.deepEqual([hedge.style, hedge.textures, hedge.brightness], ['hedge', undefined, 0.6]);
    await ed.page.click('#drawWallLookOther');
    await ed.page.waitForSelector('.bridge-picker-tile[data-texture="ttr01_treefol04"]', { timeout: 60000 });
    assert.equal(await ed.page.locator('.bridge-picker-tile[data-texture="trm02_leaf01"]').count(), 0, 'it has no gaps');
    await ed.screenshot(join(out, 'looks-leaves.png'));
    await ed.press('Escape');
    assert.equal(await ed.page.locator('.bridge-picker').count(), 0);
    await ed.press('Escape');
    for (let k = 0; k < 4; k++) await ed.press('Control+z');
    assert.deepEqual(await walls(), [plain], 'one step each');
    // Every set, and one made darker and lighter.
    await ed.page.setViewportSize({ width: 900, height: 600 });
    const sets = await L(async () => (await import('/js/walls.js')).WALL_SETS);
    const wall = (points, more) =>
        L(cmd => window.landscaper.apply(cmd), { type: 'wall', wall: { points, height: 1.2, seed: 1, ...more } });
    const g = await L(() => window.landscaper.area().heightAt(12, 12));
    const rows = [
        ['coursed', sets.stone],
        ['rough', sets.stone],
        ['picket', sets.wood],
        ['rail', sets.wood],
        ['hedge', sets.leaves],
    ];
    for (const [i, [style, list]] of rows.entries())
        for (const [k, [, textures]] of [['own', []], ...list, ['dark', []]].entries()) {
            const [x, y] = [2 + 7 * k, 4 + 9 * i];
            const points = [
                [x, y],
                [x + 6, y],
            ];
            await wall(points, { style, textures, seed: 1 + i, ...(k === 7 && { brightness: 0.6 }) });
        }
    await shown();
    await ed.press('Escape');
    await L(() => {
        for (const e of document.querySelectorAll('#tools, .side-panel, #toolButtonsCollapse')) e.style.display = 'none';
    });
    for (const [i, [style]] of rows.entries())
        for (const half of [0, 1])
            await look(`looks-${style}-${half}`, [15.5 + 28 * half, 4 + 9 * i - 8, g + 3], [15.5 + 28 * half, 4 + 9 * i, g + 0.5]);
    writeFileSync(join(out, 'looks.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    const all = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), all);
    await shown();
    console.log(`Draw > Wall's looks: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'looks-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
