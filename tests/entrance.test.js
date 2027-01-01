// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Entrances (entrance.js): an entrance from before kinds is the cave it was; each kind's shape and dressing are landscaper's
// (src/generator/entrance.rs, `the_kinds_shapes_and_dressing_are_the_editors`, prints the same); a new one of each kind is
// planned with its options.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const {
    scenery,
    dressing,
    under,
    top,
    options,
    plan,
    partsOf,
    checkEntrance,
    carve,
    at: entranceAt,
    sinkRadius,
    darkness,
    curtain,
    local,
} = await import('../js/entrance.js');
const { mouthStrips } = await import('../js/falls.js');

const h = (x, _y) => Math.max(0, x - 20);
const base = { id: 1, x: 20, y: 30, dir: 0, width: 4, depth: 4, floor: 0 };

/** Its parts and their triangles, the rock's, the sum of every corner of them (to 10 m) and its dressing. */
function signature(e) {
    const sc = scenery(e, h);
    const parts = Object.entries(sc.parts)
        .map(([p, t]) => `${p}:${t.length / 9}`)
        .join(',');
    const sum = Object.values(sc.parts)
        .flat()
        .concat(sc.rock)
        .reduce((a, v) => a + v, 0);
    const d = dressing(e)
        .map(o => `${o.model}@${o.x.toFixed(2)},${o.y.toFixed(2)},${o.z.toFixed(2)}`)
        .join(' ');
    return `${parts} rock:${sc.rock.length / 9} sum:${Math.round(sum / 10) * 10} | ${d}`;
}

test('an entrance from before kinds is the cave it was, its arch as landscaper builds it', () => {
    const e = { ...base, x: 20, y: 30 };
    assert.deepEqual(options(e), { kind: 'cave', height: 2.9, closure: 'open', approach: 'level', rise: 0, dressing: [] });
    // (landscaper's the_roof_follows_the_hill_and_the_editor_agrees)
    assert.equal([under(e, 2, 0), top(e, 2, 0, h), top(e, 3.9, 0, h)].map(v => v.toFixed(4)).join(' '), '2.8969 3.5969 4.4853');
    assert.equal(Object.keys(scenery(e, h).parts).length, 0);
});

test("a cave's roof runs on to a steep hill behind and beside it and ends under it, as landscaper's", () => {
    // (landscaper's the_roofs_top_runs_on_to_a_steep_hill_and_ends_under_it: a hill rising 2 m a metre east of x = 20, the carve's
    // rock 4.5 m high round the mouth; the roof stood 2.4 m over the hill at its rock's back, the cut open behind it)
    const e = { ...base, x: 20, y: 30, width: 4, depth: 4, floor: 0 };
    const hill = (x, _y) => Math.max(2 * (x - 20), 4.5);
    const back = e.depth,
        out = e.depth + 1.2;
    for (const v of [0, 1.5, 2.3]) {
        assert.ok(Math.abs(top(e, out, v, hill) - (hill(20 + out, 0) - 0.08)) < 1e-3, `past the rock at v ${v}: under the hill`);
        assert.ok(top(e, back, v, hill) - hill(20 + back, 0) < 0.6, `at the rock's back at v ${v}: about the hill's height`);
    }
    for (const u of [1, 2, 3, 4]) assert.ok(top(e, u, 2.3 + 1.2, hill) <= hill(20 + u, 0) - 0.08 + 1e-3, `beside the rock at u ${u}`);
    // (the top's mesh goes out there, the rock's does not)
    const sc = scenery(e, hill),
        far = t => Math.max(...t.filter((_, k) => k % 3 === 0));
    assert.ok(Math.abs(far(sc.top) - (20 + out)) < 1e-3 && far(sc.rock) <= 20 + back + 1e-3);
});

