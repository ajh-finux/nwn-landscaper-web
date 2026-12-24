// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Help > Keyboard shortcuts against a real engine, in a 1920 by 1080 window: F1 opens it and it fits; a clash is refused with
// its line; a rebound tool key works, shows on its button, survives a reload; Defaults puts it back. Run:
// node tests/browser/keys-dialog.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ width: 1920, height: 1080 });

const box = label => `#keysDialog input[aria-label="${label}: keys"]`;
const tool = () => ed.eval(() => document.querySelector('#toolButtons .tool.active')?.dataset.tool);
const status = () => ed.eval(() => document.getElementById('keysStatus').textContent);
const shot = async file => {
    const r = await ed.eval(() => {
        const b = document.getElementById('keysDialog').getBoundingClientRect();
        return { x: b.x, y: b.y, width: b.width, height: b.height };
    });
    await ed.screenshot(join(out, file), { clip: r });
    return r;
};
const open = async () => {
    await ed.page.keyboard.press('F1');
    await ed.waitFor(() => document.getElementById('keysDialog').open, { what: 'the shortcuts dialog' });
};
const close = () => ed.eval(() => document.getElementById('keysDialog').close());

try {
    await ed.newArea('keys', { tiles: 4 });
    await open();
    const r = await shot('keys-dialog.png');
    // Every group and its boxes fit the window without a scroll bar inside the dialog.
    const fits = await ed.eval(() => {
        const d = document.getElementById('keysDialog');
        return d.scrollHeight <= d.clientHeight + 1;
    });
    assert.ok(fits && r.y >= 0 && r.y + r.height <= 1080, `the dialog fits 1080p: ${JSON.stringify(r)}`);
    await ed.eval(() => {
        document.querySelector('#keysDialog details').open = true;
    });
    await shot('keys-fixed.png');
    await ed.eval(() => {
        document.querySelector('#keysDialog details').open = false;
    });

    // A clash: Raise on 2, which Lower has.
    await ed.setInput(box('Raise'), '2');
    assert.match(await status(), /^2 is already Lower; give Raise another key/);
    assert.equal(await ed.eval(() => document.getElementById('keysSave').disabled), true);
    await shot('keys-clash.png');

    // Raise on F2, saved.
    await ed.setInput(box('Raise'), 'F2');
    assert.equal(await status(), '');
    await ed.clickElement('#keysSave');
    assert.match(await status(), /Saved/);
    await close();
    assert.equal(await ed.eval(() => document.querySelector('#toolButtons .tool[data-tool="raise"] :is(.key, kbd)').textContent), 'F2');
    await ed.press('2');
    assert.equal(await tool(), 'lower');
    await ed.press('1');
    assert.equal(await tool(), 'lower', '1 is no key any more');
    await ed.press('F2');
    assert.equal(await tool(), 'raise');

    // Undo's key still works through the registry: a raise stroke, then Ctrl+Z.
    await ed.frameAll({ top: true });
    const before = await ed.eval(() => window.landscaper.area().heightAt(20, 20));
    await ed.dragGround([
        [16, 20],
        [24, 20],
    ]);
    assert.ok((await ed.eval(() => window.landscaper.area().heightAt(20, 20))) > before, 'raised');
    await ed.press('Control+z');
    assert.equal(await ed.eval(() => window.landscaper.area().heightAt(20, 20)), before, 'Ctrl+Z took it back');

    // Kept over a reload, for this person.
    await ed.saved();
    await ed.reload();
    assert.equal(await ed.eval(() => document.querySelector('#toolButtons .tool[data-tool="raise"] :is(.key, kbd)').textContent), 'F2');
    await ed.press('3');
    await ed.press('F2');
    assert.equal(await tool(), 'raise');

    // Defaults: 1 again.
    await open();
    await ed.clickElement('#keysDefaults');
    assert.match(await status(), /default/);
    await close();
    await ed.press('3');
    await ed.press('1');
    assert.equal(await tool(), 'raise');
    assert.deepEqual(ed.errors, [], JSON.stringify(ed.errors));
    console.log('keys-dialog: ok');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
