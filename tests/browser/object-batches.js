// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Placed objects drawn in batches (js/objectbatch.js): trees and boulders put down on a new area are drawn as one batch per
// model mesh, their own meshes only picked; a move, Show > Trees and Ctrl+Z reach the batches; the view stops drawing when
// nothing changes. Screenshots before and after a move. Run: node tests/browser/object-batches.js [OUT] (README.md here). Exit 1
// on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const step = what => console.log(`step ${what}`);
const shot = async name => {
    await ed.frameOn(24, 24, 40);
    await ed.settle(20);
    await ed.screenshot(join(out, `object-batches-${name}.png`), { view: true });
};
/** The batches: [model meshes drawn as copies, copies in all], and each copy's place (x, z in view metres) by batch. */
const batches = () =>
    L(async () => {
        const v = window.landscaper.view;
        // (a frame for the batches to catch up)
        await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
        const m = new v.camera.matrix.constructor();
        const list = v.objectBatches.group.children.map(b => {
            const at = [];
            for (let k = 0; k < b.count; k++) {
                b.getMatrixAt(k, m);
                at.push([m.elements[12], m.elements[14]]);
            }
            return at;
        });
        let proxies = 0,
            drawnProxies = 0;
        for (const root of v.objectGroup.children)
            root.traverse(n => {
                if (!n.isMesh || root.userData.decal) return;
                proxies++;
                if (n.layers.test(v.camera.layers)) drawnProxies++;
            });
        return { batches: list.length, copies: list.reduce((s, a) => s + a.length, 0), places: list.flat(), proxies, drawnProxies };
    });
const pickAt = (x, y) =>
    L(
        ([x, y]) => {
            const v = window.landscaper.view,
                s = v.screenAt(x, y);
            return v.pickObject(s.x, s.y)?.id ?? null;
        },
        [x, y],
    );
const near = (places, x, z) => places.some(([px, pz]) => Math.hypot(px - x, pz - z) < 0.01);
try {
    step(1);
    await ed.newArea('batches', { tiles: 4 });
    const [tree, rock] = await L(async () => {
        const m = window.landscaper.view.models;
        await m.load();
        const pick = q => m.search(q, { limit: 50 }).results.map(p => p.model)[0];
        return [pick('tree'), pick('boulder')];
    });
    assert.ok(tree && rock, 'a tree and a boulder in the game');
    const ground = await L(() => window.landscaper.area().groundAt(24, 24));
    const values = [];
    for (let k = 0; k < 12; k++)
        values.push({
            id: 900 + k,
            model: k % 3 === 2 ? rock : tree,
            appearance: 0,
            x: 10 + (k % 4) * 9,
            y: 12 + Math.floor(k / 4) * 12,
            z: ground,
            bearing: k * 0.5,
            scale: 1,
        });
    await ed.apply({ type: 'add', list: 'objects', values });
    await ed.waitFor(
        () => {
            const v = window.landscaper.view;
            return !v.objectsLoading && v.objectGroup.children.filter(c => !c.userData.decal).length === 12;
        },
        { what: 'the objects drawn' },
    );
    await ed.tool('raise');
    const one = await batches();
    console.log('batches', one.batches, 'copies', one.copies, 'meshes', one.proxies);
    assert.equal(one.drawnProxies, 0, "the objects' own meshes aren't drawn");
    assert.equal(one.copies, one.proxies, 'every mesh of every object has its copy');
    assert.ok(one.batches < 12, `fewer batches than objects (${one.batches})`);
    await shot('1-placed');

    step('2 a click finds the object under it');
    assert.equal(await pickAt(values[4].x, values[4].y), values[4].id);

    step('3 a move reaches its copies, and Ctrl+Z takes it back');
    const sizeY = await L(() => window.landscaper.area().sizeY);
    const o = values[5];
    await ed.apply({ type: 'set', changes: [{ path: ['objects', { id: o.id }, 'x'], value: o.x + 3 }] });
    // (as the tools do: a set changes the object in place, which the view's redraw doesn't see)
    await L(id => window.landscaper.view.moveObject(window.landscaper.area().objects.find(q => q.id === id)), o.id);
    const moved = await batches();
    assert.ok(near(moved.places, o.x + 3, sizeY - o.y), 'a copy where it went');
    assert.ok(!near(moved.places, o.x, sizeY - o.y), 'none where it was');
    assert.equal(await pickAt(o.x + 3, o.y), o.id, 'picked where it went');
    await shot('2-moved');
    await ed.press('Control+z');
    await ed.waitFor(([id, x]) => window.landscaper.area().objects.find(q => q.id === id).x === x, { arg: [o.id, o.x], what: 'undo' });
    assert.ok(near((await batches()).places, o.x, sizeY - o.y), 'back where it was');

    step('4 Show > Trees hides their copies, and they pick as nothing');
    await ed.setInput('#showTrees', false);
    const hidden = await batches();
    const rocks = values.filter(v => v.model === rock).length;
    assert.ok(hidden.copies < one.copies, 'fewer copies drawn');
    assert.ok(near(hidden.places, values[2].x, sizeY - values[2].y), "a boulder's still drawn");
    assert.ok(!near(hidden.places, values[0].x, sizeY - values[0].y), "a tree's not");
    assert.equal(await pickAt(values[0].x, values[0].y), null, 'a hidden tree picks as nothing');
    assert.ok(rocks > 0);
    await ed.setInput('#showTrees', true);
    assert.equal((await batches()).copies, one.copies, 'all drawn again');

    step('5 idle, the view draws a few times a second, not every frame');
    const idle = await L(async () => {
        const r = window.landscaper.view.renderer,
            orig = r.render;
        let renders = 0,
            frames = 0,
            on = true;
        r.render = (...a) => {
            renders++;
            return orig.apply(r, a);
        };
        const tick = () => {
            frames++;
            if (on) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        await new Promise(ok => setTimeout(ok, 2000));
        on = false;
        r.render = orig;
        return { renders, frames };
    });
    console.log('idle 2 s:', idle);
    assert.ok(idle.renders <= Math.max(12, idle.frames / 2), `idle renders ${idle.renders} of ${idle.frames} frames`);
    console.log('ok');
} catch (err) {
    console.error(await ed.explain(err));
    process.exitCode = 1;
} finally {
    await ed.close();
}
