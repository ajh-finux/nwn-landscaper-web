// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Water that meets other water (joins.js): a stream's mouth into a lake, a pond or another stream at one level, stepping down
// into lower water (rapids, a fall), backed up by higher water, tributaries and crossings, and what removing either leaves.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, WET_DEPTH } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { fallColumns } = await import('../js/falls.js');
const { propose, seeded } = await import('../js/ambience.js');

const S = 0.625;
/** A 6-tile area (60 m), flat at 10 m, or `f(x, y)`, as saved and opened again. */
const ground = (f = () => 10) => {
    const a = Area.create('jn', 6, 'flat', 10);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const h = (a, x, y) => a.heights[k(a, x, y)];
const wet = (a, x, y) => a.waterLevel[k(a, x, y)];
/** The area as saved, but for the next curve id (an undone curve's isn't given again). */
const json = a => {
    const o = a.toJSON();
    delete o.nextCurveId;
    return JSON.stringify(o);
};
/** A lake at level 7 inside x 30 to 50, y 20 to 40. */
const lake = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    shape: 'lake',
    anchors: [
        { x: 30, y: 20 },
        { x: 50, y: 20 },
        { x: 50, y: 40 },
        { x: 30, y: 40 },
    ],
    depth: 3,
    bank: 4,
    level: 7,
    ...more,
});
/** A stream east along y = 30 from x = 5 into the lake. */
const stream = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    anchors: [
        { x: 5, y: 30 },
        { x: 35, y: 30 },
    ],
    width: 3,
    depth: 1,
    level: 7,
    ...more,
});
/** The stream's water along y = 30 from x0 to x1: [x, level] each sample. */
const along = (a, x0, x1, y = 30) => {
    const out = [];
    for (let x = x0; x <= x1; x += S) out.push([x, wet(a, x, y)]);
    return out;
};

test('a stream into a lake at its level opens into it: one surface, no seam', () => {
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream());
    a.floodWater();
    for (const [x, l] of along(a, 6, 40)) assert.equal(l, 7, `water at ${x}`);
    assert.equal(a.curves[1].mouths, undefined, 'no step');
});

test('a stream into lower water steps down at its mouth: a sill holds its water, rapids under a metre', () => {
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 7.5 }));
    a.floodWater();
    const [m] = a.curves[1].mouths;
    assert.equal(m[2], 7, "the mouth at the lake's level");
    // Its own water to the sill, then the lake's.
    const lip = along(a, 6, 40).findIndex(([, l]) => Number.isNaN(l));
    const water = along(a, 6, 40);
    assert.ok(lip > 0, 'a dry sill');
    for (const [, l] of water.slice(0, lip)) assert.equal(l, 7.5);
    for (const [, l] of water.slice(lip + 1)) assert.equal(l, 7);
    assert.ok(h(a, water[lip][0], 30) >= 7.52 - 1e-6, 'the sill stands over the higher water');
    // Ambience Fill finds rapids there, no fall.
    const rapids = propose(a, 'rapids', { rand: seeded(2) });
    assert.ok(
        rapids.some(p => Math.abs(p.y - 30) < 4 && Math.abs(p.x - water[lip][0]) < 4),
        `rapids at the step: ${JSON.stringify(rapids.slice(0, 4))}`,
    );
    assert.ok(!fallColumns(a).some(c => Math.abs(c.start[1] - 30) < 2), 'no fall');
});

test('a stream a metre or more over the water it runs into steps down as a waterfall', () => {
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 9.5 }));
    a.floodWater();
    assert.equal(wet(a, 15, 30), 9.5);
    assert.equal(wet(a, 32, 30), 7);
    const falls = fallColumns(a).filter(c => Math.abs(c.start[1] - 30) < 2);
    assert.ok(falls.length, 'a fall at the mouth');
    assert.ok(
        falls.every(c => c.wet && Math.abs(c.foot[2] - 7) < 0.05),
        'into the lake',
    );
    assert.ok(propose(a, 'waterfall', { rand: seeded(2) }).length, 'spray at its foot');
});

