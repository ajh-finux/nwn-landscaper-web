// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge draws its outline on the deck the engine builds: a planks bridge across a gully with its deck set 8 m over the
// banks, which its ramps can't reach in its length, seen at an angle while open. The outline's middle sits on the model's
// deck, not at the Deck value. Run: node tests/browser/bridge-overlay.js [OUT] (README.md here). Exit 1 on a failure.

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
    console.log('ok: the outline follows the deck the engine built');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
