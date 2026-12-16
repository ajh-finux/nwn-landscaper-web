// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The editor's sound: whether it plays any, how loud, and the one preview playing (an area's music or ambient sound, from Area
// settings). The engine gives a row of the game's music or ambient sound table as the browser plays it (/api/area-sound).

import { store } from './dom.js';
import { api, failure } from './api.js';

const KEY = 'landscaper.sound';

/** What a builder chose: sound on or off, and the volume (0 to 1). On, at 0.6, until they choose. */
export const DEFAULTS = Object.freeze({ on: true, volume: 0.6 });

/** The choices kept in this browser (`text`, as written by writePrefs), the defaults for whatever is missing or wrong. */
export function readPrefs(text) {
    let p = null;
    try {
        p = JSON.parse(text ?? 'null');
    } catch {
        /* the defaults */
    }
    const volume = Number(p?.volume);
    return {
        on: typeof p?.on === 'boolean' ? p.on : DEFAULTS.on,
        volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : DEFAULTS.volume,
    };
}

export const writePrefs = p => JSON.stringify({ on: !!p.on, volume: p.volume });

/** The address of a preview: row `row` of the `list` ("music" or "ambient") table. */
export const soundUrl = (list, row) => `/api/area-sound?list=${encodeURIComponent(list)}&row=${Number(row)}`;

let prefs = readPrefs(store.get(KEY));
/** The preview playing: `{ key, audio }`, or null. */
let now = null;
const listeners = new Set();
const tell = () => {
    for (const f of listeners) f();
};

export const soundPrefs = () => ({ ...prefs });

/** Changes the choices (`{ on?, volume? }`) and keeps them; off stops what plays. */
export function setSoundPrefs(change) {
    prefs = readPrefs(writePrefs({ ...prefs, ...change }));
    store.set(KEY, writePrefs(prefs));
    if (!prefs.on) stopPreview();
    else if (now?.audio) now.audio.volume = prefs.volume;
    tell();
}

/** Calls `f()` whenever the choices or the preview playing change; returns what stops that. */
export function onSound(f) {
    listeners.add(f);
    return () => listeners.delete(f);
}

/** The key of the preview playing, or null. */
export const playing = () => now?.key ?? null;

/**
 * Plays `url` (an engine route) on a loop as the preview `key`, stopping any other; nothing with sound off. Fetched through
 * api(), as the engine answers its routes only with the editor's header. `onError(message)` when it can't.
 */
export async function playPreview(key, url, onError) {
    stopPreview();
    if (!prefs.on) return false;
    const mine = { key, audio: null, url: null, ctrl: new AbortController() };
    now = mine;
    tell();
    const failed = why => {
        if (now === mine) {
            stopPreview();
            onError?.(why);
        }
        return false;
    };
    let blob;
    try {
        const res = await api(url, { signal: mine.ctrl.signal });
        if (!res.ok) return failed(await failure(res));
        blob = await res.blob();
    } catch (e) {
        return failed(e?.message ?? String(e));
    }
    if (now !== mine) return false;
    mine.url = URL.createObjectURL(blob);
    const audio = new Audio(mine.url);
    mine.audio = audio;
    audio.loop = true;
    audio.volume = prefs.volume;
    audio.addEventListener('error', () => failed('the browser cannot play this sound'));
    audio.play().catch(e => {
        // (a pause before it began playing rejects too: that is a stop, not a failure)
        if (e?.name !== 'AbortError') failed(e?.message ?? String(e));
    });
    return true;
}

export function stopPreview() {
    if (!now) return;
    const { audio, url, ctrl } = now;
    now = null;
    ctrl.abort();
    if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
    }
    if (url) URL.revokeObjectURL(url);
    tell();
}

/** The preview's audio element, for the browser checks; null when none plays. */
export const previewAudio = () => now?.audio ?? null;
