// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A building aged while the engine is away (stopped or restarting): it stays drawn as new, through a redraw too, and is drawn aged
// once the engine answers again, without a reload. It vanished: its aged model, refused while the engine was away, was kept as
// failed. Needs the game (README.md here). Run: node tests/browser/ageing-away.js [OUT]. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** What the cottage is drawn as, and what it should be. */
const drawn = () =>
    L(async () => {
        const { drawnModel } = await import('/js/area.js');
        const o = window.landscaper.area().objects[0];
        const c = window.landscaper.view.objectGroup?.children.find(c => c.userData.object?.id === 1);
        return { want: drawnModel(o), drawn: c?.userData.drawn ?? null, meshes: c?.children.length ?? 0 };
    });
try {
    await ed.newArea('agedaway', { tiles: 4 });
    await ed.apply({
        type: 'add',
        list: 'objects',
        values: [{ id: 1, model: 'tnoi_a08', x: 20, y: 20, z: 0, bearing: 0, scale: 1, solid: true, baked: true }],
    });
    await ed.frameOn(20, 20, 30);
    await ed.tool('place');
    await L(async () => {
        const { selectObject } = await import('/js/place.js');
        selectObject(window.landscaper.area().objects[0]);
    });
    await ed.waitFor(() => window.landscaper.view.objectGroup?.children[0]?.children.length > 0, { what: 'the cottage' });
    // The engine goes away: nothing reaches it.
    const away = route => route.abort('connectionrefused');
    await ed.page.route('**/api/**', away);
    await L(() => {
        const input = document.getElementById('placeAgeWear');
        input.value = 15;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(() => window.landscaper.area().objects[0].age?.wear === 0.15, { what: 'aged' });
    await ed.settle(4);
    let d = await drawn();
    assert.equal(d.drawn, 'tnoi_a08', 'as new while the engine is away');
    // Drawn again from scratch (opening the area, an undo with models still coming): still there.
    await L(() => window.landscaper.view.updateObjects());
    await ed.settle(4);
    d = await drawn();
    assert.equal(d.drawn, 'tnoi_a08', 'still drawn after a redraw');
    assert.ok(d.meshes > 0);
    await ed.screenshot(join(out, 'ageing-away.png'), { view: true });
    // Back: the page's next request finds it, and the cottage is drawn aged with no edit and no reload.
    await ed.page.unroute('**/api/**', away);
    await L(async () => {
        const { api } = await import('/js/api.js');
        await api('/api/me');
    });
    await ed.waitFor(
        async () => {
            const { drawnModel } = await import('/js/area.js');
            const c = window.landscaper.view.objectGroup?.children.find(c => c.userData.object?.id === 1);
            return c?.userData.drawn === drawnModel(window.landscaper.area().objects[0]);
        },
        { what: 'drawn aged once the engine is back', timeout: 60000 },
    );
    await ed.settle(6);
    await ed.screenshot(join(out, 'ageing-back.png'), { view: true });
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
