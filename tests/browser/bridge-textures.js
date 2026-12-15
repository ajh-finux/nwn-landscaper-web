// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge: a bridge's own textures. A rope bridge over a gully shows a row for its slats, rope and posts, each its
// style's own with a swatch; a click on the slats opens a picker of the game's textures as thumbnails, planks and woods first;
// a search narrows it, and a click on a lighter wood saves it, sends it to the engine and draws it on the model. Escape closes
// the picker; × and Ctrl+Z put the style's back. Planks show Deck and Wood, a stone arch Paving and Stone. Pictures in OUT. Run: node tests/browser/bridge-textures.js [OUT]
// (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const bridge = () => L(() => structuredClone(window.landscaper.area().bridges[0]));
/** The texture fields shown: each one's part, label, placeholder and value. */
const fields = () =>
    L(() =>
        [...document.querySelectorAll('#drawBridgeTextures input')].map(i => [
            i.id.replace('drawBridgeTex-', ''),
            i.closest('.bridge-texture').querySelector('span').textContent,
            i.placeholder,
            i.value,
        ]),
    );
/** Waits until the view shows the engine's model of bridge 0 as it now is, and gives the textures it is drawn with. */
const modelTextures = () =>
    ed.waitFor(
        async () => {
            const v = window.landscaper.view,
                a = window.landscaper.area(),
                q = (await import('/js/bridges.js')).bridgeQuery(a, a.bridges[0]),
                g = await v.bridgeModels?.get(q);
            if (!g || v.bridgeGroup.children[0] !== g) return null;
            // (every texture come: one still loading has no image yet)
            const names = [];
            let waiting = false;
            g.traverse(m => {
                if (!m.material?.map) return;
                const src = m.material.map.image?.src ?? '';
                if (src) names.push(decodeURIComponent(src.split('/api/texture/')[1]));
                else waiting = true;
            });
            return names.length && !waiting ? names : null;
        },
        { what: "the bridge's model as it now is", timeout: 60000 },
    );
/** Opens part `part`'s picker and gives the textures its thumbnails offer, once they have come. */
const openPicker = async part => {
    await ed.page.locator(`#drawBridgeTex-${part}`).locator('xpath=..').locator('.bridge-texture-pick').click();
    return ed.waitFor(
        () => {
            const t = [...document.querySelectorAll('.bridge-picker-tile')].map(b => b.dataset.texture);
            return t.length > 1 ? t : null;
        },
        { what: 'the picker filled' },
    );
};
/** Waits until every thumbnail the picker shows has come. */
const thumbnailsCome = () =>
    ed.waitFor(
        () => {
            const g = document.querySelector('.bridge-picker-grid'),
                imgs = [...g.querySelectorAll('img')],
                box = g.getBoundingClientRect();
            const seen = imgs.filter(i => i.getBoundingClientRect().top < box.bottom);
            return seen.length && seen.every(i => i.complete && i.naturalWidth > 0);
        },
        { what: "the picker's thumbnails" },
    );
