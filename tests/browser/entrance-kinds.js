// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Entrance tool's kinds: on a slope, a great carved gate placed from the panel, opened with a click, made a cave mouth and
// then narrower from its fields (each one Ctrl+Z), its textures and dressing drawn. Pictures in OUT.
// Run: node tests/browser/entrance-kinds.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
try {
    await ed.newArea('entk', { tiles: 6, start: 'flat', base: 0 });
    // A slope rising north from y = 30 to 9 m.
    await ed.eval(() => {
        const a = window.landscaper.area();
        for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.min(9, Math.max(0, j * 0.625 - 30));
        window.landscaper.view.markDirty({ i0: 0, i1: a.nx - 1, j0: 0, j1: a.ny - 1 });
    });
    await ed.tool('entrance');
    await ed.eval(() => {
        const k = document.getElementById('entKind');
        k.value = 'gate';
        k.dispatchEvent(new Event('change'));
    });
    await ed.frameOn(25, 30, 30);
    await ed.clickGround(25, 33);
    const e = () => ed.eval(() => ({ ...window.landscaper.area().entrances[0] }));
    let g = await e();
    assert.equal(g.kind, 'gate');
    assert.equal(g.closure, 'double');
    assert.equal(g.approach, 'steps');
    assert.ok(g.rise >= 0.9, `steps rise ${g.rise}`);
    await ed.settle(10);
    await ed.screenshot(join(out, 'entrance-gate.png'));
    // Open it and make it a cave mouth: carved again, one undo.
    await ed.clickGround(g.x, g.y);
    await ed.waitFor(() => !document.getElementById('entranceOpen').hidden, { what: 'the entrance opened' });
    await ed.eval(() => {
        const k = document.getElementById('entKind');
        k.value = 'cave';
        k.dispatchEvent(new Event('change'));
    });
    g = await e();
    assert.equal(g.kind, 'cave');
    await ed.setInput('#entWidth', '2.5');
    g = await e();
    assert.equal(g.width, 2.5);
    await ed.settle(10);
    await ed.screenshot(join(out, 'entrance-cave.png'));
    await ed.press('Control+z');
    assert.equal((await e()).width, 4.4);
    await ed.press('Control+z');
    assert.equal((await e()).kind, 'gate');
    await ed.settle(10);
    await ed.screenshot(join(out, 'entrance-undone.png'));
    console.log('entrance kinds: ok');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
