// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What Export and Check paths send (export.js): the area's name and simple settings in the query string, its heights, paint and
// lists in the body.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const { Area } = await import('../js/area.js');
const { initExport, sendArea } = await import('../js/export.js');

let open = null;
let asked = 0;
initExport({
    area: () => {
        asked++;
        return open;
    },
    readOnly: () => false,
    view: { setMarkers() {} },
});

beforeEach(() => {
    engine.reset();
    asked = 0;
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
    for (const key of ['objects', 'things', 'settings']) assert.ok(key in json, key);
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

test('an exported editor header carries explicit group membership, without rewriting door links', async () => {
    const a = Area.create('gp', 3, 'flat');
    a.objects = [{ id: 1, model: 'house', x: 10, y: 10, bearing: 0 }];
    a.things = [{ id: 2, kind: 'door', x: 11, y: 10, fields: { LinkedTo: 'inside', LinkedToFlags: 2 } }];
    a.groups = [{ id: 'house', name: 'House', members: ['object:1', 'thing:2'] }];
    a.paintCurves = [
        { id: 'road-fixture' },
        {
            id: 'yard',
            version: 'v2',
            fill: true,
            texture: 'cobble',
            radius: 1,
            strength: 1,
            anchors: [
                { x: 1, y: 2, incoming: { x: 0, y: 0 } },
                { x: 3, y: 2 },
                { x: 3, y: 4 },
            ],
            runs: [
                [1, 3, 0],
                [5, 1, -1],
            ],
        },
    ];
    a.nextObjectId = 12;
    a.nextThingId = 20;
    a.things[0].label = 'Exterior door';
    a.palette.push('cobble');
    a.blend[0] = (100 << 8) | 1;
    open = a;
    await sendArea('export');
    const [sent] = engine.exports;
    const band = a.band;
    assert.equal(sent.query.get('halo'), String(band.n));
    const at = band.heights.byteLength + band.materials.byteLength;
    assert.deepEqual(new Float32Array(sent.body.slice(0, band.heights.byteLength).buffer), band.heights);
    assert.deepEqual(sent.body.slice(band.heights.byteLength, at), band.materials);
    const extra = JSON.parse(new TextDecoder().decode(sent.body.slice(at)));
    // The blend bytes are encoded within JSON, not inserted before it.
    assert.deepEqual(new Uint16Array(Uint8Array.from(Buffer.from(extra.blend, 'base64')).buffer), band.blend);
    assert.deepEqual(extra.groups, a.groups);
    assert.deepEqual(extra.paintCurves, a.paintCurves);
    assert.deepEqual(extra.editorThings, a.things);
    assert.equal(extra.nextObjectId, 12);
    assert.equal(extra.nextThingId, 20);
    assert.deepEqual(extra.things[0].fields, a.things[0].fields);
    // Same header shape used by the server when reopening the last export.
    const reopened = Area.fromJSON({ ...a.toJSON(), groups: extra.groups, paintCurves: extra.paintCurves });
    assert.deepEqual(reopened.groups, a.groups);
    assert.deepEqual(reopened.paintCurves, a.paintCurves);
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
