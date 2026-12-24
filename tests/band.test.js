// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The band round an area (band.js): its first fill, its save, brushes past the edge and their undo, water running into it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, SPACING, toBase64 } = await import('../js/area.js');
const { Band, BAND } = await import('../js/band.js');
const { stamp } = await import('../js/tools.js');
const { applyCommand } = await import('../js/commands.js');

/** Area `a` as editors before 0.8 saved it: its band whole, every bit of its heights. */
const savedWhole = a => {
    const b = a.band;
    b.sync(a);
    return {
        ...a.toJSON(),
        band: { n: b.n, heights: toBase64(new Uint8Array(b.heights.buffer.slice(0))), materials: toBase64(b.materials) },
    };
};
const reopen = o => Area.fromJSON(JSON.parse(JSON.stringify(o)));

/** A 3 by 3 area whose heights rise to the east, one sample's metres a sample. */
function ramp() {
    const a = Area.create('bd', 3, 'flat', 5);
    for (let k = 0; k < a.heights.length; k++) a.heights[k] = k % a.nx;
    a.materials.fill(0);
    a.materials[a.nx - 1] = a.materialIndex('dirt');
    a.band = Band.fill(a);
    return a;
}

test('a new area has a band, a cave too, and the first fill carries the edge out', () => {
    assert.ok(Area.create('n1', 3, 'flat').band);
    assert.ok(Area.create('n2', 3, 'cave').band);
    const a = ramp(),
        b = a.band;
    assert.equal(b.n, BAND);
    assert.equal(b.nx, a.nx + 2 * BAND);
    // West of the area: its west edge's height; east: its east edge's (where the edge is the same far along it).
    const near = (v, want) => assert.ok(Math.abs(v - want) < 0.01, `${v}, not ${want}`);
    near(b.heights[(BAND + 20) * b.nx + BAND - 10], 0);
    near(b.heights[(BAND + 20) * b.nx + b.nx - BAND + 9], a.nx - 1);
    assert.equal(b.materials[b.nx - 1], a.materials[a.nx - 1]);
    // Area point (-10, 5) is in the band, at the edge's height.
    near(b.heightAt(-10, 5), 0);
    near(b.heightAt(a.sizeX + 10, 5), a.nx - 1);
});

test('an area saved before bands gets its first fill, and a band keeps through a save', () => {
    const a = ramp();
    const old = a.toJSON();
    delete old.band;
    const back = Area.fromJSON(JSON.parse(JSON.stringify(old)));
    assert.ok(back.band, 'an old area gets its band');
    assert.equal(back.band.heights[(BAND + 20) * back.band.nx + back.band.nx - BAND + 19], a.nx - 1);
    a.band.heights[0] = 42;
    const kept = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(kept.band.heights[0], 42);
    // A band of another size (the area resized since) is filled again, saved either way.
    assert.equal(Band.fromJSON({ ...a.toJSON().band, n: 16 }, a), null);
    assert.equal(Band.fromJSON({ ...savedWhole(a).band, n: 16 }, a), null);
});

test('an untouched band saves nothing and comes back the same, river beds and all', () => {
    const a = Area.create('ut', 4, 'hills', 5);
    // A lake by the west edge, which runs on into the band (its bed kept by the fill).
    a.water.push({ i: 2, j: 30, level: a.heights[30 * a.nx + 2] + 1 });
    a.band = Band.fill(a);
    a.floodWater();
    assert.equal(a.toJSON().band, null);
    const back = reopen(a.toJSON());
    assert.deepEqual(back.band.heights, a.band.heights);
    assert.deepEqual(back.band.materials, a.band.materials);
    // Shaped, it is saved; shaped back as it was (an undo), it is the fill again.
    const was = a.band.heights[3];
    a.band.heights[3] += 2;
    assert.ok(a.toJSON().band);
    a.band.heights[3] = was;
    assert.equal(a.toJSON().band, null);
    // The ground inside the area changed: the fill doesn't read it, so the band is still the fill.
    a.heights[40 * a.nx + 40] += 3;
    assert.equal(a.toJSON().band, null);
    assert.deepEqual(reopen(a.toJSON()).band.heights, a.band.heights);
    // The area's edge changed under it: no longer the fill of the area as it is, so it is kept as it is.
    a.heights[0] += 3;
    assert.ok(a.toJSON().band);
    assert.ok(Math.abs(reopen(a.toJSON()).band.heights[0] - a.band.heights[0]) <= 0.005);
});

