// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool's lakes and coasts (lakes.js): their depth profiles (from ajh-finux's water-profiles tests), and through the
// `curve` command as streams of another shape: cut, owned, given back, flooded, refused, stacked with roads, saved and undone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand, startCommand, endCommand, changeOf } = await import('../js/commands.js');
const { carrySize, CARRY_MAX } = await import('../js/revert.js');
const { lakeDepthAt, coastDepthAt, shapeSection, shapeBed, roughShapeDepth } = await import('../js/lakes.js');
const { validCurves } = await import('../js/roads.js');
const { fallColumns, MIN_DROP } = await import('../js/falls.js');
const L = await import('../js/layers.js');
const { pickableCurves } = await import('../js/layerpanel.js');

const S = 0.625;
const nearly = (actual, expected, eps = 1e-6) => assert.ok(Math.abs(actual - expected) <= eps, `${actual} != ${expected}`);
/** A 4-tile area, flat at 5 m, or `f(x, y)`. */
const ground = (f = () => 5, tiles = 4) => {
    const a = Area.create('lk', tiles, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const h = (a, x, y) => a.heights[k(a, x, y)];
const json = a => JSON.stringify(a.toJSON());
/** A square outline (the curve rounds it) round (cx, cy), `r` from the middle to each point. */
const square = (cx = 20, cy = 20, r = 8) => [
    { x: cx - r, y: cy - r },
    { x: cx + r, y: cy - r },
    { x: cx + r, y: cy + r },
    { x: cx - r, y: cy + r },
];
const lake = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    shape: 'lake',
    anchors: square(),
    depth: 2,
    bank: 4,
    ...more,
});
/** A coast running north along x = 20, the sea to its `sea`. */
const coast = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    shape: 'coast',
    anchors: [
        { x: 20, y: 5 },
        { x: 20, y: 35 },
    ],
    width: 10,
    bank: 3,
    depth: 3,
    sea: 'left',
    ...more,
});

test('lake profiles: a steep bank, a smooth bell deepest only at the middle, a capped bell with a flat floor', () => {
    const steep = { depth: 8, bank: 5, profile: 'steep' },
        bell = { depth: 8, bank: 5, profile: 'bell' },
        capped = { depth: 8, bank: 5, profile: 'capped', cap: 2.5 };
    nearly(lakeDepthAt(steep, 0, 5), 0);
    assert.ok(lakeDepthAt(steep, 0.5, 5) > 4);
    nearly(lakeDepthAt(steep, 0.9, 5), 8);
    assert.ok(lakeDepthAt(bell, 0.5, 5) < 0.25);
    nearly(lakeDepthAt(bell, 2.5, 5), 4);
    nearly(lakeDepthAt(bell, 5, 5), 8);
    nearly(lakeDepthAt(capped, 2.5, 5), 2.5);
    nearly(lakeDepthAt(capped, 5, 5), 2.5);
    nearly(lakeDepthAt(capped, 0.5, 5), lakeDepthAt(bell, 0.5, 5));
    // (a broad bell has no flat middle)
    assert.ok(lakeDepthAt(bell, 5, 10) < 8);
    assert.ok(lakeDepthAt(bell, 9, 10) > lakeDepthAt(bell, 5, 10));
    // The fixed curves over the bank's width.
    nearly(lakeDepthAt({ depth: 4, bank: 4, profile: 'bowl' }, 2, 10), 2);
    nearly(lakeDepthAt({ depth: 4, bank: 4, profile: 'shelf' }, 1.6, 10), 0.8);
    nearly(lakeDepthAt({ depth: 4, bank: 4, profile: 'flat' }, 0.8, 10), 4);
    for (const s of [steep, bell, capped]) {
        const { width, points } = shapeSection(s, 5);
        assert.equal(width, 10);
        for (let i = 0; i < points.length; i++) nearly(points[i][1], points.at(-1 - i)[1]);
    }
});

test('coast profile: a shelf to a fifth of the depth, then on down to the full depth at its width', () => {
    const c = { depth: 6, width: 5, bank: 2.5 };
    nearly(coastDepthAt(c, 0), 0);
    nearly(coastDepthAt(c, 2.5), 1.2);
    nearly(coastDepthAt(c, 5), 6);
    assert.ok(coastDepthAt(c, 1) < coastDepthAt(c, 2) && coastDepthAt(c, 3) < coastDepthAt(c, 4));
    const { width, points } = shapeSection({ shape: 'coast', ...c });
    assert.equal(width, 5);
    nearly(points.at(-1)[1], 6);
});

test('a narrow lake fits its profile to its inside: full depth at its middle line', () => {
    const a = ground();
    for (const [profile, want] of [
        ['steep', 2],
        ['bell', 2],
        ['capped', 1.25],
    ]) {
        const s = {
            shape: 'lake',
            anchors: [
                { x: 10, y: 5 },
                { x: 12.5, y: 5 },
                { x: 12.5, y: 20 },
                { x: 10, y: 20 },
            ],
            depth: 2,
            bank: 15,
            profile,
            ...(profile === 'capped' && { cap: 1.25 }),
        };
        const b = shapeBed(a, s, 12000);
        assert.ok(b.reach > 0.6 && b.reach < 3, `reach ${b.reach}`);
        nearly(Math.max(...b.depth.values()), want, 0.05);
    }
});

test('a dry lake cuts only inside its outline, deepest at its middle, the ground only going down', () => {
    const a = ground(),
        was = a.heights.slice();
    const r = applyCommand(a, lake());
    assert.equal(r.curve, 1);
    const c = a.curves[0];
    assert.deepEqual(
        { shape: c.shape, featureKind: c.featureKind, depth: c.depth, bank: c.bank, profile: c.profile, width: c.width },
        { shape: 'lake', featureKind: 'stream', depth: 2, bank: 4, profile: 'bell', width: undefined },
    );
    nearly(h(a, 20, 20), 3, 0.05);
    assert.equal(h(a, 20, 5), 5, 'outside the outline');
    assert.equal(h(a, 31, 20), 5);
    for (let n = 0; n < was.length; n++) assert.ok(a.heights[n] <= was[n]);
    assert.ok(h(a, 14, 20) > h(a, 17, 20) && h(a, 17, 20) > h(a, 20, 20), 'it deepens towards its middle');
    assert.equal(a.water.length, 0);
    assert.ok(c.bed.length > 400 && c.bed.every(([n, under, owned]) => owned === a.heights[n] && under === was[n]));
    // One step: undo gives it all back.
    a.undo();
    assert.deepEqual([...a.heights], [...was]);
    assert.equal(a.curves.length, 0);
});

test('a wet lake holds its water at its level in its bed, its banks sloping up to the ground; deleting it gives all back', () => {
    const a = ground(),
        was = a.heights.slice(),
        before = json(a);
    applyCommand(a, lake({ level: 4.5 }));
    const c = a.curves[0];
    assert.ok(c.water.length > 0);
    assert.ok(a.water.every(b => b.level === 4.5));
    nearly(h(a, 20, 20), 2.5, 0.05);
    assert.ok(a.waterLevel[k(a, 20, 20)] === 4.5, 'water over its middle');
    assert.ok(Number.isNaN(a.waterLevel[k(a, 20, 2)]), 'none outside');
    // The banks: past the outline the ground slopes up from the water at 45 degrees.
    const inside = shapeBed(a, c, 12000).depth,
        banks = c.bed.filter(e => !inside.has(e[0]));
    assert.ok(banks.length > 50);
    for (const [, under, owned] of banks) assert.ok(owned >= 4.5 && owned < under && under - owned <= 0.5 + 1e-6);
    applyCommand(a, { type: 'curveRemove', id: c.id });
    assert.deepEqual([...a.heights], [...was]);
    assert.equal(a.water.length, 0);
    a.undo();
    a.undo();
    assert.deepEqual([...a.heights], [...was]);
    assert.deepEqual([a.curves.length, a.water.length], [0, 0]);
    assert.equal(JSON.parse(json(a)).heights, JSON.parse(before).heights);
});

