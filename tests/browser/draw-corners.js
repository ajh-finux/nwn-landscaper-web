// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall's corners and junctions with the pointer: a square garden drawn with Corners at its points, one corner made a curve
// again, a wall whose end is dropped by the garden's side and joins it, and the garden moved with that end following. Pictures of
// both styles' corners, inside and out, and of walls meeting and crossing are left in OUT, and the area file (corners.json) for an
// export. Run: node tests/browser/draw-corners.js [OUT] (README.md here). Exit 1 on a failure.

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
const drag = async (from, to) => {
    const [a, b] = [await ed.screenPoint(...from), await ed.screenPoint(...to)];
    await ed.page.mouse.move(a.x, a.y);
    await ed.page.mouse.down();
    await ed.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await ed.page.mouse.move(b.x, b.y, { steps: 4 });
    await ed.page.mouse.up();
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
    await ed.newArea('corners', { tiles: 6 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    await ed.frameAll({ top: true });
    await ed.press('g');
    await ed.page.click('#drawWall');
    await ed.page.check('#drawWallCorners');
    for (const p of [
        [8, 34],
        [20, 34],
        [20, 46],
        [8, 46],
        [8, 34],
    ])
        await click(...p);
    const [w] = await walls();
    assert.deepEqual([w.closed, w.corners], [true, [0, 1, 2, 3]], JSON.stringify(w));
    await shown();
    // One corner a curve, and a corner again.
    await click(...w.points[2]);
    await ed.page.click('#drawWallCorner');
    assert.deepEqual((await walls())[0].corners, [0, 1, 3]);
    await shown();
    await ed.screenshot(join(out, 'corner-panel.png'));
    await ed.page.click('#drawWallCorner');
    assert.deepEqual((await walls())[0].corners, [0, 1, 2, 3]);
    await ed.press('Escape');
    await ed.press('Escape');
    // A wall drawn up to the garden's side joins it, and follows when the garden is moved.
    await ed.page.uncheck('#drawWallCorners');
    await click(38, 40);
    await click(20.7, 40);
    await ed.press('Enter');
    let all = await walls();
    assert.ok(Math.abs(all[1].points[1][0] - all[0].points[1][0]) < 0.05, JSON.stringify(all[1]));
    await ed.press('Escape');
    await drag([14, 34], [14, 32]);
    const moved = await walls();
    assert.ok(Math.abs(moved[0].points[0][1] - all[0].points[0][1] + 2) < 0.1, JSON.stringify(moved[0].points));
    assert.ok(Math.abs(moved[1].points[1][1] - all[1].points[1][1] + 2) < 0.1, JSON.stringify(moved[1].points));
    await ed.press('Control+z');
    assert.deepEqual(await walls(), all, 'one step');
    await ed.press('Escape');
    // Both styles, close to: corners from outside and in, a T, a T at a slant, a crossing.
    const wall = (points, more) =>
        L(cmd => window.landscaper.apply(cmd), { type: 'wall', wall: { points, height: 1.2, seed: 1, ...more } });
    for (const [style, y] of [
        ['coursed', 6],
        ['rough', 20],
    ]) {
        await wall(
            [
                [6, y],
                [12, y],
                [12, y + 6],
            ],
            { style, corners: [1] },
        );
        await wall(
            [
                [20, y],
                [50, y],
            ],
            { style, seed: 2 },
        );
        await wall(
            [
                [26, y],
                [26, y + 7],
            ],
            { style, seed: 3 },
        );
        await wall(
            [
                [34, y],
                [38, y + 6],
            ],
            { style, seed: 4 },
        );
        await wall(
            [
                [45, y - 4],
                [45, y + 5],
            ],
            { style, seed: 5 },
        );
    }
    await shown();
    const g = await L(() => window.landscaper.area().heightAt(12, 12));
    for (const [style, y] of [
        ['coursed', 6],
        ['rough', 20],
    ]) {
        await look(`${style}-corner-out`, [14.6, y - 2.6, g + 1.7], [12, y + 0.2, g + 0.7]);
        await look(`${style}-corner-in`, [9.4, y + 2.6, g + 1.7], [12, y, g + 0.7]);
        await look(`${style}-t`, [28.4, y + 2.8, g + 1.8], [26, y, g + 0.7]);
        await look(`${style}-slant`, [33.4, y + 3.2, g + 1.8], [35, y, g + 0.7]);
        await look(`${style}-cross`, [47.6, y + 2.8, g + 2.2], [45, y, g + 0.7]);
    }
    await look('garden', [30, 26, g + 9], [16, 40, g]);
    writeFileSync(join(out, 'corners.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    all = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), all);
    await shown();
    console.log(`Draw > Wall's corners and junctions: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'corners-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
