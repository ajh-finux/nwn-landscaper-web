// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge: a stone bridge across a wide river on three arches, with two piers in the riverbed and a cutwater either side
// of each, as the engine builds it. Arches shows only for the stone style; with one arch there are no piers. Run:
// node tests/browser/bridge-piers.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
try {
    await ed.newArea('bpiers', { tiles: 8 });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 40 },
            { x: 78, y: 40 },
        ],
        width: 26,
        depth: 6,
    });
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.frameOn(40, 40, 60);
    await ed.dragGround([
        [40, 18],
        [40, 62],
    ]);
    await ed.waitFor(() => window.landscaper.area().bridges.length === 1, { what: 'the bridge laid' });
    const shown = () => L(() => !document.getElementById('drawBridgeArchesRow').hidden);
    assert.equal(await shown(), false, 'planks have no arches');
    await ed.setInput('#drawBridgeStyle', 'arch');
    await ed.waitFor(() => window.landscaper.area().bridges[0]?.style === 'arch', { what: 'the bridge turned to stone' });
    assert.equal(await shown(), true, 'a stone bridge has Arches');
    // A quarter of a metre past the deck's side: masonry there is a cutwater.
    const cutwaters = want =>
        ed.waitFor(
            want => {
                const v = window.landscaper.view,
                    a = window.landscaper.area();
                if (!v.bridgeGroup?.children.length) return null;
                const side = a.bridges[0].width / 2 + 0.25;
                const hits = [];
                for (let y = 18; y <= 62; y += 0.25) {
                    v.raycaster.set(v.camera.position.clone().set(40 + side, 200, a.sizeY - y), v.camera.position.clone().set(0, -1, 0));
                    if (v.raycaster.intersectObjects(v.bridgeGroup.children, true).length) hits.push(y);
                }
                // Runs of hits, one a cutwater.
                const runs = hits.filter((y, k) => k === 0 || y - hits[k - 1] > 0.3);
                return runs.length === want ? runs : null;
            },
            { arg: want, what: `${want} cutwaters beside the deck` },
        );
    await cutwaters(0);
    const one = await L(() => window.landscaper.view.bridgeGroup.children.map(c => c.uuid).join());
    await ed.setInput('#drawBridgeArches', 3);
    await ed.waitFor(() => window.landscaper.area().bridges[0]?.arches === 3, { what: 'three arches' });
    await ed.waitFor(
        was => {
            const now = window.landscaper.view.bridgeGroup?.children ?? [];
            return now.length && now.map(c => c.uuid).join() !== was;
        },
        { arg: one, what: "three arches' model" },
    );
    const piers = await cutwaters(2);
    console.log(`cutwaters from y ${piers.join(', ')}`);
    // A third and two thirds of the way across the river (28 to 52 m north), give or take a pier's thickness.
    assert.ok(Math.abs(piers[0] - 36) < 3 && Math.abs(piers[1] - 44) < 3, `the piers at ${piers}`);
    await L(() => {
        const v = window.landscaper.view,
            a = window.landscaper.area(),
            g = a.heightAt(40, 40);
        v.controls.target.set(40, g + 4, a.sizeY - 40);
        v.camera.position.set(66, g + 7, a.sizeY - 28);
        v.controls.update();
    });
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-piers.png'), { view: true });
    assert.deepEqual(ed.errors, []);
    console.log('ok: three arches on two piers, each with its cutwaters');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