test("down a steep hillside to the lake, a stream's mouth cuts no groove over its own water: it falls over its lip", () => {
    // The ground falls 3 m a metre from x 22 down to the lake's shore ground at 10.
    const a = ground(x => Math.max(10, Math.min(16, 10 + (27 - x) * 3)));
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 14.5 }));
    a.floodWater();
    const s = a.curves[1];
    assert.ok(s.mouths?.length, 'a mouth');
    assert.equal(wet(a, 12, 30), 14.5);
    const lip = along(a, 6, 40).findIndex(([, l]) => Number.isNaN(l));
    for (let x = along(a, 6, 40)[lip][0]; x < 30; x += S)
        if (Number.isNaN(wet(a, x, 30))) assert.ok(h(a, x, 30) <= 14.52 + 1e-6, `no groove over the lip at ${x}: ${h(a, x, 30)}`);
    assert.ok(
        fallColumns(a).some(c => Math.abs(c.start[1] - 30) < 2 && c.wet && Math.abs(c.foot[2] - 7) < 0.05),
        'it falls into the lake',
    );
});

test("higher water backs up a stream that reaches it, until the stream's bed rises over its level", () => {
    // A wet stream lower than the lake: the lake's water fills its bed.
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 6 }));
    a.floodWater();
    for (const [x, l] of along(a, 6, 40)) assert.equal(l, 7, `backed up at ${x}`);
    // A dry ditch climbing away from it: water as far as its bed lies under the lake's level.
    const b = ground(x => 10 + Math.max(0, 25 - x) * 0.2);
    applyCommand(b, lake());
    applyCommand(b, stream({ level: undefined, depth: 4 }));
    b.floodWater();
    // (the ditch's bed: 4 m under the ground, which rises 0.2 m a metre west of x 25)
    assert.equal(wet(b, 25, 30), 7);
    assert.ok(Number.isNaN(wet(b, 7, 30)), 'dry where the bed is higher');
    // (water under WET_DEPTH deep shows dry: area.js)
    const end = along(b, 6, 30).findLastIndex(([, l]) => Number.isNaN(l));
    const x = along(b, 6, 30)[end][0];
    assert.ok(h(b, x, 30) >= 7 - WET_DEPTH, `its water ends where the bed rises over the level (${x}, ${h(b, x, 30)})`);
    assert.ok(b.surfaceLevel[k(b, x + S, 30)] === 7 && h(b, x + S, 30) < 7 - WET_DEPTH, 'and runs on from there');
});

test('removing the lake leaves the stream its own water and a dry mouth; removing the stream gives the lake back its banks', () => {
    const a = ground(),
        flat = a.heights.slice();
    applyCommand(a, lake());
    const lakeOnly = a.heights.slice();
    applyCommand(a, stream({ level: 9.5 }));
    const both = json(a);
    applyCommand(a, { type: 'curveRemove', id: a.curves[0].id });
    a.floodWater();
    assert.equal(wet(a, 15, 30), 9.5, 'the stream keeps its water');
    for (let x = 25; x <= 35; x += S) assert.ok(Number.isNaN(wet(a, x, 30)), `its mouth dry at ${x}`);
    assert.ok(
        [...a.heights].every((v, q) => v === flat[q] || a.curves[0].bed.some(e => e[0] === q)),
        "the lake's ground given back",
    );
    a.undo();
    assert.equal(json(a), both);
    applyCommand(a, { type: 'curveRemove', id: a.curves[1].id });
    assert.deepEqual([...a.heights], [...lakeOnly]);
    a.floodWater();
    assert.equal(wet(a, 40, 30), 7, 'the lake keeps its water');
});

test('a lake drawn beside a stream higher than it: the stream steps down into it, its sill clear of the lake banks', () => {
    const a = ground();
    applyCommand(
        a,
        stream({
            level: 9.5,
            anchors: [
                { x: 5, y: 30 },
                { x: 40, y: 30 },
            ],
        }),
    );
    applyCommand(a, lake());
    a.floodWater();
    assert.ok(a.curves.find(c => !c.shape).mouths?.length, 'a mouth');
    assert.equal(wet(a, 15, 30), 9.5);
    assert.equal(wet(a, 40, 30), 7, "the lake's own water");
    assert.ok(
        fallColumns(a).some(c => Math.abs(c.start[1] - 30) < 2 && c.wet),
        'a fall into it',
    );
});

