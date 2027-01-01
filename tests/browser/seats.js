// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The arrows on seats: chairs, a two-sided bench and a seat with no use point turned several ways as things and as placeables from
// Place, one of them baked, one a barrel. Checks which have an arrow, that it turns with its seat, a raise too far and undo, what the pointer
// over it says, that Show hides them, and what 100 of them cost a frame. Needs the game (README.md here).
//
//   node tests/browser/seats.js [OUT]
//
// Exit 1 on a failure, with failed.png.

import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out', 'seats'));
mkdirSync(out, { recursive: true });
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const quarter = Math.PI / 2;
/** Every arrow drawn: [east, north, the way it points in degrees, whether it is the broken one]. */
const arrows = () =>
    L(() => {
        const { view } = window.landscaper;
        return view.seatArrows.drawn
            .flat()
            .map(({ position: p, faces: f }) => [
                Math.round(p.x),
                Math.round(view.area.sizeY - p.z),
                (Math.round((f.bearing * 180) / Math.PI) + 360) % 360,
                f.fixed,
            ])
            .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    });
const add = (list, items) => ed.apply({ type: 'add', list, values: items });
try {
    await ed.newArea('seats', { tiles: 4 });
    const thing = (id, blueprint, x, y, bearing, more = {}) => ({ id, kind: 'placeable', blueprint, x, y, bearing, ...more });
    const loose = { fields: { Static: 0 } };
    await add('things', [
        ...[0, 1, 2, 3].map(k => thing(k + 1, 'plc_chair', 10 + 3 * k, 10, k * quarter)),
        thing(5, 'x0_largebench', 10, 14, quarter / 2, loose),
        thing(6, 'x0_ottoman', 13, 14, quarter, loose),
        thing(7, 'plc_chair', 16, 14, quarter, { scale: 1.6, roll: 0.3 }),
        thing(8, 'plc_barrel', 19, 14, 0),
        thing(9, 'x0_chair2', 22, 14, 0),
    ]);
    const o = (id, x, bearing, baked) => ({ id, model: 'plc_x01', appearance: 178, x, y: 18, z: 0, bearing, scale: 1, solid: true, baked });
    const z = await L(() => window.landscaper.area().floorAt(10, 18));
    await add(
        'objects',
        [o(1, 10, 0, false), o(2, 14, quarter, false), o(3, 18, 0, true)].map(x => ({ ...x, z })),
    );
    await ed.tool('things');
    await ed.waitFor(() => window.landscaper.view.seatArrows.drawn.flat().length === 9, { what: 'nine arrows', timeout: 60000 });
    const want = [
        [10, 10, 270, false],
        [13, 10, 0, false],
        [16, 10, 90, false],
        [19, 10, 180, false],
        [10, 14, 313, false],
        [13, 14, 0, true],
        [16, 14, 0, false],
        [10, 18, 270, false],
        [14, 18, 0, false],
    ];
    assert.deepEqual(await arrows(), want, 'the barrel, the static chair and the baked bench have none');
    await ed.frameOn(16, 14, 17);
    await ed.settle(6);
    await ed.screenshot(join(out, '1-arrows.png'));

    // The pointer over the broken arrow says why; over bare ground nothing.
    const title = async (x, y, up) => {
        const p = await L(
            ([px, py, h]) => {
                const { view } = window.landscaper,
                    r = view.renderer.domElement.getBoundingClientRect();
                const v = view.seatArrows.group.position.clone().set(px, view.area.floorAt(px, py) + h, view.area.sizeY - py);
                v.project(view.camera);
                return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
            },
            [x, y, up],
        );
        await ed.page.mouse.move(p.x, p.y);
        return L(() => window.landscaper.view.renderer.domElement.title);
    };
    assert.match(await title(13.9, 14, 0.5), /always faces east/);
    assert.equal(await title(24, 20, 0), '');

    // Turned by its handles, a seat's arrow turns with it before it is let go, and undo takes it back.
    await L(() => window.landscaper.things.pick(1));
    await ed.waitFor(() => /A sitter faces south/.test(document.getElementById('thingProps').textContent), { what: 'the words' });
    assert.ok(await L(() => window.landscaper.things.transformer.begin('rotate')), 'the handles turn it');
    for (const key of ['4', '5']) await ed.page.keyboard.press(key);
    await ed.settle(3);
    assert.deepEqual((await arrows())[0], [10, 10, 315, false], 'while it is turned');
    await ed.page.keyboard.press('Enter');
    await ed.settle(3);
    assert.deepEqual((await arrows())[0], [10, 10, 315, false], 'turned');
    await ed.screenshot(join(out, '2-turned.png'));
    await ed.press('Control+z');
    await ed.settle(3);
    assert.deepEqual((await arrows())[0], [10, 10, 270, false], 'undone');

    // Raised from its properties: its arrow goes up with it, until its use point, left on the ground, is too far below it (60
    // degrees: 0.61 m over a chair's). Then it is the broken one, always east, until undo.
    const heights = () => L(() => window.landscaper.view.seatArrows.drawn.flat().map(s => s.position.y));
    const ground = Math.max(...(await heights()));
    const raised = async (m, faces, says, shot) => {
        await ed.setInput('#thingRaise', String(m));
        await ed.waitFor(w => new RegExp(w).test(document.getElementById('thingProps').textContent), { arg: says, what: says });
        await ed.settle(3);
        assert.deepEqual((await arrows())[0], [10, 10, ...faces], `raised ${m} m`);
        assert.ok(Math.abs(Math.max(...(await heights())) - ground - m) < 1e-3, `drawn ${m} m up`);
        await ed.screenshot(join(out, shot));
    };
    await ed.frameOn(12, 10, 8);
    await raised(0.5, [270, false], 'A sitter faces south', '3-raised-blue.png');
    await raised(0.7, [0, true], 'too high over the ground', '4-raised-east.png');
    await ed.press('Control+z');
    await ed.waitFor(() => /A sitter faces south/.test(document.getElementById('thingProps').textContent), { what: 'the words again' });
    await ed.settle(3);
    assert.deepEqual((await arrows())[0], [10, 10, 270, false], 'its raise undone');
    await ed.press('Control+z');
    await ed.settle(3);

    // Show hides them, and the browser remembers.
    await ed.clickElement('#showSeats');
    await ed.settle(3);
    assert.deepEqual(await arrows(), []);
    assert.equal(await L(() => localStorage.getItem('landscaper.seats')), 'off');
    await ed.clickElement('#showSeats');

    // 100 seats: what a redraw and a frame cost with the arrows and without.
    await add(
        'things',
        Array.from({ length: 93 }, (_, k) => thing(100 + k, 'plc_chair', 3 + (k % 12) * 3, 22 + Math.floor(k / 12) * 2, k)),
    );
    await ed.waitFor(() => window.landscaper.view.seatArrows.drawn.flat().length === 102, { what: '102 arrows', timeout: 60000 });
    await ed.frameAll();
    await ed.settle(6);
    await ed.screenshot(join(out, '5-hundred.png'));
    const cost = await L(() => {
        const { view } = window.landscaper,
            gl = view.renderer.getContext(),
            px = new Uint8Array(4);
        const middle = t => Math.round(t.sort((a, b) => a - b)[t.length >> 1] * 100) / 100;
        const time = f => {
            const at = performance.now();
            f();
            return performance.now() - at;
        };
        // The frame's own work here (`submit`) and with the picture drawn (`frame`), turn about, so a busy machine slows both alike.
        const cost = shown => ({ shown, submit: [], frame: [], draws: 0 });
        const on = cost(true),
            off = cost(false);
        for (let k = 0; k < 9; k++)
            for (const c of [on, off]) {
                view.seatArrows.group.visible = c.shown;
                const submit = time(() => view.renderer.render(view.scene, view.camera));
                c.submit.push(submit);
                c.frame.push(submit + time(() => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)));
                c.draws = view.renderer.info.render.calls;
            }
        view.seatArrows.group.visible = true;
        for (const c of [on, off]) for (const k of ['submit', 'frame']) c[k] = middle(c[k]);
        on.update = middle(Array.from({ length: 15 }, () => time(() => view.updateSeats())));
        return { on, off };
    });
    console.log(`102 seats, ms: ${JSON.stringify(cost)}`);
    assert.ok(cost.on.draws - cost.off.draws <= 2, 'two draws at most');
    console.log(`ok: ${out}`);
} catch (err) {
    console.error(err);
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    await ed.close();
}
