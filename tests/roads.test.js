// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's roads (roads.js, commands.js `curve` and `curveRemove`): a road paints along its curve, keeps its id, and
// owns what it painted, so moving or removing it puts back only the ground it still owns; paint over it is the builder's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { editsFor, edit, editLog, finishEdit, replayEdits } = await import('../js/edits.js');
const { curvePath, handlesOf } = await import('../js/roads.js');

const saved = new Map();
const opened = (...made) => {
    const key = made.join();
    if (!saved.has(key)) saved.set(key, JSON.stringify(Area.create(...made).toJSON()));
    return Area.fromJSON(JSON.parse(saved.get(key)));
};
const flat = () => opened('rd', 4, 'flat', 5);
const json = a => JSON.stringify(a.toJSON());
const ground = a => JSON.stringify([Array.from(a.materials), Array.from(a.blend)]);
const tex = (a, x, y) => a.palette[a.materials[Math.round(y / 0.625) * a.nx + Math.round(x / 0.625)]];
const road = (anchors, more = {}) => ({ type: 'curve', featureKind: 'road', anchors, width: 4, texture: 'floorCobble', ...more });
const bend = [
    { x: 5, y: 10 },
    { x: 20, y: 25 },
    { x: 35, y: 10 },
];
const paint = (points, texture, radius = 3) => ({ type: 'stroke', tool: 'paint', radius, strength: 1, texture, softness: 0, points });

test('a road paints along its curve through its anchors, the same each time, one undo step', () => {
    const a = flat(),
        before = json(a);
    const r = applyCommand(a, road(bend));
    assert.equal(r.curve, 1);
    assert.ok(r.rect);
    for (const p of bend) assert.equal(tex(a, p.x, p.y), 'floorCobble', `through ${p.x}, ${p.y}`);
    // On the curve between the anchors, not on the straight line: a curve through three clicks is round.
    const mid = curvePath(bend)[Math.floor(curvePath(bend).length / 4)];
    assert.equal(tex(a, mid.x, mid.y), 'floorCobble');
    assert.notEqual(tex(a, 20, 10), 'floorCobble', 'not under the bend');
    assert.notEqual(tex(a, 5, 20), 'floorCobble');
    assert.equal(a.curves.length, 1);
    assert.equal(a.curves[0].featureKind, 'road');
    const b = flat();
    applyCommand(b, road(bend));
    assert.equal(json(b), json(a), 'the same road paints the same');
    assert.equal(a.undoStack.length, 1);
    a.undo();
    assert.equal(ground(a), ground(Area.fromJSON(JSON.parse(before))), 'undone');
    assert.equal(a.curves.length, 0);
    a.redo();
    assert.equal(json(a), json(b), 'redone');
});

test('handles bend the curve; without them it is smooth through its neighbours', () => {
    const h = handlesOf(bend, 1);
    assert.ok(Math.abs(h.in.y - 25) < 1e-9 && Math.abs(h.out.y - 25) < 1e-9, 'the top anchor: level tangent');
    const own = [bend[0], { ...bend[1], in: { x: 0, y: -8 }, out: { x: 0, y: 8 } }, bend[2]];
    const path = curvePath(own);
    assert.ok(Math.max(...path.map(p => p.y)) > 26, 'the handle pulls the curve up past the anchor');
});

