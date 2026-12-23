// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Bridges and walls on a canvas: a canvas made from an area with both, a wall drawn on across the cut between two pieces, all
// there after a reload, then both pieces exported: the wall in each, its gate's door in one. Run:
// node tests/browser/canvas-walls.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const walk = dir =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(f => f.isFile())
        .map(f => join(f.parentPath, f.name));
const state = () => ed.eval(() => (({ bridges, walls }) => structuredClone({ bridges, walls }))(window.landscaper.area()));
const ask = (path, method = 'GET') =>
    ed.eval(
        async ([p, m]) => {
            const { api } = await import('/js/api.js');
            const r = await api(p, { method: m });
            const text = await r.text();
            if (!r.ok) throw new Error(`${p}: ${text}`);
            return JSON.parse(text.trim().split('\n').at(-1));
        },
        [path, method],
    );
const shown = () =>
    ed.waitFor(
        () => {
            const { view, area } = window.landscaper;
            return view.wallGroup?.children.length === area().walls.length && view.bridgeGroup?.children.length === area().bridges.length;
        },
        { what: 'the bridges and walls in view', timeout: 90000 },
    );
const wall = (points, more) => ({ type: 'wall', wall: { points, height: 1.2, style: 'coursed', cap: 'broad', seed: 3, ...more } });
try {
    await ed.newArea('cw', { tiles: 6 });
    await ed.apply(
        wall(
            [
                [8, 40],
                [30, 44],
                [50, 40],
            ],
            { gates: [{ id: 1, kind: 'field', at: 0.5 }] },
        ),
    );
    await ed.apply({
        type: 'bridge',
        bridge: { from: [12, 14], to: [30, 14], width: 4, deck: 7.5, style: 'planks', rails: true },
    });
    await ed.eval(() => document.getElementById('btnCanvasFromArea').click());
    await ed.setInput('#canvasName', 'cwcv');
    await ed.setInput('#canvasRoom', 5);
    await ed.clickElement('#canvasGo');
    await ed.waitFor(() => window.landscaper.area().tiles === 16, { what: 'the canvas', timeout: 60000 });
    const first = await state();
    assert.deepEqual(first.walls[0].points, [
        [58, 90],
        [80, 94],
        [100, 90],
    ]);
    assert.deepEqual(
        [first.bridges[0].from, first.bridges[0].to],
        [
            [62, 64],
            [80, 64],
        ],
    );

    // A second piece east of the first (the cut at x = 110 m), and a hedge and a wall over it, the wall gated on the far side.
    await ed.eval(() => {
        const c = window.landscaper.area().canvas;
        c.pieces = [...c.pieces, { id: 2, name: 'cwcv02', x: 11, y: 5, w: 5, h: 6 }];
        c.pieceNextId = 3;
    });
    await ed.apply(
        wall(
            [
                [92, 72],
                [110, 75],
                [138, 70],
            ],
            { gates: [{ id: 1, kind: 'garden', at: 0.8 }], moss: 0.4, wear: 0.3 },
        ),
    );
    await ed.apply(
        wall(
            [
                [96, 102],
                [126, 102],
            ],
            { style: 'hedge', height: 1.8 },
        ),
    );
    await ed.saved();
    const drawn = await state();
    assert.equal(drawn.walls.length, 3);
    await ed.reload();
    await ed.eval(() => document.getElementById('btnOpenCanvas').click());
    await ed.waitFor(() => document.querySelector('#canvasList .open-row button'), { what: 'the list of canvases' });
    await ed.clickElement('#canvasList .open-row button');
    await ed.waitFor(() => window.landscaper.area().tiles === 16, { what: 'the canvas again', timeout: 60000 });
    assert.deepEqual(await state(), drawn, 'all there after a reload');
    await shown();
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, 'canvas-walls.png'), { view: true });

    const cut = await ask('/api/canvas-cut?name=cwcv');
    assert.deepEqual(
        cut.pieces.map(p => [p.name, p.bridges, p.walls, p.refused]),
        [
            ['cw', 1, 3, undefined],
            ['cwcv02', 1, 3, undefined],
        ],
    );
    // No crossing goes through a wall.
    const east = cut.crossings.filter(c => c.dir === 'e').map(c => c.outline.map(q => q[1]));
    assert.ok(east.length > 1);
    for (const y of [75, 102])
        assert.ok(
            east.every(ys => ys.every(v => v < y) || ys.every(v => v > y)),
            `a way through at ${y}`,
        );

    const report = await ask('/api/canvas-export?name=cwcv', 'POST');
    assert.deepEqual(report.pieces.map(p => p.name).sort(), ['cw', 'cwcv02']);
    // (the engine's folder has the exported module beside the data)
    const built = walk(dirname(dirname(ed.engine.data))).filter(f => /\.(mod|hak)$/.test(f));
    for (const f of built) copyFileSync(f, join(out, basename(f)));
    // Each gate's door is in one piece only: the one its gate stands in.
    const mod = readFileSync(built.find(f => f.endsWith('.mod'))).toString('latin1');
    for (const tag of ['cw_w1g1', 'cw_w2g1']) assert.equal(mod.split(tag).length - 1, 1, `the module has the door ${tag} once`);
    const missed = report.pieces.flatMap(p => p.report.warnings).filter(w => /^(bridge_not_crossed|gate_not_reached)$/.test(w.kind));
    console.log('ok', JSON.stringify(missed));
} finally {
    await ed.close();
}
