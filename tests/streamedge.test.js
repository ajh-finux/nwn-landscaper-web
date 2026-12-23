// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Streams that reach the area's edge (streams.js streamBandOf): their bed and water run on out into the band, as a coast's sea
// does, and the band gets its ground back exactly when the stream is moved, changed, removed or undone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');

const S = 0.625;
/** A 4-tile area (40 m), flat at 5 m, as saved and opened again. */
const ground = () => {
    const a = Area.create('se', 4, 'flat', 5);
    a.created = 'test';
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
/** A straight stream east along y = 20 from x = 10 to the east edge. */
const east = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    anchors: [
        { x: 10, y: 20 },
        { x: 40, y: 20 },
    ],
    width: 4,
    depth: 1,
    level: 4.5,
    ...more,
});
const bk = (a, x, y) => (Math.round(y / S) + a.band.n) * a.band.nx + Math.round(x / S) + a.band.n;
const bandAt = (a, x, y = 20) => a.band.heights[bk(a, x, y)];
/** The band's own heights, past the area's edge (its middle copies the area's). */
const past = a => [...a.band.heights].filter((_, k) => !a.band.inArea(k % a.band.nx, Math.floor(k / a.band.nx), a));
const wetAt = (a, x, y = 20) => a.band.waterLevel[bk(a, x, y)];

test("a stream's water may reach the area's edge: its bed and water run on out across the band", () => {
    const a = ground();
    applyCommand(a, east());
    a.floodWater();
    for (const x of [41.25, 50, 70, 85]) {
        assert.ok(Math.abs(bandAt(a, x) - 3.5) < 0.02, `its bed past the edge at ${x}: ${bandAt(a, x)}`);
        assert.equal(wetAt(a, x), 4.5, `its water at ${x}`);
    }
    // (as wide as in the area: its banks past the edge are the band's ground, above the water)
    assert.equal(bandAt(a, 60, 25), 5);
    assert.ok(Number.isNaN(wetAt(a, 60, 25)));
    // (a dry stream's bed runs on out too)
    const d = ground();
    applyCommand(d, east({ level: undefined }));
    assert.ok(Math.abs(bandAt(d, 70) - 4) < 0.02, `${bandAt(d, 70)}`);
});

test('a stream moved, changed, removed or undone gives the band its ground back exactly', () => {
    const a = ground(),
        band = a.band.heights.slice(),
        heights = a.heights.slice();
    applyCommand(a, east());
    const cut = a.band.heights.slice();
    applyCommand(a, { ...east({ anchors: east().anchors.map(p => ({ ...p, y: 10 })) }), id: a.curves[0].id });
    assert.equal(bandAt(a, 60), 5, 'moved: the old bed past the edge is ground again');
    assert.ok(bandAt(a, 60, 10) < 4, 'and the new one cut');
    applyCommand(a, { ...east({ depth: 2 }), id: a.curves[0].id });
    assert.ok(Math.abs(bandAt(a, 60) - 2.5) < 0.02, `deeper: ${bandAt(a, 60)}`);
    assert.equal(bandAt(a, 60, 10), 5);
    applyCommand(a, { type: 'curveRemove', id: a.curves[0].id });
    assert.deepEqual([...a.band.heights], [...band]);
    assert.deepEqual([...a.heights], [...heights]);
    a.undo();
    a.undo();
    a.undo();
    assert.deepEqual([...a.band.heights], [...cut]);
    a.undo();
    assert.deepEqual([...a.band.heights], [...band]);
});

test('band ground changed by hand on a stream bed past the edge stays theirs when the stream changes, and is saved', () => {
    const a = ground();
    applyCommand(a, east());
    const k = bk(a, 60, 20);
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 1.5, strength: 1, points: [{ x: 60, y: 20, dt: 0.5 }] });
    const raised = a.band.heights[k];
    applyCommand(a, { ...east({ depth: 2 }), id: a.curves[0].id });
    assert.equal(a.band.heights[k], raised);
    assert.ok(bandAt(a, 70) < 3, 'the rest cut deeper');
    const b = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.ok(b.curves[0].bandKept.includes(k));
});

test("a stream's water still may not spill past the edge out of its bed: band ground lower beside it is refused", () => {
    const a = ground();
    // A hollow in the band beside where the bed runs out.
    for (let y = 22; y <= 30; y += S) for (let x = 45; x <= 55; x += S) a.band.heights[bk(a, x, y)] = 3;
    assert.throws(() => applyCommand(a, east()), /run out of its bed beyond the area's edge/);
});

test("a stream ending short of the edge, or only running alongside it, doesn't run on into the band", () => {
    const a = ground(),
        band = past(a);
    applyCommand(
        a,
        east({
            anchors: [
                { x: 5, y: 20 },
                { x: 30, y: 20 },
            ],
        }),
    );
    assert.deepEqual(past(a), band);
    const b = ground();
    // (along the north edge, dry: its bed's side reaches past it, cut there, but it doesn't run on out)
    applyCommand(
        b,
        east({
            level: undefined,
            anchors: [
                { x: 10, y: 1 },
                { x: 30, y: 1 },
            ],
        }),
    );
    assert.equal(bandAt(b, 20, -10), 5);
    assert.equal(bandAt(b, 35, 1), 5);
});

test("a stream's bed past the edge goes with the area onto a canvas made from it, and comes back out when removed there", async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, east());
    const c = CanvasArea.fromArea(a, 'secv', 5),
        ref = CanvasArea.fromArea(ground(), 'secv', 5),
        m = 50;
    c.floodWater();
    assert.equal(c.waterLevel[Math.round((20 + m) / S) * c.nx + Math.round((70 + m) / S)], 4.5, 'its water past the old edge');
    applyCommand(c, { type: 'curveRemove', id: c.curves[0].id });
    assert.deepEqual([...c.heights], [...ref.heights]);
});

