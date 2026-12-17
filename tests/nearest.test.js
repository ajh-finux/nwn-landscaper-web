// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// nearest.js measures each segment only from the ground it can be nearest to: sides.js stripReach and roads.js pathReach must
// find what measuring every segment over the whole box round it found (kept here as it was), to the bit, whichever way the
// line turns; and sides.js outlineInside what trying every segment for every row found.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { stripReach, linePath, outlineInside } = await import('../js/sides.js');
const { pathReach } = await import('../js/roads.js');
const S = 0.625;

/** stripReach as it was before 0.21.1: every segment over the whole box round it. */
function boxReach(frame, path, reach, ends = false) {
    const { x0, y0, nx, ny } = frame,
        r2 = reach * reach,
        best = new Map(),
        last = path.length - 2;
    let s0 = 0;
    for (let k = 0; k <= last; k++) {
        const a = path[k],
            b = path[k + 1];
        const dx = b.x - a.x,
            dy = b.y - a.y,
            len = dx * dx + dy * dy,
            l = Math.sqrt(len);
        const i0 = Math.max(0, Math.ceil((Math.min(a.x, b.x) - reach - x0) / S)),
            i1 = Math.min(nx - 1, Math.floor((Math.max(a.x, b.x) + reach - x0) / S));
        const j0 = Math.max(0, Math.ceil((Math.min(a.y, b.y) - reach - y0) / S)),
            j1 = Math.min(ny - 1, Math.floor((Math.max(a.y, b.y) + reach - y0) / S));
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const x = x0 + i * S,
                    y = y0 + j * S;
                const raw = len > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / len : 0;
                const t = Math.min(1, Math.max(0, raw));
                const ex = x - a.x - t * dx,
                    ey = y - a.y - t * dy,
                    d2 = ex * ex + ey * ey;
                if (d2 > r2) continue;
                const key = j * nx + i,
                    was = best.get(key);
                if (was && was.d2 <= d2) continue;
                const cross = dx * (y - a.y) - dy * (x - a.x),
                    end = k === 0 && raw < 0 ? -1 : k === last && raw > 1 ? 1 : 0;
                best.set(key, { d2, end, sign: Math.abs(cross) < 1e-9 * (l || 1) ? 0 : Math.sign(cross), s: s0 + t * l });
            }
        s0 += l;
    }
    return new Map(
        [...best]
            .filter(e => ends || !e[1].end)
            .sort((p, q) => p[0] - q[0])
            .map(([key, v]) => [key, { d: Math.sqrt(v.d2), sign: v.sign, s: v.s, end: v.end }]),
    );
}

/** outlineInside's rows as they were before 0.21.1: every segment tried for every row. */
function rowsInside(frame, path) {
    const { x0, y0, nx, ny } = frame,
        out = new Set();
    const ys = path.map(p => p.y);
    const jlo = Math.max(0, Math.ceil((Math.min(...ys) - y0) / S)),
        jhi = Math.min(ny - 1, Math.floor((Math.max(...ys) - y0) / S));
    for (let j = jlo; j <= jhi; j++) {
        const y = y0 + j * S,
            xs = [];
        for (let k = 0; k + 1 < path.length; k++) {
            const a = path[k],
                b = path[k + 1];
            if (a.y <= y === b.y <= y) continue;
            xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
        }
        xs.sort((p, q) => p - q);
        for (let n = 0; n + 1 < xs.length; n += 2) {
            const i0 = Math.max(0, Math.ceil((xs[n] - x0) / S)),
                i1 = Math.min(nx - 1, Math.floor((xs[n + 1] - x0) / S));
            for (let i = i0; i <= i1; i++) out.add(j * nx + i);
        }
    }
    return out;
}

/** A seeded random number in [0, 1). */
function random(seed) {
    let x = seed >>> 0 || 1;
    return () => {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        return (x >>> 0) / 2 ** 32;
    };
}

const same = (frame, path, reach, ends, what) => {
    const want = boxReach(frame, path, reach, ends),
        got = stripReach(frame, path, reach, ends);
    assert.equal(got.size, want.size, `${what}: how many samples`);
    for (const [k, v] of want) assert.deepEqual(got.get(k), v, `${what}: sample ${k}`);
    assert.deepEqual([...got.keys()], [...want.keys()], `${what}: in order`);
    // (pathReach: every side and end, over a frame starting at minus its origin)
    if (frame.x0 !== frame.y0) return;
    const all = ends ? want : boxReach(frame, path, reach, true),
        p = pathReach(frame, path, reach, -frame.x0);
    assert.deepEqual(
        p,
        { keys: [...all.keys()], d: [...all.values()].map(v => v.d), s: [...all.values()].map(v => v.s) },
        `${what}: pathReach`,
    );
};

test('the strip is what measuring every segment everywhere found: curves, corners, repeated points, loops', () => {
    const rnd = random(7);
    for (let n = 0; n < 40; n++) {
        // (some over a band's frame, which pathReach reads too)
        const frame = { x0: -10, y0: n % 4 ? -5 : -10, nx: 80, ny: 64 };
        const m = 2 + Math.floor(rnd() * 5),
            anchors = Array.from({ length: m }, () => ({ x: rnd() * 60 - 10, y: rnd() * 50 - 5 }));
        // (some lines through the anchors, some straight between them with their corners, some with a point twice)
        const closed = n % 5 === 4 && m >= 3,
            path = n % 3 === 1 ? anchors.map(p => ({ ...p })) : linePath(anchors, closed);
        if (n % 7 === 3) path.splice(1, 0, { ...path[1] });
        const reach = 0.5 + rnd() * 15;
        same(frame, path, reach, n % 2 === 0, `line ${n}`);
    }
});

test('a hairpin and a line back on itself', () => {
    const frame = { x0: 0, y0: 0, nx: 64, ny: 64 };
    same(
        frame,
        [
            { x: 5, y: 20 },
            { x: 30, y: 20 },
            { x: 5, y: 20.3 },
        ],
        12,
        true,
        'hairpin',
    );
    same(
        frame,
        [
            { x: 5, y: 20 },
            { x: 30, y: 20 },
            { x: 10, y: 20 },
        ],
        12,
        true,
        'back on itself',
    );
    same(
        frame,
        [
            { x: 20, y: 20 },
            { x: 20, y: 20 },
        ],
        6,
        true,
        'a point',
    );
    same(
        frame,
        [
            { x: 0, y: 0 },
            { x: 39.375, y: 39.375 },
        ],
        3,
        false,
        'along the samples',
    );
});

test("an outline's inside is what trying every segment for every row found", () => {
    const frame = { x0: -10, y0: -5, nx: 80, ny: 64 },
        rnd = random(11);
    for (let n = 0; n < 40; n++) {
        const m = 3 + Math.floor(rnd() * 5),
            path = linePath(
                Array.from({ length: m }, () => ({ x: rnd() * 50 - 5, y: Math.round(rnd() * 64) * (n % 2 ? S : 0.5) - 5 })),
                true,
            );
        assert.deepEqual(new Set(outlineInside(frame, path).keys()), rowsInside(frame, path), `outline ${n}`);
    }
});
