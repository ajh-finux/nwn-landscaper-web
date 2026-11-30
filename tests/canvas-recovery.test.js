// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { engine, status } from './browser.js';
const { Area } = await import('../js/area.js');
const { shared } = await import('../js/canvas-state.js');
const { initCanvas } = await import('../js/shared-canvas.js');
const { initSave } = await import('../js/save.js');

for (const [label, response, recovered] of [
    ['ended session', [{ ended: true }, 200], true],
    ['expired session', [{ error: 'authoritative session is gone; no edits were forked' }, 409], true],
    ['replaced session', [{ error: 'session was replaced or ended' }, 409], true],
    ['authentication failure', [{ error: 'only the host ends a session' }, 403], false],
    ['unrelated conflict', [{ error: 'only the host ends a session' }, 409], false],
    ['server failure', [{ error: 'temporary failure' }, 500], false],
    ['network failure', null, false],
]) {
    test(`reloaded host recovery handles ${label} without saving or forking the map`, async t => {
        engine.reset();
        const previous = { ...shared };
        Object.assign(shared, { active: false, host: false, connected: false });
        const credentials = { host: true, token: 'old-host-token', session: 'old-session', contributor: 'me' };
        sessionStorage.setItem('landscaper.canvas', JSON.stringify(credentials));
        const area = Area.create('savedhost', 3, 'flat');
        const before = JSON.stringify(area.toJSON());
        let tool = 'paint';
        const ctx = {
            area: () => area,
            tool: () => tool,
            selectTool: value => {
                tool = value;
            },
            thingsTool: { originals: [], refresh() {} },
            sizeIn: { value: 2, addEventListener() {} },
            strengthIn: { value: 1, addEventListener() {} },
            view: {
                renderer: { domElement: { addEventListener() {} } },
                controls: { enableDamping: true, addEventListener() {} },
            },
        };
        initSave({ ...ctx, readOnly: () => false, me: () => ({ team: false, user: 'local' }) });
        t.mock.method(globalThis, 'setInterval', () => 0);
        globalThis.innerHeight = 900;
        document.body = { classList: { toggle() {} }, style: { setProperty() {} } };
        for (const id of ['canvasChatResize', 'btnPaintCurve']) document.getElementById(id).setAttribute = () => {};
        document.getElementById('canvasChatText').value = 'kept draft';
        t.after(() => {
            Object.assign(shared, previous);
            sessionStorage.removeItem('landscaper.canvas');
        });
        await initCanvas(ctx);
        assert.equal(shared.active, true);
        assert.equal(shared.connected, false);
        assert.equal(document.getElementById('canvasEnd').textContent, 'Recover saved map');
        assert.equal(document.getElementById('canvasReconnect').disabled, true);
        engine.routes.set('POST /api/canvas/end', () => {
            if (!response) throw new Error('offline');
            return response;
        });
        await document.getElementById('canvasEnd').onclick();
        assert.equal(shared.active, !recovered);
        assert.equal(sessionStorage.getItem('landscaper.canvas') === null, recovered);
        assert.equal(JSON.stringify(area.toJSON()), before);
        assert.equal(document.getElementById('canvasChatText').value, 'kept draft');
        assert.equal(
            engine.log.some(path => /canvas\/start|\/api\/save/.test(path)),
            false,
        );
        if (recovered) {
            assert.equal(ctx.view.controls.enableDamping, true);
            assert.match(status(), /Saved map savedhost remains open/);
        } else {
            assert.equal(shared.token, credentials.token);
            assert.equal(ctx.view.controls.enableDamping, true);
        }
    });
}
