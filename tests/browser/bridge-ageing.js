// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge: Age and growth. A plank bridge is worn, mossed and grown over from the panel, reshuffled and put back with Ctrl+Z; then
// one of each style, new beside old, to be looked at. Needs the game (README.md here). Run: node tests/browser/bridge-ageing.js [OUT].
// Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const bridge = () => L(() => structuredClone(window.landscaper.area().bridges[0]));
/** Waits until every bridge is drawn as it now is, its pictures come, and gives the first one's triangles and how many of its meshes
 *  are drawn aged. */
const drawn = () =>
    ed.waitFor(
        async () => {
            const v = window.landscaper.view,
                a = window.landscaper.area(),
                { bridgeQuery } = await import('/js/bridges.js');
            const groups = await Promise.all(a.bridges.map(b => v.bridgeModels?.get(bridgeQuery(a, b))));
            if (!groups.every(g => g?.isObject3D && g.parent === v.bridgeGroup)) return null;
            let waiting = false,
                triangles = 0,
                aged = 0;
            for (const g of groups)
                g.traverse(m => {
                    if (!m.geometry) return;
                    if (!m.material.map?.image?.width) waiting = true;
                    if (g !== groups[0]) return;
                    triangles += m.geometry.attributes.position.count / 3;
                    if (m.geometry.attributes.aSoil && m.material.customProgramCacheKey() === 'aged') aged++;
                });
            return waiting ? null : { triangles, aged };
        },
        { what: 'the bridges as they now are', timeout: 60000 },
    );
try {
    await ed.newArea('oldbridge', { tiles: 8 });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 40 },
            { x: 78, y: 40 },
        ],
        width: 12,
        depth: 4,
    });
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.frameOn(14, 40, 50);
    await ed.dragGround([
        [14, 30],
        [14, 50],
    ]);
    const whole = await drawn();
    assert.equal(whole.aged, 0);
    assert.equal('age' in (await bridge()), false);
    await ed.setInput('#drawBridgeAgeWear', '80');
    await ed.setInput('#drawBridgeAgeMoss', '60');
    await ed.setInput('#drawBridgeAgeIvy', '70');
    const old = await bridge();
    assert.deepEqual([old.age.wear, old.age.moss, old.age.ivy], [0.8, 0.6, 0.7]);
    const worn = await drawn();
    assert.ok(worn.aged >= 2 && worn.triangles > whole.triangles, JSON.stringify([whole, worn]));
    await ed.frameOn(14, 40, 24);
    await ed.settle(3);
    await ed.screenshot(join(out, 'bridge-ageing-panel.png'));
    await ed.clickElement('#drawBridgeAgeSeed');
    assert.notEqual((await bridge()).age.seed, old.age.seed, 'reshuffled');
    await drawn();
    for (let k = 0; k < 4; k++) await ed.press('Control+z');
    assert.equal('age' in (await bridge()), false, 'as new again');
    assert.equal(await L(() => document.getElementById('drawBridgeAgeWear').value), '0', 'and the panel says so');
    assert.deepEqual(await drawn(), whole);

    // One of each style, new beside old.
    await ed.press('Escape');
    const age = { wear: 0.8, moss: 0.7, ivy: 0.6, seed: 5 };
    for (const [k, style] of ['planks', 'rope', 'arch'].entries())
        for (const old of [false, true]) {
            const x = 14 + k * 24 + (old ? 8 : 0);
            if (x === 14) continue;
            const b = { from: [x, 31], to: [x, 49], width: 3, deck: (await bridge()).deck, style, rails: true, ...(old && { age }) };
            await ed.apply({ type: 'bridge', bridge: b });
        }
    await drawn();
    await ed.tool('select');
    for (const [k, style] of ['planks', 'rope', 'arch'].entries()) {
        await L(
            x => {
                const v = window.landscaper.view,
                    sy = window.landscaper.area().sizeY;
                v.controls.target.set(x, 4.5, sy - 40);
                v.camera.position.set(x + 9, 8.5, sy - 27);
                v.controls.update();
            },
            18 + k * 24,
        );
        await ed.settle(6);
        await ed.screenshot(join(out, `bridge-ageing-${style}.png`), { view: true });
    }
    assert.deepEqual(ed.errors, []);
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
