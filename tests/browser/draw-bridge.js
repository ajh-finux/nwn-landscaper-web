// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge on a new area with a stream and a dry gully: one bridge dragged across each, the engine's models of both shown
// in the 3D view; one opened with a click and turned to a stone arch from the panel, dragged to move it, taken away with
// Delete, and each step undone with Ctrl+Z; the gully's turned to rope (Deck greyed out); then the stream's built of a stand-in kit from the server's bridge_kits.json. The area
// file is left in OUT (bridges.json) for an export. Run: node tests/browser/draw-bridge.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
// A stand-in bridge kit of stock placeables (benches at the banks, tables between), for the engine this starts.
mkdirSync(out, { recursive: true });
const piece = (model, deck) => ({ model, deck, width: 4 });
const kit = { id: 'stand-in', name: 'Stand-in kit', axis: 'x' };
writeFileSync(
    join(out, 'bridge_kits.json'),
    JSON.stringify([{ ...kit, start: piece('plc_x0_ben', 0.5), middle: piece('plc_m05', 0.9), end: piece('plc_x0_ben', 0.5) }]),
);
const ed = await openEditor({ engineOpts: { env: { LANDSCAPER_BRIDGE_KITS: join(out, 'bridge_kits.json') } } });
const L = (f, arg) => ed.eval(f, arg);
/** The camera at area point `from` ([x, y, height]) looking at `at`, then a picture of the view, the bridge open let go first so
 *  its outline doesn't hide it. */
const look = async (name, from, at) => {
    await ed.press('Escape');
    await L(
        ([f, t]) => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            v.controls.target.set(t[0], t[2], sy - t[1]);
            v.camera.position.set(f[0], f[2], sy - f[1]);
            v.controls.update();
        },
        [from, at],
    );
    await ed.settle(20);
    await ed.screenshot(join(out, `${name}.png`), { view: true });
};
const bridges = () => L(() => window.landscaper.area().bridges.map(b => ({ ...b })));
/** Waits until the view shows `n` bridge models, as the engine made them. */
const shown = n =>
    ed.waitFor(n => (window.landscaper.view.bridgeGroup?.children.length ?? 0) === n, { arg: n, what: `${n} bridge models in view` });