test('a lake whose water would spill, or reach the edge, is refused, changing nothing', () => {
    const a = ground(),
        before = json(a);
    // (it says where, and the level that holds)
    let said = '';
    assert.throws(
        () => applyCommand(a, lake({ level: 6 })),
        e => {
            said = e.message;
            return /spill out of its bed at \([\d.]+, [\d.]+\), where the ground is/.test(said);
        },
    );
    const b = ground();
    applyCommand(b, lake({ level: +said.match(/level to ([\d.]+) m/)[1] }));
    assert.ok(b.water.length > 0);
    assert.throws(
        () =>
            applyCommand(
                a,
                lake({
                    anchors: [
                        { x: -2, y: 10 },
                        { x: 10, y: 10 },
                        { x: 10, y: 20 },
                        { x: -2, y: 20 },
                    ],
                    level: 4.9,
                }),
            ),
        /reaches the area's edge/,
    );
    assert.throws(() => applyCommand(a, lake({ anchors: square().slice(0, 2) })), /3 points/);
    assert.throws(() => applyCommand(a, lake({ profile: 'capped' })), /floor/);
    assert.throws(() => applyCommand(a, lake({ profile: 'deep' })), /profile/);
    assert.equal(json(a), before);
});

test('a lake keeps clear of chasms; a road levelled over it crosses as a causeway and gives it back', () => {
    const a = ground();
    applyCommand(a, lake());
    const cut = a.heights.slice();
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 2, y: 20 },
            { x: 38, y: 20 },
        ],
        width: 4,
        level: true,
        texture: 'tttr_road',
    });
    nearly(h(a, 20, 20), 5, 0.1);
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.deepEqual([...a.heights], [...cut]);
    // A chasm under a new lake refuses it.
    const b = ground();
    applyCommand(b, { type: 'stroke', tool: 'chasm', radius: 2, fill: false, points: [{ x: 20, y: 20 }] });
    assert.throws(() => applyCommand(b, lake()), /chasm/);
});

test('ground changed by hand in a lake stays when the lake goes', () => {
    const a = ground(),
        was = a.heights.slice();
    applyCommand(a, lake());
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1, strength: 1, points: [{ x: 20, y: 20, dt: 0.3 }] });
    const mine = h(a, 20, 20);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(h(a, 20, 20), mine);
    assert.equal(h(a, 14, 14), was[k(a, 14, 14)]);
});

test('a dry coast cuts only its sea side, its ends eased back up; the sea turned the other way swaps the side', () => {
    const a = ground(),
        was = a.heights.slice();
    applyCommand(a, coast());
    // Walking north, left is west.
    assert.equal(h(a, 21, 20), 5, 'the land side stays');
    assert.equal(h(a, 20, 20), 5, 'the shore line itself');
    nearly(h(a, 20 - 3, 20), 5 - 0.6, 0.05);
    nearly(h(a, 20 - 9.9, 20), 2, 0.1);
    // Past each end the bed eases back up to the land over the shelf's width (3 m): rounded ends, no square step.
    for (const [y, out] of [
        [5, 1],
        [35, -1],
    ]) {
        const at = d => h(a, 12, y - out * d);
        nearly(at(0), h(a, 12, 20), 0.02);
        assert.ok(at(0) < at(1) && at(1) < at(2) && at(2) < 5, `easing at ${y}: ${[0, 1, 2].map(at)}`);
        assert.equal(at(3.2), 5, `the land past ${y}`);
    }
    for (let n = 0; n < was.length; n++) assert.ok(a.heights[n] <= was[n]);
    applyCommand(a, { ...coast({ sea: 'right' }), id: 1 });
    assert.equal(h(a, 17, 20), 5);
    nearly(h(a, 23, 20), 5 - 0.6, 0.05);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.deepEqual([...a.heights], [...was]);
});

test('a coast that crosses itself, has its shelf too wide, or spills landward is refused', () => {
    const a = ground(),
        before = json(a);
    assert.throws(
        () =>
            applyCommand(
                a,
                coast({
                    anchors: [
                        { x: 5, y: 5 },
                        { x: 30, y: 30 },
                        { x: 30, y: 5 },
                        { x: 5, y: 30 },
                    ],
                }),
            ),
        /crosses itself/,
    );
    assert.throws(() => applyCommand(a, coast({ bank: 9.8 })), /shelf/);
    assert.throws(() => applyCommand(a, coast({ sea: 'up' })), /left or its right/);
    // (a sea lower than the land beside it runs out over the land)
    const low = ground(x => (x < 20 ? 4 : 5));
    assert.throws(() => applyCommand(low, coast({ level: 4.5 })), /spill/);
    assert.equal(json(a), before);
});

test('lakes and coasts save and open again; a bad one is left out', () => {
    const a = ground();
    applyCommand(a, lake({ profile: 'capped', cap: 1, texture: 'tttr_sand', fade: 2 }));
    applyCommand(
        a,
        coast({
            anchors: [
                { x: 38, y: 2 },
                { x: 38, y: 38 },
            ],
            width: 6,
            bank: 2,
        }),
    );
    const b = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(b), json(a));
    assert.equal(b.curves[0].cap, 1);
    assert.equal(b.curves[1].sea, 'left');
    // (the coast's sea runs on out into the band: its heights there are kept too)
    const n = a.heights.length,
        nb = a.band.heights.length;
    assert.ok(validCurves(JSON.parse(json(a)).curves, n, nb));
    assert.ok(!validCurves([{ ...JSON.parse(json(a)).curves[0], profile: 'deep' }], n, nb));
    assert.ok(!validCurves([{ ...JSON.parse(json(a)).curves[1], bank: 6 }], n, nb));
});

test("a lake's bed paint covers its inside, fading in from the shore", () => {
    const a = ground();
    const r = applyCommand(a, lake({ texture: 'tttr_sand', fade: 2 }));
    assert.ok(r.rect);
    const sand = a.palette.indexOf('tttr_sand');
    assert.equal(a.materials[k(a, 20, 20)], sand);
    assert.notEqual(a.materials[k(a, 20, 5)], sand);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.notEqual(a.materials[k(a, 20, 20)], sand);
});

/** A coast down the east side, its sea out to the area's edge and on past it. */
const eastSea = (more = {}) =>
    coast({
        anchors: [
            { x: 32, y: 2 },
            { x: 32, y: 38 },
        ],
        width: 12,
        bank: 3,
        sea: 'right',
        ...more,
    });
/** Band sample at area metres (x, y). */
const bk = (a, x, y) => (Math.round(y / S) + a.band.n) * a.band.nx + Math.round(x / S) + a.band.n;

