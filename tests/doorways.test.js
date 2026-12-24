// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where a door hangs: an import's doorways and a room's walls (js/doorways.js).

import test from 'node:test';
import assert from 'node:assert/strict';
import { doorwayAt, doorwayOf, doorwayUnder, frame, free, roomWallAt } from '../js/doorways.js';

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
