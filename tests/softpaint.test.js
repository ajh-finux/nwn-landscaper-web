// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Soft paint (softpaint.js) against the bake: tests/fixtures/softpaint-bake.json holds what the engine's soft paint
// (src/generator/soft.rs) gives for a small painted grid (a staircase trail through snow running into a block of a third
// texture, and a line of it one sample wide): each sample's two heaviest textures and the second's share, the noise, and the
// ground's colour at points over it with crisp, broken and mixed edges. The view (softColour, its shader's rule) must draw the
// same.

import './importmap.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { SoftGrid, kernel, soften, fbm, seed, softColour, edgeOf, footPaint, footSteepUp, FOOT_REACH } = await import('../js/softpaint.js');
const { applyCommand } = await import('../js/commands.js');
const { Area } = await import('../js/area.js');

const bake = JSON.parse(readFileSync(new URL('fixtures/softpaint-bake.json', import.meta.url), 'utf8'));
const { nx, ny, spacing } = bake;
const grid = () => {
    const out = new Uint8Array(nx * ny * 4);
    soften(Uint8Array.from(bake.materials), nx, ny, 0, nx - 1, 0, ny - 1, out, kernel(spacing));
    return { out, nx, ny, origin: 0 };
};
// The bake's textures: flat colours with a ripple (the fixture's generator has the same).
const colourAt = (x, y) => m => {
    const r = 0.12 * Math.sin(x * 5.3 + y * 3.7 + m) * Math.cos(y * 4.1 - x * 2.3);
    return bake.base[m].map(v => v + r);
};

test('each sample keeps the bake’s two heaviest textures and the second’s share', () => {
    const g = grid();
    let off = 0;
    for (let k = 0; k < nx * ny; k++) {
        const [a, b, q] = bake.top.slice(k * 3, k * 3 + 3);
        assert.equal(g.out[k * 4], a, `sample ${k}`);
        assert.equal(g.out[k * 4 + 1], b, `sample ${k}`);
        // (sums in another order: a share on a rounding's edge may land one either side)
        assert.ok(Math.abs(g.out[k * 4 + 2] - q) <= 1, `sample ${k}: share ${g.out[k * 4 + 2]} against ${q}`);
        if (g.out[k * 4 + 2] !== q) off++;
    }
    assert.ok(off <= 3, `${off} shares off by one`);
});

test('the noise and its seeds are the bake’s', () => {
    // (the values soft.rs's the_noise_matches_the_editor_s checks)
    assert.equal(seed('grassMedium'), 0xad9f7dfe);
    for (const [x, y, s, v] of [
        [0, 0, 1, 0.21671623],
        [1.37, -2.5, seed('dirt'), 0.26015455],
        [213.3, 97.1, seed('snowFresh'), 0.051045932],
    ])
        assert.ok(Math.abs(fbm(x, y, s) - v) < 1e-6, `fbm(${x}, ${y}, ${s}) ${fbm(x, y, s)} against ${v}`);
    assert.deepEqual(bake.ids.map(seed), bake.seeds);
    for (const [x, y, s, v] of bake.fbm) assert.ok(Math.abs(fbm(x, y, s) - v) < 1e-6, `fbm(${x}, ${y}, ${s}) ${fbm(x, y, s)} against ${v}`);
});

for (const style of ['crisp', 'broken', 'mixed']) {
    test(`${style} edges draw the bake’s colours`, () => {
        const g = grid(),
            { edges, points } = bake[style],
            looks = edges.map((edge, m) => ({ edge, seed: bake.seeds[m], mean: bake.means[m] }));
        let off = 0,
            worst = 0;
        for (const [x, y, ...want] of points) {
            const got = softColour(g, spacing, x, y, colourAt(x, y), looks);
            const d = Math.max(...got.map((v, k) => Math.abs(v - want[k])));
            worst = Math.max(worst, d);
            if (d > 0.001) off++;
        }
        // (a share off by one moves a crisp edge by a millimetre or two: a point right on it may differ)
        assert.ok(off <= 2, `${off} of ${points.length} points differ by more than 0.001 (worst ${worst})`);
    });
}

test('a texture’s edge is its catalog entry’s, else its category’s', () => {
    assert.equal(edgeOf({ edge: 'crisp', category: 'Earth' }), 'crisp');
    assert.equal(edgeOf({ edge: 'broken', category: 'Walls' }), 'broken');
    assert.equal(edgeOf({ edge: 'soft', category: 'Cobbles' }), 'soft');
    assert.equal(edgeOf({ edge: 'wavy', category: 'Cobbles' }), 'crisp');
    for (const [c, e] of [
        ['Grass', 'broken'],
        ['Snow', 'broken'],
        ['Rock', 'broken'],
        ['Wooden planks', 'crisp'],
        ['Floors', 'crisp'],
    ])
        assert.equal(edgeOf({ category: c }), e, c);
    assert.equal(edgeOf(undefined), 'broken');
});