test("a shaped band saves its own samples to the centimetre; ground out of the centimetres' range keeps every bit", () => {
    const a = Area.create('sh', 4, 'hills', 5),
        b = a.band;
    for (let k = 0; k < b.heights.length; k += 7) b.heights[k] += Math.sin(k) * 30;
    b.materials[0] = a.materialIndex('rock');
    const saved = a.toJSON().band;
    assert.equal(saved.heights, undefined);
    const back = reopen(a.toJSON()).band;
    b.sync(a);
    let worst = 0;
    for (let k = 0; k < b.heights.length; k++) worst = Math.max(worst, Math.abs(back.heights[k] - b.heights[k]));
    assert.ok(worst <= 0.005 + 1e-5, `${worst} m off`);
    assert.deepEqual(back.materials, b.materials);
    // Two bytes a sample for heights instead of four, and only the band's own samples.
    assert.ok(JSON.stringify(saved).length < JSON.stringify(savedWhole(a).band).length * 0.6);
    // 1000 m above the rest: whole, as before.
    b.heights[0] = 1000;
    assert.equal(typeof a.toJSON().band.heights, 'string');
    assert.equal(reopen(a.toJSON()).band.heights[0], 1000);
});

test('a band an older editor saved whole as the eased first fill is the fill again, and its next save leaves it out', () => {
    const a = Area.create('ol', 4, 'hills', 5);
    const back = reopen(savedWhole(a));
    assert.deepEqual(back.band.heights, a.band.heights);
    assert.equal(back.toJSON().band, null);
    // Shaped: kept (to the centimetre, as a save keeps it: the hills are random, and 7.39 m + 1 in 32 bits isn't 8.39 m's
    // nearest), and saved.
    a.band.heights[1] += 1;
    const shaped = reopen(savedWhole(a));
    assert.ok(Math.abs(shaped.band.heights[1] - a.band.heights[1]) < 0.005, `${shaped.band.heights[1]} m`);
    assert.ok(shaped.toJSON().band);
});

test('a brush past the edge shapes the band, and undo takes it back with the area', () => {
    const a = ramp(),
        b = a.band;
    a.beginStroke();
    // Raise 10 m west of the area's south-west corner, as strokes.js stamps the band.
    b.sync(a);
    const r = stamp(b, 'raise', -10 + b.offset, 5 + b.offset, 4, 1, 0.1);
    assert.ok(r);
    const k = Math.round((5 + b.offset) / SPACING) * b.nx + Math.round((-10 + b.offset) / SPACING);
    const raised = b.heights[k],
        was = Band.fill(a).heights[k];
    assert.ok(raised > was, `${raised}`);
    // The area itself is untouched.
    assert.equal(a.heights[0], 0);
    assert.ok(a.undo());
    assert.equal(b.heights[k], was);
    assert.ok(a.redo());
    assert.equal(b.heights[k], raised);
});

test('a lake at the edge runs on into the band as far as its ground is lower', () => {
    const a = Area.create('lk', 3, 'flat', 5);
    a.band = Band.fill(a);
    // A hollow along the west edge, carried out by the first fill; the band rises 20 m out.
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < 8; i++) a.heights[j * a.nx + i] = 3;
    a.band = Band.fill(a);
    const b = a.band;
    for (let j = 0; j < b.ny; j++) for (let i = 0; i < BAND - 32; i++) b.heights[j * b.nx + i] = 9;
    a.water = [{ i: 2, j: 20, level: 4 }];
    a.floodWater();
    assert.equal(b.waterLevel[(BAND + 20) * b.nx + BAND - 10], 4, 'wet 6 m out');
    assert.ok(Number.isNaN(b.waterLevel[(BAND + 20) * b.nx + 10]), "dry on the band's high ground");
});

