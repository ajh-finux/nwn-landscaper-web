// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A round trip with the toolset (roundtrip.js, the engine's docs/DESIGN-round-trip.md), on a real engine with the game: an area
// with a placeable is exported; its module is changed as the toolset would (`nwn_erf` and `nwn_gff`: the placeable and an object-mode one moved, the latter given a tag and script, a new
// tag, a waypoint added); the editor moves the same placeable and gives the area another tag meanwhile; the module, imported from
// the builder's own file, opens the editable area with the toolset's changes and a note of the clashes, and Keep mine puts the
// editor's tag back. Run: node tests/browser/round-trip.js [OUT]
// Needs the game (LAYO_GAME or NWN_ROOT), nwn_erf and nwn_gff on PATH, and an engine with the round trip (LANDSCAPER_BIN).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? 'tests/browser/out');
mkdirSync(out, { recursive: true });
const ed = await openEditor({ engineOpts: { keep: true } });
try {
    await ed.newArea('glade', { tiles: 4 });
    // A placeable of the game's and a tag, as the Things tool and Area settings would leave them.
    const a = await ed.area();
    a.things = [{ id: 1, kind: 'placeable', blueprint: 'plc_chest1', x: 20, y: 20, bearing: 0, tag: 'RT_CHEST' }];
    a.nextThingId = 2;
    // And a placeable in object mode (the engine's own, tagged <area>_p<id>): row 7 of placeables.2da, a chest.
    a.objects = [{ id: 5, model: 'plc_a08', appearance: 7, x: 12, y: 30, z: 0, bearing: 0, scale: 1, solid: true, baked: false }];
    a.nextObjectId = 6;
    a.settings = { ...(a.settings ?? {}), tag: 'GladeTag' };
    const file = join(mkdtempSync(join(tmpdir(), 'rt-')), 'glade.json');
    writeFileSync(file, JSON.stringify(a));
    await ed.openArea(file, { replace: true });
    // Ground a tile import couldn't give back as it was drawn: a raised plateau and a road, as Draw curves.
    await ed.frameAll({ top: true });
    const texture = await ed.eval(() => [...window.landscaper.view.library.byId.keys()].find(id => /cobble/i.test(id)));
    await ed.draw({
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 2, y: 10 },
            { x: 38, y: 10 },
        ],
        width: 5,
        texture,
    });
    await ed.draw({
        type: 'curve',
        featureKind: 'cliff',
        anchors: [
            { x: 24, y: 24 },
            { x: 37, y: 24 },
            { x: 37, y: 37 },
            { x: 24, y: 37 },
        ],
        closed: true,
        width: 3,
        height: 5,
        falloff: 0.5,
    });
    await ed.saved();
    await ed.tool('things');
    await ed.screenshot(join(out, 'rt-1-before-export.png'));

    await ed.clickElement('#btnExport');
    await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
    await ed.clickElement('#exportGo');
    await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
        timeout: 30 * 60 * 1000,
        every: 2000,
        what: 'the export',
    });
    const user = join(ed.engine.base, 'user');
    const mod = join(user, 'modules', 'glade.mod');
    const listed = execFileSync('nwn_erf', ['-t', '-f', mod]).toString();
    assert.match(listed, /\.dat\b/, `the module holds the editable area: ${listed}`);

    // The toolset: the chest moved east, the area's tag changed, a waypoint added.
    const work = mkdtempSync(join(tmpdir(), 'rt-mod-'));
    execFileSync('nwn_erf', ['-x', '-f', mod], { cwd: work });
    const git = readdirSync(work).find(f => f.endsWith('.git'));
    const are = readdirSync(work).find(f => f.endsWith('.are'));
    const gff = (f, edit) => {
        execFileSync('nwn_gff', ['-i', join(work, f), '-o', join(work, `${f}.json`)]);
        const j = JSON.parse(readFileSync(join(work, `${f}.json`), 'utf8'));
        edit(j);
        writeFileSync(join(work, `${f}.json`), JSON.stringify(j));
        execFileSync('nwn_gff', ['-i', join(work, `${f}.json`), '-o', join(work, f)]);
        execFileSync('rm', [join(work, `${f}.json`)]);
    };
    gff(git, j => {
        const chest = j['Placeable List'].value.find(p => p.Tag?.value === 'RT_CHEST');
        chest.X.value += 8;
        const object = j['Placeable List'].value.find(p => /_p5$/.test(p.Tag?.value ?? ''));
        assert.ok(object, `the object-mode placeable is in the module: ${j['Placeable List'].value.map(p => p.Tag?.value)}`);
        object.X.value += 6;
        object.Bearing.value = 1;
        // (and given its own tag, a script and a key: the toolset's from now on)
        object.Tag.value = 'RT_TOOLCHEST';
        object.OnUsed = { type: 'resref', value: 'rt_used' };
        object.KeyName = { type: 'cexostring', value: 'rt_key' };
        const wp = {
            __struct_id: 5,
            Tag: { type: 'cexostring', value: 'RT_WP' },
            TemplateResRef: { type: 'resref', value: 'nw_waypoint001' },
            XPosition: { type: 'float', value: 10 },
            YPosition: { type: 'float', value: 10 },
            ZPosition: { type: 'float', value: 0 },
            XOrientation: { type: 'float', value: 1 },
            YOrientation: { type: 'float', value: 0 },
        };
        j.WaypointList = { type: 'list', value: [...(j.WaypointList?.value ?? []), wp] };
    });
    gff(are, j => {
        j.Tag.value = 'ToolsetTag';
    });
    const back = join(out, 'glade-from-toolset.mod');
    execFileSync('nwn_erf', ['-e', 'MOD', '-c', '-f', back, ...readdirSync(work)], { cwd: work });

    // The editor meanwhile: the chest moved north, another tag. (Its file is written under the page, so the page's saves first.)
    await ed.saved();
    const b = await ed.area();
    b.things[0].y = 26;
    b.settings.tag = 'EditorTag';
    writeFileSync(file, JSON.stringify(b));
    await ed.openArea(file, { replace: true });

    // Imported from the builder's own file: the editable area opens, with the note.
    await ed.clickElement('#btnOpen');
    await ed.clickElement('#btnImport');
    await ed.waitFor(() => document.getElementById('importDialog')?.open, { what: 'the Import dialog' });
    await ed.page.setInputFiles('#importFile', back);
    await ed.waitFor(() => /is chosen/.test(document.getElementById('importStatus')?.textContent ?? ''), {
        what: 'the uploaded module',
        timeout: 60000,
    });
    await ed.setInput('#importName', 'glade2');
    await ed.clickElement('#importGo');
    await ed.waitFor(() => document.getElementById('roundTripDialog')?.open, { what: 'the note', timeout: 120000 });
    await ed.screenshot(join(out, 'rt-2-note.png'));
    const opened = await ed.area();
    assert.equal(opened.name, 'glade', 'the workspace area opened, not a new import');
    assert.equal(opened.settings.tag, 'ToolsetTag', "the toolset's tag won");
    assert.equal(opened.things[0].x, 28, "the toolset's move won");
    const moved = opened.objects.find(o => o.id === 5);
    assert.deepEqual([Math.round(moved.x), moved.bearing], [18, 1], 'the object-mode placeable stands where the toolset put it');
    assert.equal(opened.roundTrip.clashes.length, 2, JSON.stringify(opened.roundTrip));
    assert.equal(opened.curves?.length, 2, 'its drawn road and plateau are there to edit');

    // Keep mine on the tag.
    await ed.eval(() => {
        const li = [...document.querySelectorAll('#roundTripClashes li')].find(l => /tag/.test(l.textContent));
        li.querySelector('button').click();
    });
    await ed.waitFor(() => window.landscaper.area().settings.tag === 'EditorTag', { what: 'the editor tag back' });
    await ed.screenshot(join(out, 'rt-3-kept-mine.png'));
    await ed.eval(() => document.querySelector('#roundTripDialog button[value=ok]').click());
    await ed.saved();
    await ed.tool('things');
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, 'rt-4-area.png'));
    const saved = await ed.area();
    assert.equal(saved.roundTrip.seen, true);
    console.log('round trip: ok', JSON.stringify(saved.roundTrip));

    // Exported again: the module keeps the toolset's waypoint, the chest where the toolset put it, and the tag kept as mine.
    // (the first export's report is still shown: cleared, so the wait below is for this one's)
    await ed.eval(() => {
        const h = document.querySelector('#reportBody h3');
        if (h) h.textContent = '';
    });
    await ed.clickElement('#btnExport');
    await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
    await ed.clickElement('#exportGo');
    await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
        timeout: 30 * 60 * 1000,
        every: 2000,
        what: 'the second export',
    });
    const again = mkdtempSync(join(tmpdir(), 'rt-again-'));
    execFileSync('nwn_erf', ['-x', '-f', mod], { cwd: again });
    const read = f => {
        execFileSync('nwn_gff', ['-i', join(again, f), '-o', join(again, `${f}.json`)]);
        return JSON.parse(readFileSync(join(again, `${f}.json`), 'utf8'));
    };
    const git2 = read(readdirSync(again).find(f => f.endsWith('.git')));
    const are2 = read(readdirSync(again).find(f => f.endsWith('.are')));
    const wps = (git2.WaypointList?.value ?? []).map(w => w.Tag.value);
    const chest2 = git2['Placeable List'].value.find(p => p.Tag?.value === 'RT_CHEST');
    assert.ok(wps.includes('RT_WP'), `the toolset's waypoint stays: ${wps}`);
    assert.equal(Math.round(chest2.X.value), 28);
    const object2 = git2['Placeable List'].value.find(p => p.Tag?.value === 'RT_TOOLCHEST');
    assert.ok(object2, 'the toolset’s tag stays');
    assert.equal(git2['Placeable List'].value.filter(p => /_p5$/.test(p.Tag?.value ?? '')).length, 0, 'not made again under ours');
    assert.deepEqual([object2.OnUsed?.value, object2.KeyName?.value], ['rt_used', 'rt_key'], 'its script and key stay');
    assert.deepEqual([Math.round(object2.X.value), Math.round(object2.Y.value), object2.Bearing.value], [18, 30, 1], 'not put back');
    assert.equal(Math.round(chest2.Y.value), 20);
    assert.equal(are2.Tag.value, 'EditorTag');
    console.log(
        `second export: ok (waypoints ${wps}, chest at ${chest2.X.value},${chest2.Y.value}, object at ${object2.X.value},${object2.Y.value} turned ${object2.Bearing.value}, tag ${are2.Tag.value})`,
    );
} catch (err) {
    await ed.screenshot(join(out, 'rt-failed.png')).catch(() => {});
    console.error(`engine log: ${ed.engine?.log}`);
    throw err;
} finally {
    await ed.close();
}