const main = (more = {}) =>
    stream({
        anchors: [
            { x: 5, y: 30 },
            { x: 55, y: 30 },
        ],
        width: 4,
        ...more,
    });
const side = (more = {}) =>
    stream({
        anchors: [
            { x: 30, y: 5 },
            { x: 30, y: 30 },
        ],
        ...more,
    });
const down = (a, y0, y1, x = 30) => {
    const out = [];
    for (let y = y0; y <= y1; y += S) out.push([y, wet(a, x, y)]);
    return out;
};

test("a side stream ending on another's line joins it: at one level one surface, higher stepping down, lower backed up", () => {
    const a = ground();
    applyCommand(a, main({ level: 9 }));
    applyCommand(a, side({ level: 9 }));
    a.floodWater();
    for (const [y, l] of down(a, 6, 30)) assert.equal(l, 9, `one surface at ${y}`);
    // Higher: a sill, then the main stream's water.
    const b = ground();
    applyCommand(b, main({ level: 8 }));
    applyCommand(b, side({ level: 9.5 }));
    b.floodWater();
    assert.ok(b.curves[1].mouths?.length && !b.curves[0].mouths, 'the side stream steps, the main one not');
    assert.equal(wet(b, 30, 15), 9.5);
    assert.equal(wet(b, 30, 30), 8);
    assert.ok(
        fallColumns(b).some(c => Math.abs(c.start[0] - 30) < 2 && c.wet),
        'a fall into the main stream',
    );
    // Lower: the main stream's water backs up into it.
    const c = ground();
    applyCommand(c, main({ level: 9 }));
    applyCommand(c, side({ level: 8.5 }));
    c.floodWater();
    for (const [y, l] of down(c, 6, 30)) assert.equal(l, 9, `backed up at ${y}`);
    // Drawn the other way round, the same.
    const d = ground();
    applyCommand(d, side({ level: 9.5 }));
    applyCommand(d, main({ level: 8 }));
    d.floodWater();
    assert.ok(d.curves.find(s => s.anchors[0].x === 30).mouths?.length);
    assert.equal(wet(d, 30, 15), 9.5);
    assert.equal(wet(d, 30, 30), 8);
});

test('crossing streams join: at one level one surface, the higher stepping down into the lower on both sides', () => {
    const across = (more = {}) =>
        stream({
            anchors: [
                { x: 30, y: 5 },
                { x: 30, y: 55 },
            ],
            ...more,
        });
    const a = ground();
    applyCommand(a, main({ level: 9 }));
    applyCommand(a, across({ level: 9 }));
    a.floodWater();
    assert.equal(wet(a, 30, 30), 9);
    for (const [order, name] of [
        [[main({ level: 9.5 }), across({ level: 8 })], 'higher first'],
        [[across({ level: 8 }), main({ level: 9.5 })], 'lower first'],
    ]) {
        const b = ground();
        for (const c of order) applyCommand(b, c);
        b.floodWater();
        const hi = b.curves.find(c => c.level === 9.5);
        assert.equal(hi.mouths?.length, 1, name);
        assert.equal(wet(b, 15, 30), 9.5, name);
        assert.equal(wet(b, 45, 30), 9.5, `${name}: past the crossing too`);
        assert.equal(wet(b, 30, 30), 8, name);
        assert.equal(wet(b, 30, 10), 8, name);
    }
});

