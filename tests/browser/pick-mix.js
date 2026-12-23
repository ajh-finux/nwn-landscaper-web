// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Pick the mix as a builder uses it: a mix of two textures (one weighing three times the other) brushed over the
// area, the panel put back to one texture, then Pick the mix clicked on that ground: the mix comes back on with both textures,
// the heavier about three quarters. Shift+I does the same. Run: node tests/browser/pick-mix.js [OUT] (README.md here).
// Screenshots in OUT; exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, 'out'));

const ed = await openEditor();
try {
    await ed.newArea('picktest', { tiles: 4 });
    await ed.tool('paint');
    const names = await ed.eval(() =>
        [...document.querySelectorAll('#paletteBody button.swatch')].map(e => e.title.replace(/ \(.*\)$/, '')),
    );
    const [a, b] = [...new Set(names)].slice(1, 3);
    assert.ok(b, `two textures in the library: ${names.join(', ')}`);
    await ed.frameAll({ top: true });
    await ed.clickElement('#paintMix');
    await ed.clickElement('#mixClear');
    await ed.texture(a);
    await ed.texture(b);
    // a at 2, b at 6: a quarter and three quarters.
    await ed.setInput('#mixStrip .mix-row:nth-child(1) input', 2);
    await ed.setInput('#mixStrip .mix-row:nth-child(2) input', 6);
    await ed.setInput('#brushSize', 12);
    await ed.setInput('#brushStrength', 1);
    for (const y of [6, 14, 22, 30, 36])
        await ed.dragGround([
            [2, y],
            [38, y],
        ]);
    await ed.screenshot(join(out, 'pick-mix-0-painted.png'), { view: true });

    const mixNow = () =>
        ed.eval(() => {
            const rows = [...document.querySelectorAll('#mixStrip .mix-row')];
            return {
                on: document.getElementById('paintMix').classList.contains('active'),
                rows: rows.map(r => [r.querySelector('.name').textContent, r.querySelector('output').textContent]),
                say: document.getElementById('statusMsg').textContent,
            };
        });
    const check = got => {
        assert.ok(got.on, 'Mix on');
        assert.equal(got.rows.length, 2, JSON.stringify(got));
        assert.equal(got.rows[0][0], b, 'the heavier first');
        const share = Number.parseInt(got.rows[0][1], 10);
        assert.ok(share >= 66 && share <= 84, `the heavier at about 75%: ${got.rows[0][1]}`);
    };

    // (the pick measures the ground under the brush: a large one sees enough patches to show the weights)
    await ed.setInput('#brushSize', 25);
    await ed.clickElement('#paintOne');
    await ed.clickElement('#btnPickMix');
    await ed.clickGround(20, 20);
    const got = await mixNow();
    check(got);
    assert.ok(!(await ed.eval(() => document.getElementById('btnPickMix').classList.contains('active'))), 'one pick, then off');
    console.log(got.rows.map(r => r.join(' ')).join(', '));
    await ed.screenshot(join(out, 'pick-mix-1-picked.png'));

    await ed.clickElement('#paintOne');
    await ed.press('Shift+I');
    await ed.clickGround(20, 20);
    check(await mixNow());
    console.log('ok');
} finally {
    await ed.close();
}
