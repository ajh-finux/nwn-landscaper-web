// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint > Add your own…: a hak's textures show as thumbnails (its normal map doesn't), two are picked and one named, and they
// go into the library under their category with the first one ready to paint, and an export puts it in the texture hak; picture files (a PNG with its normal map, a TGA, a
// JPG) go in the same way; a file that is no picture is refused; a texture painted with can't be removed, another can.
// The hak and the pictures are made here. Pictures in OUT. Run: node tests/browser/own-textures.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor, until } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
// (Never a library linked in from elsewhere: this one is written to.)
delete process.env.LANDSCAPER_TEXTURES;

/** A `side` px TGA (24 bits) of `colour(x, y)`: [r, g, b], 0 to 255. */
function tga(side, colour) {
    const d = Buffer.alloc(18 + side * side * 3);
    d[2] = 2;
    d.writeUInt16LE(side, 12);
    d.writeUInt16LE(side, 14);
    d[16] = 24;
    for (let i = 0; i < side * side; i++) {
        const [r, g, b] = colour(i % side, Math.floor(i / side));
        d.set([b, g, r], 18 + i * 3);
    }
    return d;
}

/** A hak of `files`: { name: TGA bytes }. */
function hak(files) {
    const list = Object.entries(files);
    const head = Buffer.alloc(160);
    head.write('HAK V1.0', 0, 'latin1');
    const keys = 160,
        sizes = keys + list.length * 24;
    let at = sizes + list.length * 8;
    head.writeUInt32LE(list.length, 16);
    for (const [k, v] of [
        [20, 160],
        [24, keys],
        [28, sizes],
    ])
        head.writeUInt32LE(v, k);
    const k = Buffer.alloc(list.length * 24),
        r = Buffer.alloc(list.length * 8);
    for (const [i, [name, data]] of list.entries()) {
        k.write(name, i * 24, 16, 'latin1');
        k.writeUInt32LE(i, i * 24 + 16);
        k.writeUInt16LE(3, i * 24 + 20);
        r.writeUInt32LE(at, i * 8);
        r.writeUInt32LE(data.length, i * 8 + 4);
        at += data.length;
    }
    return Buffer.concat([head, k, r, ...list.map(([, d]) => d)]);
}