test('a road moved puts back the ground it left; removed, all of it, soft paint too', () => {
    const a = flat();
    // Soft paint under part of it, to come back weight for weight.
    applyCommand(a, { ...paint([{ x: 6, y: 12 }], 'dirt', 4), softness: 0.6 });
    const clean = ground(a);
    applyCommand(a, road(bend));
    const id = a.curves[0].id;
    const moved = bend.map(p => ({ x: p.x, y: p.y + 10 }));
    applyCommand(a, road(moved, { id }));
    assert.equal(a.curves.length, 1);
    assert.equal(a.curves[0].id, id, 'keeps its id');
    assert.notEqual(tex(a, 5, 10), 'floorCobble', 'the old start is ground again');
    assert.equal(tex(a, 5, 20), 'floorCobble', 'the new start');
    applyCommand(a, road(moved, { id, texture: 'dirt' }));
    assert.equal(tex(a, 5, 20), 'dirt', 're-textured');
    applyCommand(a, { type: 'curveRemove', id });
    assert.equal(a.curves.length, 0);
    assert.equal(ground(a), clean, 'every sample as it was');
    a.undo();
    assert.equal(a.curves[0].texture, 'dirt', 'undo brings it back');
    a.undo();
    a.undo();
    assert.equal(a.curves[0].texture, 'floorCobble');
    assert.deepEqual(a.curves[0].anchors, bend);
});

test('paint over a road, the same texture too, stays when the road moves or goes', () => {
    const a = flat();
    applyCommand(a, road(bend));
    const id = 1;
    // The same texture over its start, another over its end.
    applyCommand(a, paint([{ x: 5, y: 10 }], 'floorCobble', 2));
    applyCommand(a, paint([{ x: 35, y: 10 }], 'rock', 2));
    applyCommand(
        a,
        road(
            bend.map(p => ({ x: p.x, y: p.y + 12 })),
            { id },
        ),
    );
    assert.equal(tex(a, 5, 10), 'floorCobble', 'brushed over: stays');
    assert.equal(tex(a, 35, 10), 'rock');
    assert.notEqual(tex(a, 20, 25), 'floorCobble', 'the rest went with it');
    applyCommand(a, { type: 'curveRemove', id });
    assert.equal(tex(a, 5, 10), 'floorCobble');
    assert.equal(tex(a, 35, 10), 'rock');
});

test('a filled shape over a road takes the ground inside from it', () => {
    const a = flat();
    applyCommand(a, road(bend));
    applyCommand(a, {
        type: 'shapePaint',
        texture: 'floorCobble',
        fade: 0,
        points: [
            { x: 2, y: 7 },
            { x: 9, y: 7 },
            { x: 9, y: 14 },
            { x: 2, y: 14 },
        ],
    });
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(tex(a, 5, 10), 'floorCobble', 'inside the shape');
    assert.notEqual(tex(a, 20, 25), 'floorCobble');
});

test('a road over a road: lifting the top shows the one under it, lifting both the ground', () => {
    const a = flat();
    const clean = ground(a);
    const across = [
        { x: 20, y: 2 },
        { x: 20, y: 38 },
    ];
    applyCommand(a, road(bend));
    applyCommand(a, road(across, { texture: 'dirt' }));
    assert.equal(tex(a, 20, 25), 'dirt', 'the later road on top');
    applyCommand(a, { type: 'curveRemove', id: 2 });
    assert.equal(tex(a, 20, 25), 'floorCobble', 'the first shows again');
    assert.notEqual(tex(a, 20, 5), 'dirt');
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(ground(a), clean);
    // The other way round: the lower one lifted first leaves the top one, then the ground.
    const b = flat();
    applyCommand(b, road(bend));
    applyCommand(b, road(across, { texture: 'dirt' }));
    applyCommand(b, { type: 'curveRemove', id: 1 });
    assert.equal(tex(b, 20, 25), 'dirt');
    assert.notEqual(tex(b, 5, 10), 'floorCobble');
    applyCommand(b, { type: 'curveRemove', id: 2 });
    assert.equal(ground(b), clean);
});

test('a mix road paints its patches, the same for the same seed', () => {
    const mix = {
        textures: [
            { id: 'sand', weight: 1 },
            { id: 'rock', weight: 1 },
        ],
        patch: 2,
        soft: false,
        seed: 3,
    };
    const a = flat(),
        b = flat();
    const wide = road(bend, { texture: undefined, mix, width: 8 });
    delete wide.texture;
    applyCommand(a, wide);
    applyCommand(b, wide);
    assert.equal(json(a), json(b));
    const on = curvePath(bend).map(p => tex(a, p.x, p.y));
    assert.ok(on.includes('sand') && on.includes('rock'));
    assert.ok(on.every(t => t === 'sand' || t === 'rock'));
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(ground(a), ground(flat()));
});