test("a pond the Water brush floods in a hollow touching a stream's water takes the stream's level: one surface", () => {
    const a = ground();
    applyCommand(
        a,
        stream({
            level: 9.5,
            anchors: [
                { x: 5, y: 30 },
                { x: 25, y: 30 },
            ],
        }),
    );
    // A hollow cut into its bank.
    applyCommand(a, { type: 'stroke', tool: 'lower', radius: 4, strength: 3, points: [{ x: 15, y: 33.5, dt: 1 }] });
    const before = a.water.length,
        was = json(a);
    applyCommand(a, { type: 'waterAdd', i: Math.round(15 / S), j: Math.round(34.5 / S), level: 9.2 });
    assert.equal(a.water.length, before + 1);
    assert.equal(a.water.at(-1).level, 9.5, "the stream's level");
    a.floodWater();
    assert.equal(wet(a, 15, 30), 9.5);
    assert.equal(wet(a, 15, 34.5), 9.5);
    // (a pond that doesn't reach it keeps its own level)
    const b = ground();
    applyCommand(
        b,
        stream({
            level: 9.5,
            anchors: [
                { x: 5, y: 30 },
                { x: 25, y: 30 },
            ],
        }),
    );
    applyCommand(b, { type: 'stroke', tool: 'lower', radius: 4, strength: 3, points: [{ x: 15, y: 40, dt: 1 }] });
    applyCommand(b, { type: 'waterAdd', i: Math.round(15 / S), j: Math.round(40 / S), level: 9.2 });
    assert.equal(b.water.at(-1).level, 9.2);
    a.undo();
    assert.ok(json(a) === was, 'undone');
});

test('the same change makes the same water, and undo gives back exactly what was', () => {
    const make = () => {
        const a = ground();
        applyCommand(a, lake());
        const was = json(a);
        applyCommand(a, main({ level: 9.5 }));
        applyCommand(a, side({ level: 9.5 }));
        return [a, was];
    };
    const [a, was] = make(),
        [b] = make();
    assert.ok(json(a) === json(b), 'the same');
    a.undo();
    a.undo();
    assert.ok(json(a) === was, 'undone');
});

/**
 * One area with every kind of join, as the engine's agreement test reads it (nwn-landscaper `src/serve/export.rs`
 * `the_editor_s_joins_flood_and_fall_as_the_engine_s`) and as the in-game film shows it: a stream from the west edge into a lake
 * at its level with a side stream into it, one stepping down 0.6 m (rapids) and one 2.5 m (a fall). With WATER_JOINS_FIXTURE
 * set it writes the area and the editor's water and falls there; with WATER_JOINS_AREA, the area file alone.
 */
export function joinsArea() {
    const a = Area.create('joins', 8, 'flat', 10);
    a.created = 'test';
    a.undoStack = [];
    const L = (more = {}) => ({ type: 'curve', featureKind: 'stream', depth: 1, width: 3, ...more });
    // The lake: level 7, x 45 to 70, y 40 to 70.
    applyCommand(a, {
        ...L(),
        shape: 'lake',
        anchors: [
            { x: 45, y: 40 },
            { x: 70, y: 40 },
            { x: 70, y: 70 },
            { x: 45, y: 70 },
        ],
        depth: 3,
        bank: 4,
        level: 7,
    });
    // From past the west edge into the lake at its level, and a side stream into it at the same level.
    applyCommand(a, {
        ...L({ width: 4 }),
        anchors: [
            { x: 1, y: 55 },
            { x: 50, y: 55 },
        ],
        level: 7,
    });
    applyCommand(a, {
        ...L(),
        anchors: [
            { x: 22, y: 25 },
            { x: 22, y: 55 },
        ],
        level: 7,
    });
    // Into it from the south 0.6 m higher (rapids), and from the north 2.5 m higher (a fall).
    applyCommand(a, {
        ...L(),
        anchors: [
            { x: 60, y: 12 },
            { x: 60, y: 45 },
        ],
        level: 7.6,
    });
    applyCommand(a, {
        ...L(),
        anchors: [
            { x: 58, y: 77 },
            { x: 58, y: 66 },
        ],
        level: 9.5,
    });
    a.floodWater();
    return a;
}

