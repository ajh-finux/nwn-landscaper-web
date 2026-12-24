// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The pointer over a place something can go: a gate chosen lights its opening on the wall, the Entrance tool its mouth on a
// slope, a door the wall of a room. Usage: node tests/browser/hover.js [folder for the pictures]

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openEditor } from './driver.js';

const out = process.argv[2],
    ed = await openEditor(),
    look = () =>
        ed.eval(() => ({
            cursor: window.landscaper.view.renderer.domElement.style.cursor,
            spots: JSON.parse(window.landscaper.view.spotsKey ?? 'null')?.[1] ?? null,
        })),
    over = async (x, y) => {
        const s = await ed.screenPoint(x, y, { tolerance: 30 });
        await ed.page.mouse.move(s.x, s.y);
        await ed.settle(2);
        return look();
    },
    picture = name => (out ? ed.screenshot(join(out, `hover-${name}.png`), { view: true }) : null);

try {
    await ed.newArea('hover', { tiles: 4 });
    await ed.apply({
        type: 'wall',
        wall: {
            points: [
                [10, 14],
                [28, 14],
            ],
            height: 1.2,
            style: 'coursed',
            cap: 'broad',
            seed: 3,
        },
    });
    await ed.waitFor(() => window.landscaper.view.wallGroup?.children.length === 1, { what: 'the wall', timeout: 60000 });
    await ed.eval(() => document.querySelector('#toolButtons [data-tool="draw"]').click());
    await ed.eval(() => document.getElementById('drawWall').click());
    await ed.frameOn(19, 14, 16);
    assert.equal((await over(19, 14)).cursor, 'pointer');
    assert.equal((await over(19, 10)).cursor, 'crosshair');
    await ed.clickGround(19, 14);
    assert.equal((await over(19, 14)).cursor, 'move');
    await ed.eval(() => document.getElementById('drawGateField').click());
    let r = await over(22, 14);
    assert.equal(r.cursor, 'pointer');
    assert.ok(r.spots.at && !r.spots.bad);
    await picture('gate');
    r = await over(19, 10);
    assert.deepEqual(r, { cursor: 'default', spots: null });

    // A slope to carve an entrance into.
    await ed.eval(() => {
        const a = window.landscaper.area();
        for (let j = 0; j < a.ny; j++)
            for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + Math.max(0, Math.min(6, (j - 34) * 0.4));
        window.landscaper.view.markDirty({ i0: 0, j0: 0, i1: a.nx - 1, j1: a.ny - 1 });
    });
    await ed.eval(() => document.querySelector('#toolButtons [data-tool="entrance"]').click());
    await ed.frameOn(15, 24, 24);
    r = await over(15, 24);
    assert.equal(r.cursor, 'crosshair');
    assert.ok(r.spots.at);
    await picture('entrance');
    await ed.eval(() => document.querySelector('#toolButtons [data-tool="paint"]').click());
    assert.equal((await look()).spots, null);

    // A door to a room's wall.
    await ed.newArea('hoverin', { tiles: 4, start: 'interior' });
    await ed.apply({ type: 'room', from: { x: 10, y: 10 }, to: { x: 30, y: 30 }, texture: 'dirt' });
    const wall = await ed.eval(async () => {
        const a = window.landscaper.area(),
            { roomWallAt } = await import('/js/doorways.js');
        for (let y = a.sizeY - 1; y > 1; y -= 0.25) {
            const at = roomWallAt(a, { x: a.sizeX / 2, y });
            if (at) return at;
        }
        return null;
    });
    assert.ok(wall, 'the room has a wall');
    await ed.eval(() => document.querySelector('#toolButtons [data-tool="things"]').click());
    await ed.eval(() => document.querySelector('#thingKinds [data-kind="door"]').click());
    await ed.waitFor(() => document.querySelector('#thingResults button'), { what: 'a door to pick', timeout: 60000 });
    await ed.eval(() => document.querySelector('#thingResults button').click());
    await ed.frameOn(wall.x, wall.y - 0.4, 14);
    r = await over(wall.x, wall.y - 0.4);
    assert.equal(r.cursor, 'pointer');
    assert.ok(r.spots.at);
    await picture('room');
    const s = await ed.screenPoint(wall.x, wall.y - 0.4, { tolerance: 30 });
    await ed.page.mouse.click(s.x, s.y);
    await ed.settle(20);
    const t = await ed.eval(() => window.landscaper.area().things[0]);
    assert.ok(Math.abs(t.y - wall.y) < 0.02 && Math.abs(Math.cos(t.bearing)) > 0.99, JSON.stringify([t, wall]));
    await picture('room-door');
    console.log('ok');
} finally {
    await ed.close();
}
