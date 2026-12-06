// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// tests/browser.js's fetch() is a fake engine: loaded beside tests/browser/driver.js, the driver never reaches its real engine
// and the editor seems never to start. Either order fails at once, saying so. (Each order in a Node of its own.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';

const browser = new URL('./browser.js', import.meta.url).href,
    driver = new URL('./browser/driver.js', import.meta.url).href;
const load = (...urls) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', urls.map(u => `await import(${JSON.stringify(u)});`).join('')], {
        encoding: 'utf8',
    });

test('the driver alone, and browser.js alone, load', () => {
    for (const u of [driver, browser]) {
        const r = load(u);
        assert.equal(r.status, 0, r.stderr);
    }
});

test('the driver after browser.js fails, naming it', () => {
    const r = load(browser, driver);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /tests\/browser\.js is loaded, and its fetch\(\) is the node tests' fake engine/);
});

test('browser.js after the driver fails, naming it', () => {
    const r = load(driver, browser);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /must not load it/);
});

/** An 8-bit RGB PNG `w` by `h` of `px(x, y)` ([r, g, b]), each row with filter `f`(y). */
const png = (w, h, px, f = () => 0) => {
    const rows = [];
    let prev = Buffer.alloc(w * 3);
    for (let y = 0; y < h; y++) {
        const cur = Buffer.alloc(w * 3);
        for (let x = 0; x < w; x++) cur.set(px(x, y), x * 3);
        const k = f(y),
            out = Buffer.alloc(w * 3);
        for (let i = 0; i < w * 3; i++) {
            const a = i >= 3 ? cur[i - 3] : 0,
                b = prev[i],
                c = i >= 3 ? prev[i - 3] : 0,
                p = a + b - c,
                pa = Math.abs(p - a),
                pb = Math.abs(p - b),
                pc = Math.abs(p - c);
            const pred = k === 1 ? a : k === 2 ? b : k === 3 ? (a + b) >> 1 : k === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
            out[i] = (cur[i] - pred) & 255;
        }
        rows.push(Buffer.from([k]), out);
        prev = cur;
    }
    const chunk = (type, body) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(body.length);
        return Buffer.concat([len, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(Buffer.concat(rows))),
        chunk('IEND', Buffer.alloc(0)),
    ]);
};

test("a capture of a view that drew nothing is told from a drawn one, whatever each row's PNG filter", async () => {
    const { blankness } = await import(driver);
    const back = [29, 34, 40];
    // A white page with a dark panel over its left fifth, as a view whose WebGL failed is captured.
    const blank = x => (x < 8 ? [40, 44, 52] : [255, 255, 255]);
    // A drawn view: ground whose colour changes every pixel, on the backdrop over its top two thirds (beyond the area).
    const drawn = (x, y) => (y < 20 ? [30, 34, 41] : [(x * 7 + y * 3) & 255, (x * 5 + y * 11) & 255, (x * y) & 255]);
    for (const f of [() => 0, y => y % 5]) {
        assert.ok(blankness(png(40, 30, blank, f), back).other > 0.5);
        const d = blankness(png(40, 30, drawn, f), back);
        assert.ok(d.other < 0.1 && d.backdrop > 0.6 && d.backdrop < 0.97, JSON.stringify(d));
        assert.equal(
            blankness(
                png(40, 30, () => back, f),
                back,
            ).backdrop,
            1,
        );
    }
});

/** An Editor over a page that does nothing, its view checks `fails` (each 'lost' a view failure with the context lost,
 *  'blank' one with it alive, an Error another failure, false none). */
const editor = async fails => {
    const { Editor } = await import(driver);
    const ed = new Editor({ on() {}, goto: async () => {}, url: () => 'http://x/?debug' }, 'http://x', null, async () => {});
    ed.recovered = 0;
    ed.recover = async () => {
        ed.recovered++;
    };
    ed.waitFor = async () => true;
    ed.settle = async () => {};
    let lost = false;
    ed.contextLost = async () => lost;
    ed.capture = async path => {
        const f = fails.shift();
        lost = f === 'lost';
        if (f === 'lost') throw Object.assign(new Error("the view isn't drawing: the view's WebGL context was lost"), { view: true });
        if (f === 'blank') throw Object.assign(new Error(`the view drew nothing: ${path} is mostly its backdrop`), { view: true });
        if (f) throw f;
        return path;
    };
    ed.drawing = ed.capture;
    return ed;
};

test('a lost view is loaded again and taken once more; a second loss, a blank view with its context alive, and other failures fail', async t => {
    t.mock.method(console, 'error', () => {});
    let ed = await editor(['lost', false]);
    assert.equal(await ed.screenshot('a.png', { view: true }), 'a.png');
    assert.equal(ed.recovered, 1, 'loaded again once');
    ed = await editor(['lost', 'lost']);
    await assert.rejects(ed.screenshot('b.png', { view: true }), /WebGL context was lost/);
    assert.equal(ed.recovered, 1, 'not a third time');
    ed = await editor(['blank', false]);
    await assert.rejects(ed.screenshot('c.png', { view: true }), /drew nothing/);
    assert.equal(ed.recovered, 0, 'a blank view with its context alive is a bug, not tried again');
    ed = await editor([new Error('no such element')]);
    await assert.rejects(ed.screenshot('d.png'), /no such element/);
    assert.equal(ed.recovered, 0, 'another failure is not tried again');
    // Opening the page: once more when its context was lost, then fails; a shader that doesn't compile fails at once.
    ed = await editor(['lost', false]);
    await ed.load();
    ed = await editor(['lost', 'lost']);
    await assert.rejects(ed.load(), /WebGL context was lost/);
    ed = await editor([Object.assign(new Error("the view isn't drawing: a shader didn't compile"), { view: true }), false]);
    await assert.rejects(ed.load(), /a shader didn't compile/);
});

test('after a lost view loaded the page again, undo and redo fail saying their history went with it', async t => {
    t.mock.method(console, 'error', () => {});
    const ed = await editor(['lost', false]);
    ed.eval = async () => {};
    ed.page.keyboard = { press: async () => {} };
    await ed.press('Control+z');
    await ed.screenshot('e.png', { view: true });
    for (const go of [() => ed.press('Control+z'), () => ed.press('Control+y'), () => ed.apply({ type: 'undo' })])
        await assert.rejects(go(), /needs the undo history, but the page was loaded again after its view was lost \(taking e\.png\)/);
    await ed.press('Escape');
});
