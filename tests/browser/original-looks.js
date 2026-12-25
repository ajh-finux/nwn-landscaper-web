// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Size and tilt on an imported area's own objects (the greyed originals), as a builder sets them: an area imported, an original
// creature made smaller and an original placeable larger, tipped and leaned from their properties; each drawn so, kept in the
// area's `originals.edited` only, and Ctrl+Z puts the last back. Needs the game (README.md here).
//
//   node tests/browser/original-looks.js MODULE.mod AREA [OUT]
//
// AREA must hold at least one creature and one placeable. The haks in the module's user folder (`hak/` beside `modules/`) go
// into the engine's, for an area the Landscaper exported. Exit 1 on a failure, with failed.png.

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const [mod, source, outArg] = process.argv.slice(2);
if (!mod || !source) {
    console.error('usage: node tests/browser/original-looks.js MODULE.mod AREA [OUT]');
    process.exit(2);
}
const out = resolve(outArg ?? join(here, 'out', 'original-looks'));
mkdirSync(out, { recursive: true });
const bin = process.env.LANDSCAPER_BIN ?? 'landscaper';
const NAME = 'olk';

const ed = await openEditor({ engineOpts: { keep: true } });
const L = (f, arg) => ed.eval(f, arg);
/** How original `key`'s model is drawn: [scale, tipped about X, leaned about Y] (its own turn taken out), or null. */
const drawn = key =>
    L(k => {
        const c = window.landscaper.view.thingCopies?.get(`o:${k}`);
        return c ? [c.scale.x, c.rotation.x, c.rotation.y].map(v => Math.round(v * 1000) / 1000) : null;
    }, key);
try {
    const env = { ...process.env, XDG_DATA_HOME: dirname(ed.engine.data), NWN_HOME: join(ed.engine.base, 'user') };
    const haks = join(dirname(resolve(mod)), '..', 'hak');
    mkdirSync(join(ed.engine.base, 'user', 'hak'), { recursive: true });
    for (const h of existsSync(haks) ? readdirSync(haks) : []) copyFileSync(join(haks, h), join(ed.engine.base, 'user', 'hak', h));
    execFileSync(bin, ['import', `${resolve(mod)}:${source}`, NAME], { env, encoding: 'utf8', maxBuffer: 64 << 20 });
    await ed.openArea(NAME);
    await ed.tool('things');
    await ed.waitFor(() => window.landscaper.things.originals.length > 0, { what: 'the originals', timeout: 60000 });
    const origs = await L(() => window.landscaper.things.originals.map(g => ({ key: g.key, kind: g.kind, x: g.x, y: g.y })));
    const creature = origs.find(g => g.kind === 'creature'),
        chest = origs.find(g => g.kind === 'placeable');
    assert.ok(creature && chest, `a creature and a placeable among ${JSON.stringify(origs)}`);
    await ed.frameOn((creature.x + chest.x) / 2, (creature.y + chest.y) / 2, 14);
    await ed.waitFor(k => window.landscaper.view.thingCopies?.has(`o:${k}`), { arg: chest.key, what: 'the chest drawn', timeout: 120000 });
    await ed.settle(4);
    await ed.screenshot(join(out, '1-as-imported.png'), { view: true });
    const pick = key => L(k => window.landscaper.things.pick(k), key);
    // The creature smaller.
    await pick(creature.key);
    await ed.waitFor(() => document.getElementById('thingScale'), { what: 'the Size box of an original' });
    await ed.setInput('#thingScale', '0.5');
    await ed.waitFor(k => window.landscaper.area().originals.edited[k]?.scale === 0.5, { arg: creature.key, what: 'the creature sized' });
    // The placeable twice as big, tipped 20 degrees and leaned -15.
    await pick(chest.key);
    await ed.waitFor(() => document.getElementById('thingScale'), { what: 'the Size box of the placeable' });
    await ed.setInput('#thingScale', '2');
    await ed.waitFor(k => window.landscaper.area().originals.edited[k]?.scale === 2, { arg: chest.key, what: 'the placeable sized' });
    for (const [label, v] of [
        ['Tip forwards', '20'],
        ['Lean sideways', '-15'],
    ]) {
        const box = await L(l => {
            const input = [...document.querySelectorAll('#thingProps label')]
                .find(r => r.textContent.startsWith(l))
                ?.querySelector('input');
            if (!input) return null;
            input.id ||= `t-${l.replace(/\W/g, '')}`;
            return `#${input.id}`;
        }, label);
        assert.ok(box, `the ${label} box`);
        await ed.setInput(box, v);
    }
    await ed.waitFor(k => window.landscaper.area().originals.edited[k]?.roll, { arg: chest.key, what: 'the placeable tilted' });
    const edited = await L(() => window.landscaper.area().originals.edited);
    console.log('edited:', JSON.stringify(edited));
    assert.equal(edited[creature.key].scale, 0.5);
    assert.deepEqual(
        [edited[chest.key].scale, Math.round(edited[chest.key].pitch * 1000), Math.round(edited[chest.key].roll * 1000)],
        [2, 349, -262],
    );
    await L(() => window.landscaper.things.pick(null));
    await ed.settle(6);
    const [cs] = await drawn(creature.key);
    const [ps, px, py] = await drawn(chest.key);
    console.log('drawn creature', cs, 'placeable', ps, px, py);
    assert.equal(cs, 0.5);
    assert.equal(ps, 2);
    assert.ok(px !== 0 || py !== 0, 'the placeable drawn tilted');
    await ed.screenshot(join(out, '2-sized-and-tilted.png'), { view: true });
    await ed.frameOn(chest.x, chest.y, 5);
    await ed.settle(4);
    await ed.screenshot(join(out, '3-placeable-close.png'), { view: true });
    // Undo takes the lean off; the size and tip stay.
    await ed.press('Control+z');
    await ed.waitFor(k => !window.landscaper.area().originals.edited[k]?.roll, { arg: chest.key, what: 'the lean undone' });
    assert.equal(await L(k => window.landscaper.area().originals.edited[k].scale, chest.key), 2);
    // (a game without the sky pictures' rows answers 404 for them: nothing of this test)
    assert.deepEqual(
        ed.errors.filter(e => !e.includes('/api/sky-picture/')),
        [],
    );
    console.log(`ok; screenshots in ${out}`);
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
