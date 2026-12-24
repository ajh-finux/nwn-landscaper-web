// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Starts in a placeable's properties: a lantern whose blueprint starts it unlit is lit with On, put out with Off and with undo; a
// static wall torch lit so is static no longer. Needs the game (NWN_ROOT).
// Run: node tests/browser/placeable-starts.js [OUT] [UNLIT] (README.md here); UNLIT is a placeable blueprint whose model burns
// only when on. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const unlit = process.argv[3] ?? 'tm_pl_lantern02';
const ed = await openEditor();
const START = '#thingProps option[data-bp-field="AnimationState"]';
const thing = id => ed.eval(id => window.landscaper.area().things.find(t => t.id === id), id);
const burning = (some, what) => ed.waitFor(some => window.landscaper.view.effects.size.emitters > 0 === some, { arg: some, what });
const starts = v =>
    ed.eval(
        ([q, v]) => {
            const s = document.querySelector(q).parentElement;
            s.value = v;
            s.dispatchEvent(new Event('change'));
        },
        [START, v],
    );
/** Selects thing `id`, whose Starts then says what its blueprint has. */
const select = async (id, state) => {
    await ed.eval(id => window.landscaper.things.select(id), id);
    await ed.waitFor(([q, s]) => document.querySelector(q)?.text === s, { arg: [START, `The blueprint's (${state})`], what: 'its Starts' });
};
try {
    await ed.newArea('starts', { tiles: 4 });
    await ed.frameOn(20, 20, 8);
    await ed.tool('things');
    const at = { kind: 'placeable', bearing: 0, fields: {} };
    await ed.apply({ type: 'add', list: 'things', values: [{ ...at, id: 1, blueprint: unlit, x: 17, y: 20 }] });
    await ed.settle(20);
    assert.equal(await ed.eval(() => window.landscaper.view.effects.size.emitters), 0, 'unlit, as its blueprint starts it');
    await select(1, 'off');
    await ed.screenshot(join(out, 'starts-1-blueprint.png'));
    await starts('4');
    await burning(true, 'the lantern lit');
    assert.deepEqual((await thing(1)).fields, { AnimationState: 4 });
    await ed.screenshot(join(out, 'starts-2-on.png'));
    await starts('5');
    await burning(false, 'the lantern out');
    await ed.press('Control+z');
    await burning(true, 'undo lights it again');
    await starts('');
    await burning(false, "the blueprint's again");
    assert.equal((await thing(1)).fields?.AnimationState, undefined);

    await ed.apply({
        type: 'add',
        list: 'things',
        values: [{ ...at, id: 2, blueprint: 'x3_plc_torch001', x: 23, y: 20, fields: { Static: 1 } }],
    });
    await select(2, 'default');
    await starts('4');
    await burning(true, 'the wall torch lit');
    assert.deepEqual((await thing(2)).fields, { Static: 0, AnimationState: 4 }, 'and static no longer');
    await ed.screenshot(join(out, 'starts-3-static.png'));
    console.log(`ok: ${unlit} and a static wall torch lit and put out; screenshots in ${out}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