test('the joins area: every kind of join in one area, as the engine checks it and the film shows it', async () => {
    const a = joinsArea();
    const [, edge, side, rapids, fall] = a.curves;
    assert.ok(edge.bandHeights, 'the edge stream runs on into the band');
    assert.ok(!edge.mouths && !side.mouths, 'at one level, no steps');
    assert.ok(rapids.mouths?.length && fall.mouths?.length, 'the higher ones step down');
    const cols = fallColumns(a);
    assert.ok(
        cols.some(c => c.wet && Math.abs(c.start[0] - 58) < 3),
        'a fall from the north',
    );
    assert.ok(!cols.some(c => Math.abs(c.start[0] - 60) < 3 && c.start[1] < 45), 'no fall from the south');
    const { writeFileSync } = await import('node:fs');
    if (process.env.WATER_JOINS_AREA) writeFileSync(process.env.WATER_JOINS_AREA, JSON.stringify(a.toJSON()));
    if (process.env.WATER_JOINS_FIXTURE) {
        const b = a.band,
            surface = [];
        for (let k = 0; k < b.surfaceLevel.length; k++) if (!Number.isNaN(b.surfaceLevel[k])) surface.push([k, b.surfaceLevel[k]]);
        const falls = cols.map(c => [
            Math.round(c.start[0] / S),
            Math.round(c.start[1] / S),
            ...c.dir,
            ...c.foot.map(v => Math.round(v * 1000) / 1000),
            c.wet,
        ]);
        // (without its curves, which the export leaves out)
        const area = { ...a.toJSON(), curves: undefined };
        writeFileSync(process.env.WATER_JOINS_FIXTURE, JSON.stringify({ area, band: b.n, surface, falls }));
    }
});

test("a saved stream's mouths are read only as the editor makes them", async () => {
    const { validStream } = await import('../js/streams.js');
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 9.5 }));
    const s = a.curves[1],
        n = a.nx * a.ny;
    assert.ok(validStream(s, n, a.nx));
    for (const mouths of [
        [],
        [[30, 20, 7]],
        [
            [10, 20, 7],
            [15, 25, 7],
        ],
        [[10, 20]],
        [[10, 20, 'x']],
        'x',
    ])
        assert.ok(!validStream({ ...s, mouths }, n, a.nx), JSON.stringify(mouths));
    assert.ok(!validStream({ ...s, level: undefined }, n, a.nx), 'a dry stream has none');
    assert.ok(!validStream({ ...s, mouths: Array.from({ length: 17 }, (_, q) => [q, q, 7]) }, n, a.nx), 'at most 16');
});

test('a stream may step down into other water in 16 places at most: one more is refused, and the area opens whole', () => {
    const a = Area.create('jn', 20, 'flat', 10, 5);
    a.created = 'test';
    a.undoStack = [];
    applyCommand(
        a,
        stream({
            level: 9.8,
            anchors: [
                { x: 2, y: 25 },
                { x: 198, y: 25 },
            ],
        }),
    );
    const pond = x =>
        lake({
            anchors: [
                { x: x - 2, y: 21 },
                { x: x + 2, y: 21 },
                { x: x + 2, y: 29 },
                { x: x - 2, y: 29 },
            ],
            depth: 1,
            bank: 1,
            level: 9,
        });
    for (let q = 0; q < 16; q++) applyCommand(a, pond(8 + 11 * q));
    const s = () => a.curves.find(c => !c.shape);
    assert.equal(s().mouths.length, 16);
    assert.throws(() => applyCommand(a, pond(8 + 11 * 16)), /more than 16 places/);
    assert.equal(a.curves.length, 17, 'the 17th lake refused');
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(b.curves.length, 17, 'opened again, every curve');
    assert.deepEqual(b.openNotes, []);
});

test("a curve an area file holds that the editor can't read is left out alone, and said so", () => {
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 9.5 }));
    const o = JSON.parse(JSON.stringify(a.toJSON()));
    o.curves[1].mouths = Array.from({ length: 17 }, (_, q) => [q, q, 7]);
    const b = Area.fromJSON(o);
    assert.deepEqual(
        b.curves.map(c => c.id),
        [a.curves[0].id],
        'the lake kept',
    );
    assert.match(b.openNotes.join(' '), /1 of its Draw curves couldn't be read/);
    assert.deepEqual(b.heights, a.heights, 'its ground as it was');
});

