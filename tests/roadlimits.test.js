// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Roads past their first limits (roads.js, commands.js `curve`): a soft edge, the ground levelled under them, paint on into the
// band past the area's edge, every tool's paint and heights taken from them, points put in and taken out anywhere, and roads
// on a canvas. A road drawn before these (tests/fixtures/roads-0.10.json, saved by 0.10's code) opens and changes as it did.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import './browser.js';

const { Area, SPACING } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { nearestOnCurve, curvePath } = await import('../js/roads.js');
const { CanvasArea } = await import('../js/canvas.js');
const { weightOf } = await import('../js/blend.js');

const saved = new Map();
const opened = (...made) => {
    const key = made.join();
    if (!saved.has(key)) saved.set(key, JSON.stringify(Area.create(...made).toJSON()));
    return Area.fromJSON(JSON.parse(saved.get(key)));
};
const flat = () => opened('rl', 4, 'flat', 5);
const json = a => JSON.stringify(a.toJSON());
const ground = a => JSON.stringify([Array.from(a.materials), Array.from(a.blend)]);
const heights = a => JSON.stringify(Array.from(a.heights));
const band = a => {
    a.band.sync(a);
    return JSON.stringify([Array.from(a.band.materials), Array.from(a.band.blend), Array.from(a.band.heights)]);
};
const k = (a, x, y) => Math.round(y / SPACING) * a.nx + Math.round(x / SPACING);
const tex = (a, x, y) => a.palette[a.materials[k(a, x, y)]];
const road = (anchors, more = {}) => ({ type: 'curve', featureKind: 'road', anchors, width: 6, texture: 'cobble', ...more });
const across = [
    { x: 4, y: 20 },
    { x: 36, y: 20 },
];
const paint = (points, texture, radius = 2, more = {}) => ({
    type: 'stroke',
    tool: 'paint',
    radius,
    strength: 1,
    texture,
    softness: 0,
    points,
    ...more,
});

test('a road drawn before soft edges and levelling opens, moves and goes exactly as it did', () => {
    const text = JSON.stringify(JSON.parse(readFileSync(new URL('./fixtures/roads-0.10.json', import.meta.url), 'utf8')));
    const b = Area.fromJSON(JSON.parse(text));
    const j = () => {
        const o = b.toJSON();
        delete o.band;
        return JSON.stringify(o);
    };
    assert.equal(j(), text, 'opens and saves the same');
    const h = () => createHash('sha256').update(j()).digest('hex').slice(0, 16);
    const bend = [
        { x: 5, y: 16 },
        { x: 20, y: 31, in: { x: -3, y: 0 }, out: { x: 4, y: 1 } },
        { x: 35, y: 16 },
    ];
    // (what 0.10's code made of each step, from this file)
    const steps = [
        ['cfe3df687ce30faa', () => applyCommand(b, { ...road(bend, { id: 1 }), width: 4 })],
        ['16cf99637fb06aae', () => applyCommand(b, { type: 'curveRemove', id: 2 })],
        [
            '43e917c20ee88b72',
            () =>
                applyCommand(
                    b,
                    road(
                        [
                            { x: 4, y: 28 },
                            { x: 36, y: 34 },
                        ],
                        { id: 3, texture: 'grass', width: 5 },
                    ),
                ),
        ],
        ['db0513dca51b6c8f', () => applyCommand(b, { type: 'curveRemove', id: 1 })],
        [
            '0568554979ab7909',
            () =>
                applyCommand(
                    b,
                    road(
                        [
                            { x: 10, y: 2 },
                            { x: 10, y: 38 },
                        ],
                        { width: 4 },
                    ),
                ),
        ],
    ];
    for (const [want, f] of steps) {
        f();
        assert.equal(h(), want);
    }
});

test('a soft edge fades the road into the ground, comes back the same on a reshape, and lifts cleanly', () => {
    const a = flat(),
        clean = ground(a);
    applyCommand(a, road(across, { fade: 2 }));
    const c = a.curves[0];
    assert.equal(c.fade, 2);
    assert.equal(tex(a, 20, 20), 'cobble', 'its middle is the road');
    // Within the fade the ground's texture shares the sample: some weight, not all.
    const rim = k(a, 20, 22.5);
    assert.ok(weightOf(a.blend[rim]) > 0 && weightOf(a.blend[rim]) < 255, `a blend at the rim: ${a.blend[rim]}`);
    assert.ok(
        c.runs.some(r => r.length === 6),
        'it keeps what it painted, blend too',
    );
    const once = ground(a);
    applyCommand(a, road(across, { fade: 2, id: 1 }));
    assert.equal(ground(a), once, 'the same road repaints the same');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(ground(a), clean);
    // A fade past half its width is refused.
    assert.throws(() => applyCommand(a, road(across, { fade: 4 })), /half its width/);
    // Saved and opened, it lifts the same.
    const b = flat();
    applyCommand(b, road(across, { fade: 3 }));
    const back = Area.fromJSON(JSON.parse(json(b)));
    assert.equal(json(back), json(b));
    applyCommand(back, { type: 'curveRemove', id: 1 });
    assert.equal(ground(back), clean);
});

