// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { Band } = await import('../js/band.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { initLegacyPurge } = await import('../js/legacy-purge-ui.js');
const { assertLegacyPurgeAccess } = await import('../js/legacy-purge.js');

const source = { area: 'fixture', available: true, kind: 'surface', tiles: 3, tilesY: 3, keys: ['0000', '0000_0', '0000_1', '0000_2'] };
const object = (id, model, extra = {}) => ({ id, model, x: 5, y: 5, z: 0, bearing: 0, scale: 1, solid: true, baked: true, ...extra });
const snapshot = a => structuredClone(a.toJSON());

function fixture() {
    const a = new Area('fixture', 3);
    a.palette = ['@import:fixture', 'grassMedium', 'cobble', '@import:other'];
    a.materials.set([0, 2, 0, 3, 2, 1]);
    a.heights[8] = 2;
    a.paintCurves = [
        {
            id: 'road',
            version: 'v1',
            texture: 'cobble',
            radius: 1,
            strength: 1,
            anchors: [
                { x: 2, y: 2 },
                { x: 3, y: 3 },
            ],
            runs: [
                [1, 1, 0, 2],
                [2, 1, 0, 0],
                [4, 1, -1, 2],
            ],
        },
    ];
    a.objects = [
        object(1, '@import:fixture:0000'),
        object(2, '@import:fixture:0000_0'),
        object(3, '@import:fixture:0000_1', { baked: false, appearance: 7 }),
        object(4, '@import:fixture:0000_2', { origin: 'unknown' }),
        object(10, '@import:fixture:0000'),
        object(11, '@import:other:0000'),
        object(12, 'building', { appearance: 5, baked: false }),
    ];
    a.nextObjectId = 13;
    a.things = [
        { id: 1, kind: 'waypoint', tag: 'return', x: 1, y: 1 },
        { id: 2, kind: 'door', tag: 'door', fields: { LinkedTo: 'return', LinkedToFlags: 2 } },
    ];
    a.nextThingId = 3;
    a.groups = [{ id: 'g', name: 'building', members: ['object:2', 'thing:1'] }];
    a.originals = { removed: [], moved: { 'Door List:1': { x: 3, y: 4 } }, edited: {} };
    a.settings = { name: 'Surface', tag: 'fixture' };
    a.water = [{ i: 5, j: 5, level: 1, bounds: [0, 0, 10, 10], id: 1 }];
    a.floodWater();
    a.entrances = [{ id: 1, x: 4, y: 4, target: 'inside', dir: 0, width: 4, depth: 3, floor: 0 }];
    a.entranceNextId = 2;
    // A reopened surface always has a band. Give the fixture a retained,
    // explicitly shaped exterior so its before/after JSON is comparable.
    a.band = Band.fill(a);
    a.band.heights[0] = 4;
    a.floodWater();
    return a;
}

const preview = (ground, scenery) => ({
    type: 'brush',
    tool: 'paint',
    revision: 0,
    legacyPurge: { action: 'preview', ground, scenery, grass: 'grassMedium' },
});
const apply = (command, result) => ({
    ...command,
    legacyPurge: { ...command.legacyPurge, action: 'apply', base: result.legacyPurge.base },
});

