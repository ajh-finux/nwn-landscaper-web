// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Levelled roads by a stepped stream's fall, on a new flat area with a cliff (draw-fords.js's): a ford drawn first, a stream
// drawn under it and taken away again leaves the ground as the ford alone made it; and a road on the cliff top by the fall,
// drawn before the stream or after it, keeps its bank off the pool under the fall. Each checked in the area's data and
// screenshotted. Run: node tests/browser/draw-road-water.js [OUT] (README.md here). Exit 1 on a failure.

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
/** The area's heights and water levels (NaN: dry), as plain arrays. */
const state = () =>
    L(() => {
        const a = window.landscaper.area();
        return { h: Array.from(a.heights), w: Array.from(a.waterLevel, v => (Number.isNaN(v) ? null : v)) };
    });
/** How many samples differ between states `a` and `b`, and the most a height differs by. */
const differ = (a, b) => {
    let n = 0,
        most = 0;
    for (let q = 0; q < a.h.length; q++)
        if (a.h[q] !== b.h[q] || a.w[q] !== b.w[q]) {
            n++;
            most = Math.max(most, Math.abs(a.h[q] - b.h[q]));
        }
    return { n, most };
};
const cliff = {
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
};
const road = (y, texture, more = {}) => ({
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
    ...more,
});
/** A new area with the cliff; its plateau's height and its foot's, and the stream down it (water 0.4 m under each). */
const fresh = async name => {
    await ed.newArea(name, { tiles: 6 });
    await ed.apply(cliff);
    const top = await L(() => window.landscaper.area().heightAt(18, 42)),
        foot = await L(() => window.landscaper.area().heightAt(18, 18));
    return {
        top,
        foot,
        stream: {
            type: 'curve',
            featureKind: 'stream',
            anchors: [
                { x: 18, y: 54 },
                { x: 18, y: 30, section: { level: Math.fround(foot - 0.4) } },
                { x: 18, y: 4 },
            ],
            width: 3,
            depth: 1,
            level: Math.fround(top - 0.4),
        },
    };
};
try {
    await ed.newArea('roadwater', { tiles: 6 });
    await ed.tool('draw');
    await ed.texture('Cobble');
    const cobble = await L(() => document.querySelector('#paletteBody .swatch[title^="Cobble"]').dataset.texture);

    // 1. A ford drawn first, 2 m from the lip, then the stream under it, then the stream taken away: the ford alone again.
    let { foot, stream } = await fresh('fordgone');
    await ed.apply(road(34, cobble, { ford: true }));
    const alone = await state();
    await look('roadwater-1-ford', [32, 46, foot + 14], [18, 33, foot + 8]);
    await ed.apply(stream);
    await look('roadwater-2-ford-stream', [32, 46, foot + 14], [18, 33, foot + 8]);
    const id = await L(() => window.landscaper.area().curves.find(c => c.featureKind === 'stream').id);
    await ed.apply({ type: 'curveRemove', id });
    const gone = differ(await state(), alone);
    assert.equal(gone.n, 0, `the stream taken away: ${gone.n} samples differ from the ford alone, up to ${gone.most.toFixed(2)} m`);
    await look('roadwater-3-stream-gone', [32, 46, foot + 14], [18, 33, foot + 8]);

    // 2. A road on the cliff top by the fall, after the stream and before it: the pool under the fall as without the road.
    for (const [n, first] of [
        [4, 'stream'],
        [5, 'road'],
    ]) {
        ({ foot, stream } = await fresh(`pool${n}a`));
        await ed.apply(stream);
        const pool = await state();
        await fresh(`pool${n}b`);
        for (const c of first === 'stream' ? [stream, road(32, cobble, { ford: true })] : [road(32, cobble, { ford: true }), stream])
            await ed.apply(c);
        const now = await state();
        let wet = 0;
        for (let q = 0; q < pool.w.length; q++)
            if (pool.w[q] === Math.fround(foot - 0.4)) {
                wet++;
                assert.equal(now.w[q], pool.w[q], `${first} first: the pool's water at sample ${q}`);
                assert.ok(now.h[q] <= pool.h[q] + 0.01, `${first} first: the pool's bed at sample ${q}, ${now.h[q]} vs ${pool.h[q]}`);
            }
        assert.ok(wet > 100, `the pool: ${wet} samples`);
        await look(`roadwater-${n}-pool-${first}-first`, [27, 8, foot + 7], [18, 30, foot + 3]);
    }
    console.log('ok: a ford gives back what a stream under it took; a road on the cliff top keeps its bank off the pool below');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