test("a cave's roof past its rock stands over no ground it does not cover, as landscaper's", () => {
    // (landscaper's the_roofs_top_past_its_rock_stands_over_no_ground_it_does_not_cover: the hill 6.7 m high behind the cave and on
    // its left but ending short of its right back corner; the top's blend ran on over the low ground there, 0.9 m over it)
    const e = { ...base, x: 20, y: 30, width: 5, depth: 3.5, height: 4, floor: 0 };
    const hill = (x, y) => ((x >= 24.5 && y >= 26.5) || y > 33 ? 6.7 : 5.3);
    for (const u of [3, 3.5, 4, 4.5])
        for (const v of [-3.1, -3.4, -3.7])
            assert.ok(top(e, u, v, hill) <= hill(...entranceAt(e, u, v)) - 0.08 + 1e-3, `beside the rock at u ${u} v ${v}`);
    // (over a cut behind its back, the hill it ends on higher, it still covers the cut, as it would the hill)
    const cut = (x, y) => (x >= 23.5 && x < 24.3 && Math.abs(y - 30) < 3 ? 1 : hill(x, y));
    assert.ok(Math.abs(top(e, 4, 0, cut) - top(e, 4, 0, hill)) < 1e-3 && top(e, 4, 0, cut) > 5.5);
    const pins = [
        [3, -3.1],
        [4, -3.4],
        [4.5, 0],
        [2, 3.5],
        [1, 0],
    ];
    assert.equal(pins.map(([u, v]) => top(e, u, v, hill).toFixed(4)).join(' '), '5.2200 5.2200 6.6103 5.3133 6.5200');
});

test("each kind's shape and dressing are landscaper's", () => {
    assert.equal(
        signature({ ...base, kind: 'gate', width: 4.4, rise: 1.5 }),
        'face:228,lintel:20,pillars:60,steps:50 rock:314 sum:107230 | plc_l09@18.75,34.00,0.00 plc_l10@18.75,26.00,0.00',
    );
    assert.equal(
        signature({ ...base, kind: 'adit', width: 3 }),
        'timbers:60,rails:130 rock:270 sum:73180 | plc_rock03@17.00,33.10,-0.10 plc_rock01@17.90,32.70,0.00 plc_rock03@17.60,27.20,0.00',
    );
    assert.equal(signature({ ...base, kind: 'stairwell', width: 2.4, depth: 2.5, rise: 3 }), 'steps:100,walls:156 rock:160 sum:63180 | ');
    // (a stair as a new one is, its stock door taller than its roof: a stone head over it)
    assert.equal(signature({ ...base, kind: 'stairwell', width: 1.6, depth: 1.5, rise: 2.4 }), 'steps:80,walls:150 rock:116 sum:52370 | ');
    assert.equal(signature({ ...base, kind: 'choked', closure: 'vines' }), 'vines:76 rock:282 sum:57140 | ');
    // (a waterfall's rock lip, a sinkhole's rope inside its rim)
    assert.equal(signature({ ...base, kind: 'waterfall' }), ' rock:402 sum:64390 | ');
    assert.equal(
        signature({ ...base, kind: 'sinkhole', width: 3, depth: 1.5, rise: 4, dressing: ['rope'] }),
        ' rock:128 sum:19900 | px2_d03@18.50,31.45,0.00',
    );
});

test('a new entrance of each kind takes its options; a gate climbs steps, a stair goes down, a sinkhole is a pit', () => {
    const a = Area.create('ek', 6, 'flat', 0);
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) a.heights[j * a.nx + i] = Math.min(9, Math.max(0, j * 0.625 - 30));
    const N = Math.PI / 2;
    const gate = plan(a, { x: 25, y: 33 }, N, { kind: 'gate' }).entrance;
    assert.equal(gate.closure, 'double');
    assert.ok(gate.rise >= 0.9 && gate.rise <= 3, `${gate.rise}`);
    assert.deepEqual(
        partsOf(gate).map(([p]) => p),
        ['face', 'pillars', 'lintel', 'steps'],
    );
    const stair = plan(a, { x: 25, y: 15 }, N, { kind: 'stairwell' }).entrance;
    assert.deepEqual([stair.width, stair.height, stair.depth, stair.rise], [1.6, 1.8, 1.5, 2.4]);
    assert.ok(stair.floor < -2.2, `a stair down's floor ${stair.floor}`);
    const sink = plan(a, { x: 25, y: 15 }, N, { kind: 'sinkhole' }).entrance;
    assert.deepEqual([sink.width, sink.height, sink.depth], [2.5, 1.9, 1.5]);
    assert.ok(sink.floor <= -2.9 && sink.rise >= 3, `a sinkhole's floor ${sink.floor}, rise ${sink.rise}`);
    // (its pit and its mouth in one tile: the game can't route from a pit in one tile to a mouth in the next)
    const tileOf = u => [entranceAt(sink, u, 0)].map(([x, y]) => `${Math.floor(x / 10)},${Math.floor(y / 10)}`)[0];
    assert.equal(tileOf(-4.1), tileOf(sink.depth));
    // (a maw's floor and apron rock: a cave, not a lawn)
    const maw = { ...plan(a, { x: 30, y: 33 }, N, { kind: 'cave', size: 'maw' }).entrance, x: 30, y: 30, floor: 0 };
    const g = Area.create('ep', 6, 'flat', 0);
    carve(g, maw, 7);
    const paintAt = (u, v) => [entranceAt(maw, u, v)].map(([x, y]) => g.materials[Math.round(y / 0.625) * g.nx + Math.round(x / 0.625)])[0];
    assert.deepEqual([paintAt(0, 0), paintAt(-1.2, 0), paintAt(1, 4)], [7, 7, 7]);
    const crawl = plan(a, { x: 5, y: 33 }, N, { kind: 'cave', size: 'crawl' }).entrance;
    assert.deepEqual([crawl.width, crawl.height, crawl.depth], [1.4, 1.2, 3]);
    assert.doesNotThrow(() => checkEntrance(gate));
    assert.throws(() => checkEntrance({ ...gate, textures: { steps: 'Not a name' } }), /texture's name/);
});