for (const [ground, scenery] of [
    [true, false],
    [false, true],
    [true, true],
]) {
    test('atomic scope, guest, undo/redo, reopen: ' + ground + '/' + scenery, () => {
        const a = fixture(),
            doc = new CanvasDocument(a),
            before = snapshot(a);
        const wet = a.waterLevel.slice(),
            materialBuffer = a.materials;
        const bandExterior = () => {
            const b = a.band;
            return [...b.heights.keys()]
                .filter(k => !b.inArea(k % b.nx, Math.floor(k / b.nx), a))
                .map(k => [b.heights[k], b.materials[k], b.blend[k]]);
        };
        const exterior = bandExterior();
        const guest = new CanvasDocument(Area.fromJSON(structuredClone(before)));
        const command = preview(ground, scenery);
        const plan = doc.apply(command, source);
        assert.equal(plan.changed, false);
        assert.deepEqual(snapshot(a), before);
        assert.equal(a.undoStack.length, 0);
        assert.equal(plan.legacyPurge.removed.length, scenery ? 1 : 0);
        assert.equal(plan.legacyPurge.ambiguous.length, scenery ? 5 : 0);
        const result = doc.apply(apply(command, plan), source);
        assert.equal(result.changed, true);
        assert.equal(a.undoStack.length, 1);
        const after = snapshot(a);
        for (const k of Object.keys(before)) {
            if (!['materials', 'palette', 'paintCurves', 'objects'].includes(k)) assert.deepEqual(after[k], before[k], k);
        }
        assert.deepEqual(a.waterLevel, wet);
        assert.deepEqual(bandExterior(), exterior);
        assert.equal(a.materials, materialBuffer, 'preserve the renderer-owned DataTexture buffer');
        assert.deepEqual([...a.materials.slice(0, 6)], ground ? [1, 2, 0, 3, 2, 1] : [0, 2, 0, 3, 2, 1]);
        assert.deepEqual(
            a.objects.map(o => o.id),
            scenery ? [2, 3, 4, 10, 11, 12] : [1, 2, 3, 4, 10, 11, 12],
        );
        assert.deepEqual(a.paintCurves[0].anchors, before.paintCurves[0].anchors);
        assert.deepEqual(
            a.paintCurves[0].runs,
            ground
                ? [
                      [1, 1, 1, 2],
                      [2, 1, 1, 0],
                      [4, 1, -1, 2],
                  ]
                : before.paintCurves[0].runs,
        );
        guest.patch(result.patch);
        assert.deepEqual(snapshot(guest.area), after);
        guest.patch(doc.apply({ type: 'undo' }).patch);
        assert.deepEqual(snapshot(a), before);
        assert.deepEqual(bandExterior(), exterior);
        assert.deepEqual(snapshot(guest.area), before);
        guest.patch(doc.apply({ type: 'redo' }).patch);
        assert.deepEqual(snapshot(a), after);
        assert.deepEqual(snapshot(guest.area), after);
        assert.deepEqual(snapshot(Area.fromJSON(JSON.parse(JSON.stringify(after)))), after);
        assert.throws(() => doc.apply(apply(command, plan), source), /stale/);
        assert.deepEqual(snapshot(a), after);
        assert.equal(a.undoStack.length, 1);
        if (ground) {
            const road = a.paintCurves[0];
            doc.apply({ type: 'brush', tool: 'paint', curve: { action: 'delete', id: road.id, base: road.version, version: 'deleted' } });
            assert.deepEqual([...a.materials.slice(0, 6)], [1, 1, 1, 3, 2, 1]);
        }
    });
}

test('unknown provenance, legacy counter ambiguity and invalid scopes never mutate', () => {
    const a = fixture(),
        doc = new CanvasDocument(a),
        before = snapshot(a);
    const c = preview(true, true);
    const unknown = { area: a.name, available: false, note: 'missing' };
    const plan = doc.apply(c, unknown);
    assert.equal(plan.legacyPurge.removed.length, 0);
    assert.equal(plan.legacyPurge.groundSamples, 0);
    assert.equal(doc.apply(apply(c, plan), unknown).changed, false);
    assert.throws(() => doc.apply(c, { ...source, kind: 'interior' }), /outdoor/);
    assert.throws(() => doc.apply({ ...c, legacyPurge: { ...c.legacyPurge, grass: '@import:other' } }, source), /Invalid/);
    assert.throws(() => doc.apply({ ...c, legacyPurge: { ...c.legacyPurge, ground: false, scenery: false } }, source), /Invalid/);
    assert.deepEqual(snapshot(a), before);
    assert.equal(a.undoStack.length, 0);
    a.kind = 'underground';
    assert.throws(() => doc.apply(c, source), /outdoor/);
    a.kind = 'surface';
    a.nextObjectId = 4;
    assert.equal(doc.apply(preview(false, true), source).legacyPurge.removed.length, 0);
    a.nextObjectId = 13;
    const alternate = { ...source, keys: null };
    assert.equal(doc.apply(preview(false, true), alternate).legacyPurge.removed.length, 0);
    assert.deepEqual(snapshot(a), before);
});

test('new grass palette and crossing curve underlays remain correct through repeated road deletion', () => {
    const a = fixture(),
        doc = new CanvasDocument(a);
    a.paintCurves.push({
        ...a.paintCurves[0],
        id: 'cross',
        version: 'v2',
        texture: '@import:other',
        runs: [
            [1, 1, 0, 3],
            [3, 1, 1, 3],
        ],
    });
    a.materials[1] = 3;
    const command = preview(true, false);
    command.legacyPurge.grass = 'grassBright';
    const plan = doc.apply(command, source);
    doc.apply(apply(command, plan), source);
    const index = a.palette.indexOf('grassBright');
    assert.equal(index, 4);
    assert.equal(a.materials[1], 3);
    assert.equal(a.paintCurves[0].runs[0][2], index);
    assert.equal(a.paintCurves[1].runs[0][2], index);
    for (const id of ['road', 'cross']) {
        const road = a.paintCurves.find(x => x.id === id);
        doc.apply({ type: 'brush', tool: 'paint', curve: { action: 'delete', id, base: road.version, version: 'deleted' } });
    }
    assert.equal(a.materials[1], index);
    assert.equal(a.materials[2], index);
    assert.equal(a.materials[3], 1);
    const clean = doc.apply(command, source);
    assert.equal(clean.legacyPurge.groundSamples, 0);
    const count = a.undoStack.length;
    assert.equal(doc.apply(apply(command, clean), source).changed, false);
    assert.equal(a.undoStack.length, count);
});

