// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File's Save area file and Open area file…: one area as a file (`<name>.lsarea`) to carry from the Landscaper on your computer to
// the Forge, or back. The engine makes and reads it (`/api/area-file`): the area with the textures it paints with, the imports
// it names and your own blueprints and scripts it uses. Its sentences on what didn't come along are shown after the open.
// (The browser page keeps its own Download area / Open area from a file: webdemo.js.)

import { api, failure, json } from './api.js';
import { ask } from './ask.js';
import { $, say } from './dom.js';
import { showError } from './report.js';
import { flushSave, loadArea } from './save.js';
import { offerFolder, saveToComputer, savedWhere } from './savefile.js';
import { web } from './web.js';

/** The file's extension. */
export const EXT = 'lsarea';

function requireLocal(ctx, area) {
    if (ctx.readOnly?.() || ctx.area() !== area) throw new Error('Area file operations require the same writable local area');
}

/** Saves the area open as a file on this computer. */
async function saveFile(ctx) {
    const a = ctx.area();
    if (!a) return;
    offerFolder(null, $('statusFolder'));
    requireLocal(ctx, a);
    await flushSave();
    requireLocal(ctx, a);
    const res = await api(`/api/area-file?name=${encodeURIComponent(a.name)}`);
    if (!res.ok) {
        showError(await failure(res), "Couldn't save the area file");
        return;
    }
    let saved;
    try {
        const blob = await res.blob();
        requireLocal(ctx, a);
        saved = await saveToComputer(`${a.name}.${EXT}`, blob, 'application/zip', undefined, () => requireLocal(ctx, a));
    } catch (err) {
        showError(err.message, "Couldn't save the area file");
        return;
    }
    if (!saved) {
        say('Not saved.');
        return;
    }
    say(`Saved ${savedWhere(saved)}. Open it on the Forge, or on another Landscaper, with File ▸ Open area file.`);
    offerFolder(saved, $('statusFolder'));
}

/** Sends `file`'s `bytes` to the engine, which opens it as area `as` (its own name when empty); resolves to the Response. */
const send = (bytes, as, replace) => {
    const query = new URLSearchParams();
    if (as) query.set('as', as);
    if (replace) query.set('replace', '1');
    return api(`/api/area-file${query.size ? `?${query}` : ''}`, { method: 'POST', body: bytes });
};

/** Opens `file` (an area file, or the plain JSON of an area), asking what to do when the name is taken. */
async function openFile(ctx, file) {
    const original = ctx.area();
    requireLocal(ctx, original);
    const bytes = await file.arrayBuffer();
    let as = '';
    let replace = false;
    for (;;) {
        requireLocal(ctx, original);
        const res = await send(bytes, as, replace);
        if (res.ok) {
            const done = await json(res);
            requireLocal(ctx, original);
            const opened = await loadArea(done.name);
            requireLocal(ctx, original);
            ctx.setArea(opened);
            if (done.notes?.length) await ask({ title: `Opened ${done.name}`, text: done.notes.join('\n\n') });
            else say(`Opened ${done.name} from ${file.name}.`);
            return;
        }
        const body = await json(res.clone());
        if (res.status !== 409 || !body.exists) {
            showError(await failure(res), "Couldn't open the file");
            return;
        }
        const name = await ask({
            title: 'That name is taken',
            text: `You already have an area called ${body.exists}. Open the file as another area, or replace yours with it.`,
            ok: 'Open as…',
            cancel: 'Replace mine…',
            input: { label: 'Name', value: body.free ?? '' },
        });
        if (name === null) return;
        if (name === false) {
            const yes = await ask({
                title: `Replace ${body.exists}?`,
                text: `${body.exists} becomes the area in ${file.name}. A copy of yours is kept aside.`,
                ok: 'Replace',
                danger: true,
            });
            if (!yes) return;
            as = body.exists;
            replace = true;
        } else {
            as = name;
            replace = false;
        }
    }
}

/** Wires the two items. `ctx`: area(), setArea(a). */
export function initAreaFile(ctx) {
    // (The browser page's engine has its own pair, which also keeps the page's copy in step: webdemo.js.)
    if (web.on) return;
    for (const id of ['btnSaveFile', 'btnOpenAreaFile']) $(id).hidden = false;
    $('sepAreaFile').hidden = false;
    $('btnSaveFile').onclick = () => saveFile(ctx).catch(e => showError(e.message, "Couldn't save the area file"));
    $('btnOpenAreaFile').onclick = () => {
        if (!ctx.readOnly?.()) $('areaFileIn').click();
    };
    $('areaFileIn').onchange = () => {
        const file = $('areaFileIn').files?.[0];
        $('areaFileIn').value = '';
        if (file) openFile(ctx, file).catch(e => showError(e.message, "Couldn't open the file"));
    };
}
