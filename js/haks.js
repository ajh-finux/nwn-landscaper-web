// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Area > Module haks…: on the builder's own machine, the haks Place and Scatter offer placeables from (and an export bakes and
// lists), typed or filled from a module's hak list. The engine keeps them (`/api/haks`, its docs/CONFIGURATION.md "The
// editor's haks") and opens the game again with them; the page reloads to take the new placeables. Not on a team server (its
// review service gives the haks) nor in the browser's page (its engine has no user folder).

import { api, engine, failure, json } from './api.js';
import { $, el } from './dom.js';
import { web } from './web.js';

/** The names in the list box: one a line (commas also split), `.hak` dropped, blanks and repeats left out, in order. */
export function namesOf(text) {
    const out = [];
    for (let n of String(text).split(/[\n,]/)) {
        n = n.trim().replace(/\.hak$/i, '');
        if (n && !out.some(o => o.toLowerCase() === n.toLowerCase())) out.push(n);
    }
    return out;
}

/** What the dialog says of haks not found (`missing`), or '' when every one is there. */
export function missingText(missing) {
    if (!missing?.length) return '';
    return `Not in your user folder's hak or the game's data/hk, so nothing comes from ${missing.length === 1 ? 'it' : 'them'}: ${missing.join(', ')}.`;
}

/** Whether the page may offer the item, from /api/me (`me`): its own engine on the builder's machine, with the game. */
export const mayOffer = (me, up = engine.up, browser = web.on) => up && !browser && !me.team && me.game !== false;

/** The engine's `/api/haks`, or null from one without it (older, or a team server's). */
async function current() {
    const res = await api('/api/haks');
    return res.ok ? json(res) : null;
}

/** Fills the dialog from the engine's state `s`. */
function show(s) {
    $('haksList').value = (s.haks ?? []).join('\n');
    $('haksList').disabled = !!s.fixed;
    $('haksSave').disabled = !!s.fixed;
    $('haksFromModule').disabled = !!s.fixed;
    $('haksFixed').hidden = !s.fixed;
    $('haksFixed').textContent = s.fixed
        ? `${s.fixed} sets the haks where the Landscaper was started: leave it out to choose them here.`
        : '';
    showMissing(s.missing);
}

function showMissing(missing) {
    $('haksMissing').textContent = missingText(missing);
    $('haksMissing').hidden = !missing?.length;
}

/** Lists the modules to take a hak list from; picking one fills the list with its haks, in its order. */
async function listModules() {
    const list = $('haksModules');
    list.replaceChildren();
    list.hidden = false;
    const res = await api('/api/haks/modules');
    const modules = res.ok ? ((await json(res)).modules ?? []) : [];
    if (!modules.length) {
        $('haksStatus').textContent =
            "No modules in your user folder's modules, nor uploaded to import from. Type the haks instead, or put the module there.";
        list.hidden = true;
        return;
    }
    $('haksStatus').textContent = 'Pick the module whose haks to use:';
    for (const m of modules) {
        const where = m.from === 'upload' ? 'uploaded' : 'modules';
        const b = el('button', { type: 'button' }, el('span', { textContent: m.file }), el('small', { textContent: where }));
        b.onclick = () => useModule(m);
        list.append(b);
    }
}

async function useModule(m) {
    const res = await api(`/api/haks/module?file=${encodeURIComponent(m.file)}&from=${encodeURIComponent(m.from)}`);
    if (!res.ok) {
        $('haksStatus').textContent = `Couldn't read ${m.file}: ${await failure(res)}`;
        return;
    }
    const r = await json(res);
    $('haksList').value = (r.haks ?? []).join('\n');
    $('haksModules').hidden = true;
    $('haksStatus').textContent = r.haks?.length
        ? `${m.file}'s ${r.haks.length} hak${r.haks.length === 1 ? '' : 's'}, in its order. Save to use them.`
        : `${m.file} uses no haks: saving this list offers the game's own placeables.`;
    showMissing(r.missing);
}

/** Keeps the list; the page then reloads with the haks' placeables (at once, or after the builder read which are missing). */
async function save(flushSave) {
    const go = $('haksSave');
    if (go.dataset.reload) return reload(flushSave);
    go.disabled = true;
    const res = await api('/api/haks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ haks: namesOf($('haksList').value) }),
    });
    go.disabled = false;
    if (!res.ok) {
        $('haksStatus').textContent = `Not saved: ${await failure(res)}`;
        return;
    }
    const s = await json(res);
    if (!s.missing?.length) return reload(flushSave);
    show(s);
    $('haksStatus').textContent = 'Saved. The editor reloads to offer the haks it found.';
    go.textContent = 'Reload the editor';
    go.dataset.reload = '1';
    // (Kept: closing without the reload would leave the old haks' placeables on offer.)
    $('haksCancel').hidden = true;
}

async function reload(flushSave) {
    $('haksStatus').textContent = 'Reloading with the new haks…';
    await flushSave?.();
    location.reload();
}

/** Opens the dialog with the engine's list. */
async function open() {
    const s = await current();
    if (!s) return;
    const go = $('haksSave');
    go.textContent = 'Save';
    delete go.dataset.reload;
    $('haksCancel').hidden = false;
    $('haksModules').hidden = true;
    $('haksStatus').textContent = '';
    show(s);
    $('haksDialog').showModal();
}

/** Shows Area > Module haks… where the engine lets the builder set them (`me`: /api/me), and wires it and its dialog. */
export async function initHaks(me, { flushSave } = {}) {
    const item = $('btnHaks');
    item.hidden = true;
    if (!mayOffer(me)) return;
    const s = await current().catch(() => null);
    if (!s?.offered) return;
    item.hidden = false;
    item.onclick = open;
    $('haksFromModule').onclick = listModules;
    $('haksSave').onclick = () => save(flushSave);
    // (Esc after a save: the list is kept, so the page takes it too.)
    $('haksDialog').addEventListener('close', () => {
        if ($('haksSave').dataset.reload) reload(flushSave);
    });
}
