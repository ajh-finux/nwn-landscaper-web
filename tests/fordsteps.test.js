// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A levelled road across a stepped stream (roads.js fordProfile and roadLevelPlan, stack.js, commands.js `curve`): a ford dips
// to the water of the section it crosses, not the first section's; a ford over a bed standing above its water there (a fall's
// groove) dips onto it instead of standing over it; and a road's bank cut back into the ground beside it keeps the banks of a
// section up the step, so its water stays in, whichever of the two was drawn first. A step that can't hold its water is
// refused naming the step.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { FORD_WATER } = await import('../js/roads.js');

const S = 0.625;
const area = f => {
    const a = Area.create('fs', 4, 'flat', 5);
    a.created = 'test';
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = f(i * S, j * S);
    a.floodWater();
    a.undoStack = [];
    a.redoStack = [];
    return Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
};
const k = (a, x, y) => Math.round(y / S) * a.nx + Math.round(x / S);
const named = a =>
    JSON.stringify([
        Array.from(a.heights),
        Array.from(a.materials, m => a.palette[m]),
        Array.from(a.blend, b => (b >> 8 ? `${a.palette[b & 255]} ${b >> 8}` : 0)),
        Array.from(a.surfaceLevel),
    ]);
/** A valley along y = 20, its sides rising 0.5 m a metre, with a cliff across it: 10 m west of x = 20, 3 m east of x = 22. */
const cliff = x => (x < 20 ? 10 : x < 22 ? 10 - 3.5 * (x - 20) : 3);
const canyon = () => area((x, y) => cliff(x) + 0.5 * Math.abs(y - 20));
/** A stream down the valley stepping at the cliff: water at 9.5 m above it, 2.5 m below. */
const stepped = (more = {}) => ({
    type: 'curve',
    featureKind: 'stream',
    anchors: [
        { x: 5, y: 20 },
        { x: 20, y: 20, section: { level: 2.5 } },
        { x: 35, y: 20 },
    ],
    width: 3,
    depth: 1,
    level: 9.5,
    texture: 'sand',
    ...more,
});
/** A levelled road north to south across the valley at `x`, a ford by default. */
const road = (x, more = {}) => ({
    type: 'curve',
    featureKind: 'road',
    anchors: [
        { x, y: 5 },
        { x, y: 35 },
    ],
    width: 4,
    texture: 'floorCobble',
    fade: 1,
    level: true,
    ford: true,
    ...more,
});
/** Both orders: the stream, then the road; the road, then the stream. */
const both = (make, s, r) => {
    const a = make();
    applyCommand(a, s);
    applyCommand(a, r);
    const b = make();
    applyCommand(b, r);
    applyCommand(b, s);
    return [a, b];
};
const wetAlong = (a, x0, x1, level) => {
    for (let x = x0; x <= x1; x += S) if (a.surfaceLevel[k(a, x, 20)] !== Math.fround(level)) return false;
    return true;
};

test("a ford across a stepped stream's lower section dips under that section's water, and its water runs on over it", () => {
    for (const a of both(canyon, stepped(), road(28))) {
        const mid = a.heights[k(a, 28, 20)];
        assert.ok(Math.abs(mid - (2.5 - FORD_WATER)) < 0.02, `the road ${FORD_WATER} m under the lower water: ${mid}`);
        assert.ok(wetAlong(a, 23, 34, 2.5), 'the lower water runs on over the road');
        assert.equal(a.surfaceLevel[k(a, 10, 20)], 9.5, 'the upper water as it was');
        assert.equal(a.textureAt(28, 20), 'floorCobble');
    }
    const [a, b] = both(canyon, stepped(), road(28));
    assert.equal(named(a), named(b), 'the same whichever was drawn first');
});

