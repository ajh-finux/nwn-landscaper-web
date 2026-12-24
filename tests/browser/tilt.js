// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Tip and Lean: a gravestone tilted from the Selected box stands so in the view, turned as the game turns it, and Ctrl+Z puts it
// back; a placeable from Things tilts from its properties; Scatter's Lean up to leans what it scatters. Three pairs, each a baked
// one beside a placeable of the same tilt, are left for an export to be looked at. Needs the game (README.md here). Run:
// node tests/browser/tilt.js [OUT] [--export]. With --export the game folder is copied to OUT/tilt-export. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { cpSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const exporting = process.argv.includes('--export');
const args = process.argv.slice(2).filter(a => a !== '--export');
const out = resolve(args[0] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ engineOpts: { keep: exporting } });
const L = (f, arg) => ed.eval(f, arg);
const DEG = Math.PI / 180;
try {
    await ed.newArea('tilted', { tiles: 4 });
    await ed.tool('place');
    const stone = await L(async () => {
        const m = window.landscaper.view.models;
        await m.load();
        const found = ['gravestone', 'tombstone', 'headstone', 'grave', 'sign'].flatMap(q => m.search(q, { limit: 200 }).results);
        const p = found[0];
        return { model: p.model, row: p.row, name: p.name };
    });
    console.log(stone);
    const at = (id, x, y, more) => ({
        id,
        model: stone.model,
        appearance: stone.row,
        x,
        y,
        z: 5,
        bearing: 0.5,
        scale: 1,
        solid: true,
        ...more,
    });
    await ed.apply({ type: 'add', list: 'objects', values: [at(1, 20, 20, { baked: true })] });
    await ed.waitFor(() => window.landscaper.view.objectGroup?.children.some(c => c.userData.object?.id === 1), { what: 'drawn' });
    await L(async () => {
        const { selectObject } = await import('/js/place.js');
        selectObject(window.landscaper.area().objects[0]);
    });
    await ed.setInput('#objPitch', '30');
    await ed.waitFor(() => window.landscaper.area().objects[0].pitch, { what: 'tipped' });
    await ed.setInput('#objRoll', '-20');
    await ed.waitFor(() => window.landscaper.area().objects[0].roll, { what: 'leaned' });
    const o = await L(() => window.landscaper.area().objects[0]);
    assert.ok(Math.abs(o.pitch - 30 * DEG) < 1e-3 && Math.abs(o.roll + 20 * DEG) < 1e-3, JSON.stringify(o));
    await ed.settle(4);
    // A point 1 m up it, where the game's transform has it: Rz(bearing) Rx(pitch) Ry(roll).
    const top = await L(() => {
        const v = window.landscaper.view,
            c = v.objectGroup.children.find(c => c.userData.object?.id === 1);
        c.updateMatrixWorld(true);
        const p = c.position.clone().set(0, 1, 0).applyMatrix4(c.matrixWorld);
        return [p.x, v.area.sizeY - p.z, p.y];
    });
    const [sr, cr, sp, cp, sb, cb] = [o.roll, o.pitch, o.bearing].flatMap(a => [Math.sin(a), Math.cos(a)]);
    const local = [sr, -sp * cr, cp * cr];
    const want = [o.x + cb * local[0] - sb * local[1], o.y + sb * local[0] + cb * local[1], o.z + local[2]];
    assert.ok(
        top.every((v, k) => Math.abs(v - want[k]) < 1e-4),
        `${top} for ${want}`,
    );
    await ed.frameOn(20, 20, 8);
    await ed.settle(4);
    await ed.screenshot(join(out, 'tilt-panel.png'));
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects[0].roll === undefined, { what: 'undone' });
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects[0].pitch === undefined, { what: 'undone twice' });
    // Pairs for the export: baked, and a placeable 2 m east of it.
    const pairs = [
        [0.35, 0],
        [0, 0.35],
        [-0.5, 0.4],
        [Math.PI / 2, 0],
    ].flatMap(([pitch, roll], k) => [
        at(10 + k * 2, 16, 12 + k * 4, { baked: true, pitch, roll }),
        at(11 + k * 2, 19, 12 + k * 4, { baked: false, pitch, roll }),
    ]);
    // (as Place stands them)
    const stood = await L(async list => {
        const { models, groundUnder } = await import('/js/place.js');
        const flat = await models.flat(list[0].model);
        return list.map(o => ({ ...o, z: groundUnder(o, flat) }));
    }, pairs);
    assert.ok(stood[0].z < 5 && stood[6].z === 5, 'a leaning one stands deeper, one lying down does not');
    await ed.apply({ type: 'add', list: 'objects', values: stood });
    // A placeable from Things.
    await ed.apply({
        type: 'add',
        list: 'things',
        values: [{ id: 1, kind: 'placeable', blueprint: 'plc_barrel', x: 24, y: 12, bearing: 0, pitch: 0.6, tag: 'barrel' }],
    });
    // Scattered with a lean.
    await ed.tool('scatter');
    await ed.setInput('#scatterLean', '15');
    await L(async model => {
        const { scatterCommand } = await import('/js/scatter.js');
        const { models } = await import('/js/place.js');
        const cmd = scatterCommand(false, [[model, await models.flat(model)]], 6);
        window.tiltCmd = { ...cmd, seed: 7, density: 40, points: Array.from({ length: 12 }, (_, k) => ({ x: 29, y: 24 + k, dt: 0.1 })) };
    }, stone.model);
    await ed.apply(await L(() => window.tiltCmd));
    const leans = await L(() =>
        window.landscaper
            .area()
            .objects.filter(o => o.id > 20)
            .map(o => Math.acos(Math.cos(o.pitch ?? 0) * Math.cos(o.roll ?? 0))),
    );
    assert.ok(leans.length > 4 && leans.every(a => a <= 15.1 * DEG) && leans.some(a => a > 3 * DEG), JSON.stringify(leans));
    await ed.settle(6);
    await ed.frameOn(21, 20, 24);
    await ed.settle(4);
    await ed.screenshot(join(out, 'tilt-all.png'), { view: true });
    if (exporting) {
        await ed.saved();
        await ed.clickElement('#btnExport');
        await ed.waitFor(() => document.getElementById('exportDialog')?.open, { what: 'the Export dialog' });
        await ed.clickElement('#exportGo');
        await ed.waitFor(() => /^Exported/.test(document.querySelector('#reportBody h3')?.textContent ?? ''), {
            timeout: 5 * 60 * 1000,
            every: 1000,
            what: 'the export',
        });
        const to = join(out, 'tilt-export');
        rmSync(to, { recursive: true, force: true });
        cpSync(join(dirname(ed.engine.log), 'user'), to, { recursive: true });
    }
    assert.deepEqual(ed.errors, []);
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
