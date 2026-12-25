// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Scatter's Creatures mode as a builder uses it: deer searched and added to the mix, a stroke over a meadow scatters them
// (one undo step), Shift-drag erases some, and undo puts them back. Run: node tests/browser/scatter-creatures.js [OUT] [QUERY]
// (README.md here); QUERY defaults to deer. Needs the game (its creatures). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const query = process.argv[3] ?? 'deer';
const ed = await openEditor();
try {
    await ed.newArea('meadow', { tiles: 6 });
    await ed.frameOn(30, 30, 60);
    await ed.tool('scatter');
    await ed.clickElement('#scatterMode [data-mode="creatures"]');
    await ed.setInput('#scatterCreatureSearch', query);
    // (the list opens with every creature; the one for the query comes after)
    const name = await ed.waitFor(
        q =>
            [...document.querySelectorAll('#scatterCreatureResults .bp b')].find(b => b.textContent.toLowerCase().includes(q))?.textContent,
        { arg: query, what: `a creature for "${query}" in the list` },
    );
    await ed.eval(
        n => [...document.querySelectorAll('#scatterCreatureResults .bp')].find(b => b.querySelector('b').textContent === n).click(),
        name,
    );
    await ed.waitFor(() => document.querySelectorAll('#scatterCreatureShares .share-row').length === 1, { what: 'the mix' });
    await ed.screenshot(join(out, 'creatures-1-panel.png'));

    await ed.eval(() => {
        const s = document.querySelector('#brushSize');
        s.value = '14';
        s.dispatchEvent(new Event('input'));
    });
    const line = Array.from({ length: 12 }, (_, k) => [8 + k * 4, 30]);
    await ed.dragGround(line);
    const placed = await ed.waitFor(
        () => {
            const n = window.landscaper.area().things.filter(t => t.kind === 'creature');
            return n.length ? n : null;
        },
        { what: 'creatures scattered' },
    );
    assert.ok(placed.length >= 2 && placed.length <= 20, `${placed.length} placed`);
    assert.ok(placed.every(t => t.label === name));
    assert.ok(new Set(placed.map(t => t.bearing)).size === placed.length, 'each its own facing');
    await ed.screenshot(join(out, 'creatures-2-scattered.png'));

    // Shift-drag over the east half erases the creatures there only.
    await ed.dragGround(
        Array.from({ length: 4 }, (_, k) => [40 + k * 4, 30]),
        { modifiers: ['Shift'] },
    );
    const left = await ed.waitFor(
        was => {
            const n = window.landscaper.area().things.filter(t => t.kind === 'creature');
            return n.length < was ? n : null;
        },
        { arg: placed.length, what: 'some erased' },
    );
    await ed.screenshot(join(out, 'creatures-3-erased.png'));

    await ed.press('Control+z');
    const back = await ed.waitFor(
        was => {
            const n = window.landscaper.area().things.filter(t => t.kind === 'creature');
            return n.length === was ? n : null;
        },
        { arg: placed.length, what: 'undo puts them back' },
    );
    await ed.screenshot(join(out, 'creatures-4-back.png'));
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().things.every(t => t.kind !== 'creature'), {
        what: 'a second undo takes the stroke back whole',
    });
    await ed.screenshot(join(out, 'creatures-5-undone.png'));
    console.log(
        `ok: ${placed.length} ${name} scattered, ${placed.length - left.length} erased, ${back.length} back by undo, none after a second`,
    );
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
