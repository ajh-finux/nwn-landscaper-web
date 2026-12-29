// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Place > Level the ground under it (pads.js): a building placed on a slope with it off, then on at 100% and at 50% from its
// panel, moved, taken out and put back with undo. Each step checks the ground (flat at the door's height under it, given back
// when it goes) and takes a picture of its door from a person's height. Needs the game (README.md here). Run:
// node tests/browser/level-ground.js [OUT]. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const MODEL = '@building:thatch1';
const SPACING = 0.625;
const object = () => L(() => window.landscaper.area().objects[0] ?? null);
const heights = () => L(() => Array.from(window.landscaper.area().heights));
const groundAt = (x, y) => L(([x, y]) => window.landscaper.area().groundAt(x, y), [x, y]);

/** Its door in the area (metres) and the way it faces out: across the door's own bearing (`turn`, model radians), away from
 *  the building's middle. */
function doorOf(o, door, turn = null) {
    const c = Math.cos(o.bearing),
        s = Math.sin(o.bearing);
    const at = [o.x + (c * door[0] - s * door[1]) * o.scale, o.y + (s * door[0] + c * door[1]) * o.scale];
    let n = turn === null ? [door[0], door[1]] : [Math.sin(turn), -Math.cos(turn)];
    if (n[0] * door[0] + n[1] * door[1] < 0) n = [-n[0], -n[1]];
    const d = Math.hypot(...n) || 1;
    return { at, out: [(c * n[0] - s * n[1]) / d, (s * n[0] + c * n[1]) / d] };
}

/** A picture of building `o`'s door (model metres `door`, bearing `turn`) from 8 m out and a little to the side, at a person's
 *  eye height, with nothing selected. */
async function door(name, o, door, turn) {
    const { at, out: n } = doorOf(o, door, turn);
    const g = await groundAt(...at);
    await ed.press('Escape');
    await L(
        ([at, n, g]) => {
            const v = window.landscaper.view,
                sy = window.landscaper.area().sizeY;
            const eye = [at[0] + n[0] * 8 - n[1] * 3, at[1] + n[1] * 8 + n[0] * 3];
            const ge = window.landscaper.area().groundAt(...eye);
            v.controls.target.set(at[0], g + 0.8, sy - at[1]);
            v.camera.position.set(eye[0], ge + 1.7, sy - eye[1]);
            v.controls.update();
        },
        [at, n, g],
    );
    await ed.drawn();
    await ed.settle(8);
    await ed.screenshot(join(out, `level-${name}.png`));
    // (selected again, for the panel)
    await L(async () => {
        const a = window.landscaper.area();
        if (a.objects[0]) (await import('./js/place.js')).selectObject(a.objects[0]);
    });
}

/** Whether (x, y) is inside polygon `poly`. */
function inside(poly, x, y) {
    let any = false;
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
        const [xa, ya] = poly[k],
            [xb, yb] = poly[j];
        if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) any = !any;
    }
    return any;
}

/** The heights of the samples under building `o`'s outline (model metres `outline`). */
function under(o, outline, hs, nx) {
    const xs = outline.map(p => p[0]),
        ys = outline.map(p => p[1]);
    const out = [];
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += 0.5)
        for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.5) {
            if (!inside(outline, x, y)) continue;
            const c = Math.cos(o.bearing),
                s = Math.sin(o.bearing);
            const ax = o.x + (c * x - s * y) * o.scale,
                ay = o.y + (s * x + c * y) * o.scale;
            out.push(hs[Math.round(ay / SPACING) * nx + Math.round(ax / SPACING)]);
        }
    return out;
}