try {
    await ed.newArea('bridges', { tiles: 6 });
    const ground = await L(() => window.landscaper.area().heightAt(30, 30));
    // A stream holding water across the south, and a dry gully 3 m deep across the north.
    const stream = (y, width, depth, level) => ({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y },
            { x: 58, y },
        ],
        width,
        depth,
        ...(level !== undefined && { level }),
    });
    await ed.apply(stream(18, 6, 1.5, ground - 0.3));
    await ed.apply(stream(42, 10, 3));
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    assert.equal(await L(() => document.getElementById('drawBridgeFields').hidden), false, 'the Bridge fields show');
    await ed.frameOn(30, 30, 50);
    await ed.dragGround([
        [30, 10],
        [30, 26],
    ]);
    // (the one laid stays open, and the panel's fields would change it: Escape lets it go first)
    await ed.press('Escape');
    await ed.setInput('#drawBridgeWidth', 5);
    await ed.dragGround([
        [24, 34],
        [24, 50],
    ]);
    const laid = await bridges();
    assert.equal(laid.length, 2, JSON.stringify(laid));
    assert.deepEqual(
        laid.map(b => [b.width, b.style, b.rails]),
        [
            [4, 'planks', true],
            [5, 'planks', true],
        ],
    );
    for (const b of laid) assert.ok(Math.abs(b.deck - ground) < 0.05, `the deck level with the banks: ${b.deck} against ${ground}`);
    await shown(2);
    await ed.settle(20);
    await ed.screenshot(join(out, 'bridge-planks.png'), { view: true });
    await look('bridge-planks-stream', [44, 10, ground + 4], [30, 18, ground - 1]);
    await look('bridge-planks-gully', [38, 36, ground + 1], [24, 42, ground - 2]);
    await ed.frameOn(30, 30, 50);

    // Opened with a click on its deck: the panel shows its fields, and changes it.
    await ed.clickGround(24, 42);
    assert.equal(await L(() => document.getElementById('drawBridgeWidth').value), '5');
    await ed.setInput('#drawBridgeStyle', 'arch');
    await ed.waitFor(() => window.landscaper.area().bridges[1].style === 'arch', { what: 'the bridge turned to stone' });
    await shown(2);
    await ed.settle(20);
    await ed.screenshot(join(out, 'bridge-arch.png'), { view: true });
    await look('bridge-arch-gully', [38, 36, ground + 1], [24, 42, ground - 2]);
    await ed.frameOn(30, 30, 50);
    await ed.clickGround(24, 42);
    // Dragged by its middle: moved 6 m east, its length and deck as they were.
    await ed.dragGround([
        [24, 42],
        [30, 42],
    ]);
    const moved = (await bridges())[1];
    assert.ok(Math.abs(moved.from[0] - 30) < 0.5 && Math.abs(moved.to[0] - 30) < 0.5, JSON.stringify(moved));
    // Delete takes it away; Ctrl+Z puts it back, then where it was, then planks again.
    await ed.press('Delete');
    assert.equal((await bridges()).length, 1);
    await shown(1);
    await ed.press('Control+z');
    assert.equal((await bridges()).length, 2);
    await ed.press('Control+z');
    assert.ok(Math.abs((await bridges())[1].from[0] - 24) < 0.01, 'back where it was');
    await ed.press('Control+z');
    assert.equal((await bridges())[1].style, 'planks');
    await shown(2);
    // Rope: Deck greyed out, as it hangs from bank to bank; back to planks, Deck again.
    await ed.press('Escape');
    await ed.clickGround(24, 42);
    await ed.setInput('#drawBridgeStyle', 'rope');
    await ed.waitFor(() => window.landscaper.area().bridges[1].style === 'rope', { what: 'the bridge turned to rope' });
    assert.equal(await L(() => document.getElementById('drawBridgeDeck').disabled), true, 'a rope bridge has no deck height');
    await shown(2);
    await ed.settle(20);
    await ed.screenshot(join(out, 'bridge-rope-panel.png'));
    await look('bridge-rope-gully', [38, 36, ground + 1], [24, 42, ground - 2]);
    await ed.frameOn(30, 30, 50);
    await ed.clickGround(24, 42);
    await ed.setInput('#drawBridgeStyle', 'planks');
    await ed.waitFor(() => window.landscaper.area().bridges[1].style === 'planks', { what: 'the bridge back to planks' });
    assert.equal(await L(() => document.getElementById('drawBridgeDeck').disabled), false);
    // The server's kit is in Style after the three styles; the stream's bridge built of it, as wide as its pieces.
    await ed.press('Escape');
    await ed.clickGround(30, 18);
    const styles = await L(() => [...document.getElementById('drawBridgeStyle').options].map(o => o.value));
    assert.deepEqual(styles, ['planks', 'arch', 'rope', 'kit:stand-in']);
    await ed.setInput('#drawBridgeStyle', 'kit:stand-in');
    await ed.waitFor(() => window.landscaper.area().bridges[0].style === 'kit:stand-in', { what: 'the bridge built of the kit' });
    assert.equal(await L(() => document.getElementById('drawBridgeWidth').disabled), true, "a kit's width is its own");
    await shown(2);
    await look('bridge-kit-stream', [44, 10, ground + 4], [30, 18, ground - 1]);
    // In the save the engine exports from.
    const saved = await L(() => JSON.stringify(window.landscaper.area().toJSON()));
    assert.equal(JSON.parse(saved).bridges.length, 2);
    // (the area file, for `landscaper export` and a look at what it bakes)
    writeFileSync(join(out, 'bridges.json'), saved);
    console.log('ok: two bridges laid, shown, changed, moved, taken away and put back, one turned to rope, and one built of a kit');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
