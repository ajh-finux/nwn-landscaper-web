// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An editor that opened the area's save and one that made it hold the same area (Area.asSaved), so a live session's commands
// give both the same: a command log replayed with a save and reload between any two of its commands ends byte for byte as the
// log replayed without one. A band saved to the centimetre once gave a levelled road past the edge other heights in an editor
// that had reloaded it, and the engine then loaded every other editor again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { Band } = await import('../js/band.js');
const { applyCommand, startCommand, endCommand, changeOf } = await import('../js/commands.js');
const { fingerprint } = await import('../js/share.js');

const reload = a => Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));

/** An 8 by 8 tile area of rolling ground, heights to every bit (no random seed), opened from its save as a session's are:
 *  every editor from the one save. */
const saved = (() => {
    const a = Area.create('ss', 8, 'flat', 5);
    for (let j = 0; j < a.ny; j++)
        for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = 5 + 2.3 * Math.sin(i / 9.7) * Math.cos(j / 13.1) + i / 31;
    a.band = Band.fill(a);
    return JSON.stringify(a.toJSON());
})();
const start = () => Area.fromJSON(JSON.parse(saved));

const stroke = (tool, points, more = {}) => ({ type: 'stroke', tool, radius: 5, strength: 1, points, ...more });
const along = (x0, y0, x1, y1, n = 6, dt = 0.25) =>
    Array.from({ length: n }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / (n - 1), y: y0 + ((y1 - y0) * k) / (n - 1), dt }));
const road = (anchors, more = {}) => ({ type: 'curve', featureKind: 'road', anchors, width: 6, texture: 'floorCobble', ...more });
const stream = (anchors, more = {}) => ({ type: 'curve', featureKind: 'stream', anchors, width: 4, depth: 1, ...more });
const sandRock = {
    textures: [
        { id: 'sand', weight: 1 },
        { id: 'rock', weight: 1 },
    ],
    patch: 3,
    soft: 0.5,
    seed: 7,
};
const tree = { model: 'tree_a', base: { min: [-0.4, -0.4], max: [0.4, 0.4] } };

/** The log: every kind of command that reads or writes what a save rounds (the band's heights, objects) or leaves out. A
 *  `revert` is made from the command before it as the editor that made that command makes it (share.js undo). */
const LOG = [
    stroke('raise', along(36, 77, 46, 79)),
    road(
        [
            { x: -8, y: 70 },
            { x: 88, y: 74 },
        ],
        { level: true, fade: 1 },
    ),
    stroke('paint', along(-6, 30, 10, 36), { texture: 'dirt', softness: 0.6, radius: 4 }),
    { type: 'shapePaint', points: square(-10, 10, 20, 26), mix: sandRock, fade: 2 },
    stream(
        [
            { x: 60, y: -6 },
            { x: 64, y: 40 },
        ],
        { level: undefined },
    ),
    stroke('smooth', along(70, 60, 86, 76), { strength: 0.3 }),
    {
        type: 'add',
        list: 'objects',
        values: [
            { id: 1, model: 'plc_a01', x: 12.345678912, y: 40.98765431, z: 6.1234567, bearing: 0.123456789, scale: 1.23456789 },
            { id: 2, model: 'plc_a01', x: 52.0004999, y: 20.00049, z: 5.5555555, bearing: 0, scale: 1, solid: false },
        ],
    },
    { type: 'set', changes: [{ path: ['objects', { id: 1 }, 'bearing'], value: 2.6180339 }] },
    stroke('scatter', along(4, 4, 30, 8, 8, 0), {
        radius: 6,
        erase: false,
        seed: 11,
        density: 3,
        min: 0.7,
        max: 1.3,
        steep: true,
        solid: true,
        models: [tree],
    }),
    stroke('lower', along(-4, 71, 8, 73), { strength: 0.7 }),
    'revert',
    stroke('flatten', along(80, 40, 88, 44), { flattenTo: 6.37, strength: 0.5 }),
    road(
        [
            { x: 20, y: -9 },
            { x: 30, y: 30 },
            { x: 40, y: 89 },
        ],
        { level: true, width: 4 },
    ),
    { type: 'curveRemove', id: 1 },
    stream(
        [
            { x: 10, y: 50 },
            { x: 40, y: 52 },
        ],
        { level: 4, depth: 0.8, width: 3 },
    ),
    { type: 'waterAdd', i: 20, j: 20, level: 4.2 },
];

function square(x0, y0, x1, y1) {
    return [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
    ];
}

/** Applies log entry `c` to `a` and returns the command as sent (a revert made from `last`, the run before it). */
function apply(a, c, last) {
    const cmd = c === 'revert' ? { type: 'revert', ...JSON.parse(JSON.stringify(changeOf(a, last))) } : c;
    const run = startCommand(a, cmd);
    endCommand(a, run);
    return { cmd, run };
}

