// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';

const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const make = () => new CanvasDocument(Area.create('adoption', 4, 'flat'));
function command(a) {
    // Two branches meeting at a junction. Native imagery occupies material zero;
    // ground beneath it must become meadow, never that imported road image.
    const k = (x, y) => Math.round(y / 0.625) * a.nx + Math.round(x / 0.625);
    const run = (x, y) => [k(x, y), 1, a.palette.length, a.materials[k(x, y)]];
    const west = [run(5, 10), run(10, 10)],
        north = [run(10, 15), run(10, 20)];
    return {
        type: 'brush',
        tool: 'paint',
        radius: 1,
        strength: 1,
        conversion: {
            palette: [...a.palette],
            existing: structuredClone(a.paintCurves),
            textures: ['meadow', 'cobble'],
            clean: [...west, ...north].map(r => r.slice(0, 3)),
            curves: [
                {
                    id: 'west',
                    version: 'adopted',
                    texture: 'cobble',
                    radius: 1,
                    strength: 1,
                    anchors: [
                        { x: 5, y: 10 },
                        { x: 10, y: 10 },
                    ],
                    runs: west,
                },
                {
                    id: 'north',
                    version: 'adopted',
                    texture: 'cobble',
                    radius: 1,
                    strength: 1,
                    anchors: [
                        { x: 10, y: 15 },
                        { x: 10, y: 20 },
                    ],
                    runs: north,
                },
            ],
        },
    };
}
test('exact adoption is one undo, syncs, persists and never changes source geometry or objects', () => {
    const host = make(),
        guest = make(),
        a = host.area;
    guest.area.created = a.created;
    a.objects.push({ id: 1, x: 5, y: 5, model: 'house', bearing: 0.7 });
    a.originals.moved['Placeable List:3'] = { x: 11, y: 12, bearing: 1 };
    const before = a.toJSON(),
        c = command(a);
    const result = host.apply(c);
    guest.patch(result.patch);
    assert.deepEqual(guest.area.toJSON(), a.toJSON());
    assert.equal(a.toJSON().materials, before.materials);
    assert.equal(a.toJSON().heights, before.heights);
    assert.deepEqual(a.objects, before.objects);
    assert.deepEqual(a.originals, before.originals);
    assert.equal(a.undoStack.length, 1);
    const adopted = a.toJSON();
    host.apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), before);
    host.apply({ type: 'redo' });
    assert.deepEqual(a.toJSON(), adopted);
    assert.deepEqual(Area.fromJSON(structuredClone(adopted)).paintCurves, a.paintCurves);
});
test('reshaping adopted mixed road clears baked ground, retains later same-material paint and the other branch', () => {
    const doc = make(),
        a = doc.area,
        c = command(a),
        at = (x, y) => Math.round(y / 0.625) * a.nx + Math.round(x / 0.625);
    doc.apply(c);
    doc.apply({
        type: 'brush',
        tool: 'paint',
        radius: 0.5,
        strength: 1,
        texture: a.palette[0],
        points: [{ x: 5, y: 10, dt: 0.1 }],
    });
    const moved = {
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        texture: 'cobble',
        curve: {
            id: 'west',
            base: 'adopted',
            version: 'moved',
            anchors: [
                { x: 5, y: 5 },
                { x: 10, y: 5 },
            ],
        },
    };
    doc.apply(moved);
    assert.equal(a.palette[a.materials[at(10, 10)]], 'meadow');
    assert.equal(a.materials[at(5, 10)], 0);
    assert.equal(a.materials[at(10, 20)], 0);
    assert.equal(a.palette[a.materials[at(7.5, 5)]], 'cobble');
    assert.equal(a.paintCurves.find(c => c.id === 'north').version, 'adopted');
});
test('conversion rejects stale ground, records and malformed footprints atomically', () => {
    for (const change of [
        c => (c.conversion.palette[0] = 'stale'),
        c => c.conversion.existing.push({ id: 'new' }),
        c => (c.conversion.curves[0].runs[0][3] = 10),
        c => c.conversion.clean.pop(),
        c => (c.conversion.curves[0].anchors[0].x = 999),
    ]) {
        const doc = make(),
            c = command(doc.area),
            before = doc.area.toJSON();
        change(c);
        assert.throws(() => doc.apply(c));
        assert.deepEqual(doc.area.toJSON(), before);
        assert.equal(doc.area.undoStack.length, 0);
    }
});

