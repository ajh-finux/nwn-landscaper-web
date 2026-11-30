// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { engine, clearStorage } from './browser.js';

const { Area } = await import('../js/area.js');
const { shared } = await import('../js/canvas-state.js');
const { mapFile } = await import('../js/canvas-files.js');
const save = await import('../js/save.js');

let current;
const ctx = { area: () => current, readOnly: () => shared.active, me: () => ({ user: 'local', team: false }) };
save.initSave(ctx);

const catalog = { workspace: 'local', revision: 'test-revision' };
const command = { type: 'file', action: 'open', name: 'mine', catalog };
let targetReads;

beforeEach(async () => {
    engine.reset();
    clearStorage();
    await save.loadCopies();
    Object.assign(shared, { active: false, host: false, connected: false, token: '' });
    current = Area.create('town', 3, 'flat');
    const mine = Area.create('mine', 3, 'flat');
    await save.saveNew(current, false);
    await save.saveNew(mine, false);
    targetReads = 0;
    engine.routes.set('GET /api/catalog-area', (url, opts) => {
        targetReads++;
        assert.deepEqual(Object.fromEntries(url.searchParams), { name: 'mine', ...catalog });
        assert.equal(opts.cache, 'no-store');
        return [JSON.parse(engine.areas.get('mine')), 200];
    });
});

afterEach(async () => {
    await save.flushSave();
    Object.assign(shared, { active: false, host: false, connected: false, token: '' });
});

const host = () => Object.assign(shared, { active: true, host: true, connected: true, token: 'host' });

test('catalog open uses the save queue and reads the exact selected revision without changing either map', async () => {
    current.atmosphere.preset = 'golden';
    save.saveSoon();
    const before = JSON.stringify(current.toJSON());
    const target = engine.areas.get('mine');
    const opened = await save.loadArea('mine', false, catalog);
    assert.equal(JSON.stringify(current.toJSON()), before);
    assert.equal(engine.areas.get('town'), before);
    assert.equal(JSON.stringify(opened.toJSON()), target);
    assert.equal(engine.areas.get('mine'), target);
    assert.equal(targetReads, 1);
    assert.match(engine.log.at(-2), /^PUT \/api\/save\?name=town/);
    assert.match(engine.log.at(-1), /^GET \/api\/catalog-area\?/);
});

test('stale catalog and a cancelled local navigation guard refuse without a replacement', async () => {
    const before = JSON.stringify(current.toJSON());
    await assert.rejects(save.loadArea('mine', false, { ...catalog, guard: () => false }), /kept open/);
    engine.routes.set('GET /api/catalog-area', () => [{ error: 'catalog revision changed; refresh overview' }, 409]);
    await assert.rejects(save.loadArea('mine', false, catalog), /revision changed/);
    assert.equal(JSON.stringify(current.toJSON()), before);
    assert.equal(engine.areas.get('town'), before);
});

test('a destination recovery copy is not settled implicitly by catalog navigation', async () => {
    const town = current;
    current = await save.loadArea('mine');
    current.atmosphere.preset = 'night';
    engine.failSaves = true;
    save.saveSoon();
    await save.flushSave();
    const recovery = save.browserCopy('mine');
    assert.ok(recovery);
    engine.failSaves = false;
    current = town;
    await assert.rejects(save.loadArea('mine', false, catalog), /recovery copy/);
    assert.equal(save.browserCopy('mine'), recovery);
    assert.equal(targetReads, 0);
});

test('only a connected host navigates; an unsaved shared map blocks target read', async () => {
    Object.assign(shared, { active: true, host: false, connected: true });
    await assert.rejects(mapFile(command, ctx), /connected host/);
    Object.assign(shared, { host: true, connected: false });
    await assert.rejects(mapFile(command, ctx), /connected host/);
    host();
    current.atmosphere.preset = 'night';
    const before = JSON.stringify(current.toJSON());
    engine.failSaves = true;
    save.saveSoon();
    await assert.rejects(mapFile(command, ctx), /not safely saved/);
    assert.equal(targetReads, 0);
    assert.equal(JSON.stringify(current.toJSON()), before);
    engine.failSaves = false;
    save.saveSoon();
    const opened = await mapFile(command, ctx);
    assert.equal(opened.replacement.name, 'mine');
    assert.equal(JSON.stringify(current.toJSON()), before);
    assert.equal(engine.areas.get('town'), before);
    assert.equal(targetReads, 1);
});