test("a coast's sea runs on past the area's edge into the band, no wall at the edge; deleting it gives the band back", () => {
    const a = ground(),
        band = a.band.heights.slice();
    applyCommand(a, eastSea());
    const edge = h(a, 40, 20);
    nearly(edge, 5 - coastDepthAt({ depth: 3, width: 12, bank: 3 }, 8), 0.02);
    // Past the edge the band follows the profile out to the coast's width, then stays as deep: no wall.
    nearly(a.band.heights[bk(a, 40.625, 20)], 5 - coastDepthAt({ depth: 3, width: 12, bank: 3 }, 8.625), 0.02);
    nearly(a.band.heights[bk(a, 44.375, 20)], 2, 0.02);
    nearly(a.band.heights[bk(a, 60, 20)], 2, 0.02);
    // In front of land the band stays as it was; so does it out past the coast's ends beside the area, where its bed has eased
    // back up: no channel runs on north or south.
    for (const [x, y] of [
        [20, -10],
        [36, -10],
        [36, 50],
    ])
        assert.equal(a.band.heights[bk(a, x, y)], band[bk(a, x, y)], `(${x}, ${y})`);
    // Out past the edge the shore beyond its end opens out, curving away from the line: open sea, not a straight channel.
    const reach = x => {
        let y = 0;
        while (y > -49 && a.band.heights[bk(a, x, y - S)] < band[bk(a, x, y - S)] - 0.01) y -= S;
        return -y;
    };
    const opens = [41.25, 50, 60, 70].map(reach);
    assert.ok(opens[0] <= 3 && opens[0] < opens[1] && opens[1] < opens[2] && opens[2] < opens[3], `opens out: ${opens}`);
    // It eases: each sample past the end no deeper than the one before it, out to the land.
    const east = [];
    for (let y = 2; y > -opens[2] - 1; y -= S) east.push(a.band.heights[bk(a, 60, y)]);
    assert.ok(east.every((h, k) => !k || h >= east[k - 1] - 1e-6) && east.at(-1) === 5, `eased: ${east}`);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    for (let k = 0; k < band.length; k++) assert.ok(Math.abs(a.band.heights[k] - band[k]) <= 0.011, `band sample ${k}`);
    // A shorter coast, its ends inside the area: past them the band's bed eases back up to the land as the area's does.
    applyCommand(
        a,
        eastSea({
            anchors: [
                { x: 32, y: 10 },
                { x: 32, y: 30 },
            ],
        }),
    );
    const at = y => a.band.heights[bk(a, 44.375, y)];
    assert.ok(at(20) < at(9.375) && at(9.375) < at(8.125) && at(8.125) < 5, `easing: ${[20, 9.375, 8.125].map(at)}`);
    assert.equal(at(4.375), band[bk(a, 44.375, 4.375)]);
});

test("a coast's or a stream's bed paint runs on past the edge as its bed does; removing it gives the band's paint back", () => {
    for (const more of [{}, { shape: undefined, bank: undefined, sea: undefined, width: 8, depth: 2 }]) {
        const a = ground(),
            before = a.band.materials.slice(),
            line = [
                { x: 20, y: 5 },
                { x: 20, y: 20 },
                { x: 20, y: 40 },
            ];
        a.materialIndex('sandFine');
        const cmd = coast({ anchors: line, texture: 'sandFine', ...more });
        for (const f of Object.keys(cmd)) if (cmd[f] === undefined) delete cmd[f];
        applyCommand(a, cmd);
        const sand = a.palette.indexOf('sandFine'),
            b = a.band,
            c = a.curves[0],
            cut = [];
        for (let q = 0; q < b.materials.length; q++) if (b.heights[q] < 4.5 && !b.inArea(q % b.nx, Math.floor(q / b.nx), a)) cut.push(q);
        assert.ok(cut.length > 50, `${cut.length}`);
        assert.ok(
            cut.filter(q => b.materials[q] === sand).length > cut.length * 0.9,
            `${JSON.stringify(more)}: ${cut.filter(q => b.materials[q] === sand).length} of ${cut.length}`,
        );
        assert.ok(c.bandRuns && validCurves(JSON.parse(json(a)).curves, a.nx * a.ny, b.nx * b.ny, a.nx));
        applyCommand(a, { type: 'curveRemove', id: c.id });
        assert.deepEqual(a.band.materials, before);
    }
});

test("a wet coast's water may reach the edge and runs on into the band; it stays editable, and the export has it past the edge", () => {
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = a.curves[0];
    assert.ok(c.water.length > 0);
    assert.ok(
        a.water.some(b => b.bounds[2] > a.nx - 1),
        'a body reaching out past the edge',
    );
    assert.equal(a.waterLevel[k(a, 40, 20)], 4.5, 'water at the edge');
    assert.equal(a.band.waterLevel[bk(a, 50, 20)], 4.5, 'and past it');
    // Past its ends, where the shore opens out in the band, the water fills the bed up to where it meets the level.
    for (const [x, y] of [
        [60, -4],
        [60, 42],
    ]) {
        assert.ok(a.band.heights[bk(a, x, y)] < 4.5, `cut below the level at (${x}, ${y})`);
        assert.equal(a.band.waterLevel[bk(a, x, y)], 4.5, `under water at (${x}, ${y})`);
    }
    assert.ok(Number.isNaN(a.band.waterLevel[bk(a, 36, -20)]), 'not in front of the land');
    assert.ok(Number.isNaN(a.waterLevel[k(a, 25, 20)]), 'not on the land side');
    // Changed again with water there: no draining first.
    applyCommand(a, { ...eastSea({ level: 4.6, depth: 4 }), id: c.id });
    assert.equal(a.band.waterLevel[bk(a, 50, 20)], Math.fround(4.6));
    // Saved and opened again, the same.
    const b = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(b), json(a));
    b.floodWater();
    assert.equal(b.band.waterLevel[bk(b, 50, 20)], Math.fround(4.6));
    a.undo();
    assert.equal(a.band.waterLevel[bk(a, 50, 20)], 4.5);
});

test("a wet coast whose water would run past its shore in the band, or a lake's at the edge, is refused", () => {
    const a = ground();
    // The band low all round: a sea across the north-east corner would run on round it, in front of the land.
    for (let j = 0; j < a.band.ny; j++)
        for (let i = 0; i < a.band.nx; i++) if (!a.band.inArea(i, j, a)) a.band.heights[j * a.band.nx + i] = 3;
    const before = json(a);
    assert.throws(
        () =>
            applyCommand(
                a,
                eastSea({
                    level: 4.5,
                    width: 8,
                    bank: 2,
                    anchors: [
                        { x: 26, y: 2 },
                        { x: 40, y: 16 },
                    ],
                }),
            ),
        /past its shore/,
    );
    assert.equal(json(a), before);
    const b = ground();
    assert.throws(
        () =>
            applyCommand(
                b,
                lake({
                    anchors: [
                        { x: 30, y: 10 },
                        { x: 44, y: 10 },
                        { x: 44, y: 30 },
                        { x: 30, y: 30 },
                    ],
                    level: 4.9,
                }),
            ),
        /reaches the area's edge/,
    );
});

test('a coast on a canvas made from its area keeps its sea past the edge as its bed', async () => {
    const { curvesOnto } = await import('../js/roads.js');
    const a = ground();
    applyCommand(a, eastSea());
    const [c] = curvesOnto(a, a.band.nx, a.band.ny, a.band.n);
    assert.equal(c.bandHeights, undefined);
    assert.ok(c.bed.length > a.curves[0].bed.length);
    assert.ok(validCurves([c], a.band.nx * a.band.ny, 0, a.band.nx));
});

test("falls at the area's edge as the engine finds them: from its tiles' samples, and out into water past the edge, in the band", () => {
    const a = ground(x => (x < 20 ? 10 : 5));
    // A pond on the high ground from the west edge to near its cliff (x = 20), the sea below it, both running north and south
    // to the edge; past the west edge the band's ground lower, with water of its own from 2.5 m out.
    a.surfaceLevel.fill(NaN);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const x = i * S;
            if (x <= 19.375) a.surfaceLevel[j * a.nx + i] = 10.3;
            if (x >= 22) a.surfaceLevel[j * a.nx + i] = 5.5;
        }
    a.water = [{ id: 1 }];
    for (let j = 0; j < a.band.ny; j++)
        for (let i = 0; i < a.band.n; i++) {
            a.band.heights[j * a.band.nx + i] = 5;
            if (i < a.band.n - 4) a.band.surfaceLevel[j * a.band.nx + i] = 5.5;
        }
    const cols = fallColumns(a),
        east = cols.filter(c => c.dir[0] === 1),
        west = cols.filter(c => c.dir[0] === -1);
    // (one column off each sample in a tile on the pond's east shore: none from the edge's last row, which is in no tile)
    assert.equal(east.length, a.ny - 1);
    assert.ok(east.every(c => c.wet && c.start[1] < (a.ny - 1) * S));
    // (and off its west shore, the area's edge, down into the band's water)
    assert.equal(west.length, a.ny - 1);
    assert.ok(west.every(c => c.wet && c.foot[0] < 0 && c.foot[2] === 5.5));
});

