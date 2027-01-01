// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The area's edit history (history.js, historyui.js) in the page, then in a live session of two browsers on one engine. Two
// hills, a rock, and a smoothing over one hill; Y opens the History panel, a click on the first hill outlines it and marks the
// smoothing, Take it back takes that hill alone, Put it back brings it back; the page reloaded, the steps are still there and
// Ctrl+Z goes on undoing them; Go back to here; Fold; then shared live: the host takes back a step of the guest's, and each
// page lists the other's steps and holds the same area. Screenshots in OUT.
// Run: node tests/browser/history.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const NAME = 'histtest';
const step = s => console.log(`step ${s}`);
const host = await openEditor();
let guest = null;
const shot = async (name, ed = host) => {
    await ed.settle(10);
    await ed.screenshot(join(out, `history-${name}.png`), { view: false });
};
const text = ed => ed.eval(() => JSON.stringify(window.landscaper.area().toJSON()));
const high = (ed, x, y) => ed.eval(([x, y]) => window.landscaper.area().heightAt(x, y), [x, y]);
const names = ed => ed.eval(() => [...document.querySelectorAll('.history-step')].map(r => r.querySelector('.name').textContent));
/** Waits until the panel's newest row says `want`. */
const newest = (ed, want) =>
    ed.waitFor(w => document.querySelector('.history-step .name')?.textContent.includes(w), {
        arg: want,
        what: `the newest step: ${want}`,
    });
/** Clicks the step whose name holds `name` (not a taking back of it, nor a going back to it), and waits until what it says can be read. */
async function pick(ed, name) {
    await ed.eval(n => {
        const rows = [...document.querySelectorAll('.history-step')];
        const called = r => r.querySelector('.name').textContent;
        rows.find(r => called(r).includes(n) && !/^(Took|Put|Went) back/.test(called(r))).click();
    }, name);
    await ed.waitFor(
        () => {
            const d = document.querySelector('.history-details');
            return d && !d.textContent.includes('Reading it');
        },
        { what: `the details of ${name}` },
    );
    await ed.settle(10);
}
const click = (ed, label) =>
    ed.eval(l => {
        const b = [...document.querySelectorAll('.history-details button')].find(x => x.textContent.startsWith(l));
        if (!b) throw new Error(`no button ${l}: ${document.querySelector('.history-details')?.textContent}`);
        b.click();
    }, label);
const says = ed => ed.eval(() => document.querySelector('.history-details')?.textContent ?? '');
const hill = (x, y, more = {}) => ({
    type: 'stroke',
    tool: 'raise',
    radius: 6,
    strength: 1,
    points: Array.from({ length: 12 }, () => ({ x, y, dt: 0.1 })),
    ...more,
});

