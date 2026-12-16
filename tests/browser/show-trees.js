// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Show > Trees (nwn-landscaper#366): trees and rocks put down on a new area, then Trees unticked. The trees are hidden (rocks and
// a tree placeable thing as well as scattered trees checked), a saved group with a tree in it selects and moves without it, a
// click on one in Place picks nothing, Scatter's Shift erase passes them by, the area's data is unchanged, and the choice outlasts
// a reload. Screenshots with Trees shown and hidden. Run: node tests/browser/show-trees.js [OUT] (README.md here). Exit 1 on a
// failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.frameOn(24, 26, 36);
    await ed.settle(30);
    await ed.screenshot(join(out, `show-trees-${name}.png`), { view: true });
};
/** The placed objects drawn: [model, visible] each. */
const drawn = () =>
    L(() => window.landscaper.view.objectGroup.children.filter(c => !c.userData.decal).map(c => [c.userData.object.model, c.visible]));
/** The models the first `n` results of search `q` in Scatter give. */
const found = (q, n) =>
    L(
        async ([q, n]) => {
            const m = window.landscaper.view.models;
            await m.load();
            return m
                .search(q, { limit: 50 })
                .results.slice(0, n)
                .map(p => p.model);
        },
        [q, n],
    );
/** The placed object a click at area point `o` (straight down on it) would pick: its model, or null. */
const pickAt = o =>
    L(
        ([x, y]) => {
            const v = window.landscaper.view,
                s = v.screenAt(x, y);
            return v.pickObject(s.x, s.y)?.model ?? null;
        },
        [o.x, o.y],
    );