// A workspace that never had the area (another computer, a team server): the module's own copy opens, with the toolset's work.
const fresh = await openEditor();
try {
    await fresh.newArea('scratch', { tiles: 4 });
    await fresh.clickElement('#btnOpen');
    await fresh.clickElement('#btnImport');
    await fresh.waitFor(() => document.getElementById('importDialog')?.open, { what: 'the Import dialog' });
    await fresh.page.setInputFiles('#importFile', join(out, 'glade-from-toolset.mod'));
    await fresh.waitFor(() => /is chosen/.test(document.getElementById('importStatus')?.textContent ?? ''), {
        what: 'the uploaded module',
        timeout: 60000,
    });
    await fresh.setInput('#importName', 'other');
    await fresh.clickElement('#importGo');
    await fresh.waitFor(() => document.getElementById('roundTripDialog')?.open, { what: 'the note', timeout: 120000 });
    await fresh.screenshot(join(out, 'rt-5-new-workspace-note.png'));
    const a = await fresh.area();
    assert.equal(a.name, 'glade', 'under its own name, free here');
    assert.equal(a.curves?.length, 2, 'the editable area, not baked tiles');
    assert.equal(a.settings.tag, 'ToolsetTag');
    assert.equal(a.things[0].x, 28);
    assert.equal(a.roundTrip.clashes.length, 0, 'nothing changed here since the export');
    await fresh.eval(() => document.querySelector('#roundTripDialog button[value=ok]').click());
    await fresh.saved();
    await fresh.tool('things');
    await fresh.frameAll({ top: true });
    await fresh.screenshot(join(out, 'rt-6-new-workspace-area.png'));
    console.log('new workspace: ok', JSON.stringify(a.roundTrip));
} catch (err) {
    await fresh.screenshot(join(out, 'rt-failed-new.png')).catch(() => {});
    console.error(`engine log: ${fresh.engine?.log}`);
    throw err;
} finally {
    await fresh.close();
}
