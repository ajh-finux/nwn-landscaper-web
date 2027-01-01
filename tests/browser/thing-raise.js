// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Raise in the Things tool, on a real engine with the game: a door raised from its properties to a house's upper floor is drawn
// there, model, box and facing line; a creature and a chest are raised and sunk, and Ctrl+Z puts one back. The area is exported
// (each height in its GIT), the door is lifted and a waypoint nudged a hair in the module as a toolset would, and the module
// brought back: the door's new height is its raise, and the nudge isn't. Run: node tests/browser/thing-raise.js [OUT]
// Needs the game (LAYO_GAME or NWN_ROOT), nwn_erf and nwn_gff on PATH, and an engine with raise (LANDSCAPER_BIN).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** The height thing `id`'s model is drawn at, or null while it isn't drawn. */
const drawn = id =>
    L(i => {
        const c = window.landscaper.view.thingCopies?.get(`t:${i}`);
        return c ? Math.round(c.position.y * 1000) / 1000 : null;
    }, id);
const raiseOf = id => L(i => window.landscaper.area().things.find(t => t.id === i).raise, id);
/** Types `raise` into thing `id`'s Raise box. */
async function setRaise(id, raise) {
    await L(i => window.landscaper.things.select(i), id);
    await ed.waitFor(() => document.getElementById('thingRaise'), { what: 'the Raise box' });
    await ed.setInput('#thingRaise', String(raise));
    await ed.waitFor(([i, r]) => window.landscaper.area().things.find(t => t.id === i).raise === r, {
        what: `thing ${id} raised`,
        arg: [id, raise],
    });
}
/** File `f` of folder `dir` as JSON, changed by `edit` when given. */
function gff(dir, f, edit) {
    const path = join(dir, f),
        text = `${path}.json`;
    execFileSync('nwn_gff', ['-i', path, '-o', text]);
    const j = JSON.parse(readFileSync(text, 'utf8'));
    if (edit) {
        edit(j);
        writeFileSync(text, JSON.stringify(j));
        execFileSync('nwn_gff', ['-i', text, '-o', path]);
    }
    rmSync(text);
    return j;
}
const near = (got, want, what) => assert.ok(Math.abs(got - want) < 0.002, `${what}: ${got}, not ${want}`);
try {
    await ed.newArea('raised', { tiles: 4 });
    const ground = await L(() => window.landscaper.area().floorAt(20, 14));
    await ed.apply({
        type: 'add',
        list: 'objects',
        values: [{ id: 1, model: '@building:thatch1', x: 20, y: 22, z: ground, bearing: 0, scale: 1, solid: true, baked: true }],
    });
    await ed.tool('things');
    await ed.apply({
        type: 'add',
        list: 'things',
        values: [
            { id: 1, kind: 'door', blueprint: 'nw_door_strong', x: 20, y: 14, bearing: 0, tag: 'RAISE_DOOR' },
            { id: 2, kind: 'creature', blueprint: 'nw_goblina', x: 14, y: 10, bearing: 0, tag: 'RAISE_GOBLIN' },
            { id: 3, kind: 'placeable', blueprint: 'plc_chest1', x: 26, y: 10, bearing: 0, tag: 'RAISE_CHEST' },
            { id: 4, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 30, y: 10, bearing: 0, tag: 'RAISE_WP' },
        ],
    });
    await ed.frameOn(20, 16, 22);
    await ed.waitFor(() => window.landscaper.view.thingModelGroup?.children.length >= 3, { what: 'the models drawn', timeout: 120000 });
    await ed.settle(6);
    await ed.screenshot(join(out, 'thing-raise-1-before.png'));
    const before = await drawn(1);
    near(before, ground, 'the door on the ground');
    await setRaise(2, 1.5);
    await setRaise(3, -0.5);
    await setRaise(1, 3.2);
    await ed.settle(6);
    near(await drawn(1), ground + 3.2, 'the door drawn raised');
    near(await drawn(2), ground + 1.5, 'the goblin drawn raised');
    near(await drawn(3), ground - 0.5, 'the chest drawn sunk');
    await ed.screenshot(join(out, 'thing-raise-2-raised.png'));
    await ed.frameOn(20, 14, 9);
    await ed.settle(6);
    await ed.screenshot(join(out, 'thing-raise-3-door.png'), { view: true });
    // Ctrl+Z takes the door's raise off, and Ctrl+Y gives it back.
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().things.find(t => t.id === 1).raise === undefined, { what: 'undone' });
    await ed.settle(3);
    near(await drawn(1), ground, 'the door back on the ground');
    await ed.press('Control+y');
    await ed.waitFor(() => window.landscaper.area().things.find(t => t.id === 1).raise === 3.2, { what: 'redone' });
    await ed.saved();

    await ed.clickElement('#btnExport');
    await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
    await ed.clickElement('#exportGo');
    await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
        timeout: 30 * 60 * 1000,
        every: 1000,
        what: 'the export',
    });
    const work = mkdtempSync(join(tmpdir(), 'raise-'));
    execFileSync('nwn_erf', ['-x', '-f', join(ed.engine.base, 'user', 'modules', 'raised.mod')], { cwd: work });
    const git = readdirSync(work).find(f => f.endsWith('.git'));
    const z = {};
    gff(work, git, j => {
        const find = (list, tag) => j[list].value.find(t => t.Tag?.value === tag);
        const door = find('Door List', 'RAISE_DOOR'),
            wp = find('WaypointList', 'RAISE_WP');
        z.door = door.Z.value;
        z.goblin = find('Creature List', 'RAISE_GOBLIN').ZPosition.value;
        z.chest = find('Placeable List', 'RAISE_CHEST').Z.value;
        z.wp = wp.ZPosition.value;
        // The toolset: the door a metre up, the waypoint off by what a float loses.
        door.Z.value += 1;
        wp.ZPosition.value += 0.0004;
    });
    console.log(`in the GIT: ${JSON.stringify(z)} (ground ${ground})`);
    near(z.wp, ground, 'the waypoint on the ground');
    near(z.door, z.wp + 3.2, 'the door raised in the GIT');
    near(z.goblin, z.wp + 1.5, 'the goblin raised in the GIT');
    near(z.chest, z.wp - 0.5, 'the chest sunk in the GIT');
    const back = join(work, 'back.mod');
    execFileSync('nwn_erf', ['-e', 'MOD', '-c', '-f', back, ...readdirSync(work)], { cwd: work });

    await ed.clickElement('#btnOpen');
    await ed.clickElement('#btnImport');
    await ed.waitFor(() => document.getElementById('importDialog')?.open, { what: 'the Import dialog' });
    await ed.page.setInputFiles('#importFile', back);
    await ed.waitFor(() => /is chosen/.test(document.getElementById('importStatus')?.textContent ?? ''), {
        what: 'the uploaded module',
        timeout: 60000,
    });
    await ed.setInput('#importName', 'raised2');
    await ed.clickElement('#importGo');
    await ed.waitFor(() => document.getElementById('roundTripDialog')?.open, { what: 'the note', timeout: 120000 });
    await ed.screenshot(join(out, 'thing-raise-4-note.png'));
    const raises = await Promise.all([1, 2, 3, 4].map(raiseOf));
    console.log(`raises after the round trip: ${JSON.stringify(raises)}`);
    assert.deepEqual(raises, [4.2, 1.5, -0.5, undefined]);
    await L(() => document.querySelector('#roundTripDialog button[value=ok]').click());
    await ed.tool('things');
    await L(() => window.landscaper.things.select(1));
    await ed.frameOn(20, 16, 22);
    await ed.waitFor(() => window.landscaper.view.thingModelGroup?.children.length >= 3, { what: 'the models drawn', timeout: 120000 });
    await ed.settle(6);
    near(await drawn(1), ground + 4.2, "the door drawn at the toolset's height");
    await ed.screenshot(join(out, 'thing-raise-5-back.png'));
    assert.deepEqual(ed.errors, []);
    console.log(`ok; screenshots in ${out}`);
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
