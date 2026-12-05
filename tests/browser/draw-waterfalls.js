// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Falling water on a new flat area: a cliff, a stream with water stepping down it (a section at its own level), and a waterfall
// drawn with Draw > Waterfall along the cliff's top; each checked in the area's data and in the view's falls, and screenshotted
// from the foot of the cliff. Run: node tests/browser/draw-waterfalls.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const shot = async name => {
    await ed.frameOn(28, 24, 26);
    await ed.settle(20);
    await ed.screenshot(join(out, `${name}.png`), { view: true });
};
const falls = () => L(() => (window.landscaper.view.falls?.geometry.attributes.position.count ?? 0) / 6);
try {
    await ed.newArea('falls', { tiles: 6 });
    // A plateau north of y = 30, 8 m up.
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
    const top = await L(() => window.landscaper.area().heightAt(20, 40));
    // (the plateau's edge, rising over half a metre, lies at about y = 25.5)
    const foot = await L(() => window.landscaper.area().heightAt(20, 20));
    assert.ok(top > foot + 7, `the north side is up: ${top} over ${foot}`);
    await shot('waterfalls-1-cliff');

    // 1. A stream down the cliff: its water 0.4 m under the top, and from the cliff's line 0.4 m under the foot.
    await ed.tool('draw');
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 18, y: 48 },
            { x: 18, y: 30, section: { level: foot - 0.4 } },
            { x: 18, y: 10 },
        ],
        width: 3,
        depth: 1,
        level: top - 0.4,
    });
    const levels = await L(() => [...new Set(window.landscaper.area().water.map(b => b.level))]);
    assert.equal(levels.length, 2, `water at two levels: ${levels}`);
    const stepped = await falls();
    assert.ok(stepped > 0, 'the stream falls in the view');
    // Its streaks run down, as the game's do: the texture's place moves frame to frame.
    const scroll = () => L(() => window.landscaper.view.falls.material.map.offset.y);
    const s0 = await scroll();
    await ed.settle(10);
    assert.notEqual(await scroll(), s0, 'the streaks move');
    await shot('waterfalls-2-stream');

    // 2. A waterfall drawn on the cliff's top with Draw > Waterfall: to the ground, with its sound.
    await ed.clickElement('#drawFall');
    await ed.frameOn(38, 26, 20, { top: true });
    await ed.clickGround(34, 26);
    await ed.clickGround(42, 26);
    await ed.press('Enter');
    const c = await ed.waitFor(() => window.landscaper.area().curves.find(c => c.featureKind === 'waterfall'), { what: 'waterfall' });
    assert.ok(c.lip.length >= 10 && c.sound === undefined && c.height === undefined, JSON.stringify(c).slice(0, 200));
    assert.ok((await falls()) > stepped + 8, 'the drawn fall shows in the view');
    await shot('waterfalls-3-drawn');

    // 3. Ctrl+Z takes it back.
    await ed.press('Control+z');
    await ed.waitFor(() => !window.landscaper.area().curves.some(c => c.featureKind === 'waterfall'), { what: 'undone' });
    assert.equal(await falls(), stepped);
    console.log('ok: stream steps, drawn waterfall, undo');
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
