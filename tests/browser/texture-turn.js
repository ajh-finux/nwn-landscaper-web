// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Turn and Mirror as a builder uses them: a texture filled into eight squares with Fill a shape, at each turn plain and
// mirrored, each square its own palette entry (`id~90m`), drawn turned in the view; one undo and redo; Shift-picks into a mix;
// with `--export`, the area exported for the game. Run: node tests/browser/texture-turn.js [OUT] [--texture NAME] [--export]
// (README.md here). Needs a library with a texture that runs one way (LANDSCAPER_TEXTURES; default Rooty road). Exit 1 on a
// failure.

import { strict as assert } from 'node:assert';
import { cpSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = f => args.includes(f);
const value = f => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const out = resolve(args.find((a, k) => !a.startsWith('--') && args[k - 1] !== '--texture') ?? join(here, 'out'));
const name = value('--texture') ?? 'Rooty road';

/** The squares: a column per turn, plain to the south, mirrored to the north; each `size` metres a side, its middle (x, y). */
const size = 10;
const squares = [false, true].flatMap(mirror =>
    [0, 90, 180, 270].map((degrees, k) => ({ degrees, mirror, x: 6.5 + 12.5 * k, y: mirror ? 35 : 13 })),
);

const ed = await openEditor({ engineOpts: { keep: flag('--export') } });
try {
    await ed.newArea('turntest', { tiles: 5 });
    await ed.tool('paint');
    const picked = await ed.texture(name);
    await ed.clickElement('#paintShapeMode');
    // (a hard edge: Softness fades a shape in over its share of the brush's size)
    await ed.setInput('#brushSoftness', 0);
    await ed.frameAll({ top: true });
    for (const s of squares) {
        await ed.clickElement(`#paintTurn${s.degrees}`);
        await ed.setInput('#paintMirror', s.mirror);
        const h = size / 2;
        await ed.dragGround(
            [
                [s.x - h, s.y - h],
                [s.x + h, s.y + h],
            ],
            { modifiers: ['Shift'] },
        );
    }
    const laid = await ed.eval(sq => sq.map(s => window.landscaper.area().textureAt(s.x, s.y)), squares);
    const base = laid[0];
    console.log(`painted ${picked}: ${laid.join(', ')}`);
    assert.deepEqual(
        laid,
        squares.map(s => `${base}${s.degrees || s.mirror ? `~${s.degrees || ''}${s.mirror ? 'm' : ''}` : ''}`),
        'each square its own turn',
    );
    const palette = await ed.eval(() => window.landscaper.area().palette);
    assert.equal(new Set(laid).size, 8);
    assert.ok(laid.every(t => palette.includes(t)));
    // The swatches show the texture as it is laid (the last square's: mirrored, turned 270°).
    await ed.screenshot(join(out, 'turn-panel.png'));
    await ed.screenshot(join(out, 'turn-all.png'), { view: true });
    for (const s of squares) {
        await ed.frameOn(s.x, s.y, size + 2, { top: true });
        await ed.screenshot(join(out, `turn-${s.degrees}${s.mirror ? 'm' : ''}.png`), { view: true });
    }
    // One undo takes the last square back, and redo lays it again.
    await ed.press('Control+z');
    const last = squares.at(-1);
    const undone = await ed.eval(s => window.landscaper.area().textureAt(s.x, s.y), last);
    assert.notEqual(undone, laid.at(-1), 'undone');
    await ed.press('Control+y');
    assert.equal(await ed.eval(s => window.landscaper.area().textureAt(s.x, s.y), last), laid.at(-1), 'redone');
    // Shift-picking turned ground into an empty mix takes its turn for the mix; a pick into a mix already started keeps the mix's.
    await ed.setInput('#brushSoftness', 0);
    await ed.clickElement('#paintMix');
    await ed.clickElement('#mixClear');
    await ed.clickElement('#paintTurn0');
    await ed.setInput('#paintMirror', false);
    const panel = () =>
        ed.eval(() => ({
            turn: [0, 90, 180, 270].find(d => document.getElementById(`paintTurn${d}`).classList.contains('active')),
            mirror: document.getElementById('paintMirror').checked,
            mix: [...document.querySelectorAll('#mixStrip .mix-row')].map(r => r.title.split(' (')[0]),
        }));
    const [first, later] = [squares[5], squares[2]];
    await ed.frameAll({ top: true });
    await ed.clickGround(first.x, first.y, { modifiers: ['Alt', 'Shift'] });
    assert.deepEqual(await panel(), { turn: first.degrees, mirror: true, mix: [name] }, 'the first pick sets the turn');
    await ed.clickElement('#paintTurn0');
    await ed.setInput('#paintMirror', false);
    await ed.clickGround(later.x, later.y, { modifiers: ['Alt', 'Shift'] });
    assert.deepEqual(await panel(), { turn: 0, mirror: false, mix: [name] }, 'a later pick keeps the turn');
    await ed.press('Escape');
    await ed.saved();
    if (flag('--export')) {
        await ed.clickElement('#btnExport');
        await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
        await ed.clickElement('#exportGo');
        await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
            timeout: 30 * 60 * 1000,
            every: 2000,
            what: 'the export',
        });
        const user = join(dirname(ed.engine.log), 'user');
        cpSync(user, join(out, 'turn-export'), { recursive: true });
        console.log(`exported: ${join(out, 'turn-export')} (squares at ${squares.map(s => `${s.x},${s.y}`).join(' ')})`);
    }
    console.log(`stills in ${out}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
