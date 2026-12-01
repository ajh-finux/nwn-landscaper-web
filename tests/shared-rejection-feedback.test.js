// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { engine, status } from './browser.js';

const { Area } = await import('../js/area.js');
const { shared } = await import('../js/canvas-state.js');
const { initCanvas } = await import('../js/shared-canvas.js');
const { initPlace } = await import('../js/place.js');

test('shared controller reports only its own rejected commands without changing the map or revision', async t => {
    engine.reset();
    const previous = { ...shared };
    Object.assign(shared, { active: false, host: false, connected: false });
    sessionStorage.removeItem('landscaper.canvas');
    t.mock.method(globalThis, 'setInterval', () => 0);
    globalThis.innerHeight = 900;
    document.body = { classList: { toggle() {} }, style: { setProperty() {} } };
    const el = id => document.getElementById(id);
    el('canvasSearch').value = '';
    el('placeScale').value = 1;
    el('canvasObjects').options = [];
    const area = Area.create('feedback', 3, 'flat', 0);
    let refreshes = 0;
    const ctx = {
        area: () => area,
        tool: () => 'paint',
        readOnly: () => false,
        selectTool() {},
        refreshAll: () => refreshes++,
        thingsTool: { originals: [], refresh() {}, async loadOriginals() {} },
        sizeIn: { value: 2, addEventListener() {} },
        strengthIn: { value: 1, addEventListener() {} },
        view: {
            renderer: { domElement: { addEventListener() {} } },
            controls: { enableDamping: true, addEventListener() {}, target: { toArray: () => [0, 0, 0] } },
            camera: { position: { toArray: () => [10, 20, 30] } },
        },
    };
    // Hold the background host wake while explicitly driving its real poll handler.
    let releaseWake;
    const wake = new Promise(resolve => {
        releaseWake = resolve;
    });
    t.after(() => {
        Object.assign(shared, { active: false, host: false, connected: false });
        releaseWake([{}]);
        sessionStorage.removeItem('landscaper.canvas');
        Object.assign(shared, previous);
        engine.reset();
    });

    let revision = 0,
        cursor = 0,
        pending = null,
        events = [];
    const acks = [];
    engine.routes.set('POST /api/canvas/start', () => [{ session: 's', token: 'host-token', contributor: 'host' }]);
    engine.routes.set('GET /api/canvas/wake', () => wake);
    engine.routes.set('POST /api/canvas/command', () => [{}]);
    engine.routes.set('GET /api/canvas', () => [{ area: area.name, revision, cursor, contributors: [], events, pending }]);
    engine.routes.set('POST /api/canvas/ack', (_url, opts) => {
        const ack = JSON.parse(opts.body);
        acks.push(ack);
        cursor = ack.seq;
        if (ack.changed) revision++;
        pending = null;
        return [{ cursor, revision }];
    });
    // The real app initializes Place before sharing; canvasStart reads its
    // exported Transformer even when no object is selected.
    initPlace(ctx);
    await initCanvas(ctx);
    await el('canvasStart').onclick();
    assert.equal(shared.active, true, status());
    assert.equal(shared.host, true, status());
    assert.equal(shared.connected, true, status());

    async function apply(contributor, command) {
        pending = { contributor, command, area: area.name, seq: cursor + 1, op: 'op-' + (cursor + 1) };
        await el('canvasReconnect').onclick();
        assert.equal(pending, null, status());
        assert.equal(shared.connected, true, status());
        return acks.at(-1);
    }
    const generated = await apply('host', {
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        curve: {
            id: 'road',
            base: null,
            version: 'v1',
            authoringOnly: true,
            featureKind: 'road',
            layerId: 'roads',
            anchors: [
                { x: 5, y: 5 },
                { x: 20, y: 5 },
            ],
            profile: { width: 4, height: 0 },
            generate: true,
        },
    });
    assert.equal(generated.changed, true, generated.error);
    assert.equal(area.paintCurves[0].generation.kind, 'road');
    const later = await apply('guest', {
        type: 'terrain',
        tool: 'raise',
        radius: 1,
        strength: 1,
        points: [{ x: 20, y: 20, dt: 0.1 }],
    });
    assert.equal(later.changed, true, later.error);
    assert.equal(shared.revision, 2);
    const before = structuredClone(area.toJSON({ exactObjects: true }));
    const refreshed = refreshes;

    const rejected = await apply('host', { type: 'undo' });
    assert.equal(rejected.changed, false);
    assert.match(rejected.error, /coupled undo must remain atomic/);
    assert.equal(status(), rejected.error);
    assert.equal(rejected.patch, null);
    assert.equal(Object.hasOwn(rejected, 'snapshot'), false);
    assert.deepEqual(area.toJSON({ exactObjects: true }), before);
    assert.equal(shared.revision, 2);
    assert.equal(refreshes, refreshed);

    el('statusMsg').textContent = 'host status remains local';
    const guestRejected = await apply('guest', { type: 'redo' });
    assert.equal(guestRejected.changed, false);
    assert.match(guestRejected.error, /No retained redo step of your own/);
    assert.equal(status(), 'host status remains local');
    assert.equal(guestRejected.patch, null);
    assert.equal(Object.hasOwn(guestRejected, 'snapshot'), false);
    assert.deepEqual(area.toJSON({ exactObjects: true }), before);
    assert.equal(shared.revision, 2);
    assert.equal(refreshes, refreshed);

    // Drive the real guest receipt handler with the two rejection receipts.
    // Reuse the synced document and keep the host pump blocked.
    Object.assign(shared, { host: false, contributor: 'guest', token: 'guest-token' });
    const event = (seq, contributor, command, ack) => ({
        seq,
        command,
        patch: ack.patch,
        receipt: { contributor, op: 'receipt-' + seq, error: ack.error, result: ack.result },
    });
    events = [event(cursor + 1, 'host', { type: 'undo' }, rejected)];
    el('statusMsg').textContent = 'guest status remains local';
    await el('canvasReconnect').onclick();
    assert.equal(status(), 'guest status remains local');
    events = [event(cursor + 2, 'guest', { type: 'redo' }, guestRejected)];
    await el('canvasReconnect').onclick();
    assert.equal(status(), guestRejected.error);
    assert.equal(shared.connected, true);
    assert.equal(shared.revision, 2);
    assert.deepEqual(area.toJSON({ exactObjects: true }), before);
    assert.equal(refreshes, refreshed);
    assert.equal(acks.length, 4);
});
