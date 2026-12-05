// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Objects follow the ground the brushes move (nwn-landscaper#257): trees scattered with Scatter and a placeable on a new flat
// area, the ground raised under them with Raise, lowered with Lower, Ctrl+Z, the page reloaded. Each checked in the area's data
// (every object standing on the ground is on it) and screenshotted from the side. Run: node tests/browser/objects-follow-ground.js
// [OUT] (README.md here). Exit 1 on a failure. Prints the saved area's file, kept for an export, as `area: PATH`.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: true } });
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.frameOn(24, 24, 70, { top: false });
    await ed.settle(30);
    await ed.screenshot(join(out, `follow-${name}.png`), { view: true });
    await ed.frameAll({ top: true });
    await ed.settle(5);
};
/** Each object as `[id, z, ground under its origin]`. */
const heights = () =>
    L(() => {
        const a = window.landscaper.area();
        return a.objects.map(o => [o.id, o.z, a.groundAt(o.x, o.y)]);
    });
/** Fails unless every object's base is within a centimetre of the ground under its origin, or below it by at most `below`. */
const onGround = async (what, below = 0) => {
    for (const [id, z, g] of await heights())
        assert.ok(z <= g + 0.01 && z >= g - below - 0.01, `${what}: object ${id} at ${z}, ground ${g}`);
};
try {
    await ed.newArea('follow', { tiles: 4 });
    await ed.frameAll({ top: true });

    // 1. Scatter trees over the middle.
    await ed.tool('scatter');
    await ed.setInput('#scatterSearch', 'tree');
    await ed.waitFor(
        () => {
            const all = [...document.querySelectorAll('#scatterResults button')].filter(e => /tree/i.test(`${e.title} ${e.dataset.model}`));
            if (all.length < 2) return null;
            all[0].click();
            all[1].click();
            return true;
        },
        { what: 'trees in Scatter', timeout: 60000 },
    );
    await ed.dragGround(
        [
            [12, 24],
            [24, 26],
            [36, 24],
        ],
        { steps: 30 },
    );
    const trees = await ed.waitFor(() => window.landscaper.area().objects.length >= 3 && window.landscaper.area().objects.length, {
        what: 'scattered trees',
    });
    // A placeable as Place puts one down (not baked into the tiles): on the ground under its base.
    const model = await L(() => window.landscaper.area().objects[0].model);
    await ed.apply({
        type: 'add',
        list: 'objects',
        values: [{ id: 900, model, appearance: 0, x: 24, y: 22, z: 0, bearing: 0, scale: 1, solid: true, baked: false }],
    });
    await ed.apply({
        type: 'set',
        changes: [{ path: ['objects', { id: 900 }, 'z'], value: await L(() => window.landscaper.area().groundAt(24, 22)) }],
    });
    await onGround('scattered');
    const flat = await heights();
    await shot('1-scattered');

    // 2. Raise the ground under them: they rise with it.
    await ed.tool('raise');
    await ed.setInput('#brushSize', 14).catch(() => {});
    for (let k = 0; k < 4; k++)
        await ed.dragGround(
            [
                [14, 24],
                [24, 24],
                [34, 24],
            ],
            { steps: 30 },
        );
    await ed.saved();
    const raised = await heights();
    assert.ok(
        raised.some(([, z], n) => z > flat[n][1] + 0.5),
        'some rose',
    );
    await onGround('raised');
    await shot('2-raised');

    // 3. Lower part of it: they sink with it, none buried.
    await ed.tool('lower');
    for (let k = 0; k < 6; k++)
        await ed.dragGround(
            [
                [18, 22],
                [30, 26],
            ],
            { steps: 30 },
        );
    await ed.saved();
    await onGround('lowered');
    await shot('3-lowered');

    // 4. Ctrl+Z on each of the six Lower strokes: as they were after raising.
    for (let k = 0; k < 6; k++) await ed.press('Control+z');
    await ed.waitFor(r => JSON.stringify(window.landscaper.area().objects.map(o => o.z)) === r, {
        arg: JSON.stringify(raised.map(([, z]) => z)),
        what: 'undo',
    });
    await onGround('undone');
    await ed.saved();

    // 5. Reopened: the same.
    await ed.reload();
    await ed.waitFor(n => window.landscaper?.area()?.objects.length === n, { arg: trees + 1, what: 'the area reopened' });
    assert.deepEqual(await heights(), raised, 'reopened as saved');
    await shot('4-reopened');
    assert.deepEqual(ed.errors, [], 'no page errors');
    console.log(`area: ${join(ed.engine.data, 'areas', 'follow.json')}`);
    console.log(`objects: ${JSON.stringify(raised)}`);
    console.log('objects-follow-ground: ok');
} catch (e) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(e);
    process.exitCode = 1;
} finally {
    await ed.close();
}
