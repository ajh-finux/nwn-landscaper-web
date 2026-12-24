// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where a door hangs: an import's doorways and a room's walls (js/doorways.js).

import test from 'node:test';
import assert from 'node:assert/strict';
import { doorwayAt, doorwayOf, doorwayUnder, frame, free, roomWallAt } from '../js/doorways.js';
import './browser.js';

const { ThingsTool } = await import('../js/things.js');

const doors = [
    { x: 10, y: 5, z: 0, bearing: 0 },
    { x: 20, y: 5, z: 0, bearing: Math.PI / 2 },
];

test('a door goes to the doorway beside it, unless another door is in it', () => {
    assert.equal(doorwayAt(doors, { x: 10.8, y: 5.4 }), doors[0]);
    assert.equal(doorwayAt(doors, { x: 15, y: 5 }), null);
    assert.equal(doorwayOf(doors, { x: 10.004, y: 5 }), doors[0]);
    assert.equal(doorwayOf(doors, { x: 10.5, y: 5 }), null);
    assert.deepEqual(free(doors, [{ x: 10.1, y: 5 }]), [doors[1]]);
});

test('a doorway is found by its opening on the page, the nearer of two behind each other', () => {
    // (looking north along y: farther is smaller)
    const screenAt = (x, y, z) => ({ x: (x * 100) / (y + 5), y: -(z * 100) / (y + 5) }),
        far = { x: 10, y: 15, z: 0, bearing: 0 };
    assert.equal(doorwayUnder([doors[0], far], 100, -15, screenAt), doors[0]);
    assert.equal(doorwayUnder([doors[0], far], 50, -5, screenAt), far);
    assert.equal(doorwayUnder([doors[0], far], 300, -5, screenAt), null);
    assert.equal(
        doorwayUnder([doors[0]], 100, -15, () => null),
        null,
    );
    const [a, b] = frame(doors[1]).ends;
    assert.ok(Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(b[1] - a[1] - 2.2) < 1e-9, 'it stands along its bearing');
});

/** A room from x 5 to 15 and y 5 to 15, its walls' cells 0.625 m deep outside it. */
const room = {
    kind: 'interior',
    sizeX: 20,
    sizeY: 20,
    wallFoot(x, y) {
        const foot = u => (u > 15 && u < 15.625 ? 15 : u < 5 && u > 4.375 ? 5 : u);
        return [foot(x), foot(y)];
    },
    floorAt: () => 1,
};

test("a door by a room's wall goes onto its line and along it, facing the way it did", () => {
    const at = roomWallAt(room, { x: 14.6, y: 10 });
    assert.equal(at.x, 15);
    assert.equal(at.y, 10);
    assert.equal(at.z, 1);
    assert.ok(Math.abs(at.bearing - Math.PI / 2) < 1e-9);
    assert.ok(Math.abs(roomWallAt(room, { x: 14.6, y: 10 }, -1.5).bearing - 1.5 * Math.PI) < 1e-9);
    assert.equal(roomWallAt(room, { x: 10, y: 5.3 }).bearing, 0);
    assert.equal(roomWallAt(room, { x: 10, y: 10 }), null, 'the open floor');
    assert.equal(roomWallAt({ ...room, kind: 'outdoors' }, { x: 14.6, y: 10 }), null);
});

/** The Things tool on `area`, with `doorways`, its originals `originals`; `lit()`: what the view shows lit. */
function tool(area, doorways = [], originals = []) {
    let lit = null;
    const t = Object.create(ThingsTool.prototype);
    Object.assign(t, {
        ctx: {
            area: () => area,
            view: {
                setSpots: o => {
                    lit = o;
                },
            },
        },
        doorways,
        doorwaysOf: area,
        originals,
        toolset: [],
    });
    return { t, lit: () => lit };
}

/** What a drag's edit sets, by field. */
const sets = cmd => Object.fromEntries(cmd.changes.map(c => [c.path.at(-1), c.value]));

test('a door dragged beside a doorway or a wall goes in it, and out again; other things go where they are dragged', () => {
    const door = { id: 1, kind: 'door', x: 14, y: 5, bearing: 1 },
        area = { kind: 'outdoors', sizeX: 40, sizeY: 40, things: [door], originals: { removed: [], moved: {} } },
        { t, lit } = tool(area, doors),
        drag = { t: door, from: { x: 14, y: 5 }, x: 14, y: 5, bearing: 1 };
    assert.deepEqual(sets(t.dragCommand(drag, { x: 19.6, y: 5.5 })), { x: 20, y: 5, bearing: 1.571 });
    assert.ok(lit().at);
    assert.deepEqual(sets(t.dragCommand(drag, { x: 16, y: 5 })), { x: 16, y: 5, bearing: 1 }, 'its own facing again');
    assert.equal(lit(), null);
    const chair = { ...drag, t: { id: 2, kind: 'placeable' } };
    assert.deepEqual(sets(t.dragCommand(chair, { x: 19.6, y: 5.5 })), { x: 19.6, y: 5.5 });

    const inside = tool({ ...room, things: [door], originals: area.originals }).t;
    assert.deepEqual(sets(inside.dragCommand(drag, { x: 14.6, y: 10 })), { x: 15, y: 10, bearing: 1.571 });
});

test("an imported area's own door goes into a free doorway the same way", () => {
    const own = [
            { key: 'a', kind: 'door', x: 10, y: 5, bearing: 0 },
            { key: 'b', kind: 'door', x: 30, y: 5, bearing: 1 },
        ],
        area = { kind: 'outdoors', sizeX: 40, sizeY: 40, things: [], originals: { removed: [], moved: {} } },
        { t } = tool(area, doors, own),
        to = (x, y) => t.dragCommand({ orig: 'b', from: { x: 30, y: 5 }, x: 30, y: 5, bearing: 1 }, { x, y }).changes[0].value;
    assert.deepEqual(to(20.3, 5), { x: 20, y: 5, bearing: 1.571 });
    assert.deepEqual(to(10.3, 5), { x: 10.3, y: 5, bearing: 1 }, 'another door hangs there');
});
