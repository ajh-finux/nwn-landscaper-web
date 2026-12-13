// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// import_model against a fake engine that answers as the engine's GLB import route does: a read answers the preview and the
// colour groups; the second call makes the area, joins it, keeps the model's pictures and draws the features file's roads,
// lakes, river, waterfall, tree patch and building pin with the editor's own commands.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { engineAt } = await import('../engine.js');
const { makeServer } = await import('../serve.js');
const { callTool } = await import('../tools.js');
const { fakeEngine } = await import('./fakeengine.js');

let engine, ctx, dir;

const call = async (name, args) => {
    const r = await callTool(ctx, name, args);
    return { ...JSON.parse(r.content[0].text), images: r.content.filter(c => c.type === 'image'), isError: !!r.isError };
};

before(async () => {
    engine = await fakeEngine(Area.create('glb', 8, 'flat', 5));
    engine.e.features = JSON.parse(readFileSync(new URL('../../tests/fixtures/glb-features.json', import.meta.url), 'utf8'));
    ctx = makeServer(engineAt(engine.url), { name: 'Claude' }).ctx;
    dir = mkdtempSync(join(tmpdir(), 'glb-'));
    writeFileSync(join(dir, 'land.glb'), Buffer.from('glTF fake model bytes'));
});

after(async () => {
    await ctx.p.leave();
    await engine.close();
    rmSync(dir, { recursive: true, force: true });
});

test('import_model reads a model: its groups and two pictures, nothing made yet', async () => {
    const r = await call('import_model', { path: join(dir, 'land.glb'), tiles: 8, smooth: 'medium' });
    assert.equal(r.isError, false, r.error);
    assert.equal(r.job, 'j1');
    assert.deepEqual(
        r.groups.map(g => [g.id, g.role, g.suggested]),
        [
            [0, 'grass', 'grassMedium'],
            [1, 'road', 'dirt'],
            [2, 'water', 'dirt'],
        ],
    );
    assert.equal(r.images.length, 2);
    assert.deepEqual(engine.e.uploads, [{ query: '?tiles=8&exaggerate=1&smooth=medium', bytes: 21 }]);
    assert.equal(engine.e.confirmed, null);
    assert.match((await call('import_model', { path: join(dir, 'land.glb'), job: 'j1' })).error, /give `path`/);
});

test('import_model makes the area and draws its features as edits, saying what it refused', async () => {
    const r = await call('import_model', {
        job: 'j1',
        name: 'glb',
        textures: { 0: 'grassMedium' },
        roles: { 2: 'water' },
        draw: { buildings: true },
    });
    assert.equal(r.isError, false, r.error);
    assert.deepEqual(engine.e.confirmed, {
        name: 'glb',
        textures: { 0: 'grassMedium', 1: 'dirt', 2: 'dirt' },
        roles: { 0: 'grass', 1: 'road', 2: 'water' },
        features: { roads: true, water: true, trees: true, buildings: true, boulders: true },
    });
    assert.equal(r.area, 'glb');
    assert.equal(r.references, 2);
    assert.equal(engine.e.pictures.length, 2);
    assert.deepEqual(r.trees, ['plc_oak']);
    assert.equal(r.drawn.lake, 1);
    assert.equal(r.drawn.river, 1);
    assert.equal(r.drawn.road, 1);
    assert.equal(r.drawn.building, 1);
    assert.ok(r.refused.includes('road 2: it is shorter than 2 m'));
    assert.match(r.report, /^Drew /);
    const a = ctx.p.area;
    assert.equal(a.curves.filter(c => c.featureKind === 'road').length, 1);
    assert.equal(a.curves.find(c => c.featureKind === 'road').texture, 'dirt', 'the road group’s texture paints the roads');
    assert.ok(a.things.some(t => t.kind === 'waypoint' && t.fields?.MapNote?.startsWith('Building 1')));
    assert.deepEqual(
        a.underlays.map(u => [u.name, !!u.look]),
        [
            ['Model from above', false],
            ['Model from the south', true],
        ],
    );
});
