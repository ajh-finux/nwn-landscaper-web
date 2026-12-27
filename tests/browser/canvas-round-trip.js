// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A canvas's piece back from the toolset (roundtrip.js, the engine's docs/DESIGN-canvas-roundtrip.md), as a builder does it: an
// area made a canvas and exported, its module changed as the toolset would (nwn_erf and nwn_gff), a chest moved on the canvas
// meanwhile, the module imported. The canvas opens at the piece with the note, Keep mine and Put the canvas back as it was do what
// they say, and the area is as it was. Run: node tests/browser/canvas-round-trip.js [OUT] (README.md here). Exit 1 on a failure.
// Needs the game (LAYO_GAME or NWN_ROOT), nwn_erf and nwn_gff on PATH, and an engine that brings pieces back (LANDSCAPER_BIN).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? 'tests/browser/out');
mkdirSync(out, { recursive: true });
const ed = await openEditor({ engineOpts: { timeout: 300000 } });
const scratch = mkdtempSync(join(tmpdir(), 'crt-'));
/** The canvas as the engine has it. */
const canvas = () =>
    ed.eval(async () => {
        const { api } = await import('/js/api.js');
        return (await (await api('/api/canvas?name=vale')).json()).header;
    });
/** The area it is made from, as the engine has it. */
const saved = () =>
    ed.eval(async () => {
        const { api } = await import('/js/api.js');
        return (await api('/api/area?name=glade')).json();
    });
const thing = (h, tag) => h.things.find(t => t.tag === tag);
/** Presses the button of the note that says `text`, in the row that has `row`. */
const press = (text, row = '') =>
    ed.eval(
        ([t, r]) => {
            const all = [...document.querySelectorAll('#roundTripPieces button')].filter(b => b.textContent === t);
            all.find(b => !r || b.closest('li').textContent.includes(r)).click();
        },
        [text, row],
    );