test('a levelled road is flat across, smooth along, eases into the slope, and gives the heights back', () => {
    const a = opened('lv', 4, 'hills', 5),
        before = heights(a),
        paint0 = ground(a);
    const r = applyCommand(a, road(across, { level: true }));
    assert.ok(r.heights, 'heights changed');
    const c = a.curves[0];
    assert.equal(c.level, true);
    assert.ok(c.heights.runs.length && typeof c.heights.under === 'string');
    // Flat across: the samples across its middle are one height.
    for (const x of [10, 20, 30]) {
        const row = [-2.5, -1.25, 0, 1.25, 2.5].map(d => a.heights[k(a, x, 20 + d)]);
        assert.ok(Math.max(...row) - Math.min(...row) < 1e-4, `flat across at ${x}: ${row}`);
    }
    // Smooth along: no step between neighbours along it steeper than the ground's own.
    let steepest = 0;
    for (let x = 6; x < 34; x += SPACING)
        steepest = Math.max(steepest, Math.abs(a.heights[k(a, x + SPACING, 20)] - a.heights[k(a, x, 20)]));
    assert.ok(steepest < 0.2, `along it: ${steepest}`);
    // Beyond the widest shoulder (16 m) the ground is as it was.
    const orig = Area.fromJSON(JSON.parse(saved.get('lv,4,hills,5')));
    assert.equal(a.heights[k(a, 20, 20 + 3 + 16 + 1)], orig.heights[k(orig, 20, 20 + 3 + 16 + 1)]);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(heights(a), before, 'heights back');
    assert.equal(ground(a), paint0, 'paint back');
    // Off by default: a road leaves the heights alone.
    applyCommand(a, road(across));
    assert.equal(heights(a), before);
    assert.equal(a.curves[0].heights, undefined);
});

test('a height edit over a levelled road takes those samples from it: moving the road keeps the edit', () => {
    const a = opened('lv', 4, 'hills', 5);
    applyCommand(a, road(across, { level: true }));
    const n = a.curves[0].heights.runs.reduce((s, r) => s + r[1], 0);
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 2, strength: 1, points: [{ x: 20, y: 20, dt: 0.1 }] });
    const raised = a.heights[k(a, 20, 20)];
    const left = a.curves[0].heights.runs.reduce((s, r) => s + r[1], 0);
    assert.ok(left < n, `the raise took ${n - left} samples`);
    applyCommand(
        a,
        road(
            [
                { x: 4, y: 34 },
                { x: 36, y: 34 },
            ],
            { level: true, id: 1 },
        ),
    );
    assert.equal(a.heights[k(a, 20, 20)], raised, 'the raised ground stays where the road was');
    // A ramp over it too.
    const b = opened('lv', 4, 'hills', 5);
    applyCommand(b, road(across, { level: true }));
    const m = b.curves[0].heights.runs.reduce((s, r) => s + r[1], 0);
    applyCommand(b, {
        type: 'ramp',
        from: { x: 18, y: 10 },
        to: { x: 18, y: 30 },
        rise: 2,
        keepWalkable: true,
        width: 4,
        step: 0,
        carve: false,
    });
    assert.ok(b.curves[0].heights.runs.reduce((s, r) => s + r[1], 0) < m);
});

test('a road crossing the edge paints on into the band, and gives it back', () => {
    const a = flat(),
        before = band(a);
    const out = [
        { x: 20, y: 20 },
        { x: -20, y: 20 },
    ];
    const r = applyCommand(a, road(out, { fade: 1, level: true }));
    assert.equal(r.band, true);
    const b = a.band,
        o = b.offset;
    const bk = (x, y) => Math.round((y + o) / SPACING) * b.nx + Math.round((x + o) / SPACING);
    assert.equal(a.palette[b.materials[bk(-10, 20)]], 'cobble', 'painted past the edge');
    assert.notEqual(a.palette[b.materials[bk(-10, 30)]], 'cobble');
    assert.ok(a.curves[0].bandRuns.length);
    // Opened again, it still owns the band, then lifts it.
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.ok(back.curves[0].bandRuns?.length && back.curves[0].bandHeights);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(band(a), before);
    applyCommand(back, { type: 'curveRemove', id: 1 });
    assert.equal(a.palette[back.band.materials[bk(-10, 20)]], a.palette[JSON.parse(before)[0][bk(-10, 20)]]);
    // Paint brushed over the band's part is the builder's.
    const c = flat();
    applyCommand(c, road(out));
    applyCommand(c, paint([{ x: -10, y: 20 }], 'cobble', 2));
    applyCommand(c, { type: 'curveRemove', id: 1 });
    assert.equal(c.palette[c.band.materials[bk(-10, 20)]], 'cobble', 'the brushed band stays');
    assert.notEqual(c.palette[c.band.materials[bk(-15, 20)]], 'cobble');
});

