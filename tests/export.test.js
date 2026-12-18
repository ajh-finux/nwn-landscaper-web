// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What Export and Check paths send (export.js): the area's name and simple settings in the query string, its heights, paint and
// lists in the body.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { engine, stub } from './browser.js';

stub('exportdialog.js');
const { Area } = await import('../js/area.js');
const { areaRequest, initExport, liveCheckArea, sendArea } = await import('../js/export.js');
const { dialog } = await import('./stubs/exportdialog.js');
const { settingsOf } = await import('../js/exportsettings.js');

let open = null;
let asked = 0;
let saves = 0;
initExport({
    area: () => {
        asked++;
        return open;
    },
    readOnly: () => false,
    view: { setMarkers() {} },
    saveSoon: () => saves++,
});

beforeEach(() => {
    engine.reset();
    asked = 0;
    saves = 0;
    dialog.opened.length = 0;
    dialog.answers.length = 0;
});

test('an export sends its lists in the body, and only its name and simple settings in the query string', async () => {
    const a = Area.create('ex', 3, 'flat');
    a.entrances.push({ id: 1, x: 10, y: 10, dir: 0, width: 4, depth: 4, floor: 0 });
    a.atmosphere.preset = 'golden';
    open = a;
    asked = 0;
    await sendArea('export');
    assert.equal(asked, 1, 'the area is read once');
    const [sent] = engine.exports;
    assert.equal(sent.path, '/api/export');
    assert.deepEqual([...sent.query.keys()].sort(), ['halo', 'module', 'name', 'shadow', 'tiles', 'tilesY']);
    assert.equal(sent.query.get('name'), 'ex');
    // The band's heights (the area's in their middle), then its paint, then the JSON.
    const b = a.band;
    assert.equal(sent.query.get('halo'), String(b.n));
    const at = b.heights.byteLength + b.materials.byteLength;
    const heights = new Float32Array(sent.body.slice(0, b.heights.byteLength).buffer);
    assert.deepEqual(heights, b.heights);
    assert.equal(heights[b.n * b.nx + b.n], a.heights[0]);
    assert.deepEqual(sent.body.slice(b.heights.byteLength, at), b.materials);
    const json = JSON.parse(new TextDecoder().decode(sent.body.slice(at)));
    assert.deepEqual(json.palette, a.palette);
    assert.deepEqual(json.water, a.water);
    assert.deepEqual(json.entrances, a.entrances);
    assert.equal(json.atmosphere.preset, 'golden');
    assert.equal('export' in json, false, 'never chosen: none sent, and the engine takes the defaults');
    for (const key of ['objects', 'things', 'settings']) assert.ok(key in json, key);
    assert.equal('bridges' in json, false, 'none drawn: none sent');
    // Bridges drawn go as saved, for the engine to build and stack.
    a.bridges.push({ id: 1, from: [5, 15], to: [25, 15], width: 4, deck: 2, style: 'arch', rails: true });
    const { body } = areaRequest();
    assert.deepEqual(JSON.parse(new TextDecoder().decode(body.slice(at))).bridges, a.bridges);
});

test("a cave's kind and roof go in the query string", async () => {
    const a = Area.create('cv', 3, 'flat');
    a.kind = 'underground';
    a.roof = 6;
    open = a;
    await sendArea('check');
    const [sent] = engine.exports;
    assert.equal(sent.path, '/api/check');
    assert.equal(sent.query.get('kind'), 'underground');
    assert.equal(sent.query.get('roof'), '6');
    assert.equal(sent.query.has('entrances'), false);
});

test('the Live check asks the engine again only when what it sends has changed', async () => {
    const a = Area.create('lc', 3, 'flat');
    open = a;
    await liveCheckArea();
    // An edit the check doesn't read (an underlay picture): the same request, answered from the last.
    a.underlays.push({ id: 1, order: 0, x: 0, y: 0, w: 10, h: 10, angle: 0, opacity: 0.5, shown: true });
    await liveCheckArea();
    assert.equal(engine.exports.length, 1);
    a.heights[0] += 1;
    await liveCheckArea();
    assert.equal(engine.exports.length, 2, 'a height changed: checked again');
    // Another area of the same request is checked on its own.
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a)));
    open = b;
    await liveCheckArea();
    assert.equal(engine.exports.length, 3);
    // An explicit Check paths always asks.
    await sendArea('check');
    assert.equal(engine.exports.length, 4);
});

