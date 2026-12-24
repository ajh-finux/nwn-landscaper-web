// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Geomorphs as a builder uses them, through the Geomorphs panel: five geomorphs dug in a cave and saved into a set (their sockets
// shown), two stamped side by side, one turned and mirrored, and a 3 by 3 cave generated from New area with a slot rerolled.
// Against an engine without the geomorph routes, geomock.js answers them. Run: node tests/browser/geomorphs.js [OUT]. Exit 1 on a
// failure. Look at the screenshots: a passing run only says the data is right.

import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor, until } from './driver.js';
import { mockGeomorphs } from './geomock.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, 'out'));
mkdirSync(out, { recursive: true });

// The five shapes, each opening at its sides' sockets (the starter set's places: clockwise index 1).
const SHAPES = { deadend: ['w'], bend: ['w', 'n'], straight: ['w', 'e'], tee: ['w', 'n', 'e'], cross: ['n', 'e', 's', 'w'] };
const SOCKET = { n: [15, 40], e: [40, 25], s: [25, 0], w: [0, 15] };

const line = (a, b, step = 0.5) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step),
        pts = [];
    for (let k = 0; k <= n; k++) pts.push({ x: a[0] + ((b[0] - a[0]) * k) / n, y: a[1] + ((b[1] - a[1]) * k) / n, dt: 1 });
    return pts;
};

/** Waits until the panel's note or the status line says `re`, failing on a note that is an error. */
async function said(ed, re, what) {
    await until(async () => re.test(await ed.status()), { what, timeout: 60000 });
}