test('every tool that paints over a road takes the ground from it, the same texture too', () => {
    const cases = {
        'a mix stroke': a =>
            applyCommand(a, {
                type: 'stroke',
                tool: 'paint',
                radius: 2,
                strength: 1,
                mix: { textures: [{ id: 'cobble', weight: 1 }], patch: 2, soft: false, seed: 1 },
                points: [{ x: 20, y: 20 }],
            }),
        'a soft stroke': a => applyCommand(a, paint([{ x: 20, y: 20 }], 'cobble', 2, { softness: 0.5 })),
        'a soft shape': a =>
            applyCommand(a, {
                type: 'shapePaint',
                points: [
                    { x: 18, y: 18 },
                    { x: 22, y: 18 },
                    { x: 22, y: 22 },
                    { x: 18, y: 22 },
                ],
                texture: 'cobble',
                fade: 1,
            }),
        'a dug floor': a =>
            applyCommand(a, {
                type: 'stroke',
                tool: 'dig',
                radius: 2,
                texture: 'cobble',
                flattenTo: 1,
                points: [{ x: 20, y: 20 }],
            }),
    };
    for (const [name, f] of Object.entries(cases)) {
        const a = flat();
        applyCommand(a, road(across));
        f(a);
        applyCommand(a, { type: 'curveRemove', id: 1 });
        assert.equal(tex(a, 20, 20), 'cobble', `${name}: stays the builder's`);
        assert.notEqual(tex(a, 8, 20), 'cobble', `${name}: the rest of the road goes`);
    }
    // A room in an interior.
    const room = opened('rm', 4, 'interior', 0);
    applyCommand(room, { type: 'room', from: { x: 2, y: 12 }, to: { x: 38, y: 28 }, texture: 'woodOld' });
    applyCommand(room, road(across, { texture: 'cobble' }));
    applyCommand(room, { type: 'room', from: { x: 16, y: 16 }, to: { x: 24, y: 24 }, texture: 'cobble' });
    applyCommand(room, { type: 'curveRemove', id: 1 });
    assert.equal(room.textureAt(20, 20), 'cobble', 'the room floor stays');
    assert.equal(room.textureAt(8, 20), 'woodOld');
});

test('a point goes in where the curve is clicked, and any point comes out', () => {
    const pts = [
        { x: 5, y: 10 },
        { x: 20, y: 25 },
        { x: 35, y: 10 },
    ];
    const near = nearestOnCurve(pts, { x: 30, y: 17 });
    assert.equal(near.k, 1, 'on the second piece');
    assert.ok(near.distance < 1);
    const more = [...pts.slice(0, 2), near.at, pts[2]];
    const a = flat();
    applyCommand(a, road(pts, { width: 3 }));
    applyCommand(a, road(more, { width: 3, id: 1 }));
    assert.equal(a.curves[0].anchors.length, 4);
    // The curve still runs through the point put in.
    assert.ok(curvePath(more).some(p => Math.hypot(p.x - near.at.x, p.y - near.at.y) < 0.01));
    // The middle point out: the road runs straight from the first to the last.
    applyCommand(a, road([pts[0], pts[2]], { width: 3, id: 1 }));
    assert.equal(tex(a, 20, 10), 'cobble');
    assert.notEqual(tex(a, 20, 25), 'cobble');
});

test('roads on a canvas: drawn, kept in its header, and kept when an area becomes one', () => {
    const a = flat();
    applyCommand(a, road(across, { fade: 1 }));
    applyCommand(
        a,
        road(
            [
                { x: 20, y: 30 },
                { x: -15, y: 30 },
            ],
            { width: 4 },
        ),
    );
    const c = CanvasArea.fromArea(a, 'rdcv', 6),
        off = 60;
    assert.equal(c.curves.length, 2);
    assert.equal(c.nextCurveId, 3);
    assert.deepEqual(c.curves[0].anchors[0], { x: 64, y: 80 });
    assert.equal(c.curves[1].bandRuns, undefined, "the band's part is the canvas's own ground");
    assert.equal(c.palette[c.materials[k(c, off - 10, off + 30)]], 'cobble', 'the band part on the canvas');
    // Removed on the canvas, its ground comes back, past the area's old edge too.
    const ref = CanvasArea.fromArea(flat(), 'rdcv', 6);
    applyCommand(c, { type: 'curveRemove', id: 2 });
    applyCommand(c, { type: 'curveRemove', id: 1 });
    assert.equal(ground(c), ground(ref));
    // Drawn on the canvas, kept in its header, opened again.
    applyCommand(
        c,
        road(
            [
                { x: 10, y: 10 },
                { x: 120, y: 140 },
            ],
            { level: true, fade: 2 },
        ),
    );
    const h = JSON.parse(JSON.stringify(c.header()));
    assert.equal(h.curves.length, 1);
    const back = CanvasArea.fromHeader({ header: h, version: 'v', blocks: {} }, {});
    assert.deepEqual(back.curves, c.curves);
    assert.equal(back.nextCurveId, c.nextCurveId);
    // A canvas without roads keeps its header as before.
    const plain = new CanvasArea('plain', 4).header();
    assert.ok(!('curves' in plain) && !('nextCurveId' in plain));
});
