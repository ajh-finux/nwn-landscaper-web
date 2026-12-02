// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The driver's smoke test, and an example to copy: a road and a stream drawn with the Draw tool on a new flat area, each checked
// in the area's data and screenshotted, then the area opened again after a reload. Run: node tests/browser/draw-example.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
try {
    // A 6×6 tile area, 60 m a side, flat at 5 m.
    await ed.newArea('drawtest', { tiles: 6 });
    await ed.frameAll({ top: true });
    await ed.screenshot(join(out, '0-new.png'), { view: true });

    // A road from the west edge to the east, its points clicked on the ground. (Points near x = 0 are checked not to fall
    // under the tool panel: screenPoint() throws when they do.)
    await ed.tool('draw');
    await ed.clickElement('#drawRoad');
    await ed.setInput('#drawWidth', 4);
    await ed.texture('Cobblestones');
    for (const [x, y] of [
        [4, 18],
        [20, 24],
        [36, 16],
        [56, 22],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const road = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.featureKind === 'road'), {
        what: 'the road in area.curves',
    });
    assert.equal(road.anchors.length, 4, `the road has 4 anchors: ${JSON.stringify(road.anchors)}`);
    await ed.screenshot(join(out, '1-road.png'), { view: true });

    // A stream from north to south over the road's east half, 1.5 m deep, dry, its bed painted with pebbles.
    await ed.clickElement('#drawStream');
    await ed.setInput('#drawDepth', 1.5);
    await ed.setInput('#drawBed', true);
    await ed.texture('Pebbles');
    for (const [x, y] of [
        [30, 54],
        [40, 44],
        [44, 34],
        [50, 6],
    ])
        await ed.clickGround(x, y);
    await ed.press('Enter');
    const stream = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.featureKind === 'stream'), {
        what: 'the stream in area.curves',
    });
    assert.equal(stream.anchors.length, 4, `the stream has 4 anchors: ${JSON.stringify(stream.anchors)}`);
    // The ground along the stream's line went down.
    const floor = await ed.eval(() => window.landscaper.area().heightAt(44, 34));
    assert.ok(floor < 5 - 0.5, `the ground at the stream's line is lower than 5 m (${floor})`);
    await ed.screenshot(join(out, '2-stream.png'), { view: true });

    // Closer, from the south, and the whole page.
    await ed.frameOn(40, 30, 40);
    await ed.screenshot(join(out, '3-close.png'), { view: true });
    await ed.screenshot(join(out, '4-page.png'));

    // Framed close, the area's far corner is off the view (or under the panel): the click is refused, not sent somewhere else.
    await ed.frameOn(40, 30, 12);
    await assert.rejects(ed.clickGround(2, 58), /can't be clicked/);

    // The engine has both after a reload, and Open finds the area.
    await ed.reload();
    await ed.openArea('drawtest');
    const kinds = await ed.eval(() => window.landscaper.area().curves.map(c => c.featureKind));
    assert.deepEqual(kinds.toSorted(), ['road', 'stream'], `the reopened area has the road and the stream: ${kinds}`);

    console.log(`ok: road ${road.id} and stream ${stream.id} drawn, saved and opened again; screenshots in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
