// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A Scatter brush preset as a builder uses it (landscaper #510, #511): two models picked at shares 5 and 20, Density at 0.2 per
// 100 m², the sizes and a tick box changed, saved as a preset; the page loaded again, the preset chosen: the panel shows the two
// picked, whatever its search box says, and the rest as saved. Then a 45 m brush at 0.2 scatters a few, far apart. Run: node
// tests/browser/scatter-presets.js [OUT] (README.md here). Screenshots in OUT; exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, 'out'));

const panel = ed =>
    ed.eval(() => {
        const $ = id => document.getElementById(id);
        return {
            picked: [...$('scatterResults').querySelectorAll('.swatch.active')].map(b => b.dataset.model),
            shares: [...$('scatterShares').querySelectorAll('.share-row input')].map(i => +i.value),
            density: $('scatterDensityOut').textContent,
            min: +$('scatterMin').value,
            max: +$('scatterMax').value,
            solid: $('scatterSolid').checked,
            steep: $('scatterSteep').checked,
            size: +$('brushSize').value,
        };
    });

const ed = await openEditor();
try {
    await ed.newArea('presets', { tiles: 10 });
    await ed.tool('scatter');
    const models = await ed.waitFor(
        () => {
            const all = [...document.querySelectorAll('#scatterResults .swatch')].map(b => b.dataset.model);
            return all.length >= 2 && all.slice(0, 2);
        },
        { what: 'two placeables in the Scatter panel' },
    );
    for (const m of models) await ed.clickElement(`#scatterResults .swatch[data-model="${m}"]`);
    await ed.setInput('#scatterShares .share-row:nth-child(1) input', 5);
    await ed.setInput('#scatterShares .share-row:nth-child(2) input', 20);
    await ed.setInput('#scatterDensity', 1); // the slider's second place: 0.2
    await ed.setInput('#scatterMin', 0.6);
    await ed.setInput('#scatterMax', 1.5);
    await ed.setInput('#scatterSolid', false);
    await ed.setInput('#brushSize', 45);
    const before = await panel(ed);
    assert.deepEqual(before.picked, models);
    assert.equal(before.density, '0.2 per 100 m², 22 m apart');
    await ed.clickElement('#brushPresetSave');
    await ed.waitFor(() => document.getElementById('askDialog').open, { what: 'the save dialog' });
    const asked = await ed.eval(() => document.getElementById('askText').textContent);
    assert.match(asked, /Scatter panel/, asked);
    await ed.eval(() => {
        document.getElementById('askInput').value = 'Sparse ferns';
    });
    await ed.answer(true);
    await ed.waitFor(() => /saved/.test(document.getElementById('brushPresetStatus').textContent), { what: 'Preset saved' });
    await ed.screenshot(join(out, 'scatter-presets-0-saved.png'));

    await ed.reload();
    await ed.tool('scatter');
    await ed.setInput('#scatterSearch', 'zzzz nothing');
    await ed.waitFor(() => /Nothing matches/.test(document.getElementById('scatterResults').textContent), { what: 'an empty search' });
    const fresh = await panel(ed);
    assert.deepEqual(fresh.picked, [], 'a new page starts with no mix');
    await ed.eval(() => {
        const p = document.getElementById('brushPreset');
        p.value = 'Sparse ferns';
        p.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(m => document.querySelectorAll('#scatterResults .swatch.active').length === m.length, {
        arg: models,
        what: 'the preset’s models picked in the panel',
    });
    const after = await panel(ed);
    assert.deepEqual(after.picked, models);
    assert.deepEqual(after.shares, [5, 20]);
    assert.equal(after.density, '0.2 per 100 m², 22 m apart');
    assert.deepEqual([after.min, after.max, after.solid, after.steep], [0.6, 1.5, false, true]);
    assert.equal(after.size, 45);
    console.log('loaded:', JSON.stringify(after));
    await ed.screenshot(join(out, 'scatter-presets-1-loaded.png'));

    // A 45 m brush held over the middle at 0.2: none nearer than 22 m to another.
    await ed.frameAll({ top: true });
    await ed.dragGround(
        [
            [45, 45],
            [55, 50],
            [50, 55],
        ],
        { steps: 30 },
    );
    const placed = await ed.eval(() => window.landscaper.area().objects.map(o => [o.x, o.y]));
    let nearest = Number.POSITIVE_INFINITY;
    for (const [i, a] of placed.entries())
        for (const b of placed.slice(i + 1)) nearest = Math.min(nearest, Math.hypot(a[0] - b[0], a[1] - b[1]));
    console.log(`${placed.length} scattered, the nearest two ${nearest.toFixed(1)} m apart`);
    assert.ok(placed.length > 0 && placed.length < 40, `${placed.length} scattered`);
    assert.ok(placed.length < 2 || nearest >= 22.3, `nearest ${nearest}`);
    await ed.screenshot(join(out, 'scatter-presets-2-scattered.png'), { view: true });
    console.log('ok');
} finally {
    await ed.close();
}
