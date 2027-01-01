// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall's Soil and Weeds: a wall drawn, both set in the panel, each one undo step, and kept through a reload; the ground beside
// it turns dark. Pictures of each style with little and much of both are left in OUT, and the area file (foot.json) for an export.
// Run: node tests/browser/draw-foot.js [OUT] (README.md here). Exit 1 on a failure.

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
    await ed.settle(4);
    await ed.screenshot(join(out, `${name}.png`));
};
/** The textures and triangles of the first wall's model, and whether its stones are stained. */
const model = () =>
    L(() => {
        const g = window.landscaper.view.wallGroup.children[0].children;
        return {
            triangles: g.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0),
            stained: g.some(m => m.geometry.attributes.aSoil),
            meshes: g.length,
        };
    });
/** The soil the ground's shader reads at area point (x, y), 0 to 1. */
const soilAt = (x, y) =>
    L(
        ([px, py]) => {
            const { uSoiled, uSoil, uSoilSize } = window.landscaper.view.uniforms;
            if (!uSoiled.value) return 0;
            const { width, height, data } = uSoil.value.image;
            return data[Math.floor((py / uSoilSize.value.y) * height) * width + Math.floor((px / uSoilSize.value.x) * width)] / 255;
        },
        [x, y],
    );
const STYLES = ['coursed', 'rough', 'rail', 'picket', 'wattle', 'zigzag', 'buck', 'palisade', 'hedge', 'deadhedge'];
try {
    await ed.newArea('foot', { tiles: 8 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    await ed.frameAll({ top: true });
    await ed.press('g');
    await ed.page.click('#drawWall');
    await click(8, 75);
    await click(24, 75);
    await ed.press('Enter');
    const [plain] = await walls();
    assert.deepEqual([plain.soil, plain.weeds], [undefined, undefined]);
    await shown();
    const bare = await model();
    assert.equal(bare.stained, false);
    assert.equal(await soilAt(16, 75.45), 0);
    const set = async (id, v) => {
        await ed.page.fill(id, String(v));
        await ed.page.press(id, 'Tab');
    };
    await set('#drawWallSoil', 70);
    assert.equal((await walls())[0].soil, 0.7);
    await shown();
    assert.deepEqual(await model(), { ...bare, stained: true }, 'soil adds no triangles');
    assert.ok((await soilAt(16, 75.45)) > 0.1 && (await soilAt(16, 77)) === 0);
    await set('#drawWallWeeds', 60);
    assert.equal((await walls())[0].weeds, 0.6);
    await shown();
    assert.ok((await model()).triangles > bare.triangles + 100);
    await ed.screenshot(join(out, 'foot-panel.png'));
    await ed.press('Escape');
    await ed.press('Control+z');
    assert.equal((await walls())[0].weeds, undefined, 'one step each');
    await ed.press('Control+z');
    assert.deepEqual(await walls(), [plain]);
    assert.equal(await soilAt(16, 75.45), 0);
    // Every style, with little and with much of both. (Small pictures: the software renderer is slow over so much.)
    await ed.page.setViewportSize({ width: 900, height: 600 });
    const wall = (points, more) =>
        L(cmd => window.landscaper.apply(cmd), { type: 'wall', wall: { points, height: 1.2, seed: 1, ...more } });
    const g = await L(() => window.landscaper.area().heightAt(12, 12));
    const levels = [
        [0.35, 0.35],
        [1, 1],
    ];
    const at = (i, k) => [5 + 26 * k, 5 + 7.5 * i];
    for (const [i, style] of STYLES.entries())
        for (const [k, [soil, weeds]] of levels.entries()) {
            const [x, y] = at(i, k);
            const points = [
                [x, y],
                [x + 10, y + 0.8],
                [x + 20, y],
            ];
            await wall(points, { style, soil, weeds, seed: 1 + i, gates: [{ id: 1, kind: 'gap', at: 0.75 }] });
        }
    await shown();
    for (const [i, style] of STYLES.entries())
        for (const [k, [soil]] of levels.entries()) {
            const [x, y] = at(i, k);
            await look(`foot-${style}-${soil * 100}`, [x + 8, y - 3, g + 1.8], [x + 9.5, y + 0.6, g + 0.4]);
        }
    writeFileSync(join(out, 'foot.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    const all = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), all);
    await shown();
    console.log(`Draw > Wall's soil and weeds: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'foot-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