/** Clicks Export and waits for it to finish (the button is enabled again). */
async function clickExport() {
    const btn = document.getElementById('btnExport');
    btn.disabled = false;
    await btn.onclick();
}

test('Export runs as a job and follows its progress until the report comes', async () => {
    open = Area.create('ex', 3, 'flat');
    const result = { name: 'ex', routes: { ok: 3, total: 3, long: 0 }, warnings: [] };
    let polls = 0;
    engine.routes.set('POST /api/export/job', () => [{ job: 1, running: true, progress: { step: 'preparing', done: 0, total: 0 } }, 202]);
    engine.routes.set('GET /api/export/job', () => {
        polls++;
        return polls < 2
            ? [{ job: 1, running: true, progress: { step: 'tiles', done: 4, total: 9, cached: 2, elapsed: 3, estimate: 10, left: 7 } }]
            : [{ job: 1, running: false, progress: { step: 'done', done: 9, total: 9, left: 0 }, result }];
    });
    await clickExport();
    assert.equal(polls, 2, 'asked until it ended');
    assert.equal(engine.exports.length, 0, 'not the blocking route');
    assert.ok(
        engine.log.some(l => l.startsWith('POST /api/export/job?name=ex&')),
        engine.log.join('\n'),
    );
    assert.equal(document.getElementById('report').hidden, false);
});

test('Export falls back to the blocking route on an engine without jobs', async () => {
    open = Area.create('ex', 3, 'flat');
    await clickExport();
    assert.equal(engine.exports.length, 1);
    assert.equal(engine.exports[0].path, '/api/export');
});

test('a cancelled export says so, not that it failed', async () => {
    open = Area.create('ex', 3, 'flat');
    engine.routes.set('POST /api/export/job', () => [{ job: 2, running: true, progress: { step: 'tiles', done: 1, total: 9 } }, 202]);
    engine.routes.set('GET /api/export/job', () => [
        { job: 2, running: false, cancelled: true, error: 'the export was cancelled', progress: { step: 'failed' } },
    ]);
    await clickExport();
    const body = document.getElementById('reportBody');
    assert.match(JSON.stringify(body.children.map(c => c.textContent)), /Export cancelled/);
});

test('Export asks for the settings first: closing the dialog exports nothing', async () => {
    open = Area.create('ex', 3, 'flat');
    dialog.answers.push(null);
    await clickExport();
    assert.deepEqual(dialog.opened, [open]);
    assert.equal(engine.exports.length, 0);
    assert.equal(engine.log.length, 0, engine.log.join('\n'));
    assert.equal(open.export, null, 'nothing saved');
});

test('an area loaded again while the dialog is open (a live session resyncing) is the one exported, with the settings chosen', async () => {
    const was = Area.create('ex', 3, 'flat'),
        again = Area.fromJSON(JSON.parse(JSON.stringify(was.toJSON())));
    open = was;
    const s = { ...settingsOf(was), picture: 512 };
    // (answered once the area was replaced, as a resync does while the dialog waits)
    dialog.answers.push({
        // biome-ignore lint/suspicious/noThenProperty: a thenable stands for the dialog the builder answers later
        then(done) {
            open = again;
            done(s);
        },
    });
    await clickExport();
    assert.equal(engine.exports.length, 1, 'exported');
    assert.deepEqual(again.export, s, 'the settings kept by the area open');
    assert.ok(again.lastExport, 'and measured there');
});

test('another area opened while the dialog is open is not exported, and the status line says why', async () => {
    open = Area.create('ex', 3, 'flat');
    const other = Area.create('other', 3, 'flat');
    dialog.answers.push({
        // biome-ignore lint/suspicious/noThenProperty: a thenable stands for the dialog the builder answers later
        then(done) {
            open = other;
            done(settingsOf(other));
        },
    });
    await clickExport();
    assert.equal(engine.exports.length, 0);
    assert.equal(engine.log.length, 0, engine.log.join('\n'));
    assert.equal(document.getElementById('statusMsg').textContent, 'Export not started: ex is no longer open.');
});