test("a shallow canal that holds its own water keeps it where it reaches a lake: only the part that can't hold steps down", () => {
    for (const lakeFirst of [true, false]) {
        const a = ground();
        if (lakeFirst) applyCommand(a, lake());
        applyCommand(a, stream({ level: 9.97 }));
        if (!lakeFirst) applyCommand(a, lake());
        a.floodWater();
        const s = a.curves.find(c => !c.shape),
            [m] = s.mouths;
        assert.ok(m[0] > 15, `${lakeFirst ? 'drawn after' : 'drawn before'} the lake: its mouth only near it, ${JSON.stringify(s.mouths)}`);
        for (const x of [8, 12, 20]) assert.equal(wet(a, x, 30), Math.fround(9.97), `its own water at ${x}`);
        assert.equal(wet(a, 40, 30), 7);
    }
});

test('the same stream and lake make the same ground and water whichever was drawn first', () => {
    for (const level of [7.5, 9.5]) {
        const a = ground(),
            b = ground();
        applyCommand(a, lake());
        applyCommand(a, stream({ level }));
        applyCommand(b, stream({ level }));
        applyCommand(b, lake());
        a.floodWater();
        b.floodWater();
        const off = [];
        for (let q = 0; q < a.heights.length; q++) if (a.heights[q] !== b.heights[q]) off.push(q);
        assert.deepEqual(off, [], `${level}: the same ground`);
        assert.deepEqual([...b.waterLevel], [...a.waterLevel], `${level}: the same water`);
        assert.deepEqual(
            b.curves.map(c => c.mouths),
            a.curves.map(c => c.mouths),
            `${level}: the same mouths`,
        );
        const feet = x => fallColumns(x).map(c => c.foot.map(v => Math.round(v * 100) / 100));
        assert.deepEqual(feet(b), feet(a), `${level}: the same falls`);
    }
});

test('many Water-brush ponds never stop an ordinary Draw change: only the water a change floods counts', () => {
    const a = Area.create('jn', 32, 'flat', 10);
    a.created = 'test';
    a.undoStack = [];
    applyCommand(a, stream({ level: 9.5 }));
    // 260 small ponds away from it: (bodies times samples) past the old 64 million.
    let n = 0;
    for (let j = 8; j < a.ny - 8 && n < 260; j += 16)
        for (let i = 8; i < a.nx - 8 && n < 260; i += 16) {
            if (Math.abs(j * S - 30) < 12) continue;
            for (const d of [0, -1, 1, -a.nx, a.nx]) a.heights[j * a.nx + i + d] = 9.5;
            a.water.push({ i, j, level: 9.8, id: a.newWaterId() });
            n++;
        }
    a.floodWater();
    assert.equal(n, 260);
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20, y: 20 },
            { x: 20, y: 40 },
        ],
        width: 4,
        texture: 'grassMedium',
        level: true,
    });
    applyCommand(a, lake());
    assert.equal(a.curves.length, 3);
});

test('mouths widened over the same one are kept as one, so the saved stream opens again', async () => {
    const { withMouths } = await import('../js/joins.js');
    assert.deepEqual(
        withMouths(
            [[20, 25, 6]],
            [
                [1, 6, 7],
                [4, 9, 7.5],
            ],
        ),
        [
            [1, 9, 7],
            [20, 25, 6],
        ],
    );
});

test('water drawn beside a stream that steps into it still cuts the roads drawn over its place since', () => {
    const road = (x, more = {}) => ({
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x, y: 10 },
            { x, y: 50 },
        ],
        width: 4,
        texture: 'grassMedium',
        level: true,
        ...more,
    });
    // A lake drawn over a road, with and without an older stream stepping into it: the road across the lake the same.
    const plain = ground();
    applyCommand(plain, road(40));
    applyCommand(plain, lake());
    plain.floodWater();
    const a = ground();
    applyCommand(a, stream({ level: 9.5 }));
    applyCommand(a, road(40));
    applyCommand(a, lake());
    a.floodWater();
    assert.ok(a.curves.find(c => !c.shape && c.featureKind === 'stream').mouths?.length, 'the stream steps into the lake');
    assert.equal(h(a, 40, 30), h(plain, 40, 30), 'the lake cuts the road');
    assert.equal(wet(a, 40, 30), 7);
    // A low stream drawn across a road, an older higher stream stepping into it: the road is cut, not a dam.
    const b = ground();
    applyCommand(
        b,
        stream({
            level: 9.5,
            anchors: [
                { x: 30, y: 5 },
                { x: 30, y: 30 },
            ],
        }),
    );
    applyCommand(b, road(45));
    applyCommand(
        b,
        stream({
            anchors: [
                { x: 5, y: 30 },
                { x: 55, y: 30 },
            ],
        }),
    );
    b.floodWater();
    assert.ok(h(b, 45, 30) < 7, `the road cut: ${h(b, 45, 30)}`);
    assert.equal(wet(b, 45, 30), 7);
});

