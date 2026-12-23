// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File > Resize canvas, as a builder does it: a canvas made from an area with a road, a lake and a coast, grown on three sides,
// opened again after a reload, then taken in, with the question about what goes. Its piece must check the same throughout. Run:
// node tests/browser/resize-canvas.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const state = () =>
    ed.eval(() => {
        const a = window.landscaper.area();
        return {
            tiles: [a.tiles, a.tilesY],
            pieces: a.canvas.pieces.map(p => [p.name, p.x, p.y, p.w, p.h]),
            curves: a.curves.map(c => c.shape ?? c.featureKind),
            wet: [...a.surfaceLevel].filter(v => !Number.isNaN(v)).length,
            objects: a.objects.length,
        };
    });
/** The canvas cut by the engine: the piece as it would be built. */
const cut = () =>
    ed.eval(async () => {
        const { api } = await import('/js/api.js');
        return (await (await api('/api/canvas-cut?name=rszcv')).json()).pieces;
    });
/** Fills the dialog's boxes and presses Resize. */
const resize = async (sides, shot) => {
    await ed.eval(() => document.getElementById('btnResizeCanvas').click());
    for (const [id, v] of Object.entries(sides)) await ed.setInput(`#resize${id}`, v);
    if (shot) await ed.screenshot(join(out, shot));
    await ed.clickElement('#resizeGo');
};
const sized = (w, h) =>
    ed.waitFor(([x, y]) => window.landscaper.area().tiles === x && window.landscaper.area().tilesY === y, {
        arg: [w, h],
        what: `a canvas of ${w} by ${h}`,
        timeout: 60000,
    });
try {
    await ed.newArea('rsz', { tiles: 8 });
    const line = (...p) => p.map(([x, y]) => ({ x, y }));
    await ed.apply({ type: 'curve', featureKind: 'road', anchors: line([0, 20], [30, 26], [60, 18], [80, 22]), width: 5, texture: 'dirt' });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        shape: 'coast',
        anchors: line([62, 0], [58, 40], [62, 80]),
        sea: 'right',
        width: 18,
        bank: 5,
        depth: 3,
        level: 4.2,
    });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        anchors: line([18, 48], [34, 48], [34, 64], [18, 64]),
        depth: 2,
        bank: 4,
        level: 4.5,
    });
    await ed.eval(() => document.getElementById('btnCanvasFromArea').click());
    await ed.setInput('#canvasName', 'rszcv');
    await ed.setInput('#canvasRoom', 5);
    await ed.clickElement('#canvasGo');
    await sized(18, 18);
    const first = await state(),
        piece = await cut();
    assert.deepEqual(first.pieces, [['rsz', 5, 5, 8, 8]]);
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, '0-canvas.png'), { view: true });

    // Grown: the coast's sea goes on east, the piece moves with the corner and is cut out as before.
    await resize({ West: 4, East: 8, North: 6 }, '1-dialog.png');
    await sized(30, 24);
    const big = await state();
    assert.deepEqual(big.pieces, [['rsz', 9, 5, 8, 8]]);
    assert.deepEqual(big.curves, first.curves);
    assert.ok(big.wet > first.wet, `more sea: ${first.wet}, then ${big.wet}`);
    assert.deepEqual(await cut(), piece, 'the piece is cut out as before');
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, '2-grown.png'), { view: true });

    // The engine has it: opened again after a reload.
    await ed.reload();
    await ed.eval(() => document.getElementById('btnOpenCanvas').click());
    await ed.waitFor(() => document.querySelector('#canvasList .open-row button'), { what: 'the list of canvases' });
    await ed.clickElement('#canvasList .open-row button');
    await sized(30, 24);
    assert.deepEqual(await state(), big, 'the same after a reload');

    // Too far: through the piece.
    await ed.eval(() => document.getElementById('btnResizeCanvas').click());
    await ed.setInput('#resizeWest', -10);
    assert.match(await ed.eval(() => document.getElementById('resizeSize').textContent), /cut into rsz/);
    assert.equal(await ed.eval(() => document.getElementById('resizeGo').disabled), true);
    await ed.screenshot(join(out, '3-refused.png'));
    await ed.eval(() => document.getElementById('resizeDialog').close());

    // Taken in: asked first; no changes nothing, yes cuts it.
    await resize({ West: -9, East: -10 });
    await ed.waitFor(() => document.getElementById('askDialog').open, { what: 'the question' });
    await ed.screenshot(join(out, '4-question.png'));
    await ed.clickElement('#askCancel');
    assert.deepEqual((await state()).tiles, [30, 24]);
    await ed.waitFor(() => !document.getElementById('resizeGo').disabled, { what: 'the Resize button again' });
    await ed.clickElement('#resizeGo');
    await ed.waitFor(() => document.getElementById('askDialog').open, { what: 'the question' });
    await ed.clickElement('#askOk');
    await sized(11, 24);
    const small = await state();
    assert.deepEqual(small.pieces, [['rsz', 0, 5, 8, 8]]);
    assert.deepEqual(await cut(), piece, 'the piece is cut out as before');
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, '5-smaller.png'), { view: true });
    // And it goes on saving.
    await ed.apply({ type: 'curveRemove', id: 1 });
    await ed.saved();
    assert.equal(await ed.eval(() => document.getElementById('statusMsg').dataset.saveFailed ?? null), null);
    console.log('ok', JSON.stringify(small));
} finally {
    await ed.close();
}
