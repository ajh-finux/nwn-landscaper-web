// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The camera after a press whose release the orbit controls never saw, and its orbit point on the ground (view.js
// dropLostPointers, anchorTarget). A still right-click with the Select tool opens its menu and takes the release; the controls
// kept the pointer, ignored the wheel and every press after it, and turned the view as the pointer moved with no button down.
// Then a release taken by any listener, and the window losing focus mid-drag. Last, the orbit point drifted a metre from the
// camera by zooming and panning: put back on the ground in view at the next move. Run: node tests/browser/camera-pointers.js
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { openEditor } from './driver.js';

const ed = await openEditor({ width: 1280, height: 800 });
const m = ed.page.mouse;
const camera = () =>
    ed.eval(() => {
        const v = window.landscaper.view,
            c = v.controls;
        return {
            pointers: c._pointers.length,
            state: c.state,
            position: v.camera.position.toArray(),
            target: c.target.toArray(),
            distance: v.camera.position.distanceTo(c.target),
        };
    });
const moved = (a, b) => Math.hypot(...a.position.map((p, i) => p - b.position[i]));
/** Waits until the controls hold no pointer (the guard lets go after the release's own listeners). */
const released = what => ed.waitFor(() => window.landscaper.view.controls._pointers.length === 0, { timeout: 5000, what });
try {
    await ed.newArea('camptr', { tiles: 4 });
    await ed.frameAll();
    // A still right-click with the Select tool: its menu.
    await ed.tool('select');
    // (the middle of the view's part no panel covers, 120 by 80 px round it free)
    const [cx, cy] = await ed.eval(() => {
        const c = window.landscaper.view.renderer.domElement,
            r = c.getBoundingClientRect(),
            free = (x, y) => [-1, 0, 1].every(i => [-1, 0, 1].every(k => document.elementFromPoint(x + i * 120, y + k * 80) === c));
        let best = null;
        for (let y = r.top + 100; y < r.bottom - 100; y += 20)
            for (let x = r.left + 140; x < r.right - 140; x += 20) {
                const d = Math.hypot(x - (r.left + r.right) / 2, y - (r.top + r.bottom) / 2);
                if (free(x, y) && (!best || d < best[2])) best = [x, y, d];
            }
        if (!best) throw new Error('no part of the view free of panels');
        return best;
    });
    await m.move(cx, cy);
    await m.down({ button: 'right' });
    await m.up({ button: 'right' });
    await released('the controls let go of the right-click the Select menu took');
    await ed.press('Escape');
    let before = await camera();
    assert.equal(before.state, -1, 'the controls are idle after the right-click');
    // The pointer moving with no button down doesn't turn the view.
    await m.move(cx - 120, cy + 60, { steps: 6 });
    await ed.settle(30);
    let after = await camera();
    assert.ok(moved(before, after) < 1e-3, `a hover doesn't move the camera (${moved(before, after)} m)`);
    // The wheel zooms (over the view, not the Select tool's panels).
    await m.move(cx - 100, cy, { steps: 4 });
    await ed.settle(30);
    before = await camera();
    await m.wheel(0, -300);
    await ed.settle(40);
    after = await camera();
    assert.ok(after.distance < before.distance * 0.95, `the wheel zooms in (${before.distance} -> ${after.distance})`);

    // A release any listener takes before the document's.
    await ed.eval(() => {
        const c = window.landscaper.view.renderer.domElement;
        const take = e => {
            e.stopImmediatePropagation();
            c.removeEventListener('pointerup', take, true);
        };
        c.addEventListener('pointerup', take, true);
    });
    before = await camera();
    await m.move(cx, cy);
    await m.down({ button: 'middle' });
    await m.move(cx + 40, cy + 40, { steps: 4 });
    await m.up({ button: 'middle' });
    await released('the controls let go of a release taken at the canvas');
    // A middle-drag after it pans.
    before = await camera();
    await m.move(cx, cy);
    await m.down({ button: 'middle' });
    await m.move(cx - 120, cy - 80, { steps: 6 });
    await m.up({ button: 'middle' });
    await ed.settle(40);
    after = await camera();
    assert.ok(moved(before, after) > 1, `a middle-drag pans after a lost release (${moved(before, after)} m)`);

    // The window losing focus mid-drag: no release comes.
    await m.move(cx, cy);
    await m.down({ button: 'right' });
    await m.move(cx + 30, cy, { steps: 3 });
    await ed.eval(() => window.dispatchEvent(new Event('blur')));
    await released('the controls let go when the window loses focus');
    await m.up({ button: 'right' });

    // The orbit point a metre off the camera, up in the air: the next notch of the wheel zooms toward the ground in view.
    await ed.frameAll();
    await ed.eval(() => {
        const v = window.landscaper.view,
            c = v.controls,
            dir = c.target.clone().sub(v.camera.position).normalize();
        c.target.copy(v.camera.position).addScaledVector(dir, 1);
        c.update();
    });
    before = await camera();
    await m.move(cx, cy);
    await m.wheel(0, 100);
    await ed.settle(40);
    after = await camera();
    assert.ok(after.distance > 20, `the orbit point is back on the ground in view (${after.distance} m away)`);
    assert.ok(moved(before, after) > 1, `a notch of the wheel moves the camera metres, not centimetres (${moved(before, after)} m)`);
    // After Focus, the wheel zooms toward what it focused on (3 m up), not the ground behind it; a pan lets it go.
    await ed.eval(async () => {
        const { focusAt } = await import('/js/selectview.js');
        focusAt(window.landscaper.view, 20, 20, window.landscaper.area().groundAt(20, 20) + 3, 6);
    });
    const held = (await camera()).target;
    await m.move(cx, cy);
    await m.wheel(0, -100);
    await ed.settle(40);
    after = await camera();
    assert.ok(Math.hypot(...after.target.map((t, i) => t - held[i])) < 1e-6, 'the wheel after Focus keeps the focused point');
    await m.down({ button: 'middle' });
    await m.move(cx + 10, cy + 10, { steps: 2 });
    await m.up({ button: 'middle' });
    await ed.settle(40);
    const ground = await ed.eval(() => {
        const v = window.landscaper.view,
            a = window.landscaper.area(),
            t = v.controls.target;
        return t.y - a.heightAt(t.x, a.sizeY - t.z);
    });
    assert.ok(Math.abs(ground) < 0.5, `a pan after Focus puts the point back on the ground (${ground} m off it)`);
    // Framing (F) lets a Focus point go too.
    await ed.eval(async () => {
        const { focusAt } = await import('/js/selectview.js');
        focusAt(window.landscaper.view, 20, 20, window.landscaper.area().groundAt(20, 20) + 3, 6);
    });
    await ed.frameAll();
    assert.equal(await ed.eval(() => window.landscaper.view.targetHeld), false, 'framing lets the Focus point go');
    console.log('ok: the camera lets go of lost releases and orbits the ground in view');
} catch (err) {
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