test('an area file with more Draw curves than an area keeps opens with the first ones, and says so', async () => {
    const { CURVES_MAX } = await import('../js/roads.js');
    const a = ground();
    applyCommand(a, lake());
    const o = JSON.parse(JSON.stringify(a.toJSON())),
        c = o.curves[0];
    o.curves = Array.from({ length: CURVES_MAX + 3 }, (_, n) => ({ ...c, id: n + 1, water: n ? [] : c.water }));
    const b = Area.fromJSON(o);
    assert.equal(b.curves.length, CURVES_MAX);
    assert.equal(b.curves[0].id, 1);
    assert.match(b.openNotes.join(' '), new RegExp(`holds ${CURVES_MAX + 3} Draw curves`));
});

test('a ford, a stream and the lake it steps into make the same ground in any order', () => {
    const ford = {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 85, y: 10 },
            { x: 85, y: 50 },
        ],
        width: 4,
        texture: 'floorCobble',
        fade: 1,
        level: true,
        ford: true,
    };
    const stream = {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 2, y: 30 },
            { x: 31, y: 30 },
        ],
        width: 3,
        depth: 1,
        level: 9.5,
    };
    const lake = {
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        anchors: [
            { x: 30, y: 20 },
            { x: 90, y: 20 },
            { x: 90, y: 40 },
            { x: 30, y: 40 },
        ],
        depth: 3,
        bank: 4,
        level: 7,
    };
    const at = order => {
        const a = Area.create('fd', 12, 'flat', 10);
        a.undoStack = [];
        for (const c of order) applyCommand(a, c);
        return h(a, 85, 30).toFixed(3);
    };
    const want = at([ford, lake]);
    for (const order of [
        [stream, ford, lake],
        [ford, lake, stream],
        [ford, stream, lake],
    ])
        assert.equal(at(order), want, order.map(c => c.shape ?? c.featureKind).join(', '));
});

test("a backed-up stream that already couldn't hold its water doesn't stop a change that doesn't reach it", async () => {
    const { streamBodies } = await import('../js/streams.js');
    const { solveWater, pondsOf } = await import('../js/joins.js');
    const a = ground();
    applyCommand(a, lake());
    applyCommand(a, stream({ level: 6 }));
    // As an area saved so may hold, its water would run out of its bed:
    // (a channel north from its water at x 15 through its bank, under the lake's level)
    const s = a.curves.find(c => c.featureKind === 'stream' && !c.shape),
        keys = new Set(s.bed.map(e => e[0]));
    let q = k(a, 15, 30);
    for (; keys.has(q); q += a.nx) a.heights[q] = 5;
    a.heights[q] = 5;
    const streams = a.curves.filter(c => c.featureKind === 'stream'),
        solved = solveWater(a, streams, pondsOf(a.water, a.curves));
    assert.throws(() => streamBodies(a, s, () => null, solved.get(s.id)), /spill out of its bed/);
    // A road far from it is drawn.
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 5, y: 52 },
            { x: 25, y: 52 },
        ],
        width: 4,
        texture: 'grassMedium',
        level: true,
    });
    assert.equal(a.curves.filter(c => c.featureKind === 'road').length, 1);
    // Nor does it stop one that does reach it: its bed's far end cut wider, and the stream taken away.
    applyCommand(a, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 15, y: 24 },
            { x: 15, y: 40 },
        ],
        width: 4,
        texture: 'grassMedium',
        level: true,
        ford: true,
    });
    assert.equal(a.curves.filter(c => c.featureKind === 'road').length, 2);
});
