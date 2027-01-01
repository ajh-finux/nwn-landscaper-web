// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall's fences and hedges: one drawn, each style picked in the panel, a tall hedge brought down to a wall's height when it
// becomes one, and all kept through a reload. Pictures of each style plain, worn, with a gate, round a corner and meeting stone are
// left in OUT, and the area file (fences.json) for an export. Run: node tests/browser/draw-fences.js [OUT] (README.md here).
// Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WALL_SETS } from '../../js/walls.js';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const walls = () => L(() => window.landscaper.area().walls.map(w => ({ ...w })));
const status = () => L(() => document.querySelector('#status')?.textContent ?? '');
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
    await ed.settle(6);
    await ed.screenshot(join(out, `${name}.png`));
};
const STYLES = ['rail', 'picket', 'wattle', 'zigzag', 'buck', 'iron', 'palisade', 'deadhedge', 'hedge'];
const mossless = style => ['iron', 'hedge'].includes(style);
try {
    await ed.newArea('fences', { tiles: 11 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    await ed.frameAll({ top: true });
    await ed.press('g');
    await ed.page.click('#drawWall');
    await click(8, 107);
    await click(24, 107);
    await ed.press('Enter');
    const disabled = id => ed.page.isDisabled(id);
    for (const style of STYLES) {
        await ed.page.selectOption('#drawWallStyle', style);
        assert.equal((await walls())[0].style, style);
        assert.deepEqual([await disabled('#drawWallCap'), await disabled('#drawWallMoss')], [true, mossless(style)]);
        assert.equal(await disabled('#drawWallIvy'), /hedge/.test(style));
        assert.equal(await ed.page.isVisible('#drawWallBase'), style === 'iron');
        await shown();
    }
    // An iron fence on a low wall: at least a metre high, and mossy there.
    await ed.page.selectOption('#drawWallStyle', 'iron');
    await ed.page.fill('#drawWallHeight', '0.8');
    await ed.page.press('#drawWallHeight', 'Tab');
    await ed.page.check('#drawWallBase');
    assert.deepEqual([(await walls())[0].base, (await walls())[0].height, await disabled('#drawWallMoss')], [true, 1, false]);
    await ed.page.fill('#drawWallIvy', '60');
    await ed.page.press('#drawWallIvy', 'Tab');
    assert.equal((await walls())[0].ivy, 0.6);
    await shown();
    await ed.settle(6);
    await ed.screenshot(join(out, 'iron-panel.png'));
    // Every ready-made look of it shows its rust.
    for (const [name, textures] of WALL_SETS.iron) {
        await L(
            ([w, t]) => window.landscaper.apply({ type: 'wall', wall: { ...w, base: false, wear: 1, textures: t } }),
            [(await walls())[0], textures],
        );
        await shown();
        const rusts = () =>
            L(t => {
                let hit = false;
                window.landscaper.view.wallGroup.traverse(o => {
                    const a = o.geometry?.attributes.aMoss;
                    if (a && window.landscaper.area().walls[0].textures?.[0] === t) hit ||= a.array.some(v => v < 0);
                });
                return hit;
            }, textures[0]);
        assert.ok(await rusts(), `${name} rusts`);
    }
    await ed.page.selectOption('#drawWallStyle', 'hedge');
    await ed.page.fill('#drawWallHeight', '2.4');
    await ed.page.press('#drawWallHeight', 'Tab');
    assert.equal((await walls())[0].height, 2.4);
    await shown();
    assert.match(await status(), /Hedge 1, 16 m/);
    await ed.screenshot(join(out, 'hedge-panel.png'));
    await ed.page.selectOption('#drawWallStyle', 'coursed');
    assert.deepEqual([(await walls())[0].height, (await walls())[0].style], [1.8, 'coursed'], 'a wall is lower than a hedge may be');
    await ed.press('Control+z');
    assert.deepEqual([(await walls())[0].height, (await walls())[0].style], [2.4, 'hedge']);
    await ed.press('Escape');
    // (small from here on: drawn without a graphics card, a large picture this close takes half a minute)
    await ed.page.setViewportSize({ width: 900, height: 600 });
    // Each style in its own strip: plain and worn, a square pen with a gate, and one run into a stone wall.
    const wall = (points, more) =>
        L(cmd => window.landscaper.apply(cmd), { type: 'wall', wall: { points, height: 1.2, seed: 1, ...more } });
    const g = await L(() => window.landscaper.area().heightAt(12, 12));
    const row = i => 4 + 12 * i;
    for (const [i, style] of STYLES.entries()) {
        const y = row(i),
            line = (x, k = 0) => [
                [x, y + k],
                [x + 5, y + 0.6 + k],
                [x + 10, y + k],
            ];
        await wall(line(4), { style, seed: 2 });
        await wall(line(4, 4), { style, seed: 3, wear: 0.7, ...(!mossless(style) && { moss: 0.5 }) });
        await wall(
            [
                [20, y],
                [28, y],
                [28, y + 7],
                [20, y + 7],
            ],
            {
                style,
                closed: true,
                corners: [0, 1, 2, 3],
                gates: [{ id: 1, kind: i % 2 ? 'garden' : 'field', at: 0.13 }],
            },
        );
        await wall(
            [
                [42, y - 2],
                [42, y + 6],
            ],
            { style: i % 2 ? 'coursed' : 'rough' },
        );
        await wall(
            [
                [35, y + 1],
                [42, y + 2],
            ],
            { style, ...(style === 'iron' && { base: true }) },
        );
    }
    await shown();
    for (const [i, style] of STYLES.entries()) {
        const y = row(i);
        await look(`${style}-plain`, [8, y - 3.2, g + 1.8], [9.5, y, g + 0.6]);
        await look(`${style}-worn`, [8, y + 0.9, g + 2], [9.5, y + 4, g + 0.6]);
        await look(`${style}-pen`, [18, y - 6, g + 4.5], [24, y + 2.5, g + 0.4]);
        await look(`${style}-meets`, [38, y - 2.5, g + 2.4], [41, y + 2, g + 0.6]);
    }
    writeFileSync(join(out, 'fences.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    const all = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), all);
    await shown();
    console.log(`Draw > Wall's fences and hedges: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'fences-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
