// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The view's ambience points (ambienceview.js): where the falling leaves are drawn as the area's wind changes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const THREE = await import('three');
const { Area } = await import('../js/area.js');
const { AmbienceLayer } = await import('../js/ambienceview.js');
const { kindsOf } = await import('../js/ambience.js');

const KINDS = new Map(kindsOf({ format: 1, kinds: [{ id: 'leaves', shows: 'always', emitters: { e: {} } }] }).map(k => [k.id, k]));

/** The leaves' points of `area` at time `t`, as area metres `[x, y]` (the view's z runs south). */
function points(area, t) {
    const l = new AmbienceLayer(new THREE.Scene());
    l.set(area, KINDS, false, false);
    l.frame(t);
    const pos = l.soft.points.geometry.attributes.position;
    return Array.from({ length: pos.count }, (_, k) => [pos.getX(k), area.sizeY - pos.getZ(k)]);
}

test("falling leaves drift on the area's wind, towards the north-east, further in a strong one", () => {
    const a = Area.create('av', 2, 'flat', 5);
    a.ambience = [{ kind: 'leaves', x: 10, y: 10, z: 5, scale: 1, seed: 4 }];
    const t = 2.5;
    const still = points(a, t);
    assert.ok(still.length > 0);
    a.settings = { weather: { wind: 1 } };
    const light = points(a, t);
    a.settings.weather.wind = 2;
    const strong = points(a, t);
    // Each point moved by the wind, the strong one's twice the light one's way.
    for (let k = 0; k < still.length; k++) {
        const [dx, dy] = [light[k][0] - still[k][0], light[k][1] - still[k][1]],
            [sx, sy] = [strong[k][0] - still[k][0], strong[k][1] - still[k][1]];
        assert.ok(Math.hypot(dx, dy) > 0.01, `point ${k} still in the wind`);
        assert.ok(dx > 0 && dy > 0, `point ${k}: ${dx}, ${dy}`);
        assert.ok(Math.abs(sx - 2 * dx) < 1e-3 && Math.abs(sy - 2 * dy) < 1e-3);
    }
});
