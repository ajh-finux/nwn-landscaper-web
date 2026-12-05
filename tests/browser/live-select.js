// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool in a live session, two browsers on one engine: the host makes an area with rocks and a waypoint and shares
// it live; the guest opens it and joins. The guest box-selects four rocks and the waypoint; the host deletes one of those rocks
// (the guest's selection drops it); the guest moves what is left; the host turns two others with Q. Both pages must end the
// same (fingerprints) after each step, and each Ctrl+Z takes back only its own change. Last, the race: the guest's group move held
// back on its way while the host deletes one of its members, so the engine orders the delete first. Screenshots of both pages in OUT.
// Run: node tests/browser/live-select.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const NAME = 'livesel';
const step = s => console.log(`step ${s}`);
const host = await openEditor();
let guest = null;
const pages = () => [host, guest].filter(Boolean);
const shot = async name => {
    for (const [who, ed] of [
        ['host', host],
        ['guest', guest],
    ]) {
        if (!ed) continue;
        await ed.settle(10);
        await ed.screenshot(join(out, `live-select-${name}-${who}.png`), { view: true });
    }
};
/** Each rock and thing as `[id, x, y, bearing]`, in id order. */
const state = ed =>
    ed.eval(() => {
        const a = window.landscaper.area();
        const r = v => Math.round(v * 1000) / 1000;
        return {
            objects: a.objects.map(o => [o.id, r(o.x), r(o.y), r(o.bearing)]).sort((p, q) => p[0] - q[0]),
            things: a.things.map(t => [t.id, r(t.x), r(t.y)]).sort((p, q) => p[0] - q[0]),
        };
    });
/** Waits until both pages hold the same area (the session's fingerprint) with nothing of their own on its way, and returns it. */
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
    assert.deepEqual(await state(guest), s, `${what}: the same objects in both`);
    return s;
}
const select = (ed, shape) => ed.eval(s => document.querySelector(`#selectShape [data-shape="${s}"]`).click(), shape);
const selection = ed => ed.eval(() => window.landscaper.selecting.selection.slice().sort());

