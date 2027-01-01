// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The World page on the game's own Chapter2.nwm: opens it, finds an area and a broken exit, joins two areas by dragging one beside
// the other, undoes and redoes it, reads it back after a reload, pins an area on the world map, imports an area, leads one of its
// exits elsewhere with the way back, adds a captain with a ship there and one back, lands in the copy in the Landscaper with the
// exit in it, and makes a module with all of it. `node tests/browser/world.js [OUT]`: world-*.png. It needs the game (LAYO_GAME or NWN_ROOT).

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
const get = async path => (await page.request.get(`${ed.url}${path}`, { headers: { 'X-Landscaper': '1' } })).json();
const world = () => get(`/api/world?module=${MODULE}`);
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

    // One of its exits to another area, on the ground there, with the exit nearest to that leading back.
    const full = await world();
    const exit = full.ways.find(w => w.from === least && w.to && w.to !== least && !w.by);
    const spots = async r => (await get(`/api/world/spots?module=${MODULE}&area=${r}`)).spots;
    let into;
    let gate;
    for (const r of Object.keys(full.areas)) {
        if (r === least || r === exit.to || full.areas[r].kind !== 'surface') continue;
        gate = (await spots(r)).find(
            s => s.kind === 'trigger' && s.to && full.ways.some(w => w.from === r && w.n === s.n && w.kind === s.kind),
        );
        if (gate) {
            into = r;
            break;
        }
    }
    assert.ok(into, 'no outdoor area with a transition');
    const undos = await page.locator('#undo').isVisible();
    await page.locator('#details').getByRole('button', { name: 'Change where' }).first().click();
    await page.fill('#find', into);
    await page.locator(`#list [data-area="${into}"]`).click();
    await page.locator('#arrive .ground circle').first().waitFor();
    await until(() => page.locator('#arrive img').count(), { timeout: 60000, what: 'the picture in the dialog' });
    // (beside the transition, towards the middle of the area)
    const ground = await page.locator('#arrive .ground').boundingBox();
    const [wide, high] = full.areas[into].size;
    const towards = [0, 1].map(i => gate.at[i] + Math.sign([wide, high][i] / 2 - gate.at[i]) * 4);
    await page.mouse.click(ground.x + (towards[0] / wide) * ground.width, ground.y + (1 - towards[1] / high) * ground.height);
    await until(() => page.locator('#leadHere').isEnabled(), { what: 'the spot to be taken' });
    if (await page.locator('#leadBack').count()) await page.check('#leadBack');
    await shot('arrive');
    await page.click('#leadHere');
    await until(async () => (await world()).changes.length === 2, { timeout: 60000, what: 'both sides to be kept' });
    const led = await world();
    const of = (from, to) => led.ways.some(w => w.changed && w.from === from && w.to === to);
    assert.ok(of(least, into) && of(into, least), 'the two exits do not lead to each other');
    assert.deepEqual(led.behind, [least]);
    await page.click('#changesTab');
    assert.equal(await page.locator('#list .with').count(), 2);
    await shot('changes');
    // One undo takes back both sides.
    await until(() => page.locator('#undo').isEnabled(), { what: 'undo' });
    assert.ok(undos || (await page.locator('#undo').isVisible()));
    await page.click('#undo');
    await until(async () => !(await world()).changes.length, { what: 'both sides undone' });
    await until(() => page.locator('#redo').isEnabled(), { what: 'redo' });
    await page.click('#redo');
    await until(async () => (await world()).changes.length === 2, { what: 'both sides made again' });
    await page.click('#areasTab');

    // A new captain there, with a ship to the imported area and one back.
    const choose = async r => {
        await page.fill('#find', r);
        await page.locator(`#list [data-area="${r}"]`).click();
    };
    const clickAt = async (r, at) => {
        await until(() => page.locator('#arrive .ground svg polygon, #arrive .ground circle').count(), { what: 'the spots' });
        const g = await page.locator('#arrive .ground').boundingBox();
        const [w, h] = full.areas[r].size;
        await page.mouse.click(g.x + (at[0] / w) * g.width, g.y + (1 - at[1] / h) * g.height);
    };
    await choose(into);
    await page.getByRole('button', { name: 'Add a ship captain…' }).click();
    await page.locator('#stationNext').waitFor({ timeout: 60000 });
    await until(() => page.locator('#arrive img').count(), { timeout: 60000, what: 'the picture in the dialog' });
    await clickAt(into, towards);
    await page.getByLabel('Name', { exact: true }).fill('Old Salt');
    await page.getByLabel('Price in gold').fill('25');
    await shot('captain');
    await page.click('#stationNext');
    await choose(least);
    await page.locator('#routeAdd').waitFor({ timeout: 60000 });
    const inn = (await spots(least)).find(s => s.kind !== 'trigger') ?? { at: full.areas[least].size.map(n => n / 2) };
    await clickAt(least, inn.at);
    await until(() => page.locator('#routeAdd').isEnabled(), { what: 'the spot to be taken' });
    await page.check('#routeBack');
    await shot('route');
    await page.click('#routeAdd');
    await until(async () => (await world()).routes.length === 2, { timeout: 60000, what: 'the route and the way back' });
    const sails = await world();
    assert.ok(sails.ways.some(w => w.by === 'route' && w.from === into && w.to === least && w.cost === 25));
    assert.equal(sails.world.people.length, 2);
    await until(async () => (await page.locator('#details .trip').textContent()).includes('Old Salt'), { what: 'the captain listed' });
    await until(() => page.getByRole('button', { name: 'Add a destination: Old Salt' }).count(), { what: 'its button' });
    await shot('sails');
    await page.click('#changesTab');
    assert.equal(await page.locator('#list .with').count(), 4);
    await shot('routes');
    // One taken out goes with its captain, and comes back whole.
    await page.getByRole('button', { name: 'Take out the route by Old Salt' }).click();
    await until(async () => (await world()).routes.length === 1, { what: 'the route taken out' });
    assert.equal((await world()).world.people.length, 1);
    await until(() => page.locator('#undo').isEnabled(), { what: 'undo' });
    await page.click('#undo');
    await until(async () => (await world()).world.people?.length === 2, { what: 'the captain back' });
    await page.click('#areasTab');
    await choose(least);
    await until(() => page.locator('#openCopy').count(), { what: 'the way into the copy' });
    assert.ok((await text('details')).includes("don't show in it"));

    const popup = page.waitForEvent('popup');
    await page.click('#openCopy');
    const editor = await popup;
    // (the area open is noted for the next start once it is drawn, and the address is the plain one again)
    const landed = () => editor.evaluate(() => !location.search && Object.values(localStorage).includes('mycopy')).catch(() => false);
    await until(landed, { timeout: 90000, what: 'the area in the Landscaper' });
    const cdp = await editor.context().newCDPSession(editor);
    writeFileSync(join(out, 'world-landscaper.png'), Buffer.from((await cdp.send('Page.captureScreenshot')).data, 'base64'));
    await shot('imported');
    // The copy has the exit's edit, and the new arrival point the way back lands at when there was none.
    const inCopy = await get('/api/area?name=mycopy');
    const mine = led.changes.find(c => c.area === least);
    const edits = Object.entries(inCopy.originals.edited).filter(([, e]) => e.fields?.LinkedTo === mine.to);
    assert.equal(edits.length, 1, 'the copy has no edit of the exit');
    const theirs = led.changes.find(c => c.area === into);
    if (theirs.new)
        assert.ok(
            inCopy.things.some(t => t.kind === 'waypoint' && t.tag === theirs.to),
            'no arrival point in the copy',
        );
    assert.deepEqual((await world()).behind, []);

    // One module with all of it: the copy, and both sides of the join and of the ship route.
    // (Saved, as a change in the editor is: one only imported is still the module's.)
    await editor.close();
    const kept = await page.request.put(`${ed.url}/api/save?name=mycopy`, { data: inCopy, headers: { 'X-Landscaper': '1' } });
    assert.ok(kept.ok(), await kept.text());
    await page.click('#makeOpen');
    await page.locator('#makeGo').waitFor();
    assert.equal(await page.locator('#make .tick input:checked').count(), 1);
    await shot('make');
    await page.click('#makeGo');
    await until(() => page.locator('#makeStep').textContent(), { timeout: 60000, what: 'the export to be followed' });
    await shot('making');
    await page.locator('#makeSave').waitFor({ timeout: 300000 });
    await shot('made');
    assert.equal(await page.locator('#makeLeft').count(), 0, 'something was left out');
    const made = await get('/api/world?module=Chapter2_world.mod');
    const goes = (from, to) => made.ways.some(w => w.from === from && w.to === to && !w.by);
    assert.ok(goes(least, into) && goes(into, least), 'the join is not in the module made');
    assert.equal(made.ways.filter(w => w.by === 'module' && [w.from, w.to].sort().join() === [least, into].sort().join()).length, 2);
    const saving = page.waitForEvent('download');
    await page.click('#makeSave');
    assert.equal((await saving).suggestedFilename(), 'Chapter2_world.zip');
    await page.locator('#make').getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.locator('#module option[value="Chapter2_world.mod"]').count(), 1);
    assert.equal(await page.locator('#module').inputValue(), MODULE);
    // (What waits on the map still does: the module it is for is as it was.)
    assert.equal((await world()).changes.length, 2);

    const errors = ed.errors.filter(e => !e.includes('webgl'));
    assert.deepEqual(errors, []);
    console.log(`world: ${loose} joined to ${near}, ${least} imported and led to ${into}; screenshots in ${out}`);
} catch (err) {
    await shot('failed').catch(() => {});
    console.error(ed.errors.join('\n'));
    throw err;
} finally {
    await ed.close();
}