try {
    await ed.newArea('glade', { tiles: 4 });
    const a = await ed.area(),
        chest = (id, x, y) => ({ id, kind: 'placeable', blueprint: 'plc_chest1', x, y, bearing: 0, tag: `CHEST${id}` });
    a.things = [chest(1, 10, 20), chest(2, 20, 20), chest(3, 30, 20)];
    a.nextThingId = 4;
    a.settings = { ...(a.settings ?? {}), tag: 'GladeTag' };
    const file = join(scratch, 'glade.json');
    writeFileSync(file, JSON.stringify(a));
    await ed.openArea(file, { replace: true });
    await ed.saved();
    const area = await saved();

    // Its canvas: the area is the first piece, 5 tiles in from the corner.
    await ed.eval(() => document.getElementById('btnCanvasFromArea').click());
    await ed.setInput('#canvasName', 'vale');
    await ed.setInput('#canvasRoom', 5);
    await ed.clickElement('#canvasGo');
    await ed.waitFor(() => window.landscaper.area().tiles === 14, { what: 'the canvas', timeout: 60000 });
    const built = await ed.eval(async () => {
        const { api } = await import('/js/api.js');
        const r = await api('/api/canvas-export?name=vale', { method: 'POST' });
        return { ok: r.ok, text: (await r.text()).slice(0, 500) };
    });
    assert.ok(built.ok, built.text);

    // The toolset: a chest moved, one raised, one placed, the area named.
    const mod = readdirSync(ed.engine.base, { recursive: true })
        .map(String)
        .find(f => f.endsWith('modules/vale.mod'));
    const work = mkdtempSync(join(scratch, 'mod-'));
    execFileSync('nwn_erf', ['-x', '-f', join(ed.engine.base, mod)], { cwd: work });
    const gff = (ext, edit) => {
        const f = join(
            work,
            readdirSync(work).find(n => n.endsWith(ext)),
        );
        const j = JSON.parse(execFileSync('nwn_gff', ['-i', f, '-k', 'json'], { maxBuffer: 1 << 28 }).toString());
        edit(j);
        const text = join(scratch, 'edited.json');
        writeFileSync(text, JSON.stringify(j));
        execFileSync('nwn_gff', ['-i', text, '-o', f]);
    };
    gff('.git', j => {
        const list = j['Placeable List'].value,
            of = tag => list.find(p => p.Tag?.value === tag);
        of('CHEST1').X.value += 6;
        of('CHEST2').Y.value += 8;
        of('CHEST3').Z.value += 1.5;
        const own = structuredClone(of('CHEST3'));
        own.Tag.value = 'BY_HAND';
        own.Y.value += 8;
        delete own.VarTable;
        list.push(own);
    });
    gff('.are', j => {
        j.Name.value = { 0: 'The Quiet Glade' };
    });
    const back = join(scratch, 'vale-back.mod');
    execFileSync('nwn_erf', ['-e', 'MOD', '-c', '-f', back, ...readdirSync(work)], { cwd: work });

    // The canvas meanwhile: the second chest moved east.
    await ed.eval(async () => {
        const { saveSoon } = await import('/js/save.js');
        window.landscaper.area().things.find(t => t.tag === 'CHEST2').x += 3;
        saveSoon();
    });
    await ed.saved();
    const before = await canvas();

    await ed.eval(() => document.getElementById('btnOpen').click());
    await ed.clickElement('#btnImport');
    await ed.waitFor(() => document.getElementById('importDialog')?.open, { what: 'the Import dialog' });
    await ed.page.setInputFiles('#importFile', back);
    await ed.waitFor(() => /is chosen/.test(document.getElementById('importStatus')?.textContent ?? ''), {
        what: 'the uploaded module',
        timeout: 60000,
    });
    await ed.clickElement('#importGo');
    await ed.waitFor(() => document.getElementById('roundTripDialog')?.open, { what: 'the note', timeout: 120000 });
    await ed.settle();
    await ed.screenshot(join(out, 'crt-1-note.png'));
    const came = await canvas();
    assert.equal(thing(came, 'CHEST1').x, thing(before, 'CHEST1').x + 6);
    assert.deepEqual([thing(came, 'CHEST2').x, thing(came, 'CHEST2').y], [70, 78], 'the toolset won the clash');
    assert.equal(thing(came, 'CHEST3').raise, 1.5);
    assert.equal(came.pieces[0].settings.name, 'The Quiet Glade');
    assert.equal(came.roundTrips[0].clashes.length, 1, JSON.stringify(came.roundTrips));

    await press('Keep mine', 'CHEST2');
    await ed.waitFor(() => window.landscaper.area().things.find(t => t.tag === 'CHEST2').x === 73, { what: 'mine back', timeout: 60000 });
    assert.deepEqual(thing(await canvas(), 'CHEST2'), thing(before, 'CHEST2'));
    await ed.settle();
    await ed.screenshot(join(out, 'crt-2-kept-mine.png'));

    // Put away; the canvas shows the piece, with what was placed in the toolset; Pieces has the note still.
    await ed.eval(() => document.querySelector('#roundTripDialog button[value=ok]').click());
    await ed.saved();
    await ed.tool('things');
    await ed.settle(20);
    await ed.screenshot(join(out, 'crt-3-canvas.png'));
    await ed.eval(() => document.getElementById('btnModePieces').click());
    await ed.settle();
    await ed.screenshot(join(out, 'crt-4-pieces.png'));
    await ed.clickElement('#piecesBack');
    await press('Put the canvas back as it was');
    await ed.waitFor(() => /put back/.test(document.getElementById('roundTripPieces').textContent), {
        what: 'all of it back',
        timeout: 60000,
    });
    await ed.settle();
    await ed.screenshot(join(out, 'crt-5-put-back.png'));
    const { roundTrips, ...now } = await canvas();
    assert.equal(roundTrips[0].undone, true);
    assert.deepEqual(now, before, 'the canvas is as it was');
    assert.deepEqual(await saved(), area, 'and so is the area it was made from');
    console.log('canvas round trip: ok');
} catch (err) {
    await ed.screenshot(join(out, 'crt-failed.png')).catch(() => {});
    throw err;
} finally {
    await ed.close();
    rmSync(scratch, { recursive: true, force: true });
}