test('the first fill eases the bumps along the edge into slopes, the strip by the edge matching it', () => {
    const a = Area.create('ez', 4, 'flat', 5);
    a.heights.fill(1);
    // Ridges along the west edge: 2 m up every other pair of samples, as a hilly edge has at the sample's scale.
    for (let j = 0; j < a.ny; j++) a.heights[j * a.nx] = j % 4 < 2 ? 2 : 0;
    const b = Band.fill(a);
    const column = i => Array.from({ length: 30 }, (_, k) => b.heights[(BAND + 20 + k) * b.nx + i]);
    const spread = v => Math.max(...v) - Math.min(...v);
    assert.deepEqual(
        column(BAND - 1),
        Array.from({ length: 30 }, (_, k) => ((20 + k) % 4 < 2 ? 2 : 0)),
        'the strip by the edge is the edge',
    );
    assert.ok(spread(column(BAND - 20)) < 0.3, `20 samples out: ${spread(column(BAND - 20))}`);
    assert.ok(spread(column(10)) < 0.2, `70 samples out: ${spread(column(10))}`);
    // The paint is still the nearest edge sample's.
    assert.deepEqual(b.materials, Band.extruded(a).materials);
});

test('a band saved as the old first fill left it is filled again; one someone shaped is kept', () => {
    const a = Area.create('rf', 4, 'flat', 5);
    for (let j = 0; j < a.ny; j++) a.heights[j * a.nx] = j % 4 < 2 ? 2 : 0;
    a.band = Band.extruded(a);
    const back = reopen(savedWhole(a));
    assert.ok(back.band.same(Band.fill(a), a), 'eased');
    a.band.heights[5] += 1;
    const kept = reopen(savedWhole(a));
    assert.equal(kept.band.heights[5], a.band.heights[5]);
    assert.ok(kept.band.same(a.band, a));
});

test('easing a band whose rows ran out on their own takes the steps out and keeps its rise', () => {
    const a = Area.create('st', 4, 'flat', 5);
    a.heights.fill(0);
    const b = Band.fill(a);
    // West of the area, each row climbing away from the edge at its own slope: steps that grow towards the rim.
    for (let j = BAND; j < BAND + a.ny; j++)
        for (let i = 0; i < BAND; i++) b.heights[j * b.nx + i] = (BAND - i) * SPACING * (j % 2 ? 0.3 : 0.2);
    const step = i =>
        Math.max(
            ...Array.from({ length: 20 }, (_, k) =>
                Math.abs(b.heights[(BAND + 20 + k + 1) * b.nx + i] - b.heights[(BAND + 20 + k) * b.nx + i]),
            ),
        );
    const mean = i => Array.from({ length: 20 }, (_, k) => b.heights[(BAND + 20 + k) * b.nx + i]).reduce((x, y) => x + y) / 20;
    const rise = mean(10);
    assert.ok(step(10) > 4);
    b.ease(a);
    assert.ok(step(10) < 0.2, `steps ${step(10)}`);
    assert.ok(Math.abs(mean(10) - rise) < 0.5, `rise ${rise} now ${mean(10)}`);
});

test('a grown band carries a detail at the edge on as a patch, not as a streak to its far side; its slope goes on falling', () => {
    const a = Area.create('bg', 3, 'flat', 5);
    const dirt = a.materialIndex('dirt');
    // One dirt sample on the west edge, and the ground rising 2 m over the 5 m in from the edge.
    const j = Math.round(a.ny / 2);
    a.materials[j * a.nx] = dirt;
    for (let jj = 0; jj < a.ny; jj++) for (let i = 0; i <= 8; i++) a.heights[jj * a.nx + i] = 5 + (8 - i) * -0.25 + 2;
    const fill = Band.fill(a),
        grown = Band.grown(a),
        n = BAND;
    const along = b => Array.from({ length: n }, (_, t) => b.materials[(j + n) * b.nx + n - 1 - t] === dirt).filter(Boolean).length;
    assert.equal(along(fill), n, 'the fill: a streak all the way out');
    assert.ok(along(grown) < 4, `grown: ${along(grown)} of ${n} samples out`);
    const k = (j + n) * grown.nx + n;
    assert.ok(grown.heights[k - 8] < grown.heights[k], 'the ground goes on falling past the edge');
});