test('the settings chosen are saved with the area and sent, and the export measured for next time', async () => {
    open = Area.create('ex', 3, 'flat');
    open.atmosphere.ground = 'blended';
    const s = {
        ground: 'baked',
        download: 'smaller',
        edge: 'none',
        tiles: 'keep',
        picture: 1024,
        trees: 'baked',
        deep_water: 'walkable',
        deep_water_surface: 24,
        fall_sounds: true,
        ceiling: true,
        ceiling_relief: 1.5,
        ceiling_textures: ['rockCave'],
    };
    dialog.answers.push(s);
    engine.routes.set('POST /api/export/job', () => [
        {
            job: 3,
            running: false,
            progress: { step: 'done' },
            result: { name: 'ex', routes: { ok: 1, total: 1 }, warnings: [], ground: { hak_bytes: 4321 }, seconds: 7.5 },
        },
        202,
    ]);
    await clickExport();
    assert.deepEqual(open.export, s);
    assert.equal(open.atmosphere.ground, undefined, "the old field gives way to the dialog's");
    const sent = engine.log.find(l => l.startsWith('POST /api/export/job'));
    assert.ok(sent, engine.log.join('\n'));
    const { body } = areaRequest();
    // (the JSON after the grids: read as bytes, the grids can't hold this text)
    assert.match(
        new TextDecoder('latin1').decode(body),
        /"export":\{"ground":"baked","download":"smaller","edge":"none","tiles":"keep","picture":1024,"trees":"baked","deep_water":"walkable","deep_water_surface":24,"fall_sounds":true,"ceiling":true,"ceiling_relief":1.5,"ceiling_textures":\["rockCave"\]\}/,
    );
    assert.deepEqual(open.lastExport, { hakBytes: 4321, seconds: 7.5, settings: s });
    assert.ok(saves >= 2, 'saved when chosen and when measured');
    // Exporting again the same way changes nothing to save before it starts.
    dialog.answers.push({ ...s });
    saves = 0;
    await clickExport();
    assert.equal(saves, 1, 'only the new measure');
});

test('after an export the Live check asks the engine again, the same request or not', async () => {
    const s = {
        ground: 'baked',
        download: 'standard',
        edge: 'built',
        tiles: 'keep',
        picture: 512,
        trees: 'baked',
        deep_water: 'blocked',
        deep_water_surface: 17,
        fall_sounds: true,
        ceiling: true,
        ceiling_relief: 2,
        ceiling_textures: [],
    };
    open = Area.create('lx', 3, 'flat');
    open.export = { ...s };
    await liveCheckArea();
    dialog.answers.push({ ...s });
    engine.routes.set('POST /api/export/job', () => [
        { job: 4, running: false, progress: { step: 'done' }, result: { name: 'lx', routes: { ok: 1, total: 1 }, warnings: [] } },
        202,
    ]);
    await clickExport();
    assert.deepEqual(open.export, s, 'the request is the same');
    const checks = () => engine.log.filter(l => l.startsWith('POST /api/check')).length;
    assert.equal(checks(), 1);
    await liveCheckArea();
    assert.equal(checks(), 2);
});

test("an import's band goes only once someone shaped it or placed something on it, and stays unsent through a save", async () => {
    const a = Area.create('imp', 3, 'flat');
    a.palette[0] = '@import:imp';
    a.shadow = null;
    open = a;
    // As it came: the area alone, as the import recorded its edge tiles (the engine's keep.rs), and no shadow strength.
    const { query, body } = areaRequest();
    let q = new URLSearchParams(query);
    assert.equal(q.get('halo'), null);
    assert.equal(q.get('shadow'), null);
    assert.equal(new Float32Array(body.slice(0, a.heights.byteLength).buffer)[0], a.heights[0]);
    // An edge sample changed since the fill: still unsent; saved and opened again, still its fill, still unsent.
    a.heights[0] += 1;
    open = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.ok(open.band.first?.from === null, 'read back as its fill');
    assert.equal(new URLSearchParams(areaRequest().query).get('halo'), null);
    // Something standing on the band: it goes.
    open.objects.push({ id: 1, model: 'tree', x: -5, y: 10, z: 0, baked: true });
    assert.equal(new URLSearchParams(areaRequest().query).get('halo'), String(open.band.n));
    open.objects.pop();
    // Its ground shaped: it goes, and so through a save.
    open.band.heights[0] += 2;
    assert.equal(new URLSearchParams(areaRequest().query).get('halo'), String(open.band.n));
    open = Area.fromJSON(JSON.parse(JSON.stringify(open.toJSON())));
    q = new URLSearchParams(areaRequest().query);
    assert.equal(q.get('halo'), String(open.band.n));
    // Not an import: its untouched band goes, as before.
    open = Area.create('own', 3, 'flat');
    assert.equal(new URLSearchParams(areaRequest().query).get('halo'), String(open.band.n));
});
