// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Age and growth: a building aged from the Place panel, headstones all at once from Select; each draws the engine's aged model, one
// Ctrl+Z puts them back, and a placeable's controls are grey. Then a village and a graveyard gone to ruin, to be looked at. Needs the
// game (README.md here). Run: node tests/browser/ageing.js [OUT] [--export]. With --export the game folder is copied to
// OUT/ageing-export. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { cpSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const exporting = process.argv.includes('--export');
const args = process.argv.slice(2).filter(a => a !== '--export');
const out = resolve(args[0] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: exporting } });
const L = (f, arg) => ed.eval(f, arg);
const objects = () => L(() => window.landscaper.area().objects);
const slide = (id, v) =>
    L(
        ([id, v]) => {
            const input = document.getElementById(id);
            input.value = v;
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new Event('change'));
        },
        [id, v],
    );
/** Waits until object `id` is drawn aged as its record says. */
const drawn = id =>
    ed.waitFor(
        async id => {
            const { drawnModel } = await import('/js/area.js');
            const o = window.landscaper.area().objects.find(o => o.id === id);
            const c = window.landscaper.view.objectGroup?.children.find(c => c.userData.object?.id === id);
            return !!c && c.userData.drawn === drawnModel(o) && c.children.length > 0;
        },
        { arg: id, what: `object ${id} drawn`, timeout: 60000 },
    );
const triangles = id =>
    L(id => {
        let n = 0;
        window.landscaper.view.objectGroup.children
            .find(c => c.userData.object?.id === id)
            .traverse(m => {
                if (m.geometry) n += (m.geometry.index ?? m.geometry.attributes.position).count / 3;
            });
        return n;
    }, id);
const at = (id, model, x, y, more) => ({ id, model, x, y, z: 5, bearing: 0, scale: 1, solid: true, baked: true, ...more });
try {
    await ed.newArea('aged', { tiles: 8 });
    await ed.tool('place');
    const graves = await L(async () => {
        const m = window.landscaper.view.models;
        await m.load();
        const found = ['gravestone', 'tombstone', 'headstone'].flatMap(q => m.search(q, { limit: 50 }).results.map(p => p.model));
        return [...new Set([...found, 'plc_j08'])].slice(0, 4);
    });
    console.log(graves);
    await ed.apply({
        type: 'add',
        list: 'objects',
        values: [
            at(1, '@building:cityhse2', 20, 20),
            ...[2, 3, 4].map(k => at(k, graves[k % graves.length], 34 + 2 * k, 20)),
            at(5, graves[0], 50, 20, { baked: false }),
        ],
    });
    await drawn(1);
    const whole = await triangles(1);
    const select = id =>
        L(async id => {
            const { selectObject } = await import('/js/place.js');
            selectObject(window.landscaper.area().objects.find(o => o.id === id));
        }, id);
    await select(1);
    await slide('placeAgeWear', 80);
    await slide('placeAgeIvy', 40);
    await L(() => document.querySelector('#placeAgeState [data-state="abandoned"]').click());
    await ed.waitFor(() => window.landscaper.area().objects[0].age?.state === 'abandoned', { what: 'abandoned' });
    const [house] = await objects();
    assert.deepEqual([house.age.wear, house.age.ivy], [0.8, 0.4]);
    await drawn(1);
    const old = await triangles(1);
    assert.ok(old > 1.5 * whole, `${whole} triangles, aged ${old}`);
    await ed.frameOn(20, 20, 24);
    await ed.settle(4);
    await ed.screenshot(join(out, 'ageing-place.png'));
    await L(() => document.getElementById('placeAgeSeed').click());
    await ed.waitFor(s => window.landscaper.area().objects[0].age.seed !== s, { arg: house.age.seed, what: 'reshuffled' });
    for (let k = 0; k < 4; k++) await ed.press('Control+z');
    await ed.waitFor(() => !window.landscaper.area().objects[0].age, { what: 'as new again' });
    await drawn(1);
    assert.equal(await triangles(1), whole);
    // A placeable can't.
    await select(5);
    assert.ok(await L(() => document.getElementById('placeAgeWear').disabled));
    // Headstones, all at once.
    await ed.tool('select');
    await ed.frameOn(43, 20, 24);
    await ed.settle(3);
    await ed.dragGround(
        [
            [34, 16],
            [44, 21],
            [54, 24],
        ],
        { steps: 10 },
    );
    await ed.waitFor(() => !document.getElementById('selectAge').hidden, { what: 'the age of the selection' });
    await slide('selectAgeMoss', 60);
    await slide('selectAgeWear', 100);
    await ed.waitFor(() => window.landscaper.area().objects.filter(o => o.age?.moss === 0.6 && o.age.wear === 1).length === 3, {
        what: 'all aged at once',
    });
    assert.equal((await objects()).find(o => o.id === 5).age, undefined, 'the placeable stays');
    assert.equal(new Set((await objects()).filter(o => o.age).map(o => o.age.seed)).size, 3, 'each its own way');
    for (const id of [2, 3, 4]) await drawn(id);
    await ed.settle(4);
    assert.equal(await L(() => document.querySelectorAll('.select-overlay polygon').length), 4, 'all four outlined still');
    await ed.screenshot(join(out, 'ageing-select.png'));
    await ed.press('Control+z');
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects.every(o => !o.age), { what: 'all as new in two steps' });
    // A village and a graveyard, for the pictures and the export.
    await ed.apply({ type: 'remove', list: 'objects', ids: [1, 2, 3, 4, 5] });
    const village = [
        ['@building:cityhse2', 14, 60, { wear: 0.6, moss: 0.5, ivy: 0.5 }],
        ['@building:thatch1', 32, 62, { state: 'abandoned', wear: 0.7, moss: 0.3 }],
        ['@building:tower1', 50, 62, { state: 'ruined', wear: 0.6, ivy: 0.6, moss: 0.4 }],
        ['@building:barn', 68, 60, { state: 'burnt', wear: 0.5 }],
        ['@building:smfarm', 14, 38, { state: 'ruined', wear: 1, moss: 0.7, ivy: 0.4 }],
        ['@building:cityhse2', 68, 36, null],
        ['px2_e02', 41, 33, { wear: 0.8, moss: 0.5, ivy: 0.3 }],
    ].map(([m, x, y, age], k) => at(10 + k, m, x, y, age && { age: { ...age, seed: 5 + k } }));
    const yard = Array.from({ length: 15 }, (_, k) =>
        at(30 + k, graves[k % graves.length], 33 + (k % 5) * 4, 14 + Math.floor(k / 5) * 5, {
            age: { wear: 1, moss: 0.5, ivy: k % 4 ? 0 : 0.5, seed: k, ...(k % 7 === 3 && { state: 'ruined' }) },
        }),
    );
    await ed.apply({ type: 'add', list: 'objects', values: [...village, ...yard] });
    for (const o of [...village, ...yard]) await drawn(o.id);
    await ed.frameOn(40, 44, 70);
    await ed.settle(6);
    await ed.screenshot(join(out, 'ageing-village.png'), { view: true });
    await ed.frameOn(41, 19, 20);
    await ed.settle(6);
    await ed.screenshot(join(out, 'ageing-graves.png'), { view: true });
    if (exporting) {
        await ed.saved();
        await ed.clickElement('#btnExport');
        await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
        await ed.clickElement('#exportGo');
        await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
            timeout: 5 * 60 * 1000,
            every: 1000,
            what: 'the export',
        });
        const to = join(out, 'ageing-export');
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