/** Area `a`'s band grown, and its own samples: `{ band, each(fn) }`, `fn(x, y, main texture's id, rise to its steepest neighbour)`. */
function grownOf(a) {
    const band = Band.grown(a),
        h = band.heights;
    const each = fn => {
        for (let j = 1; j < band.ny - 1; j++)
            for (let i = 1; i < band.nx - 1; i++) {
                if (band.inArea(i, j, a)) continue;
                const k = j * band.nx + i,
                    rise = Math.max(...[k - 1, k + 1, k - band.nx, k + band.nx].map(q => Math.abs(h[q] - h[k])));
                fn((i - band.n) * SPACING, (j - band.n) * SPACING, a.palette[band.materials[k]], rise, k);
            }
    };
    return { band, each };
}
const curve = (featureKind, xy, more) => ({ type: 'curve', featureKind, anchors: xy.map(([x, y]) => ({ x, y })), ...more });

test('a grown band has no rock on its level ground from a cliff inside the area, and has it where a cliff goes on past the edge', () => {
    const a = Area.create('bc', 6, 'flat', 5);
    // Along the north, 12 m in, well clear of the edge; its back a long slope.
    applyCommand(
        a,
        curve(
            'cliff',
            [
                [8, 46],
                [20, 43],
                [32, 48],
                [52, 45],
            ],
            { side: 'left', width: 6, height: 6, falloff: 14, texture: 'rockCliff' },
        ),
    );
    assert.ok(a.materials.includes(a.materialIndex('rockCliff')), 'the cliff is painted');
    let rock = 0;
    grownOf(a).each((_x, _y, id) => (rock += id === 'rockCliff'));
    assert.equal(rock, 0, 'a cliff that stays inside');

    const b = Area.create('bd', 6, 'flat', 5);
    applyCommand(
        b,
        curve(
            'cliff',
            [
                [-30, 30],
                [30, 30],
                [90, 30],
            ],
            { side: 'left', width: 10, height: 6, falloff: 18, texture: 'rockCliff' },
        ),
    );
    let beside = 0,
        level = 0;
    grownOf(b).each((x, y, id, rise) => {
        if (id !== 'rockCliff') return;
        if (x > -2 && x < 0 && Math.abs(y - 30) < 3) beside++;
        if (rise < 0.3 * SPACING) level++;
    });
    assert.ok(beside > 3, `the wall goes on as rock past the edge: ${beside}`);
    assert.equal(level, 0, 'and not over the level ground beside it');
});

test('a grown band runs a road straight on from where it meets the edge, and lays it nowhere else', () => {
    const a = Area.create('br', 6, 'flat', 5);
    applyCommand(
        a,
        curve(
            'road',
            [
                [0, 20],
                [20, 24],
                [30, 40],
                [60, 38],
            ],
            { width: 4, texture: 'gravelGrey', softness: 0 },
        ),
    );
    const out = new Set();
    grownOf(a).each((x, y, id) => {
        if (id !== 'gravelGrey') return;
        const west = x < 0 && Math.abs(y - 20) < 3.5,
            east = x > a.sizeX && Math.abs(y - 38) < 3.5;
        assert.ok(west || east, `road at ${x},${y}`);
        out.add(x);
    });
    assert.ok(out.has(-SPACING) && out.has(-40) && out.has(a.sizeX + 40), 'as far as the band goes');
});

test('a grown band lays a lake’s bed on none of its dry ground', () => {
    const a = Area.create('bl', 6, 'flat', 5);
    applyCommand(
        a,
        curve(
            'stream',
            [
                [10, 20],
                [22, 12],
                [30, 22],
                [20, 30],
            ],
            { shape: 'lake', closed: true, width: 5, depth: 2, level: 4.8, texture: 'sandFine', bank: 3, shelf: 4 },
        ),
    );
    assert.ok(a.materials.includes(a.materialIndex('sandFine')), 'its bed is painted');
    let bed = 0;
    grownOf(a).each((_x, _y, id) => (bed += id === 'sandFine'));
    assert.equal(bed, 0);
});
