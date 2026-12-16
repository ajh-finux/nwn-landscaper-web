// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A creature look found and placed with the Things tool: the search lists the look, a click on the ground places its stock base
// wearing it, named after it. Run: node tests/browser/creature-look.js [OUT] [QUERY] (README.md here); QUERY defaults to a
// base-game look, seagull. For a world's own looks, the haks: NWN_HOME (a user folder with hak/) and LANDSCAPER_HAKS. Exit 1 on
// a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const query = process.argv[3] ?? 'seagull';
const env = {};
if (process.env.LANDSCAPER_HAKS) env.LANDSCAPER_HAKS = process.env.LANDSCAPER_HAKS;
const ed = await openEditor({ engineOpts: { user: process.env.NWN_HOME, env } });
try {
    await ed.newArea('looks', { tiles: 4 });
    await ed.frameOn(20, 20, 24);
    await ed.tool('things');
    await ed.clickElement('#thingKinds [data-kind="creature"]');
    await ed.setInput('#thingSearch', query);
    const name = await ed.waitFor(
        () =>
            [...document.querySelectorAll('#thingResults .bp')]
                .find(b => b.querySelector('small').textContent.startsWith('look'))
                ?.querySelector('b').textContent,
        { what: `a creature look for "${query}" in the list` },
    );
    await ed.eval(
        n =>
            [...document.querySelectorAll('#thingResults .bp')]
                .find(b => b.querySelector('small').textContent.startsWith('look') && b.querySelector('b').textContent === n)
                .click(),
        name,
    );
    await ed.screenshot(join(out, 'look-1-search.png'));
    await ed.clickGround(20, 20);
    const t = await ed.waitFor(() => window.landscaper.area().things.find(x => x.kind === 'creature'), { what: 'the creature placed' });
    assert.equal(t.name, name, `named after the look: ${JSON.stringify(t)}`);
    assert.ok(Number.isInteger(t.fields?.Appearance_Type), `wearing the look: ${JSON.stringify(t)}`);
    await ed.screenshot(join(out, 'look-2-placed.png'));

    // Its own blueprint made from the look wears the look too.
    await ed.clickElement('#thingMake button');
    await ed.eval(() => {
        const [n, r] = document.querySelectorAll('#thingMake input');
        n.value = 'My look';
        r.value = 'my_look';
        [...document.querySelectorAll('#thingMake button')].find(b => b.textContent === 'Make it').click();
    });
    // (the editor searches for the new one once it is made and changed)
    await ed.waitFor(() => document.querySelector('#thingSearch').value === 'my_look', { what: 'my_look made' });
    const own = await ed.waitFor(
        async () => {
            const { api } = await import('/js/api.js');
            const r = await api('/api/new-blueprint?ext=utc&resref=my_look');
            return r.ok ? r.json() : null;
        },
        { what: 'the new blueprint my_look' },
    );
    const look = own.fields.find(f => f.label === 'Appearance_Type')?.value;
    assert.equal(look, t.fields.Appearance_Type, `my_look wears the look: ${JSON.stringify(own.fields)}`);
    await ed.screenshot(join(out, 'look-3-own.png'));
    console.log(`ok: "${name}" placed as ${t.blueprint} with look ${t.fields.Appearance_Type}; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
