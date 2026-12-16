// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's list of what is in the area (thinglist.js) in the page, two browsers on one engine: the host makes an area
// with rocks, a creature, waypoints and a transition, and the list groups them with counts; the filter, a row clicked (selected,
// the camera round it), a rock clicked in the view (its row lit), a row's delete and Ctrl+Z. Then shared live: the guest's list
// follows the host's edits. With --area FILE, a saved area (a busy one: thousands of placeables) is opened last and the list is
// timed, scrolled to its end and a row far down clicked. Screenshots in OUT.
// Run: node tests/browser/thing-list.js [OUT] [--area FILE] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const args = process.argv.slice(2);
const at = args.indexOf('--area');
const busy = at >= 0 ? resolve(args.splice(at, 2)[1]) : null;
const out = resolve(args[0] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const NAME = 'listtest';
const step = s => console.log(`step ${s}`);
const host = await openEditor();
let guest = null;
const shot = async (ed, name) => {
    await ed.settle(10);
    await ed.screenshot(join(out, `thing-list-${name}.png`));
};
/** The list's rows as the page has them: headers `[group, count]`, entries their identity. */
const rows = ed => ed.eval(() => window.landscaper.selecting.listRows.map(r => (r.header ? [r.header, r.count] : r.entry.identity)));
const heads = async ed => (await rows(ed)).filter(r => Array.isArray(r));
const selection = ed => ed.eval(() => window.landscaper.selecting.selection.slice().sort());
/** Clicks the list's row for `identity`, scrolling it into sight first. */
async function clickRow(ed, identity, modifiers = []) {
    await ed.eval(id => {
        const box = document.getElementById('selectList');
        const k = window.landscaper.selecting.listRows.findIndex(r => r.entry?.identity === id);
        box.scrollTop = Math.max(0, k * 26 - 100);
    }, identity);
    const sel = `#selectList .thing-list-row[data-identity="${identity}"]`;
    await ed.waitFor(s => !!document.querySelector(s), { arg: sel, what: `the row of ${identity}` });
    // (a busy area on software GL takes seconds a frame: the click waits its turn)
    await ed.page.click(sel, { modifiers, position: { x: 40, y: 10 }, timeout: 180000 });
}
const target = ed =>
    ed.eval(() => {
        const t = window.landscaper.view.controls.target,
            a = window.landscaper.area();
        return { x: t.x, y: a.sizeY - t.z };
    });

try {
    step('1 host: an area with rocks, a creature, two waypoints and a transition');
    await host.newArea(NAME, { tiles: 4 });
    await host.tool('place');
    await host.setInput('#placeSearch', 'rock');
    const model = await host.waitFor(() => document.querySelector('#placeResults button[data-model]')?.dataset.model, {
        what: 'a rock in Place',
        timeout: 60000,
    });
    const xs = [6, 10, 14, 18, 28, 32];
    await host.apply({
        type: 'add',
        list: 'objects',
        values: [
            ...xs.map((x, k) => ({ id: k + 1, model, appearance: 0, x, y: 20, z: 5, bearing: 0, scale: 1, solid: true })),
            // (a real placeable put down with Place: Place and Scatter's, which the Select tool always shows)
            { id: 7, model, appearance: 0, x: 24, y: 28, z: 5, bearing: 0, scale: 1, solid: true, baked: false },
        ],
    });
    await host.apply({
        type: 'add',
        list: 'things',
        values: [
            { id: 1, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 8, y: 32, bearing: 0, tag: 'WP_GATE' },
            { id: 2, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 30, y: 32, bearing: 0, tag: 'WP_WELL', name: 'Well' },
            { id: 3, kind: 'creature', blueprint: 'nw_dog', x: 20, y: 8, bearing: 0, tag: 'DOG', label: 'Dog' },
            {
                id: 4,
                kind: 'trigger',
                x: 4,
                y: 4,
                bearing: 0,
                tag: 'TO_TOWN',
                fields: { Type: 1 },
                outline: [
                    [2, 2],
                    [6, 2],
                    [6, 6],
                    [2, 6],
                ],
            },
            { id: 6, kind: 'placeable', blueprint: 'plc_chest1', x: 12, y: 28, bearing: 0, tag: 'CHEST' },
        ],
    });
    // (waypoints show out of the Things tool when ticked in the Show menu: the creature's kind is left unticked)
    await host.eval(() => {
        for (const k of ['waypoint', 'trigger', 'placeable']) {
            const box = document.querySelector(`#menuShow input[data-kind="${k}"]`);
            if (box && !box.checked) box.click();
        }
        const dog = document.querySelector('#menuShow input[data-kind="creature"]');
        if (dog?.checked) dog.click();
    });
    await host.frameAll({ top: true });
    await host.saved();

    step('2 host: the Select tool lists them by kind, with counts');
    await host.press('v');
    await host.waitFor(() => !document.getElementById('selectListPanel').hidden, { what: 'the list panel' });
    assert.deepEqual(await heads(host), [
        ['creature', 1],
        ['placeable', 1],
        ['trigger', 1],
        ['waypoint', 2],
        ['scenery', 7],
    ]);
    assert.equal((await rows(host)).length, 5 + 12);
    assert.match(await host.eval(() => document.getElementById('selectListCount').textContent), /12 in the area/);
    // (what the group doesn't say, on the row)
    assert.match(await host.eval(() => document.querySelector('[data-identity="thing:4"] .more').textContent), /^transition/);
    assert.match(await host.eval(() => document.querySelector('[data-identity="object:7"] .more').textContent), /^placeable/);
    await shot(host, '1-list');

    step('3 the filter: a tag, any case');
    await host.setInput('#selectListSearch', 'wp_');
    await host.waitFor(() => window.landscaper.selecting.listRows.length === 3, { what: 'the filter to keep the waypoints' });
    assert.deepEqual(await rows(host), [['waypoint', 2], 'thing:2', 'thing:1'], 'Well before WP_GATE');
    await shot(host, '2-filter');
    await host.setInput('#selectListSearch', '');
    await host.waitFor(() => window.landscaper.selecting.listRows.length === 17, { what: 'the filter cleared' });

    step('4 a row clicked: selected alone, the camera round it');
    await clickRow(host, 'thing:2');
    assert.deepEqual(await selection(host), ['thing:2']);
    let t = await target(host);
    assert.ok(Math.hypot(t.x - 30, t.y - 32) < 3, `the camera looks at the well's waypoint (${t.x}, ${t.y})`);
    assert.ok(await host.eval(() => !!document.querySelector('#selectList .thing-list-row.selected[data-identity="thing:2"]')));
    await shot(host, '3-row-clicked');
    // A hidden kind (the creature, unticked in Show): still selected and looked at, where it stands.
    await clickRow(host, 'thing:3');
    t = await target(host);
    assert.deepEqual(await selection(host), ['thing:3']);
    assert.ok(Math.hypot(t.x - 20, t.y - 8) < 3, `the camera looks at the hidden dog (${t.x}, ${t.y})`);
    assert.match(await host.status(), /hidden/);
    // Ctrl+click adds, Shift+click takes a run.
    await clickRow(host, 'object:1');
    await clickRow(host, 'object:3', ['Shift']);
    assert.equal((await selection(host)).length, 3);
    await clickRow(host, 'thing:1', ['Control']);
    assert.equal((await selection(host)).length, 4);

    step('5 a rock clicked in the view: its row is lit');
    await host.frameAll({ top: true });
    await host.clickGround(28, 20);
    assert.deepEqual(await selection(host), ['object:5']);
    await host.waitFor(() => document.querySelectorAll('#selectList .thing-list-row.selected').length === 1, { what: 'one row lit' });
    assert.ok(await host.eval(() => !!document.querySelector('#selectList .thing-list-row.selected[data-identity="object:5"]')));
    await shot(host, '4-view-selected');

    step("6 a group's tick hides every row of its group on the map, and only those, as the Show menu's tick does");
    /** Which of the list's rows are drawn on the map, by group: `{ group: [drawn, of] }`. */
    const drawn = () =>
        host.eval(async () => {
            const { drawnIdentities } = await import('./js/selectview.js');
            const on = drawnIdentities(window.landscaper.view),
                out = {};
            for (const r of window.landscaper.selecting.listRows)
                if (r.entry) {
                    out[r.entry.group] ??= [0, 0];
                    out[r.entry.group][0] += on.has(r.entry.identity) ? 1 : 0;
                    out[r.entry.group][1]++;
                }
            return out;
        });
    await host.settle(5);
    let d = await drawn();
    assert.deepEqual(
        [d.placeable, d.scenery],
        [
            [1, 1],
            [7, 7],
        ],
        'all drawn',
    );
    await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="placeable"] input').click());
    assert.equal(await host.eval(() => document.querySelector('#menuShow input[data-kind="placeable"]').checked), false);
    await host.settle(5);
    d = await drawn();
    assert.deepEqual(d.placeable, [0, 1], 'no placeable of the group left on the map');
    assert.deepEqual(d.scenery, [7, 7], "Place's own placeable is Place and Scatter's, and stays");
    assert.match(
        await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="placeable"] input').title),
        /all 1 placeables here/,
    );
    assert.equal(await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="scenery"] input')), null);
    await host.frameOn(20, 26, 30, { top: true });
    await shot(host, '4b-placeables-unticked');
    await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="placeable"] input').click());
    await host.settle(5);
    assert.deepEqual((await drawn()).placeable, [1, 1]);
    await host.frameAll({ top: true });
    await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="waypoint"] input').click());
    assert.equal(await host.eval(() => document.querySelector('#menuShow input[data-kind="waypoint"]').checked), false);
    await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="waypoint"] input').click());
    assert.equal(await host.eval(() => document.querySelector('#menuShow input[data-kind="waypoint"]').checked), true);
    // Folded and unfolded.
    await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="scenery"]').click());
    assert.equal((await rows(host)).length, 5 + 5);
    await host.eval(() => document.querySelector('#selectList .thing-list-head[data-group="scenery"]').click());

    step("7 a row's delete, and Ctrl+Z");
    await host.eval(() => document.querySelector('#selectList .thing-list-row[data-identity="object:5"] .del').click());
    await host.waitFor(() => window.landscaper.area().objects.length === 6, { what: 'rock 5 deleted' });
    assert.ok(!(await rows(host)).includes('object:5'));
    await host.press('Control+z');
    await host.waitFor(() => window.landscaper.selecting.listRows.some(r => r.entry?.identity === 'object:5'), {
        what: 'rock 5 back in the list',
    });
    await host.saved();

    step("7b the imported area's own objects, answered late while Select is open: listed at once, the camera untouched");
    let answered = 0;
    await host.page.route('**/api/originals?*', async route => {
        await new Promise(r => setTimeout(r, 15000));
        answered = Date.now();
        await route.fulfill({
            json: {
                originals: [
                    { key: 'Door List:0', kind: 'door', resref: 'tm_door01', tag: 'DOOR_IN', name: 'Inn door', x: 20, y: 30, bearing: 0 },
                ],
            },
        });
    });
    await host.openArea(NAME);
    await host.press('v');
    const camera = () => host.eval(() => window.landscaper.view.camera.position.toArray().map(v => Math.round(v * 1000)));
    const before = await camera();
    const early = (await rows(host)).includes('original:Door List:0');
    assert.ok(answered || !early, 'not listed before the answer');
    assert.ok(!answered, 'the area opened before the answer came (else this step proves nothing): a slower answer is needed');
    await host.waitFor(() => window.landscaper.selecting.listRows.some(r => r.entry?.identity === 'original:Door List:0'), {
        what: 'the late original in the list',
        timeout: 20000,
    });
    const late = Date.now() - answered;
    console.log(`  listed ${late} ms after the answer`);
    assert.ok(answered && late < 2000, `listed ${late} ms after the engine answered`);
    assert.deepEqual(await camera(), before, 'the camera never moved');
    assert.deepEqual(
        (await heads(host)).find(h => h[0] === 'door'),
        ['door', 1],
    );
    await shot(host, '4c-late-original');
    await host.page.unroute('**/api/originals?*');

    step('8 shared live: the guest joins, and its list follows the host');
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
        what: 'the guest in the session',
        timeout: 60000,
    });
    await guest.frameAll({ top: true });
    await guest.press('v');
    await guest.waitFor(() => window.landscaper.selecting.listRows.length === 17, { what: "the guest's list" });
    await host.apply({
        type: 'add',
        list: 'things',
        values: [{ id: 5, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 16, y: 36, bearing: 0, tag: 'WP_NEW' }],
    });
    await guest.waitFor(() => window.landscaper.selecting.listRows.some(r => r.entry?.identity === 'thing:5'), {
        what: "the host's new waypoint in the guest's list",
    });
    assert.deepEqual(
        (await heads(guest)).find(h => h[0] === 'waypoint'),
        ['waypoint', 3],
    );
    await host.apply({ type: 'remove', list: 'objects', ids: [6] });
    await guest.waitFor(() => !window.landscaper.selecting.listRows.some(r => r.entry?.identity === 'object:6'), {
        what: "the host's delete out of the guest's list",
    });
    await shot(guest, '5-guest-follows');
    await guest.close();
    guest = null;

    if (busy) {
        step(`9 a busy area: ${busy}`);
        await host.clickElement('#btnShare').catch(() => {});
        await host.openArea(busy, { as: 'busyarea', replace: true });
        await host.press('v');
        await host.waitFor(() => window.landscaper.selecting.listRows.length > 0, { what: 'the busy list', timeout: 60000 });
        const n = await host.eval(() => {
            const a = window.landscaper.area();
            return a.objects.length + a.things.length;
        });
        const listed = (await rows(host)).filter(r => !Array.isArray(r)).length;
        console.log(`  ${n} in the area, ${listed} listed`);
        assert.ok(listed >= n, 'all listed');
        await host.frameAll();
        await shot(host, '6-busy');
        // Timed without the 3D view's frames (on software GL a frame of this area can take seconds): a refresh of the Select tool
        // lists the whole area again and makes the rows in sight, as after any edit, at eleven places down the list (the middle time:
        // one of them on a loaded machine can be caught by its other work).
        const timing = await host.eval(() => {
            const box = document.getElementById('selectList'),
                sel = window.landscaper.selecting,
                times = [];
            for (let k = 0; k <= 10; k++) {
                box.scrollTop = (box.scrollHeight * k) / 10;
                const t = performance.now();
                sel.refresh();
                times.push(performance.now() - t);
            }
            const made = box.querySelectorAll('.thing-list-row, .thing-list-head').length;
            times.sort((p, q) => p - q);
            return { refresh: times[5], slowest: times[10], made, last: box.querySelector('.thing-list-row:last-child')?.dataset.identity };
        });
        console.log(`  ${JSON.stringify(timing)}`);
        assert.ok(timing.made < 100, `only the rows in sight made (${timing.made})`);
        assert.ok(timing.last, 'rows made at the end of the list');
        assert.ok(
            timing.refresh < 500,
            `the area listed again in ${timing.refresh} ms (the middle of 11; the slowest ${timing.slowest} ms)`,
        );
        // A row far down: selected and looked at.
        const far = await host.eval(() => {
            const r = window.landscaper.selecting.listRows.filter(x => x.entry).at(-40).entry;
            return { id: r.identity, x: r.x, y: r.y };
        });
        await clickRow(host, far.id);
        assert.deepEqual(await selection(host), [far.id]);
        const ft = await target(host);
        assert.ok(Math.hypot(ft.x - far.x, ft.y - far.y) < 6, `the camera looks at ${far.id} (${ft.x}, ${ft.y} for ${far.x}, ${far.y})`);
        await shot(host, '7-busy-row-clicked');
        await host.setInput('#selectListSearch', 'tree');
        await host.waitFor(() => window.landscaper.selecting.listRows.length < 3000, { what: 'the busy filter' });
        await shot(host, '8-busy-filter');
    }
    console.log('ok');
} catch (err) {
    console.error(err);
    await host.screenshot(join(out, 'thing-list-failed.png')).catch(() => {});
    if (guest) await guest.screenshot(join(out, 'thing-list-failed-guest.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    await guest?.close();
    await host.close();
}