test("a levelled road across a stepped stream's lower section keeps the banks up the step, whichever was drawn first", () => {
    const alone = canyon();
    applyCommand(alone, stepped());
    const upper = x => [...x.surfaceLevel.keys()].filter(q => x.surfaceLevel[q] === 9.5).join();
    // Drawn over the stream, as a causeway or a ford, its bank cut back into the cliff beside it keeps the upper section's
    // banks holding its water: the same water up the step as without the road.
    for (const r of [road(28, { ford: undefined }), road(28)]) {
        const a = canyon();
        applyCommand(a, stepped());
        applyCommand(a, r);
        assert.equal(upper(a), upper(alone), `the upper water as it was (${r.ford ? 'ford' : 'causeway'})`);
        assert.equal(a.surfaceLevel[k(a, 34, 20)], 2.5, 'the lower water past the road');
    }
    // A ford drawn first: the stream goes under it, the same as drawn the other way.
    const [a, b] = both(canyon, stepped(), road(28));
    assert.equal(named(a), named(b), 'a ford the same whichever was drawn first');
    // A causeway drawn first: the stream drawn over it cuts through it, as an unstepped one does (its bed down to the
    // water there, not a fall's groove over the road), and the road's bank, laid again, gives the upper section its banks.
    const c = canyon();
    applyCommand(c, road(28, { ford: undefined }));
    const road0 = named(c);
    applyCommand(c, stepped());
    assert.deepEqual(
        c.curves.map(x => x.featureKind),
        ['road', 'stream'],
    );
    // (its bed cut into the road's bank as through the road: the upper water a row wider there, but all in its own bed)
    const bed = new Set(c.curves[1].bed.map(e => e[0])),
        wet = new Set(upper(c).split(',').map(Number));
    for (const q of upper(alone).split(',').map(Number)) assert.ok(wet.has(q), `upper water at ${q} as without the road`);
    for (const q of wet) assert.ok(bed.has(q), `upper water at ${q} in the stream's bed`);
    assert.ok(wetAlong(c, 23, 34, 2.5), 'the lower water runs on through the road');
    assert.ok(c.heights[k(c, 28, 20)] < 2.5 - 0.5, `the bed cut through the road: ${c.heights[k(c, 28, 20)]}`);
    c.undo();
    assert.equal(named(c), road0, 'undone, the road as it was');
    c.redo();
    assert.ok(wetAlong(c, 23, 34, 2.5), 'redone');
});

