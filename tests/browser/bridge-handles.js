// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Bridge: an open bridge has a placeable's handles and keys. Over a gully, a plank bridge moved with G, turned with R
// and Q, widened with S, its deck raised with H, each undone with Ctrl+Z; moved east by dragging its east arrow, the model
// following the drag and built again where it was let go; turned to rope, it has no height (no arrow, H does nothing).
// Pictures in OUT. Run: node tests/browser/bridge-handles.js [OUT] (README.md here). Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const bridge = () => L(() => ({ ...window.landscaper.area().bridges[0] }));
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
const mid = b => [(b.from[0] + b.to[0]) / 2, (b.from[1] + b.to[1]) / 2];
const len = b => Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1]);
const bearing = b => (Math.atan2(b.to[1] - b.from[1], b.to[0] - b.from[0]) * 180) / Math.PI;
/** The handles shown: their kinds, and whether a transform is under way. */
const handles = () =>
    L(async () => {
        const t = (await import('/js/bridgetool.js')).bridgeHandles(),
            kinds = new Set();
        t.group?.traverse(m => m.userData.handle && kinds.add(m.userData.handle.kind));
        return { kinds: [...kinds].sort(), active: t.active };
    });
/** Where handle `kind` (`axis`) is on the page. */
const handleAt = (kind, axis) =>
    L(
        async ([kind, axis]) => {
            const t = (await import('/js/bridgetool.js')).bridgeHandles(),
                v = window.landscaper.view;
            t.group.updateMatrixWorld(true);
            let at = null;
            t.group.traverse(m => {
                const h = m.userData.handle;
                if (!at && h?.kind === kind && h.axis === axis && m.material?.visible !== false) {
                    const p = m.getWorldPosition(m.position.clone()).project(v.camera),
                        r = v.renderer.domElement.getBoundingClientRect();
                    at = { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
                }
            });
            return at;
        },
        [kind, axis],
    );
/** Bridge 0's model's turn and offset as the view draws it (posed while a handle moves it). */
const pose = () =>
    L(() => {
        const g = window.landscaper.view.bridgeGroup?.children.find(c => c.userData.bridge === window.landscaper.area().bridges[0].id);
        return g && { turn: g.rotation.y, x: g.position.x, y: g.position.y, z: g.position.z };
    });
const models = () => ed.waitFor(() => (window.landscaper.view.bridgeGroup?.children.length ?? 0) === 1, { what: 'the bridge model' });
/** The pointer on area point (x, y), with no button held. */
const hover = async (x, y) => {
    const s = await ed.screenPoint(x, y);
    await ed.page.mouse.move(s.x, s.y, { steps: 4 });
    await ed.settle(2);
};
/** Types `keys` one at a time, as the transform reads them. */
const type = async keys => {
    for (const k of keys) await ed.page.keyboard.press(k);
    await ed.settle(2);
};
try {
    await ed.newArea('handles', { tiles: 6 });
    await ed.apply({
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 30 },
            { x: 58, y: 30 },
        ],
        width: 10,
        depth: 3,
    });
    await ed.tool('draw');
    await ed.clickElement('#drawBridge');
    await ed.frameOn(30, 30, 50);
    await ed.dragGround([
        [26, 22],
        [26, 38],
    ]);
    await models();
    await ed.frameOn(28, 30, 30);
    const laid = await bridge();
    assert.deepEqual((await handles()).kinds, ['lift', 'move', 'rotate', 'scale'], 'a plank bridge has every handle');
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-handles.png'), { view: true });

    // G: moved 4 m east as the pointer goes; both ends, its length kept.
    await hover(26, 30);
    await ed.press('g');
    assert.equal((await handles()).active, true, 'G starts a move');
    await hover(30, 30);
    const posed = await pose();
    near(posed.x, 4, 0.5, 'the model follows the move');
    await ed.settle(2);
    near(
        await L(async () => (await import('/js/bridgetool.js')).bridgeHandles().group.position.x),
        mid(laid)[0] + posed.x,
        0.01,
        'the handles follow the move',
    );
    await ed.page.mouse.down();
    await ed.page.mouse.up();
    await ed.settle(2);
    let b = await bridge();
    near(mid(b)[0] - mid(laid)[0], 4, 0.5, 'moved east');
    near(mid(b)[1], mid(laid)[1], 0.3, 'not north');
    near(len(b), len(laid), 0.01, 'its length');
    near(b.from[0], b.to[0], 0.01, 'its ends both moved');
    await models();
    near((await pose()).x, 0, 1e-6, 'the model built where it was let go');
    near((await pose()).y, 0, 1e-6, 'at its own height');
    await ed.press('Control+z');
    near((await bridge()).from[0], laid.from[0], 0.01, 'Ctrl+Z puts it back');

    // R 30 Enter: turned 30° round its middle.
    await hover(26, 30);
    await ed.press('r');
    await type(['3', '0', 'Enter']);
    b = await bridge();
    near(bearing(b), bearing(laid) + 30, 0.2, 'turned 30°');
    near(mid(b)[0], mid(laid)[0], 0.01, 'round its middle');
    near(len(b), len(laid), 0.01, 'its length');
    // Q: 15° more, as one edit.
    await ed.press('q');
    near(bearing(await bridge()), bearing(laid) + 45, 0.2, 'Q turns 15°');
    await models();
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-handles-turned.png'), { view: true });
    await ed.press('Control+z');
    await ed.press('Control+z');
    near(bearing(await bridge()), bearing(laid), 0.01, 'both turns undone');

    // S 6 Enter: 6 m wide, Width shows it. H: its deck 2 m higher.
    await hover(26, 30);
    await ed.press('s');
    await type(['6', 'Enter']);
    assert.equal((await bridge()).width, 6);
    assert.equal(await L(() => document.getElementById('drawBridgeWidth').value), '6');
    await ed.press('h');
    await type([...String(Math.round((laid.deck + 2) * 10) / 10)]);
    near((await pose()).y, 2, 0.06, 'the model rises with its deck as the height is typed');
    await type(['Enter']);
    near((await bridge()).deck, laid.deck + 2, 0.06, 'the deck raised');
    await models();
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-handles-wide-high.png'), { view: true });

    // Esc cancels: it stays as it was.
    const before = await bridge();
    await hover(26, 30);
    await ed.press('g');
    await hover(34, 30);
    await ed.press('Escape');
    assert.deepEqual(await bridge(), before, 'Esc leaves it');
    near((await pose()).x, 0, 1e-6, 'and its model where it was');

    // The east arrow dragged: moved east only.
    const arrow = await handleAt('move', 'x'),
        to = await ed.screenPoint(31, 30);
    assert.ok(arrow, 'the east arrow shows');
    await ed.page.mouse.move(arrow.x, arrow.y);
    await ed.page.mouse.down();
    await ed.page.mouse.move(arrow.x + (to.x - arrow.x), arrow.y + (to.y - arrow.y) / 2, { steps: 8 });
    await ed.page.mouse.up();
    await ed.settle(2);
    b = await bridge();
    assert.ok(mid(b)[0] - mid(before)[0] > 1, `dragged east: ${mid(b)[0]} from ${mid(before)[0]}`);
    near(mid(b)[1], mid(before)[1], 0.01, 'the arrow moves it east only');

    // Rope: no height to give it.
    await ed.setInput('#drawBridgeStyle', 'rope');
    await ed.waitFor(() => window.landscaper.area().bridges[0].style === 'rope', { what: 'the bridge turned to rope' });
    await ed.waitFor(
        async () => {
            const t = (await import('/js/bridgetool.js')).bridgeHandles(),
                k = [];
            t.group?.traverse(m => m.userData.handle && k.push(m.userData.handle.kind));
            return k.length && !k.includes('lift');
        },
        { what: "a rope bridge's handles, with no height" },
    );
    await ed.press('h');
    assert.equal((await handles()).active, false, 'H does nothing to a rope bridge');
    await models();
    await ed.settle(10);
    await ed.screenshot(join(out, 'bridge-handles-rope.png'), { view: true });

    // Out of Bridge, the handles go.
    await ed.clickElement('#drawRoad');
    await ed.settle(2);
    assert.deepEqual((await handles()).kinds, [], 'no handles out of Bridge');
    console.log('bridge-handles: ok');
} catch (err) {
    await ed.explain(err);
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