test('on a canvas made from its area, a stream running out of the edge keeps its channel past the old edge as it changes', async () => {
    const { CanvasArea } = await import('../js/canvas.js');
    const a = ground();
    applyCommand(a, east());
    const c = CanvasArea.fromArea(a, 'secv', 5),
        m = 50,
        at = (x, y = 20) => Math.round((y + m) / S) * c.nx + Math.round((x + m) / S);
    c.floodWater();
    // A levelled road across it inside the old area: the stream keeps its water, out to the canvas's edge.
    applyCommand(c, {
        type: 'curve',
        featureKind: 'road',
        anchors: [
            { x: 20 + m, y: 10 + m },
            { x: 20 + m, y: 30 + m },
        ],
        width: 4,
        texture: 'grassMedium',
        level: true,
    });
    c.floodWater();
    assert.equal(c.waterLevel[at(70)], 4.5, 'its water past the old edge');
    // Deeper there: its channel past the old edge follows, as the band would.
    const s = c.curves.find(x => x.featureKind === 'stream');
    applyCommand(c, { ...east({ depth: 1.2 }), anchors: s.anchors, id: s.id });
    c.floodWater();
    for (const x of [45, 70, 85]) {
        assert.ok(Math.abs(c.heights[at(x)] - 3.3) < 0.02, `its bed past the old edge at ${x}: ${c.heights[at(x)]}`);
        assert.equal(c.waterLevel[at(x)], 4.5, `its water at ${x}`);
    }
    assert.equal(c.heights[at(70, 26)], 5, 'its banks past the old edge as in the area');
    // Removed, the canvas's ground as it was without it.
    const ref = CanvasArea.fromArea(ground(), 'secv', 5);
    applyCommand(c, { type: 'curveRemove', id: s.id });
    const road = c.curves[0].heights;
    assert.ok(road);
    for (const x of [45, 70, 85]) assert.equal(c.heights[at(x)], ref.heights[at(x)], `ground again at ${x}`);
});

test('a stream ending inside the edge runs straight on to it: its bed and banks the same either side of the edge, no seam', () => {
    // Ends 1 m in from the west edge, wet, and dry.
    for (const level of [4.5, undefined]) {
        const a = ground();
        applyCommand(
            a,
            east({
                anchors: [
                    { x: 20, y: 20 },
                    { x: 1, y: 20 },
                ],
                level,
            }),
        );
        const at = (x, y) => (x < 0 ? bandAt(a, x, y) : a.heights[Math.round(y / S) * a.nx + Math.round(x / S)]);
        for (let y = 14; y <= 26; y += S) {
            const row = [-1.25, -0.625, 0, 0.625, 1.25, 2.5].map(x => at(x, y));
            assert.ok(Math.max(...row) - Math.min(...row) < 0.011, `level ${level}, y ${y}: ${row}`);
        }
    }
});

test("scenery beyond the edge that lies low on the sea's side is sea: a coast stays wet when the band is filled again", () => {
    const a = Area.create('sf', 16, 'flat', 6);
    const coast = {
        type: 'curve',
        featureKind: 'stream',
        shape: 'coast',
        anchors: [
            { x: 0, y: 17 },
            { x: 160, y: 17 },
        ],
        sea: 'right',
        width: 65,
        bank: 18,
        depth: 7,
        level: 4,
    };
    applyCommand(a, coast);
    // (as Refill leaves it: low where the sea's bed meets the edge, past the coast's ends too)
    const { n, nx, ny } = a.band;
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) if (!a.band.inArea(i, j, a) && (j - n) * S < 12) a.band.heights[j * nx + i] = 2;
    applyCommand(a, { ...coast, id: a.curves[0].id });
    a.floodWater();
    assert.equal(wetAt(a, 185, -10), 4, 'past its end, out at sea');
    // (but not over low land behind it)
    for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) if (!a.band.inArea(i, j, a) && i > n + a.nx) a.band.heights[j * nx + i] = 2;
    assert.throws(
        () => applyCommand(a, { ...coast, id: a.curves[0].id }),
        /run out past its shore beyond the area's edge, at \([\d.]+, [\d.]+\), where the ground is 2\.00 m: lower its 4\.00 m level to 2\.00 m/,
    );
});
