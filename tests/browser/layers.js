// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Design layers (layers.js, layerpanel.js) in the page, then in a live session of two browsers on one engine. Three cliffs; the
// first clicked open in Draw and put in a new layer Survey; hidden, its line isn't drawn and a click there opens nothing; Ctrl+Z
// shows it again; locked, likewise nothing opens; a second picture added to the underlay and put in the layer; the layer exported
// to a layer file and imported into another area as one edit, its curve drawn there with a new id; then shared live: the guest
// hides the layer, the host locks it and moves another layer over it, the guest's Ctrl+Z shows it again and keeps the host's
// lock, each page the same after every step. Screenshots in OUT.
// Run: node tests/browser/layers.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const NAME = 'laytest';
const OTHER = 'laytwo';
const step = s => console.log(`step ${s}`);
const host = await openEditor();
let guest = null;
const pages = () => [host, guest].filter(Boolean);
const shot = async (name, eds = pages()) => {
    for (const ed of eds) {
        await ed.settle(10);
        await ed.screenshot(join(out, `layers-${name}${ed === guest ? '-guest' : ''}.png`), { view: false });
    }
};
const layers = ed => ed.eval(() => structuredClone(window.landscaper.area().layers));
/** Whether a saved curve is open in Draw (its Delete shows). */
const open = ed => ed.eval(() => !document.getElementById('drawDelete').hidden);
/** How much of the saved curves' lines Draw draws: its line segments' points. */
const lines = ed => ed.eval(() => (window.landscaper.view.drawLines ?? []).reduce((n, l) => n + l.geometry.attributes.position.count, 0));
const cliff = y => ({
    type: 'curve',
    featureKind: 'cliff',
    anchors: [
        { x: 5, y },
        { x: 35, y },
    ],
    side: 'left',
    width: 4,
    height: 2,
    falloff: 0,
    rough: 0,
});
/** A 4 by 4 PNG: red over blue. */
function picture() {
    const chunk = (type, data) => {
        const head = Buffer.alloc(8);
        head.writeUInt32BE(data.length);
        head.write(type, 4, 'latin1');
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])));
        return Buffer.concat([head, data, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(4, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);
    const rows = [];
    for (let y = 0; y < 4; y++) rows.push(0, ...Array.from({ length: 4 }, () => (y < 2 ? [220, 40, 40] : [40, 40, 220])).flat());
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(Buffer.from(rows))),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}
/** Answers the open question dialog with text `v`. */
async function reply(ed, v) {
    await ed.waitFor(() => document.getElementById('askDialog').open, { what: 'a question' });
    await ed.eval(t => {
        document.getElementById('askInput').value = t;
    }, v);
    await ed.answer(true);
    await ed.waitFor(() => !document.getElementById('askDialog').open, { what: 'the question answered' });
}
/** Clicks button `label` of layer `id`'s row. */
const rowButton = (ed, id, label) =>
    ed.eval(
        ([i, l]) => [...document.querySelectorAll(`#layerList [data-layer="${i}"] button`)].find(b => b.textContent === l).click(),
        [id, label],
    );
const rowTick = (ed, id, n) => ed.eval(([i, k]) => document.querySelectorAll(`#layerList [data-layer="${i}"] input`)[k].click(), [id, n]);
/** Waits until both pages hold the same area with nothing of their own on its way, and returns its layers. */
async function same(what) {
    const fp = ed => ed.eval(() => (window.landscaper.share.pending.length ? null : window.landscaper.fingerprint()));
    let a = null,
        b = null;
    for (let k = 0; k < 150; k++) {
        a = await fp(host);
        b = await fp(guest);
        if (a && a === b) break;
        await host.settle(2);
    }
    assert.ok(a && a === b, `${what}: both pages the same area (${a} vs ${b})`);
    const l = await layers(host);
    assert.deepEqual(await layers(guest), l, `${what}: the same layers in both`);
    return l;
}