const checks = (a, b, n) => (x, y) => ((Math.floor(x / n) + Math.floor(y / n)) % 2 ? a : b);
const work = mkdtempSync(join(tmpdir(), 'ls-own-'));
const user = join(work, 'user');
mkdirSync(join(user, 'hak'), { recursive: true });
writeFileSync(
    join(user, 'hak', 'my_hak.hak'),
    hak({
        my_moss_01: tga(128, checks([60, 120, 50], [80, 140, 60], 16)),
        my_brick: tga(128, checks([150, 70, 50], [170, 90, 60], 32)),
        my_brick_n: tga(128, () => [128, 128, 255]),
        my_sand: tga(100, checks([200, 180, 120], [210, 190, 130], 10)),
        po_my_face_h: tga(64, () => [200, 150, 120]),
    }),
);
const ed = await openEditor({ engineOpts: { user, env: { LANDSCAPER_HAKS: 'my_hak' } } });
const L = (f, arg) => ed.eval(f, arg);
const catalog = () => JSON.parse(readFileSync(join(ed.engine.data, 'textures', 'catalog.json'), 'utf8')).textures;
const own = () => catalog().filter(t => t.own);
const shut = () => ed.waitFor(() => !document.getElementById('ownDialog').open, { what: 'the dialog to close', timeout: 60000 });
const page = ed.page;
try {
    await ed.newArea('owntex', { tiles: 4 });
    await ed.tool('paint');
    await ed.settle(10);
    await ed.screenshot(join(out, 'own-panel.png'));

    // From the hak.
    await page.click('#btnOwnTextures');
    const tiles = await ed.waitFor(
        () => {
            const t = [...document.querySelectorAll('#ownGrid button')].map(b => b.dataset.texture);
            return t.length ? t : null;
        },
        { what: "the hak's thumbnails" },
    );
    assert.deepEqual(tiles, ['my_brick', 'my_moss_01', 'my_sand'], 'no portrait, and no normal map of its own');
    await page.click('#ownGrid button[data-texture="my_moss_01"]');
    await page.click('#ownGrid button[data-texture="my_brick"]');
    await page.click('#ownGrid button[data-texture="my_sand"]');
    await page.click('#ownGrid button[data-texture="my_sand"]');
    await page.fill('#ownChosen li:first-child input', 'Old moss');
    await page.fill('#ownCategory', 'Ruins');
    await page.fill('#ownMetres', '6');
    await ed.settle(10);
    await ed.screenshot(join(out, 'own-haks.png'));
    assert.equal(await page.textContent('#ownAdd'), 'Add 2 textures');
    await page.click('#ownAdd');
    await shut();
    let have = own();
    assert.deepEqual(
        have.map(t => [t.id, t.name, t.category, t.metres, !!t.normal]),
        [
            ['mymoss01', 'Old moss', 'Ruins', 6, false],
            ['mybrick', 'My brick', 'Ruins', 6, true],
        ],
    );
    assert.equal(have[1].surface, 4, 'brick sounds as stone');
    assert.match(await page.textContent('#statusMsg'), /Added 2 textures to Ruins/);
    const lit = () =>
        L(() => document.querySelector('#paletteBody .swatch.active, #paletteBody .swatch[aria-pressed="true"]')?.dataset.texture);
    assert.equal(await lit(), 'mymoss01', 'the first is ready to paint with');
    await ed.settle(10);
    await ed.screenshot(join(out, 'own-added.png'));

    // Painted with it, and exported: it is in the texture hak.
    await ed.frameAll({ top: true });
    await ed.dragGround([
        [10, 20],
        [30, 20],
    ]);
    assert.equal(await L(() => window.landscaper.area().textureAt(20, 20)), 'mymoss01');
    await ed.settle(20);
    await ed.screenshot(join(out, 'own-painted.png'), { view: true });
    await ed.saved();
    await ed.clickElement('#btnExport');
    await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
    await ed.clickElement('#exportGo');
    const texHak = join(user, 'hak', 'ls_textures.hak');
    await until(() => existsSync(texHak) && readFileSync(texHak).includes('ls_mymoss01'), { timeout: 90000, what: 'its texture hak' });
    await until(() => L(() => !document.getElementById('exportGo')?.disabled), { timeout: 90000, what: 'the export to end' });
    await L(() => document.getElementById('exportDialog').close());

    // From files: a JPG is drawn by the browser first.
    const jpg = await L(async () => {
        const c = document.createElement('canvas');
        c.width = 300;
        c.height = 200;
        c.getContext('2d').fillStyle = '#5577aa';
        c.getContext('2d').fillRect(0, 0, 300, 200);
        const read = async type => [...new Uint8Array(await (await new Promise(r => c.toBlob(r, type))).arrayBuffer())];
        return { jpg: await read('image/jpeg'), png: await read('image/png') };
    });
    const files = [
        { name: 'blue_slate.png', mimeType: 'image/png', buffer: Buffer.from(jpg.png) },
        { name: 'blue_slate_n.tga', mimeType: '', buffer: tga(64, () => [128, 128, 255]) },
        { name: 'ash.tga', mimeType: '', buffer: tga(256, checks([90, 90, 90], [110, 110, 110], 32)) },
        { name: 'sea-ice.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg.jpg) },
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no') },
    ];
    await page.click('#btnOwnTextures');
    await ed.waitFor(() => !document.getElementById('ownBody').hidden, { what: 'the dialog filled' });
    await page.click('#ownFromFiles');
    await page.setInputFiles('#ownFile', files);
    assert.match(await page.textContent('#ownStatus'), /notes\.txt/);
    await page.fill('#ownCategory', '');
    await page.click('.own-pattern');
    await ed.settle(10);
    await ed.screenshot(join(out, 'own-files.png'));
    await page.click('#ownAdd');
    await shut();
    have = own().slice(2);
    assert.deepEqual(
        have.map(t => [t.id, t.name, t.category, t.size, !!t.normal]),
        [
            ['blueslate', 'Blue slate', 'My textures', [256, 128], true],
            ['ash', 'Ash', 'My textures', [256, 256], false],
            ['seaice', 'Sea ice', 'My textures', [256, 128], false],
        ],
    );
    assert.deepEqual(
        own().map(t => t.edge),
        ['broken', 'broken', 'crisp', 'crisp', 'crisp'],
        'a regular pattern keeps its lines',
    );

    // A broken file stays in the list with why; the good one beside it goes in.
    await page.click('#btnOwnTextures');
    await ed.waitFor(() => !document.getElementById('ownBody').hidden, { what: 'the dialog filled' });
    await page.click('#ownFromFiles');
    await page.setInputFiles('#ownFile', [
        { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') },
        { name: 'fine.tga', mimeType: '', buffer: tga(64, () => [10, 20, 30]) },
    ]);
    await page.click('#ownAdd');
    await ed.waitFor(() => /broken\.png is not/.test(document.getElementById('ownStatus').textContent), { what: 'why broken.png is left' });
    assert.deepEqual(await L(() => [...document.querySelectorAll('#ownChosen small')].map(s => s.textContent)), ['broken.png']);
    assert.ok(own().some(t => t.id === 'fine'));

    // Removing: refused while an area is painted with it, done when none is.
    const remove = async id => {
        await L(() => (document.getElementById('ownHave').open = true));
        await page.click(`#ownHaveList li[data-own="${id}"] button`);
        await page.click('#askOk');
    };
    await remove('mymoss01');
    await ed.waitFor(() => /1 area paints with Old moss/.test(document.getElementById('ownStatus').textContent), { what: 'why it stays' });
    await ed.screenshot(join(out, 'own-have.png'));
    await remove('fine');
    await ed.waitFor(() => /Removed Fine/.test(document.getElementById('ownStatus').textContent), { what: 'it removed' });
    assert.ok(!own().some(t => t.id === 'fine'));
    await page.click('#ownDialog button[value="cancel"]');
    await ed.settle(10);
    // (the broken PNG and the painted texture's removal are refused as they should be; the first draws no thumbnail)
    const errors = ed.errors.filter(e => !/own\/(picture|remove)|blob:/.test(e));
    assert.deepEqual(errors, []);
    console.log('own textures: ok');
} catch (err) {
    console.error(err);
    await ed.screenshot(join(out, 'own-failed.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    await ed.close();
    rmSync(work, { recursive: true, force: true });
}
