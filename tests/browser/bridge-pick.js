// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge takes a bridge by its model: a long bridge across a gully, its deck set 8 m over the banks (as a kit's can be)
// and ramped up to as high as its length allows, seen at an angle, is opened with a click on its deck, where the ground under the pointer is far past the bridge, then dragged by
// its deck 3 m east and follows the pointer. Run: node tests/browser/bridge-pick.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** Where area point (x, y) `z` metres up is on the page. */
const pageAt = (x, y, z) => L(([x, y, z]) => window.landscaper.view.screenAt(x, y, z), [x, y, z]);
const bridges = () => L(() => window.landscaper.area().bridges.map(b => ({ ...b })));
try {
    await ed.newArea('bpick', { tiles: 6 });
    const ground = await L(() => window.landscaper.area().heightAt(30, 30));
    // A dry gully 3 m deep across the middle, west to east.
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 30 },
            { x: 58, y: 30 },
        ],
        width: 10,
        depth: 3,
    });
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.frameOn(30, 30, 50);
    await ed.dragGround([
        [30, 14],
        [30, 46],
    ]);
    const deck = Math.round((ground + 8) * 100) / 100;
    await ed.setInput('#drawBridgeDeck', deck);
    await ed.waitFor(d => window.landscaper.area().bridges[0]?.deck === d, { arg: deck, what: 'the deck 8 m up' });
    await ed.press('Escape');
    // At an angle from the south-east, a little above the deck.
    await L(
        ([g]) => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            v.controls.target.set(30, g + 5, sy - 30);
            v.camera.position.set(48, g + 16, sy - 10);
            v.controls.update();
        },
        [ground],
    );
    await ed.settle(10);
    // The deck's top over the gully's middle, where a ray straight down meets the model (the engine ramps it up from the banks).
    const top = await ed.waitFor(
        g => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            if (!v.bridgeGroup?.children.length) return null;
            v.raycaster.set(v.camera.position.clone().set(30, 200, sy - 30), v.camera.position.clone().set(0, -1, 0));
            // (the high deck's model, not the one at the bank's height it was laid with)
            const y = v.raycaster.intersectObjects(v.bridgeGroup.children, true)[0]?.point.y;
            return y > g + 4 ? y : null;
        },
        { arg: ground, what: "the high deck's model" },
    );
    assert.ok(top > ground + 4, `the deck ${top} m, well over the gully (${ground - 3} m)`);
    const mid = await pageAt(30, 30, top);
    // (the high model, come from the engine, under the pointer)
    await ed.waitFor(([x, y]) => window.landscaper.view.pickBridge(x, y)?.id === 1, {
        arg: [mid.x, mid.y],
        what: 'the high deck under the pointer',
    });
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-pick-before.png'), { view: true });
    // The ground under the pointer is well past the bridge's footprint (x 27 to 33, y 13 to 47): a click there used to start a new bridge.
    const under = await L(([x, y]) => window.landscaper.view.pick(x, y), [mid.x, mid.y]);
    assert.ok(Math.abs(under.x - 30) > 3 || Math.abs(under.y - 30) > 17, `the ground under the deck: ${JSON.stringify(under)}`);
    console.log(
        `deck at page ${Math.round(mid.x)}, ${Math.round(mid.y)}; the ground there is (${under.x.toFixed(1)}, ${under.y.toFixed(1)})`,
    );

    const m = ed.page.mouse;
    await m.move(mid.x, mid.y);
    await m.down();
    await m.up();
    await ed.settle(10);
    // (open: its Delete button shows)
    assert.equal(await L(() => document.getElementById('drawDelete').hidden), false, 'the bridge is open');
    assert.equal((await bridges()).length, 1, 'no new bridge');
    await ed.screenshot(join(out, 'bridge-pick-open.png'), { view: true });

    // Dragged by its deck to where the deck 3 m east is on the page: it goes there.
    const east = await pageAt(33, 30, top);
    await m.move(mid.x, mid.y);
    await m.down();
    await m.move(east.x, east.y, { steps: 8 });
    await m.up();
    await ed.settle(10);
    const [b] = await bridges();
    assert.ok(Math.abs(b.from[0] - 33) < 0.3 && Math.abs(b.to[0] - 33) < 0.3 && Math.abs(b.from[1] - 14) < 0.3, JSON.stringify(b));
    assert.equal(b.deck, deck);
    await ed.waitFor(([x, y]) => window.landscaper.view.pickBridge(x, y)?.id === 1, { arg: [east.x, east.y], what: 'the moved model' });
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-pick-moved.png'), { view: true });
    console.log(`ok: the high deck opened from its model and dragged with the pointer: ${JSON.stringify(b)}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