test("a sinkhole's pit drops upright all round to a slope down to its mouth, a stair's ground stays under its treads", () => {
    const N = Math.PI / 2;
    const a = Area.create('es', 4, 'flat', 0);
    const sink = plan(a, { x: 20, y: 15 }, N, { kind: 'sinkhole' }).entrance;
    carve(a, sink, 1);
    const ground = (u, v) => a.heightAt(...entranceAt(sink, u, v)) - sink.floor;
    // (its wall a metre and more deep everywhere round its rim but at the cut its way down starts from, its floor at the mouth)
    for (let deg = -150; deg <= 150; deg += 30) {
        const t = (deg * Math.PI) / 180,
            r = sinkRadius(sink),
            rim = [Math.cos(t), Math.sin(t)].map(c => c * 0.75 * r);
        assert.ok(ground(-r + rim[0], rim[1]) < sink.rise - 0.5, `the pit at ${deg} degrees: ${ground(-r + rim[0], rim[1])}`);
    }
    assert.ok(Math.abs(ground(-1.2, 0)) < 0.05 && ground(-4.8, 0) > sink.rise - 1, `${ground(-1.2, 0)} ${ground(-4.8, 0)}`);
    // (each step between two samples down its middle walkable: under 0.75 m)
    for (let u = -5.4; u < -1.5; u += 0.625) assert.ok(Math.abs(ground(u + 0.625, 0) - ground(u, 0)) < 0.75, `at ${u}`);
    // (painted: its slope earth, walked; its walls, its mouth and a sample round its rim rock, but not where its way down
    // starts; the ground over its room and past the rim as it was)
    const c = Area.create('eu', 4, 'flat', 0);
    carve(c, sink, 1, 2);
    const paint = (u, v) => {
        const [x, y] = entranceAt(sink, u, v);
        return c.materials[c.nx * Math.round(y / 0.625) + Math.round(x / 0.625)];
    };
    const expect = { 2: [-4.2, 0, -3.5, 0, -2.5, 0, -1.8, 0], 1: [-1.75, 1.5, -1, 0, -1.75, 2], 0: [1.2, 0, 1, 2.6, -5.6, 0, -1.75, 3.2] };
    for (const [m, p] of Object.entries(expect))
        for (let k = 0; k < p.length; k += 2) assert.equal(paint(p[k], p[k + 1]), +m, `the paint at ${p[k]}, ${p[k + 1]}`);
    const b = Area.create('et', 4, 'flat', 0);
    const st = plan(b, { x: 20, y: 25 }, N, { kind: 'stairwell' }).entrance;
    carve(b, st, 1);
    const n = Math.round(st.rise / 0.3),
        start = -1.5 - n * 0.45;
    const g = (u, v) => b.heightAt(...entranceAt(st, u, v)) - st.floor;
    for (let k = 0; k < n; k++) {
        // (the ground under each tread's top, where it meets the tread before it too)
        const treadTop = st.rise - (k + 1) * (st.rise / n);
        for (const f of [0.02, 0.5, 0.98]) assert.ok(g(start + (k + f) * 0.45, 0) <= treadTop + 1e-3, `tread ${k} at ${f}`);
    }
    // (beside its head the ground slopes down with it, so the stair joins it in its tile: no drop over 0.75 m across there)
    const edge = st.width / 2 + 0.3 + 0.625;
    for (const u of [start + 0.3, start + 0.9]) assert.ok(g(u, edge + 0.6) - g(u, edge - 0.1) < 0.75, `beside the head at ${u}`);
});