/** What an editor holds that a save rounds, to every bit: the band's own samples, the area's paint layers, the objects. */
function held(a) {
    const b = a.band,
        own = [];
    for (let j = 0, k = 0; j < b.ny; j++) for (let i = 0; i < b.nx; i++, k++) if (!b.inArea(i, j, a)) own.push(k);
    const sorted = o =>
        Object.fromEntries(
            Object.keys(o)
                .sort()
                .map(k => [k, o[k]]),
        );
    return JSON.stringify({
        band: own.map(k => [b.heights[k], b.materials[k], b.blend[k]]),
        heights: Array.from(a.heights),
        blend: Array.from(a.blend),
        objects: a.objects.map(sorted),
    });
}

/** The log replayed on its own: each command as sent, and the fingerprint after it. */
function replay() {
    const a = start(),
        cmds = [],
        prints = [];
    let last = null;
    for (const c of LOG) {
        const { cmd, run } = apply(a, c, last);
        last = run;
        cmds.push(cmd);
        prints.push(fingerprint(a));
        // What it holds is what its save reads back, to every bit.
        assert.equal(held(a), held(reload(a)), `after ${cmd.type} ${cmd.tool ?? cmd.featureKind ?? ''}`);
    }
    return { cmds, prints, end: a };
}

test('every command leaves the area as its save reads back, to every bit', () => {
    const { prints, end } = replay();
    const r = LOG.indexOf('revert');
    assert.equal(prints[r], prints[r - 2], 'the revert gave back the area before the command it took back');
    assert.equal(new Set(prints).size, prints.length - 1, 'every other command changed the area');
    assert.ok(end.objects.length > 2, 'the scatter placed objects');
    assert.ok(
        end.curves.some(c => c.level),
        'a levelled road',
    );
});

test('a save and reload after every command, or after any one, gives the same area at every step as none', () => {
    const { cmds, prints } = replay();
    // A reload after every command.
    let a = start();
    for (const [n, cmd] of cmds.entries()) {
        applyCommand(a, cmd);
        assert.equal(fingerprint(a), prints[n], `step ${n} (${cmd.type}), reloaded after each`);
        a = reload(a);
    }
    // A reload after command `at` only: the area the rest of the log then makes.
    for (let at = 0; at < cmds.length - 1; at++) {
        let b = start();
        for (const [n, cmd] of cmds.entries()) {
            applyCommand(b, cmd);
            if (n === at) b = reload(b);
            if (n > at) assert.equal(fingerprint(b), prints[n], `reloaded after step ${at}: step ${n} (${cmd.type})`);
        }
    }
});

test('a band saved to the centimetre is the band the editor held: one raise past the edge, a reload, then a levelled road', () => {
    const cmds = [
        stroke('raise', along(36, 77, 46, 79)),
        road(
            [
                { x: -8, y: 72 },
                { x: 88, y: 72 },
            ],
            { level: true },
        ),
    ];
    const live = start(),
        opened = start();
    applyCommand(live, cmds[0]);
    applyCommand(opened, cmds[0]);
    const again = reload(opened);
    applyCommand(live, cmds[1]);
    applyCommand(again, cmds[1]);
    let off = 0;
    for (let k = 0; k < live.heights.length; k++) if (live.heights[k] !== again.heights[k]) off++;
    assert.equal(off, 0, 'area heights that differ');
    assert.equal(fingerprint(again), fingerprint(live));
});

test('an older save with objects to every bit and a band saved whole opens as a save now keeps them', () => {
    const a = start();
    applyCommand(a, stroke('raise', along(36, 77, 46, 79)));
    const o = a.toJSON(),
        b = a.band;
    b.sync(a);
    const bits = new Float32Array(b.heights);
    for (let k = 0; k < bits.length; k++) bits[k] += 0.0012345;
    o.band = { n: b.n, heights: Buffer.from(bits.buffer).toString('base64'), materials: Buffer.from(b.materials).toString('base64') };
    o.objects = [{ id: 1, model: 'plc_a01', x: 1.23456789, y: 2.00049, z: 3, bearing: 0.1234567 }];
    const opened = Area.fromJSON(JSON.parse(JSON.stringify(o)));
    assert.equal(held(opened), held(reload(opened)));
    assert.deepEqual(opened.objects[0], {
        id: 1,
        model: 'plc_a01',
        x: 1.235,
        y: 2,
        z: 3,
        bearing: 0.1235,
        scale: 1,
        solid: true,
        baked: true,
    });
});

test('the band stroke taken back after an editor reloaded is saved the same by both', () => {
    const a = start();
    const run = startCommand(a, stroke('raise', [{ x: 40, y: 79, dt: 0.3 }]));
    endCommand(a, run);
    const back = { type: 'revert', ...JSON.parse(JSON.stringify(changeOf(a, run))) };
    const b = reload(a);
    applyCommand(a, back);
    applyCommand(b, back);
    assert.equal(fingerprint(b), fingerprint(a));
});