const ed = await openEditor();
try {
    const mocked = await mockGeomorphs(ed);
    console.log(mocked ? 'engine has no geomorph routes: mocked from the contract' : 'engine geomorph routes');
    const floorTex = await ed.eval(() => {
        const ids = [...window.landscaper.view.library.byId.keys()];
        return ids.find(id => /gravel|pebble|dirt/i.test(id)) ?? ids[0];
    });

    // 1. Five geomorphs dug in a cave, a tile apart, and saved into set "dug".
    await ed.newArea('geodig', { tiles: 24, tilesY: 4, start: 'cave' });
    const floor = await ed.eval(() => window.landscaper.area().roof - 6);
    for (const [k, [id, sides]] of Object.entries(SHAPES).entries()) {
        const x0 = 50 * k,
            mid = [x0 + 20, 20];
        const points = [];
        for (let r = 0; r <= 5; r += 1.5)
            for (let t = 0; t < 360; t += 20)
                points.push({ x: mid[0] + r * Math.cos((t * Math.PI) / 180), y: mid[1] + r * Math.sin((t * Math.PI) / 180), dt: 1 });
        for (const s of sides)
            points.push(...line(mid, [x0 + SOCKET[s][0] + (s === 'e' ? 2 : s === 'w' && k ? -2 : 0), SOCKET[s][1] + (s === 'n' ? 2 : 0)]));
        await ed.apply({ type: 'stroke', tool: 'dig', radius: 3.5, strength: 1, texture: floorTex, flattenTo: floor, points });
        if (id === 'tee')
            await ed.apply({
                type: 'add',
                list: 'things',
                values: [{ id: 1, kind: 'waypoint', x: x0 + 20, y: 20, bearing: 0.5, tag: 'WP_geodig_1' }],
            });
    }
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, 'geo-1-dug.png'), { view: true, most: 0.85 });
    await ed.clickElement('#btnGeomorphs');
    await ed.waitFor(() => !document.getElementById('geoPanel').hidden, { what: 'the Geomorphs panel' });
    for (const [k, id] of Object.keys(SHAPES).entries()) {
        await ed.setInput('#geoSaveSet', '');
        await ed.setInput('#geoSaveNew', 'dug');
        await ed.setInput('#geoSaveId', id);
        await ed.setInput('#geoSaveName', id[0].toUpperCase() + id.slice(1));
        await ed.clickElement('#geoSavePick');
        await ed.clickGround(50 * k + 20, 20);
        await ed.clickElement('#geoSave');
        await said(ed, new RegExp(`Saved dug/${id}`), `dug/${id} to save`);
        if (id === 'tee') await ed.screenshot(join(out, 'geo-2-saved-sockets.png'), { view: true, most: 0.85 });
    }
    const set = await ed.eval(
        // biome-ignore lint/plugin: the check's own question to the engine (or the mock), from the page
        async () => (await (await fetch('/api/geomorph-set?set=dug', { headers: { 'X-Landscaper': '1' } })).json()).geomorphs,
    );
    const open = g => Object.fromEntries(Object.entries(g.sockets).map(([s, l]) => [s, l.map(x => (x ? 1 : 0)).join('')]));
    console.log('sockets read:', JSON.stringify(Object.fromEntries(set.map(g => [g.id, open(g)]))));
    assert.deepEqual(open(set.find(g => g.id === 'cross')), { n: '0100', e: '0010', s: '0010', w: '0100' });
    assert.deepEqual(open(set.find(g => g.id === 'deadend')), { n: '0000', e: '0000', s: '0000', w: '0100' });

    // 2. Stamps side by side: a bend, a T turned 90° and mirrored, a straight.
    await ed.newArea('geostmp', { tiles: 12, tilesY: 8, start: 'cave' });
    if (await ed.eval(() => document.getElementById('geoPanel').hidden)) await ed.clickElement('#btnGeomorphs');
    await ed.waitFor(() => !document.getElementById('geoPanel').hidden, { what: 'the Geomorphs panel' });
    await ed.waitFor(() => [...document.getElementById('geoStampSet').options].some(o => o.value === 'dug'), { what: 'the sets listed' });
    await ed.setInput('#geoStampSet', 'dug');
    await ed.waitFor(() => document.getElementById('geoStampId').dataset.set === 'dug', { what: 'the set’s geomorphs' });
    const place = async (id, turn, mirror, x, y) => {
        await ed.setInput('#geoStampId', id);
        await ed.setInput('#geoStampTurn', String(turn));
        await ed.setInput('#geoStampMirror', mirror);
        if (!(await ed.eval(() => document.getElementById('geoStampPlace').classList.contains('active'))))
            await ed.clickElement('#geoStampPlace');
        await ed.clickGround(x, y);
        await said(ed, /Stamped/, `${id} to stamp`);
        await ed.eval(() => {
            document.getElementById('statusMsg').textContent = '';
        });
    };
    await place('bend', 0, false, 20, 20);
    await place('tee', 90, true, 60, 20);
    await place('straight', 0, false, 100, 20);
    await place('cross', 0, false, 60, 60);
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, 'geo-3-stamped.png'), { view: true, most: 0.85 });
    const stamped = await ed.eval(() => {
        const a = window.landscaper.area();
        return { things: a.things.map(t => t.tag), roof: a.roof, nan: a.heights.some(h => !Number.isFinite(h)) };
    });
    console.log('stamped things:', stamped.things);
    // (the bend opens north at its second tile, x 15; the T, mirrored then turned 90°, opens south at x 15, west at y 25 and
    // north at x 25 of its square)
    const opened = await ed.eval(() => {
        const a = window.landscaper.area(),
            at = (x, y) => a.heights[Math.round(y / 0.625) * a.nx + Math.round(x / 0.625)] < a.roof - 1;
        return { bendNorth: at(15, 38), teeSouth: at(55, 2), teeWest: at(42, 25), teeNorth: at(65, 38), teeEast: at(78, 15) || at(78, 25) };
    });
    assert.deepEqual(opened, { bendNorth: true, teeSouth: true, teeWest: true, teeNorth: true, teeEast: false });
    assert.equal(stamped.nan, false);
    assert.equal(stamped.things.length, 1);

    // 3. A 3 by 3 cave generated from New area, then one slot rerolled.
    // (the engine's starter set when it has one: Generate before any authoring)
    await ed.eval(() => {
        const sel = document.getElementById('geoGenSet');
        if ([...sel.options].some(o => o.value === 'caves')) {
            sel.value = 'caves';
            sel.dispatchEvent(new Event('change'));
        }
    });
    await ed.newArea('geogen', { tiles: 12, tilesY: 12, start: 'geomorphs' });
    await ed.waitFor(() => window.landscaper.area().layout?.slots.length === 9, { what: 'the layout', timeout: 60000 });
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, 'geo-4-generated.png'), { view: true, most: 0.85 });
    const before = await ed.eval(() => structuredClone(window.landscaper.area().layout.slots));
    console.log('generated:', before.map(s => `${s.x},${s.y} ${s.id} t${s.turn}${s.mirror ? 'm' : ''}`).join(' | '));
    let rerolled = null;
    for (let k = 0; k < 6 && !rerolled; k++) {
        await ed.clickGround(60, 60);
        await ed.waitFor(() => !document.getElementById('geoReroll').disabled, { what: 'a slot chosen' });
        await ed.clickElement('#geoReroll');
        await said(ed, /Slot 1,1 is now|No other geomorph/, 'the reroll');
        const now = await ed.eval(() => window.landscaper.area().layout.slots[4]);
        if (now.id !== before[4].id || now.turn !== before[4].turn || now.mirror !== before[4].mirror) rerolled = now;
        await ed.eval(() => {
            document.getElementById('statusMsg').textContent = '';
        });
    }
    console.log('slot 1,1 rerolled:', rerolled ? `${rerolled.id} t${rerolled.turn}${rerolled.mirror ? 'm' : ''}` : 'the same each time');
    // (the engine's set has two geomorphs of each shape: another one fits; the mock's set has one)
    if (!mocked) assert.ok(rerolled, 'a reroll of slot 1,1 changes it');
    await ed.screenshot(join(out, 'geo-5-rerolled.png'), { view: true, most: 0.85 });
    const after = await ed.eval(() => window.landscaper.area().layout.slots.map(s => s.id));
    assert.deepEqual(
        after.filter((_, k) => k !== 4),
        before.map(s => s.id).filter((_, k) => k !== 4),
        'the other slots stay',
    );
    // Reroll all with slot 0,0 locked: a new seed, every other slot again.
    await ed.clickGround(20, 20);
    await ed.waitFor(() => !document.getElementById('geoLock').disabled, { what: 'slot 0,0 chosen' });
    await ed.clickElement('#geoLock');
    await ed.waitFor(() => window.landscaper.area().layout.slots[0].locked === true, { what: 'slot 0,0 locked' });
    const kept = await ed.eval(() => structuredClone(window.landscaper.area().layout.slots[0]));
    const seedWas = await ed.eval(() => window.landscaper.area().layout.seed);
    await ed.clickElement('#geoRerollAll');
    await ed.waitFor(s => window.landscaper.area().layout.seed !== s, { arg: seedWas, what: 'the reroll of all', timeout: 60000 });
    await ed.settle();
    await ed.screenshot(join(out, 'geo-5b-rerolled-all.png'), { view: true, most: 0.85 });
    const lockedNow = await ed.eval(() => window.landscaper.area().layout.slots[0]);
    assert.deepEqual(
        [lockedNow.id, lockedNow.turn, lockedNow.mirror, lockedNow.locked],
        [kept.id, kept.turn, kept.mirror, true],
        'the locked slot stays through Reroll all',
    );
    console.log(
        'rerolled all:',
        (await ed.eval(() => window.landscaper.area().layout.slots)).map(s => `${s.id} t${s.turn}${s.mirror ? 'm' : ''}`).join(' | '),
    );
    // (the area file, for `landscaper check`)
    writeFileSync(join(out, 'geogen.json'), await ed.eval(() => JSON.stringify(window.landscaper.area())));
    // (the panel's own view, with the slot names)
    await ed.screenshot(join(out, 'geo-6-panel.png'));
    // (the cave as it is, without the slot grid or the brush's ring)
    await ed.clickElement('#geoClose');
    await ed.page.mouse.move(5, 300);
    await ed.settle();
    await ed.screenshot(join(out, 'geo-7-cave.png'), { view: true, most: 0.85 });
    console.log(`screenshots in ${out}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
