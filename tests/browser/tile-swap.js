// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Area > Swap tiles on a real import, as a builder runs it: an area of a tileset imported, a tile picked, ] twice, Ctrl+Z,
// Ctrl+Y; each step's tile, pieces and heights checked against the engine's files, then an export of the area that must keep
// the swapped tile and its neighbours as the tileset's own. Screenshots of each step from above.
//
//   node tests/browser/tile-swap.js MODULE.mod AREA [OUT]
//
// The engine is LANDSCAPER_BIN (one with the tile swap routes) or `landscaper`; the game from LAYO_GAME or NWN_ROOT. Exit 1 on
// a failure, with failed.png.

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const [mod, source, outArg] = process.argv.slice(2);
if (!mod || !source) {
    console.error('usage: node tests/browser/tile-swap.js MODULE.mod AREA [OUT]');
    process.exit(2);
}
const out = resolve(outArg ?? join(here, 'out', 'tile-swap'));
mkdirSync(out, { recursive: true });
const bin = process.env.LANDSCAPER_BIN ?? 'landscaper';
const NAME = 'tsw';

const ed = await openEditor({ engineOpts: { keep: true } });
const shot = name => ed.screenshot(join(out, `${name}.png`));
try {
    // The engine's own command line, into the data folder of the engine the driver started.
    const env = { ...process.env, XDG_DATA_HOME: dirname(ed.engine.data), NWN_HOME: join(ed.engine.base, 'user') };
    const cli = (...args) => execFileSync(bin, args, { env, encoding: 'utf8', maxBuffer: 64 << 20 });
    cli('import', `${resolve(mod)}:${source}`, NAME);
    const dir = join(ed.engine.data, 'exports', `${NAME}.import`);
    const keep = () => JSON.parse(readFileSync(join(dir, 'keep.json'), 'utf8'));
    const keptAtImport = keep().tiles.filter(Boolean).length;
    await ed.openArea(NAME);

    // A tile with at least three tiles that fit, not on the edge.
    const size = await ed.eval(() => [window.landscaper.area().tiles, window.landscaper.area().tilesY]);
    const fitsAt = (x, y) =>
        ed.eval(
            async ([n, x, y]) => {
                const { api } = await import('/js/api.js');
                return (await api(`/api/import-tiles?name=${n}&x=${x}&y=${y}`)).json();
            },
            [NAME, x, y],
        );
    let tile = null;
    for (let y = 1; y < size[1] - 1 && !tile; y++)
        for (let x = 1; x < size[0] - 1 && !tile; x++) {
            const f = await fitsAt(x, y);
            if (f.fits?.length >= 3) tile = { x, y, fits: f.fits, first: f.tile };
        }
    assert.ok(tile, 'a tile with three or more that fit');
    console.log(`tile ${tile.x},${tile.y}: ${tile.first.model}, ${tile.fits.length} fit`);
    const cx = tile.x * 10 + 5,
        cy = tile.y * 10 + 5;

    await ed.eval(() => {
        document.querySelector('#menuArea .menu-btn').click();
        document.getElementById('btnTileSwap').click();
    });
    await ed.frameOn(cx, cy, 34, { top: true });
    await ed.clickGround(cx, cy);
    const info = () => ed.eval(() => document.getElementById('tileInfo').textContent);
    await ed.waitFor(t => document.getElementById('tileInfo').textContent.startsWith(t), { arg: `Tile ${tile.x}, ${tile.y}` });
    await ed.settle();
    await shot('1-picked');

    /** The model the panel shows, once a step is done. */
    const shown = async () => {
        await ed.waitFor(() => !document.getElementById('tileNext').disabled, { timeout: 120000, what: 'the step to finish' });
        await ed.drawn();
        return (await info()).split(': ')[1].split(',')[0];
    };
    /** The tile's pieces in the area, and its middle sample's height. */
    const area = () =>
        ed.eval(
            ([n, key, x, y]) => {
                const a = window.landscaper.area();
                const pieces = a.objects.filter(o => o.model === `@import:${n}:${key}` || o.model.startsWith(`@import:${n}:${key}_`));
                return { pieces: pieces.length, h: a.heights[(y * 16 + 8) * a.nx + x * 16 + 8] };
            },
            [NAME, `${String(tile.x).padStart(2, '0')}${String(tile.y).padStart(2, '0')}`, tile.x, tile.y],
        );
    const at0 = await area();
    const i = tile.y * size[0] + tile.x;

    await ed.press(']');
    const m1 = await shown();
    assert.notEqual(m1, tile.first.model, 'the next tile');
    assert.equal(keep().tiles[i].model, m1, "the export's record names the new tile");
    const at1 = await area();
    await shot('2-next');
    await ed.press(']');
    const m2 = await shown();
    assert.notEqual(m2, m1);
    await shot('3-next-again');

    await ed.press('Control+z');
    assert.equal(await shown(), m1, 'undo goes back a tile');
    assert.deepEqual(await area(), at1, 'with its heights and pieces');
    assert.equal(keep().tiles[i].model, m1);
    await shot('4-undo');
    await ed.press('Control+z');
    assert.equal(await shown(), tile.first.model);
    assert.deepEqual(await area(), at0, 'the first tile as imported');
    await ed.press('Control+y');
    assert.equal(await shown(), m1, 'redo swaps again');
    assert.equal(keep().tiles[i].model, m1);
    await shot('5-redo');
    await ed.saved();

    // An export of the area as saved keeps as many tiles as the import could, the swapped one among them.
    const saved = join(ed.engine.data, 'areas', `${NAME}.json`);
    console.log(cli('export', saved).trim().split('\n').at(-1));
    assert.ok(keep().tiles[i]?.fingerprint, 'the swapped tile has its record');
    // The check prints its plan as JSON after a text summary.
    const text = cli('check', '--json', saved);
    const plan = JSON.parse(text.slice(text.indexOf('\n{') + 1)).original;
    console.log('original tiles:', JSON.stringify(plan));
    assert.equal(plan.kept, keptAtImport, 'every tile the import could keep is kept');
    await ed.frameAll({ top: true });
    await shot('6-area');
    // (a stock sky box row with no picture of its own is the sky's matter, not the swap's)
    const sky = ed.errors.filter(e => e.includes('/api/sky-picture/'));
    if (sky.length) console.log(`the page's sky errors (not failures):\n  ${sky.join('\n  ')}`);
    assert.deepEqual(
        ed.errors.filter(e => !sky.includes(e)),
        [],
    );
    console.log(`ok: screenshots in ${out}`);
} catch (err) {
    await shot('failed').catch(() => {});
    console.error(err);
    console.error(`engine log: ${ed.engine.log}`);
    process.exitCode = 1;
} finally {
    await ed.close();
}
