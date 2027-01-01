// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Ground cover painted with the Paint panel: each kind, its plants drawn, undone, redone, taken off and read back; a texture
// carrying its own cover sets the panel's.
// Usage: node tests/browser/cover.js [folder for the pictures]

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openEditor } from './driver.js';

const out = process.argv[2],
    ed = await openEditor(),
    // (the brush stamps once a frame: the pointer rests between moves, as a hand's does)
    brush = async y => {
        const m = ed.page.mouse,
            at = [];
        for (let x = 8; x <= 32; x += 3) at.push(await ed.screenPoint(x, y));
        await m.move(at[0].x, at[0].y);
        await m.down();
        for (const p of at) {
            await m.move(p.x, p.y);
            await ed.settle(2);
        }
        await m.up();
        await ed.settle(2);
    },
    look = () =>
        ed.eval(() => {
            const a = window.landscaper.area(),
                c = a.cover,
                kinds = {};
            for (const v of c ?? []) if (v) kinds[v >> 5] = (kinds[v >> 5] ?? 0) + 1;
            return { kinds, painted: a.palette.length };
        }),
    plants = () =>
        ed.eval(() => {
            let n = 0;
            window.landscaper.view.scene.traverse(o => {
                if (o.isMesh && o.visible && o.parent?.name === 'cover') n += o.geometry.attributes.position.count / 3;
            });
            return n;
        }),
    grown = async test => {
        for (let k = 0, last = -1; k < 100; k++) {
            await ed.settle(3);
            const n = await plants();
            if (n === last && test(n)) return n;
            last = n;
        }
        throw new Error(`the plants never came right (${await plants()} triangles)`);
    },
    picture = (name, opts) => (out ? ed.screenshot(join(out, `cover-${name}.png`), opts) : null);

try {
    await ed.newArea('cover', { tiles: 4 });
    await ed.tool('paint');
    await ed.frameOn(20, 20, 34);
    assert.equal(await ed.eval(() => document.getElementById('coverAmountRow').hidden), true);
    await ed.setInput('#coverOnly', true);
    const ROWS = [
        ['pebbles', 5],
        ['grass', 11],
        ['weeds', 17],
        ['flowers', 23],
        ['mixed', 29],
        ['dandelions', 35],
    ];
    for (const [kind, y] of ROWS) {
        await ed.clickElement(`#coverKinds [data-cover="${kind}"]`);
        await brush(y);
    }
    let r = await look();
    assert.deepEqual(Object.keys(r.kinds), ['1', '2', '3', '4', '5', '6']);
    const all = await grown(n => n > 0);
    await picture('panel');
    if (out)
        for (const [name, y] of ROWS) {
            await ed.frameOn(20, y, 5);
            await grown(n => n > 0);
            await picture(name, { view: true });
        }

    // Where it is painted shows as a tint: by itself while cover is painted, by its key at any time.
    const tinted = () =>
        ed.eval(() => [
            window.landscaper.view.uniforms.uCovered.value,
            !document.getElementById('coverKey').hidden,
            document.getElementById('showCover').checked,
        ]);
    const shows = async (on, when) => assert.deepEqual(await tinted(), [on, on, on], when);
    await shows(true, 'painting cover');
    await ed.frameOn(20, 20, 34);
    // (software drawing's note lies over the colours' key)
    await ed.eval(() => document.getElementById('softGpuClose')?.click());
    await picture('tinted');
    await ed.press('k');
    await shows(false, 'turned off while painting');
    await picture('untinted', { view: true });
    await ed.press('k');
    await shows(true, 'and on again');
    await ed.tool('raise');
    await shows(false, 'another tool');
    await ed.press('k');
    await shows(true, 'by its key in another tool');
    await ed.press('k');
    await ed.tool('paint');
    await shows(true, 'back at painting cover');

    await ed.press('Control+z');
    assert.deepEqual(Object.keys((await look()).kinds), ['1', '2', '3', '4', '5']);
    await grown(n => n > 0 && n < all);
    await ed.press('Control+y');
    assert.deepEqual((await look()).kinds, r.kinds);
    assert.equal(await grown(n => n > 0), all);

    // Taken off with None; the rest is what the engine keeps.
    await ed.frameOn(20, 20, 34);
    await ed.clickElement('#coverKinds [data-cover="none"]');
    await brush(11);
    r = await look();
    assert.equal(
        await ed.eval(() => {
            const a = window.landscaper.area(),
                { i, j } = a.sampleAt(20, 11);
            return a.cover[j * a.nx + i];
        }),
        0,
    );
    const left = await grown(n => n > 0 && n < all);
    await ed.saved();
    await ed.reload();
    assert.deepEqual((await look()).kinds, r.kinds);
    await ed.frameOn(20, 20, 34);
    assert.equal(await grown(n => n > 0), left);

    // A texture whose library entry carries cover sets the panel's; one without gives back what it had.
    const file = join(ed.engine.data, 'textures', 'catalog.json'),
        catalog = JSON.parse(readFileSync(file, 'utf8')),
        grass = catalog.textures.find(t => t.category === 'Grass');
    catalog.textures.push({ ...grass, id: 'grassDandel', name: 'Grass with dandelions', cover: { kind: 'dandelions', amount: 20 } });
    writeFileSync(file, JSON.stringify(catalog));
    await ed.reload();
    await ed.tool('paint');
    const row = () =>
        ed.eval(() => ({
            kind: document.querySelector('#coverKinds .active')?.dataset.cover,
            amount: +document.getElementById('coverAmount').value,
        }));
    await ed.clickElement('#coverKinds [data-cover="pebbles"]');
    await ed.setInput('#coverAmount', 7);
    await ed.texture('Grass with dandelions');
    assert.deepEqual(await row(), { kind: 'dandelions', amount: 20 });
    await ed.texture(grass.name);
    assert.deepEqual(await row(), { kind: 'pebbles', amount: 7 }, 'given back');
    await ed.texture('Grass with dandelions');
    await ed.clickElement('#coverKinds [data-cover="weeds"]');
    await ed.texture(grass.name);
    assert.deepEqual(await row(), { kind: 'weeds', amount: 20 }, 'changed since, so kept');
    process.stdout.write(`cover: ok, ${all} triangles\n`);
} finally {
    await ed.close();
}
