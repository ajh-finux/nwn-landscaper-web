// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A placed object's height above the ground (nwn-landscaper#331): a tree placed, clicked to select it, raised with the Height
// field, sunk with H and a typed number, H and the mouse then Esc, the ground raised under it, Ctrl+Z, the page reloaded. Each
// checked in the area's data and screenshotted from the side. Run: node tests/browser/object-height.js [OUT] (README.md here).
// Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: true } });
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.frameOn(20, 20, 20, { top: false });
    await ed.settle(30);
    await ed.screenshot(join(out, `height-${name}.png`), { view: true });
};
/** The tree's height above the ground under it (m) and its `lift`. */
const above = () =>
    L(() => {
        const a = window.landscaper.area(),
            o = a.objects[0];
        return { z: o.z, ground: a.groundAt(o.x, o.y), lift: o.lift, above: Math.round((o.z - a.groundAt(o.x, o.y)) * 1000) / 1000 };
    });
const near = (v, want, what) => assert.ok(Math.abs(v - want) < 0.02, `${what}: ${v}, not ${want}`);
let failed = false;
try {
    await ed.newArea('height', { tiles: 4 });
    await ed.tool('place');
    await ed.setInput('#placeSearch', 'tree');
    await ed.waitFor(
        () => {
            const b = [...document.querySelectorAll('#placeResults button')].find(e => /tree/i.test(`${e.title} ${e.dataset.model}`));
            if (!b) return null;
            b.click();
            return true;
        },
        { what: 'a tree in Place', timeout: 60000 },
    );
    await ed.frameOn(20, 20, 20, { top: true });
    await ed.clickGround(20, 20);
    await ed.waitFor(() => window.landscaper.area().objects.length === 1, { what: 'the placed tree' });
    near((await above()).above, 0, 'placed on the ground');
    await shot('1-placed');

    // 1. Select it and type a height in the Selected box.
    await ed.clickGround(20, 20);
    await ed.waitFor(() => !document.getElementById('objPanel').hidden, { what: 'the Selected box' });
    await ed.setInput('#objLift', '1.5');
    await ed.waitFor(() => window.landscaper.area().objects[0].lift === 1.5, { what: 'the height set' });
    near((await above()).above, 1.5, 'raised by the field');
    await shot('2-raised');

    // 2. H and a typed number sinks it below the ground.
    await ed.press('h');
    for (const k of ['-', '0', '.', '5', 'Enter']) await ed.page.keyboard.press(k);
    await ed.waitFor(() => window.landscaper.area().objects[0].lift === -0.5, { what: 'H and -0.5' });
    near((await above()).above, -0.5, 'sunk by H');
    assert.equal(await L(() => document.getElementById('objLift').value), '-0.50');
    await shot('3-sunk');

    // 3. H and the mouse up the screen raises it; Esc puts it back.
    const { x, y } = await ed.screenPoint(20, 20);
    await ed.page.mouse.move(x, y);
    await ed.press('h');
    await ed.page.mouse.move(x, y - 120, { steps: 6 });
    await ed.waitFor(() => (window.landscaper.area().objects[0].lift ?? 0) > 0, { what: 'H follows the mouse' });
    await ed.page.keyboard.press('Escape');
    await ed.waitFor(() => window.landscaper.area().objects[0].lift === -0.5, { what: 'Esc' });

    // 4. Raise the ground under it: it keeps 0.5 m below the ground.
    await ed.frameAll({ top: true });
    await ed.tool('raise');
    for (let k = 0; k < 3; k++)
        await ed.dragGround(
            [
                [14, 20],
                [26, 20],
            ],
            { steps: 20 },
        );
    await ed.saved();
    const raised = await above();
    assert.ok(raised.ground > 0.5, `the ground rose (${raised.ground})`);
    near(raised.above, -0.5, 'followed the ground');

    // 5. Undo the three strokes and the H: back to 1.5 m above it.
    for (let k = 0; k < 4; k++) await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects[0].lift === 1.5, { what: 'undo' });
    near((await above()).above, 1.5, 'undone');
    await ed.saved();

    // 6. Reload: the height is kept.
    await ed.reload();
    const back = await above();
    assert.equal(back.lift, 1.5);
    near(back.above, 1.5, 'after the reload');
    await shot('4-reloaded');
    console.log('object height: every check passed');
} catch (err) {
    failed = true;
    console.log(err.stack);
    await ed.screenshot(join(out, 'height-failed.png')).catch(() => {});
} finally {
    if (ed.errors.length) console.log(`page errors:\n${ed.errors.join('\n')}`);
    await ed.close();
}
process.exit(failed ? 1 : 0);