test('a stroke smooths again only as far as it reaches, the same as smoothing the whole area', () => {
    const area = Area.create('t', 2, 'flat');
    area.band = null;
    const g = new SoftGrid(area, spacing);
    for (let j = 6; j < 9; j++) for (let i = 10; i < 14; i++) area.materials[j * area.nx + i] = 1;
    const r = g.refresh({ i0: 10, i1: 13, j0: 6, j1: 8 });
    assert.deepEqual(r, { i0: 10 - g.k.reach, i1: 13 + g.k.reach, j0: 6 - g.k.reach, j1: 8 + g.k.reach });
    assert.deepEqual(g.out, new SoftGrid(area, spacing).out);
    assert.equal(g.refresh({ i0: 0, i1: 5, j0: 0, j1: 5 }), null);
});

test('with a band, the area’s edge is smoothed with the band’s paint beyond it', () => {
    const area = Area.create('t', 2, 'flat');
    assert.ok(area.band, 'a new area has a band');
    const g = new SoftGrid(area, spacing),
        n = area.band.n;
    // Paint the band one sample west of the area's south-west corner.
    area.band.materials[n * area.band.nx + n - 1] = 1;
    const r = g.refresh(null);
    assert.ok(r && r.i0 <= n - 1 && r.i1 >= n + 2);
    const o = (n * g.nx + n) * 4;
    assert.equal(g.out[o + 1], 1, 'the area’s corner sample feels the band’s paint');
});

/** The engine's test case (soft.rs `stepped`): 14 by 10 samples, a 3 m step up between columns 5 and 6 (one further east from
 *  row 5), rock from the sample before the step to column 9, grass (0) beside it and past column 9 on the top, a gravel (2)
 *  patch in front at rows 0 and 1; samples (11, 1) and (2, 9) brushed half rock. */
function stepped() {
    const nx = 14,
        ny = 10,
        step = j => (j >= 5 ? 7 : 6);
    const heights = Float32Array.from({ length: nx * ny }, (_, k) =>
        k % nx >= step((k / nx) | 0) ? 3 + 0.05 * ((k / nx) | 0) : 0.02 * (k % nx),
    );
    const mats = Uint8Array.from({ length: nx * ny }, (_, k) => {
        const i = k % nx,
            j = (k / nx) | 0;
        return i + 1 >= step(j) && i <= 9 ? 1 : j <= 1 && i < 5 ? 2 : 0;
    });
    const blend = new Uint16Array(nx * ny);
    blend[nx + 11] = (128 << 8) | 1;
    blend[9 * nx + 2] = (128 << 8) | 1;
    return { nx, ny, heights, mats, blend };
}

test('steep ground’s paint stops at its foot for the ground beside it, as the engine’s rule (soft.rs foot_paint)', () => {
    const { nx, ny, heights, mats, blend } = stepped();
    // (the engine's list: the gravel in front where it is most, grass elsewhere, the top and the plateau's edge untouched)
    assert.deepEqual(
        footPaint(mats, heights, blend, nx, ny),
        [5, 19, 33, 47, 61, 76, 90, 104, 118, 132].map((k, n) => [k, n < 2 ? 2 : 0, 0]),
    );
});

test('near the walkable limit the ground before a foot is left alone, as the engine’s rule (soft.rs foot_paint)', () => {
    // soft.rs's case: `stepped` with the ground before the step rising 0.6 m a sample (44 degrees: walkable, not gentle) to a
    // step up to 8 m. No foot is repainted, so the export's walkable and steep faces along it keep one paint.
    const { nx, ny, mats, blend } = stepped(),
        step = j => (j >= 5 ? 7 : 6);
    const heights = Float32Array.from({ length: nx * ny }, (_, k) => (k % nx >= step((k / nx) | 0) ? 8 : 0.6 * (k % nx)));
    assert.deepEqual(footPaint(mats, heights, blend, nx, ny), []);
});

