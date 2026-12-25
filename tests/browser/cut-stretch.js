// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Alt+drag on a cut in Pieces mode, as a builder does it: a canvas cut into a 3 by 2 grid, the top row's first cut moved so the
// cut between the rows chains along five pieces, then the middle bottom piece's top edge dragged with Alt held: down is refused
// (the wider piece above would overlap the west one), up moves only it and the two pieces above it, leaving a gap. One undo
// step, one redo, and kept after a reload. Screenshots of the hover with and without Alt in OUT. Run: node tests/browser/cut-stretch.js [OUT] (README.md here).
// Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const pieces = () =>
    ed.eval(() =>
        window.landscaper
            .area()
            .canvas.pieces.map(p => [p.name, p.x, p.y, p.w, p.h])
            .sort((a, b) => a[1] - b[1] || a[2] - b[2]),
    );
/** Tile point (tx, ty) on the pieces map as a page point, by the map's own layout (piecesui.js layout). */
const at = (tx, ty) =>
    ed.eval(
        ([tx, ty]) => {
            const a = window.landscaper.area(),
                box = document.getElementById('piecesMapBox'),
                r = document.getElementById('piecesMap').getBoundingClientRect(),
                W = box.clientWidth,
                H = box.clientHeight,
                s = Math.max(1, Math.min((W - 44) / a.tiles, (H - 44) / a.tilesY));
            return { x: r.left + Math.round((W - a.tiles * s) / 2) + tx * s, y: r.top + Math.round((H + a.tilesY * s) / 2) - ty * s };
        },
        [tx, ty],
    );
const drag = async (from, to, alt) => {
    const m = ed.page.mouse,
        a = await at(...from),
        b = await at(...to);
    if (alt) await ed.page.keyboard.down('Alt');
    await m.move(a.x, a.y);
    await m.down();
    await m.move(b.x, b.y, { steps: 12 });
    await m.up();
    if (alt) await ed.page.keyboard.up('Alt');
    await ed.settle(2);
};
const status = () => ed.eval(() => document.getElementById('statusMsg').textContent);
const click = async sel => ed.eval(s => document.querySelector(s).click(), sel);
try {
    await ed.newArea('cst', { tiles: 8 });
    await ed.eval(() => document.getElementById('btnCanvasFromArea').click());
    await ed.setInput('#canvasName', 'cstcv');
    await ed.setInput('#canvasRoom', 5);
    await ed.clickElement('#canvasGo');
    await ed.waitFor(() => window.landscaper.area().tiles === 18, { what: 'the canvas', timeout: 60000 });
    await click('#btnModePieces');
    await click('#piecesTools [data-ptool="grid"]');
    await ed.setInput('#gridAcross', 3);
    await ed.setInput('#gridUp', 2);
    await click('#gridGo');
    if (await ed.question()) await ed.answer(true);
    await ed.waitFor(() => window.landscaper.area().canvas.pieces.length === 6, { what: 'a 3 by 2 grid' });
    await click('#piecesTools [data-ptool="cut"]');
    const grid = await pieces();
    assert.deepEqual(
        grid.map(p => p.slice(1)),
        [
            [0, 0, 6, 9],
            [0, 9, 6, 9],
            [6, 0, 6, 9],
            [6, 9, 6, 9],
            [12, 0, 6, 9],
            [12, 9, 6, 9],
        ],
    );
    // The top row's first cut moved east 2 tiles (a plain drag): the rows no longer line up, so the cut between them chains.
    await drag([6, 13], [8, 13], false);
    const start = await pieces();
    assert.deepEqual(
        start.map(p => p.slice(1)),
        [
            [0, 0, 6, 9],
            [0, 9, 8, 9],
            [6, 0, 6, 9],
            [8, 9, 4, 9],
            [12, 0, 6, 9],
            [12, 9, 6, 9],
        ],
    );
    const name = (x, y) => start.find(p => p[1] === x && p[2] === y)[0];

    // The hover: the whole chained line without Alt; with it, the middle bottom piece and the two above it, tinted.
    const p = await at(9, 8.9);
    await ed.page.mouse.move(p.x, p.y);
    await ed.settle(2);
    await ed.screenshot(join(out, 'cut-stretch-1-hover.png'));
    await ed.page.keyboard.down('Alt');
    await ed.settle(2);
    await ed.screenshot(join(out, 'cut-stretch-2-hover-alt.png'));
    await ed.page.keyboard.up('Alt');

    // Down into the middle bottom piece: the wider piece above moves its whole edge and would grow over the west one. Refused.
    await drag([9, 8.9], [9, 6], true);
    assert.match(await status(), /would overlap .*\. The cut stays where it was\./);
    assert.deepEqual(await pieces(), start, 'refused');
    await ed.screenshot(join(out, 'cut-stretch-3-refused.png'));

    // Up into the pieces above: they shrink, the middle one grows, a gap opens over the west one; the rest stays.
    await drag([9, 8.9], [9, 11], true);
    const moved = await pieces();
    assert.deepEqual(
        moved.map(p => p.slice(1)),
        [
            [0, 0, 6, 9],
            [0, 11, 8, 7],
            [6, 0, 6, 11],
            [8, 11, 4, 7],
            [12, 0, 6, 9],
            [12, 9, 6, 9],
        ],
    );
    assert.match(await status(), new RegExp(`Moved ${name(6, 0)}'s edge and the pieces across from it to y = 11`));
    await ed.screenshot(join(out, 'cut-stretch-4-moved.png'));
    // One undo step, one redo.
    await click('#btnUndo');
    assert.deepEqual(await pieces(), start, 'undone');
    await click('#btnRedo');
    assert.deepEqual(await pieces(), moved, 'redone');

    // The engine has it.
    await ed.saved();
    await ed.reload();
    await ed.eval(() => document.getElementById('btnOpenCanvas').click());
    await ed.waitFor(() => document.querySelector('#canvasList .open-row button'), { what: 'the list of canvases' });
    await ed.clickElement('#canvasList .open-row button');
    await ed.waitFor(() => window.landscaper.area()?.canvas?.pieces.length === 6, { what: 'the canvas again', timeout: 60000 });
    assert.deepEqual(await pieces(), moved, 'the same after a reload');
    console.log('ok', JSON.stringify(moved));
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    throw err;
} finally {
    await ed.close();
}