test("a lake's line goes round its outline, back to its start, wherever a tool draws or picks curves by their line", async () => {
    const { curveLine } = await import('../js/sides.js');
    const { readFileSync, readdirSync } = await import('node:fs');
    const p = curveLine({ featureKind: 'stream', shape: 'lake', anchors: square() });
    nearly(p[0].x, p.at(-1).x);
    nearly(p[0].y, p.at(-1).y);
    const c = curveLine({ featureKind: 'stream', shape: 'coast', anchors: coast().anchors });
    assert.ok(Math.hypot(c[0].x - c.at(-1).x, c[0].y - c.at(-1).y) > 20, "a coast's runs along it");
    // (Draw and Select both: a drawn curve's line from curveLine, so neither leaves a lake's closing side out)
    const dir = new URL('../js/', import.meta.url);
    for (const f of readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'sides.js'))
        assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /linePath\(c\.anchors/, `${f}: use curveLine(c)`);
});

test('on a canvas made from its area, a coast changed there keeps its sea as far out as it reached; removed, the ground comes back', async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5),
        ref = CanvasArea.fromArea(ground(), 'lkcv', 5),
        m = 5 * 10,
        ck = (x, y) => k(c, x + m, y + m),
        wet = () => [...c.surfaceLevel].filter(v => !Number.isNaN(v)).length;
    c.floodWater();
    const was = wet(),
        far = [46, 52, 58, 64, 70].map(x => c.heights[ck(x, 20)]);
    for (const v of far) assert.ok(v < 4.5, `under the sea before: ${v}`);
    applyCommand(c, { ...eastSea({ level: 4.6, anchors: c.curves[0].anchors }), id: c.curves[0].id });
    c.floodWater();
    for (const [n, x] of [46, 52, 58, 64, 70].entries()) nearly(c.heights[ck(x, 20)], far[n] + 0.1, 0.011);
    assert.ok(wet() >= was * 0.95, `the sea stays: ${was} wet samples, now ${wet()}`);
    const hd = JSON.parse(JSON.stringify(c.header()));
    assert.deepEqual(CanvasArea.fromHeader({ header: hd, version: 'v', blocks: {} }, {}).curves, c.curves);
    const changed = [...c.heights];
    applyCommand(c, { type: 'curveRemove', id: c.curves[0].id });
    assert.deepEqual([...c.heights], [...ref.heights]);
    c.undo();
    assert.deepEqual([...c.heights], changed);
    // (with more room than the band, its edge carried out: the sea runs on to the canvas's edge, and goes with the coast)
    const d = CanvasArea.fromArea(a, 'lkcv', 7),
        dm = 7 * 10;
    d.floodWater();
    assert.ok(!Number.isNaN(d.surfaceLevel[k(d, 100 + dm, 20 + dm)]), 'its water runs on past the band');
    applyCommand(d, { ...eastSea({ level: 4.6, anchors: d.curves[0].anchors }), id: d.curves[0].id });
    assert.ok(d.heights[k(d, 100 + dm, 20 + dm)] < 4.6, 'past the band');
    applyCommand(d, { type: 'curveRemove', id: d.curves[0].id });
    assert.deepEqual([...d.heights], [...CanvasArea.fromArea(ground(), 'lkcv', 7).heights]);
});

test("a coast's sea past the edge is held to its own pieces: band ground lowered later in front of the land takes none of it", () => {
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    // A ditch dug by hand in the band, from the sea north along the edge in front of the land.
    for (let y = 0; y >= -30; y -= S)
        for (const x of [40.625, 41.25]) a.band.heights[bk(a, x, y)] = Math.min(a.band.heights[bk(a, x, y)], 3);
    a.floodWater();
    assert.equal(a.band.waterLevel[bk(a, 50, 20)], 4.5, 'the sea past the edge');
    assert.ok(Number.isNaN(a.band.waterLevel[bk(a, 41.25, -20)]), 'none in the ditch');
});

test('band ground the builder changed by hand stays theirs when the coast is changed, saved and opened again', () => {
    const a = ground();
    applyCommand(a, eastSea());
    const k = bk(a, 46.25, 20),
        cut = a.band.heights[k];
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1.5, strength: 1, points: [{ x: 46.25, y: 20, dt: 0.5 }] });
    const raised = a.band.heights[k];
    assert.ok(raised > cut + 0.1, `raised by hand: ${cut} to ${raised}`);
    applyCommand(a, { ...eastSea({ depth: 4 }), id: a.curves[0].id });
    assert.equal(a.band.heights[k], raised, 'changing the coast leaves it');
    assert.ok(a.band.heights[bk(a, 60, 20)] < cut, 'and cuts the rest deeper');
    const b = Area.fromJSON(JSON.parse(json(a)));
    assert.deepEqual(b.curves[0].bandKept, a.curves[0].bandKept);
    assert.ok(b.curves[0].bandKept.includes(k));
});