test('a wall whose lower part slopes gently is left as it was, as the engine’s rule (soft.rs foot_paint)', () => {
    // soft.rs's case: `stepped` with the step's first sample 0.9 m up (55 degrees: steep, but no straight wall), the rest 3 m
    // above that. No foot is repainted: the smoothing as before, and the view as the export draws it.
    const { nx, ny, mats, blend } = stepped(),
        step = j => (j >= 5 ? 7 : 6);
    const heights = Float32Array.from({ length: nx * ny }, (_, k) => {
        const i = k % nx,
            j = (k / nx) | 0;
        return i > step(j) ? 3.9 : i === step(j) ? 0.9 : 0.02 * i;
    });
    assert.deepEqual(footPaint(mats, heights, blend, nx, ny), []);
});

test('a repainted run eases in from a foot that keeps the smoothed paint, as the engine’s rule (soft.rs foot_paint)', () => {
    // soft.rs `half_sloped`: `stepped` on a 3.9 m plateau, its step's first sample 0.9 m up in rows 0 to 2. Rows 0 to 3 keep
    // the smoothed paint; the next foot takes the face's rock (1) under the ground's paint at 170, the one after at 50.
    const { nx, ny, mats, blend } = stepped(),
        step = j => (j >= 5 ? 7 : 6);
    const heights = Float32Array.from({ length: nx * ny }, (_, k) => {
        const i = k % nx,
            j = (k / nx) | 0;
        return i > step(j) || (i === step(j) && j > 2) ? 3.9 : i === step(j) ? 0.9 : 0.02 * i;
    });
    assert.deepEqual(footPaint(mats, heights, blend, nx, ny), [
        [61, 0, (170 << 8) | 1],
        [76, 0, (50 << 8) | 1],
        [90, 0, 0],
        [104, 0, 0],
        [118, 0, 0],
        [132, 0, 0],
    ]);
});

test('inside a brush’s fade a foot takes the ground’s weights beside it, as the engine’s rule (soft.rs foot_paint)', () => {
    // soft.rs `faded_foot`: rows 6 to 8 faded at the foot, the ground before it (column 5) grass with rock at 40 and the foot
    // (column 6) rock with grass at 60.
    const { nx, ny, heights, mats, blend } = stepped();
    for (let j = 6; j <= 8; j++) {
        blend[j * nx + 5] = (40 << 8) | 1;
        blend[j * nx + 6] = (60 << 8) | 0;
    }
    const at = new Map(footPaint(mats, heights, blend, nx, ny).map(([k, m, v]) => [k, [m, v & 255, v >>> 8]]));
    // (the engine's: rows 5 to 7 the fade's 40, row 8 with an unbrushed grass among its three 27, row 9 20; the grass corner
    // (5, 5) beside the fade 10; the row before as without a fade)
    for (const j of [5, 6, 7]) assert.deepEqual(at.get(j * nx + 6), [0, 1, 40]);
    assert.deepEqual(at.get(8 * nx + 6), [0, 1, 27]);
    assert.deepEqual(at.get(9 * nx + 6), [0, 1, 20]);
    assert.deepEqual(at.get(5 * nx + 5), [0, 1, 10]);
    assert.deepEqual(at.get(4 * nx + 5), [0, 0, 0]);
    // In the view (an area with this ground carried on past it, no band): the foot faded with the ground's weights.
    const area = Area.create('t', 1, 'flat');
    area.band = null;
    const pal = [area.materialIndex('grassMedium'), area.materialIndex('rockCliff'), area.materialIndex('gravel')];
    for (let j = 0; j < area.ny; j++)
        for (let i = 0; i < area.nx; i++) {
            const a = j * area.nx + i,
                k = Math.min(j, ny - 1) * nx + Math.min(i, nx - 1),
                v = i < nx && j < ny ? blend[k] : 0;
            area.heights[a] = heights[k];
            area.materials[a] = pal[mats[k]];
            area.blend[a] = v ? (v & 0xff00) | pal[v & 255] : 0;
        }
    const g = new SoftGrid(area, spacing),
        top = (i, j) => [...g.out.slice((j * g.nx + i) * 4, (j * g.nx + i) * 4 + 4)];
    assert.deepEqual(top(6, 7), [pal[0], pal[1], 40, 255], 'the foot');
    assert.deepEqual(top(5, 7), [pal[0], pal[1], 40, 255], 'the ground before it');
    assert.equal(area.materials[7 * area.nx + 6], pal[1], 'the paint itself unchanged');
});

