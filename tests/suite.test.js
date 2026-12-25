// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suiteRegistry, switcher } from '../js/suite.js';

test('only installed review IDs work, with independent names and explicit unavailability', async () => {
    const atlas = { id: 'atlas', open: () => ({ root: {}, destroy() {} }) };
    const registry = suiteRegistry([atlas]);
    assert.deepEqual(registry.items.map(i => [i.id, i.short, i.available]), [
        ['atlas', 'Atlas', true], ['worldview', 'GIS', false], ['landscaper', 'Landscaper', true],
        ['architect', 'Architect', false], ['placeables', 'Library', false], ['texture-foundry', 'Foundry', false],
    ]);
    assert.equal(registry.get('atlas').title, 'Atlas Explorer');
    for (const id of ['landscaper', 'gis', 'library', 'foundry', 'Atlas Explorer', 'Atlas', '__proto__'])
        assert.throws(() => suiteRegistry([{ ...atlas, id }]));
    assert.throws(() => suiteRegistry([atlas, atlas]));
    assert.throws(() => suiteRegistry([{ id: 'atlas' }]));
    const selected = [];
    const nav = switcher(registry, item => selected.push(item.id));
    for (const id of ['GIS', 'worldview', 'Atlas', 'placeables', 'texture-foundry', 'architect', 'unknown'])
        assert.equal(await nav.select(id), false);
    assert.deepEqual(selected, []);
    assert.equal(await nav.select('atlas'), true);
    assert.equal(nav.active(), 'atlas');
    assert.equal(await nav.select('landscaper'), true);
    assert.deepEqual(selected, ['atlas', 'landscaper']);
});

test('late success is disposed, late failure ignored, returning cancels an uncooperative open', async () => {
    const requests = [], shown = [], destroyed = [];
    const registry = suiteRegistry([{ id: 'atlas', open({ signal }) {
        const task = Promise.withResolvers();
        requests.push({ signal, ...task });
        return task.promise;
    } }]);
    const nav = switcher(registry, item => shown.push(item.id));
    const first = nav.select('atlas');
    const second = nav.select('atlas');
    assert.equal(requests[0].signal.aborted, true);
    await nav.select('landscaper');
    assert.equal(requests[1].signal.aborted, true);
    const third = nav.select('atlas');
    const result = n => ({ root: {}, destroy: () => destroyed.push(n) });
    requests[2].resolve(result(3));
    assert.equal(await third, true);
    requests[0].resolve(result(1));
    requests[1].reject(new Error('obsolete'));
    assert.deepEqual(await Promise.all([first, second]), [false, false]);
    assert.deepEqual(shown, ['landscaper', 'atlas']);
    assert.deepEqual(destroyed, [1]);
    assert.equal(requests[2].signal.aborted, false);
    await nav.select('landscaper');
    assert.deepEqual(destroyed, [1, 3]);
    assert.equal(requests[2].signal.aborted, true);
});

test('a dirty view stays live through a stale approval, veto and guard error until explicit approval', async () => {
    const guards = [];
    let destroyed = 0;
    const nav = switcher(suiteRegistry([{ id: 'atlas', open: () => ({
        root: {}, destroy: () => destroyed++,
        canLeave({ to, signal }) {
            assert.equal(to, 'landscaper');
            const task = Promise.withResolvers();
            guards.push({ ...task, signal });
            return task.promise;
        },
    }) }]), () => {});
    await nav.select('atlas');
    const stale = nav.select('landscaper');
    const veto = nav.select('landscaper');
    assert.equal(guards[0].signal.aborted, true);
    guards[0].resolve(true);
    guards[1].resolve(false);
    assert.deepEqual(await Promise.all([stale, veto]), [false, false]);
    const failed = nav.select('landscaper');
    guards[2].reject(new Error('guard failed'));
    await assert.rejects(failed, /guard failed/);
    assert.equal(nav.active(), 'atlas');
    assert.equal(destroyed, 0);
    const leave = nav.select('landscaper');
    guards[3].resolve(true);
    assert.equal(await leave, true);
    assert.equal(destroyed, 1);
});

test('failed mounts never publish or displace the active route', async () => {
    const nav = switcher(suiteRegistry([{ id: 'atlas', open: async () => null }]), assert.fail);
    await assert.rejects(nav.select('atlas'), /Invalid suite view/);
    assert.equal(nav.active(), 'landscaper');
});