test('a default sinkhole and stairwell leave a lane past one side and one end in their tile', () => {
    // (through the strips round one in the tile's middle, a crossing cost the game's in-tile search up to 19 times its limit)
    for (const kind of ['sinkhole', 'stairwell'])
        for (const [dir, p] of [
            [Math.PI / 2, { x: 15, y: 15 }],
            [0, { x: 13, y: 16 }],
            [-Math.PI / 2, { x: 17, y: 12 }],
            [Math.PI, { x: 14, y: 14 }],
        ]) {
            const a = Area.create('el', 3, 'flat', 0);
            const e = plan(a, p, dir, { kind }).entrance;
            carve(a, e, 1, 2);
            const t = [Math.floor(e.x / 10), Math.floor(e.y / 10)];
            // (the clear rows and columns of samples at each side of the tile: ground untouched and unpainted)
            const clear = (i, j) => a.heights[j * a.nx + i] === 0 && !a.materials[j * a.nx + i];
            const run = (n, ok) => {
                let k = 0;
                while (k <= n && ok(k)) k++;
                return k;
            };
            const i0 = t[0] * 16,
                j0 = t[1] * 16;
            const col = c => [...Array(17).keys()].every(j => clear(i0 + c, j0 + j)),
                row = r => [...Array(17).keys()].every(i => clear(i0 + i, j0 + r));
            const lanes = [run(16, k => col(k)), run(16, k => col(16 - k)), run(16, k => row(k)), run(16, k => row(16 - k))].map(
                k => (k - 1) * 0.625,
            );
            // (one along its way and one across it: x lanes are the columns' for an east or west one)
            const ew = Math.abs(Math.cos(e.dir)) > 0.5,
                side = Math.max(...(ew ? lanes.slice(2) : lanes.slice(0, 2))),
                end = Math.max(...(ew ? lanes.slice(0, 2) : lanes.slice(2)));
            // (a stair's untouched ground: the ground cut and sloped beside its walls still walks, 3.5 m and 3 m)
            // (a sinkhole's head 2.5 m off its tile's edge: no shallow strip of thin faces along the edge round it)
            const want = kind === 'sinkhole' ? [3, 2.5] : [2.5, 2.5];
            assert.ok(side >= want[0] && end >= want[1], `${kind} facing ${dir}: lanes ${lanes}`);
        }
});

test("the preview darkens a sinkhole's pit with depth, as the game does", () => {
    const a = Area.create('ed', 3, 'flat', 0);
    const e = plan(a, { x: 15, y: 15 }, Math.PI / 2, { kind: 'sinkhole' }).entrance;
    carve(a, e, 1, 2);
    const at = u => {
        const [x, y] = entranceAt(e, u, 0);
        return darkness([e], x, y, a.heightAt(x, y));
    };
    // (the slope down darker the deeper it goes; the ground past its start as it is)
    assert.ok(at(-6) === 1 && at(-4) > at(-3) && at(-3) > at(-2), `${[-6, -4, -3, -2].map(at)}`);
});

test("a stair's roof behind its shut door is not darkened as its room is (landscaper's roofed)", () => {
    const a = Area.create('ed', 3, 'flat', 0);
    const e = plan(a, { x: 15, y: 15 }, Math.PI / 2, { kind: 'stairwell' }).entrance;
    carve(a, e, 1, 2);
    const at = (u, o = e) => {
        const [x, y] = entranceAt(o, u, 0);
        return darkness([o], x, y, a.heightAt(x, y));
    };
    // (the map is read from above: over the room the ground is its floor; in front of the door the mouth is in shade)
    assert.ok(at(1) === 1 && at(-0.2) < 1, `${[at(1), at(-0.2)]}`);
    assert.ok(at(1, { ...e, closure: 'bars' }) < 1);
});

