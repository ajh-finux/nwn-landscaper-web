// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Fords on a stepped stream, on a new flat area: a cliff, a stream with water stepping down it (a section at its own level), and
// a levelled road with Ford across each section; each ford checked in the area's data (under its own section's water, the water
// running on over it) and screenshotted from the side, low over the stream. Run: node tests/browser/draw-fords.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
/** The view from `from` toward `to`, each [x, y, height] in area metres. */
const look = async (name, from, to) => {
    await L(
        ([from, to]) => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            v.controls.target.set(to[0], to[2], sy - to[1]);
            v.camera.position.set(from[0], from[2], sy - from[1]);
            v.controls.update();
        },
        [from, to],
    );
    await ed.settle(8);
    await ed.screenshot(join(out, `${name}.png`), { view: true });
};
/** Ground height, water level (null: dry) and texture at area point (x, y). */
const at = (x, y) =>
    L(
        ([x, y]) => {
            const a = window.landscaper.area(),
                k = Math.round(y / 0.625) * a.nx + Math.round(x / 0.625),
                w = a.waterLevel[k];
            return { h: a.heightAt(x, y), w: Number.isNaN(w) ? null : w, t: a.textureAt(x, y) };
        },
        [x, y],
    );
const ford = (y, texture) => ({
    type: 'curve',
    featureKind: 'road',
    anchors: [
        { x: 6, y },
        { x: 30, y },
    ],
    width: 4,
    texture,
    fade: 1,
    level: true,
    ford: true,
});
try {
    await ed.newArea('fords', { tiles: 6 });
    // A plateau north of y = 30, 8 m up (draw-waterfalls.js's).
    await ed.apply({
        type: 'curve',
        featureKind: 'cliff',
        anchors: [
            { x: 2, y: 30 },
            { x: 58, y: 30 },
            { x: 58, y: 58 },
            { x: 2, y: 58 },
        ],
        closed: true,
        width: 4,
        height: 8,
        falloff: 0.5,
        rough: 0,
    });
    const top = await L(() => window.landscaper.area().heightAt(18, 42)),
        foot = await L(() => window.landscaper.area().heightAt(18, 18));
    // A stream down the cliff: water 0.4 m under the top, and from the cliff's line 0.4 m under the foot.
    const upper = Math.fround(top - 0.4),
        lower = Math.fround(foot - 0.4);
    await ed.tool('draw');
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 18, y: 54 },
            { x: 18, y: 30, section: { level: lower } },
            { x: 18, y: 4 },
        ],
        width: 3,
        depth: 1,
        level: upper,
    });
    await look('fords-1-stream', [30, 8, foot + 4], [18, 30, foot + 2]);
    // (a texture the library has, as the Draw tool picks it)
    await ed.texture('Cobble');
    const cobble = await L(() => document.querySelector('#paletteBody .swatch[title^="Cobble"]').dataset.texture);

    // 1. A ford across the lower section: it dips under that water, not the upper's, and the water runs on over it.
    await ed.apply(ford(16, cobble));
    const low = await at(18, 16);
    assert.equal(low.w, lower, `the lower water over the ford: ${JSON.stringify(low)}`);
    assert.ok(low.h < lower - 0.2 && low.h > lower - 0.4, `the ford at wading depth: ${JSON.stringify(low)}`);
    assert.equal(low.t, cobble);
    for (const y of [10, 22]) assert.equal((await at(18, y)).w, lower, `the lower water on at y ${y}`);
    assert.equal((await at(18, 44)).w, upper, 'the upper water as it was');

    // 2. A ford across the upper section too.
    await ed.apply(ford(44, cobble));
    const high = await at(18, 44);
    assert.equal(high.w, upper, `the upper water over its ford: ${JSON.stringify(high)}`);
    assert.ok(high.h < upper - 0.2 && high.h > upper - 0.4, `that ford at wading depth: ${JSON.stringify(high)}`);
    assert.equal((await at(18, 16)).w, lower, 'the lower ford as it was');

    // From the side, low over the stream downstream of each ford, and from the east along the lower one.
    await look('fords-2-lower-side', [18, 4, foot + 1.5], [18, 16, lower]);
    await look('fords-3-lower-east', [30, 16, foot + 1.5], [18, 16, lower]);
    await look('fords-4-upper-side', [18, 34, top + 1.5], [18, 44, upper]);
    await look('fords-5-both', [34, 2, foot + 9], [18, 30, foot + 3]);
    console.log('ok: a ford on each section of a stepped stream, each under its own water');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
