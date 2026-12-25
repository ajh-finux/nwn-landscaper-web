// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Entrance panel's Rock row: a cave mouth carved into a slope, opened, its rock picked from the texture library (carved
// again in it, one Ctrl+Z), and no Rock row for a built kind. Pictures in OUT.
// Run: node tests/browser/entrance-rock.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
try {
    await ed.newArea('entr', { tiles: 6, start: 'flat', base: 0 });
    // A slope rising north from y = 30 to 9 m.
    await ed.eval(() => {
        const a = window.landscaper.area();
        for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.min(9, Math.max(0, j * 0.625 - 30));
        window.landscaper.view.markDirty({ i0: 0, i1: a.nx - 1, j0: 0, j1: a.ny - 1 });
    });
    await ed.tool('entrance');
    const rows = () =>
        ed.eval(() => [...document.querySelectorAll('#entTextures .bridge-texture > span:first-child')].map(s => s.textContent));
    assert.deepEqual(await rows(), ['Rock'], 'a cave mouth has a Rock row');
    await ed.frameOn(25, 30, 30);
    await ed.clickGround(25, 33);
    const e = () => ed.eval(() => ({ ...window.landscaper.area().entrances[0] }));
    const first = await e();
    assert.equal(first.kind, 'cave');
    assert.ok(first.rock, `carved with a rock: ${first.rock}`);
    await ed.settle(10);
    await ed.screenshot(join(out, 'rock-first.png'));
    await ed.clickGround(first.x, first.y);
    await ed.waitFor(() => !document.getElementById('entranceOpen').hidden, { what: 'the entrance opened' });
    // Pick another rock from the library's.
    await ed.clickElement('#entTextures .bridge-texture-pick');
    await ed.waitFor(() => document.querySelectorAll('.bridge-picker-tile').length > 1, { what: 'the rock picker filled' });
    await ed.screenshot(join(out, 'rock-picker.png'));
    const picked = await ed.eval(was => {
        const tile = [...document.querySelectorAll('.bridge-picker-tile')].find(t => t.dataset.texture && t.dataset.texture !== was);
        tile.click();
        return tile.dataset.texture;
    }, first.rock);
    const now = await e();
    assert.equal(now.rock, picked);
    const painted = await ed.eval(() => window.landscaper.area().palette.includes(window.landscaper.area().entrances[0].rock));
    assert.ok(painted, 'the new rock is in the palette: its cut walls are painted with it');
    assert.match(await ed.eval(() => document.querySelector('#entTextures .bridge-texture-name').textContent), /\S/);
    await ed.settle(10);
    await ed.screenshot(join(out, 'rock-picked.png'));
    await ed.press('Control+z');
    assert.equal((await e()).rock, first.rock, 'undone');
    // A built kind has its parts' rows and no Rock row.
    await ed.eval(() => {
        const k = document.getElementById('entKind');
        k.value = 'gate';
        k.dispatchEvent(new Event('change'));
    });
    assert.ok(!(await rows()).includes('Rock'), `a gate's rows: ${await rows()}`);
    assert.equal((await e()).rock, first.rock, "a gate keeps the cave's rock");
    console.log(`entrance rock: ok (${first.rock} -> ${picked})`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