test("without a band round it, a coast's water may not reach the area's edge", () => {
    const a = ground();
    a.band = null;
    assert.throws(() => applyCommand(a, eastSea({ level: 4.5 })), /reaches the area's edge/);
});

test("on a canvas a coast's sea runs on to the canvas's edge, its water too, and opens again as it was, said nothing of", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const c = CanvasArea.create('cvsea', 16, 'flat', 5);
    // (160 m across, the coast 10 m in from its east edge: its sea to the west, most of the canvas, a bed saved packed)
    applyCommand(
        c,
        coast({
            anchors: [
                { x: 150, y: 5 },
                { x: 150, y: 155 },
            ],
            width: 20,
            bank: 4,
            depth: 3,
            level: 4.5,
        }),
    );
    nearly(h(c, 0, 80), 1.5, 1e-4);
    c.floodWater();
    assert.equal(c.waterLevel[k(c, 0, 80)], 4.5, 'its water at the edge');
    assert.ok(c.curves[0].bed.length > 12000, `a big bed: ${c.curves[0].bed.length}`);
    const hd = JSON.parse(JSON.stringify(c.header()));
    assert.ok(!Array.isArray(hd.curves[0].bed) && typeof hd.curves[0].bed.under === 'string', 'saved packed');
    const d = CanvasArea.fromHeader({ header: hd, version: 'v', blocks: {} }, {});
    assert.deepEqual(d.curves, c.curves);
    assert.deepEqual(d.openNotes, [], 'no curve left out');
    // A lake's water still may not reach it.
    const e = CanvasArea.create('cvlk', 4, 'flat', 5);
    assert.throws(() => applyCommand(e, lake({ anchors: square(4, 20, 6), level: 4.5 })), /reaches the area's edge/);
});

test('a bed of more samples than a stream holds saves packed, and reads back the same, hand-changed samples and all', () => {
    const a = ground(() => 5, 16);
    applyCommand(
        a,
        coast({
            anchors: [
                { x: 150, y: 5 },
                { x: 150, y: 155 },
            ],
            width: 20,
            bank: 4,
            depth: 3,
        }),
    );
    // (one sample the builder changed by hand since: kept as it is)
    a.curves[0].bed[100] = [...a.curves[0].bed[100], 0];
    const o = JSON.parse(json(a)),
        b = Area.fromJSON(o);
    assert.equal(typeof o.curves[0].bed.cut, 'string');
    assert.deepEqual(o.curves[0].bed.free, [[a.curves[0].bed[100][0], 1]]);
    assert.deepEqual(b.curves, a.curves);
    assert.deepEqual(b.openNotes, []);
    // A small one stays as it was, so a file without a big one reads as before.
    const c = ground();
    applyCommand(c, farSea());
    assert.ok(Array.isArray(JSON.parse(json(c)).curves[0].bed));
    // A packed one that doesn't add up is left out, and said so.
    o.curves[0].bed.runs[0][1] += 1;
    assert.equal(Area.fromJSON(o).curves.length, 0);
    o.curves[0].bed.runs[0][1] -= 1;
    // So is one whose hand-changed runs don't: read at once, not counted out ten billion samples long.
    for (const free of [[[0, 1e10]], [[0, 0.5]], [[0, -1]], 'all', [[1.5, 1]]]) {
        const t = Date.now();
        assert.equal(Area.fromJSON({ ...o, curves: [{ ...o.curves[0], bed: { ...o.curves[0].bed, free } }] }).curves.length, 0);
        assert.ok(Date.now() - t < 2000, JSON.stringify(free));
    }
});

test("a coast's sea past the edge floods the same when the area is opened again, its band saved to the centimetre", () => {
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const b = Area.fromJSON(JSON.parse(json(a)));
    b.floodWater();
    const wet = x =>
        [...x.band.surfaceLevel].map((v, k) => (Number.isNaN(v) || x.band.inArea(k % x.band.nx, Math.floor(k / x.band.nx), x) ? 0 : 1));
    const [was, now] = [wet(a), wet(b)];
    assert.ok(was.some(Boolean), 'some sea past the edge');
    assert.equal(now.filter((v, k) => v !== was[k]).length, 0);
});

test("a coast's shore past the edge slopes up from the water as it does in the area: no step there, so its line isn't the samples' stairs", () => {
    const a = ground();
    applyCommand(a, eastSea({ level: 3.5 }));
    const band = a.band,
        { nx, ny } = band,
        out = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && !band.inArea(i, j, a);
    let shore = 0,
        worst = 0;
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
            if (!out(i, j) || !(band.heights[j * nx + i] < 3.5)) continue;
            for (const [di, dj] of [
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
            ]) {
                const m = (j + dj) * nx + i + di;
                if (!out(i + di, j + dj) || !(band.heights[m] >= 3.5)) continue;
                shore++;
                worst = Math.max(worst, band.heights[m] - 3.5);
            }
        }
    assert.ok(shore > 20, `a shore past the edge (${shore})`);
    assert.ok(worst <= S + 0.01, `the ground beside the water stands ${worst.toFixed(2)} m over it`);
});

test("a coast's waterline runs smoothly, not along the samples' stairs: in the area and past its edge where its end opens out", () => {
    const a = ground(() => 5, 6);
    applyCommand(
        a,
        coast({
            anchors: [
                { x: 44, y: 56 },
                { x: 42, y: 40 },
                { x: 46, y: 22 },
                { x: 44, y: 4 },
            ],
            width: 24,
            bank: 5,
            depth: 4,
            level: 4.5,
        }),
    );
    const b = a.band,
        n = b.n,
        H = (i, j) => (b.inArea(i, j, a) ? a.heights[(j - n) * a.nx + (i - n)] : b.heights[j * b.nx + i]);
    // (each row's first crossing from the land down into the water east of `from`, between the samples; then how much it
    // wobbles row to row: a straight or gently curving line hardly does)
    const wobble = (j0, j1, from) => {
        const xs = [];
        for (let j = j0; j < j1; j++) {
            let x = null;
            for (let i = from; i < b.nx - 1 && x === null; i++) {
                const h0 = H(i, j) - 4.5,
                    h1 = H(i + 1, j) - 4.5;
                if (h0 >= 0 && h1 < 0) x = (i + h0 / (h0 - h1)) * S;
            }
            xs.push(x);
        }
        const d = xs
            .slice(1, -1)
            .map((x, k) => xs[k] - 2 * x + xs[k + 2])
            .filter(v => !Number.isNaN(v) && v !== null);
        assert.ok(d.length > 30 && xs.every(x => x !== null), 'a shore in every row');
        return Math.sqrt(d.reduce((p, v) => p + v * v, 0) / d.length);
    };
    const inArea = wobble(n + 8, n + 88, n + 30),
        past = wobble(n - 46, n - 10, n + 96);
    assert.ok(inArea < 0.12, `in the area its line wobbles ${inArea.toFixed(2)} m row to row`);
    assert.ok(past < 0.12, `past the edge its line wobbles ${past.toFixed(2)} m row to row`);
});

test('a lake brimming at a cliff top falls into the pool below it; a coast at the edge makes no falls, in the area or past it', () => {
    // (a plateau at 8 m west of x = 20, a cliff, then ground at 1 m with a pool at 0.8 under it, as tests/falls.test.js has)
    const a = Area.create('lk', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) {
            const x = i * S,
                y = j * S;
            a.heights[j * a.nx + i] = x < 20 ? 8 : x < 20.5 ? 4.5 : y >= 12 && y <= 28 && x >= 21.25 && x <= 30 ? 0.3 : 1;
        }
    a.water = [{ i: Math.round(25 / S), j: Math.round(20 / S), level: 0.8, id: 1 }];
    a.floodWater();
    applyCommand(a, lake({ anchors: square(10, 20, 6), level: 7.97 }));
    const cols = fallColumns(a);
    assert.ok(cols.length >= 5, `${cols.length} columns`);
    for (const c of cols) {
        assert.deepEqual(c.dir, [1, 0]);
        assert.ok(c.wet && Math.abs(c.foot[2] - 0.8) < 1e-3, 'into the pool below');
        assert.ok(c.points[0][2] - c.foot[2] >= MIN_DROP);
    }
    const sea = ground();
    applyCommand(sea, eastSea({ level: 4.5 }));
    assert.ok(sea.water.length > 0);
    assert.equal(fallColumns(sea).length, 0);
});

test('a lake and a coast go in a layer, are hidden and locked with it, and travel in its layer file as drawn', () => {
    const a = ground();
    applyCommand(a, { type: 'layer', action: 'create', id: 'water', name: 'Water' });
    applyCommand(a, lake({ anchors: square(12, 20, 5), level: 4.5, layer: 'water' }));
    applyCommand(a, eastSea({ level: 4.5, layer: 'water' }));
    const items = a.curves.map(L.curveItem);
    assert.deepEqual(a.layers[0].items, items);
    applyCommand(a, { type: 'layer', action: 'show', id: 'water', hidden: true });
    for (const it of items) assert.equal(L.itemShown(a, it), false);
    assert.equal(pickableCurves(a).length, 0, 'hidden: not picked');
    applyCommand(a, { type: 'layer', action: 'show', id: 'water', hidden: false });
    applyCommand(a, { type: 'layer', action: 'lock', id: 'water', locked: true });
    for (const it of items) assert.equal(L.itemShown(a, it) && !L.itemFree(a, it), true);
    assert.equal(pickableCurves(a).length, 0, 'locked: not picked');
    // (its water stays: a layer organises what was drawn, it doesn't undo it)
    assert.ok(a.water.length > 1);
    const v = L.readLayerFile(JSON.stringify(L.layerFile(a, a.layers[0], [], 'test')));
    assert.deepEqual(
        v.curves.map(c => c.shape),
        ['lake', 'coast'],
    );
    for (const c of v.curves) for (const k of ['bed', 'water', 'bandHeights', 'bandKept']) assert.equal(k in c, false, k);
    const b = ground();
    const plan = L.planLayerImport(b, v);
    assert.deepEqual(plan.refused, []);
    applyCommand(b, { type: 'layerImport', id: 'imp', name: 'Water', curves: plan.curves.map(({ type, ...c }) => c), pictures: [] });
    assert.deepEqual(
        b.curves.map(c => c.shape),
        ['lake', 'coast'],
    );
    assert.deepEqual([...b.heights], [...a.heights], 'cut the same');
    assert.deepEqual([...b.band.heights], [...a.band.heights], 'its sea past the edge too');
    assert.equal(b.water.length, a.water.length);
});