try {
    await ed.newArea('padlevel', { tiles: 8 });
    // (the notice about software rendering lies over the ground)
    await L(() => document.querySelector('#softGpu button')?.click());
    // A slope: up 1 in 5 to the east and 1 in 10 to the north, 2 m at the south-west corner.
    const nx = await L(() => window.landscaper.area().nx);
    const ny = await L(() => window.landscaper.area().ny);
    const slope = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) slope[j * nx + i] = 2 + i * SPACING * 0.2 + j * SPACING * 0.1;
    await ed.apply({ type: 'heights', heights: Buffer.from(slope.buffer).toString('base64') });
    const ground = await heights();
    await ed.tool('place');
    await L(() => {
        const from = document.getElementById('placeFrom');
        from.value = 'buildings';
        document.getElementById('placeSearch').value = 'thatched';
        from.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(m => !!document.querySelector(`#placeResults [data-model="${m}"]`), { arg: MODEL, what: 'the cottage' });
    await L(m => {
        document.querySelector(`#placeResults [data-model="${m}"]`).click();
        document.getElementById('placeRandom').checked = false;
        document.getElementById('placeLevel').checked = false;
    }, MODEL);
    const flat = await L(async m => {
        const f = await window.landscaper.view.models.flat(m);
        return { doors: f.doors ?? null };
    }, MODEL);
    assert.ok(flat.doors?.length, `the engine gives the cottage's door: ${JSON.stringify(flat.doors)}`);

    // 1. Off: it stands on the lowest ground under it, its door over the slope.
    await ed.frameOn(30, 30, 30);
    await ed.clickGround(30, 30);
    await ed.waitFor(() => window.landscaper.area().objects.length === 1, { what: 'placed' });
    let o = await object();
    assert.equal(o.level, undefined, 'off by default');
    assert.deepEqual(await heights(), ground, 'off: the ground as it was');
    const shape = await L(async m => {
        const { padShape } = await import('./js/pads.js');
        return padShape(await window.landscaper.view.models.flat(m));
    }, MODEL);
    assert.ok(shape.door, 'a door at its ground');
    const turn = flat.doors.find(d => Math.abs(d[0] - shape.door[0]) < 0.01 && Math.abs(d[1] - shape.door[1]) < 0.01)?.[3] ?? null;
    await door('off', o, shape.door, turn);

    // 2. On at 100%, from the panel with it selected: flat under it at the height of the ground at its door, and it stands there.
    await ed.clickGround(30, 30);
    await ed.waitFor(() => window.landscaper.view.selected?.id === window.landscaper.area().objects[0].id, { what: 'selected' });
    await L(() => {
        document.getElementById('placeLevelAmount').value = '100';
        const c = document.getElementById('placeLevel');
        c.checked = true;
        c.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(() => !!window.landscaper.area().objects[0].levelled, { what: 'levelled' });
    o = await object();
    const level = o.levelled.level,
        doorAt = doorOf(o, shape.door).at;
    const slopeAt = (x, y) => 2 + x * 0.2 + y * 0.1;
    assert.ok(Math.abs(level - slopeAt(...doorAt)) < 0.05, `the level ${level} is the ground at its door ${slopeAt(...doorAt)}`);
    assert.ok(Math.abs(o.z - level) < 0.002, `it stands at ${o.z}, its pad at ${level}`);
    let hs = await heights();
    const flatUnder = under(o, shape.outline, hs, nx);
    assert.ok(
        flatUnder.every(h => Math.abs(h - level) < 1e-4),
        `flat under it: ${Math.min(...flatUnder)} to ${Math.max(...flatUnder)}`,
    );
    const levelled = hs;
    await door('100', o, shape.door, turn);
    await ed.frameOn(30, 30, 40);
    await ed.screenshot(join(out, 'level-100-above.png'));

    // 3. At 50%: half way to the level under it, its doorstep still at it.
    await L(() => {
        const s = document.getElementById('placeLevelAmount');
        s.value = '50';
        s.dispatchEvent(new Event('input'));
        s.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(() => window.landscaper.area().objects[0].level?.amount === 0.5, { what: 'half level' });
    await ed.waitFor(() => !!window.landscaper.area().objects[0].levelled, { what: 'laid again' });
    o = await object();
    hs = await heights();
    assert.ok(Math.abs((await groundAt(...doorAt)) - level) < 0.01, 'the doorstep at the level');
    const halfUnder = under(o, shape.outline, hs, nx);
    assert.ok(Math.max(...halfUnder) - Math.min(...halfUnder) > 0.3, 'not flat under it at 50%');
    await door('50', o, shape.door, turn);

    // 4. Moved 25 m east (its panel), past its old pad's edge: the ground where it was is back, and it levels where it is now.
    await L(() => {
        const s = document.getElementById('placeLevelAmount');
        s.value = '100';
        s.dispatchEvent(new Event('input'));
        s.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(() => window.landscaper.area().objects[0].level?.amount === 1, { what: 'level again' });
    await L(() => {
        const x = document.getElementById('objX');
        x.value = String(window.landscaper.area().objects[0].x + 25);
        x.dispatchEvent(new Event('change'));
    });
    await ed.waitFor(() => window.landscaper.area().objects[0].x > 50, { what: 'moved' });
    o = await object();
    hs = await heights();
    const oldPlace = under({ ...o, x: o.x - 25 }, shape.outline, hs, nx),
        slopeThere = under({ ...o, x: o.x - 25 }, shape.outline, ground, nx);
    assert.deepEqual(oldPlace, slopeThere, 'where it stood, the ground is back');
    const movedUnder = under(o, shape.outline, hs, nx);
    assert.ok(
        movedUnder.every(h => Math.abs(h - o.levelled.level) < 1e-4),
        'flat where it is now',
    );
    await door('moved', o, shape.door, turn);
    await ed.frameOn(42, 30, 55);
    await ed.screenshot(join(out, 'level-moved-above.png'));

    // 5. Taken out (Delete): the ground is as it was before it was placed. Undo puts it back, levelled.
    await ed.press('Delete');
    await ed.waitFor(() => window.landscaper.area().objects.length === 0, { what: 'taken out' });
    assert.deepEqual(await heights(), ground, 'taken out: the ground as it was');
    await ed.drawn();
    await ed.frameOn(42, 30, 55);
    await ed.screenshot(join(out, 'level-deleted-above.png'));
    await ed.press('Control+z');
    await ed.waitFor(() => window.landscaper.area().objects.length === 1, { what: 'undone' });
    o = await object();
    assert.ok(o.levelled && o.x > 50, 'back, with its pad');
    assert.ok(
        under(o, shape.outline, await heights(), nx).every(h => Math.abs(h - o.levelled.level) < 1e-4),
        'levelled again',
    );
    assert.notDeepEqual(await heights(), levelled, 'where it was moved to');
    // (saved and read back: the engine keeps its pad)
    await ed.saved();
    console.log('level-ground: all checks passed; pictures in', out);
} catch (err) {
    console.error(err);
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    process.exitCode = 1;
} finally {
    await ed.close();
}
