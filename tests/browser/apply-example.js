// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// apply() and openArea(path), checked and an example to copy: a road applied from the script with a texture new to the area is
// drawn in that texture, not black (the view's palette and the pixels on the road), and a saved area file opens. Run:
// node tests/browser/apply-example.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, 'out'));

/** The mean colour (0 to 255 each) of the `r`-pixel box round page point `at` in screenshot `png`, decoded in a blank page (the
 *  editor's CSP may refuse a data: picture). */
async function colourAt(ed, png, at, r = 6) {
    const blank = await ed.page.context().newPage();
    try {
        return await blank.evaluate(
            async ({ b64, x, y, r }) => {
                const img = new Image();
                img.src = `data:image/png;base64,${b64}`;
                await img.decode();
                const c = document.createElement('canvas');
                c.width = img.width;
                c.height = img.height;
                const g = c.getContext('2d');
                g.drawImage(img, 0, 0);
                const d = g.getImageData(Math.round(x) - r, Math.round(y) - r, 2 * r + 1, 2 * r + 1).data;
                const sum = [0, 0, 0];
                for (let k = 0; k < d.length; k += 4) for (let c = 0; c < 3; c++) sum[c] += d[k + c];
                return sum.map(s => s / (d.length / 4));
            },
            { b64: readFileSync(png).toString('base64'), x: at.x, y: at.y, r },
        );
    } finally {
        await blank.close();
    }
}

const ed = await openEditor();
try {
    await ed.newArea('applytest', { tiles: 4 });
    await ed.frameAll({ top: true });

    // A cobble texture the area hasn't used: the first a road gives it is what drew black when the view's palette was left as it was.
    const texture = await ed.eval(() => {
        const ids = [...window.landscaper.view.library.byId.keys()],
            had = window.landscaper.area().palette;
        return ids.find(id => /cobble/i.test(id) && !had.includes(id)) ?? ids.find(id => !had.includes(id));
    });
    assert.ok(texture, 'a texture the new area has not used');
    const view = await ed.viewBox();
    const shot0 = await ed.screenshot(join(out, 'apply-0-before.png'), { view: true });
    // (page points off the tile lines, then points in the view's own picture)
    const onRoad = await ed.screenPoint(34, 18),
        offRoad = await ed.screenPoint(34, 34);
    const inShot = p => ({ x: p.x - view.x, y: p.y - view.y });
    const grass = await colourAt(ed, shot0, inShot(onRoad)),
        grassBeside = await colourAt(ed, shot0, inShot(offRoad));

    const r = await ed.draw({
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 4, y: 20 },
            { x: 36, y: 20 },
        ],
        width: 6,
        texture,
    });
    assert.ok(Number.isInteger(r.curve), `apply() returns the road's id: ${JSON.stringify(r)}`);
    const state = await ed.eval(t => {
        const v = window.landscaper.view,
            a = window.landscaper.area();
        return {
            palette: a.palette,
            shown: v.paletteShown,
            layers: v.uniforms.uTex.value.image.depth,
            index: a.palette.indexOf(t),
            dirty: v.dirty,
        };
    }, texture);
    assert.ok(state.index > 0, `the road's texture joined the palette: ${state.palette}`);
    assert.equal(state.shown, state.palette.join(','), 'the view draws with the palette as it is now');
    assert.ok(state.layers > state.index, `the view's textures have a layer for the road's (${state.layers} > ${state.index})`);
    assert.equal(state.dirty, null, 'nothing waits to be redrawn');

    const shot1 = await ed.screenshot(join(out, 'apply-1-road.png'), { view: true });
    const road = await colourAt(ed, shot1, inShot(onRoad)),
        beside = await colourAt(ed, shot1, inShot(offRoad));
    const luma = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const apart = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));
    console.log(`grass before ${grass.map(Math.round)}, road ${road.map(Math.round)}, beside it ${beside.map(Math.round)}`);
    assert.ok(luma(road) > 25, `the road isn't black: ${road.map(Math.round)}`);
    assert.ok(apart(road, grass) > 8, `the road isn't the grass it was: ${road.map(Math.round)} vs ${grass.map(Math.round)}`);
    assert.ok(
        apart(beside, grassBeside) < 4,
        `beside the road the grass is as it was: ${beside.map(Math.round)} vs ${grassBeside.map(Math.round)}`,
    );

    // Undo through apply() redraws too.
    await ed.apply({ type: 'undo' });
    assert.equal(await ed.eval(() => window.landscaper.area().curves.length), 0, 'undo took the road back');

    // A saved area file (an older Draw's road and stream), put into the engine and opened, under its own name and another.
    const file = join(here, '../fixtures/draw-before-cliffs.json');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    await ed.openArea(file);
    const opened = await ed.eval(() => ({
        name: window.landscaper.area().name,
        kinds: window.landscaper.area().curves.map(c => c.featureKind),
    }));
    assert.deepEqual(opened, { name: saved.name, kinds: saved.curves.map(c => c.featureKind) }, 'the file opened as saved');
    await ed.drawn();
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, 'apply-2-opened.png'), { view: true });
    await assert.rejects(ed.openArea(file), /has an area drawold already/);
    await ed.openArea(file, { as: 'drawcopy' });
    assert.equal(await ed.eval(() => window.landscaper.area().name), 'drawcopy', 'the file opened under another name');

    console.log(`ok: road in ${texture} drawn in it (not black), undone; ${saved.name} opened from a file; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
