// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The editor's sound choices (sounds.js): what is kept in this browser, and that sound off stops the preview and plays none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

/** A stand-in for the browser's audio element: what was played, paused and at what volume. */
class FakeAudio {
    static made = [];
    constructor(src) {
        this.src = src;
        this.paused = true;
        this.listeners = {};
        FakeAudio.made.push(this);
    }
    addEventListener(name, f) {
        this.listeners[name] = f;
    }
    play() {
        this.paused = false;
        return Promise.resolve();
    }
    pause() {
        this.paused = true;
    }
    removeAttribute(name) {
        if (name === 'src') this.src = '';
    }
    load() {}
}
globalThis.Audio = FakeAudio;

const { readPrefs, writePrefs, DEFAULTS, soundUrl, soundPrefs, setSoundPrefs, playPreview, stopPreview, playing, onSound } = await import(
    '../js/sounds.js'
);

test('the choices read back, with the defaults for what is missing or wrong', () => {
    assert.deepEqual(readPrefs(null), DEFAULTS);
    assert.deepEqual(readPrefs('not json'), DEFAULTS);
    assert.deepEqual(readPrefs('{"on":"yes","volume":7}'), { on: true, volume: 1 });
    assert.deepEqual(readPrefs(writePrefs({ on: false, volume: 0.25 })), { on: false, volume: 0.25 });
});

test("a preview's address names its table and row", () => {
    assert.equal(soundUrl('music', '37'), '/api/area-sound?list=music&row=37');
    assert.equal(soundUrl('ambient', 4), '/api/area-sound?list=ambient&row=4');
});

/** The engine's answer to /api/area-sound: a few bytes, or 404 for row 0 (a row that names no sound). */
const sounds = () =>
    engine.routes.set('GET /api/area-sound', u =>
        u.searchParams.get('row') === '0'
            ? [{ error: 'ambientmusic.2da row 0 names no sound' }, 404]
            : new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } }),
    );

test('one preview at a time; sound off stops it and plays none; the choice is kept', async () => {
    sounds();
    let told = 0;
    const unhear = onSound(() => told++);
    setSoundPrefs({ on: true, volume: 0.5 });
    assert.equal(await playPreview('a', soundUrl('music', 1)), true);
    const first = FakeAudio.made.at(-1);
    assert.match(first.src, /^blob:/);
    assert.equal(first.loop, true);
    assert.equal(first.volume, 0.5);
    assert.equal(first.paused, false);
    await playPreview('b', soundUrl('ambient', 2));
    assert.equal(first.paused, true, 'the first stops when the second starts');
    assert.equal(playing(), 'b');
    setSoundPrefs({ volume: 0.2 });
    assert.equal(FakeAudio.made.at(-1).volume, 0.2, 'the volume changes what plays');
    setSoundPrefs({ on: false });
    assert.equal(playing(), null);
    assert.equal(FakeAudio.made.at(-1).paused, true);
    const n = FakeAudio.made.length;
    assert.equal(await playPreview('c', soundUrl('music', 3)), false);
    assert.equal(FakeAudio.made.length, n, 'nothing plays with sound off');
    assert.deepEqual(readPrefs(localStorage.getItem('landscaper.sound')), { on: false, volume: 0.2 });
    assert.deepEqual(soundPrefs(), { on: false, volume: 0.2 });
    assert.ok(told >= 4);
    setSoundPrefs({ on: true });
    unhear();
});

test('a stop while the sound is still on its way plays nothing', async () => {
    sounds();
    const n = FakeAudio.made.length;
    const p = playPreview('e', soundUrl('music', 5));
    assert.equal(playing(), 'e', 'it shows as playing while it loads');
    stopPreview();
    assert.equal(await p, false);
    assert.equal(FakeAudio.made.length, n);
});

test("a row with no sound stops and says the engine's why", async () => {
    sounds();
    let why = null;
    assert.equal(await playPreview('d', soundUrl('music', 0), w => (why = w)), false);
    assert.equal(playing(), null);
    assert.match(why, /names no sound/);
});
