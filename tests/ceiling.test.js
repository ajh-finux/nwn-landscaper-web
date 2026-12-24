// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, VOID_BELOW } = await import('../js/area.js');
const { Band } = await import('../js/band.js');
const { tileCeiling, caveCeiling, HEADROOM, UNDER, CEILING_RELIEF_MOST, deepest, reliefOf, texturesOf } = await import('../js/ceiling.js');

const normal = c => {
    const u = [0, 1, 2].map(k => c[1][k] - c[0][k]),
        v = [0, 1, 2].map(k => c[2][k] - c[0][k]),
        n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]],
        l = Math.hypot(...n);
    return n.map(x => x / l);
};
const faces = g => g.tris.map(t => t.map(v => g.verts[v]));

test('the ceiling looks down, leans 25° at most and keeps its headroom, as the engine builds it', () => {
    const lean = Math.cos((25 * Math.PI) / 180);
    for (const relief of [0, 2, CEILING_RELIEF_MOST]) {
        let lo = Infinity,
            hi = -Infinity;
        for (let tx = -2; tx < 10; tx++)
            for (let ty = -2; ty < 10; ty++) {
                const g = tileCeiling(
                    tx,
                    ty,
                    () => 8,
                    () => 0,
                    relief,
                );
                for (const c of faces(g)) assert.ok(normal(c)[2] <= -lean, `${c} leans too far (${relief} m)`);
                for (const v of g.verts) [lo, hi] = [Math.min(lo, v[2]), Math.max(hi, v[2])];
            }
        // Domes and hollows nearly as deep as the relief; flat without one.
        assert.ok(hi - lo >= 0.75 * relief && (relief > 0 || hi === lo), `${relief} m: ${lo} to ${hi}`);
        // (under the walls' black tops, which would show as a gap between wall and ceiling)
        assert.ok(hi < 8 - VOID_BELOW - 0.05 && hi <= 8 - UNDER && lo >= 8 - UNDER - deepest(relief) - 1e-9);
    }
    // Under a flat roof over ground rising steeply to a ledge, the relief eases off: its headroom and its lean kept.
    const ramp = x => Math.min(Math.max((x - 20) * 0.6, 0), 5);
    for (let tx = 0; tx < 5; tx++) {
        const g = tileCeiling(tx, 1, () => 8, ramp, CEILING_RELIEF_MOST);
        for (const v of g.verts) assert.ok(v[2] >= Math.min(ramp(v[0]) + HEADROOM, 8 - UNDER) - 1e-9, `${v}`);
        for (const c of faces(g)) assert.ok(normal(c)[2] <= -lean, `${c}`);
    }
    const g = tileCeiling(
        3,
        4,
        () => 8,
        () => 0,
    );
    assert.equal(g.tris.length, 50);
    // (the engine's own drops at this tile's first vertices: ceiling.rs, its default relief)
    const engine = [1.4655118, 1.6226945, 1.6811786, 2.070477, 1.6330223, 1.045816];
    for (const [k, d] of engine.entries())
        assert.ok(Math.abs(8 - UNDER - g.verts[k][2] - d) < 1e-4, `${k}: ${8 - UNDER - g.verts[k][2]} for ${d}`);
    // 1 m over the water: no relief; and the headroom over a floor that climbs under the roof.
    assert.ok(
        tileCeiling(
            0,
            0,
            () => 5,
            () => 4,
        ).verts.every(v => v[2] === 5 - UNDER),
    );
    const floor = x => x * 0.1;
    for (const v of tileCeiling(0, 0, x => floor(x) + 3, floor).verts) assert.ok(v[2] >= floor(v[0]) + HEADROOM - 1e-4);
    // (the engine's own vertex: ceiling.rs and terrain.rs's hashes, ported)
    assert.equal(
        tileCeiling(
            0,
            0,
            () => 8,
            () => 0,
        ).verts.length,
        36,
    );
});

test('rock up to the roof has no ceiling; a new cave none, a dug one over its floor and on over its band', () => {
    assert.equal(
        tileCeiling(
            0,
            0,
            () => 6,
            () => 6,
        ),
        null,
    );
    assert.equal(
        tileCeiling(
            0,
            0,
            () => null,
            () => 0,
        ),
        null,
    );
    const a = Area.create('cv', 4, 'cave');
    assert.equal(caveCeiling(a), null, 'all rock');
    assert.equal(caveCeiling(Area.create('fl', 4, 'flat')), null, 'outdoors');
    // A passage dug west to east right across, out of both edges.
    for (let j = 28; j < 36; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 0;
    assert.ok(a.band.follow(a), 'the band follows the open edges');
    const c = caveCeiling(a);
    assert.ok(c);
    let west = Infinity,
        east = -Infinity;
    for (let v = 0; v < c.verts.length; v += 3) {
        west = Math.min(west, c.verts[v]);
        east = Math.max(east, c.verts[v]);
        assert.ok(c.verts[v + 2] <= a.roof);
    }
    assert.ok(west < -40 && east > a.sizeX + 40, `the ceiling runs on past both edges: ${west}..${east}`);
    assert.ok(
        a.band.heights.some(h => h < a.roof - VOID_BELOW),
        'the floor runs on too',
    );
    // A band someone shaped stays as it is.
    a.band.heights[0] += 1;
    a.band.first = null;
    assert.equal(a.band.follow(a), false);
});

test('a new cave has a band, all rock as the cave is', () => {
    const a = Area.create('cv', 4, 'cave');
    assert.ok(a.band instanceof Band);
    const roof = a.roof;
    assert.ok(
        a.band.heights.every(h => h >= roof - VOID_BELOW),
        'all rock, as the cave',
    );
});

test("an area's ceiling relief and textures, as the engine reads them", () => {
    assert.deepEqual(
        [reliefOf({}), reliefOf({ ceiling_relief: 0 }), reliefOf({ ceiling_relief: 9 }), reliefOf({ ceiling_relief: '1' })],
        [2, 0, 4, 2],
    );
    assert.deepEqual(texturesOf({ ceiling_textures: ['rockCave', ' rockSlate', 'rockCave', '', 3, '@import:x', 'rockRed', 'rock'] }), [
        'rockCave',
        'rockSlate',
        'rockRed',
    ]);
    assert.deepEqual(texturesOf(undefined), []);
});
