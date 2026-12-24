// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Stream with Water down a slope, on new areas: 10 m falling to 6 m, and a winding valley. Each is drawn once with Step
// down slopes off (one level, a deep trench) and once with it on: sections with their own water, a shallower trench, one undo.
// The stepped one opened again and applied is the same stream, and a level set by hand is kept.
// Run: node tests/browser/stream-steps.js [OUT] (README.md here): screenshots, and each area's file. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor();
const L = (f, arg) => ed.eval(f, arg);
const S = 0.625;
const LANDS = [
    {
        name: 'slope',
        tiles: 4,
        ground: x => 10 - 0.1 * x,
        points: [
            [5, 20],
            [35, 20],
        ],
        eye: [44, 17, 6],
        target: [16, 7, 20],
    },
    {
        name: 'valley',
        tiles: 8,
        // A valley winding down from 12 m in the west to 4 m in the east, its floor uneven, hills either side.
        ground: (x, y) => {
            const d = Math.abs(y - 40 - 9 * Math.sin(x / 13));
            return 12 - 8 * (x / 80) ** 1.3 + 0.35 * Math.sin(x / 4) + 7 * (1 - Math.exp(-((Math.max(0, d - 4) / 12) ** 2)));
        },
        points: [6, 16, 27, 40, 53, 64, 74].map(x => [x, 40 + 9 * Math.sin(x / 13)]),
        eye: [88, 34, 26],
        target: [36, 7, 40],
    },
];
/** How the stream lies along its line: the deepest cut, the levels in turn, and how much of it is wet. */
const lie = was =>
    L(async was => {
        const { curvePath } = await import(new URL('js/roads.js', document.baseURI)),
            a = window.landscaper.area(),
            c = a.curves.at(-1);
        let deepest = 0,
            wet = 0;
        const levels = [],
            path = curvePath(c.anchors);
        for (const p of path) {
            const k = Math.round(p.y / 0.625) * a.nx + Math.round(p.x / 0.625),
                w = a.waterLevel[k];
            deepest = Math.max(deepest, was[k] - a.heights[k]);
            if (Number.isNaN(w)) continue;
            wet++;
            if (levels.at(-1) !== w) levels.push(w);
        }
        return { deepest: +deepest.toFixed(2), wet: +(wet / path.length).toFixed(2), levels: levels.map(v => +v.toFixed(2)) };
    }, was);
// (its water without its bodies' ids: new ones each time it is cut)
const curve = () => L(() => ({ ...window.landscaper.area().curves.at(-1), water: null }));
const save = async name => writeFileSync(join(out, `${name}.json`), JSON.stringify(await L(() => window.landscaper.area().toJSON())));

try {
    for (const land of LANDS) {
        await ed.newArea(land.name, { tiles: land.tiles });
        const [nx, ny] = await L(() => [window.landscaper.area().nx, window.landscaper.area().ny]),
            h = new Float32Array(nx * ny);
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = land.ground(i * S, j * S);
        await ed.apply({ type: 'heights', heights: Buffer.from(h.buffer).toString('base64') });
        const got = {};
        for (const steps of [false, true]) {
            await ed.tool('draw');
            await ed.frameAll({ top: true });
            await ed.clickElement('#drawStream');
            await ed.setInput('#drawWidth', 5);
            await ed.setInput('#drawDepth', 1);
            await ed.setInput('#drawWet', true);
            await ed.setInput('#drawWaterDepth', 0.8);
            await ed.setInput('#drawSteps', steps);
            for (const [x, y] of land.points) await ed.clickGround(x, y);
            const note = await L(() => document.getElementById('drawStreamFit').textContent),
                shot = `${land.name}-${steps ? 'after' : 'before'}`;
            await ed.screenshot(join(out, `${shot}-panel.png`));
            await ed.press('Enter');
            await ed.waitFor(() => window.landscaper.area().curves.length === 1, { what: 'the stream cut' });
            await ed.drawn();
            got[steps] = await lie([...h]);
            console.log(`${shot}: ${JSON.stringify(got[steps])}\n  note: ${note}`);
            await save(shot);
            await L(
                ([eye, target]) => {
                    const v = window.landscaper.view,
                        sy = window.landscaper.area().sizeY;
                    v.controls.target.set(target[0], target[1], sy - target[2]);
                    v.camera.position.set(eye[0], eye[1], sy - eye[2]);
                    v.controls.update();
                },
                [land.eye, land.target],
            );
            await ed.settle(12);
            await ed.screenshot(join(out, `${shot}.png`), { view: true });
            if (steps) {
                assert.match(note, /steps down the slope in \d/);
                break;
            }
            assert.match(note, /Tick Step down slopes/);
            await ed.press('Control+z');
            await ed.waitFor(() => window.landscaper.area().curves.length === 0, { what: 'undone' });
        }
        assert.ok(got.true.levels.length > 2 && got.true.levels.every((l, k, v) => !k || l < v[k - 1]), 'its water only steps down');
        assert.ok(got.true.deepest < got.false.deepest * 0.75, `a shallower trench: ${got.true.deepest} for ${got.false.deepest}`);
    }

    // Opened again and applied as it is, it is the same stream; a level set by hand stays, the others too.
    const was = await curve(),
        [mx, my] = LANDS[1].points[3],
        step = was.anchors.findIndex(p => p.section?.level != null);
    await ed.frameAll({ top: true });
    await ed.clickGround(mx, my);
    await ed.waitFor(() => !document.getElementById('drawDelete').hidden, { what: 'the stream open' });
    assert.equal(await L(() => document.getElementById('drawSteps').checked), false, 'a saved stream keeps its steps');
    await ed.press('Enter');
    await ed.drawn();
    assert.deepEqual(await curve(), was, 'cut anew, the same');
    await ed.clickGround(mx, my);
    await ed.waitFor(() => !document.getElementById('drawDelete').hidden, { what: 'the stream open' });
    await ed.clickGround(was.anchors[step].x, was.anchors[step].y);
    const level = Math.round((was.anchors[step].section.level - 0.2) * 100) / 100;
    await ed.setInput('#drawSecLevel', level);
    await ed.press('Enter');
    await ed.drawn();
    const hand = await curve();
    assert.equal(hand.anchors[step].section.level, Math.fround(level), 'the level set by hand');
    assert.equal(hand.level, was.level);
    assert.equal(hand.anchors.length, was.anchors.length);
    assert.equal(hand.faces, was.faces, 'how it runs down its faces');
    await ed.press('Control+z');
    assert.deepEqual(await curve(), was);

    // One whose levels were all given by hand runs down a face only below a step.
    await L(() => delete window.landscaper.area().curves.at(-1).faces);
    await ed.clickGround(mx, my);
    await ed.waitFor(() => !document.getElementById('drawDelete').hidden, { what: 'the stream open' });
    await ed.press('Enter');
    await ed.drawn();
    assert.ok((await curve()).faces > 0, 'levels by hand: faces below its steps');
    console.log(`ok: streams step down their slopes; screenshots and area files in ${out}`);
    if (ed.errors.length) console.log(`the page's errors (not failures):\n  ${ed.errors.join('\n  ')}`);
} catch (err) {
    await ed.screenshot(join(out, 'failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