test("the view's water over a mouth is the sheet with soft sides, and none where nothing falls", () => {
    const e = { ...base, depth: 3.5, kind: 'waterfall' },
        ground = () => 0;
    const s = mouthStrips(e, ground, 80),
        n = s.v.length;
    assert.ok(n > 0);
    assert.deepEqual([s.pos.length, s.edge.length, s.uv.length], [3 * n, n, 2 * n]);
    // (two strips more than the sheet itself: the fringes, clear at their outer edge)
    assert.equal(n - curtain(e, ground).length / 3, 2 * 7 * 6);
    assert.equal(s.edge.filter(v => v === 1).length, 2 * 7 * 3);
    assert.deepEqual([Math.min(...s.v), Math.max(...s.v)], [0, 1]);
    assert.equal(mouthStrips({ ...e, closure: 'open' }, ground, 80).pos.length, 0);
});

test("a waterfall's water runs down the rock beside its mouth, not through it (landscaper's the same case)", () => {
    // A cave cut at the foot of a cliff as carve cuts it: its floor and the apron level, and the rock raised beside the mouth
    // standing out 1.5 m past its lip, as high as the hood, its front sloping down (`outcrop`).
    const e = { ...base, depth: 3.5, kind: 'waterfall' };
    const ground = (x, y) => {
        const [u, v] = local(e, x, y);
        if (Math.abs(v) <= 2 && u >= -1.5 && u <= 3.5) return 0;
        const rock = Math.abs(v) <= 3.4 && u >= -2.4 ? Math.max(0, 4.5 - 2.5 * Math.max(0, -0.75 - u)) : 0;
        return Math.max(Math.min(12, Math.max(0, 4 * (x - 20))), rock);
    };
    const c = curtain(e, ground);
    let over = 0;
    for (let k = 0; k < c.length; k += 3) {
        const [x, y, z] = [c[k], c[k + 1], c[k + 2]];
        if (z <= 0.3) continue;
        const [u, v] = local(e, x, y);
        assert.ok(z > ground(x, y) + 0.05, `water at u ${u.toFixed(2)} v ${v.toFixed(2)} z ${z.toFixed(2)} in the rock`);
        // (over the mouth itself it still falls where it did, in front of its lip)
        if (Math.abs(v) < 0.3 && z < 3) {
            over++;
            assert.ok(Math.abs(u + 1.2) < 0.3, `over the mouth at u ${u.toFixed(2)}`);
        }
    }
    assert.ok(over > 0);
});

test("a waterfall's water has no rags where a rock stands out beside it (landscaper's the same case)", () => {
    // A pillar 2.5 m proud of the lip, a metre wide, on one side of the mouth: the water swells round it, line by line.
    const e = { ...base, depth: 4, kind: 'waterfall' };
    const ground = (x, y) => {
        const [u, v] = local(e, x, y);
        return v >= 1.6 && v <= 2.6 && u > -3.7 ? 2 : Math.min(12, Math.max(0, 4 * u));
    };
    const c = curtain(e, ground),
        foot = new Map();
    for (let k = 0; k < c.length; k += 3) {
        const [u, v] = local(e, c[k], c[k + 1]),
            line = v.toFixed(2);
        if (!foot.has(line) || c[k + 2] < foot.get(line)[1]) foot.set(line, [u, c[k + 2]]);
    }
    const us = [...foot].sort((p, q) => p[0] - q[0]).map(([, [u]]) => u);
    assert.ok(us.length > 8 && us.some(u => u < -3), `the water stands before the pillar: ${us}`);
    for (let j = 1; j < us.length; j++) assert.ok(Math.abs(us[j] - us[j - 1]) < 0.3, `its foot steps: ${us}`);
    // (nor does the pillar's side, between two lines, come through)
    for (let k = 0; k < c.length; k += 9) {
        const [x, y, z] = [0, 1, 2].map(q => (c[k + q] + c[k + 3 + q] + c[k + 6 + q]) / 3);
        assert.ok(z < 0.3 || z > 1.6 || z > ground(x, y), `the pillar through the water at ${local(e, x, y)}, ${z}`);
    }
});