test("on a canvas made from its area, a coast moved or turned has its sea past the old edge where it now is, as a band's", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    // (the old area lies at canvas x 50 to 90; read along canvas y 70)
    const at = (c, x) => c.heights[k(c, x, 70)],
        id = a.curves[0].id;
    const changed = more => {
        const c = CanvasArea.fromArea(a, 'lkcv', 5);
        applyCommand(c, { ...eastSea({ level: 4.5, anchors: c.curves[0].anchors }), id, ...more(c.curves[0].anchors) });
        return c;
    };
    // Moved east past the old edge: land to the drawn shore, no wall where the old edge was, the sea deepening from the shore out.
    const east = changed(an => ({ anchors: an.map(p => ({ ...p, x: 120 })) }));
    for (const x of [88, 90, 92, 95, 100, 110, 115]) nearly(at(east, x), 5, 1e-6);
    assert.ok(at(east, 121) < 4.5, `sea from the shore: ${at(east, 121)}`);
    for (const x of [121, 125, 130]) assert.ok(at(east, x + 2.5) <= at(east, x) + 0.01, `no ridge at ${x}`);
    assert.ok(at(east, 139.375) < 2, 'on out to the canvas edge');
    // Its sea turned west: none left past the old east edge.
    const west = changed(() => ({ sea: 'left' }));
    for (const x of [92, 95, 110, 130, 139.375]) nearly(at(west, x), 5, 1e-6);
    // Moved back inside the old area: its sea runs on past its width, over the old edge and on to the canvas's, as deep, no step.
    const inside = changed(an => ({ anchors: an.map(p => ({ ...p, x: 60 })) }));
    for (const x of [75, 88, 90, 92, 95, 110, 130, 139.375]) nearly(at(inside, x), 1.5, 1e-6);
});

test('on a canvas, ground changed by hand on the sea floor past the old edge stays theirs when the coast is changed, as in the band', async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5),
        key = k(c, 110, 70);
    applyCommand(c, { type: 'stroke', tool: 'raise', radius: 1.5, strength: 1, points: [{ x: 110, y: 70, dt: 0.5 }] });
    const raised = c.heights[key];
    applyCommand(c, { ...eastSea({ level: 4.6, depth: 4, anchors: c.curves[0].anchors }), id: c.curves[0].id });
    assert.equal(c.heights[key], raised, 'kept');
    assert.ok(c.heights[k(c, 120, 70)] < 1.5, 'and the rest cut deeper');
    applyCommand(c, {
        ...eastSea({ level: 4.6, depth: 3, anchors: c.curves[0].anchors.map(p => ({ ...p, x: p.x + 5 })) }),
        id: c.curves[0].id,
    });
    assert.equal(c.heights[key], raised, 'kept when it moves too');
});

test("a coast on a canvas far larger than its area changes: no sample count too large for a call's arguments", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 16);
    assert.ok(c.curves[0].bed.length > 1e5, `a big bed: ${c.curves[0].bed.length}`);
    applyCommand(c, { ...eastSea({ level: 4.6, anchors: c.curves[0].anchors }), id: c.curves[0].id });
    assert.ok(c.heights[k(c, 300, 200)] < 4.6, 'its sea out to the far edge');
    // (and it keeps where the area was, a few numbers, not every sample's depth)
    assert.deepEqual(c.curves[0].frame, [16 * 16, 16 * 16, a.nx, a.ny]);
    assert.equal(c.curves[0].carried, undefined);
});

test('a canvas saved when a coast kept how deep it cut past the edge opens with where its area was instead', async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5),
        hd = JSON.parse(JSON.stringify(c.header()));
    delete hd.curves[0].frame;
    // (its bed a list, as the old format kept it, and how deep it cut each bed sample past the old edge)
    hd.curves[0].bed = JSON.parse(JSON.stringify(c.curves[0].bed));
    const [x0, y0] = [50 / S, 50 / S],
        inside = key => key % c.nx >= x0 && key % c.nx < x0 + a.nx && ((key / c.nx) | 0) >= y0 && ((key / c.nx) | 0) < y0 + a.ny;
    hd.curves[0].carried = hd.curves[0].bed.filter(e => !inside(e[0])).map(e => [e[0], e[1] - e[2]]);
    assert.ok(hd.curves[0].carried.length > 1000);
    const d = CanvasArea.fromHeader({ header: hd, version: 'v', blocks: {} }, {});
    assert.deepEqual(d.curves[0].frame, [x0, y0, a.nx, a.ny]);
    assert.equal(d.curves[0].carried, undefined);
});

test("a canvas saved the old way whose pieces were recut since finds its area from the coast's own bed", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const P = await import('../js/pieces.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5),
        frame = c.curves[0].frame,
        inside = k => {
            const i = k % c.nx,
                j = (k / c.nx) | 0;
            return i >= frame[0] && i < frame[0] + frame[2] && j >= frame[1] && j < frame[1] + frame[3];
        };
    // The same change on the canvas as made, to compare with.
    const want = CanvasArea.fromArea(a, 'lkcv', 5);
    applyCommand(want, { ...eastSea({ level: 4.6, anchors: want.curves[0].anchors }), id: want.curves[0].id });
    for (const [label, recut] of [
        ['one piece', st => P.grid(st, 1, 1, c.tiles, c.tilesY)],
        ['four pieces', st => P.grid(st, 2, 2, c.tiles, c.tilesY)],
    ]) {
        const r = recut({ canvas: 'lkcv', pieces: c.canvas.pieces, nextId: c.canvas.pieceNextId });
        assert.equal(r.error, undefined, label);
        const hd = JSON.parse(JSON.stringify(c.header()));
        hd.pieces = r.pieces;
        hd.pieceNextId = r.nextId;
        delete hd.curves[0].frame;
        // (its bed a list, as the old format kept it, and how deep it cut each bed sample past the old edge)
        hd.curves[0].bed = JSON.parse(JSON.stringify(c.curves[0].bed));
        hd.curves[0].carried = hd.curves[0].bed.filter(e => !inside(e[0])).map(e => [e[0], e[1] - e[2]]);
        // (ground kept by hand past the edge was in the bed but not carried: out at the canvas's edge, and one sample past the area's)
        const kept = [k(c, 139.375, 70), k(c, 90.625, 30)].map(key => [key, c.heights[key], c.heights[key], 0]);
        hd.curves[0].carried = hd.curves[0].carried.filter(e => !kept.some(q => q[0] === e[0]));
        hd.curves[0].bed = [...hd.curves[0].bed.filter(e => !kept.some(q => q[0] === e[0])), ...kept].sort((p, q) => p[0] - q[0]);
        const d = CanvasArea.fromHeader({ header: hd, version: 'v', blocks: {} }, {});
        d.heights.set(c.heights);
        d.materials.set(c.materials);
        d.floodWater();
        assert.deepEqual(d.curves[0].frame, frame, label);
        applyCommand(d, { ...eastSea({ level: 4.6, anchors: d.curves[0].anchors }), id: d.curves[0].id });
        let off = 0;
        for (let i = 0; i < d.heights.length; i++)
            if (!kept.some(q => q[0] === i) && Math.abs(d.heights[i] - want.heights[i]) > 0.011) off++;
        assert.equal(off, 0, `${label}: the same sea as the canvas as made, but the ground kept by hand`);
    }
});

