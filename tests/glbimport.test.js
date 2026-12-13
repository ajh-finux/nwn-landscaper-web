// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area from a 3D model (glbimport.js): the route's requests, and a features file shaped as the engine's import contract
// writes it (tests/fixtures/glb-features.json) drawn with the editor's own commands, one undo step each, in the order that
// lets roads cross streams and pools join their bed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './browser.js';

const { Area } = await import('../js/area.js');
const { edit, editsFor } = await import('../js/edits.js');
const g = await import('../js/glbimport.js');

const features = JSON.parse(readFileSync(new URL('./fixtures/glb-features.json', import.meta.url), 'utf8'));
const tree = { models: [{ model: 'plc_oak', appearance: 3, base: null, share: 1 }], min: 0.8, max: 1.25 };
const textures = { road: 'gravelPebbles', bed: 'gravelPebbles', lake: 'gravelPebbles' };
/** A flat area at 5 m, 8 tiles a side (80 m), as a save opens it. */
const flat = () => Area.fromJSON(JSON.parse(JSON.stringify(Area.create('glb', 8, 'flat', 5).toJSON())));
const sizeOf = a => ({ x: a.sizeX, y: a.sizeY, band: a.band?.offset ?? 0 });

test('the upload and confirm requests say what the dialog chose, within the route’s limits', () => {
    assert.equal(g.uploadPath({}), '/api/import/glb?tiles=16&exaggerate=1&smooth=light');
    assert.equal(
        g.uploadPath({ tiles: '99', exaggerate: '1.5', smooth: 'medium' }),
        '/api/import/glb?tiles=32&exaggerate=1.5&smooth=medium',
    );
    assert.equal(g.uploadPath({ tiles: 2, smooth: 'lots' }), '/api/import/glb?tiles=3&exaggerate=1&smooth=light');
    assert.equal(g.confirmPath('a b', true), '/api/import/glb/confirm?job=a%20b&replace=1');
    assert.deepEqual(
        g.confirmBody(
            'horse',
            { 0: { texture: 'grassMedium', role: 'grass' }, 3: { texture: null, role: 'road' }, 5: { role: 'lava' } },
            { trees: false },
        ),
        {
            name: 'horse',
            textures: { 0: 'grassMedium' },
            roles: { 0: 'grass', 3: 'road' },
            features: { roads: true, water: true, trees: false, buildings: true, boulders: true },
        },
    );
});

test('a road is painted with the texture of the largest road group the library has, else a bed texture', () => {
    const groups = [
        { id: 1, share: 0.05, role: 'road', suggested: 'dirt' },
        { id: 2, share: 0.1, role: 'road', suggested: 'cobble' },
        { id: 3, share: 0.5, role: 'grass', suggested: 'grassMedium' },
    ];
    const has = id => ['dirt', 'cobble', 'gravelGrey', 'mud'].includes(id);
    assert.equal(g.textureFor('road', groups, {}, has), 'cobble');
    // (the builder's texture for a group wins, and their role: group 3 made a road)
    assert.equal(g.textureFor('road', groups, { 3: { role: 'road', texture: 'mud' } }, has), 'mud');
    assert.equal(g.textureFor('water', groups, {}, has), 'gravelGrey');
    assert.equal(
        g.textureFor('water', groups, {}, () => false),
        null,
    );
});

test('a long line keeps to 64 anchors and close to its course', () => {
    const line = Array.from({ length: 500 }, (_, k) => ({ x: k * 0.3, y: 20 + 8 * Math.sin(k / 40) }));
    const s = g.simplify(line);
    assert.ok(s.length <= g.ANCHORS_MAX && s.length >= 8, `${s.length} anchors`);
    assert.deepEqual([s[0], s.at(-1)], [line[0], line.at(-1)]);
    // (every point of the line within half a metre of the simplified one)
    const off = p =>
        Math.min(
            ...s
                .slice(1)
                .map(
                    (q, k) =>
                        Math.hypot(p.x - q.x, p.y - q.y) + Math.hypot(p.x - s[k].x, p.y - s[k].y) - Math.hypot(q.x - s[k].x, q.y - s[k].y),
                ),
        );
    assert.ok(Math.max(...line.map(off)) < 0.5);
});