try {
    step('1 host: an area with six rocks and a waypoint, shared live');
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
        values: xs.map((x, k) => ({ id: k + 1, model, appearance: 0, x, y: 20, z: 5, bearing: 0, scale: 1, solid: true })),
    });
    await host.apply({
        type: 'add',
        list: 'things',
        values: [{ id: 1, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 12, y: 22, bearing: 0, tag: 'WP_LIVE' }],
    });
    for (const ed of [host]) await ed.frameAll({ top: true });
    await host.saved();
    const start = await state(host);
    await host.clickElement('#btnShare');
    await host.waitFor(() => document.getElementById('askDialog').open, { what: 'the Share live question' });
    await host.eval(() => {
        document.getElementById('askInput').value = 'Host';
    });
    await host.answer(true);
    await host.waitFor(() => window.landscaper.share.status === 'live', { what: 'the host sharing live' });

    step('2 guest: a second browser opens the area and joins');
    guest = await openEditor({ engine: host.url });
    await guest.openArea(NAME);
    await guest.waitFor(() => window.landscaper.share.status === 'live' && window.landscaper.share.people.length === 2, {
        what: 'the guest in the session with the host',
        timeout: 60000,
    });
    await host.waitFor(() => window.landscaper.share.people.length === 2, { what: 'the host seeing the guest' });
    // (waypoints show out of the Things tool when ticked in the Show menu)
    for (const ed of pages()) {
        await ed.eval(() => {
            const box = document.querySelector('#menuShow input[data-kind="waypoint"]');
            if (box && !box.checked) box.click();
        });
        await ed.frameAll({ top: true });
    }
    assert.deepEqual(await same('joined'), start);

    step('3 guest: a box round four rocks and the waypoint');
    await guest.press('v');
    await select(guest, 'box');
    await guest.dragGround(
        [
            [3, 16],
            [21, 25],
        ],
        { steps: 10 },
    );
    assert.deepEqual(await selection(guest), ['object:1', 'object:2', 'object:3', 'object:4', 'thing:1']);
    await shot('1-guest-selected');

    step("4 host: deletes rock 4, one of the guest's selection");
    await host.press('v');
    await select(host, 'box');
    await host.clickGround(18, 20);
    assert.deepEqual(await selection(host), ['object:4'], 'a click took rock 4');
    await host.press('Delete');
    let s = await same('after the delete');
    assert.deepEqual(
        s.objects.map(o => o[0]),
        [1, 2, 3, 5, 6],
    );
    await guest.waitFor(() => !window.landscaper.selecting.selection.includes('object:4'), { what: "rock 4 out of the guest's selection" });
    assert.deepEqual(await selection(guest), ['object:1', 'object:2', 'object:3', 'thing:1']);
    await shot('2-host-deleted');

    step('5 guest: moves what is left of the selection 4 m north');
    await guest.setInput('#selectDy', 4);
    await guest.press('Enter');
    s = await same('after the move');
    for (const id of [1, 2, 3]) assert.equal(s.objects.find(o => o[0] === id)[2], 24, `rock ${id} moved north`);
    assert.equal(s.things[0][2], 26, 'the waypoint moved with them');
    for (const id of [5, 6]) assert.equal(s.objects.find(o => o[0] === id)[2], 20, `rock ${id} stayed`);

    step('6 host: turns rocks 5 and 6 with Q');
    await host.dragGround(
        [
            [25, 16],
            [35, 24],
        ],
        { steps: 10 },
    );
    assert.deepEqual(await selection(host), ['object:5', 'object:6']);
    await host.press('q');
    s = await same('after the turn');
    for (const id of [5, 6]) assert.ok(Math.abs(s.objects.find(o => o[0] === id)[3] - Math.PI / 12) < 0.01, `rock ${id} turned`);
    await shot('3-moved-and-turned');

    step("7 guest: Ctrl+Z takes back the guest's move only");
    await guest.press('Control+z');
    s = await same("after the guest's undo");
    for (const id of [1, 2, 3]) assert.equal(s.objects.find(o => o[0] === id)[2], 20, `rock ${id} back`);
    assert.equal(s.things[0][2], 22, 'the waypoint back');
    assert.ok(!s.objects.some(o => o[0] === 4), "the host's delete stays");
    for (const id of [5, 6]) assert.ok(Math.abs(s.objects.find(o => o[0] === id)[3] - Math.PI / 12) < 0.01, "the host's turn stays");
    await shot('4-guest-undid');

    step("8 host: Ctrl+Z twice takes back the host's turn, then its delete");
    await host.press('Control+z');
    s = await same("after the host's first undo");
    for (const id of [5, 6]) assert.equal(s.objects.find(o => o[0] === id)[3], 0, `rock ${id} unturned`);
    assert.ok(!s.objects.some(o => o[0] === 4), 'the delete still stands');
    await host.press('Control+z');
    s = await same("after the host's second undo");
    assert.deepEqual(s, start, 'back to the start in both');
    await shot('5-all-undone');

    step('9 the race: the guest moves rocks 1-3 while the host deletes rock 3, the delete reaching the engine first');
    await guest.dragGround(
        [
            [3, 16],
            [16, 24],
        ],
        { steps: 10 },
    );
    assert.deepEqual(await selection(guest), ['object:1', 'object:2', 'object:3', 'thing:1']);
    // (the guest's command held back on its way to the engine until the host's delete is in the log, so the delete is first)
    await guest.eval(() => {
        const t = window.landscaper.share.h.transport,
            send = t.command;
        window.held = 0;
        const go = new Promise(r => {
            window.release = r;
        });
        t.command = (...args) => {
            window.held++;
            return go.then(() => send.apply(t, args));
        };
        window.restoreSend = () => {
            t.command = send;
        };
    });
    await guest.setInput('#selectDy', 4);
    await guest.press('Enter');
    await guest.waitFor(() => window.held === 1, { what: "the guest's move held on its way" });
    const head = await host.eval(() => window.landscaper.share.seq);
    await host.clickGround(14, 20);
    assert.deepEqual(await selection(host), ['object:3']);
    await host.press('Delete');
    await host.waitFor(h => !window.landscaper.share.pending.length && window.landscaper.share.seq > h, {
        arg: head,
        what: "the host's delete in the engine's log",
    });
    await guest.eval(() => {
        window.restoreSend();
        window.release();
    });
    s = await same('after the race');
    assert.deepEqual(
        s.objects.map(o => o[0]),
        [1, 2, 4, 5, 6],
        'rock 3 deleted',
    );
    for (const id of [1, 2]) assert.equal(s.objects.find(o => o[0] === id)[2], 24, `rock ${id} moved`);
    assert.equal(s.things[0][2], 26, 'the waypoint moved');
    await shot('6-race');
    await guest.press('Control+z');
    await same("after the guest's undo of the raced move");
    await host.press('Control+z');
    s = await same("after the host's undo of the raced delete");
    assert.deepEqual(s, start, 'back to the start in both');
    for (const ed of pages()) assert.deepEqual(ed.errors, [], 'no page errors');
    console.log('live-select: all checks passed');
} catch (err) {
    for (const [who, ed] of [
        ['host', host],
        ['guest', guest],
    ])
        if (ed) await ed.screenshot(join(out, `live-select-failed-${who}.png`), { view: true }).catch(() => {});
    console.error(await host.explain(err));
    if (guest) console.error(`guest: ${(await guest.explain(new Error('guest state'))).message}`);
    process.exitCode = 1;
} finally {
    await guest?.close();
    await host.close();
}