test("a coast whose area frame isn't within the canvas is left out when the canvas opens", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5);
    for (const frame of [
        [20000, 0, 65, 2],
        [200, 0, 65, 65],
        [0, 200, 65, 65],
    ]) {
        const hd = JSON.parse(JSON.stringify(c.header()));
        hd.curves[0].frame = frame;
        assert.deepEqual(CanvasArea.fromHeader({ header: hd, version: 'v', blocks: {} }, {}).curves, [], JSON.stringify(frame));
    }
    const ok = JSON.parse(JSON.stringify(c.header()));
    assert.equal(CanvasArea.fromHeader({ header: ok, version: 'v', blocks: {} }, {}).curves.length, 1, 'its own frame opens');
});

test('a coast changed on a canvas made from its area can be undone while sharing: what it carries is under the limit', async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5),
        run = startCommand(c, { ...eastSea({ level: 4.6, anchors: c.curves[0].anchors }), id: c.curves[0].id });
    endCommand(c, run);
    const size = carrySize(changeOf(c, run));
    assert.ok(size <= CARRY_MAX, `${size} bytes`);
});

// A coast drawn the natural way, from one side of the area to the other, and a lake over most of it: as large as the area
// holds, not a stream's 12,000 samples (STREAM_SAMPLES_MAX).
/** The largest area (32 by 32 tiles), its ground falling gently east, with `cmd` cut into it: checked cut, saved, read back,
 *  undone, and cut the same again in a fresh copy (as each editor in a live session does). */
function wholeArea(cmd) {
    const a = ground((x, y) => 5 + 0.002 * (320 - x) + 0.001 * y, 32),
        was = a.heights.slice(),
        copy = Area.fromJSON(JSON.parse(json(a)));
    applyCommand(a, cmd);
    const c = a.curves.at(-1);
    assert.ok(c.bed.length > 12000, `a bed of ${c.bed.length} samples`);
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(back.curves.length, 1, 'read back with its curve');
    assert.deepEqual(back.curves[0].bed, c.bed);
    assert.deepEqual(back.heights, a.heights);
    applyCommand(copy, cmd);
    assert.deepEqual(copy.heights, a.heights, 'the same in another editor');
    assert.deepEqual(copy.water, a.water);
    a.undo();
    assert.deepEqual(a.heights, was, 'undone');
    assert.equal(a.curves.length, 0);
    return c;
}

for (const sea of ['left', 'right'])
    test(`a coast 100 m wide right across the largest area cuts, saves, shares and undoes (the sea on its ${sea})`, () => {
        const c = wholeArea(
            coast({
                anchors: [
                    { x: 160, y: 0 },
                    { x: 175, y: 160 },
                    { x: 160, y: 320 },
                ],
                width: 100,
                bank: 20,
                depth: 6,
                sea,
                level: 4.8,
            }),
        );
        assert.ok(c.water.length > 128, `${c.water.length} pieces of water`);
    });

test('a lake over most of the largest area cuts, saves, shares and undoes', () => {
    const c = wholeArea(lake({ anchors: square(160, 160, 115), bank: 40, depth: 6, level: 4.8 }));
    assert.ok(c.bed.length > 150000, `a bed of ${c.bed.length} samples`);
});

// A coast north along x = 30, 8 m wide: past its width its sea holds full depth on to the area's edge, no wall.
const farSea = (more = {}) =>
    coast({
        anchors: [
            { x: 30, y: 5 },
            { x: 30, y: 35 },
        ],
        width: 8,
        bank: 2,
        depth: 3,
        sea: 'left',
        ...more,
    });

test("past its width a coast's sea holds its full depth on to the area's edge, either side, dry or wet", () => {
    for (const [sea, xs] of [
        ['left', [22, 15, 5, 0]],
        ['right', [38.125, 39.375]],
    ])
        for (const level of [undefined, 4.5]) {
            const a = ground();
            applyCommand(a, farSea({ sea, ...(level != null && { level }), ...(sea === 'right' && { width: 6 }) }));
            // (a wet one's depth is from its water)
            for (const x of xs) nearly(h(a, x, 20), (level ?? 5) - 3, 1e-4);
            if (level != null) assert.equal(a.waterLevel[k(a, xs.at(-1), 20)], 4.5);
        }
});

test("a coast's rounded ends rise smoothly all the way out to sea: no step where its width ends", () => {
    const a = ground();
    applyCommand(a, farSea());
    // Past its first end (y < 5), along rows across the sea: as high all the way out past its width (x 22), and from there,
    // where the floor begins to rise towards the shore, no step: it rises from there gently, then more.
    for (const y of [4.375, 3.75, 3.125]) {
        for (let x = 0; x <= 21.875; x += S) nearly(h(a, x, y), h(a, 0, y), 1e-4);
        assert.ok(h(a, 0, y) < 5, 'the sea reaches out past the end, rising');
        const steps = [21.875, 22.5, 23.125].map(x => h(a, x + S, y) - h(a, x, y));
        assert.ok(steps[0] <= steps[1] + 1e-4 && steps[1] <= steps[2] + 1e-4 && steps[0] < 0.1, `steps ${steps.map(v => v.toFixed(3))}`);
    }
});

test("a coast's sea past its width stops at a chasm and at other water, as a sea stops at a shore", () => {
    // A chasm right across the area at x = 12: past it the ground stays.
    const a = ground();
    for (let y = 0; y <= 40; y += 1) applyCommand(a, { type: 'stroke', tool: 'chasm', radius: 1, fill: false, points: [{ x: 12, y }] });
    applyCommand(a, farSea());
    nearly(h(a, 18, 20), 2, 1e-4);
    assert.equal(h(a, 5, 20), 5, 'beyond the chasm, untouched');
    // A lake's water out at sea, as high as the sea's: the sea goes round it, joining it, and leaves its bed as it was.
    const b = ground();
    applyCommand(b, lake({ anchors: square(8, 20, 4), level: 4.6 }));
    const bed = h(b, 8, 20);
    applyCommand(b, farSea({ level: 4.6 }));
    assert.equal(h(b, 8, 20), bed, "the lake's bed as it was");
    nearly(h(b, 8, 10), 1.6, 1e-4);
    nearly(h(b, 0, 20), 1.6, 1e-4);
});

test("a coast's sea past the area's edge stops where it stops inside: no cut past the edge beyond a chasm", () => {
    const a = ground();
    for (let y = 0; y <= 40; y += 1) applyCommand(a, { type: 'stroke', tool: 'chasm', radius: 1, fill: false, points: [{ x: 12, y }] });
    const band = a.band.heights.slice();
    applyCommand(a, farSea());
    assert.equal(h(a, 3, 20), 5, 'inside, beyond the chasm: untouched');
    // (past the west edge, by a sample to a few, as high as the ground beside it: no step down at the edge)
    for (const x of [-S, -2 * S, -4 * S]) assert.equal(a.band.heights[bk(a, x, 20)], band[bk(a, x, 20)], `${x}`);
    // Without the chasm the sea runs on out past it.
    const b = ground();
    applyCommand(b, farSea());
    assert.ok(b.band.heights[bk(b, -S, 20)] < 3, 'cut past the edge');
});