test('the features become edits in drawing order, each kind left out when unticked', () => {
    const a = flat();
    const steps = g.featureSteps(features, sizeOf(a), { textures, plants: tree, seed: 7 });
    assert.deepEqual(
        steps.map(s => s.label),
        [
            'lake 1',
            'river 1, dry bed',
            'pool 1 of river 1',
            'pool 2 of river 1',
            'waterfall 1 of river 1',
            'river 2, water from 4.2 m down 2 steps',
            'river 2, dry bed 1',
            'river 2, dry bed 2',
            'waterfall 2 of river 2',
            'road 1',
            'road 2',
            'tree patch 1',
            'building 1',
        ],
    );
    const by = label => steps.find(s => s.label === label);
    // (pools lowest first: the one at 4.6 m before the one at 4.9 m)
    assert.deepEqual([by('pool 1 of river 1').cmd.level, by('pool 2 of river 1').cmd.level], [4.6, 4.9]);
    assert.equal(by('lake 1').cmd.shape, 'lake');
    assert.equal(by('lake 1').cmd.level, 5);
    assert.equal(by('river 1, dry bed').cmd.level, undefined, 'a river without step beds is a dry bed, its pools holding the water');
    // A river with step beds: the steps meeting end to end one stream from the highest down, a section with its own level
    // where the lower starts, then its dry stretches; its first fall, at that step, is left to the stream's own drop.
    const run = by('river 2, water from 4.2 m down 2 steps').cmd;
    assert.deepEqual([run.featureKind, run.level, run.depth, run.width], ['stream', 4.2, 0.6, 2.5]);
    assert.deepEqual(run.anchors, [
        { x: 16, y: 26 },
        { x: 22, y: 20 },
        { x: 28, y: 16, section: { level: 3.4 } },
        { x: 34, y: 12 },
    ]);
    assert.equal(by('river 2, dry bed 2').cmd.level, undefined);
    assert.equal(by('river 2, dry bed 2').cmd.depth, 0.5);
    assert.equal(steps.filter(s => s.label.startsWith('waterfall') && s.label.endsWith('river 2')).length, 1);
    // (a road may run into the band past the edge: its first point, 3 m west of it, stays)
    assert.deepEqual(by('road 1').cmd.anchors[0], { x: -3, y: 40 });
    assert.equal(by('road 1').cmd.texture, 'gravelPebbles');
    assert.match(by('road 2').skip, /shorter than 2 m/);
    const lip = by('waterfall 1 of river 1').cmd;
    assert.equal(lip.height, 1.5);
    assert.ok(
        Math.abs(Math.hypot(lip.anchors[1].x - lip.anchors[0].x, lip.anchors[1].y - lip.anchors[0].y) - 5) < 0.05,
        'across the 3 m bed and a metre each side',
    );
    assert.equal(by('tree patch 1').cmd.closed, true);
    assert.equal(by('building 1').cmd.values[0].fields.MapNote, 'Building 1: 8 by 6 m, 5 m high');
    const none = g.featureSteps(features, sizeOf(a), {
        textures,
        plants: tree,
        roads: false,
        water: false,
        trees: false,
        buildings: false,
    });
    assert.deepEqual(none, []);
    // (no trees picked: the patch is reported, not drawn)
    assert.match(
        g.featureSteps(features, sizeOf(a), { textures, plants: null, water: false, roads: false }).find(s => s.kind === 'trees').skip,
        /no trees/,
    );
});

test('drawn with the editor’s commands, each feature is a curve or a waypoint of its own and one undo step', async () => {
    const a = flat();
    editsFor(a);
    const steps = g.featureSteps(features, sizeOf(a), { textures, plants: tree, seed: 7 });
    const said = [];
    const result = await g.drawSteps(
        steps,
        cmd => {
            edit(a, cmd);
            return { ok: true };
        },
        () => a,
        (k, n, s) => said.push(`${k + 1}/${n} ${s.label}`),
    );
    assert.equal(said.length, steps.length);
    const kinds = a.curves.map(c => c.shape ?? c.featureKind);
    const drawn = Object.values(result.drawn).reduce((x, y) => x + y, 0);
    assert.equal(kinds.length + a.things.length, drawn, JSON.stringify(result.refused));
    assert.ok(result.drawn.road >= 1 && result.drawn.lake === 1 && result.drawn.dry >= 1, JSON.stringify(result));
    assert.ok(result.refused.some(r => r.label === 'road 2'));
    const pin = a.things.find(t => t.kind === 'waypoint');
    assert.ok(pin?.fields.HasMapNote && pin.fields.MapNoteEnabled && /^WP_glb_house\d+$/.test(pin.tag));
    assert.ok(a.objects.length > 0, 'the tree patch planted trees');
    const text = g.reportText(result);
    assert.match(text, /^Drew .*1 lake.*dry river beds?/);
    assert.match(text, /road 2: it is shorter than 2 m/);
    // Every drawn feature is its own undo step: undoing them all leaves the flat ground as it was.
    for (let k = 0; k < drawn; k++) assert.ok(edit(a, { type: 'undo' }).done);
    assert.deepEqual([a.curves.length, a.things.length, a.objects.length], [0, 0, 0]);
    assert.ok(a.heights.every(h => Math.abs(h - 5) < 1e-4));
});

