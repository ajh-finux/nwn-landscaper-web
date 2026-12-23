// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A wet stream's water depth in Draw > Stream, on a new area: one 1.25 m wide and 1 m deep, full, on ground 18 m high (a trench
// no wider than its bed, its water at the ground), and one down a slope, half full (its water from the lowest ground along it,
// its banks rising where the ground stands higher, as the panel's note says); each opened again, its depths read back.
// Run: node tests/browser/stream-depth.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** How far across (m) the ground at x is cut below `ground(y)` between y0 and y1, and the water at (x, y). */
const trench = (x, y, y0, y1) =>
    L(
        ([x, y, y0, y1]) => {
            const a = window.landscaper.area(),
                i = Math.round(x / 0.625),
                g = y => (y < 24 ? 18 : 20 - 0.15 * x);
            let n = 0;
            for (let j = Math.round(y0 / 0.625); j <= Math.round(y1 / 0.625); j++) if (a.heights[j * a.nx + i] < g(j * 0.625) - 0.01) n++;
            const w = a.waterLevel[Math.round(y / 0.625) * a.nx + i];
            return { across: n * 0.625, water: Number.isNaN(w) ? null : w, bed: a.heightAt(x, y) };
        },
        [x, y, y0, y1],
    );
/** Draws a stream through `points` with the panel's width, depth and water depth (empty: full), screenshots the panel with it
 *  drafted as `shot`, and Enter. */
async function stream(points, width, depth, water, shot) {
    await ed.clickElement('#drawStream');
    await ed.setInput('#drawWidth', width);
    await ed.setInput('#drawDepth', depth);
    await ed.setInput('#drawWet', true);
    await ed.setInput('#drawWaterDepth', water);
    // (one level: stream-steps.js has the stepped ones)
    await ed.setInput('#drawSteps', false);
    for (const [x, y] of points) await ed.clickGround(x, y);
    const note = await L(() => document.getElementById('drawStreamFit').textContent);
    await ed.screenshot(join(out, shot));
    const n = await L(() => window.landscaper.area().curves.length);
    await ed.press('Enter');
    await ed.waitFor(m => window.landscaper.area().curves.length > m, { arg: n, what: 'the stream cut' });
    await ed.drawn();
    return { note, c: await L(() => window.landscaper.area().curves.at(-1)) };
}
/** Opens stream `c` again with a click on its line, and reads the panel's depths. */
async function reopen([x, y]) {
    await ed.frameOn(x, y, 40, { top: true });
    await ed.clickGround(x, y);
    await ed.waitFor(() => !document.getElementById('drawDelete').hidden, { what: 'the stream open' });
    const got = await L(() => ({
        depth: document.getElementById('drawDepth').value,
        water: document.getElementById('drawWaterDepth').value,
        wet: document.getElementById('drawWet').checked,
    }));
    await ed.press('Escape');
    return got;
}

try {
    await ed.newArea('sdepth', { tiles: 6 });
    // North of y 24 flat at 18 m; south of it falling east, 20 m at x 0 to 11 m at x 60.
    const size = await L(() => [window.landscaper.area().nx, window.landscaper.area().ny]);
    const h = new Float32Array(size[0] * size[1]);
    for (let j = 0; j < size[1]; j++) for (let i = 0; i < size[0]; i++) h[j * size[0] + i] = j * 0.625 < 24 ? 18 : 20 - 0.15 * i * 0.625;
    await ed.apply({ type: 'heights', heights: Buffer.from(h.buffer).toString('base64') });
    await ed.tool('draw');
    await ed.frameAll({ top: true });

    // 1. The report's stream: 1.25 m wide, 1 m deep, full, on 18 m ground.
    const flat = await stream(
        [
            [10, 12.5],
            [50, 12.5],
        ],
        1.25,
        1,
        '',
        'depth-0-panel-flat.png',
    );
    assert.equal(flat.c.level, 18, `its water at the ground: ${flat.c.level}`);
    assert.equal(flat.c.depth, 1);
    const t = await trench(30, 12.5, 2, 22);
    assert.ok(t.across <= 1.875, `its trench ${t.across} m across`);
    assert.ok(Math.abs(t.bed - 17) < 0.05 && t.water === 18, `bed ${t.bed}, water ${t.water}`);
    assert.match(flat.note, /Water at 18 m, 1 m deep/);
    assert.deepEqual(await reopen([30, 12.5]), { depth: '1', water: '', wet: true });
    await ed.frameOn(30, 12.5, 16);
    await ed.screenshot(join(out, 'depth-1-flat.png'), { view: true });

    // 2. Down the slope, half full: its water from the lowest ground at its east end, its banks rising to the west.
    const down = await stream(
        [
            [10, 42.5],
            [50, 42.5],
        ],
        2,
        1,
        0.5,
        'depth-0-panel-slope.png',
    );
    assert.equal(down.c.depth, 0.5);
    const east = await trench(50, 42.5, 26, 58),
        west = await trench(12.5, 42.5, 26, 58);
    assert.ok(east.across <= 2 + 2 * 0.5 + 1.25, `at its low end ${east.across} m across`);
    assert.ok(west.across > east.across, `wider up the slope: ${west.across} m`);
    assert.match(down.note, /The ground rises .* along it/);
    assert.deepEqual(await reopen([30, 42.5]), { depth: '1', water: '0.5', wet: true });
    // (from the east, low, up the slope along the stream)
    await L(() => {
        const v = window.landscaper.view,
            sy = window.landscaper.area().sizeY;
        v.controls.target.set(25, 12, sy - 42.5);
        v.camera.position.set(62, 22, sy - 30);
        v.controls.update();
    });
    await ed.settle(8);
    await ed.screenshot(join(out, 'depth-2-slope.png'), { view: true });
    console.log(`flat: ${JSON.stringify(t)}\n  note: ${flat.note}`);
    console.log(`slope: level ${down.c.level}, east ${JSON.stringify(east)}, west ${JSON.stringify(west)}\n  note: ${down.note}`);
    console.log(
        `ok: a full stream on high ground cuts only its bed; a half-full one down a slope holds its water at its low end; screenshots in ${out}`,
    );
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
