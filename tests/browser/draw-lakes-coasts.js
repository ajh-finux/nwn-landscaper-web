// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Lake and Draw > Coast in a real browser: a lake's outline clicked round, its cross-section and depth dots shown
// before Apply, cut, opened again and given water; a coast drawn along the east with its sea out to the edge and on into the
// band, its ends eased back up to the land, then given water that runs on past the edge (seen from inside looking out); each
// checked in the area's data and screenshotted, then undone and redone; after a save, both put in a layer, hidden (no lines,
// nothing opens) and locked (nothing opens); Select's Lines picks the lake by the side that closes its outline. Run: node tests/browser/draw-lakes-coasts.js [OUT].
// Exit 1 on a failure. Prints the saved area's file, kept for an export (`landscaper export` / `landscaper check`), as
// `area: PATH`.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: true } });
const shapes = () => ed.eval(() => window.landscaper.area().curves.map(c => c.shape ?? c.featureKind));
try {
    await ed.newArea('lakecoast', { tiles: 6 });
    await ed.frameAll({ top: true });
    await ed.tool('draw');

    // A lake: five points round (20, 34), a smooth bell 3 m deep.
    await ed.clickElement('#drawLake');
    await ed.setInput('#drawDepth', 3);
    await ed.setInput('#drawBank', 5);
    for (const [x, y] of [
        [10, 30],
        [18, 22],
        [30, 26],
        [30, 40],
        [14, 44],
    ])
        await ed.clickGround(x, y);
    // Before Apply: the dots and the cross-section, the ground not cut yet.
    const before = await ed.eval(() => ({
        text: document.getElementById('drawProfileText').textContent,
        shown: !document.getElementById('drawProfileView').hidden,
        points: document.getElementById('drawProfileBed').getAttribute('points').split(' ').length,
        h: window.landscaper.area().heightAt(20, 34),
    }));
    assert.ok(before.shown && before.points > 40, `the cross-section shows: ${JSON.stringify(before)}`);
    assert.match(before.text, /Across its deepest.*Dots: the cut/);
    assert.equal(before.h, 5, 'nothing cut before Apply');
    await ed.screenshot(join(out, 'lake-0-preview.png'), { view: true });
    await ed.screenshot(join(out, 'lake-0-panel.png'));
    await ed.press('Enter');
    const lake = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.shape === 'lake'), { what: 'the lake' });
    assert.equal(lake.anchors.length, 5);
    const deepest = await ed.eval(() => window.landscaper.area().heightAt(20, 34));
    assert.ok(deepest < 5 - 2, `the lake is cut (${deepest})`);
    await ed.screenshot(join(out, 'lake-1-dry.png'), { view: true });

    // Opened again (a click on its shore) and given water at the lowest ground round it.
    await ed.clickGround(10, 30);
    await ed.waitFor(() => document.getElementById('drawLake').classList.contains('active'), { what: 'the lake open' });
    await ed.setInput('#drawWet', true);
    await ed.setInput('#drawBed', true);
    await ed.texture('Pebbles');
    await ed.press('Enter');
    await ed.waitFor(() => window.landscaper.area().curves.find(c => c.shape === 'lake')?.water.length > 0, {
        what: "the lake's water",
    });
    await ed.frameOn(20, 34, 36);
    await ed.screenshot(join(out, 'lake-2-wet.png'), { view: true });

    // A coast along x = 44, north to south, its sea on the left (east, walking south), out to the area's edge: dry.
    await ed.frameAll({ top: true });
    await ed.clickElement('#drawCoast');
    await ed.setInput('#drawWidth', 24);
    await ed.setInput('#drawShelf', 5);
    await ed.setInput('#drawDepth', 4);
    await ed.setInput('#drawSea', 'left');
    await ed.setInput('#drawWet', false);
    await ed.setInput('#drawBed', false);
    for (const [x, y] of [
        [44, 56],
        [42, 40],
        [46, 22],
        [44, 4],
    ])
        await ed.clickGround(x, y);
    const coastText = await ed.eval(() => document.getElementById('drawProfileText').textContent);
    assert.match(coastText, /Shore \(left\) to sea, 24 m/);
    await ed.screenshot(join(out, 'coast-0-preview.png'), { view: true });
    await ed.press('Enter');
    const coast = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.shape === 'coast'), { what: 'the coast' });
    assert.equal(coast.sea, 'left');
    const [land, sea] = await ed.eval(() => [window.landscaper.area().heightAt(40, 30), window.landscaper.area().heightAt(58, 30)]);
    assert.equal(land, 5, 'the land side stays');
    assert.ok(sea < 5 - 2, `the sea side is cut (${sea})`);
    // Past its south end the sea bed eases back up to the land over the shelf (5 m): no square step.
    const ease = await ed.eval(() => [50, 56, 58, 60].map(y => window.landscaper.area().heightAt(52, y)));
    assert.ok(ease[0] < ease[2] && ease[2] < ease[3] && ease[3] < 5, `the end eases up: ${ease}`);
    // Past the edge the band's sea bed runs on from it: no wall.
    const wall = await ed.eval(() => {
        const a = window.landscaper.area(),
            b = a.band,
            bh = (x, y) => b.heights[(Math.round(y / 0.625) + b.n) * b.nx + Math.round(x / 0.625) + b.n],
            at = x => bh(x, 30);
        return { edge: a.heightAt(60, 30), past: at(61.25), far: at(80), north: bh(52, -10), south: bh(52, 70), land: bh(20, -10) };
    });
    assert.ok(Math.abs(wall.past - wall.edge) < 0.5 && wall.far <= wall.edge + 0.01, `no wall at the edge: ${JSON.stringify(wall)}`);
    // Past its ends the band stays land: no channel runs on north or south.
    assert.ok(wall.north === wall.land && wall.south === wall.land, `no channel past the ends: ${JSON.stringify(wall)}`);
    await ed.frameOn(48, 30, 40);
    await ed.screenshot(join(out, 'coast-1-dry.png'), { view: true });

    // Opened again and given water to 4.5 m: the sea reaches the area's edge and runs on over the band past it.
    await ed.clickGround(42, 40);
    await ed.waitFor(() => document.getElementById('drawCoast').classList.contains('active'), { what: 'the coast open' });
    await ed.setInput('#drawWet', true);
    await ed.setInput('#drawWaterLevel', 4.5);
    await ed.press('Enter');
    const wet = await ed.waitFor(
        () => {
            const a = window.landscaper.area(),
                b = a.band,
                c = a.curves.find(c => c.shape === 'coast');
            const past = b.waterLevel?.[(Math.round(30 / 0.625) + b.n) * b.nx + Math.round(70 / 0.625) + b.n];
            return c?.water?.length > 0 && past === 4.5 && { edge: a.waterLevel[Math.round(30 / 0.625) * a.nx + a.nx - 1], past };
        },
        { what: "the coast's water past the edge" },
    );
    // Seen from inside the area, on the shore, looking east out past the edge.
    await ed.eval(() => {
        const v = window.landscaper.view,
            sy = window.landscaper.area().sizeY;
        v.controls.target.set(90, 4.5, sy - 30);
        v.camera.position.set(34, 10, sy - 22);
        v.controls.update();
    });
    await ed.settle(6);
    await ed.screenshot(join(out, 'coast-2-wet-edge.png'), { view: true });
    // Its south end from the shore, eased up to the land in the area and in the band.
    await ed.eval(() => {
        const v = window.landscaper.view,
            sy = window.landscaper.area().sizeY;
        v.controls.target.set(62, 3, sy - 58);
        v.camera.position.set(38, 9, sy - 40);
        v.controls.update();
    });
    await ed.settle(6);
    await ed.screenshot(join(out, 'coast-3-wet-end.png'), { view: true });
    await ed.frameAll({ top: false });
    await ed.screenshot(join(out, 'coast-4-wet-whole.png'), { view: true });

    // One step each: undo takes the coast's water, then the coast; redo gives them back.
    await ed.press('Control+z');
    await ed.waitFor(() => !window.landscaper.area().curves.find(c => c.shape === 'coast')?.water?.length, {
        what: "the coast's water undone",
    });
    await ed.press('Control+z');
    await ed.waitFor(() => !window.landscaper.area().curves.some(c => c.shape === 'coast'), { what: 'the coast undone' });
    await ed.press('Control+y');
    await ed.press('Control+y');
    await ed.waitFor(() => window.landscaper.area().curves.find(c => c.shape === 'coast')?.water?.length > 0, {
        what: 'the wet coast redone',
    });
    assert.deepEqual(await shapes(), ['lake', 'coast']);

    // Saved and opened again.
    await ed.saved();
    await ed.reload();
    await ed.openArea('lakecoast');
    assert.deepEqual(await shapes(), ['lake', 'coast']);
    await ed.frameAll({ top: false });
    await ed.screenshot(join(out, 'lakecoast-reopened.png'), { view: true });

    // In a layer: the lake opened and a new layer Water made (it goes in), the coast opened and put in with its row's +. Hidden,
    // their lines aren't drawn and a click on a shore opens nothing; locked, nothing opens either; unlocked, the coast opens.
    await ed.tool('draw');
    await ed.frameAll({ top: true });
    await ed.clickGround(10, 30);
    await ed.waitFor(() => !document.getElementById('drawDelete').hidden, { what: 'the lake open' });
    await ed.clickElement('#layerNew');
    await ed.waitFor(() => document.getElementById('askDialog').open, { what: 'the name asked' });
    await ed.eval(() => {
        document.getElementById('askInput').value = 'Water';
    });
    await ed.answer(true);
    const water = await ed.waitFor(() => window.landscaper.area().layers?.[0]?.id, { what: 'the layer made' });
    await ed.press('Escape');
    await ed.clickGround(42, 40);
    await ed.waitFor(() => document.getElementById('drawCoast').classList.contains('active'), { what: 'the coast open' });
    const row = (id, pick) =>
        ed.eval(
            ([i, k]) => {
                const r = document.querySelector(`#layerList [data-layer="${i}"]`);
                (typeof k === 'number'
                    ? r.querySelectorAll('input')[k]
                    : [...r.querySelectorAll('button')].find(b => b.textContent === k)
                ).click();
            },
            [id, pick],
        );
    await row(water, '+');
    const items = await ed.waitFor(
        () => window.landscaper.area().layers[0].items.length === 2 && window.landscaper.area().layers[0].items,
        {
            what: 'both in the layer',
        },
    );
    assert.deepEqual(items, [`curve:${lake.id}`, `curve:${coast.id}`]);
    await ed.press('Escape');
    const lines = () =>
        ed.eval(() => (window.landscaper.view.drawLines ?? []).reduce((n, l) => n + l.geometry.attributes.position.count, 0));
    const opens = async (x, y) => {
        await ed.clickGround(x, y);
        await ed.settle(2);
        const o = await ed.eval(() => !document.getElementById('drawDelete').hidden);
        await ed.press('Escape');
        return o;
    };
    await ed.settle(3);
    const all = await lines();
    await row(water, 0);
    await ed.settle(3);
    assert.equal(await lines(), 0, `hidden: no lines drawn (${all} before)`);
    assert.equal(await opens(10, 30), false, 'hidden: the lake does not open');
    await ed.screenshot(join(out, 'layer-hidden.png'), { view: true });
    await row(water, 0);
    await row(water, 1);
    await ed.settle(3);
    assert.equal(await lines(), all, 'shown again');
    assert.equal(await opens(42, 40), false, 'locked: the coast does not open');
    await row(water, 1);
    assert.equal(await opens(42, 40), true, 'unlocked: it opens');
    assert.deepEqual(await ed.eval(() => window.landscaper.area().layers.map(l => [l.name, !!l.hidden, !!l.locked])), [
        ['Water', false, false],
    ]);
    // Select's Lines picks the lake on the side that closes its outline, from its last point back to its first.
    const side = await ed.eval(async () => {
        const { curveLine } = await import('/js/sides.js'),
            p = curveLine(window.landscaper.area().curves.find(c => c.shape === 'lake')),
            q = p.reduce((b, v) => (Math.hypot(v.x - 12, v.y - 37) < Math.hypot(b.x - 12, b.y - 37) ? v : b));
        return [q.x, q.y];
    });
    assert.ok(Math.hypot(side[0] - 12, side[1] - 37) < 3, `its closing side runs by (12, 37): ${side}`);
    await ed.tool('select');
    await ed.eval(() => document.querySelector('#selectShape [data-shape="lines"]').click());
    await ed.clickGround(...side);
    assert.match(await ed.eval(() => document.getElementById('selectLineInfo').textContent), /Lake 1/);
    await ed.screenshot(join(out, 'lake-3-select.png'), { view: true });
    await ed.saved();
    console.log(`area: ${join(ed.engine.data, 'areas', 'lakecoast.json')}`);
    console.log(
        `ok: lake ${lake.id} and coast ${coast.id} drawn, watered (sea past the edge: ${JSON.stringify(wet)}), undone, saved and opened again, put in a layer, hidden and locked, the lake picked in Select by its closing side; screenshots in ${out}`,
    );
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
