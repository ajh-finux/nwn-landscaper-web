// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Open's Delete buttons against a real engine: another area deleted while one stays open, an area only in this browser, the
// area open saved from elsewhere since (refused), the area open deleted (another opens), and no buttons in a read-only
// workspace. Run: node tests/browser/open-delete.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();

/** The names on Open's list, and whether each row has a Delete button. */
const rows = () =>
    ed.eval(() =>
        [...document.querySelectorAll('#openList .open-row')].map(r => ({
            name: r.querySelector('b').textContent,
            del: !!r.querySelector('button.open-delete'),
        })),
    );
/** Opens Open and waits for its list. */
async function showOpen() {
    await ed.eval(() => document.getElementById('btnOpen').click());
    await ed.waitFor(() => document.querySelectorAll('#openList .open-row').length > 0, { what: "Open's list" });
}
/** Clicks Delete on area `name`'s row and returns the question it asks. */
async function clickDelete(name) {
    await ed.eval(n => {
        const row = [...document.querySelectorAll('#openList .open-row')].find(r => r.querySelector('b').textContent === n);
        row.querySelector('button.open-delete').click();
    }, name);
    await ed.waitFor(() => !!document.getElementById('askDialog')?.open, { what: `the question about deleting ${name}` });
    return ed.question();
}
/** The engine's areas, by name. */
const engineAreas = () =>
    ed.eval(async () => {
        const { api } = await import('/js/api.js');
        return ((await (await api('/api/areas')).json()).areas ?? []).map(a => a.name);
    });
/** The open area's name. */
const openName = () => ed.eval(() => window.landscaper.area().name);
/** The Open dialog's picture. */
const shot = async file => {
    const box = await ed.eval(() => {
        const r = document.getElementById('openDialog').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    return ed.screenshot(join(out, file), { clip: box });
};

try {
    for (const n of ['aa', 'bb', 'cc']) {
        await ed.newArea(n, { tiles: 3 });
        await ed.saved();
    }
    // An area only in this browser: a copy of its own, as a save the engine never took leaves one.
    await ed.eval(async () => {
        const json = JSON.stringify({ ...window.landscaper.area().toJSON(), name: 'zz' });
        await (await import('/js/copies.js')).keepCopy('zz', { json, base: 0, version: null });
    });

    await showOpen();
    assert.deepEqual((await rows()).map(r => [r.name, r.del]).sort(), [
        ['aa', true],
        ['bb', true],
        ['cc', true],
        ['zz', true],
    ]);
    await shot('open-delete-0-before.png');
    // (bb's Delete as when pointed at: forced through Chrome, as the mouse on Xvfb doesn't reliably hover)
    const cdp = await ed.page.context().newCDPSession(ed.page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '#openList .open-row:nth-child(2) button.open-delete',
    });
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
    assert.equal(
        await ed.eval(() => getComputedStyle(document.querySelector('#openList .open-row:nth-child(2) button.open-delete')).color),
        'rgb(255, 106, 85)',
        'Delete turns red when pointed at',
    );
    await shot('open-delete-0-hover.png');
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });

    // Another area: asked by name, deleted, its row gone, the area open stays.
    let q = await clickDelete('bb');
    assert.equal(q.title, 'Delete bb?');
    assert.match(q.text, /bb leaves your areas, with its export/);
    await ed.answer(true);
    await ed.waitFor(() => document.getElementById('statusMsg').textContent === 'Deleted bb.', { what: 'Deleted bb.' });
    assert.deepEqual((await rows()).map(r => r.name).sort(), ['aa', 'cc', 'zz']);
    assert.equal(await openName(), 'cc');
    assert.deepEqual((await engineAreas()).sort(), ['aa', 'cc']);
    await shot('open-delete-1-after-bb.png');

    // An area only in this browser: its copy goes.
    q = await clickDelete('zz');
    assert.equal(q.title, 'Delete zz?');
    await ed.answer(true);
    await ed.waitFor(() => document.getElementById('statusMsg').textContent === 'Deleted zz.', { what: 'Deleted zz.' });
    assert.deepEqual((await rows()).map(r => r.name).sort(), ['aa', 'cc']);
    assert.equal(await ed.eval(async () => (await import('/js/copies.js')).copyOf('zz')), null);

    // The area open, saved from another tab since: refused, nothing changes.
    await ed.eval(async () => {
        const a = { ...window.landscaper.area().toJSON() };
        a.atmosphere = { ...a.atmosphere, preset: 'night' };
        const { api } = await import('/js/api.js');
        const r = await api('/api/save?name=cc&replace=1', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(a),
        });
        if (!r.ok) throw new Error(`the other tab's save: ${r.status} ${await r.text()}`);
    });
    q = await clickDelete('cc');
    assert.equal(q.title, 'Delete cc?');
    await ed.answer(true);
    await ed.waitFor(() => /cc wasn't deleted: another tab or computer saved it/.test(document.getElementById('statusMsg').textContent), {
        what: 'the refusal',
    });
    assert.deepEqual((await engineAreas()).sort(), ['aa', 'cc']);
    assert.equal(await ed.eval(() => document.getElementById('openDialog').open), true, 'Open stays open');
    await ed.eval(() => document.getElementById('openDialog').close());

    // Opened again (the engine's copy now), the area open is deleted as File, Delete area does it: another opens.
    await showOpen();
    await ed.eval(() =>
        [...document.querySelectorAll('#openList .open-row')]
            .find(r => r.querySelector('b').textContent === 'cc')
            .querySelector('button')
            .click(),
    );
    await ed.waitFor(() => document.getElementById('statusMsg').textContent.startsWith('Opened cc'), { what: 'cc opened again' });
    await showOpen();
    await clickDelete('cc');
    await ed.answer(true);
    await ed.waitFor(() => /^Deleted cc; opened aa/.test(document.getElementById('statusMsg').textContent), { what: 'Deleted cc' });
    assert.equal(await openName(), 'aa');
    assert.equal(await ed.eval(() => document.getElementById('openDialog').open), false, 'Open closes: another area opened');
    assert.deepEqual(await engineAreas(), ['aa']);
    await ed.screenshot(join(out, 'open-delete-2-after-open.png'));

    // A read-only workspace (an admin looking at bob's): no Delete buttons. (/api/me says so as a team server would.)
    await ed.page.route('**/api/me', async route => {
        // biome-ignore lint/plugin: Playwright passing the page's own request on, header and all
        const res = await route.fetch();
        route.fulfill({ response: res, json: { ...(await res.json()), viewing: 'bob' } });
    });
    await ed.load();
    await showOpen();
    const ro = await rows();
    assert.ok(ro.length > 0);
    assert.ok(
        ro.every(r => !r.del),
        `no Delete while read-only: ${JSON.stringify(ro)}`,
    );
    await shot('open-delete-3-read-only.png');
    console.log(`ok; screenshots in ${out}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
