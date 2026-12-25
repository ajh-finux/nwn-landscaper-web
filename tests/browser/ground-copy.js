// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's Ground (groundselect.js) in the page: a hill raised, a box dragged round it with Ground heights chosen,
// Copy, Paste with the preview under the pointer turned with E, a click that puts it down (one undo step; an object standing
// there rides up with the ground), Ctrl+Z, and the copy pasted again into another area. Screenshots in OUT. Run:
// node tests/browser/ground-copy.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.settle(10);
    await ed.screenshot(join(out, `ground-copy-${name}.png`), { view: true });
};
const ground = (x, y) => L(([x, y]) => window.landscaper.area().groundAt(x, y), [x, y]);
const state = () => L(() => window.landscaper.selecting.ground);
const hover = async (x, y) => {
    const s = await ed.screenPoint(x, y);
    await ed.page.mouse.move(s.x, s.y, { steps: 4 });
    await ed.settle(3);
};
try {
    await ed.newArea('gctest', { tiles: 4 });
    // A hill at (10, 10), longer north to south, so a quarter turn shows.
    await ed.apply({
        type: 'stroke',
        tool: 'raise',
        radius: 5,
        strength: 1,
        points: Array.from({ length: 40 }, (_, k) => ({ x: 10, y: 7 + (k % 7), dt: 0.1 })),
    });
    const top = await ground(10, 10),
        flat = await ground(28, 26);
    assert.ok(top > flat + 1, `a hill: ${top} over ${flat}`);
    await ed.apply({
        type: 'add',
        list: 'objects',
        values: [
            { id: 900, model: 'plc_boulder01', appearance: 1, x: 28, y: 26, z: flat, bearing: 0, scale: 1, solid: false, baked: true },
        ],
    });
    await ed.frameAll({ top: true });

    console.log('pick and copy');
    await ed.tool('select');
    await ed.setInput('#selectWhat', 'ground');
    await ed.clickElement('#selectShape button[data-shape="box"]');
    await ed.dragGround(
        [
            [3, 2],
            [17, 18],
        ],
        { steps: 12 },
    );
    const s = await state();
    assert.ok(s.picked && s.picked.w >= 20 && s.picked.h >= 24, `a patch picked: ${JSON.stringify(s.picked)}`);
    await shot('picked');
    await ed.clickElement('#selectGroundCopy');
    assert.ok((await state()).copied, 'copied');

    console.log('paste turned');
    await ed.clickElement('#selectGroundPaste');
    await hover(28, 26);
    await ed.press('e');
    assert.equal(await L(() => document.querySelector('#selectGroundTurn').value), '270', 'E turns it a quarter turn right');
    await hover(28.2, 26.1);
    const before = await L(() => Array.from(window.landscaper.area().heights));
    const undoSteps = await L(() => window.landscaper.area().undoStack.length);
    await shot('preview');
    await ed.clickGround(28, 26);
    const middle = await ground(28, 26);
    assert.ok(Math.abs(middle - flat - (top - flat)) < 0.3, `the hill's top at the new spot: ${middle} (copied ${top} over ${flat})`);
    // Turned a quarter: the hill runs east to west there, so 3 m east is higher than 3 m north.
    const east = await ground(31, 26),
        north = await ground(28, 29);
    assert.ok(east > north + 0.3, `turned: ${east} east, ${north} north`);
    assert.equal(await L(() => window.landscaper.area().undoStack.length), undoSteps + 1, 'one undo step');
    const boulder = await L(() => window.landscaper.area().objects.find(o => o.id === 900).z);
    assert.ok(boulder > flat + 1, `the object rode up with the ground: ${boulder}`);
    await ed.press('Escape');
    assert.equal((await state()).pasting, false, 'Esc stops pasting');
    await shot('pasted');

    console.log('undo');
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().undoStack.length, { what: 'the undo' });
    const after = await L(() => Array.from(window.landscaper.area().heights));
    assert.deepEqual(after, before, 'Ctrl+Z takes the paste back');
    await shot('undone');

    console.log('another area');
    await ed.newArea('gctest2', { tiles: 4 });
    await ed.frameAll({ top: true });
    await ed.tool('select');
    await ed.setInput('#selectWhat', 'ground');
    assert.ok((await state()).copied, 'the copy stays when another area opens');
    await ed.clickElement('#selectGroundPaste');
    await hover(20, 20);
    const flat2 = await ground(20, 20);
    await ed.clickGround(20, 20);
    const top2 = await ground(20, 20);
    assert.ok(top2 > flat2 + 1, `pasted into the other area: ${top2} over ${flat2}`);
    await shot('other-area');
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
