// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Cliffs and forest edges drawn with the Draw tool on a new flat area: a cliff along a line with its face painted, a plateau, the
// cliff reshaped; trees picked in Scatter planted along a line and inside an outline; a tree dragged with Place, then the forest
// reshaped (the tree stays) and deleted (only it stays), Ctrl+Z; the cliff deleted and Ctrl+Z. Each checked in the area's data and
// screenshotted from the side. Run: node tests/browser/draw-cliffs-forests.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.frameAll({ top: false });
    await ed.settle(20);
    await ed.screenshot(join(out, `${name}.png`), { view: true });
    await ed.frameAll({ top: true });
    await ed.settle(5);
};
const curve = kind =>
    ed.waitFor(
        k =>
            window.landscaper
                .area()
                .curves.filter(c => c.featureKind === k)
                .at(-1),
        { arg: kind, what: kind },
    );
try {
    await ed.newArea('cliffs', { tiles: 6 });
    await ed.frameAll({ top: true });
    await ed.tool('draw');

    // 1. A cliff along a line, its left (north) side raised 5 m, 10 m wide, easing over 3, its face painted.
    await ed.clickElement('#drawCliff');
    await ed.setInput('#drawSide', 'left');
    await ed.setInput('#drawClosed', false);
    await ed.setInput('#drawWidth', 10);
    await ed.setInput('#drawHeight', 5);
    await ed.setInput('#drawFalloff', 3);
    await ed.setInput('#drawFace', true);
    // (the game's Rock; on the engine's fallbacks, its first texture)
    await ed.texture('Rock').catch(() => ed.texture(''));
    for (const [x, y] of [
        [6, 20],
        [24, 26],
        [44, 22],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const c1 = await curve('cliff');
    const top = await L(() => window.landscaper.area().heightAt(24, 30));
    const foot = await L(() => window.landscaper.area().heightAt(24, 22));
    assert.ok(top > foot + 4.5, 'the north side is up');
    await ed.settle();
    await shot('1-cliff');

    // 2. A plateau: a closed outline of 4 points, 3 m up, rising over 2 m.
    await ed.setInput('#drawClosed', true);
    await ed.setInput('#drawHeight', 3);
    await ed.setInput('#drawFalloff', 2);
    await ed.setInput('#drawFace', false);
    for (const [x, y] of [
        [36, 36],
        [52, 36],
        [52, 52],
        [36, 52],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const c2 = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.closed && c.featureKind === 'cliff'), {
        what: 'plateau',
    });
    const mid = await L(() => window.landscaper.area().heightAt(44, 44));
    assert.ok(Math.abs(mid - 8) < 0.01, 'the plateau is 3 m up');
    await ed.settle();
    await shot('2-plateau');

    // 3. Reshape the cliff: open it by its line, drag its middle point south 6 m, Enter.
    await ed.setInput('#drawClosed', false);
    await ed.clickGround(24, 26);
    await ed.dragGround([
        [24, 26],
        [24, 20],
    ]);
    // (its middle point chosen: a road's would offer a section here)
    assert.equal(await L(() => document.getElementById('drawSectionRow').hidden), true, 'a cliff offers no sections');
    await ed.press('Enter');
    await ed.waitFor(
        id => {
            const c = window.landscaper.area().curves.find(c => c.id === id);
            return c && c.anchors[1].y < 22 && c;
        },
        { arg: c1.id, what: 'the reshaped cliff' },
    );
    await ed.settle();
    await shot('3-cliff-reshaped');

    // 4. Pick trees in Scatter, then a forest edge along a line, both sides, 8 m wide, a cell every 3 m.
    await ed.tool('scatter');
    await ed.setInput('#scatterSearch', 'tree');
    await ed.waitFor(
        () => {
            const all = [...document.querySelectorAll('#scatterResults button')].filter(e => /tree/i.test(`${e.title} ${e.dataset.model}`));
            if (all.length < 2) return null;
            all[0].click();
            all[1].click();
            return [all[0].dataset.model, all[0].title, all[1].dataset.model, all[1].title];
        },
        { what: 'trees in Scatter', timeout: 60000 },
    );
    await ed.tool('draw');
    await ed.clickElement('#drawForest');
    await ed.setInput('#drawClosed', false);
    await ed.setInput('#drawSide', 'both');
    await ed.setInput('#drawWidth', 8);
    await ed.setInput('#drawSpacing', 3);
    await ed.setInput('#drawDensity', 0.7);
    for (const [x, y] of [
        [6, 8],
        [30, 12],
        [54, 8],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const f1 = await curve('forest-edge');
    assert.ok(f1.trees.length > 10);
    await ed.settle(30);
    await shot('4-forest');

    // 5. A forest filling a closed outline.
    await ed.setInput('#drawClosed', true);
    await ed.setInput('#drawSpacing', 4);
    for (const [x, y] of [
        [8, 36],
        [24, 36],
        [24, 54],
        [8, 54],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const f2 = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.closed && c.featureKind === 'forest-edge'), {
        what: 'filled forest',
    });
    await ed.settle(30);
    await shot('5-forest-filled');

    // 6. Move one of the line forest's trees by hand (the edit Select makes), then reshape the forest: that tree stays.
    const t = f1.trees.find(t => t[1] > 40) ?? f1.trees.at(-1);
    await ed.tool('place');
    await ed.frameOn(t[1], t[2], 20, { top: true });
    await ed.settle(10);
    await ed.dragGround(
        [
            [t[1], t[2]],
            [t[1], t[2] + 2],
            [t[1], t[2] + 6],
        ],
        { steps: 12 },
    );
    // (the trees are scattered afresh each run, so the drag may take a neighbour of t: the one it moved is followed)
    const [tree, ...at] = await ed.waitFor(
        trees => {
            const a = window.landscaper.area();
            for (const [id, x, y] of trees) {
                const o = a.objects.find(o => o.id === id);
                if (o && Math.hypot(o.x - x, o.y - y) > 1) return [id, o.x, o.y];
            }
            return null;
        },
        { arg: f1.trees, what: 'a tree moved by the drag' },
    );

    await ed.frameAll({ top: true });
    await ed.tool('draw');
    await ed.setInput('#drawClosed', false);
    await ed.clickGround(30, 12);
    await ed.dragGround([
        [30, 12],
        [30, 18],
    ]);
    assert.equal(await L(() => document.getElementById('drawSectionRow').hidden), true, 'nor a forest edge');
    await ed.press('Enter');
    const f1b = await ed.waitFor(
        id => {
            const c = window.landscaper.area().curves.find(c => c.id === id);
            return c && c.anchors[1].y > 15 && c;
        },
        { arg: f1.id, what: 'the reshaped forest' },
    );
    const moved = await L(id => window.landscaper.area().objects.find(o => o.id === id), tree);
    assert.deepEqual(moved && [moved.x, moved.y], at, 'the moved tree stays');
    assert.ok(at[1] > t[2] + 3, 'it was moved');
    assert.ok(!f1b.trees.some(e => e[0] === tree), 'not the forest’s');
    await ed.settle(30);
    await shot('6-forest-reshaped');

    // 7. Delete the line forest (open it, Delete), then Ctrl+Z.
    const before = await L(() => window.landscaper.area().objects.length);
    await ed.clickGround(30, 18);
    await ed.press('Delete');
    await ed.waitFor(id => !window.landscaper.area().curves.some(c => c.id === id), { arg: f1.id, what: 'forest gone' });
    const after = await L(() => window.landscaper.area().objects.length);
    assert.equal(after, before - f1b.trees.length);
    await ed.settle(30);
    await shot('7-forest-deleted');
    await ed.press('Control+z');
    await ed.waitFor(id => window.landscaper.area().curves.some(c => c.id === id), { arg: f1.id, what: 'forest back' });
    const back = await L(() => window.landscaper.area().objects.length);
    assert.equal(back, before);
    await ed.settle(30);
    await shot('8-undo');

    // 8. Delete the cliff and undo it.
    const h0 = await L(() => window.landscaper.area().heightAt(24, 24));
    await ed.clickGround(24, 20);
    await ed.press('Delete');
    await ed.waitFor(id => !window.landscaper.area().curves.some(c => c.id === id), { arg: c1.id, what: 'cliff gone' });
    const h1 = await L(() => window.landscaper.area().heightAt(24, 24));
    await ed.press('Control+z');
    await ed.waitFor(id => window.landscaper.area().curves.some(c => c.id === id), { arg: c1.id, what: 'cliff back' });
    const h2 = await L(() => window.landscaper.area().heightAt(24, 24));
    assert.equal(h1, 5);
    assert.equal(h2, h0);

    // 9. A cliff raised under part of the filled forest: its trees there go up with the ground, still the forest's; Ctrl+Z.
    const trees = () => window.landscaper.area().objects.map(o => [o.id, o.z]);
    const z0 = new Map(await L(trees));
    await ed.clickElement('#drawCliff');
    await ed.setInput('#drawClosed', false);
    await ed.setInput('#drawSide', 'left');
    await ed.setInput('#drawWidth', 10);
    await ed.setInput('#drawHeight', 4);
    await ed.setInput('#drawFalloff', 0);
    await ed.setInput('#drawFace', false);
    for (const [x, y] of [
        [2, 41],
        [15, 41],
        [28, 41],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const c3 = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.featureKind === 'cliff' && !c.closed && c.height === 4), {
        what: 'the cliff under the forest',
    });
    const up = await L(id => {
        const a = window.landscaper.area(),
            f = a.curves.find(c => c.id === id);
        return f.trees
            .filter(t => t[2] > 42.5 && t[2] < 50.5)
            .map(t => [t[0], t[3], a.objects.find(o => o.id === t[0])?.z, a.groundAt(t[1], t[2]), t[1]]);
    }, f2.id);
    // (each tree goes up as far as its ground: all 4 m mid-cliff, less where the cliff's ends die into the slope)
    assert.ok(up.length > 1, `${up.length} trees on the raised ground`);
    assert.ok(Math.max(...up.map(([id, , z]) => z - z0.get(id))) > 2, 'some went up most of the cliff');
    for (const [id, rec, z, g, x] of up) {
        assert.ok(z > z0.get(id) + 0.5, `tree ${id} at x ${x} went up: ${z0.get(id)} to ${z}`);
        assert.ok(Math.abs(z - g) < 0.01, `on the ground: ${z}, ${g}`);
        assert.equal(rec, z, "still the forest's");
    }
    await ed.frameOn(15, 44, 30);
    await ed.settle(30);
    await shot('10-trees-on-cliff');
    await ed.press('Control+z');
    await ed.waitFor(id => !window.landscaper.area().curves.some(c => c.id === id), { arg: c3.id, what: 'that cliff undone' });
    const z1 = new Map(await L(trees));
    for (const [id] of up) assert.equal(z1.get(id), z0.get(id), `tree ${id} back down`);
    await ed.settle(30);
    await shot('11-trees-undo');
    // 10. A road's middle point, chosen the same way, does offer a section.
    await ed.frameAll({ top: true });
    await ed.clickElement('#drawRoad');
    for (const [x, y] of [
        [34, 58],
        [46, 56],
        [58, 58],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    await ed.waitFor(() => window.landscaper.area().curves.find(c => c.featureKind === 'road'), { what: 'the road' });
    await ed.clickGround(46, 56);
    await ed.dragGround([
        [46, 56],
        [46, 55],
    ]);
    assert.equal(await L(() => document.getElementById('drawSectionRow').hidden), false, 'a road offers sections');
    await ed.press('Escape');

    await ed.frameAll({ top: false });
    await ed.settle(30);
    await shot('9-all');
    await ed.screenshot(join(out, '9-page.png'));
    console.log(`ok: cliffs ${c1.id} and ${c2.id}, forest edges ${f1.id} and ${f2.id}; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