try {
    step('1 an area with three cliffs');
    await host.newArea(NAME, { tiles: 4 });
    for (const y of [10, 20, 30]) await host.draw(cliff(y));
    await host.tool('draw');
    await host.frameOn(20, 20, 44, { top: true });
    const all = await lines(host);
    assert.ok(all > 0, 'the cliffs drawn');

    step('2 the first opened in Draw and put in a new layer, Survey');
    await host.clickGround(20, 10);
    assert.ok(await open(host), 'cliff 1 open');
    await host.clickElement('#layerNew');
    await reply(host, 'Survey');
    await host.waitFor(() => window.landscaper.area().layers.length === 1, { what: 'the layer made' });
    let l = await layers(host);
    assert.equal(l.length, 1);
    assert.equal(l[0].name, 'Survey');
    assert.deepEqual(l[0].items, ['curve:1']);
    const survey = l[0].id;
    assert.equal(await host.eval(() => document.getElementById('layerActive').value), survey, 'new curves go in it');
    await host.press('Escape');
    await shot('1-made', [host]);

    step('3 hidden: its line not drawn, a click there opens nothing; Ctrl+Z shows it again');
    await rowTick(host, survey, 0);
    assert.equal((await layers(host))[0].hidden, true);
    await host.settle(3);
    const fewer = await lines(host);
    assert.ok(fewer < all, 'fewer lines drawn');
    await host.clickGround(20, 10);
    assert.equal(await open(host), false, 'nothing opened');
    // (the click began a new curve there: dropped)
    await host.press('Escape');
    await shot('2-hidden', [host]);
    await host.press('Control+z');
    assert.equal((await layers(host))[0].hidden, undefined);
    await host.settle(3);
    assert.ok((await lines(host)) > fewer, 'its line drawn again');

    step('4 locked: drawn, but nothing opens; a cliff in no layer still does');
    await rowTick(host, survey, 1);
    await host.settle(2);
    await host.clickGround(20, 10);
    assert.equal(await open(host), false, 'nothing opened');
    // (the click began a new curve there: dropped)
    await host.press('Escape');
    await host.clickGround(20, 20);
    assert.ok(await open(host), 'cliff 2, in no layer, opens');
    await host.press('Escape');
    await rowTick(host, survey, 1);

    step('5 a second underlay picture, put in the layer');
    const png = picture();
    await host.eval(() => document.getElementById('btnUnderlay').click());
    await host.page.setInputFiles('#underlayFile', { name: 'one.png', mimeType: 'image/png', buffer: png });
    await host.waitFor(() => window.landscaper.area().underlays.length === 1, { what: 'the first picture' });
    // (the second through Add picture)
    await host.eval(() => document.getElementById('underlayAdd').click());
    await host.page.setInputFiles('#underlayFile', { name: 'two.png', mimeType: 'image/png', buffer: png });
    await host.waitFor(() => window.landscaper.area().underlays.length === 2, { what: 'the second picture' });
    const pictures = await host.eval(() => window.landscaper.area().underlays.map(u => u.id));
    assert.equal(pictures[0], 'main');
    await host.eval(id => {
        const s = document.getElementById('underlayLayer');
        s.value = id;
        s.dispatchEvent(new Event('change'));
    }, survey);
    l = await layers(host);
    assert.deepEqual(l[0].items, ['curve:1', `picture:${pictures[1]}`]);
    await host.eval(() => document.getElementById('underlayClose').click());
    await host.saved();

    step('6 exported to a layer file, and imported into another area as one edit');
    const [download] = await Promise.all([host.page.waitForEvent('download'), rowButton(host, survey, '⤓')]);
    const file = await download.path();
    const text = readFileSync(file, 'utf8');
    const v = JSON.parse(text);
    assert.equal(v.format, 'ls-layer');
    assert.equal(v.curves.length, 1);
    assert.equal(v.pictures.length, 1);
    await host.newArea(OTHER, { tiles: 4 });
    await host.draw(cliff(25));
    await host.tool('draw');
    await host.page.setInputFiles('#layerFile', { name: 'Survey.ls-layer.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await host.waitFor(() => window.landscaper.area().layers.length === 1, { what: 'the layer imported' });
    const b = await host.eval(() => ({
        layers: structuredClone(window.landscaper.area().layers),
        curves: window.landscaper.area().curves.map(c => c.id),
        pictures: window.landscaper.area().underlays.length,
    }));
    assert.deepEqual(b.curves, [1, 2], 'drawn as curve 2 here');
    assert.equal(b.pictures, 1);
    assert.equal(b.layers[0].name, 'Survey');
    assert.equal(b.layers[0].items[0], 'curve:2');
    await host.frameOn(20, 20, 44, { top: true });
    await shot('3-imported', [host]);
    await host.press('Control+z');
    assert.deepEqual(await layers(host), [], 'one Ctrl+Z takes the whole import back');
    assert.equal(await host.eval(() => window.landscaper.area().curves.length), 1);
    await host.saved();

    step('7 shared live: the guest joins');
    await host.openArea(NAME);
    await host.tool('draw');
    await host.clickElement('#btnShare');
    await host.waitFor(() => document.getElementById('askDialog').open, { what: 'the Share live question' });
    await host.eval(() => {
        document.getElementById('askInput').value = 'Host';
    });
    await host.answer(true);
    await host.waitFor(() => window.landscaper.share.status === 'live', { what: 'the host sharing live' });
    guest = await openEditor({ engine: host.url });
    await guest.openArea(NAME);
    await guest.waitFor(() => window.landscaper.share.status === 'live' && window.landscaper.share.people.length === 2, {
        what: 'the guest in the session with the host',
        timeout: 60000,
    });
    await host.waitFor(() => window.landscaper.share.people.length === 2, { what: 'the host seeing the guest' });
    await guest.tool('draw');
    await guest.frameOn(20, 20, 44, { top: true });
    l = await same('joined');
    assert.equal(l[0].name, 'Survey');

    step("8 the guest hides it; the host locks it and makes another layer over it; the guest's Ctrl+Z keeps the host's changes");
    await rowTick(guest, survey, 0);
    l = await same('after the hide');
    assert.equal(l[0].hidden, true);
    await host.settle(3);
    assert.ok((await lines(host)) < all, "the host's view hides it too");
    await rowTick(host, survey, 1);
    await host.clickElement('#layerNew');
    await reply(host, 'Paths');
    await host.waitFor(() => window.landscaper.area().layers.length === 2, { what: 'the second layer made' });
    l = await same('after the lock and the new layer');
    assert.deepEqual(
        l.map(x => x.name),
        ['Paths', 'Survey'],
    );
    await guest.press('Control+z');
    l = await same("after the guest's undo");
    const s = l.find(x => x.id === survey);
    assert.equal(s.hidden, undefined, 'shown again');
    assert.equal(s.locked, true, "the host's lock kept");
    assert.equal(l.length, 2, "the host's layer kept");
    await guest.clickGround(20, 10);
    assert.equal(await open(guest), false, 'locked: nothing opens for the guest');
    await shot('4-live');
    for (const ed of pages()) assert.deepEqual(ed.errors, [], 'no page errors');
    console.log('layers: all checks passed');
} catch (err) {
    for (const ed of pages()) await ed.screenshot(join(out, `layers-failed${ed === guest ? '-guest' : ''}.png`)).catch(() => {});
    console.error(await host.explain(err));
    if (guest) console.error(`guest: ${(await guest.explain(new Error('guest state'))).message}`);
    process.exitCode = 1;
} finally {
    await guest?.close();
    await host.close();
}
