// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The brush ring under the pointer stays drawn as the pointer and the camera move, and a stroke ends when its button comes up
// (plenarius/nwn-landscaper#247): the ring's first place must not decide whether three.js draws it later, and a right-click
// in the middle of a stroke must not leave it painting under the pointer. Run: node tests/browser/brush-ring.js [OUT]. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
// Is the ring drawn: shown, and drawn by three.js in the last frames (onBeforeRender runs only for what passes its culling).
const ring = async () => {
    await ed.eval(() => {
        const c = window.landscaper.view.cursor;
        c.userData.frames = 0;
        c.onBeforeRender = () => c.userData.frames++;
    });
    await ed.settle(4);
    return ed.eval(() => {
        const v = window.landscaper.view,
            c = v.cursor,
            s = c.geometry.boundingSphere;
        return { visible: c.visible, drawnFrames: c.userData.frames, sphere: s && [s.center.x, s.center.z, s.radius].map(Math.round) };
    });
};
try {
    await ed.newArea('ringtest', { tiles: 8 });
    await ed.tool('raise');
    // The ring at the area's south-west, then the camera on the north-east corner and the pointer there.
    for (const [x, y] of [
        [12, 12],
        [68, 68],
        [40, 12],
        [12, 68],
    ]) {
        await ed.frameOn(x, y, 30, { top: true });
        const p = await ed.screenPoint(x, y);
        await ed.page.mouse.move(p.x, p.y);
        await ed.settle(4);
        const r = await ring();
        await ed.screenshot(join(out, `ring-${x}-${y}.png`), { view: true });
        assert.ok(r.visible && r.drawnFrames > 0, `the ring is drawn at ${x}, ${y}: ${JSON.stringify(r)}`);
        // A stroke there, then the ring is still drawn.
        await ed.dragGround([
            [x - 3, y],
            [x + 3, y],
        ]);
        await ed.page.mouse.move(p.x + 5, p.y + 5);
        await ed.settle(4);
        const s = await ring();
        assert.ok(s.visible && s.drawnFrames > 0, `the ring is drawn after a stroke at ${x}, ${y}: ${JSON.stringify(s)}`);
    }

    // A stroke with a right-click in it (the view turns on the right button), let go over the tool panel: it ends there, and
    // the ground the pointer passes over afterwards stays as it was.
    const m = ed.page.mouse,
        h = (x, y) => ed.eval(([x, y]) => window.landscaper.area().heightAt(x, y), [x, y]);
    await ed.frameOn(40, 40, 60, { top: true });
    const nav = await ed.eval(() => {
        const r = document.getElementById('tools').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.bottom - 10 };
    });
    for (const [name, end] of [
        ['let go over the tool panel', async () => m.move(nav.x, nav.y, { steps: 5 })],
        [
            'a right-click, then let go over the tool panel',
            async () => {
                await m.down({ button: 'right' });
                await m.up({ button: 'right' });
                await m.move(nav.x, nav.y, { steps: 5 });
            },
        ],
    ]) {
        const a = await ed.screenPoint(25, 30);
        await m.move(a.x, a.y);
        await m.down();
        await ed.settle(5);
        await end();
        await m.up();
        await ed.settle(3);
        const before = await h(55, 50),
            b = await ed.screenPoint(55, 50);
        await m.move(b.x, b.y, { steps: 10 });
        await ed.settle(20);
        assert.equal(await h(55, 50), before, `${name}: the stroke ended, and the ground under the pointer after it is as it was`);
        await ed.press('Control+z');
    }
    console.log('brush ring: ok');
} catch (e) {
    await ed.screenshot(join(out, 'ring-failed.png'), { view: true }).catch(() => {});
    console.error(e.message);
    process.exitCode = 1;
} finally {
    await ed.close();
}
