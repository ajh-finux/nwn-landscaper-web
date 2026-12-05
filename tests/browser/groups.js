// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Saved groups (groups.js) in the page, then in a live session of two browsers on one engine. A "house" rock clicked first, two
// more rocks and two waypoints added with Shift and a box, made a group named Inn; a click on one member takes the whole group;
// the group moved and turned a quarter round the house (its first member), and one Ctrl+Z puts it back; Rename; a member deleted
// alone from its right-click menu leaves the group, and Ctrl+Z brings it back into it; the page reloaded and the area opened
// again, its group kept; Ungroup and Ctrl+Z; then shared live: the guest selects the group by clicking a member and moves it, the
// host deletes a member, the guest ungroups it, each page the same after every step. Screenshots in OUT.
// Run: node tests/browser/groups.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const NAME = 'grptest';
const step = s => console.log(`step ${s}`);
const host = await openEditor();
let guest = null;
const pages = () => [host, guest].filter(Boolean);
const shot = async (name, eds = pages()) => {
    for (const ed of eds) {
        await ed.settle(10);
        await ed.screenshot(join(out, `groups-${name}${ed === guest ? '-guest' : ''}.png`), { view: false });
    }
};
/** Each rock and waypoint as `[id, x, y, bearing]`, and the groups. */
const state = ed =>
    ed.eval(() => {
        const a = window.landscaper.area();
        const r = v => Math.round(v * 1000) / 1000;
        return {
            objects: a.objects.map(o => [o.id, r(o.x), r(o.y), r(o.bearing)]).sort((p, q) => p[0] - q[0]),
            things: a.things.map(t => [t.id, r(t.x), r(t.y), r(t.bearing ?? 0)]).sort((p, q) => p[0] - q[0]),
            groups: structuredClone(a.groups),
        };
    });
/** Fails unless every rock is drawn where its record says (the view redrew what moved). */
async function drawnWhereSaved(ed, what) {
    const off = await ed.eval(() => {
        const v = window.landscaper.view,
            a = window.landscaper.area();
        return v.objectGroup.children
            .filter(c => !c.userData.decal && c.userData.object)
            .map(c => {
                const o = a.objects.find(x => x.id === c.userData.object.id);
                return [o.id, Math.hypot(c.position.x - o.x, a.sizeY - c.position.z - o.y)];
            })
            .filter(([, d]) => d > 0.01);
    });
    assert.deepEqual(off, [], `${what}: every rock drawn where it is`);
}
const selection = ed => ed.eval(() => window.landscaper.selecting.selection.slice());
const sorted = list => list.slice().sort();
const groups = ed => ed.eval(() => structuredClone(window.landscaper.area().groups));
const menu = ed =>
    ed.eval(() =>
        document.getElementById('ctxMenu').hidden ? [] : [...document.querySelectorAll('#ctxMenu button')].map(b => b.textContent),
    );
const menuClick = (ed, label) =>
    ed.eval(l => [...document.querySelectorAll('#ctxMenu button')].find(b => b.textContent === l).click(), label);
/** Waits until both pages hold the same area with nothing of their own on its way, and returns it. */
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
    const s = await state(host);
    assert.deepEqual(await state(guest), s, `${what}: the same in both`);
    return s;
}
const INN = ['object:2', 'object:1', 'object:3', 'thing:1', 'thing:2'];

