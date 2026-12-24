// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The driver's retry when the view's WebGL context is lost (driver.js screenshot()): the context lost on purpose, a screenshot
// still comes back drawn, from the camera where it was; lost again after that, the next one is tried once more. A view drawing
// nothing with its context alive fails, and an undo after a reload fails saying why. Run: node tests/browser/lost-view.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const lose = () => L(() => window.landscaper.view.renderer.forceContextLoss());
const camera = () => L(() => window.landscaper.view.camera.position.toArray().map(v => Math.round(v * 100) / 100));
try {
    await ed.newArea('lostview', { tiles: 4, start: 'hills' });
    await ed.frameOn(20, 20, 30);
    const before = await camera();
    await ed.screenshot(join(out, 'lost-view-1-before.png'), { view: true });
    for (const n of [2, 3]) {
        await lose();
        assert.ok(await L(() => window.landscaper.view.renderer.getContext().isContextLost()), 'the context is lost');
        await ed.screenshot(join(out, `lost-view-${n}-after.png`), { view: true });
        assert.ok(!(await L(() => window.landscaper.view.renderer.getContext().isContextLost())), 'drawing again');
        assert.deepEqual(await camera(), before, 'the camera where it was');
    }
    // A view that draws nothing with its context alive is a bug: it fails, not loaded again.
    await L(() => {
        window.landscaper.view.scene.visible = false;
        // (the notice that there is no graphics card covers more of the view than a blank one may show)
        document.getElementById('softGpu').hidden = true;
    });
    await assert.rejects(ed.screenshot(join(out, 'lost-view-4-hidden.png'), { view: true }), /the view drew nothing/);
    await L(() => {
        window.landscaper.view.scene.visible = true;
    });
    // The reloads took the undo history: an undo says so rather than waiting for a change that can't come.
    await assert.rejects(ed.press('Control+z'), /needs the undo history, but the page was loaded again/);
    console.log(
        'ok: a lost view loaded again and taken once more, twice over; a blank one with its context alive fails; undo after says why',
    );
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
