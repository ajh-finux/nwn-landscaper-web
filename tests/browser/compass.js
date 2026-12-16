// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The compass (js/compass.js): a plateau in the area's north half to see north by, the needle at four camera turns and from
// straight down, a click on it turning the view back to north, the pointer's metres in the status line, and the compass moved
// clear of the panels on the right, in a large and a small window. Run: node tests/browser/compass.js [OUT] (README.md here). Exit 1 on a
// failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const near = (a, b, what) => assert.ok(Math.abs(((a - b + 540) % 360) - 180) < 1.5, `${what}: ${a}° (want ${b}°)`);

for (const [width, height] of [
    [1600, 1000],
    [1024, 640],
]) {
    const ed = await openEditor({ width, height });
    const shot = name => ed.screenshot(join(out, `compass-${width}-${name}.png`));
    const heading = () => ed.eval(() => +document.getElementById('compass').dataset.heading);
    try {
        await ed.newArea('compass', { tiles: 6 });
        await ed.apply({
            type: 'curve',
            featureKind: 'cliff',
            anchors: [
                { x: 2, y: 36 },
                { x: 58, y: 36 },
                { x: 58, y: 58 },
                { x: 2, y: 58 },
            ],
            closed: true,
            width: 4,
            height: 8,
            falloff: 0.5,
            rough: 0,
        });
        await ed.frameAll();
        near(await heading(), 0, 'framed from the south');
        await shot('0-north');

        // Turned a quarter at a time (View.orbitBy, as Shift+arrows and the right drag turn it).
        for (const [i, want] of [
            [1, 270],
            [2, 180],
            [3, 90],
        ]) {
            await ed.eval(() => window.landscaper.view.orbitBy(Math.PI / 2, 0));
            await ed.settle();
            near(await heading(), want, `after ${i} quarter turns`);
            await shot(`${i}-turned-${want}`);
        }
        // An odd angle, tilted lower.
        await ed.eval(() => window.landscaper.view.orbitBy(0.6, 0.3));
        await ed.settle();
        const odd = await heading();
        await shot(`4-odd-${Math.round(odd)}`);

        // The click turns the view to face north, keeping what it looks at.
        const target = await ed.eval(() => window.landscaper.view.controls.target.toArray());
        await ed.clickElement('#compass');
        await ed.waitFor(() => Math.abs(((+document.getElementById('compass').dataset.heading + 180) % 360) - 180) < 0.5, {
            what: 'the view facing north after the click',
        });
        const after = await ed.eval(() => window.landscaper.view.controls.target.toArray());
        assert.ok(
            after.every((v, k) => Math.abs(v - target[k]) < 1e-3),
            `the view looks at the same point: ${after} vs ${target}`,
        );
        await shot('5-clicked');

        // Straight down (Home), turned: the needle still points north.
        await ed.eval(() => window.landscaper.view.orbitBy(-Math.PI / 2, 0));
        await ed.press('Home');
        await ed.settle();
        near(await heading(), 90, 'straight down, facing east');
        await shot('6-top-east');

        // The pointer's ground position, in metres, is the status line's.
        await ed.frameAll({ top: true });
        const p = await ed.screenPoint(20, 45);
        await ed.page.mouse.move(p.x, p.y);
        const status = await ed.waitFor(
            () => /x \d/.test(document.getElementById('statusPos').textContent) && document.getElementById('statusPos').textContent,
            {
                what: 'the pointer position in the status line',
            },
        );
        const m = status.match(/x ([\d.]+) m · y ([\d.]+) m/);
        assert.ok(m && Math.abs(+m[1] - 20) < 1 && Math.abs(+m[2] - 45) < 1, `the status line's metres: ${status}`);
        await shot('7-pointer');

        // Clear of the panels on the right: the report, the inspector, an open piece's panel.
        await ed.eval(() => {
            document.getElementById('reportBody').textContent = 'A long report. '.repeat(120);
        });
        for (const id of ['report', 'inspector', 'openPanel']) {
            await ed.eval(id => {
                document.getElementById(id).hidden = false;
            }, id);
            await ed.settle();
            const [c, r] = await ed.eval(
                id =>
                    ['compass', id].map(e => {
                        const b = document.getElementById(e).getBoundingClientRect();
                        return { l: b.left, r: b.right, t: b.top, b: b.bottom };
                    }),
                id,
            );
            assert.ok(c.r <= r.l || c.b <= r.t, `the compass is clear of #${id}: ${JSON.stringify([c, r])}`);
            await shot(`8-${id}`);
            await ed.eval(id => {
                document.getElementById(id).hidden = true;
            }, id);
        }
        console.log(`${width}×${height}: ok (odd angle ${odd}°, status "${status}")`);
    } catch (err) {
        await ed.screenshot(join(out, `compass-${width}-failed.png`)).catch(() => {});
        await ed.close();
        throw err;
    }
    await ed.close();
}
