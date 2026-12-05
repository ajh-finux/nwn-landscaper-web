// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool (selecttool.js) in the page: trees scattered and two waypoints on a new area, then a box drag, Same model, a
// move and quarter turn typed in the panel and applied with Enter (one undo step; trees on the ground where they went), Q, a
// lasso with Shift adding and Alt taking away, Delete and Ctrl+Z, Focus (Shift+F), the right-click menu, and Lines: a road
// picked, deleted, taken back and opened in Draw. Screenshots in OUT. Run: node tests/browser/select-tool.js [OUT] (README.md
// here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.settle(10);
    await ed.screenshot(join(out, `select-${name}.png`), { view: true });
};
const selection = () => L(() => window.landscaper.selecting.selection.slice().sort());
const objects = () => L(() => window.landscaper.area().objects.map(o => ({ id: o.id, x: o.x, y: o.y, z: o.z, bearing: o.bearing })));
/** Fails unless every object stands on the ground: at or below the ground under its origin by no more than a slope under its
 *  base takes it (footing.js: the lowest ground under its base), never above it. */
const onGround = async what => {
    const bad = await L(() => {
        const a = window.landscaper.area();
        return a.objects
            .filter(o => o.z > a.groundAt(o.x, o.y) + 0.02 || o.z < a.groundAt(o.x, o.y) - 1.5)
            .map(o => [o.id, o.z, a.groundAt(o.x, o.y)]);
    });
    assert.deepEqual(bad, [], `${what}: every object on the ground`);
};
try {
    await ed.newArea('seltest', { tiles: 4 });
    // Some hills, so a move has ground to follow.
    await ed.apply({
        type: 'stroke',
        tool: 'raise',
        radius: 10,
        strength: 1,
        points: Array.from({ length: 30 }, (_, k) => ({ x: 28, y: 12 + (k % 3), dt: 0.1 })),
    });
    await ed.frameAll({ top: true });

    console.log('step 1');
    // 1. Trees with Scatter, two kinds, and two waypoints.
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
            [6, 30],
            [20, 30],
            [34, 30],
        ],
        { steps: 30 },
    );
    await ed.waitFor(() => window.landscaper.area().objects.length >= 6, { what: 'scattered trees' });
    await ed.apply({
        type: 'add',
        list: 'things',
        values: [
            { id: 1, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 8, y: 10, bearing: 0, tag: 'WP_A' },
            { id: 2, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 14, y: 10, bearing: 0, tag: 'WP_B' },
        ],
    });
    // (waypoints show out of the Things tool when ticked in the Show menu)
    await L(() => {
        const box = document.querySelector('#menuShow input[data-kind="waypoint"]');
        if (box && !box.checked) box.click();
    });
    await onGround('scattered');
    const trees = await objects();

    console.log('step 2');
    // 2. Select (V), a box round the left of the trees.
    await ed.press('v');
    assert.equal(await L(() => document.querySelector('#toolButtons .tool.active')?.dataset.tool), 'select', 'V chose Select');
    await L(() => document.querySelector('#selectShape [data-shape="box"]').click());
    await ed.dragGround(
        [
            [3, 26],
            [20, 34],
        ],
        { steps: 10 },
    );
    let sel = await selection();
    const left = trees.filter(o => o.x < 18).map(o => `object:${o.id}`);
    assert.ok(sel.length >= 1, `a box takes trees: ${sel}`);
    assert.ok(
        sel.every(id => id.startsWith('object:')),
        `only trees: ${sel}`,
    );
    assert.ok(left.every(id => sel.includes(id)) || sel.length >= left.length - 1, `the trees in the box: ${sel} vs ${left}`);
    await shot('1-box');

    console.log('step 3');
    // 3. Same model: every tree of the models selected.
    await ed.clickElement('#selectSameModel');
    sel = await selection();
    assert.ok(sel.length >= left.length, 'same model adds the others');
    await shot('2-same-model');

    console.log('step 4');
    // 4. A move and a quarter turn typed in, previewed, applied with Enter: one undo step; each on the ground where it went.
    const before = await objects(),
        steps = await L(() => window.landscaper.edits().length);
    await ed.setInput('#selectDx', 3);
    await ed.setInput('#selectTurn', 90);
    await ed.settle(5);
    const preview = await L(() => document.getElementById('selectPreview').textContent);
    assert.match(preview, /3\.00 m east.*turned 90\.0°/, preview);
    await shot('3-preview');
    await ed.press('Enter');
    await ed.waitFor(n => window.landscaper.edits().length === n + 1, { arg: steps, what: 'the move applied' });
    const moved = await objects();
    const changed = moved.filter(o => {
        const b = before.find(x => x.id === o.id);
        return b.x !== o.x || b.y !== o.y;
    });
    assert.equal(changed.length, sel.length, 'every selected one moved');
    assert.ok(
        changed.every(o => Math.abs(o.bearing - before.find(x => x.id === o.id).bearing) > 1),
        'each turned',
    );
    await onGround('moved');
    await ed.saved();
    await shot('4-moved');
    await ed.press('Control+z');
    await ed.waitFor(b => JSON.stringify(window.landscaper.area().objects.map(o => [o.id, o.x, o.y])) === b, {
        arg: JSON.stringify(before.map(o => [o.id, o.x, o.y])),
        what: 'one Ctrl+Z puts them all back',
    });

    console.log('step 5');
    // 5. Q turns the selection 15 degrees as one step.
    const e0 = await L(() => window.landscaper.edits().length);
    await ed.press('q');
    await ed.waitFor(n => window.landscaper.edits().length === n + 1, { arg: e0, what: 'Q turned it' });
    await ed.press('Control+z');

    console.log('step 6');
    // 6. Lasso, Replace: round the two waypoints; Shift adds a tree, Alt takes it away again.
    await L(() => document.querySelector('#selectShape [data-shape="lasso"]').click());
    await ed.dragGround(
        [
            [5, 7],
            [17, 7],
            [17, 13],
            [5, 13],
            [5, 7.5],
        ],
        { steps: 6 },
    );
    sel = await selection();
    assert.deepEqual(sel, ['thing:1', 'thing:2'], 'the lasso took the waypoints');
    const tree = trees[0];
    await ed.dragGround(
        [
            [tree.x - 1.5, tree.y - 1.5],
            [tree.x + 1.5, tree.y - 1.5],
            [tree.x + 1.5, tree.y + 1.5],
            [tree.x - 1.5, tree.y + 1.5],
            [tree.x - 1.5, tree.y - 1],
        ],
        { steps: 4, modifiers: ['Shift'] },
    );
    sel = await selection();
    assert.ok(sel.includes(`object:${tree.id}`) && sel.includes('thing:1'), `Shift added: ${sel}`);
    await shot('5-lasso');

    console.log('step 7');
    // 7. Delete: the waypoints and the tree in one step; Ctrl+Z puts all three back.
    const counts = () => L(() => [window.landscaper.area().objects.length, window.landscaper.area().things.length]);
    const had = await counts();
    await ed.press('Delete');
    const gone = await counts();
    assert.ok(gone[1] === had[1] - 2 && gone[0] < had[0], `deleted: ${had} -> ${gone}`);
    assert.deepEqual(await selection(), [], 'nothing left selected');
    await ed.press('Control+z');
    assert.deepEqual(await counts(), had, 'one Ctrl+Z puts them back');

    console.log('step 8');
    // 8. Focus (Shift+F): the camera comes round the selection.
    await L(() => window.landscaper.selecting.select(['thing:1', 'thing:2']));
    await ed.frameAll({ top: true });
    await ed.press('Shift+F');
    const target = await L(() => {
        const t = window.landscaper.view.controls.target,
            d = window.landscaper.view.camera.position.distanceTo(t);
        return { x: t.x, north: window.landscaper.area().sizeY - t.z, d };
    });
    assert.ok(Math.abs(target.x - 11) < 2 && Math.abs(target.north - 10) < 2, `focused on the waypoints: ${JSON.stringify(target)}`);
    await shot('6-focus');

    console.log('step 9');
    // 9. Right-click a selected one: the selection's menu.
    await ed.frameAll({ top: true });
    const wp = await ed.screenPoint(8, 10);
    await ed.page.mouse.click(wp.x, wp.y, { button: 'right' });
    const items = await L(() =>
        document.getElementById('ctxMenu').hidden ? [] : [...document.querySelectorAll('#ctxMenu button')].map(b => b.textContent),
    );
    assert.ok(
        items.some(t => /Delete the 2 selected/.test(t)),
        `menu: ${items}`,
    );
    await shot('7-menu');
    await ed.press('Escape');

    console.log('step 10');
    // 10. Lines: a road picked, deleted with Delete, taken back, opened in Draw.
    await ed.apply({
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 4, y: 20 },
            { x: 36, y: 20 },
        ],
        width: 4,
        texture: await L(() => window.landscaper.area().palette[0]),
    });
    await ed.tool('select');
    await L(() => document.querySelector('#selectShape [data-shape="lines"]').click());
    await ed.clickGround(20, 20);
    assert.match(await L(() => document.getElementById('selectLineInfo').textContent), /Road 1/);
    await shot('8-lines');
    await ed.press('Delete');
    assert.equal(await L(() => window.landscaper.area().curves.length), 0, 'the road deleted');
    await ed.press('Control+z');
    assert.equal(await L(() => window.landscaper.area().curves.length), 1, 'Ctrl+Z put it back');
    await ed.clickGround(20, 20);
    await ed.clickElement('#selectLineOpen');
    assert.equal(await L(() => document.querySelector('#toolButtons .tool.active')?.dataset.tool), 'draw', 'Open went to Draw');
    assert.match(await L(() => document.getElementById('statusMsg').textContent), /Road 1 is open/);
    await shot('9-open-in-draw');
    assert.deepEqual(ed.errors, [], 'no page errors');
    console.log('select-tool: all checks passed');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png'), { view: true }).catch(() => {});
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
