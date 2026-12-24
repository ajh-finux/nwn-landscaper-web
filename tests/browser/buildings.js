// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Place > building: the whole buildings an engine cuts from the game's tiles are listed first under their button and alone under
// their source, one is placed with a click and baked even with Placeable chosen, a placed one can't be made a placeable, and
// every one of them draws with all its textures. Needs the game (README.md here). Pictures in OUT. Run:
// node tests/browser/buildings.js [OUT] [--export]. With --export the area's game folder is copied to OUT/buildings-export.
// Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { cpSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const args = process.argv.slice(2).filter(a => a !== '--export');
const out = resolve(args[0] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: process.argv.includes('--export') } });
const L = (f, arg) => ed.eval(f, arg);
const objects = () => L(() => window.landscaper.area().objects);
const statusLine = () => L(() => document.getElementById('statusMsg').textContent);
try {
    await ed.newArea('buildings', { tiles: 16 });
    await ed.tool('place');
    const all = await L(async () => {
        const m = window.landscaper.view.models;
        await m.load();
        return m.index.filter(e => e.source === 'buildings').map(e => ({ model: e.p.model, name: e.p.name }));
    });
    assert.ok(all.length >= 40, `the engine's buildings: ${all.length}`);
    await L(() => [...document.querySelectorAll('#placeChips button')].find(b => b.textContent === 'building').click());
    await ed.waitFor(() => document.querySelectorAll('#placeResults .swatch').length > 0, { what: 'the building list' });
    const first = await L(() => document.querySelector('#placeResults .swatch small')?.textContent);
    assert.equal(first, 'Buildings', 'whole buildings first');
    await L(() => {
        document.getElementById('placeSearch').value = '';
        const from = document.getElementById('placeFrom');
        from.value = 'buildings';
        from.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(n => document.getElementById('placeCount').textContent.startsWith(`${n} found`), {
        arg: all.length,
        what: 'only them',
    });
    await ed.waitFor(() => [...document.querySelectorAll('#placeResults img')].slice(0, 12).every(i => i.src), {
        what: 'their pictures',
        timeout: 60000,
    });
    // Placed with Placeable chosen: baked all the same, and said.
    await L(() => {
        document.querySelector('#placeResults [data-model="@building:thatch1"]').click();
        document.querySelector('#placeMode [data-baked="0"]').click();
        document.getElementById('placeRandom').checked = false;
    });
    await ed.frameOn(80, 80, 60);
    await ed.clickGround(80, 80);
    await ed.waitFor(() => window.landscaper.area().objects.length === 1, { what: 'placed' });
    const [o] = await objects();
    assert.equal(o.model, '@building:thatch1');
    assert.equal(o.baked, true);
    assert.equal(o.appearance, undefined, 'no row');
    assert.match(await statusLine(), /always baked/);
    await ed.settle(6);
    await ed.screenshot(join(out, 'buildings-placed.png'));
    // Selected, it stays baked.
    await L(() => {
        const { view, area } = window.landscaper;
        view.select(area().objects[0]);
        document.querySelector('#placeMode [data-baked="0"]').click();
    });
    await ed.settle(4);
    assert.equal((await objects())[0].baked, true);
    // Every one, in rows.
    const spots = all.map((b, k) => ({ ...b, x: 12 + (k % 7) * 22.5, y: 12 + Math.floor(k / 7) * 22.5 }));
    await ed.apply({ type: 'remove', list: 'objects', ids: [o.id] });
    await ed.apply({
        type: 'add',
        list: 'objects',
        values: spots.map((b, k) => ({
            id: 100 + k,
            model: b.model,
            x: b.x,
            y: b.y,
            z: 5,
            bearing: 0,
            scale: 0.8,
            solid: true,
            baked: true,
        })),
    });
    const bad = await L(
        async names => {
            const m = window.landscaper.view.models;
            const wrong = [];
            for (const n of names) {
                const f = await m.flat(n).catch(() => null);
                if (!f?.positions.length || !f.footprint.length) wrong.push(n);
            }
            return wrong;
        },
        all.map(b => b.model),
    );
    assert.deepEqual(bad, [], 'every building has a shape and blocks');
    await ed.settle(10);
    await ed.frameAll();
    await ed.settle(6);
    await ed.screenshot(join(out, 'buildings-all.png'), { view: true });
    for (const [n, x, y] of [
        ['sw', 45, 35],
        ['se', 120, 35],
        ['nw', 45, 105],
        ['ne', 120, 105],
    ]) {
        await ed.frameOn(x, y, 75);
        await ed.settle(6);
        await ed.screenshot(join(out, `buildings-${n}.png`), { view: true });
    }
    if (process.argv.includes('--export')) {
        await ed.saved();
        await ed.clickElement('#btnExport');
        await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
        await ed.clickElement('#exportGo');
        await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
            timeout: 10 * 60 * 1000,
            every: 1000,
            what: 'the export',
        });
        const to = join(out, 'buildings-export');
        rmSync(to, { recursive: true, force: true });
        cpSync(join(dirname(ed.engine.log), 'user'), to, { recursive: true });
    }
    assert.deepEqual(ed.errors, []);
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
