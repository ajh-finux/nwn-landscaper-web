// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Add your own textures dialog (the Paint panel's button): textures of the module's haks, picked by thumbnail, and picture
// files, chosen or dropped, gathered in one list with a name each and put in the library together. Below it, the textures the
// library has of its own, each with Remove (owntextures.js has the logic).

import { ask } from './ask.js';
import { api, failure, json } from './api.js';
import { walkSurfaces } from './bridgetool.js';
import { $, el, say } from './dom.js';
import { addText, doneText, howSent, nameOf, sortFiles } from './owntextures.js';
import { swatch } from './texturepicker.js';

/** What app.js gives this file: `changed()` (reloads the library and the palette), `swatchUrl(id)`, `categories()` and `use(id)`. */
let ctx = null;
/** What is to be added, in the order chosen: `{ key, name, picture, resref }` from a hak, `{ ..., file, normal }` for a file. */
let chosen = [];
let busy = false;
/** Counts the grid's fills, so a slow answer for earlier text doesn't replace a later one's. */
let asked = 0;
let shown = 0;
let timer = null;

const JSON_POST = { method: 'POST', headers: { 'Content-Type': 'application/json' } };

function status(text, kind = '') {
    $('ownStatus').textContent = text;
    $('ownStatus').className = `note${kind ? ` ${kind}` : ''}`;
}

/** Shows one of the two places textures come from: 'haks' or 'files'. */
function from(place) {
    for (const [id, pane, on] of [
        ['ownFromHaks', 'ownHaks', place === 'haks'],
        ['ownFromFiles', 'ownFiles', place === 'files'],
    ]) {
        $(id).classList.toggle('active', on);
        $(id).setAttribute('aria-pressed', String(on));
        $(pane).hidden = !on;
    }
}

function drop(key) {
    if (busy) return;
    const gone = chosen.find(c => c.key === key);
    if (gone?.file && gone.picture) URL.revokeObjectURL(gone.picture);
    chosen = chosen.filter(c => c.key !== key);
    showChosen();
}

/** One texture to add: its picture, its name to change, and × to leave it out. */
function chosenRow(c) {
    const name = el('input', { type: 'text', value: c.name, maxLength: 60, spellcheck: false, autocomplete: 'off' });
    name.setAttribute('aria-label', `Name of ${c.source}`);
    name.oninput = () => {
        c.name = name.value;
    };
    const out = el('button', { type: 'button', className: 'own-out', textContent: '×', title: 'Leave it out' });
    out.setAttribute('aria-label', `Leave out ${c.source}`);
    out.onclick = () => drop(c.key);
    const kind = el('span', { className: 'own-kind', textContent: c.source.split('.').pop().toUpperCase() });
    const picture = c.picture ? el('img', { src: c.picture, alt: '', width: 40, height: 40 }) : kind;
    picture.onerror = () => picture.replaceWith(kind);
    const row = el(
        'li',
        {},
        picture,
        el('div', {}, name, el('small', { textContent: c.normal ? `${c.source}, with its normal map` : c.source })),
        out,
    );
    row.dataset.key = c.key;
    return row;
}

function showButton() {
    $('ownAdd').textContent = busy ? 'Adding…' : addText(chosen.length);
    $('ownAdd').disabled = busy || !chosen.length;
}

function showChosen() {
    $('ownChosen').replaceChildren(...chosen.map(chosenRow));
    $('ownChosenBox').hidden = !chosen.length;
    const keys = new Set(chosen.map(c => c.key));
    for (const b of $('ownGrid').querySelectorAll('button')) {
        const on = keys.has(`hak:${b.dataset.texture}`);
        b.classList.toggle('chosen', on);
        b.setAttribute('aria-pressed', String(on));
    }
    showButton();
}

/** A hak texture's thumbnail: a click takes it, another leaves it out. */
function tile(t) {
    const b = el(
        'button',
        { type: 'button', className: 'bridge-picker-tile', title: `${t.name} (${t.hak})` },
        el('img', { loading: 'lazy', alt: '', src: swatch(t.name, 128) }),
        el('span', { textContent: t.name }),
    );
    b.dataset.texture = t.name;
    b.onclick = () => {
        if (busy) return;
        const key = `hak:${t.name}`;
        if (chosen.some(c => c.key === key)) return drop(key);
        chosen.push({ key, name: nameOf(t.name), source: t.name, picture: swatch(t.name, 128), resref: t.name });
        showChosen();
    };
    return b;
}

/** Fills the grid with the haks' textures that match, or adds the next ones to it (`more`). */
async function fill(more = false) {
    const mine = ++asked;
    if (!more) shown = 0;
    const q = $('ownSearch').value.trim();
    const url = `/api/textures/own/haks?q=${encodeURIComponent(q)}&hak=${encodeURIComponent($('ownHak').value)}&skip=${shown}`;
    const res = await api(url);
    const r = res.ok ? await json(res) : { textures: [], total: 0 };
    if (mine !== asked) return;
    const tiles = r.textures.map(tile);
    if (more) $('ownGrid').append(...tiles);
    else $('ownGrid').replaceChildren(...tiles);
    shown += tiles.length;
    if (!shown) {
        const why = res.ok ? `No texture's name holds "${q}".` : await failure(res);
        $('ownGrid').append(el('p', { className: 'bridge-picker-none', textContent: why }));
    }
    $('ownMore').hidden = shown >= r.total;
    $('ownMore').textContent = `Show more (${(r.total - shown).toLocaleString('en')} left)`;
    showChosen();
}

