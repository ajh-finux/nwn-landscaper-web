// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// review_area makes its checks and its pictures at the same time, and answers with the checks when there are no pictures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../modules.js';

const { Area } = await import('../../js/area.js');
const { callTool } = await import('../tools.js');

/** A context whose path check waits until the pictures were asked for (and gives up after 2 s), with `shots` for the browser. */
function reviewing(shots) {
    let asked;
    const pictures = new Promise(r => (asked = r));
    const seen = { together: false };
    const engine = {
        base: 'http://x',
        get: async () => ({ status: 200, body: { originals: [] } }),
        async check() {
            seen.together = await Promise.race([pictures.then(() => true), new Promise(r => setTimeout(r, 2000, false).unref())]);
            return { status: 200, body: { routes: { ok: 1, total: 1 } } };
        },
        gameCheck: async () => ({ status: 200, body: { findings: [], skipped: [] } }),
    };
    const area = new Area('meadow', 4);
    const looker = {
        shots(...args) {
            asked();
            return shots(...args);
        },
    };
    const lib = { textures: async () => [], model: async () => null };
    return { seen, ctx: { engine, lib, looker, originals: null, p: { area, share: { seq: 1, pid: 'p' } } } };
}
const review = async ctx => {
    const r = await callTool(ctx, 'review_area', {});
    return { body: JSON.parse(r.content[0].text), images: r.content.filter(c => c.type === 'image').length };
};

test('the pictures are asked for while the path check still runs', async () => {
    const { seen, ctx } = reviewing(async (_, __, shots) => ({ complete: true, undrawn: [], pictures: shots.map(() => Buffer.from('p')) }));
    const { body, images } = await review(ctx);
    assert.equal(body.error, undefined);
    assert.ok(seen.together, 'the path check ended before the pictures began');
    assert.equal(images, body.pictures.length);
});

test('no browser: the checks still answer, saying why there are no pictures', async () => {
    const { ctx } = reviewing(async () => {
        throw new Error('no browser to draw with');
    });
    const { body, images } = await review(ctx);
    assert.match(body.note, /no pictures: no browser/);
    assert.equal(body.paths.all_joined, true);
    assert.equal(images, 0);
});