const look = async name => {
    await L(() => {
        const v = window.landscaper.view,
            sy = window.landscaper.area().sizeY;
        v.controls.target.set(30, 3, sy - 30);
        v.camera.position.set(42, 9, sy - 18);
        v.controls.update();
    });
    await ed.settle(20);
    await ed.screenshot(join(out, `${name}.png`), { view: true });
};
try {
    await ed.newArea('textures', { tiles: 6 });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 30 },
            { x: 58, y: 30 },
        ],
        width: 12,
        depth: 4,
    });
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.setInput('#drawBridgeStyle', 'rope');
    assert.deepEqual(await fields(), [
        ['deck', 'Slats', 'tin01_plank', ''],
        ['rope', 'Rope', 'plc_rope01', ''],
        ['wood', 'Posts', 'tcm02_wood01', ''],
    ]);
    await ed.frameOn(30, 30, 50);
    await ed.dragGround([
        [30, 20],
        [30, 40],
    ]);
    assert.equal((await bridge()).style, 'rope');
    assert.equal('textures' in (await bridge()), false, 'none of its own');
    assert.deepEqual([...new Set(await modelTextures())].sort(), ['plc_rope01', 'tcm02_wood01', 'tin01_plank']);
    await look('bridge-textures-rope');

    // The slats' picker: the style's own first, then the game's planks and woods as thumbnails, small ones.
    const offered = await openPicker('deck');
    assert.equal(offered[0], '', "the style's own first");
    assert.ok(offered.includes('tcm02_planks01') && offered.includes('ttr01_wood02'), JSON.stringify(offered));
    assert.ok(!offered.some(n => n.startsWith('po_')), 'no portraits');
    await thumbnailsCome();
    assert.equal(await L(() => document.querySelector('.bridge-picker-tile img').naturalWidth), 64, 'thumbnails, not the full texture');
    await ed.screenshot(join(out, 'bridge-textures-picker.png'));

    // A search narrows it; a click takes a far lighter wood than the style's: saved, and the model drawn with it.
    await ed.page.locator('.bridge-picker-search').fill('ttr01');
    await ed.waitFor(
        () => {
            const t = [...document.querySelectorAll('.bridge-picker-tile')].map(b => b.dataset.texture);
            return t.length && t.every(n => n.includes('ttr01')) && t.includes('ttr01_wood02');
        },
        { what: 'the search narrowed to ttr01' },
    );
    await thumbnailsCome();
    await ed.screenshot(join(out, 'bridge-textures-search.png'));
    await ed.page.locator('.bridge-picker-tile[data-texture="ttr01_wood02"]').click();
    await ed.waitFor(() => window.landscaper.area().bridges[0].textures?.deck === 'ttr01_wood02', { what: 'the slats saved' });
    assert.equal(await L(() => !document.querySelector('.bridge-picker')), true, 'the picker closed');
    assert.deepEqual((await bridge()).textures, { deck: 'ttr01_wood02' });
    assert.deepEqual([...new Set(await modelTextures())].sort(), ['plc_rope01', 'tcm02_wood01', 'ttr01_wood02']);
    assert.equal(
        await L(() => {
            const row = document.querySelector('#drawBridgeTex-deck').closest('.bridge-texture');
            return [row.querySelector('img').src.includes('ttr01_wood02'), row.querySelector('.bridge-texture-name').textContent];
        }).then(([src, name]) => src && name),
        'ttr01_wood02',
        'its swatch and name show it',
    );
    await look('bridge-textures-light-slats');

    // Escape closes a picker without changing anything.
    await openPicker('rope');
    await ed.press('Escape');
    assert.equal(await L(() => !document.querySelector('.bridge-picker')), true);
    assert.deepEqual((await bridge()).textures, { deck: 'ttr01_wood02' });

    // Ctrl+Z: the style's slats again; the picker's choice again, then × puts the style's back.
    await ed.press('Control+z');
    assert.equal('textures' in (await bridge()), false);
    assert.equal(await L(() => document.getElementById('drawBridgeTex-deck').value), '');
    await ed.press('Control+y');
    await ed.waitFor(() => window.landscaper.area().bridges[0].textures?.deck === 'ttr01_wood02', { what: 'redone' });
    await ed.page.locator('#drawBridgeTex-deck').locator('xpath=..').locator('.bridge-texture-reset').click();
    await ed.waitFor(() => !('textures' in window.landscaper.area().bridges[0]), { what: "× put the style's back" });

    // Other styles' parts.
    await ed.setInput('#drawBridgeStyle', 'planks');
    assert.deepEqual(
        (await fields()).map(f => f.slice(0, 3)),
        [
            ['deck', 'Deck', 'tin01_plank'],
            ['wood', 'Wood', 'tcm02_wood01'],
        ],
    );
    await ed.setInput('#drawBridgeStyle', 'arch');
    assert.deepEqual(
        (await fields()).map(f => f.slice(0, 3)),
        [
            ['deck', 'Paving', 'tcm02_cobble01'],
            ['stone', 'Stone', 'trm02_wall01'],
        ],
    );
    await ed.screenshot(join(out, 'bridge-textures-panel.png'));
    console.log('bridge-textures: ok');
} catch (err) {
    await ed.explain(err);
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