test('a mix road with a soft edge blends its patches into each other, and is taken off as it came', () => {
    const mix = {
        textures: [
            { id: 'sand', weight: 1 },
            { id: 'rock', weight: 1 },
        ],
        patch: 3,
        soft: false,
        seed: 3,
    };
    const a = flat();
    const wide = road(bend, { mix, width: 8, fade: 1 });
    delete wide.texture;
    applyCommand(a, wide);
    const [sand, rock] = [a.materialIndex('sand'), a.materialIndex('rock')];
    // Samples holding sand and rock together: where two patches meet, not only at the road's edge.
    let both = 0;
    for (let k = 0; k < a.materials.length; k++) {
        const second = a.blend[k] & 255,
            pair = [a.materials[k], second].sort().join();
        if (a.blend[k] >= 256 && pair === [sand, rock].sort().join()) both++;
    }
    assert.ok(both > 20, `${both} samples of sand and rock together`);
    applyCommand(a, { type: 'curveRemove', id: 1 });
    assert.equal(ground(a), ground(flat()));
});

test('a road in the area file opens again with its ground, and moves as before', () => {
    const a = flat();
    applyCommand(a, road(bend));
    applyCommand(a, paint([{ x: 5, y: 10 }], 'floorCobble', 2));
    const back = Area.fromJSON(JSON.parse(json(a)));
    assert.equal(json(back), json(a));
    assert.equal(back.nextCurveId, 2);
    applyCommand(back, { type: 'curveRemove', id: 1 });
    assert.equal(tex(back, 5, 10), 'floorCobble', 'what was painted over it stayed the builder’s');
    assert.notEqual(tex(back, 20, 25), 'floorCobble');
    assert.equal(applyCommand(back, road(bend)).curve, 2, 'an id is never given twice');
});

test('an area with no curves saves as it did before them', () => {
    const a = flat();
    const text = json(a);
    assert.ok(!text.includes('"curves"') && !text.includes('nextCurveId'));
    assert.equal(json(Area.fromJSON(JSON.parse(text))), text);
});

test('a road with too few anchors, a bad width or kind, or an unknown id is refused, changing nothing', () => {
    const a = flat(),
        before = json(a);
    assert.throws(() => applyCommand(a, road([{ x: 1, y: 1 }])));
    assert.throws(() => applyCommand(a, road(bend, { width: 0 })));
    assert.throws(() => applyCommand(a, road(bend, { featureKind: 'stream' })));
    assert.throws(() => applyCommand(a, road(bend, { id: 9 })));
    assert.throws(() => applyCommand(a, { type: 'curveRemove', id: 9 }));
    a.undoStack.length = 0;
    assert.equal(json(a), before);
});

test('roads, paint and undo replayed from the log make the same area', () => {
    const a = flat();
    editsFor(a, { keepStart: true });
    edit(a, road(bend));
    edit(a, paint([{ x: 5, y: 10 }], 'floorCobble', 2));
    edit(
        a,
        road(
            bend.map(p => ({ x: p.x + 2, y: p.y + 5 })),
            { id: 1 },
        ),
    );
    edit(
        a,
        road(
            [
                { x: 2, y: 30 },
                { x: 38, y: 32 },
            ],
            { texture: 'dirt', width: 3 },
        ),
    );
    edit(a, { type: 'undo' });
    edit(a, { type: 'redo' });
    edit(a, { type: 'curveRemove', id: 1 });
    finishEdit();
    assert.equal(editLog().length, 7);
    assert.deepEqual(replayEdits(), { same: true, commands: 7, differ: [], open: false });
});
