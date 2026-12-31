// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The World page on the game's own Chapter2.nwm: opens it, finds an area and a broken exit, joins two areas by dragging one beside
// the other, undoes and redoes it, reads it back after a reload, pins an area on the world map, imports an area and lands in it in
// the Landscaper. `node tests/browser/world.js [OUT]`: world-*.png. It needs the game (LAYO_GAME or NWN_ROOT).

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openEditor, until, WEB } from './driver.js';

const out = resolve(process.argv[2] ?? join(WEB, 'tests/browser/out'));
mkdirSync(out, { recursive: true });
const MODULE = 'Chapter2.nwm';
const ed = await openEditor();
const { page } = ed;
const shot = name => page.screenshot({ path: join(out, `world-${name}.png`) });
const text = id => page.locator(`#${id}`).textContent();
const world = async () => {
    const res = await page.request.get(`${ed.url}/api/world?module=${MODULE}`, { headers: { 'X-Landscaper': '1' } });
    return res.json();
};
const drawn = r => page.locator(`.area[data-area="${r}"] img`).count();

try {
    await page.goto(`${ed.url}/world.html#${MODULE}`);
    await until(async () => (await text('sum')).startsWith('79 areas'), { what: 'the module to be read' });
    const before = await world();
    assert.equal(before.world, null);
    await until(
        () =>
            page
                .locator('.area:not([hidden]) img')
                .count()
                .then(n => n >= 11),
        { timeout: 120000, what: 'the pictures' },
    );
    await shot('areas');

    // Find: by name, and a problem that takes one to its exit.
    await page.fill('#find', 'east');
    assert.ok((await page.locator('#list .row').count()) > 0, 'nothing found for "east"');
    await page.fill('#find', '');
    await page.click('#problemsTab');
    await shot('problems');
    await page.locator('#list .row.bad').first().click();
    assert.ok((await text('details')).includes('nothing in the module has that tag'), "the area chosen doesn't say what is broken");
    await page.click('#areasTab');

    // An area whose exits don't say where it lies, dragged beside one that is placed.
    const [loose] = Object.keys(before.layout.unplaced);
    const near = before.layout.groups[0].areas[0];
    await page.click('#fit');
    await page.click('#arrange');
    const box = r => page.locator(`.area[data-area="${r}"]`).boundingBox();
    await until(async () => (await box(loose)) && (await box(near)), { what: 'both areas in view' });
    const [a, b] = [await box(loose), await box(near)];
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x - a.width / 2 - 3, b.y + a.height / 2 + 2, { steps: 8 });
    await shot('dragging');
    await page.mouse.up();
    const together = w => w.layout.groups.find(g => g.areas.includes(loose))?.areas.includes(near) ?? false;
    await until(async () => together(await world()), { what: 'the two areas to be joined' });
    const joined = await world();
    // (edge to edge: the snap)
    assert.equal(joined.layout.at[loose][0] + joined.areas[loose].size[0], joined.layout.at[near][0]);
    await until(() => page.locator('#undo').isEnabled(), { what: 'undo' });
    await page.click('#undo');
    await until(async () => !together(await world()), { what: 'the join undone' });
    await until(() => page.locator('#redo').isEnabled(), { what: 'redo' });
    await page.click('#redo');
    await until(async () => together(await world()), { what: 'the join made again' });

    // On the world map, by a click.
    await page.getByRole('button', { name: 'Put it on the world map…' }).click();
    const map = await page.locator('#map').boundingBox();
    await page.mouse.click(map.x + map.width * 0.6, map.y + map.height * 0.4);
    await until(async () => (await world()).world.areas[loose].pin, { what: 'the pin' });
    await until(() => page.locator('#world .pin.on').count(), { what: 'the pin drawn' });
    await shot('pinned');

    // Read back, and into the Landscaper.
    await page.goto('about:blank');
    await page.goto(`${ed.url}/world.html#${MODULE}/${near}`);
    await until(() => page.locator('#details h2').count(), { what: 'the module to be read again' });
    const again = await world();
    assert.ok(together(again), 'the join is gone after a reload');
    await until(() => drawn(near), { timeout: 60000, what: 'the picture' });
    await shot('reopened');
    // (the smallest area it takes: the quickest import)
    const least = Object.entries(again.areas)
        .filter(([, n]) => Math.min(...n.tiles) >= 3)
        .sort(([, p], [, q]) => p.tiles[0] * p.tiles[1] - q.tiles[0] * q.tiles[1])[0][0];
    await page.fill('#find', least);
    await page.locator(`#list [data-area="${least}"]`).click();
    await page.click('#importArea');
    await page.fill('#importName', 'mycopy');
    await shot('import');
    await page.click('#importGo');
    await page.locator('#openCopy').waitFor({ timeout: 180000 });
    assert.equal((await world()).copies[least], 'mycopy');
    const popup = page.waitForEvent('popup');
    await page.click('#openCopy');
    const editor = await popup;
    // (the area open is noted for the next start once it is drawn, and the address is the plain one again)
    const landed = () => editor.evaluate(() => !location.search && Object.values(localStorage).includes('mycopy')).catch(() => false);
    await until(landed, { timeout: 90000, what: 'the area in the Landscaper' });
    const cdp = await editor.context().newCDPSession(editor);
    writeFileSync(join(out, 'world-landscaper.png'), Buffer.from((await cdp.send('Page.captureScreenshot')).data, 'base64'));
    await shot('imported');
    const errors = ed.errors.filter(e => !e.includes('webgl'));
    assert.deepEqual(errors, []);
    console.log(`world: ${loose} joined to ${near}, ${least} imported; screenshots in ${out}`);
} catch (err) {
    await shot('failed').catch(() => {});
    console.error(ed.errors.join('\n'));
    throw err;
} finally {
    await ed.close();
}
