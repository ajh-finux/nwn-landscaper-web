// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Replace… as a builder uses it: two textures filled side by side, the first replaced over the whole area with a third
// (a soft edge where it meets the second, the band past the edge too), taken back with one undo, then replaced inside an outline with a mix. Run: node
// tests/browser/texture-replace.js [OUT] (README.md here). Screenshots in OUT; exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, 'out'));

const ed = await openEditor();
try {
    await ed.newArea('reptest', { tiles: 4 });
    await ed.tool('paint');
    const names = await ed.eval(() =>
        [...document.querySelectorAll('#paletteBody button.swatch')].map(e => e.title.replace(/ \(.*\)$/, '')),
    );
    const [a, b, c, d] = [...new Set(names)].filter((n, k, all) => all.indexOf(n) === k).slice(0, 4);
    assert.ok(d, `four textures in the library: ${names.join(', ')}`);
    await ed.clickElement('#paintShapeMode');
    await ed.setInput('#brushSoftness', 0);
    await ed.frameAll({ top: true });
    const fillRect = async (name, x0, y0, x1, y1) => {
        await ed.texture(name);
        await ed.dragGround(
            [
                [x0, y0],
                [x1, y1],
            ],
            { modifiers: ['Shift'] },
        );
    };
    await fillRect(a, 1, 1, 22, 39);
    await fillRect(b, 22, 1, 39, 39);
    const tex = (x, y) => ed.eval(([x, y]) => window.landscaper.area().textureAt(x, y), [x, y]);
    const A = await tex(10, 20),
        B = await tex(30, 20);
    assert.notEqual(A, B);
    await ed.screenshot(join(out, 'replace-0-before.png'), { view: true });

    // Whole area, one texture, a 3 m soft edge.
    await ed.clickElement('#paintBrushMode');
    await ed.texture(c);
    await ed.clickElement('#btnReplace');
    await ed.setInput('#replaceFade', 3);
    await ed.clickGround(10, 20);
    await ed.waitFor(() => !document.getElementById('btnReplace').classList.contains('active'), { what: 'Replace to finish' });
    const C = await tex(10, 20);
    assert.notEqual(C, A, 'replaced');
    const left = await ed.eval(id => {
        const ar = window.landscaper.area(),
            k = ar.palette.indexOf(id);
        return ar.materials.filter(m => m === k).length;
    }, A);
    assert.equal(left, 0, 'none of the old texture left');
    assert.equal(await tex(32, 20), B, 'the other texture beyond the soft edge');
    const band = await ed.eval(id => {
        const ar = window.landscaper.area(),
            b = ar.band;
        return b.materials[(b.n + 20) * b.nx + b.n - 2] === ar.palette.indexOf(id);
    }, C);
    assert.ok(band, 'the band past the west edge too');
    await ed.screenshot(join(out, 'replace-1-whole.png'), { view: true });
    await ed.screenshot(join(out, 'replace-1-panel.png'));
    console.log(`replaced ${a} with ${c}: ${await ed.eval(() => document.getElementById('statusMsg').textContent)}`);

    await ed.press('Control+z');
    assert.equal(await tex(10, 20), A, 'one undo takes it back');

    // Inside an outline, with a mix.
    await ed.clickElement('#paintMix');
    await ed.clickElement('#mixClear');
    await ed.texture(c);
    await ed.texture(d);
    await ed.clickElement('#paintShapeMode');
    await ed.clickElement('#btnReplace');
    await ed.dragGround(
        [
            [5, 5],
            [30, 25],
        ],
        { modifiers: ['Shift'] },
    );
    await ed.clickGround(10, 15);
    await ed.waitFor(() => !document.getElementById('btnReplace').classList.contains('active'), { what: 'Replace to finish' });
    assert.notEqual(await tex(10, 15), A, 'inside the outline');
    assert.equal(await tex(10, 32), A, 'outside it');
    assert.equal(await tex(28, 15), B, 'another texture inside the outline stays');
    await ed.screenshot(join(out, 'replace-2-shape-mix.png'), { view: true });
    console.log('ok');
} finally {
    await ed.close();
}
