// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Saving a file on this computer (savefile.js) and File's Save area file (areafile.js): in the app, the app's Save dialog and
// where the file went; in a browser, and in an app from before the dialog, the browser's download as before.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine, status } from './browser.js';

// (the page as the app opens it: desktop.js reads the address as it loads)
globalThis.location = new URL('http://127.0.0.1:8766/?app');
const { saveToComputer, savedWhere, offerFolder, forgetDialog } = await import('../js/savefile.js');
const { initAreaFile } = await import('../js/areafile.js');
const $ = id => document.getElementById(id);

// What the browser downloads: the anchors the page clicks.
const downloads = [];
globalThis.document.body = {
    append: a => downloads.push({ name: a.download, href: a.href }),
};
const element = document.createElement;
globalThis.document.createElement = tag => Object.assign(element(tag), { click() {}, remove() {} });
URL.createObjectURL = () => 'blob:test';
URL.revokeObjectURL = () => {};
// (download() lets the file's URL go after a minute: that timer mustn't keep the test running)
const later = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...args) => {
    const t = later(f, ms, ...args);
    if (ms >= 60_000) t.unref();
    return t;
};

const WHERE = { path: '/home/me/Downloads/lake (2).lsarea', folder: '/home/me/Downloads', file: 'lake (2).lsarea' };

/** The app's engine: GET says it has the Save dialog (`dialog`), POST keeps what it was sent and answers `save()`. */
function app({ dialog = true, save = () => [WHERE, 200] } = {}) {
    engine.reset();
    forgetDialog();
    downloads.length = 0;
    const sent = [];
    if (dialog) engine.routes.set('GET /api/app/save', () => [{ dialog: true }, 200]);
    engine.routes.set('POST /api/app/save', async (u, opts) => {
        sent.push({ name: u.searchParams.get('name'), bytes: new Uint8Array(await opts.body.arrayBuffer()) });
        return save();
    });
    engine.routes.set('POST /api/app/open', (_u, opts) => {
        sent.push({ open: JSON.parse(opts.body).what });
        return new Response(null, { status: 204 });
    });
    return sent;
}

test('in the app the file goes where the Save dialog says, and the page says that folder and the name it was written under', async () => {
    const sent = app();
    const saved = await saveToComputer('lake.lsarea', new Uint8Array([1, 2, 3]));
    assert.deepEqual(saved, WHERE);
    assert.deepEqual(sent, [{ name: 'lake.lsarea', bytes: new Uint8Array([1, 2, 3]) }]);
    assert.equal(downloads.length, 0, 'no download beside it');
    assert.equal(savedWhere(saved), 'lake (2).lsarea in /home/me/Downloads');
    const show = offerFolder(saved);
    assert.equal(show.hidden, false);
    assert.equal(show.textContent, 'Show folder');
    await show.onclick();
    assert.deepEqual(sent.at(-1), { open: 'saved' }, 'the app opens the folder of the file it saved');
    // (asked once whether the app has the dialog)
    await saveToComputer('lake.lsarea', new Uint8Array([1]));
    assert.equal(engine.log.filter(l => l.startsWith('GET /api/app/save')).length, 1);
});

test('a cancelled Save dialog writes nothing, and a failed write says why', async () => {
    app({ save: () => new Response(null, { status: 204 }) });
    assert.equal(await saveToComputer('lake.lsarea', new Uint8Array([1])), null);
    assert.equal(downloads.length, 0);
    app({ save: () => [{ error: "Couldn't write /media/stick/lake.lsarea: no space left on device" }, 409] });
    await assert.rejects(saveToComputer('lake.lsarea', new Uint8Array([1])), /no space left/);
    assert.equal(downloads.length, 0, 'no download in its place: the person chose a folder');
});

test('an app from before the Save dialog, and a browser, download as before and send the app nothing', async () => {
    const sent = app({ dialog: false });
    assert.deepEqual(await saveToComputer('lake.lsarea', new Uint8Array([1])), { file: 'lake.lsarea' });
    assert.deepEqual(downloads, [{ name: 'lake.lsarea', href: 'blob:test' }]);
    assert.equal(sent.length, 0, "the older app's engine is never sent the file");
    const browser = app();
    assert.deepEqual(await saveToComputer('lake-package.zip', new Blob(['zip']), undefined, false), { file: 'lake-package.zip' });
    assert.equal(browser.length, 0);
    assert.equal(engine.log.length, 0, 'a browser asks no app');
    assert.equal(savedWhere({ file: 'lake.lsarea' }), 'lake.lsarea');
    assert.equal(offerFolder({ file: 'lake.lsarea' }).hidden, true);
});

test('an engine that does not answer the question gets the download, and is asked again next time', async () => {
    app({ dialog: false });
    engine.routes.set('GET /api/app/save', () => [{ error: 'busy' }, 503]);
    assert.deepEqual(await saveToComputer('lake.lsarea', new Uint8Array([1])), { file: 'lake.lsarea' });
    engine.routes.set('GET /api/app/save', () => [{ dialog: true }, 200]);
    assert.deepEqual(await saveToComputer('lake.lsarea', new Uint8Array([1])), WHERE);
});

test("File's Save area file in the app says where the file went and offers its folder; Cancel says it wasn't saved", async () => {
    const sent = app();
    engine.routes.set('GET /api/area-file', () => new Response(new Uint8Array([80, 75]), { status: 200 }));
    initAreaFile({ area: () => ({ name: 'lake' }) });
    await $('btnSaveFile').onclick();
    assert.deepEqual(sent, [{ name: 'lake.lsarea', bytes: new Uint8Array([80, 75]) }]);
    assert.equal(
        status(),
        'Saved lake (2).lsarea in /home/me/Downloads. Open it on the Forge, or on another Landscaper, with File ▸ Open area file.',
    );
    assert.equal($('statusFolder').hidden, false);
    engine.routes.set('POST /api/app/save', () => new Response(null, { status: 204 }));
    await $('btnSaveFile').onclick();
    assert.equal(status(), 'Not saved.');
    assert.equal($('statusFolder').hidden, true, 'no folder to show');
});
