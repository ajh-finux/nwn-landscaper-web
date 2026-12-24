// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames of what stands in an area (js/effectsview.js) in the live editor: an area without any is not drawn for them; a
// hundred torches are drawn in a few draws and burn while they are near, and hold still from afar; an object's fire shows only when
// it isn't baked into the ground; undo puts it out. A screenshot of the torches at night.
// Run: node tests/browser/model-flames.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const size = () => ed.eval(() => window.landscaper.view.effects.size);
/** How often the view draws, and how far the flames get, in a second and a half with nothing touched. */
const idle = () =>
    ed.eval(async () => {
        const v = window.landscaper.view,
            render = v.renderer.render,
            from = v.effects.uTime.value;
        let drawn = 0;
        v.renderer.render = function (...a) {
            drawn++;
            return render.apply(this, a);
        };
        await new Promise(ok => setTimeout(ok, 1500));
        v.renderer.render = render;
        return { drawn, went: v.effects.uTime.value - from };
    });
const burning = n => ed.waitFor(n => window.landscaper.view.effects.size.emitters === n, { arg: n, what: `${n} emitters` });
const fire = (id, more) => ({ id, model: 'plc_i06', x: 6, y: 6, z: 0, bearing: 0, scale: 1, ...more });
try {
    await ed.newArea('flames', { tiles: 6 });
    await ed.frameOn(30, 30, 40);
    await ed.settle(20);
    const none = await idle();
    console.log('no effects', none);
    // (the view draws 5 times a second whatever happens)
    assert.ok(none.drawn <= 9 && none.went === 0, 'an area without flames holds still');

    await ed.apply({ type: 'add', list: 'objects', values: [fire(900, { baked: true })] });
    await ed.settle(20);
    assert.equal((await size()).emitters, 0, 'a baked fire has no flame, as in the game');
    await ed.apply({ type: 'add', list: 'objects', values: [fire(901, { baked: false, x: 10 })] });
    await ed.waitFor(() => window.landscaper.view.effects.size.emitters > 0, { what: 'the campfire burning' });
    await ed.press('Control+z');
    await burning(0);

    const torches = Array.from({ length: 100 }, (_, k) => ({
        id: 1000 + k,
        kind: 'placeable',
        blueprint: 'x3_plc_torch001',
        resref: 'x3_plc_torch001',
        fields: { Static: k ? 0 : 1 },
        tag: 'torch',
        name: 'Torch',
        x: 3 + (k % 10) * 6,
        y: 3 + Math.floor(k / 10) * 6,
        bearing: 0,
    }));
    await ed.apply({ type: 'add', list: 'things', values: torches });
    await ed.tool('things');
    await ed.waitFor(() => window.landscaper.view.effects.size.emitters >= 198, { what: 'the torches burning' });
    const s = await size();
    console.log('100 torches', s);
    // (a flame and its smoke each; the first is static, so the game leaves it dark)
    assert.equal(s.emitters, 198);
    assert.equal(s.lamps, 0, 'the game hangs no light on a wall torch');
    assert.ok(s.draws <= 3 && s.particles < 5000, 'a hundred torches in a few draws');
    const lamps = torches
        .slice(0, 5)
        .map((t, k) => ({ ...t, id: 1200 + k, blueprint: 'plc_freetorch', resref: 'plc_freetorch', fields: {}, y: 1 }));
    await ed.apply({ type: 'add', list: 'things', values: lamps });
    await ed.waitFor(() => window.landscaper.view.effects.size.lamps === 5, { what: "the free torches' stars" });
    assert.equal((await size()).draws, s.draws + 1, 'their stars are one draw');
    await ed.frameOn(30, 30, 30);
    await ed.settle(20);
    const near = await idle();
    console.log('near', near);
    assert.ok(near.went > 0.1, 'near torches burn');
    await ed.screenshot(join(out, 'model-flames.png'), { view: true });
    await ed.frameOn(30, 30, 400);
    await ed.settle(20);
    const far = await idle();
    console.log('far', far);
    assert.ok(far.drawn <= 9 && far.went === 0, 'far ones hold still');
    console.log('ok');
} finally {
    await ed.close();
}