test('a refusal is reported in plain words and the rest still drawn', async () => {
    const result = await g.drawSteps(
        [
            { kind: 'lake', label: 'lake 1', cmd: { type: 'x' } },
            { kind: 'road', label: 'road 1', cmd: { type: 'y' } },
        ],
        cmd => {
            if (cmd.type === 'x') throw new Error('the water would spill over its shore');
            return { ok: true };
        },
        () => ({ name: 'a', nextThingId: 1 }),
    );
    assert.deepEqual(result, {
        drawn: { road: 1 },
        refused: [{ kind: 'lake', label: 'lake 1', why: 'the water would spill over its shore' }],
    });
    assert.equal(
        g.reportText(result),
        'Drew 1 road. Not drawn: 1 lake (lake 1: the water would spill over its shore). Each is one undo step (Ctrl+Z).',
    );
});

test('a reference picture comes from the route’s data URL and lies over the whole area', () => {
    const p = g.dataUrlBytes('data:image/png;base64,iVBORw0K');
    assert.equal(p.mime, 'image/png');
    assert.deepEqual([...p.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(g.dataUrlBytes('https://example.com/x.png'), null);
    assert.deepEqual(g.referenceValue({ x: 160, y: 160 }, 'Model from above', false), {
        x: 80,
        y: 80,
        w: 160,
        h: 160,
        angle: 0,
        opacity: 0.6,
        shown: true,
        name: 'Model from above',
    });
    assert.equal(g.referenceValue({ x: 160, y: 160 }, 'Low view', true, 2).look, true);
});

test('a tree patch plants green trees by default, not snowy, dead or palm ones', () => {
    const found = ['Tree, Pine, Snowy 1', 'Tree', 'Tree, Dead', 'Tree, Palm', 'Oak tree', 'Tree, Willow', 'Tree, Elm'].map((name, k) => ({
        model: `t${k}`,
        name,
    }));
    assert.deepEqual(g.defaultTrees(found), ['t1', 't4', 't5']);
    assert.deepEqual(g.defaultTrees(found.slice(2, 4)), ['t2', 't3']);
});

test('the menu item shows only to those who may make an area, on an engine with the route', () => {
    assert.equal(g.modelImportShown({ import_glb: true }), true);
    assert.equal(g.modelImportShown({}), true, 'an engine that doesn’t say: shown while it is up');
    assert.equal(g.modelImportShown({ import_glb: false }), false);
    assert.equal(g.modelImportShown({ import_glb: true }, { engineUp: false }), false);
    assert.equal(g.modelImportShown({ import_glb: true }, { readOnly: true }), false, 'viewing another’s workspace');
    assert.equal(g.modelImportShown({ import_glb: true }, { guest: true }), false, 'a guest by invite');
    assert.equal(g.modelImportShown({ import_glb: true }, { web: true }), false, 'the engine in the page');
});

test('a drop under a metre is left as rapids, not poured as a waterfall', () => {
    const river = {
        bed: [
            [10, 10],
            [10, 40],
        ],
        width: 3,
        steps: [],
        falls: [
            { at: [10, 20], drop: 0.6 },
            { at: [10, 30], drop: 1.4 },
        ],
    };
    const falls = g.featureSteps({ rivers: [river] }, { x: 80, y: 80 }, { textures }).filter(s => s.kind === 'waterfall');
    assert.deepEqual(
        falls.map(s => s.cmd.height),
        [1.4],
    );
});

test('a dry river bed is drawn from its dry stretches and stops short of other water, which would back up into it', () => {
    const wet = {
        width: 2,
        steps: [
            {
                level: 3,
                depth: 0.6,
                outline: [],
                bed: [
                    [10, 40],
                    [70, 40],
                ],
            },
        ],
        dry: [],
    };
    // (crosses the wet river halfway, and a second stretch lies along it, inside its banks)
    const dry = {
        bed: [
            [40, 70],
            [40, 10],
        ],
        width: 2,
        steps: [],
        dry: [
            [
                [40, 70],
                [40, 10],
            ],
            [
                [20, 42],
                [60, 42],
            ],
        ],
    };
    const steps = g.featureSteps({ rivers: [wet, dry] }, { x: 80, y: 80 }, { textures });
    const beds = steps.filter(s => s.kind === 'dry');
    assert.deepEqual(
        beds.map(s => s.skip ?? s.label),
        ['river 2, dry bed 1, part 1', 'river 2, dry bed 1, part 2', 'it runs into the water of another river or a lake'],
    );
    // (each part ends where it clears the water's bank by 2 m: 1 + 1 + 2 m from its middle line)
    const [a, b] = beds.slice(0, 2).map(s => s.cmd.anchors);
    assert.deepEqual([a[0].y, a.at(-1).y, b[0].y, b.at(-1).y], [70, 44, 36, 10]);
    assert.equal(a[0].level, undefined);
});

test('boulders are placed as the rocks of the pick nearest their shape in one undo step, sized to each, sunk a little', async () => {
    const a = flat();
    editsFor(a);
    const f = {
        boulders: [
            { at: [20, 20], size: 3, height: 1.5 },
            { at: [40, 30], size: 1.2, height: 0.3 },
        ],
    };
    const rocks = {
        models: [
            { model: 'round', appearance: 1, width: 2, height: 1 },
            { model: 'flat', appearance: 2, width: 2, height: 0.5 },
        ],
    };
    assert.equal(g.featureSteps(f, sizeOf(a), {}).find(s => s.kind === 'boulders').skip, 'no rocks were picked to place');
    const steps = g.featureSteps(f, sizeOf(a), { rocks, seed: 3 });
    const result = await g.drawSteps(
        steps,
        cmd => {
            edit(a, cmd);
            return { ok: true };
        },
        () => a,
    );
    assert.deepEqual(result.drawn, { boulders: 1 });
    assert.equal(a.objects.length, 2);
    const [big, small] = a.objects;
    // (of two rocks, each boulder gets one of the nearest two: both here; scaled to width, sunk a fifth of its height)
    assert.ok(['round', 'flat'].includes(big.model));
    assert.equal(big.scale, 1.5);
    assert.equal(small.scale, 0.6);
    const h = big.model === 'round' ? 1 : 0.5;
    assert.ok(Math.abs(big.z - (5 - 0.2 * h * 1.5)) < 1e-6, String(big.z));
    assert.ok(!('sink' in big));
    assert.notEqual(big.id, small.id);
    assert.ok(edit(a, { type: 'undo' }).done);
    assert.equal(a.objects.length, 0);
});

test('a boulder is placed as a rock of its colour: a grey one never as a red desert rock of its shape', () => {
    const a = flat();
    const f = { boulders: [0, 1, 2, 3, 4, 5].map(i => ({ at: [10 + 8 * i, 20], size: 3, height: 1, colour: [130, 127, 120] })) };
    const rocks = {
        models: [
            { model: 'red', appearance: 1, width: 2, height: 0.66, colour: [150, 100, 75] },
            { model: 'grey', appearance: 2, width: 2, height: 0.8, colour: [100, 98, 95] },
        ],
    };
    const step = g.featureSteps(f, sizeOf(a), { rocks, seed: 5 }).find(s => s.kind === 'boulders');
    assert.deepEqual([...new Set(step.cmd.values.map(v => v.model))], ['grey']);
    assert.ok(g.stoneApart([130, 127, 120], [100, 98, 95]) < g.stoneApart([130, 127, 120], [150, 100, 75]));
});

test('the rocks looked at for boulders are the loose ones the searches find, each once', () => {
    const list = [
        { model: 'pwc_scrt_001', name: 'Secret door boulder, green' },
        { model: 'plc_c05', name: 'Boulder' },
        { model: 'statue_20', name: 'Statue, man carrying a boulder' },
        { model: 'tnp_gr0', name: 'Boulder 1, Green standing' },
        { model: 'plc_rock01', name: 'Rock 1' },
        { model: 'tnoi_b03', name: 'Fence - Stone Rough' },
        { model: 'plc_m03', name: 'Stones' },
        { model: 'plc_rock01', name: 'Rock 1' },
    ];
    assert.deepEqual(g.defaultBoulders(list), ['plc_c05', 'plc_rock01', 'plc_m03']);
});

test('the rocks kept for boulders are lumps wider than tall, not standing stones or pebbles', () => {
    const rocks = [
        { model: 'plc_c05', width: 2, height: 2.65 },
        { model: 'plc_rock01', width: 1.48, height: 0.54 },
        { model: 'plc_x0_bl2', width: 2.6, height: 0.8 },
        { model: 'pebble', width: 0.4, height: 0.2 },
    ];
    assert.deepEqual(
        g.fitRocks(rocks).map(r => r.model),
        ['plc_x0_bl2', 'plc_rock01'],
    );
    // (none shaped so: all of them, rather than none)
    assert.equal(g.fitRocks([rocks[0]]).length, 1);
});