/** Takes picture files into the list. */
function takeFiles(files) {
    if (busy) return;
    const { pictures, refused } = sortFiles([...files]);
    for (const { file, normal } of pictures) {
        const key = `file:${file.name}:${file.size}:${file.lastModified}`;
        if (chosen.some(c => c.key === key)) continue;
        // (The browser draws no TGA or DDS: those show their kind.)
        const seen = howSent(file.name) === 'drawn' || /\.png$/i.test(file.name);
        chosen.push({ key, name: nameOf(file.name), source: file.name, picture: seen ? URL.createObjectURL(file) : null, file, normal });
    }
    status(refused.length ? `Not a picture this can read: ${refused.join(', ')}. PNG, TGA, DDS, JPG and WebP work.` : '', 'err');
    showChosen();
}

/** File `f` as the engine reads it: itself, or a picture only the browser reads made a PNG. */
async function sendable(f) {
    if (howSent(f.name) === 'as is') return { name: f.name, data: f };
    const img = await createImageBitmap(f);
    const c = el('canvas', { width: img.width, height: img.height });
    c.getContext('2d').drawImage(img, 0, 0);
    img.close();
    const data = await new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('it could not be read'))), 'image/png'));
    return { name: `${f.name.replace(/\.[^.]*$/, '')}.png`, data };
}

/** Sends one picture file; the engine's answer, or throws why not. */
async function sendFile(c, about) {
    const colour = await sendable(c.file);
    const normal = c.normal && (await sendable(c.normal));
    const q = new URLSearchParams({ ...about, file: colour.name, name: c.name, colour: String(colour.data.size) });
    if (normal) q.set('normal', normal.name);
    const res = await api(`/api/textures/own/picture?${q}`, {
        method: 'POST',
        body: normal ? new Blob([colour.data, normal.data]) : colour.data,
    });
    if (!res.ok) throw new Error(await failure(res));
    return json(res);
}

/** Puts everything chosen in the library. What couldn't go in stays in the list, with why. */
async function add() {
    if (busy || !chosen.length) return;
    const metres = Number($('ownMetres').value);
    if (!(metres >= 1 && metres <= 64)) {
        status('One repeat covers 1 to 64 metres.', 'err');
        $('ownMetres').focus();
        return;
    }
    const category = $('ownCategory').value.trim() || 'My textures';
    const surface = $('ownSurface').value;
    const pattern = $('ownPattern').checked;
    const haks = chosen.filter(c => c.resref),
        files = chosen.filter(c => c.file);
    const done = [],
        problems = [],
        left = new Set();
    busy = true;
    showButton();
    status('Adding…');
    try {
        // (In the engine's lots of 200.)
        for (let i = 0; i < haks.length; i += 200) {
            const lot = haks.slice(i, i + 200);
            const res = await api('/api/textures/own', {
                ...JSON_POST,
                body: JSON.stringify({
                    textures: lot.map(c => ({ resref: c.resref, name: c.name })),
                    category,
                    surface: surface === '' ? null : Number(surface),
                    metres,
                    pattern,
                }),
            });
            if (res.ok) {
                const r = await json(res);
                done.push(...r.textures);
                problems.push(...r.problems);
            } else {
                problems.push(await failure(res));
                for (const c of lot) left.add(c.key);
            }
        }
        for (const [i, c] of files.entries()) {
            status(`Adding ${c.source} (${i + 1} of ${files.length})…`);
            try {
                const r = await sendFile(c, {
                    category,
                    metres: String(metres),
                    ...(pattern && { pattern: '1' }),
                    ...(surface === '' ? {} : { surface }),
                });
                done.push(...r.textures);
                problems.push(...r.problems);
            } catch (err) {
                problems.push(`${c.source}: ${err.message}`);
                left.add(c.key);
            }
        }
    } finally {
        busy = false;
        for (const c of chosen) if (!left.has(c.key) && c.file && c.picture) URL.revokeObjectURL(c.picture);
        chosen = chosen.filter(c => left.has(c.key));
        showChosen();
    }
    const said = doneText(done, category);
    if (done.length) {
        await ctx.changed();
        ctx.use(done[0].id);
        say(said);
    }
    if (problems.length) {
        status([said, ...problems].filter(Boolean).join('\n'), 'err');
        await showOwn();
    } else $('ownDialog').close();
}

