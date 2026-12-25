// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Stream with Water and Step down slopes over ground that dips from its first point, rises far and falls a little at its
// end: on its own the water flows back from the end; with Flows from its first point it steps down from the start and runs on
// level through the rise. The tick saves with the stream, opens with it, and undo and redo take it back and forth.
// Run: node tests/browser/stream-from-first.js [OUT] (README.md here): screenshots. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const S = 0.625;
const ground = x => (x < 15 ? 9 - 0.3 * (x - 5) : x < 45 ? 6 + 0.2 * (x - 15) : 12 - 0.2 * (x - 45));
const POINTS = [
    [5, 20],
    [55, 20],
];
/** The levels in turn along the last stream's line, and how much of it is wet. */
const lie = () =>
    L(async () => {
        const { curvePath } = await import(new URL('js/roads.js', document.baseURI)),
            a = window.landscaper.area(),
            path = curvePath(a.curves.at(-1).anchors),
            levels = [];
        let wet = 0;
        for (const p of path) {
            const w = a.waterLevel[Math.round(p.y / 0.625) * a.nx + Math.round(p.x / 0.625)];
            if (Number.isNaN(w)) continue;
            wet++;
            if (levels.at(-1) !== w) levels.push(w);
        }
        return { wet: wet / path.length, levels: levels.map(v => +v.toFixed(2)), fromFirst: a.curves.at(-1).fromFirst ?? false };
    });
const open = async () => {
    await ed.frameAll({ top: true });
    await ed.clickGround(30, 20);
    await ed.waitFor(() => !document.getElementById('drawDelete').hidden, { what: 'the stream open' });
};

try {
    await ed.newArea('fromfirst', { tiles: 6 });
    const [nx, ny] = await L(() => [window.landscaper.area().nx, window.landscaper.area().ny]),
        h = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = ground(i * S);
    await ed.apply({ type: 'heights', heights: Buffer.from(h.buffer).toString('base64') });
    const got = {};
    for (const first of [false, true]) {
        await ed.tool('draw');
        await ed.frameAll({ top: true });
        await ed.clickElement('#drawStream');
        await ed.setInput('#drawWidth', 5);
        await ed.setInput('#drawDepth', 1);
        await ed.setInput('#drawWet', true);
        await ed.setInput('#drawWaterDepth', 0.8);
        await ed.setInput('#drawSteps', true);
        assert.equal(await L(() => document.getElementById('drawFromFirst').disabled), false, 'the tick open with steps on');
        assert.equal(await L(() => document.getElementById('drawFromFirst').checked), false, 'off for a new stream');
        await ed.setInput('#drawFromFirst', first);
        for (const [x, y] of POINTS) await ed.clickGround(x, y);
        await ed.screenshot(join(out, `from-first-${first}-panel.png`));
        await ed.press('Enter');
        await ed.waitFor(() => window.landscaper.area().curves.length === 1, { what: 'the stream cut' });
        await ed.drawn();
        got[first] = await lie();
        console.log(`fromFirst ${first}: ${JSON.stringify(got[first])}`);
        await ed.screenshot(join(out, `from-first-${first}.png`), { view: true });
        if (first) break;
        await ed.press('Control+z');
        await ed.waitFor(() => window.landscaper.area().curves.length === 0, { what: 'undone' });
    }
    const [either, first] = [got.false, got.true];
    assert.ok(either.levels[0] < either.levels.at(-1), `on its own it flows back to its start: ${either.levels}`);
    assert.ok(first.levels.length > 1 && first.levels.every((l, k, v) => !k || l < v[k - 1]), `from its start down: ${first.levels}`);
    assert.ok(first.wet > 0.9 && first.fromFirst, 'wet all along, and it keeps the tick');

    // Opened again it shows its tick; unticked and cut anew it forgets it, and undo and redo take that back and forth.
    await ed.setInput('#drawFromFirst', false);
    await open();
    assert.equal(await L(() => document.getElementById('drawFromFirst').checked), true, 'a saved stream opens with its tick');
    await ed.setInput('#drawSteps', true);
    await ed.setInput('#drawFromFirst', false);
    await ed.press('Enter');
    await ed.drawn();
    assert.deepEqual((await lie()).levels, either.levels, 'unticked, it flows back again');
    assert.equal((await lie()).fromFirst, false);
    await ed.press('Control+z');
    await ed.drawn();
    assert.deepEqual(await lie(), first, 'undone');
    await ed.press('Control+y');
    await ed.drawn();
    assert.equal((await lie()).fromFirst, false, 'redone');
    console.log(`ok: a stream flows from its first point when asked; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
