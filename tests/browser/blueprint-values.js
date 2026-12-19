// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A creature placed from a blueprint shows the blueprint's own scripts in grey in its properties panel; a script typed over one
// is the thing's own, and "Use the blueprint's" takes it out again. Run: node tests/browser/blueprint-values.js [OUT] [RESREF]
// (README.md here); RESREF defaults to a base-game creature, nw_raven. Needs the game (NWN_ROOT). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const resref = process.argv[3] ?? 'nw_raven';
const ed = await openEditor();
// The panel's Scripts group, open and scrolled into view (the panel's scroll limit off, so the group shows whole).
const shot = async name => {
    const clip = await ed.eval(() => {
        const box = document.querySelector('#thingProps');
        box.style.maxHeight = 'none';
        const d = [...box.querySelectorAll('details.fsec')].find(x => x.querySelector('summary').textContent.startsWith('Scripts'));
        d.open = true;
        d.scrollIntoView({ block: 'start' });
        const r = d.getBoundingClientRect();
        return { x: r.x - 8, y: Math.max(0, r.y - 8), width: r.width + 16, height: Math.min(r.height + 16, innerHeight - r.y) };
    });
    await ed.screenshot(join(out, name), { clip });
};
// (the page's functions are sent as text, so each finds the box itself)
try {
    await ed.newArea('values', { tiles: 4 });
    await ed.frameOn(20, 20, 24);
    await ed.tool('things');
    await ed.clickElement('#thingKinds [data-kind="creature"]');
    await ed.setInput('#thingSearch', resref);
    await ed.waitFor(
        r => [...document.querySelectorAll('#thingResults .bp')].some(b => b.querySelector('small')?.textContent.split(' ')[0] === r),
        {
            arg: resref,
            what: `${resref} in the list`,
        },
    );
    await ed.eval(
        r =>
            [...document.querySelectorAll('#thingResults .bp')]
                .find(b => b.querySelector('small')?.textContent.split(' ')[0] === r)
                .click(),
        resref,
    );
    await ed.clickGround(20, 20);
    const t = await ed.waitFor(() => window.landscaper.area().things.find(x => x.kind === 'creature'), { what: 'the creature placed' });
    assert.equal(t.blueprint, resref);
    // (placed things are selected: the panel shows it)
    const grey = await ed.waitFor(() => document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]')?.placeholder, {
        what: "the blueprint's heartbeat script in grey",
    });
    assert.equal(
        await ed.eval(() => document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]').value),
        '',
        'nothing of its own',
    );
    await ed.waitFor(
        () => /View script/.test(document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]').parentElement.textContent),
        { what: "its button opening the blueprint's script" },
    );
    await shot('bpvalues-1-blueprint.png');

    // Its own heartbeat: stored, shown as typed, with the way back.
    await ed.eval(() => {
        const i = document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]');
        i.value = 'my_heartbeat';
        i.dispatchEvent(new Event('change'));
    });
    const own = await ed.waitFor(() => window.landscaper.area().things.find(x => x.kind === 'creature').fields?.ScriptHeartbeat, {
        what: 'the heartbeat stored',
    });
    assert.equal(own, 'my_heartbeat');
    await ed.waitFor(
        () =>
            [...document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]').parentElement.querySelectorAll('button')].some(
                b => b.textContent === "Use the blueprint's" && !b.hidden,
            ),
        { what: "Use the blueprint's shown" },
    );
    await shot('bpvalues-2-own.png');

    await ed.eval(() =>
        [...document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]').parentElement.querySelectorAll('button')]
            .find(b => b.textContent === "Use the blueprint's")
            .click(),
    );
    await ed.waitFor(() => window.landscaper.area().things.find(x => x.kind === 'creature').fields?.ScriptHeartbeat === undefined, {
        what: 'the heartbeat taken out',
    });
    assert.equal(
        await ed.eval(() => document.querySelector('#thingProps input[data-bp-field="ScriptHeartbeat"]').placeholder),
        grey,
        "the blueprint's again",
    );
    console.log(`ok: ${resref}'s heartbeat ${grey} shown in grey, overridden and taken back; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