try {
    step('1 an area with four rocks and two waypoints');
    await host.newArea(NAME, { tiles: 4 });
    await host.tool('place');
    await host.setInput('#placeSearch', 'rock');
    const model = await host.waitFor(() => document.querySelector('#placeResults button[data-model]')?.dataset.model, {
        what: 'a rock in Place',
        timeout: 60000,
    });
    await host.apply({
        type: 'add',
        list: 'objects',
        values: [6, 12, 18, 32].map((x, k) => ({ id: k + 1, model, appearance: 0, x, y: 20, z: 5, bearing: 0, scale: 1, solid: true })),
    });
    await host.apply({
        type: 'add',
        list: 'things',
        values: [
            { id: 1, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 12, y: 24, bearing: 0, tag: 'WP_IN' },
            { id: 2, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 15, y: 24, bearing: 0, tag: 'WP_OUT' },
        ],
    });
    await host.eval(() => {
        const box = document.querySelector('#menuShow input[data-kind="waypoint"]');
        if (box && !box.checked) box.click();
    });
    await host.frameOn(16, 20, 34, { top: true });
    const start = await state(host);
    assert.deepEqual(start.groups, []);

    step('2 the house first, the rest added with Shift and a box, grouped as Inn');
    await host.press('v');
    await host.eval(() => document.querySelector('#selectShape [data-shape="box"]').click());
    await host.clickGround(12, 20);
    assert.deepEqual(await selection(host), ['object:2'], 'the house alone');
    await host.dragGround(
        [
            [3, 17],
            [20, 26],
        ],
        { steps: 10, modifiers: ['Shift'] },
    );
    assert.deepEqual(await selection(host), INN, 'the house first, then the others');
    await host.setInput('#selectGroupName', 'Inn');
    await host.clickElement('#selectGroupMake');
    let g = await groups(host);
    assert.equal(g.length, 1);
    assert.equal(g[0].name, 'Inn');
    assert.deepEqual(g[0].members, INN, 'the house is its first member');
    assert.match(await host.eval(() => document.getElementById('selectCount').textContent), /5 selected: group Inn/);
    assert.match(await host.eval(() => document.getElementById('selectGroupInfo').textContent), /turns round/);
    await shot('1-made', [host]);

    step('3 a click on one member takes the whole group');
    await host.press('Escape');
    assert.deepEqual(await selection(host), []);
    await host.clickGround(18, 20);
    assert.deepEqual(sorted(await selection(host)), sorted(INN), 'rock 3 took the group');
    assert.equal(await host.eval(() => document.getElementById('selectGroupList').selectedOptions[0].textContent), 'Inn (5)');

    step('4 moved 4 m north and turned a quarter round the house; one Ctrl+Z puts it back');
    await host.setInput('#selectDy', 4);
    await host.setInput('#selectTurn', 90);
    await host.press('Enter');
    let s = await state(host);
    const at = (list, id) => list.find(o => o[0] === id);
    assert.deepEqual(at(s.objects, 2).slice(1, 3), [12, 24], 'the house moves, but turns in place');
    assert.deepEqual(at(s.objects, 1).slice(1, 3), [12, 18], 'rock 1, west of it, now south');
    assert.deepEqual(at(s.objects, 3).slice(1, 3), [12, 30], 'rock 3, east of it, now north');
    assert.deepEqual(at(s.things, 1).slice(1, 3), [8, 24], 'the waypoint north of it, now west');
    assert.equal(at(s.objects, 4)[1], 32, 'rock 4, not a member, stayed');
    await drawnWhereSaved(host, 'after the move');
    await shot('2-moved', [host]);
    await host.press('Control+z');
    await drawnWhereSaved(host, 'after its undo');
    assert.deepEqual((await state(host)).objects, start.objects, 'one undo step');
    assert.deepEqual((await state(host)).things, start.things);

    step('5 Rename');
    await host.setInput('#selectGroupName', 'Tavern');
    await host.clickElement('#selectGroupRename');
    assert.equal((await groups(host))[0].name, 'Tavern');

    step('6 a member deleted alone from its right-click menu leaves the group; Ctrl+Z puts it back into it');
    await host.press('Escape');
    await host.press('Escape');
    assert.deepEqual(await selection(host), []);
    const p = await host.screenPoint(6, 20);
    await host.page.mouse.click(p.x, p.y, { button: 'right' });
    await host.settle(2);
    const items = await menu(host);
    assert.ok(items.includes('Delete') && items.includes('Select group Tavern'), `menu: ${items}`);
    assert.deepEqual(await selection(host), ['object:1'], 'the right-clicked member alone');
    await menuClick(host, 'Delete');
    g = await groups(host);
    assert.deepEqual(g[0].members, ['object:2', 'object:3', 'thing:1', 'thing:2'], 'rock 1 out of the area and the group');
    await host.press('Control+z');
    g = await groups(host);
    assert.deepEqual(g[0].members, INN, 'undo puts it back into the group, in its place');
    assert.equal((await state(host)).objects.length, 4);

    step('7 saved, the page reloaded and the area opened again: the group is kept');
    await host.saved();
    await host.reload();
    await host.openArea(NAME);
    assert.deepEqual(await groups(host), [{ ...g[0], name: 'Tavern' }]);

    step('8 Ungroup from the list, and Ctrl+Z');
    await host.press('v');
    await host.eval(() => {
        const l = document.getElementById('selectGroupList');
        l.value = l.options[1].value;
        l.dispatchEvent(new Event('change'));
    });
    assert.deepEqual(sorted(await selection(host)), sorted(INN), 'picked by its name');
    await host.clickElement('#selectGroupUngroup');
    assert.deepEqual(await groups(host), []);
    assert.deepEqual(sorted(await selection(host)), sorted(INN), 'still selected');
    await host.press('Escape');
    await host.press('Escape');
    await host.clickGround(18, 20);
    assert.deepEqual(await selection(host), ['object:3'], 'no group: a click takes one');
    await host.press('Control+z');
    assert.equal((await groups(host))[0]?.name, 'Tavern', 'undo groups them again');
    await host.saved();

    step('9 shared live: the guest joins');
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
    await guest.eval(() => {
        const box = document.querySelector('#menuShow input[data-kind="waypoint"]');
        if (box && !box.checked) box.click();
    });
    await guest.frameOn(16, 20, 34, { top: true });
    s = await same('joined');
    assert.equal(s.groups[0].name, 'Tavern');

    step("10 the guest clicks a member and moves the group; the host's view follows");
    await guest.press('v');
    await guest.eval(() => document.querySelector('#selectShape [data-shape="box"]').click());
    await guest.clickGround(6, 20);
    assert.deepEqual(sorted(await selection(guest)), sorted(INN));
    await guest.setInput('#selectDx', 2);
    await guest.press('Enter');
    s = await same('after the guest moved the group');
    for (const id of [1, 2, 3]) assert.equal(at(s.objects, id)[1], at(start.objects, id)[1] + 2, `rock ${id} moved east`);
    for (const id of [1, 2]) assert.equal(at(s.things, id)[1], at(start.things, id)[1] + 2, `waypoint ${id} moved east`);
    for (const ed of pages()) await drawnWhereSaved(ed, 'after the live move');

    step('11 the host deletes a waypoint; it leaves the group in both');
    await host.press('Escape');
    await host.press('Escape');
    const w = await host.screenPoint(17, 24);
    await host.page.mouse.click(w.x, w.y, { button: 'right' });
    await host.settle(2);
    assert.deepEqual(await selection(host), ['thing:2']);
    await menuClick(host, 'Delete');
    s = await same('after the delete');
    assert.deepEqual(s.groups[0].members, ['object:2', 'object:1', 'object:3', 'thing:1']);
    await guest.waitFor(() => window.landscaper.selecting.selection.length === 4, { what: "the waypoint out of the guest's selection" });
    await shot('3-live');

    step('12 the guest ungroups it; the host undoes its delete; the same in both');
    await guest.clickElement('#selectGroupUngroup');
    s = await same('after the ungroup');
    assert.deepEqual(s.groups, []);
    await host.press('Control+z');
    s = await same("after the host's undo");
    assert.equal(s.things.length, 2, 'the waypoint back');
    assert.deepEqual(s.groups, [], "the guest's ungroup stays");
    await guest.press('Control+z');
    s = await same("after the guest's undo");
    assert.equal(s.groups[0]?.name, 'Tavern', 'grouped again');
    for (const ed of pages()) assert.deepEqual(ed.errors, [], 'no page errors');
    console.log('groups: all checks passed');
} catch (err) {
    for (const ed of pages()) await ed.screenshot(join(out, `groups-failed${ed === guest ? '-guest' : ''}.png`)).catch(() => {});
    console.error(await host.explain(err));
    if (guest) console.error(`guest: ${(await guest.explain(new Error('guest state'))).message}`);
    process.exitCode = 1;
} finally {
    await guest?.close();
    await host.close();
}
