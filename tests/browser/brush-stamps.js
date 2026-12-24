// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Every brush does its work where it is dragged, and nothing in the page throws. Usage: node tests/browser/brush-stamps.js

import assert from 'node:assert/strict';
import { openEditor } from './driver.js';

const ed = await openEditor(),
    errors = [],
    ground = () =>
        ed.eval(() => {
            const a = window.landscaper.area(),
                sum = v => {
                    let s = 0;
                    for (let k = 0; k < v.length; k++) s += v[k] * ((k % 97) + 1);
                    return s;
                };
            return [sum(a.heights), sum(a.materials), sum(a.chasm ?? [])].join(' ');
        }),
    drag = async y => {
        const m = ed.page.mouse,
            at = [];
        for (const x of [14, 20, 26]) at.push(await ed.screenPoint(x, y, { tolerance: 5 }));
        await m.move(at[0].x, at[0].y);
        await m.down();
        // (the brush stamps once a frame)
        for (const p of at) {
            await m.move(p.x, p.y);
            await ed.settle(2);
        }
        await m.up();
        await ed.settle(2);
    };
ed.page.on('pageerror', e => errors.push(e.message));

try {
    await ed.newArea('brushes', { tiles: 4 });
    await ed.frameOn(20, 20, 34);
    for (const tool of ['raise', 'lower', 'flatten', 'smooth', 'paint', 'dig', 'chasm']) {
        await ed.tool(tool);
        if (tool === 'paint') await ed.texture('Dirt');
        // (flatten and smooth need uneven ground)
        await ed.eval(() => {
            const a = window.landscaper.area();
            for (let k = 0; k < a.heights.length; k++) a.heights[k] = 5 + ((k * 7) % 5) * 0.05;
            window.landscaper.view.markDirty({ i0: 0, j0: 0, i1: a.nx - 1, j1: a.ny - 1 });
        });
        process.stdout.write(`${tool} ${Math.round(performance.now() / 1000)} s\n`);
        const before = await ground();
        await drag(20);
        assert.deepEqual(errors, [], tool);
        assert.notEqual(await ground(), before, `${tool} did nothing`);
    }
    process.stdout.write('brush-stamps: ok\n');
} finally {
    await ed.close();
}