test("a ford over a stepped stream's dry groove dips onto the bed, its banks at the ground, not a causeway over them", () => {
    // A valley falling east: the stream's sections lie under its bed here, so the bed is a dry groove where the road crosses.
    const valley = () => area((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
    const s = stepped({
            anchors: [
                { x: 5, y: 20 },
                { x: 20, y: 20, section: { level: 3 } },
                { x: 35, y: 20 },
            ],
            level: 3.4,
            depth: 0.6,
        }),
        under = valley();
    applyCommand(under, s);
    const bed = under.heights[k(under, 28, 20)];
    assert.ok(bed > 3.4, `a dry groove where the road crosses: ${bed}`);
    for (const a of both(valley, s, road(28))) {
        assert.ok(Math.abs(a.heights[k(a, 28, 20)] - bed) < 0.05, `on the bed: ${a.heights[k(a, 28, 20)]} vs ${bed}`);
        // Down into the groove and up out of it: nowhere along its middle above the ground as it was.
        for (let y = 12; y <= 28; y += S)
            assert.ok(a.heights[k(a, 28, y)] <= under.heights[k(a, 28, y)] + 0.01, `at y ${y}: ${a.heights[k(a, 28, y)]}`);
    }
});

test('a stepped stream whose step holds nothing is refused naming the step: its point, where it lies, the levels and ground', () => {
    const a = area((x, y) => 6 - 0.05 * x + 0.5 * Math.abs(y - 20));
    assert.throws(
        () =>
            applyCommand(
                a,
                stepped({
                    level: 5.6,
                    depth: 0.6,
                    anchors: [
                        { x: 5, y: 20 },
                        { x: 20, y: 20, section: { level: 3 } },
                        { x: 35, y: 20 },
                    ],
                }),
            ),
        /water runs over its step at point 2 \(20\.0, 20\.0\): the ground at \([\d.]+, [\d.]+\) is [\d.]+ m, under the 5\.60 m water above the step, so nothing there holds it over the 3\.00 m water below/,
    );
    assert.equal(a.curves.length, 0);
});

test('a causeway drawn first gives back the banks it kept for a stepped stream when the stream goes, dries, falls or is undone', () => {
    const causeway = road(28, { ford: undefined });
    /** The road, then `streams` drawn in order, then `change` (a command, or a function of the area). */
    const made = (streams, change) => {
        const a = canyon();
        applyCommand(a, causeway);
        for (const s of streams) applyCommand(a, s);
        if (change) typeof change === 'function' ? change(a) : applyCommand(a, change);
        return a;
    };
    const roadAlone = named(made([]));
    // Taken away: the road alone; undone, as before; redone, the road alone again.
    const a = made([stepped()]),
        withStream = named(a);
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.equal(named(a), roadAlone, 'the stream taken away: the road alone');
    a.undo();
    assert.equal(named(a), withStream, 'undone: the stream back');
    a.redo();
    assert.equal(named(a), roadAlone, 'redone: the road alone');
    // Made dry, or its upper water lowered: as the road with that stream drawn over it at first.
    const dry = stepped({
            level: undefined,
            anchors: [
                { x: 5, y: 20 },
                { x: 20, y: 20 },
                { x: 35, y: 20 },
            ],
        }),
        lower = stepped({ level: 8 });
    assert.equal(named(made([stepped()], { ...dry, id: 2 })), named(made([dry])), 'made dry');
    assert.equal(named(made([stepped()], { ...lower, id: 2 })), named(made([lower])), 'its upper water lowered');
    // Two streams over it, one taken away: as the road with the other alone.
    const at = y =>
        stepped({
            anchors: [
                { x: 5, y },
                { x: 20, y, section: { level: 2.5 } },
                { x: 35, y },
            ],
        });
    assert.equal(named(made([at(10), at(25)], { type: 'curveRemove', id: 3 })), named(made([at(10)])), 'one of two taken away');
});

test('a road across the step itself that lets the upper water down is refused naming the road, not the step', () => {
    for (const r of [road(21, { ford: undefined }), road(21)]) {
        const a = canyon();
        applyCommand(a, stepped());
        assert.throws(
            () => applyCommand(a, r),
            /the road lies below stream 1's water where they meet.*take the road across where the ground is higher/,
        );
        assert.equal(a.curves.length, 1);
    }
});

test("a ford on a stepped stream's upper section, by the fall's lip, raises the bed's edges below the fall no more than its middle", () => {
    // Its bank eases down the cliff and over the head of the pool below; the bed's banks there go with the bed (it wades only the
    // section it crosses), not with the ground beside it, so the fall doesn't become a narrow chute.
    const alone = canyon();
    applyCommand(alone, stepped());
    for (const x of [17, 19]) {
        const a = canyon();
        applyCommand(a, stepped());
        applyCommand(a, road(x));
        const raised = q => a.heights[q] - alone.heights[q];
        let edges = 0;
        for (const q of alone.curves[0].bed.map(e => e[0])) {
            const i = q % a.nx;
            if (i * S < 22.5 || Math.floor(q / a.nx) * S === 20) continue;
            edges++;
            const mid = Math.round(20 / S) * a.nx + i;
            assert.ok(
                raised(q) <= raised(mid) + 0.01,
                `road at ${x}: the bed at (${(i * S).toFixed(2)}, ${(Math.floor(q / a.nx) * S).toFixed(2)}) raised ${raised(q)}, its middle ${raised(mid)}`,
            );
        }
        assert.ok(edges > 40);
    }
});

test('a ford drawn first gives back what the stream under it took when the stream goes: the ford alone, undo and redo too', () => {
    const twin = () => area((x, y) => cliff(x) + 0.5 * Math.min(Math.abs(y - 10), Math.abs(y - 25)));
    const long = x =>
        road(x, {
            anchors: [
                { x, y: 2 },
                { x, y: 38 },
            ],
        });
    const at = y =>
        stepped({
            anchors: [
                { x: 5, y },
                { x: 20, y, section: { level: 2.5 } },
                { x: 35, y },
            ],
        });
    const made = (make, cmds) => {
        const a = make();
        for (const c of cmds) applyCommand(a, c);
        return a;
    };
    for (const x of [12, 19]) {
        const a = made(canyon, [long(x), stepped()]),
            withStream = named(a);
        applyCommand(a, { type: 'curveRemove', id: 2 });
        assert.equal(named(a), named(made(canyon, [long(x)])), `the ford at ${x} alone`);
        a.undo();
        assert.equal(named(a), withStream, 'undone');
        a.redo();
        assert.equal(named(a), named(made(canyon, [long(x)])), 'redone');
    }
    // Two fords, two streams, one taken away: as the fords with the other alone.
    for (const [gone, left] of [
        [3, 25],
        [4, 10],
    ])
        assert.equal(
            named(made(twin, [long(12), long(28), at(10), at(25), { type: 'curveRemove', id: gone }])),
            named(made(twin, [long(12), long(28), at(left)])),
            `stream ${gone} taken away`,
        );
});

test("a levelled road's bank stops at water it doesn't cross, whichever was drawn first", () => {
    // On the cliff top by a fall, its bank eases down the cliff but not over the pool below, nor over a stream at the cliff's
    // foot: that water and the bed holding it stay as they are.
    const foot = {
        type: 'curve',
        featureKind: 'stream',
        anchors: [
            { x: 23, y: 20 },
            { x: 35, y: 20 },
        ],
        width: 3,
        depth: 1,
        level: 2.5,
        texture: 'sand',
    };
    for (const s of [stepped(), foot]) {
        const alone = canyon();
        applyCommand(alone, s);
        const water = [...alone.surfaceLevel.keys()].filter(q => alone.surfaceLevel[q] === 2.5);
        assert.ok(water.length > 40);
        for (const x of [17, 19])
            for (const ford of [true, undefined])
                for (const a of both(canyon, s, road(x, { ford }))) {
                    const what = `${s === foot ? 'a stream at the foot' : 'the pool below the fall'}, ${ford ? 'a ford' : 'a causeway'} at ${x}`;
                    for (const q of water) {
                        const where = `(${((q % a.nx) * S).toFixed(2)}, ${(Math.floor(q / a.nx) * S).toFixed(2)})`;
                        assert.equal(a.surfaceLevel[q], 2.5, `${what}: water at ${where}`);
                        assert.ok(
                            a.heights[q] <= alone.heights[q] + 0.01,
                            `${what}: the bed at ${where} ${a.heights[q]} vs ${alone.heights[q]}`,
                        );
                    }
                }
    }
});

test("a causeway's bank leaves a lake's water it doesn't cross, whichever was drawn first: beside it, and between two", () => {
    // A ridge along y = 20, the ground 5 m either side of it.
    const dyke = () =>
        area((x, y) => {
            const r = Math.max(0, 1 - Math.abs(y - 20) / 4);
            return 5 + r * (2 + Math.sin(x / 2.5));
        });
    const lake = (y0, y1) => ({
        type: 'curve',
        featureKind: 'stream',
        shape: 'lake',
        anchors: [
            { x: 5, y: y0 },
            { x: 35, y: y0 },
            { x: 35, y: y1 },
            { x: 5, y: y1 },
        ],
        depth: 2,
        bank: 4,
        level: 4.8,
    });
    const along = y =>
        road(0, {
            ford: undefined,
            anchors: [
                { x: 3, y },
                { x: 37, y },
            ],
        });
    const made = cmds => {
        const a = dyke();
        for (const c of cmds) applyCommand(a, c);
        return a;
    };
    for (const [lakes, r] of [
        [[lake(5, 14)], along(17)],
        [[lake(5, 14), lake(26, 35)], along(20)],
    ]) {
        const what = `${lakes.length} lake(s), the road at y ${r.anchors[0].y}`,
            alone = made(lakes),
            after = made([...lakes, r]),
            before = made([r, ...lakes]);
        assert.equal(named(before), named(after), `${what}: the same whichever was drawn first`);
        // (the lakes' water as without the road)
        for (let q = 0; q < alone.surfaceLevel.length; q++)
            if (!Number.isNaN(alone.surfaceLevel[q])) assert.equal(after.surfaceLevel[q], alone.surfaceLevel[q], `${what}: water at ${q}`);
        // Taken away again, undone and redone: exact.
        const id = after.curves.find(c => c.featureKind === 'road').id,
            was = named(after);
        applyCommand(after, { type: 'curveRemove', id });
        assert.equal(named(after), named(alone), `${what}: the road taken away`);
        after.undo();
        assert.equal(named(after), was, `${what}: undone`);
        after.redo();
        assert.equal(named(after), named(alone), `${what}: redone`);
        const l = before.curves.find(c => c.shape === 'lake').id;
        applyCommand(before, { type: 'curveRemove', id: l });
        assert.equal(named(before), named(made([r, ...lakes.slice(1)])), `${what}: the first lake taken away`);
    }
});

test("a causeway's bank leaves a coast's sea it doesn't cross, whichever was drawn first", () => {
    const shore = () => area((x, y) => 5.6 + Math.max(0, x - 18) * 0.25 + 0.3 * Math.sin(y / 3));
    const coast = {
        type: 'curve',
        featureKind: 'stream',
        shape: 'coast',
        anchors: [
            { x: 20, y: 2 },
            { x: 20, y: 38 },
        ],
        width: 10,
        bank: 3,
        depth: 3,
        sea: 'left',
        level: 4.8,
    };
    const r = road(24, {
            ford: undefined,
            anchors: [
                { x: 24, y: 3 },
                { x: 24, y: 37 },
            ],
        }),
        made = cmds => {
            const a = shore();
            for (const c of cmds) applyCommand(a, c);
            return a;
        };
    const alone = made([coast]),
        after = made([coast, r]);
    assert.equal(named(made([r, coast])), named(after), 'the same whichever was drawn first');
    for (let q = 0; q < alone.surfaceLevel.length; q++)
        if (!Number.isNaN(alone.surfaceLevel[q])) assert.equal(after.surfaceLevel[q], alone.surfaceLevel[q], `the sea at ${q}`);
    applyCommand(after, { type: 'curveRemove', id: after.curves.find(c => c.featureKind === 'road').id });
    assert.equal(named(after), named(alone), 'the road taken away');
});
