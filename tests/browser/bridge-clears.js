// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge over plants: a stream with the game's small plants on both banks and a tree beside the way across, a bridge
// dragged over it, and the plants in its way gone (the tree beside it kept); moved, it clears its new way; Ctrl+Z puts each
// back. Pictures before, after and undone. Run: node tests/browser/bridge-clears.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const objects = () => L(() => window.landscaper.area().objects.map(o => ({ id: o.id, model: o.model, x: o.x, y: o.y })));
/** A picture from area point `from` ([x, y, height]) looking at `at`, the bridge open let go first. */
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
    await ed.settle(30);
    await ed.screenshot(join(out, `${name}.png`), { view: true });
};
try {
    await ed.newArea('clears', { tiles: 4 });
    const ground = await L(() => window.landscaper.area().heightAt(20, 20));
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 20 },
            { x: 38, y: 20 },
        ],
        width: 6,
        depth: 1.5,
        level: ground - 0.3,
    });
    // The game's small plants (the engine's measure), and a tree.
    const plants = await L(async () => {
        const m = await window.landscaper.view.models.loadGroups();
        return [...m.values()].filter(p => !p.large && p.height > 0.4).map(p => p.model);
    });
    assert.ok(plants.length >= 3, `the game has small plants: ${plants.length}`);
    const tree = await L(async () => {
        const m = window.landscaper.view.models;
        await m.load();
        return m.search('tree').results.find(r => r.model)?.model ?? null;
    });
    // Plants on both banks every 1.5 m (x 12..28, y 13..17 and 23..27), and one in the stream's way; a tree 4 m east of the way.
    const values = await L(
        ([plants, tree]) => {
            const a = window.landscaper.area(),
                v = [];
            let id = a.nextObjectId,
                k = 0;
            const put = (model, x, y) =>
                v.push({ id: id++, model, x, y, z: a.groundAt(x, y), bearing: (k * 1.3) % 6.28, scale: 1, solid: false, baked: true });
            for (let x = 12; x <= 28; x += 1.5) for (const y of [13, 14.5, 16, 24, 25.5, 27]) put(plants[k++ % plants.length], x, y);
            if (tree) put(tree, 24.5, 15);
            return v;
        },
        [plants, tree],
    );
    await ed.apply({ type: 'add', list: 'objects', values });
    const before = await objects();
    // Every model's outline in, as the view has them once drawn.
    await ed.waitFor(ms => ms.every(m => window.landscaper.view.models.loadedFlat(m)), {
        arg: [...new Set(before.map(o => o.model))],
        what: 'the models read',
        timeout: 60000,
    });
    await ed.settle(20);
    await look('clears-before', [20, 2, ground + 9], [20, 20, ground]);

    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.frameOn(20, 20, 36);
    await ed.dragGround([
        [20, 11],
        [20, 29],
    ]);
    const b = await L(() => window.landscaper.area().bridges[0]);
    assert.ok(b, 'a bridge laid');
    const after = await objects();
    const gone = before.filter(o => !after.some(x => x.id === o.id));
    // The plants within its 4 m and half a metre beside it, along its length and half a metre past its ends.
    const inWay = o => Math.abs(o.x - 20) <= 2.5 && o.y >= 10.5 && o.y <= 29.5;
    assert.ok(gone.length > 0, 'plants taken away');
    for (const o of gone) assert.ok(inWay(o), `only those in its way: ${JSON.stringify(o)}`);
    for (const o of before.filter(o => inWay(o) && o.model !== tree))
        assert.ok(
            gone.some(g => g.id === o.id),
            `${JSON.stringify(o)} gone`,
        );
    if (tree)
        assert.ok(
            after.some(o => o.model === tree),
            'the tree beside it kept',
        );
    console.log(`laid: ${gone.length} of ${before.length} objects taken away`);
    await ed.waitFor(() => (window.landscaper.view.bridgeGroup?.children.length ?? 0) === 1, { what: 'the bridge model in view' });
    await look('clears-after', [20, 2, ground + 9], [20, 20, ground]);
    await look('clears-after-low', [27, 9, ground + 2.5], [20, 18, ground]);

    // Moved 6 m east: its new way cleared too.
    await ed.frameOn(20, 20, 36);
    await ed.clickGround(20, 20);
    await ed.dragGround([
        [20, 20],
        [26, 20],
    ]);
    const moved = await objects();
    const inMoved = o => Math.abs(o.x - 26) <= 2.5 && o.y >= 10.5 && o.y <= 29.5 && o.model !== tree;
    assert.ok(!moved.some(inMoved), 'its new way cleared');
    await look('clears-moved', [23, 2, ground + 9], [23, 20, ground]);
    // Undone twice: every plant back, and no bridge.
    await ed.press('Control+z');
    assert.deepEqual(
        (await objects()).map(o => o.id),
        after.map(o => o.id),
    );
    await ed.press('Control+z');
    assert.deepEqual(
        (await objects()).map(o => o.id),
        before.map(o => o.id),
    );
    assert.equal(await L(() => window.landscaper.area().bridges.length), 0);
    await ed.settle(20);
    await look('clears-undone', [20, 2, ground + 9], [20, 20, ground]);
    console.log('ok: a bridge laid and moved over plants takes away those in its way, and undo puts them back');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
