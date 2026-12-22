// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall's gates with the pointer: each kind put in a wall from the panel, one slid along, one turned and changed, one taken
// out, and a small ring whose gate the game's paths miss, which Check paths marks. Pictures of each kind close to are left in OUT,
// and the area file (gates.json) for an export. Run: node tests/browser/draw-gates.js [OUT] (README.md here). Exit 1 on a failure.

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
        { what: 'the walls in view', timeout: 60000 },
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
    await ed.newArea('gates', { tiles: 6 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    const wall = (points, more) =>
        L(cmd => window.landscaper.apply(cmd), { type: 'wall', wall: { points, height: 1.2, seed: 1, ...more } });
    await wall(
        [
            [6, 12],
            [30, 13],
            [54, 12],
        ],
        { style: 'rough' },
    );
    await shown();
    await ed.frameAll({ top: true });
    await ed.press('g');
    await ed.page.click('#drawWall');
    await click(20, 12.7);
    for (const [kind, x] of [
        ['Field', 14],
        ['Garden', 24],
        ['Iron', 34],
        ['Gap', 44],
    ]) {
        await ed.page.click(`#drawGate${kind}`);
        await click(x, 12.7);
        await ed.press('Escape');
    }
    let [w] = await walls();
    assert.deepEqual(
        w.gates.map(g => g.kind),
        ['field', 'garden', 'iron', 'gap'],
        JSON.stringify(w.gates),
    );
    await shown();
    const g = await L(() => window.landscaper.area().heightAt(14, 12));
    for (const [name, x] of [
        ['field', 14],
        ['garden', 24],
        ['iron', 34],
        ['gap', 44],
    ])
        await look(`gate-${name}`, [x - 1.5, 7, g + 1.8], [x, 12.7, g + 0.9]);
    // The gap slid along by its opening, the iron gate turned and made a garden gate, the first one taken out and put back.
    await ed.frameAll({ top: true });
    await drag([44, 12.7], [47, 12.7]);
    assert.ok(Math.abs((await walls())[0].gates[3].at - w.gates[3].at - 3 / 48) < 0.01, JSON.stringify((await walls())[0].gates));
    await click(34, 12.9);
    await ed.page.click('#drawGateFlip');
    await ed.page.click('#drawGateGarden');
    [w] = await walls();
    assert.deepEqual([w.gates[2].kind, w.gates[2].flip], ['garden', true], JSON.stringify(w.gates));
    await ed.screenshot(join(out, 'gate-panel.png'));
    await click(14, 12.4);
    await ed.press('Delete');
    assert.equal((await walls())[0].gates.length, 3);
    await ed.press('Control+z');
    assert.equal((await walls())[0].gates.length, 4);
    await ed.press('Escape');
    // A ring in one corner of a tile, its gate at the tile's edge.
    const ring = (x, y, r, turn) =>
        Array.from({ length: 12 }, (_, k) => [x + r * Math.cos(turn + (k * Math.PI) / 6), y + r * Math.sin(turn + (k * Math.PI) / 6)]);
    await wall(ring(28, 38, 8, 0.4), { style: 'coursed', closed: true, gates: [{ id: 1, kind: 'garden', at: 0.5 }] });
    await shown();
    await look('gate-ring', [28, 20, g + 13], [28, 37, g]);
    writeFileSync(join(out, 'gates.json'), await L(() => JSON.stringify(window.landscaper.area().toJSON())));
    const kept = await walls();
    await ed.reload();
    assert.deepEqual(await walls(), kept);
    await shown();
    console.log(`Draw > Wall's gates: passed; pictures in ${out}`);
} catch (err) {
    process.exitCode = 1;
    console.error(err);
    await ed.screenshot(join(out, 'gates-failed.png')).catch(() => {});
} finally {
    await ed.close();
}
