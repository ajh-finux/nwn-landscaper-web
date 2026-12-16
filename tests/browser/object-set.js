// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A `set` edit that moves, turns or sizes a placed object (as a script or a live session's command sends it) moves it in the
// view at once: the edit changes the object in place, and the view's redraw used to see nothing to move. Run: node
// tests/browser/object-set.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** Where the view draws object `id`: [x, y, bearing, scale] in area terms. */
const drawnAt = id =>
    L(id => {
        const v = window.landscaper.view,
            c = v.objectGroup.children.find(c => !c.userData.decal && c.userData.object?.id === id);
        return c && [c.position.x, v.area.sizeY - c.position.z, c.rotation.y, c.scale.x];
    }, id);
/** Whether a batched copy (what is drawn) stands at area point x, y. */
const batchedAt = (x, y) =>
    L(
        async ([x, y]) => {
            const v = window.landscaper.view;
            // (a frame for the batches to catch up)
            await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
            const m = new v.camera.matrix.constructor();
            return v.objectBatches.group.children.some(b => {
                for (let k = 0; k < b.count; k++) {
                    b.getMatrixAt(k, m);
                    if (Math.hypot(m.elements[12] - x, m.elements[14] - (v.area.sizeY - y)) < 1e-3) return true;
                }
                return false;
            });
        },
        [x, y],
    );
const close = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-6);
try {
    await ed.newArea('objset', { tiles: 4 });
    const model = await L(async () => {
        const m = window.landscaper.view.models;
        await m.load();
        return m.search('boulder', { limit: 5 }).results[0]?.model;
    });
    assert.ok(model, 'a boulder in the game');
    const z = await L(() => window.landscaper.area().groundAt(20, 20));
    await ed.apply({ type: 'add', list: 'objects', values: [{ id: 500, model, appearance: 0, x: 20, y: 20, z, bearing: 0, scale: 1 }] });
    await ed.waitFor(() => window.landscaper.view.objectGroup?.children.some(c => c.userData.object?.id === 500), { what: 'drawn' });
    assert.ok(close(await drawnAt(500), [20, 20, 0, 1]), 'drawn where it was put');
    const path = f => ['objects', { id: 500 }, f];
    await ed.apply({
        type: 'set',
        changes: [
            { path: path('x'), value: 26 },
            { path: path('y'), value: 14 },
            { path: path('bearing'), value: 1.5 },
            { path: path('scale'), value: 1.4 },
        ],
    });
    await ed.settle(4);
    const now = await drawnAt(500);
    assert.ok(close(now, [26, 14, 1.5, 1.4]), `drawn where the set put it, not ${JSON.stringify(now)}`);
    assert.ok(await batchedAt(26, 14), 'its batched copy went with it');
    assert.ok(!(await batchedAt(20, 20)), 'no copy left where it was');
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects[0]?.x === 20, { what: 'undo' });
    await ed.settle(4);
    assert.ok(close(await drawnAt(500), [20, 20, 0, 1]), 'back where it was after Ctrl+Z');
    assert.ok(await batchedAt(20, 20), 'its batched copy back too');
    await ed.frameOn(22, 18, 24);
    await ed.screenshot(join(out, 'object-set.png'), { view: true });
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