try {
    await ed.newArea('trees', { tiles: 4 });
    const trees = await found('tree', 3);
    const rocks = await found('boulder', 2);
    assert.equal(trees.length, 3, 'trees in the game');
    assert.equal(rocks.length, 2, 'boulders in the game');
    const values = [];
    let id = 900;
    for (let k = 0; k < 9; k++) {
        const tree = k % 3 !== 2;
        const model = tree ? trees[k % 3] : rocks[k % 2];
        values.push({ id: id++, model, appearance: 0, x: 12 + (k % 3) * 12, y: 12 + Math.floor(k / 3) * 12, z: 0, bearing: 0, scale: 1 });
    }
    // (on the ground: a new flat area's isn't at 0)
    const ground = await L(() => window.landscaper.area().groundAt(24, 24));
    for (const v of values) v.z = ground;
    await ed.apply({ type: 'add', list: 'objects', values });
    // A tree placeable (a thing), beside a waypoint that stays.
    await ed.apply({
        type: 'add',
        list: 'things',
        values: [
            { id: 1, kind: 'placeable', x: 6, y: 40, z: ground, bearing: 0, model: trees[0], tag: 'tree_thing' },
            { id: 2, kind: 'waypoint', x: 10, y: 40, z: ground, bearing: 0, tag: 'wp' },
        ],
    });
    await ed.setInput('#menuShow input[data-kind="placeable"]', true);
    await ed.saved();
    const before = await L(() => JSON.stringify({ o: window.landscaper.area().objects, t: window.landscaper.area().things }));
    await ed.tool('raise');
    assert.ok(
        (await drawn()).every(([, v]) => v),
        'all shown at first',
    );
    await ed.frameOn(24, 24, 48, { top: true });
    await ed.settle(10);
    assert.equal(await pickAt(values[0]), values[0].model, 'a tree shown is picked');
    await shot('1-shown');

    // Unticked: the trees go, the rocks stay; the tree placeable goes, the waypoint stays.
    await ed.setInput('#showTrees', false);
    const hidden = await drawn();
    for (const [model, v] of hidden) assert.equal(v, !trees.includes(model), `${model} drawn ${v}`);
    assert.match(await L(() => document.getElementById('btnShow').textContent), /^Show \(\d+\)$/);
    const things = await L(() => window.landscaper.view.lastThings[0].map(t => t.kind).sort());
    assert.deepEqual(things, ['waypoint'], 'the tree placeable is hidden');
    await shot('2-hidden');
    // The menu as the builder sees it.
    await L(() => document.getElementById('btnShow').click());
    const menu = await L(() => {
        const r = document.querySelector('#menuShow .menu-list').getBoundingClientRect();
        return { x: Math.max(0, r.x - 8), y: 0, width: r.width + 16, height: r.bottom + 8 };
    });
    await ed.screenshot(join(out, 'show-trees-menu.png'), { clip: menu });
    await L(() => document.getElementById('btnShow').click());

    // Select: a saved group of a tree and a boulder takes only the boulder, by its name or a click, and can't move the tree.
    await ed.apply({ type: 'group', action: 'create', id: 'g0000000000a1', name: 'Grove', members: ['object:900', 'object:902'] });
    await ed.tool('select');
    const selection = () => L(() => window.landscaper.selecting.selection);
    await L(() => {
        const l = document.getElementById('selectGroupList');
        l.value = l.options[1].value;
        l.dispatchEvent(new Event('change'));
    });
    assert.deepEqual(await selection(), ['object:902'], 'the group by its name: the boulder alone');
    await ed.press('Escape');
    await ed.frameOn(24, 24, 48, { top: true });
    await ed.settle(10);
    await ed.clickGround(values[2].x, values[2].y);
    assert.deepEqual(await selection(), ['object:902'], 'a click on the boulder: not the hidden tree');
    await L(() => window.landscaper.selecting.select(['object:900']));
    assert.deepEqual(await selection(), ['object:902'], 'the hidden tree asked for by its id: its group, without it');
    await ed.clickGround(values[2].x, values[2].y);
    const objectsNow = () => L(() => JSON.stringify(window.landscaper.area().objects));
    const unmoved = await objectsNow();
    await ed.setInput('#selectDy', 4);
    await ed.press('Enter');
    await ed.saved();
    assert.equal(await objectsNow(), unmoved, 'the group did not move without its tree');
    assert.match(await L(() => document.getElementById('selectGroupInfo').textContent), /Show > Trees/);
    await ed.setInput('#selectDy', 0);
    await ed.press('Delete');
    await ed.saved();
    assert.deepEqual(
        await L(() =>
            window.landscaper
                .area()
                .objects.filter(o => o.id === 900 || o.id === 902)
                .map(o => o.id),
        ),
        [900],
        'Delete took the boulder, not the hidden tree',
    );
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects.length === 9, { what: 'undo of the delete' });
    await ed.press('Escape');
    // (the group out of the way: the rest compares the area with how it was)
    await ed.apply({ type: 'group', action: 'ungroup', id: 'g0000000000a1' });
    await ed.saved();

    // Place: a click on a hidden tree picks nothing (it would select it), and Shift+click near one removes none.
    await ed.tool('place');
    await ed.frameOn(24, 24, 48, { top: true });
    await ed.settle(10);
    const treeAt = values[0];
    const picked = await pickAt(treeAt);
    assert.equal(picked, null, 'a hidden tree is not picked');
    await ed.clickGround(treeAt.x + 0.5, treeAt.y, { modifiers: ['Shift'] });
    await ed.saved();
    assert.equal(await L(() => window.landscaper.area().objects.length), 9, 'Shift+click removed none');

    // Scatter's Shift erase over everything: the rocks go, the hidden trees stay.
    await ed.tool('scatter');
    await ed.setInput('#brushSize', 30).catch(() => {});
    await ed.frameAll({ top: true });
    await ed.dragGround(
        [
            [10, 12],
            [36, 12],
            [36, 24],
            [10, 24],
            [10, 36],
            [36, 36],
        ],
        { steps: 30, modifiers: ['Shift'] },
    );
    await ed.saved();
    const left = await L(() => window.landscaper.area().objects.map(o => o.model));
    assert.equal(left.length, 6, `the six trees stay: ${left}`);
    assert.ok(
        left.every(m => trees.includes(m)),
        'only trees stay',
    );
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects.length === 9, { what: 'undo of the erase' });
    await ed.saved();
    assert.equal(
        await L(() => JSON.stringify({ o: window.landscaper.area().objects, t: window.landscaper.area().things })),
        before,
        'the area is as it was: hiding changes no data',
    );

    // Remembered: after a reload, still hidden.
    await ed.tool('raise');
    await ed.reload();
    assert.equal(await L(() => document.getElementById('showTrees').checked), false);
    await ed.waitFor(() => window.landscaper.view.objectGroup?.children.filter(c => !c.userData.decal).length === 9, {
        what: 'objects drawn',
        timeout: 60000,
    });
    await ed.waitFor(
        t => window.landscaper.view.objectGroup.children.every(c => c.userData.decal || c.visible === !t.includes(c.userData.object.model)),
        { arg: trees, what: 'trees hidden after a reload', timeout: 60000 },
    );
    await shot('3-reloaded');

    // Ticked again: all back.
    await ed.setInput('#showTrees', true);
    assert.ok(
        (await drawn()).every(([, v]) => v),
        'all shown again',
    );
    await shot('4-shown-again');
    console.log(`ok: screenshots in ${out}`);
} catch (err) {
    console.error(await ed.explain(err));
    await ed.screenshot(join(out, 'show-trees-failed.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    await ed.close();
}
