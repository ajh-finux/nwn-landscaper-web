// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Place's quick buttons against a real engine (#254): each button's full list, as the panel shows it page by page, with how
// many it finds, and no painting, banner or statue of a tree under tree while every placeable named a tree is. Run:
// node tests/browser/place-chips.js [OUT] (README.md here). The haks: NWN_HOME (a user folder with hak/) and LANDSCAPER_HAKS,
// as for `landscaper serve`. Exit 1 on a failure.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const env = {};
for (const k of ['LANDSCAPER_HAKS', 'LANDSCAPER_TLK', 'LANDSCAPER_MODULE_REPO', 'LANDSCAPER_LAYOUT'])
    if (process.env[k]) env[k] = process.env[k];
const ed = await openEditor({ engineOpts: { user: process.env.NWN_HOME, env } });
const failures = [];
try {
    await ed.tool('place');
    /** The names quick button `q` lists, every page of them, and the count line it shows. */
    const list = q =>
        ed.eval(async q => {
            const box = document.getElementById('placeResults');
            const chip = [...document.querySelectorAll('#placeChips button')].find(b => b.textContent === q);
            box.textContent = '';
            chip.click();
            const until = async test => {
                for (let i = 0; i < 600 && !test(); i++) await new Promise(r => setTimeout(r, 50));
            };
            await until(() => box.querySelector('.swatch') || /Nothing/.test(box.textContent));
            for (let more = box.querySelector('.more'); more; more = box.querySelector('.more')) {
                const n = box.querySelectorAll('.swatch').length;
                more.click();
                await until(() => box.querySelectorAll('.swatch').length > n);
            }
            return {
                names: [...box.querySelectorAll('.swatch span')].map(s => s.textContent),
                count: document.getElementById('placeCount').textContent,
            };
        }, q);
    const chips = await ed.eval(() => [...document.querySelectorAll('#placeChips button')].map(b => b.textContent));
    const found = {};
    for (const q of chips) {
        found[q] = await list(q);
        console.log(`${q}: ${found[q].names.length} (${found[q].count})`);
    }
    const shows = /^(painting|tapestry|banner|wall banner|folding screen)\b/i;
    const wrong = found.tree.names.filter(n => shows.test(n));
    if (wrong.length) failures.push(`tree lists what shows a tree: ${wrong.join('; ')}`);
    // Every placeable the game names a tree first ("Tree, ...", "Palm tree 1") is under tree.
    const all = await ed.eval(async () => {
        const { models } = await import('/js/place.js');
        return models.index.map(e => e.p.name);
    });
    const trees = all.filter(n => /^([a-z-]+ )?trees?\b/i.test(n));
    const missing = trees.filter(n => !found.tree.names.includes(n));
    if (missing.length) failures.push(`tree misses ${missing.length}: ${missing.slice(0, 10).join('; ')}`);
    console.log(`tree: ${trees.length} placeables named a tree, ${trees.length - missing.length} of them listed`);
    // A typed search still finds a painting of a tree.
    await ed.eval(() => {
        document.getElementById('placeCount').textContent = '';
        const s = document.getElementById('placeSearch');
        s.value = 'painting tree';
        s.dispatchEvent(new Event('input'));
    });
    await ed.waitFor(
        () => /found|Nothing/.test(document.getElementById('placeCount').textContent + document.getElementById('placeResults').textContent),
        {
            what: 'the typed search',
        },
    );
    console.log(`"painting tree" typed: ${await ed.eval(() => document.getElementById('placeCount').textContent || 'none')}`);
    await list('tree');
    await ed.screenshot(join(out, 'place-chips-tree.png'));
} catch (err) {
    failures.push(err.stack);
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
} finally {
    if (ed.errors.length) console.log(`page errors:\n${ed.errors.join('\n')}`);
    await ed.close();
}
if (failures.length) {
    console.error(`FAIL\n${failures.join('\n')}`);
    process.exit(1);
}
console.log('ok');
