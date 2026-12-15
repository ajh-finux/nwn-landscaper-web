// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge bends: a stone bridge laid across a river, Shift+click on its deck adds a bend there, dragged 8 m downstream,
// and the engine builds it round the bend, its deck where the bend is and not on the straight line between its ends. Shift+click
// on the bend takes it away: straight again. Run: node tests/browser/bridge-bends.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
try {
    await ed.newArea('bbends', { tiles: 8 });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 40 },
            { x: 78, y: 40 },
        ],
        width: 18,
        depth: 5,
    });
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.setInput('#drawBridgeStyle', 'arch');
    await ed.frameOn(40, 40, 50, { top: true });
    await ed.dragGround([
        [40, 22],
        [40, 58],
    ]);
    await ed.waitFor(() => window.landscaper.area().bridges[0]?.style === 'arch', { what: 'the stone bridge laid' });
    // Whether the model's deck is over area point (x, y): a ray straight down meets it above the riverbed.
    const deckOver = (x, y) =>
        L(
            ([x, y]) => {
                const v = window.landscaper.view,
                    a = window.landscaper.area();
                if (!v.bridgeGroup?.children.length) return null;
                v.raycaster.set(v.camera.position.clone().set(x, 200, a.sizeY - y), v.camera.position.clone().set(0, -1, 0));
                const hit = v.raycaster.intersectObjects(v.bridgeGroup.children, true)[0];
                return !!hit && hit.point.y > a.heightAt(x, y) + 2;
            },
            [x, y],
        );
    const built = was =>
        ed.waitFor(
            was => {
                const now = window.landscaper.view.bridgeGroup?.children ?? [];
                return now.length && now.map(c => c.uuid).join() !== was ? now.map(c => c.uuid).join() : null;
            },
            { arg: was, what: 'the bridge built again' },
        );
    const first = await built('');
    assert.equal(await deckOver(40, 40), true, 'straight: its deck over the river at its middle');
    // Shift+drag from its middle 8 m east: a bend there, dragged.
    await ed.dragGround(
        [
            [40, 40],
            [48, 40],
        ],
        { modifiers: ['Shift'] },
    );
    const via = await ed.waitFor(() => window.landscaper.area().bridges[0]?.via?.[0] ?? null, { what: 'a bend point' });
    console.log(`bend at ${via.map(v => v.toFixed(1))}`);
    assert.ok(Math.abs(via[0] - 48) < 1 && Math.abs(via[1] - 40) < 1, `the bend where it was dragged: ${via}`);
    const bent = await built(first);
    assert.equal(await deckOver(48, 40), true, 'its deck round the bend');
    assert.equal(await deckOver(40, 40), false, 'not on the straight line between its ends');
    await L(() => {
        const v = window.landscaper.view,
            a = window.landscaper.area(),
            g = a.heightAt(40, 40);
        v.controls.target.set(44, g + 3, a.sizeY - 40);
        v.camera.position.set(78, g + 34, a.sizeY - 10);
        v.controls.update();
    });
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-bends.png'), { view: true });
    // Shift+click on the bend: straight again.
    await ed.frameOn(44, 40, 50, { top: true });
    await ed.clickGround(48, 40, { modifiers: ['Shift'] });
    await ed.waitFor(() => !window.landscaper.area().bridges[0]?.via, { what: 'the bend taken away' });
    await built(bent);
    assert.equal(await deckOver(40, 40), true, 'straight again');
    assert.deepEqual(ed.errors, []);
    console.log('ok: bent round a point and straight again');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
