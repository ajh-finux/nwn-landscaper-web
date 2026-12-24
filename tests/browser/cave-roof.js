// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A cave's roof height, as a builder sets it: in New area, then with Area > Roof height over a hall already dug, seen from the
// game's camera at each. The floor stays, a room cut later meets it, and Undo brings the old roof back. Run:
// node tests/browser/cave-roof.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const state = () =>
    ed.eval(() => {
        const a = window.landscaper.area();
        return { roof: a.roof, rock: a.rock, floor: a.heightAt(45, 40), later: a.heightAt(20, 65), top: Math.max(...a.heights) };
    });
const room = (from, to) =>
    ed.eval(
        async ([from, to]) => {
            const { edit } = await import('/js/edits.js');
            edit(window.landscaper.area(), { type: 'room', from, to });
            const { view } = window.landscaper;
            view.markDirty(view.everything());
        },
        [from, to],
    );
/** Area > Roof height, answered `metres`; what the dialog says against it, if anything. */
const roof = async (metres, shot) => {
    await ed.eval(() => document.querySelector('#menuArea .menu-btn').click());
    if (shot) await ed.screenshot(join(out, `${shot}-menu.png`));
    await ed.eval(() => document.getElementById('btnRoof').click());
    await ed.waitFor(() => document.querySelector('dialog[open] input'), { what: 'the question' });
    await ed.eval(m => {
        const i = document.querySelector('dialog[open] input');
        i.value = m;
        i.dispatchEvent(new Event('input', { bubbles: true }));
    }, metres);
    if (shot) await ed.screenshot(join(out, `${shot}-dialog.png`));
    await ed.eval(() => document.getElementById('askOk').click());
};
/** The view as the game's camera has it: `back` metres from someone at (x, y), `pitch` degrees down. */
const look = async (name, x, y, back, pitch) => {
    await ed.eval(
        ([x, y, back, pitch]) => {
            const { view } = window.landscaper,
                a = window.landscaper.area(),
                z = a.heightAt(x, y) + 1.5,
                p = (pitch * Math.PI) / 180;
            view.controls.target.set(x, z, a.sizeY - y);
            view.camera.position.set(x, z + back * Math.sin(p), a.sizeY - y + back * Math.cos(p));
            view.controls.update();
        },
        [x, y, back, pitch],
    );
    await new Promise(r => setTimeout(r, 900));
    await ed.screenshot(join(out, name));
};
try {
    await ed.eval(() => {
        document.getElementById('btnNew').click();
        document.querySelector('input[name=start][value=cave]').click();
    });
    assert.equal(await ed.eval(() => document.getElementById('newRoofRow').hidden), false);
    await ed.eval(() => document.getElementById('newRoofRow').scrollIntoView());
    await ed.screenshot(join(out, 'roof-new.png'));
    await ed.eval(() => document.querySelector('input[name=start][value=flat]').click());
    assert.equal(await ed.eval(() => document.getElementById('newRoofRow').hidden), true);
    await ed.eval(() => document.getElementById('newDialog').close());

    await ed.newArea('roofcv', { tiles: 8, start: 'cave' });
    await room({ x: 30, y: 27.5 }, { x: 60, y: 52.5 });
    await room({ x: 10, y: 35 }, { x: 30, y: 45 });
    assert.deepEqual(await state(), { roof: 11, rock: 6, floor: 5, later: 11, top: 11 });
    for (const h of [6, 10, 14, 20]) {
        if (h > 6) await roof(h, h === 10 ? 'roof' : null);
        if (h > 6) await ed.waitFor(h => window.landscaper.area().rock === h, { arg: h, what: `a roof of ${h} m` });
        assert.deepEqual(await state(), { roof: 5 + h, rock: h, floor: 5, later: 5 + h, top: 5 + h });
        await look(`roof-${h}-hall.png`, 45, 40, 22, 50);
        await look(`roof-${h}-edge.png`, 45, 31, 22, 50);
        await look(`roof-${h}-passage.png`, 20, 39, 22, 50);
        // The floor in the middle of the passage shows past the near wall, and the pointer there finds it.
        const hit = await ed.eval(() => {
            const { view } = window.landscaper,
                r = view.renderer.domElement.getBoundingClientRect();
            return view.pick(r.left + r.width / 2, r.top + r.height / 2);
        });
        assert.ok(Math.abs(hit.z - 5) < 0.1 && Math.abs(hit.y - 39) < 2, `under a roof of ${h} m: ${JSON.stringify(hit)}`);
        await look(`roof-${h}-inside.png`, 38, 41, 11, 3);
    }
    // Refused out of range, the dialog still open; a room cut now goes down to the same floor.
    await roof(40);
    assert.match(await ed.eval(() => document.querySelector('dialog[open]')?.textContent ?? ''), /Between 3 and 20/);
    await ed.eval(() => document.querySelector('dialog[open]').close());
    await room({ x: 12, y: 60 }, { x: 28, y: 70 });
    assert.equal((await state()).later, 5);
    await ed.eval(() => document.getElementById('btnUndo').click());
    await ed.eval(() => document.getElementById('btnUndo').click());
    assert.deepEqual(await state(), { roof: 19, rock: 14, floor: 5, later: 19, top: 19 });
    console.log('cave roof: ok');
} finally {
    await ed.close();
}
