// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Saving a file the engine made (an area file, a package) on this computer. In the desktop app, the app shows the system's
// Save dialog and writes the file where the person chose (`POST /api/app/save?name=`, the file as the body: its path, or 204
// when cancelled), so the page can say where it went, and Show folder opens that folder (`POST /api/app/open` `saved`). In a
// browser, and in an app from before the Save dialog (its engine answers `GET /api/app/save` with 404), the browser's own
// download: it goes where the browser puts downloads, which the page can't know.

import { api, failure } from './api.js';
import { IN_APP } from './desktop.js';
import { openInApp } from './help.js';
import { download } from './web.js';

// Whether the app shows the Save dialog (null: not asked yet). Asked before the first file, as an older app's engine would not
// read the body; an engine that didn't answer is asked again next time.
let dialog = null;
async function hasDialog() {
    if (dialog === null) {
        const res = await api('/api/app/save', { cache: 'no-store', own: true });
        if (!res.ok && res.status !== 404) return false;
        dialog = res.ok;
    }
    return dialog;
}

/**
 * Saves `bytes` (a Blob, or bytes of `type`) as `name` on this computer. Resolves to `{ file, folder, path }` when the app wrote
 * it (`file` is the name it was written under, which the person may have changed), `{ file: name }` when the browser downloads
 * it, or null when the person cancelled the Save dialog. Rejects with why the app couldn't write it. `app`: whether the page
 * runs in the app.
 */
export async function saveToComputer(name, bytes, type = 'application/octet-stream', app = IN_APP, requireWritable = () => {}) {
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type });
    if (app && (await hasDialog())) {
        requireWritable();
        const res = await api(`/api/app/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob, own: true });
        if (res.status === 204) return null;
        if (!res.ok) throw new Error(await failure(res));
        return res.json();
    }
    requireWritable();
    download(name, blob);
    return { file: name };
}

/** Where `saved` (saveToComputer's answer) went, to say: the file's name, and its folder when the app wrote it. */
export const savedWhere = saved => (saved.folder ? `${saved.file} in ${saved.folder}` : saved.file);

/**
 * `button` (a new one when not given) as Show folder for `saved` (saveToComputer's answer): it opens the folder the app wrote the
 * file to, and is hidden when the browser saved it.
 */
export function offerFolder(saved, button = document.createElement('button')) {
    button.type = 'button';
    button.textContent = 'Show folder';
    button.title = saved?.folder ?? '';
    button.hidden = !saved?.folder;
    button.onclick = () => openInApp({ what: 'saved', name: 'the folder' });
    return button;
}

/** Forgets whether the app shows the Save dialog, for the tests. */
export function forgetDialog() {
    dialog = null;
}