test('a coast saved before its sea ran on keeps the bed it was cut with: an edit beside it cuts it again the same', () => {
    // An 8 tile area, a levelled road east to west, and a coast 8 m wide over it as such a file holds them (no `far`).
    const road = (width = 4) => ({
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 10, y: 40 },
            { x: 70, y: 40 },
        ],
        width,
        texture: 'dirt',
        level: true,
    });
    const old = coast({
        anchors: [
            { x: 40, y: 5 },
            { x: 40, y: 75 },
        ],
        width: 8,
        bank: 2,
        far: false,
    });
    const a = ground(() => 5, 8);
    applyCommand(a, road());
    applyCommand(a, old);
    const o = JSON.parse(json(a));
    assert.equal(o.curves[1].far, undefined, "saved as before: the old file's own record");
    const b = Area.fromJSON(o);
    assert.equal(h(b, 20, 20), 5, 'past its width, untouched');
    // Widening the road cuts the coast again along the road: as a coast so drawn cuts all of it.
    applyCommand(b, { ...road(8), id: b.curves[0].id });
    assert.equal(h(b, 5, 40), 5, 'no channel out to the edge along the road');
    assert.equal(h(b, 20, 41), 5);
    // (the road changed goes on top: drawn so, as a whole)
    assert.deepEqual(
        b.curves.map(c => c.featureKind),
        ['stream', 'road'],
    );
    const c = ground(() => 5, 8);
    applyCommand(c, old);
    applyCommand(c, road(8));
    assert.ok(
        b.heights.every((v, k) => v === c.heights[k]),
        'the same heights as cut whole',
    );
    // A coast drawn now runs on to the edge, and an edit beside it cuts it again the same as whole too.
    const d = ground(() => 5, 8);
    applyCommand(d, road());
    applyCommand(d, { ...old, far: undefined });
    assert.equal(d.curves[1].far, true);
    applyCommand(d, { ...road(8), id: d.curves[0].id });
    const e = ground(() => 5, 8);
    applyCommand(e, { ...old, far: undefined });
    applyCommand(e, road(8));
    assert.ok(d.heights.every((v, k) => v === e.heights[k]));
    assert.ok(h(d, 5, 20) < 3, 'its sea on to the edge');
});

test('a winding coast on a big area is cut in seconds, not refused', () => {
    const a = Area.create('wind', 32, 'flat', 5);
    const anchors = [];
    for (let j = 0; j <= 30; j++) anchors.push({ x: 160 + (j % 2 ? 25 : -25), y: 4 + j * 10.4 });
    const t = Date.now();
    applyCommand(a, { ...coast({ anchors, width: 60, bank: 10, depth: 4 }), level: 4.5 });
    assert.ok(Date.now() - t < 20000, `${Date.now() - t} ms`);
    assert.ok(h(a, 2, 160) < 1 && h(a, 318, 160) === 5, 'its sea out to the west edge, the land east');
});

test("a stream drawn into a coast's sea isn't taken for the builder's change to the coast by the next edit", () => {
    const sea = {
        type: 'curve',
        featureKind: 'stream',
        shape: 'coast',
        anchors: [
            { x: 40, y: 2 },
            { x: 45, y: 40 },
            { x: 40, y: 78 },
        ],
        width: 20,
        bank: 5,
        depth: 6,
        sea: 'left',
        level: 3.5,
    };
    const alone = Area.create('m', 8, 'flat', 5);
    applyCommand(alone, sea);
    const a = Area.create('m', 8, 'flat', 5);
    applyCommand(a, sea);
    applyCommand(a, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 75, y: 70 },
            { x: 35, y: 70 },
        ],
        width: 4,
        depth: 1,
        level: 4.5,
    });
    assert.ok(a.curves[1].mouths?.length, 'the stream runs into the sea');
    // (an edit of nothing the curves own: under the stream the heights are the stream's, the coast's own beneath it)
    applyCommand(a, { type: 'layer', action: 'create', id: 'water', name: 'Water' });
    applyCommand(a, { type: 'layer', action: 'rename', id: 'water', name: 'Sea' });
    assert.deepEqual(
        a.curves.map(c => c.bed.filter(e => e[3] === 0).length),
        [0, 0],
        'no sample is the builder’s',
    );
    // The stream taken away and the coast made deeper, it is as drawn so alone: no step where the stream ran.
    applyCommand(a, { type: 'curveRemove', id: a.curves[1].id });
    applyCommand(a, { ...sea, id: a.curves[0].id, depth: 8 });
    applyCommand(alone, { ...sea, id: alone.curves[0].id, depth: 8 });
    assert.ok(
        a.heights.every((v, i) => v === alone.heights[i]),
        'the coast as drawn',
    );
});

test('the rough look at a lake or a coast while a point is dragged is the bed it plans, on a sparser grid', () => {
    const a = Area.create('r', 32, 'flat', 5),
        stride = 6;
    for (const s of [
        {
            ...coast(),
            anchors: [
                { x: 150, y: 2 },
                { x: 165, y: 160 },
                { x: 150, y: 318 },
            ],
            width: 100,
            bank: 20,
            depth: 6,
            far: true,
        },
        {
            ...coast(),
            anchors: [
                { x: 60, y: 40 },
                { x: 200, y: 120 },
                { x: 260, y: 280 },
            ],
            width: 30,
            bank: 8,
            depth: 4,
            sea: 'right',
        },
        {
            ...lake(),
            anchors: [
                { x: 40, y: 40 },
                { x: 280, y: 40 },
                { x: 280, y: 280 },
                { x: 40, y: 280 },
            ],
            bank: 40,
            depth: 6,
        },
    ]) {
        const exact = shapeBed(a, s, Infinity).depth,
            rough = roughShapeDepth(a, s, stride).depth;
        let grid = 0,
            same = 0;
        for (let j = 0; j < a.ny; j += stride)
            for (let i = 0; i < a.nx; i += stride) {
                const k = j * a.nx + i,
                    e = exact.get(k),
                    r = rough.get(k);
                grid++;
                if (e === undefined ? r === undefined : r !== undefined && Math.abs(e - r) <= 0.1) same++;
            }
        assert.ok(
            [...rough.keys()].every(k => (k % a.nx) % stride === 0 && Math.floor(k / a.nx) % stride === 0),
            'on its grid',
        );
        assert.ok(same >= 0.99 * grid, `${s.shape}: ${same} of ${grid} samples as planned`);
    }
});

test("a live undo that sends a curve's definition keeps what the record had: a canvas coast's frame, an old stream's dry bed", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const { curveDefinition } = await import('../js/commands.js');
    const back = (g, id, b, a, at) => applyCommand(g, { type: 'curveBack', id, b, a, at });
    // A coast on a canvas made from its area, changed and the change undone so: it keeps where its area was.
    const a = ground();
    applyCommand(a, eastSea({ level: 4.5 }));
    const c = CanvasArea.fromArea(a, 'lkcv', 5),
        frame = c.curves[0].frame,
        id = c.curves[0].id;
    assert.ok(Array.isArray(frame));
    const was = curveDefinition(c.curves[0]);
    applyCommand(c, { ...eastSea({ level: 4.5, depth: 4, anchors: c.curves[0].anchors }), id });
    assert.deepEqual(c.curves[0].frame, frame, 'kept by a change');
    back(c, id, was, curveDefinition(c.curves[0]), 0);
    assert.equal(c.curves[0].depth, was.depth, 'undone');
    assert.deepEqual(c.curves[0].frame, frame, 'and by its undo');
    // A dry stream saved before its bed kept walkable ground walkable (no `walk`): put back as it was, taken away and back.
    const s = ground();
    applyCommand(s, {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 5, y: 20 },
            { x: 35, y: 20 },
        ],
        width: 4,
        depth: 1,
    });
    delete s.curves[0].walk;
    const old = curveDefinition(s.curves[0]),
        sid = s.curves[0].id;
    applyCommand(s, { type: 'curveRemove', id: sid });
    back(s, sid, old, null, 0);
    assert.equal(s.curves[0].walk, undefined, 'removed and put back');
    applyCommand(s, { ...old, type: 'curve', id: sid, depth: 1.5 });
    assert.equal(s.curves[0].walk, true, 'a change makes it walk, as any change does');
    back(s, sid, old, curveDefinition(s.curves[0]), 0);
    assert.deepEqual([s.curves[0].depth, s.curves[0].walk], [1, undefined], 'its change undone');
});
