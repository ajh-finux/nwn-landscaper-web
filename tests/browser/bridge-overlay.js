// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge draws its outline on the deck the engine builds: a planks bridge across a gully with its deck set 8 m over the
// banks, which its ramps can't reach in its length, seen at an angle while open. The outline's middle sits on the model's
// deck, not at the Deck value. Then the same as a rope bridge, whose outline sags as the engine's does all along. Run: node tests/browser/bridge-overlay.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
try {
    await ed.newArea('bdeck', { tiles: 6 });
    const ground = await L(() => window.landscaper.area().heightAt(30, 30));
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
    await L(
        ([g]) => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            v.controls.target.set(30, g + 3, sy - 30);
            v.camera.position.set(52, g + 12, sy - 18);
            v.controls.update();
        },
        [ground],
    );
    await ed.settle(10);
    // The model's deck top over the middle (the ramps meet there, well under the Deck value).
    const top = await ed.waitFor(
        g => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            if (!v.bridgeGroup?.children.length) return null;
            v.raycaster.set(v.camera.position.clone().set(30, 200, sy - 30), v.camera.position.clone().set(0, -1, 0));
            const y = v.raycaster.intersectObjects(v.bridgeGroup.children, true)[0]?.point.y;
            return y > g + 4 ? y : null;
        },
        { arg: ground, what: "the high deck's model" },
    );
    // The open bridge's outline, as the Draw overlay has it.
    const o = await L(async () => {
        const t = await import('/js/bridgetool.js');
        return t.bridgeOverlay(window.landscaper.area());
    });
    const mid = o.path.reduce((m, p) => (Math.abs(p.y - 30) < Math.abs(m.y - 30) ? p : m));
    console.log(
        `deck ${deck} m, model top ${top.toFixed(2)} m, outline at the middle ${mid.z.toFixed(2)} m, ends ${o.anchors.map(p => p.z.toFixed(2))}`,
    );
    assert.ok(Math.abs(mid.z - top) < 0.3, `the outline's middle ${mid.z} m on the model's deck ${top} m`);
    assert.ok(deck - top > 1, 'the ramps fall short of the Deck value');
    for (const p of o.anchors) assert.ok(Math.abs(p.z - ground) < 0.2, `an end ${p.z} m at its bank ${ground} m`);
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-overlay.png'), { view: true });
    // The same bridge as rope: its ends far back on the banks keep it from sagging the most it could, and the outline sags
    // as the engine fits it, all along, not that most.
    const planks = await L(() => window.landscaper.view.bridgeGroup.children.map(c => c.uuid).join());
    await ed.setInput('#drawBridgeStyle', 'rope');
    await ed.waitFor(() => window.landscaper.area().bridges[0]?.style === 'rope', { what: 'the bridge turned to rope' });
    await ed.waitFor(
        was => {
            const now = window.landscaper.view.bridgeGroup?.children ?? [];
            return now.length && now.map(c => c.uuid).join() !== was;
        },
        { arg: planks, what: "the rope's model in place of the planks'" },
    );
    const deckAt = y =>
        ed.waitFor(
            ([y, g]) => {
                const v = window.landscaper.view,
                    sy = window.landscaper.area().sizeY;
                if (!v.bridgeGroup?.children.length) return null;
                // The slats' top where the deck is, not a rope's: the highest hit across its middle half.
                let top = null;
                for (const x of [29, 29.5, 30, 30.5, 31]) {
                    v.raycaster.set(v.camera.position.clone().set(x, 200, sy - y), v.camera.position.clone().set(0, -1, 0));
                    const z = v.raycaster.intersectObjects(v.bridgeGroup.children, true)[0]?.point.y;
                    if (z !== undefined) top = Math.min(top ?? z, z);
                }
                return top !== null && top < g + 2 ? top : null;
            },
            { arg: [y, ground], what: `the rope deck's model ${y} m north` },
        );
    const rope = await L(async () => {
        const t = await import('/js/bridgetool.js');
        return t.bridgeOverlay(window.landscaper.area());
    });
    for (const y of [18, 22, 26, 30, 34, 38, 42]) {
        const model = await deckAt(y),
            line = rope.path.reduce((m, p) => (Math.abs(p.y - y) < Math.abs(m.y - y) ? p : m));
        console.log(`rope at y ${y}: model ${model.toFixed(2)} m, outline ${line.z.toFixed(2)} m`);
        assert.ok(Math.abs(line.z - model) < 0.15, `the rope's outline ${line.z} m on its deck ${model} m, ${y} m north`);
    }
    // It lies on the banks and hangs over the gully, its middle well down, not kept up near the banks' height all along.
    const [bank, middle] = [await deckAt(16), await deckAt(30)];
    assert.ok(Math.abs(bank - ground) < 0.1, `on the bank ${bank} m, the ground ${ground} m`);
    assert.ok(bank - middle > 0.5, `sags ${bank - middle} m over the gully`);
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-overlay-rope.png'), { view: true });
    console.log('ok: the outline follows the deck the engine built');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
