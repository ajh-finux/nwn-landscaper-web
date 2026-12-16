// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The compass (compass.js, plenarius/nwn-landscaper#363): its heading from the camera, and its turn to face north.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { headingOf, turnToNorth } = await import('../js/compass.js');
const THREE = await import('three');

/** A camera at area offset (`dx`, `dy`) metres and `up` metres above area point (0, 0), looking at it (three.js z is south). */
function looking(dx, dy, up) {
    const c = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
    c.position.set(dx, up, -dy);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    return headingOf(c.matrixWorld.elements);
}

test('the heading is where the camera faces, clockwise from north (y+)', () => {
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6 || Math.abs(Math.abs(a - b) - 360) < 1e-6, `${a} vs ${b}`);
    // From the south, as the editor frames an area: facing north.
    near(looking(0, -10, 8), 0);
    near(looking(-10, 0, 8), 90);
    near(looking(0, 10, 8), 180);
    near(looking(10, 0, 8), 270);
    near(looking(-10, -10, 8), 45);
    // Level, and nearly straight down (Home), as orbit controls keep the camera's up.
    near(looking(0, -10, 0), 0);
    near(looking(-0.2, 0, 10), 90);
});

test('the turn to north brings the camera south of what it looks at, the short way', () => {
    for (const [x, z] of [
        [10, 0],
        [-10, 0],
        [0, -10],
        [3, 4],
        [-0.01, -5],
    ]) {
        const sph = new THREE.Spherical().setFromVector3(new THREE.Vector3(x, 5, z));
        const d = turnToNorth(x, z);
        assert.ok(Math.abs(d) <= Math.PI + 1e-9);
        sph.theta += d;
        const v = new THREE.Vector3().setFromSpherical(sph);
        assert.ok(Math.abs(v.x) < 1e-9 && v.z > 0, `${x},${z}`);
    }
});