test('full palette, changed source and corrupt runs reject before mutation', () => {
    const a = fixture(),
        doc = new CanvasDocument(a);
    const c = preview(true, true),
        p = doc.apply(c, source);
    const before = snapshot(a);
    assert.throws(() => doc.apply(apply(c, p), { ...source, sourceRevision: 'new' }), /stale/);
    assert.deepEqual(snapshot(a), before);
    a.palette = [...a.palette, ...Array.from({ length: 251 }, (_, i) => 'extra' + i)];
    const newGrass = preview(true, false);
    newGrass.legacyPurge.grass = 'grassBright';
    const full = snapshot(a);
    assert.throws(() => doc.apply(newGrass, source), /palette/);
    assert.deepEqual(snapshot(a), full);
    a.paintCurves[0].runs = [[-1, 1, 0, 2]];
    const invalid = snapshot(a);
    assert.throws(() => doc.apply(c, source), /footprint|run/);
    assert.deepEqual(snapshot(a), invalid);
    assert.equal(a.undoStack.length, 0);
});

test('editor requires explicit preview and Apply; guard failure and scope changes cannot submit an edit', async () => {
    const a = fixture(),
        doc = new CanvasDocument(a);
    const $ = id => document.getElementById(id);
    let locked = false,
        revision = 0,
        calls = [];
    initLegacyPurge(
        { area: () => a, library: { catalog: [{ id: 'grassMedium', name: 'Grass', category: 'Grass' }] } },
        {
            guard() {
                if (locked) throw new Error('pending preview');
            },
            revision: () => revision,
            session: () => 'local',
            async submit(c, op) {
                calls.push({ c, op });
                const result = doc.apply(c, source);
                if (result.changed) revision++;
                return { result };
            },
        },
    );
    $('btnLegacyPurge').onclick();
    $('legacyPurgeGrass').value = 'grassMedium';
    $('legacyPurgeGround').checked = true;
    assert.equal($('legacyPurgeApply').disabled, true);
    await $('legacyPurgePreview').onclick();
    assert.equal($('legacyPurgeApply').disabled, false);
    assert.equal(calls[0].c.legacyPurge.action, 'preview');
    assert.equal(a.undoStack.length, 0);
    locked = true;
    await $('legacyPurgeApply').onclick();
    assert.equal(calls.length, 1);
    locked = false;
    $('legacyPurgeScenery').checked = true;
    $('legacyPurgeScenery').onchange();
    assert.equal($('legacyPurgeApply').disabled, true);
    await $('legacyPurgeApply').onclick();
    assert.equal(calls.length, 1);
    await $('legacyPurgePreview').onclick();
    await $('legacyPurgeApply').onclick();
    assert.equal(calls.at(-1).c.legacyPurge.action, 'apply');
    assert.equal(a.undoStack.length, 1);
});

test('oversized acknowledgement is reported in dry-run and refused before the undo boundary', () => {
    const a = fixture(),
        doc = new CanvasDocument(a);
    a.settings.comments = 'x'.repeat(4 * 1024 * 1024);
    const before = snapshot(a),
        c = preview(true, true);
    const p = doc.apply(c, source);
    assert.equal(p.changed, false);
    assert.equal(typeof p.legacyPurge.blocked, 'string');
    assert.throws(() => doc.apply(apply(c, p), source), /acknowledgement limit/);
    assert.deepEqual(snapshot(a), before);
    assert.equal(a.undoStack.length, 0);
});

test('host and local access guard rejects read-only, disconnected, pending, stale and non-grass scopes', () => {
    const state = {
        readOnly: false,
        disconnected: false,
        pending: false,
        revision: 0,
        catalogue: [
            { id: 'grassMedium', category: 'Grass' },
            { id: 'cobble', category: 'Stone' },
        ],
    };
    const c = preview(true, true);
    assertLegacyPurgeAccess(state, c);
    for (const [field, value, message] of [
        ['readOnly', true, /read-only/],
        ['disconnected', true, /disconnected/],
        ['pending', true, /pending/],
        ['revision', 1, /revision/],
    ])
        assert.throws(() => assertLegacyPurgeAccess({ ...state, [field]: value }, c), message);
    assert.throws(() => assertLegacyPurgeAccess(state, { ...c, legacyPurge: { ...c.legacyPurge, grass: 'cobble' } }), /grass/);
});