test('adopted ownership tracks multiple original palette materials and rebases human underlay', () => {
    const doc = make(),
        a = doc.area,
        at = (x, y) => Math.round(y / 0.625) * a.nx + Math.round(x / 0.625);
    a.palette.push('old-painted-road');
    a.materials[at(10, 10)] = 1;
    a.paintCurves = [
        {
            id: 'human',
            version: 'old',
            radius: 1,
            strength: 1,
            texture: a.palette[0],
            anchors: [
                { x: 20, y: 10 },
                { x: 25, y: 10 },
            ],
            runs: [[at(20, 10), 1, 0]],
        },
    ];
    const c = command(a);
    c.conversion.clean.push([at(20, 10), 1, a.palette.length]);
    c.conversion.clean.sort((a, b) => a[0] - b[0]);
    doc.apply(c);
    assert.equal(a.paintCurves[0].runs[0][2], a.palette.indexOf('meadow'));
    const before = structuredClone(a.toJSON());
    doc.apply({
        type: 'brush',
        tool: 'paint',
        texture: 'cobble',
        radius: 1,
        strength: 1,
        curve: {
            id: 'west',
            base: 'adopted',
            version: 'shifted',
            anchors: [
                { x: 5, y: 5 },
                { x: 10, y: 5 },
            ],
        },
    });
    for (const x of [5, 10]) assert.equal(a.palette[a.materials[at(x, 10)]], 'meadow');
    doc.apply({ type: 'undo' });
    assert.deepEqual(a.toJSON(), before);
});

test('adoption rejects missing identities, empty and overlapping owned footprints', () => {
    for (const change of [
        c => delete c.conversion.curves[0].id,
        c => delete c.conversion.curves[0].version,
        c => (c.conversion.curves[0].runs = []),
        c => (c.conversion.curves[1].runs = structuredClone(c.conversion.curves[0].runs)),
        c => {
            c.conversion.existing.push({
                id: 'human',
                runs: [c.conversion.curves[0].runs[0].slice(0, 3)],
            });
        },
    ]) {
        const doc = make(),
            c = command(doc.area);
        change(c);
        if (c.conversion.existing.length) doc.area.paintCurves = structuredClone(c.conversion.existing);
        const before = structuredClone(doc.area.toJSON());
        assert.throws(() => doc.apply(c));
        assert.deepEqual(doc.area.toJSON(), before);
        assert.equal(doc.area.undoStack.length, 0);
    }
});

test('crossing edits reveal a remaining adopted branch and never revive a departed baked branch', () => {
    for (const moveOtherFirst of [true, false]) {
        const doc = make(),
            a = doc.area,
            at = (x, y) => Math.round(y / 0.625) * a.nx + Math.round(x / 0.625);
        doc.apply(command(a));
        const move = (id, base, version, anchors, texture = 'cobble') =>
            doc.apply({ type: 'brush', tool: 'paint', radius: 1, strength: 1, texture, curve: { id, base, version, anchors } });
        move('west', 'adopted', 'cross', [
            { x: 5, y: 20 },
            { x: 15, y: 20 },
        ]);
        assert.equal(a.palette[a.materials[at(10, 20)]], 'cobble');
        if (moveOtherFirst)
            move(
                'north',
                'adopted',
                'departed',
                [
                    { x: 20, y: 15 },
                    { x: 20, y: 20 },
                ],
                'brick',
            );
        move('west', 'cross', 'departed', [
            { x: 5, y: 5 },
            { x: 15, y: 5 },
        ]);
        assert.equal(a.materials[at(10, 20)], moveOtherFirst ? a.palette.indexOf('meadow') : 0);
        if (!moveOtherFirst)
            move(
                'north',
                'adopted',
                'departed',
                [
                    { x: 20, y: 15 },
                    { x: 20, y: 20 },
                ],
                'brick',
            );
        assert.equal(a.palette[a.materials[at(10, 20)]], 'meadow');
    }
});