async function removeOwn(t) {
    const ok = await ask({
        title: `Remove ${t.name}`,
        text: `${t.name} leaves the library and the next export's texture hak. An area that still paints with it keeps it from being removed.`,
        ok: 'Remove',
        danger: true,
    });
    if (!ok) return;
    const res = await api(`/api/textures/own/remove?id=${encodeURIComponent(t.id)}`, { method: 'POST' });
    if (!res.ok) {
        status(await failure(res), 'err');
        return;
    }
    await ctx.changed();
    status(`Removed ${t.name}.`, 'ok');
    await showOwn();
}

/** Reads what the engine has: the haks to pick from and the library's own textures. Its answer, or null. */
async function showOwn() {
    const res = await api('/api/textures/own');
    if (!res.ok) {
        // (An engine from before this has no such route.)
        status(res.status === 404 ? 'This needs a newer Landscaper engine.' : await failure(res), 'err');
        return null;
    }
    const r = await json(res);
    $('ownHave').hidden = !r.own.length;
    $('ownHaveCount').textContent = `Added to the library (${r.own.length})`;
    $('ownHaveList').replaceChildren(
        ...r.own.map(t => {
            const b = el('button', { type: 'button', textContent: 'Remove' });
            b.setAttribute('aria-label', `Remove ${t.name}`);
            b.onclick = () => removeOwn(t);
            const img = el('img', { src: ctx.swatchUrl(t.id), alt: '', width: 40, height: 40, loading: 'lazy' });
            const row = el('li', {}, img, el('div', {}, t.name, el('small', { textContent: t.category })), r.add && b);
            row.dataset.own = t.id;
            return row;
        }),
    );
    return r;
}

/** Fills the category, footsteps and hak lists. */
function showLists(r) {
    $('ownCategories').replaceChildren(...ctx.categories().map(c => el('option', { value: c })));
    const was = $('ownSurface').value;
    $('ownSurface').replaceChildren(
        el('option', { value: '', textContent: 'By its name and category' }),
        ...walkSurfaces().map(s => el('option', { value: String(s.row), textContent: s.label })),
    );
    $('ownSurface').value = was;
    const total = r.haks.reduce((n, h) => n + h.textures, 0);
    $('ownHak').replaceChildren(
        el('option', { value: '', textContent: `All haks (${total.toLocaleString('en')})` }),
        ...r.haks.map(h => el('option', { value: h.name, textContent: `${h.name} (${h.textures.toLocaleString('en')})` })),
    );
    // (Without haks to pick from, why, and where to set them.)
    $('ownNoHaks').hidden = total > 0;
    $('ownPick').hidden = !total;
    const mayChoose = !$('btnHaks').hidden;
    $('ownChooseHaks').hidden = !mayChoose;
    $('ownNoHaksWhy').textContent = r.haks_error
        ? `The haks could not be read: ${r.haks_error}`
        : mayChoose
          ? "None of your module's haks are set, or they hold no textures. Set them, then come back here."
          : 'There are no haks with textures here.';
}

async function open() {
    status('');
    if (!chosen.length) {
        $('ownMetres').value = 4;
        $('ownSurface').value = '';
        $('ownPattern').checked = false;
    }
    showChosen();
    $('ownBody').hidden = $('ownAdd').hidden = true;
    $('ownAdmin').hidden = true;
    $('ownDialog').showModal();
    const r = await showOwn();
    if (!r) return;
    $('ownAdmin').hidden = r.add;
    $('ownBody').hidden = $('ownAdd').hidden = !r.add;
    if (!r.add) return;
    showLists(r);
    from(r.haks.length ? 'haks' : 'files');
    if (r.haks.length) await fill();
}

/** Wires the Paint panel's button to the dialog (`c`: see `ctx`). */
export function initOwnTextures(c) {
    ctx = c;
    const dialog = $('ownDialog');
    $('btnOwnTextures').onclick = open;
    $('ownFromHaks').onclick = () => from('haks');
    $('ownFromFiles').onclick = () => from('files');
    $('ownSearch').oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(fill, 200);
    };
    $('ownHak').onchange = () => fill();
    $('ownMore').onclick = () => fill(true);
    $('ownChooseHaks').onclick = () => {
        dialog.close();
        $('btnHaks').click();
    };
    $('ownChoose').onclick = () => $('ownFile').click();
    $('ownFile').onchange = () => {
        takeFiles($('ownFile').files);
        $('ownFile').value = '';
    };
    // (Enter in a box would press the form's first button.)
    dialog.addEventListener('keydown', e => {
        if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault();
    });
    $('ownAdd').onclick = add;
    // Files dropped anywhere on the dialog.
    dialog.addEventListener('dragover', e => {
        if (!e.dataTransfer?.types.includes('Files') || $('ownBody').hidden) return;
        e.preventDefault();
        from('files');
        $('ownDrop').classList.add('over');
    });
    dialog.addEventListener('dragleave', e => {
        if (!dialog.contains(e.relatedTarget)) $('ownDrop').classList.remove('over');
    });
    dialog.addEventListener('drop', e => {
        if (!e.dataTransfer?.files.length || $('ownBody').hidden) return;
        e.preventDefault();
        $('ownDrop').classList.remove('over');
        takeFiles(e.dataTransfer.files);
    });
}