try {
    step('1 two hills, a shape of paint, and one hill smoothed');
    await host.newArea(NAME, { tiles: 4 });
    const flat = await text(host);
    const ground = await high(host, 7, 10);
    await host.apply(hill(10, 10));
    await host.apply(hill(30, 30));
    await host.apply(hill(14, 10, { tool: 'smooth', radius: 3 }));
    await host.apply({ type: 'set', changes: [{ path: ['shadow'], value: 0.35 }] });
    const all = await text(host);
    const [first, second] = [await high(host, 7, 10), await high(host, 30, 30)];
    assert.ok(first > ground + 0.5 && second > ground + 1, `hills over ${ground}: ${first}, ${second}`);

    step('2 Y opens the panel: the steps, newest first');
    await host.frameAll();
    await host.press('y');
    await newest(host, 'Shadows');
    assert.deepEqual(await names(host), [
        'Shadows',
        'Smooth, 3 m brush, near the south edge',
        'Raise, 6 m brush, in the north-east',
        'Raise, 6 m brush, in the south-west',
    ]);
    await shot('1-list');

    step('3 the first hill picked: outlined, the smoothing marked');
    await pick(host, 'south-west');
    await host.waitFor(() => document.querySelector('.history-step.lit'), { what: 'the later step marked' });
    assert.match(await says(host), /1 later step changed some of the same/);
    assert.ok(await host.eval(() => !!window.landscaper.view.historyBox));
    assert.equal(await text(host), all, 'looking changes nothing');
    await shot('2-picked');

    step('4 taken back alone, and put back');
    await click(host, 'Take it back');
    await newest(host, 'Took back: Raise');
    assert.equal(await high(host, 7, 10), ground, 'the hill is gone');
    assert.equal(await high(host, 30, 30), second, 'the other stands');
    await shot('3-taken-back');
    await pick(host, 'Raise, 6 m brush, in the south-west');
    assert.match(await says(host), /Taken back by/);
    await click(host, 'Put it back');
    await newest(host, 'Put back');
    assert.equal(await text(host), all, 'as it was');

    step('5 the page reloaded: the steps are there, and Ctrl+Z goes on through them');
    await host.eval(() => window.landscaper.history().flush());
    await host.reload();
    await host.press('y');
    await newest(host, 'Put back');
    assert.equal((await names(host)).length, 6);
    for (const n of [1, 2, 3]) {
        await host.press('Control+z');
        await host.waitFor(k => document.querySelectorAll('.history-step.off').length >= k, { arg: n, what: `undo ${n}` });
    }
    assert.equal(await high(host, 7, 10), first, 'the putting back, the taking back and the shadows undone: the hill stands');
    for (let n = 0; n < 3; n++) {
        await host.press('Control+z');
        await host.settle(8);
    }
    assert.equal(
        await host.eval(() => {
            const a = window.landscaper.area();
            return a.heights.some(h => h !== a.heights[0]);
        }),
        false,
        'flat again',
    );
    assert.equal(JSON.parse(await text(host)).heights, JSON.parse(flat).heights);
    for (let n = 0; n < 6; n++) {
        await host.press('Control+y');
        await host.settle(8);
    }
    assert.equal(JSON.parse(await text(host)).heights, JSON.parse(all).heights, 'and all made again');

    step('6 back to right after the second hill, as one step');
    await pick(host, 'in the north-east');
    await click(host, 'Go back to here');
    await newest(host, 'Went back to');
    assert.equal(await high(host, 30, 30), second);
    await shot('4-went-back');
    await host.press('Control+z');
    await host.settle(8);
    assert.equal(JSON.parse(await text(host)).heights, JSON.parse(all).heights);

    step('7 what is before a step folded: listed, no longer taken back');
    await host.eval(() => window.landscaper.history().flush());
    await pick(host, 'Smooth, 3 m');
    await click(host, 'Fold');
    await host.answer(true);
    await host.waitFor(() => document.body.textContent.includes('· folded'), { what: 'the older steps folded' });
    await pick(host, 'in the north-east');
    assert.match(await says(host), /Folded/);
    await shot('5-folded');

    step('8 shared live: each lists the other, and the host takes back the guest');
    await host.eval(() => document.getElementById('btnShare').click());
    await host.setInput('#askInput', 'Hedda').catch(() => {});
    await host.answer(true);
    await host.waitFor(() => window.landscaper.share.status === 'live', { what: 'the host sharing live' });
    guest = await openEditor({ engine: host.url });
    await guest.eval(() => localStorage.setItem('landscaper.shareName', 'Gorm'));
    await guest.openArea(NAME);
    await guest.waitFor(() => window.landscaper.share.status === 'live' && window.landscaper.share.people.length === 2, {
        what: 'the guest in the session with the host',
        timeout: 60000,
    });
    const before = await text(host);
    await guest.apply(hill(30, 10, { radius: 4 }));
    await newest(host, 'Raise, 4 m brush, in the south-east');
    assert.match(await host.eval(() => document.querySelector('.history-step .by').textContent), /^Gorm/);
    await pick(host, 'Raise, 4 m brush');
    await click(host, 'Take it back');
    await newest(host, 'Took back: Raise, 4 m');
    const same = async what => {
        const fp = ed => ed.eval(() => (window.landscaper.share.pending.length ? null : window.landscaper.fingerprint()));
        for (let k = 0; k < 100; k++) {
            const [a, b] = [await fp(host), await fp(guest)];
            if (a && a === b) return;
            await host.settle(2);
        }
        assert.fail(`${what}: both pages the same area`);
    };
    await same('taken back');
    assert.equal(JSON.parse(await text(guest)).heights, JSON.parse(before).heights);
    await guest.press('y');
    await newest(guest, 'Took back: Raise, 4 m');
    await shot('6-live-guest', guest);

    step('9 in the session, undo reaches one’s own steps from before it, and only those');
    await host.press('Control+z');
    await newest(host, 'Took back: Raise, 4 m');
    await host.waitFor(() => document.querySelector('.history-step').classList.contains('off'), { what: 'the taking back undone' });
    await same('undone');
    assert.ok((await high(guest, 30, 10)) > ground + 1, 'the guest’s hill is back');
    for (const ed of [host, guest]) assert.deepEqual(ed.errors, [], 'no page errors');
    console.log('history: all steps passed');
} catch (err) {
    console.error(err);
    await host.screenshot(join(out, 'history-failed.png'), { view: false }).catch(() => {});
    await guest?.screenshot(join(out, 'history-failed-guest.png'), { view: false }).catch(() => {});
    process.exitCode = 1;
} finally {
    await guest?.close();
    await host.close();
}