test('near a repainted foot the view draws ground as steep where the export cuts it, as the engine’s limits (foot_cut.rs)', () => {
    const { nx, ny, heights, mats, blend } = stepped();
    const g = new SoftGrid({ materials: mats, heights, blend, nx, ny, band: null }, 0.625);
    // (the engine's: each sample within REACH of a foot it repainted, and the up part under which it draws the ground there as
    // steep, from its Soft::foot_distance and foot_cut.rs's limit; past REACH its 50 degree limit, as the view's)
    const engine = [
        [4, 0.703],
        [5, 0.766],
        [6, 0.703],
        [18, 0.703],
        [19, 0.766],
        [20, 0.703],
        [32, 0.703],
        [33, 0.766],
        [34, 0.703],
        [46, 0.703],
        [47, 0.766],
        [48, 0.703],
        [60, 0.703],
        [61, 0.766],
        [62, 0.703],
        [63, 0.6769],
        [74, 0.6769],
        [75, 0.703],
        [76, 0.766],
        [77, 0.703],
        [89, 0.703],
        [90, 0.766],
        [91, 0.703],
        [103, 0.703],
        [104, 0.766],
        [105, 0.703],
        [117, 0.703],
        [118, 0.766],
        [119, 0.703],
        [131, 0.703],
        [132, 0.766],
        [133, 0.703],
    ];
    const view = [];
    for (let k = 0; k < nx * ny; k++) if (g.near[k] < 255) view.push([k, footSteepUp((g.near[k] / 255) * FOOT_REACH)]);
    assert.deepEqual(
        view.map(([k]) => k),
        engine.map(([k]) => k),
    );
    for (const [n, [k, up]] of view.entries())
        assert.ok(Math.abs(up - engine[n][1]) < 1e-3, `sample ${k}: ${up}, the engine ${engine[n][1]}`);
    // A lower slope of 45 degrees (up √½) is steep at the foot and walkable at FOOT_REACH, its edge between.
    assert.ok(footSteepUp(0) > Math.SQRT1_2 && footSteepUp(FOOT_REACH) < Math.SQRT1_2);
});

test('the feet’s reach is worked out again where the ground changes, the same as anew', () => {
    const area = Area.create('t', 3, 'flat', 5);
    area.band = null;
    const g = new SoftGrid(area, 0.625);
    applyCommand(area, {
        type: 'curve',
        featureKind: 'cliff',
        anchors: [
            { x: 4, y: 12 },
            { x: 26, y: 12 },
        ],
        side: 'left',
        width: 8,
        height: 4,
        texture: 'rockCliff',
    });
    g.refresh({ i0: 0, i1: area.nx - 1, j0: 0, j1: area.ny - 1 });
    const anew = new SoftGrid(area, 0.625);
    assert.ok(
        anew.near.some(v => v < 255),
        'feet near the cliff',
    );
    assert.deepEqual(g.near, anew.near);
    assert.deepEqual(g.feet, anew.feet);
});

const S = 0.625;
test('a cliff’s rock doesn’t lie on the ground before its foot in the view, drawn or changed after the view was made', () => {
    const area = Area.create('t', 3, 'flat', 5);
    area.band = null;
    const g = new SoftGrid(area, spacing),
        rock = area.materialIndex('rockCliff');
    const cmd = {
        type: 'curve',
        featureKind: 'cliff',
        anchors: [
            { x: 4, y: 12 },
            { x: 26, y: 12 },
        ],
        side: 'left',
        width: 8,
        height: 4,
        texture: 'rockCliff',
    };
    applyCommand(area, cmd);
    g.refresh({ i0: 0, i1: area.nx - 1, j0: 0, j1: area.ny - 1 });
    assert.deepEqual(g.out, new SoftGrid(area, spacing).out, 'refreshed as made anew');
    // Along its foot (the lowest rock samples, on the ground) clear of its ends, where its rock thins out by weight and is drawn
    // as painted: the ground's paint heaviest, rock at most the lesser share.
    let feet = 0;
    for (let i = Math.round(13 / S); i <= Math.round(17 / S); i++) {
        let j = Math.round(6 / S);
        while (area.materials[j * area.nx + i] !== rock) j++;
        if (area.heights[(j + 1) * area.nx + i] - area.heights[j * area.nx + i] < 1) continue;
        feet++;
        const o = (j * g.nx + i) * 4;
        assert.notEqual(g.out[o], rock, `sample ${i},${j}: rock the heaviest at the foot`);
        assert.ok(g.out[o + 1] !== rock || g.out[o + 2] < 128, `sample ${i},${j}`);
    }
    assert.ok(feet > 5, `${feet} feet`);
    // (the paint itself unchanged: the face keeps its rock to its foot)
    assert.ok(area.materials.filter(m => m === rock).length > 2 * feet);
});
