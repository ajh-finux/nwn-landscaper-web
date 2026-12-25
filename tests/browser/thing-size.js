// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Size in the Things tool: a creature and a placeable sized from their properties are drawn at that size, and Ctrl+Z puts them
// back. Needs the game (README.md here). Run: node tests/browser/thing-size.js [OUT]. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** The scale thing `id`'s model is drawn at, or null while it isn't drawn. */
const drawn = id =>
    L(i => {
        const g = window.landscaper.view.thingModelGroup;
        const c = g?.children.find(c => c.children[0]?.userData.thing === i);
        return c ? c.scale.x : null;
    }, id);
try {
    await ed.newArea('sizes', { tiles: 4 });
    await ed.tool('things');
    await ed.apply({
        type: 'add',
        list: 'things',
        values: [
            { id: 1, kind: 'creature', blueprint: 'nw_goblina', x: 18, y: 20, bearing: 0 },
            { id: 2, kind: 'creature', blueprint: 'nw_goblina', x: 20, y: 20, bearing: 0 },
            { id: 3, kind: 'placeable', blueprint: 'plc_barrel', x: 22, y: 20, bearing: 0 },
        ],
    });
    await ed.frameOn(20, 20, 8);
    await ed.waitFor(() => window.landscaper.view.thingModelGroup?.children.length >= 3, { what: 'the models drawn', timeout: 120000 });
    for (const [id, size] of [
        [2, '0.4'],
        [3, '2'],
    ]) {
        await L(i => window.landscaper.things.select(i), id);
        await ed.waitFor(() => document.getElementById('thingScale'), { what: 'the Size box' });
        await ed.setInput('#thingScale', size);
        await ed.waitFor(i => window.landscaper.area().things.find(t => t.id === i).scale, { what: `thing ${id} sized`, arg: id });
    }
    await ed.settle(4);
    assert.equal(await drawn(1), 1);
    assert.equal(await drawn(2), 0.4);
    assert.equal(await drawn(3), 2);
    await ed.screenshot(join(out, 'thing-size.png'), { view: true });
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().things.find(t => t.id === 3).scale === undefined, { what: 'undone' });
    await ed.settle(2);
    assert.equal(await drawn(3), 1, 'drawn at its own size again');
    assert.deepEqual(ed.errors, []);
    console.log(`ok; screenshot in ${out}`);
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
