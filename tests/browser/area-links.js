// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Open's origins and Go to linked area against a real engine: areas made new say so in Open; a transition whose destination is
// a waypoint of another area goes there, after this area's edit is saved; a tag two areas have offers both; an area deleted
// and made again under its name since the list was read isn't opened. Run: node tests/browser/area-links.js [OUT] (README.md
// here). Exit 1 on a failure. Needs an engine with /api/links?all=1 (LANDSCAPER_BIN).

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();

const waypoint = (id, tag) => ({ type: 'add', list: 'things', values: [{ id, kind: 'waypoint', tag, x: 20, y: 20, bearing: 0 }] });
const transition = (id, tag, to) => ({
    type: 'add',
    list: 'things',
    values: [
        {
            id,
            kind: 'trigger',
            tag,
            x: 12,
            y: 12,
            bearing: 0,
            outline: [
                [10, 10],
                [14, 10],
                [14, 14],
                [10, 14],
            ],
            fields: { Type: 1, LinkedTo: to, LinkedToFlags: 2 },
        },
    ],
});
const openName = () => ed.eval(() => window.landscaper.area().name);
/** The Go to buttons in the properties panel of thing `id` of the area open, after the links arrive. */
async function goButtons(id) {
    await ed.tool('things');
    await ed.eval(i => window.landscaper.things.select(i), id);
    await ed.waitFor(() => document.querySelectorAll('#thingProps .goto-linked button').length > 0, { what: 'Go to buttons' });
    return ed.eval(() => [...document.querySelectorAll('#thingProps .goto-linked button')].map(b => b.textContent));
}
const panelShot = async file => {
    const box = await ed.eval(() => {
        const r = document.querySelector('#thingProps .goto-linked').closest('details').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 600) };
    });
    return ed.screenshot(join(out, file), { clip: box });
};

try {
    await ed.newArea('mine', { tiles: 3 });
    await ed.apply(waypoint(1, 'wp_in'));
    await ed.apply(waypoint(2, 'wp_both'));
    await ed.saved();
    await ed.newArea('cave', { tiles: 3 });
    await ed.apply(waypoint(1, 'wp_both'));
    await ed.saved();
    await ed.newArea('town', { tiles: 3 });
    await ed.apply(transition(1, 'to_mine', 'wp_in'));
    await ed.apply(transition(2, 'to_both', 'wp_both'));
    await ed.saved();

    // Open says how each was made.
    await ed.eval(() => document.getElementById('btnOpen').click());
    await ed.waitFor(() => document.querySelectorAll('#openList .open-row').length === 3, { what: "Open's list" });
    const said = await ed.eval(() => [...document.querySelectorAll('#openList .open-row small')].map(s => s.textContent));
    assert.ok(
        said.every(s => s.includes('made new')),
        JSON.stringify(said),
    );
    const box = await ed.eval(() => {
        const r = document.getElementById('openDialog').getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    await ed.screenshot(join(out, 'area-links-0-open.png'), { clip: box });
    await ed.eval(() => document.getElementById('openDialog').close());

    // One match: Go to opens mine, after town's last edit is saved.
    assert.deepEqual(await goButtons(1), ['Go to linked area: mine']);
    await panelShot('area-links-1-one.png');
    await ed.eval(() => {
        window.landscaper.edit({ type: 'set', changes: [{ path: ['things', { id: 1 }, 'name'], value: 'Down to the mine' }] });
    });
    await ed.eval(async () => {
        (await import('/js/save.js')).saveSoon();
        document.querySelector('#thingProps .goto-linked button').click();
    });
    await ed.waitFor(() => window.landscaper.area().name === 'mine', { what: 'mine opened' });
    const town = await ed.eval(async () => {
        const { api } = await import('/js/api.js');
        return (await (await api('/api/area?name=town')).json()).things.find(t => t.id === 1).name;
    });
    assert.equal(town, 'Down to the mine', "town's edit was saved before going");
    await ed.screenshot(join(out, 'area-links-2-in-mine.png'));

    // Two matches: both offered.
    await ed.eval(() => document.getElementById('btnOpen').click());
    await ed.waitFor(() => document.querySelectorAll('#openList .open-row').length === 3, { what: "Open's list" });
    await ed.eval(() =>
        [...document.querySelectorAll('#openList .open-row')]
            .find(r => r.querySelector('b').textContent === 'town')
            .querySelector('button')
            .click(),
    );
    await ed.waitFor(() => window.landscaper.area().name === 'town', { what: 'town opened' });
    assert.deepEqual(await goButtons(2), ['Go to linked area: cave', 'Go to linked area: mine']);
    await panelShot('area-links-3-two.png');

    // cave deleted and made again since the list was read: not opened.
    await ed.eval(async () => {
        const { api } = await import('/js/api.js');
        const a = await (await api('/api/area?name=cave')).json();
        a.created = 'remade0000000000';
        const r = await api('/api/save?name=cave&replace=1', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(a),
        });
        if (!r.ok) throw new Error(`remaking cave: ${r.status} ${await r.text()}`);
    });
    await ed.eval(() => document.querySelector('#thingProps .goto-linked button').click());
    await ed.waitFor(
        () => !document.getElementById('report').hidden && /replaced/.test(document.getElementById('reportBody').textContent),
        {
            what: 'the refusal',
        },
    );
    assert.equal(await openName(), 'town', 'town stays open');
    await ed.screenshot(join(out, 'area-links-4-replaced.png'));
    console.log(`ok; screenshots in ${out}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
