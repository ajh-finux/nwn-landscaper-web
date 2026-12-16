// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Area settings' music and ambient sound previews against a real engine with the game: Play beside a choice plays it (its
// time runs on, no error), a second stops the first, closing the dialog stops it, a row with no sound says so, and Show's
// Sound, unticked (kept after a reload), turns the buttons off. Needs the game (README.md here). Run:
// node tests/browser/sound-preview.js [OUT]. Exit 1 on a failure.

import { strict as assert } from 'node:assert';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openEditor } from './driver.js';

const out = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'out'));
const ed = await openEditor({ width: 1600, height: 1000 });

const sel = p => `#settingsBody select[data-path="${p}"]`;
const play = p => `#settingsBody button.soundplay[data-path="${p}"]`;
/** The preview playing: its time, whether it is paused, its error, and its source. */
const heard = () =>
    ed.eval(async () => {
        const a = (await import('/js/sounds.js')).previewAudio();
        return a && { t: a.currentTime, paused: a.paused, error: a.error?.code ?? null, src: a.src, duration: a.duration };
    });
/** Waits until the preview has played `seconds` of its sound. */
const playsOn = async (what, seconds = 1) => {
    const t0 = Date.now();
    await ed.waitFor(
        async s => {
            const a = (await import('/js/sounds.js')).previewAudio();
            return a && !a.paused && !a.error && a.currentTime >= s;
        },
        { arg: seconds, timeout: 30000, what: `${what} to play ${seconds} s` },
    );
    return { ...(await heard()), waited: Date.now() - t0 };
};
const openSettings = async () => {
    await ed.clickElement('#menuArea .menu-btn');
    await ed.clickElement('#btnSettings');
    await ed.waitFor(() => document.getElementById('settingsDialog').open, { what: 'Area settings' });
};
const shotOf = async (selector, file) => {
    const r = await ed.eval(s => {
        const b = document.querySelector(s).getBoundingClientRect();
        return { x: b.x, y: b.y, width: b.width, height: b.height };
    }, selector);
    await ed.screenshot(join(out, file), { clip: r });
};
const pick = (p, row) =>
    ed.eval(
        ([s, v]) => {
            const e = document.querySelector(s);
            e.value = String(v);
            e.dispatchEvent(new Event('change'));
        },
        [sel(p), row],
    );

try {
    await ed.newArea('sounds', { tiles: 4 });
    await openSettings();
    // (the dialog scrolled down to its Music and sound)
    await ed.eval(() => document.querySelector('#settingsBody select[data-path="music.day"]').scrollIntoView({ block: 'center' }));

    // Day music: Rural Day 1 (row 1), an MP3 behind the game's header.
    await pick('music.day', 1);
    await ed.clickElement(play('music.day'));
    const music = await playsOn('the day music');
    console.log('day music', music);
    assert.equal(await ed.eval(s => document.querySelector(s).textContent, play('music.day')), '■ Stop');
    await shotOf('#settingsDialog', 'sound-settings-playing.png');

    // Night ambient sound: row 1, an IMA ADPCM WAVE the engine gives as PCM. The music stops.
    await pick('ambient.night', 1);
    await ed.clickElement(play('ambient.night'));
    const ambient = await playsOn('the night ambient sound');
    console.log('night ambient', ambient);
    assert.notEqual(ambient.src, music.src);
    assert.equal(await ed.eval(s => document.querySelector(s).textContent, play('music.day')), '▶ Play', 'one preview at a time');

    // A new choice while it plays: the new one plays.
    await pick('ambient.night', 2);
    const second = await playsOn('the second ambient sound', 0.5);
    assert.notEqual(second.src, ambient.src);

    // Stop.
    await ed.clickElement(play('ambient.night'));
    assert.equal(await heard(), null, 'Stop stops it');

    // A row with no sound: nothing plays, and the status line says why.
    await pick('music.battle', 0);
    await ed.clickElement(play('music.battle'));
    await ed.waitFor(() => /can't be previewed/.test(document.getElementById('statusMsg').textContent), { what: 'the reason' });
    console.log('row 0:', await ed.eval(() => document.getElementById('statusMsg').textContent));
    assert.equal(await heard(), null);

    // Closing the dialog stops the preview.
    await pick('music.night', 3);
    await ed.clickElement(play('music.night'));
    await playsOn('the night music', 0.5);
    await ed.eval(() => document.querySelector('#settingsDialog button[value="cancel"]').click());
    await ed.waitFor(() => !document.getElementById('settingsDialog').open, { what: 'the dialog to close' });
    // (the dialog's close event comes a moment after it closes)
    await ed.waitFor(async () => !(await import('/js/sounds.js')).previewAudio(), { what: 'closing the dialog to stop it', timeout: 5000 });

    // Show's Sound: off, kept after a reload; the buttons are off with it.
    await ed.clickElement('#btnShow');
    await shotOf('#menuShow .menu-list', 'sound-show-menu-on.png');
    const fits = await ed.eval(() => document.getElementById('soundOn').getBoundingClientRect().bottom <= innerHeight);
    assert.ok(fits, 'Sound is on screen in Show');
    await ed.clickElement('#soundOn');
    assert.equal(await ed.eval(() => document.getElementById('soundVolume').disabled), true);
    await shotOf('#menuShow .menu-list', 'sound-show-menu-off.png');
    await ed.reload();
    assert.equal(await ed.eval(() => document.getElementById('soundOn').checked), false, 'off is kept');
    await openSettings();
    assert.equal(await ed.eval(s => document.querySelector(s).disabled, play('music.day')), true, 'Play is off with sound off');
    await ed.eval(() => document.querySelector('#settingsBody select[data-path="music.day"]').scrollIntoView({ block: 'center' }));
    await shotOf('#settingsDialog', 'sound-settings-muted.png');
    await ed.eval(() => document.querySelector('#settingsDialog button[value="cancel"]').click());
    // (row 0's 404 is the engine saying it has no sound there; nothing else may fail)
    const errors = ed.errors.filter(e => !/http 404: .*area-sound\?list=music&row=0/.test(e));
    assert.deepEqual(errors, [], JSON.stringify(errors));
    console.log('sound-preview: ok; screenshots in', out);
} catch (err) {
    await ed.screenshot(join(out, 'sound-failed.png')).catch(() => {});
    console.error(err);
    process.exitCode = 1;
} finally {
    await ed.close();
}
