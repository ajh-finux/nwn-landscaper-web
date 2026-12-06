// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw panel's Layers (layers.js): the area's layers, top first, each shown or hidden, locked or not, moved up or down,
// renamed, removed, exported to a layer file; the curve open in Draw put in one; a new one made; a layer file imported. The
// layer chosen in "Draw into" is this editor's own (not saved, not shared): new curves go in it. From ajh-finux's fork's
// layer-panel.js, on this editor's commands: every change is one `layer` edit.

import { $, el, say } from './dom.js';
import { ask } from './ask.js';
import { api, failure } from './api.js';
import { saveToComputer } from './savefile.js';
import {
    LAYER_EXT,
    curveItem,
    itemFree,
    layerFile,
    layerName,
    newLayerId,
    nextLayerName,
    planLayerImport,
    pictureValue,
    readLayerFile,
} from './layers.js';
import { newPictureId, PICTURES_MAX } from './pictures.js';
import { curveName } from './roads.js';

/** What app.js gives (initLayers): `area()`, `readOnly()`, `apply(cmd)` (an edit, redrawn), `openCurve()` (the saved curve open in
 *  Draw: its id, or null), `hasTexture(id)`, `pictureBytes(id)` (a picture's Blob from the engine, or null), `madeBy`. */
let ctx = null;
/** The layer new curves go in: this editor's, by id ('' none). */
let active = '';

/** The `layer` a new curve command takes: the chosen layer while it is there, shown and unlocked. */
export function withLayer(cmd) {
    const l = ctx?.area()?.layers.find(x => x.id === active);
    return l && !l.hidden && !l.locked ? { ...cmd, layer: l.id } : cmd;
}

function run(cmd) {
    if (!ctx.area() || ctx.readOnly()) return null;
    try {
        return ctx.apply(cmd);
    } catch (e) {
        say(e.message);
        return null;
    }
}

const button = (text, title, onclick, disabled = false) => el('button', { type: 'button', textContent: text, title, onclick, disabled });

/** What the panel was last drawn from: drawn again only when that changes (Draw redraws as the pointer moves, and a row
 *  rebuilt under the pointer would lose its click). */
let drawnFrom = '';

/** The panel drawn again from the area's layers. */
export function refreshLayers() {
    if (!ctx) return;
    const a = ctx.area(),
        ro = !a || ctx.readOnly(),
        layers = a?.layers ?? [];
    if (!layers.some(l => l.id === active)) active = '';
    const from = JSON.stringify([a?.name, ro, active, ctx.openCurve(), layers]);
    if (from === drawnFrom) return;
    drawnFrom = from;
    const pick = $('layerActive');
    pick.replaceChildren(
        el('option', { value: '', textContent: 'No layer' }),
        ...layers.map(l => el('option', { value: l.id, textContent: l.name })),
    );
    pick.value = active;
    pick.disabled = !layers.length;
    const open = ctx.openCurve(),
        openItem = open == null ? null : `curve:${open}`,
        openFree = openItem && itemFree(a, openItem);
    const rows = layers.map((l, k) => {
        const curves = l.items.filter(m => m.startsWith('curve:')).length,
            pictures = l.items.length - curves,
            count = [curves && `${curves} curve${curves > 1 ? 's' : ''}`, pictures && `${pictures} picture${pictures > 1 ? 's' : ''}`]
                .filter(Boolean)
                .join(', ');
        const shown = el('input', { type: 'checkbox', checked: !l.hidden, disabled: ro, title: 'Show its lines and pictures' });
        shown.onchange = () => run({ type: 'layer', action: 'show', id: l.id, hidden: !shown.checked });
        const lock = el('input', {
            type: 'checkbox',
            checked: !!l.locked,
            disabled: ro,
            title: "Lock: its curves and pictures can't be picked or changed",
        });
        lock.onchange = () => run({ type: 'layer', action: 'lock', id: l.id, locked: lock.checked });
        const fixed = ro || !!l.locked;
        const row = el(
            'div',
            { className: `layer-row${l.id === active ? ' active' : ''}${l.hidden ? ' hidden-layer' : ''}` },
            el('label', { className: 'check', title: 'Show' }, shown, el('span', { textContent: '👁', ariaHidden: 'true' })),
            el('label', { className: 'check', title: 'Lock' }, lock, el('span', { textContent: '🔒', ariaHidden: 'true' })),
            el('span', { className: 'layer-name', textContent: l.name, title: l.name }),
            el('small', { className: 'layer-count', textContent: count || 'empty', title: count || 'Empty' }),
            el(
                'div',
                { className: 'layer-actions' },
                button('↑', 'Up', () => run({ type: 'layer', action: 'move', id: l.id, before: layers[k - 1]?.id }), fixed || k === 0),
                button(
                    '↓',
                    'Down',
                    () => run({ type: 'layer', action: 'move', id: l.id, before: layers[k + 2]?.id ?? null }),
                    fixed || k === layers.length - 1,
                ),
                button('+', 'Put the curve open in Draw in this layer', () => putOpen(l.id), fixed || !openFree || layerHas(l, openItem)),
                button('✎', 'Rename', () => rename(l), fixed),
                button('⤓', `Export to a layer file (${LAYER_EXT})`, () => exportLayer(l.id), !a),
                button(
                    '×',
                    'Remove the layer: its curves and pictures stay, in no layer',
                    () => run({ type: 'layer', action: 'remove', id: l.id }),
                    fixed,
                ),
            ),
        );
        row.dataset.layer = l.id;
        return row;
    });
    $('layerList').replaceChildren(...rows);
    $('layerNew').disabled = ro;
    $('layerImport').disabled = ro;
    $('layerOut').disabled = ro || !openFree || !a.layers.some(l => l.items.includes(openItem));
    $('layerOut').hidden = !layers.length;
    $('layerInfo').textContent = !layers.length ? 'No layers: every curve is free.' : '';
}

const layerHas = (l, item) => !!item && l.items.includes(item);

function putOpen(id) {
    const open = ctx.openCurve();
    if (open == null) return;
    const out = run({ type: 'layer', action: 'put', id, items: [`curve:${open}`] });
    if (out?.moved) say(`Put in ${out.layer?.name ?? 'no layer'}.`);
}

async function rename(l) {
    const name = await ask({
        title: 'Rename layer',
        text: `A new name for ${l.name}.`,
        ok: 'Rename',
        cancel: 'Cancel',
        input: { label: 'Name', value: l.name },
        submit: v => {
            try {
                layerName(v);
            } catch (e) {
                return e.message;
            }
        },
    });
    if (name && name !== l.name) run({ type: 'layer', action: 'rename', id: l.id, name });
}

/** Layer `id` saved as a layer file on this computer: its curves as drawn, and its pictures' bytes. */
export async function exportLayer(id) {
    const a = ctx.area(),
        l = a?.layers.find(x => x.id === id);
    if (!l) return;
    const pictures = [];
    for (const item of l.items.filter(m => m.startsWith('picture:'))) {
        const u = a.underlays.find(p => `picture:${p.id}` === item);
        const blob = u && (await ctx.pictureBytes(u.id));
        if (!blob) {
            say(`${u?.name ?? 'A picture'} couldn't be read from the engine, so it isn't in the file.`);
            continue;
        }
        const { id: _id, order: _o, ...rest } = u;
        pictures.push({ ...rest, mime: blob.type, data: await base64(blob) });
    }
    const text = JSON.stringify(layerFile(a, l, pictures, ctx.madeBy));
    const file = `${l.name.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'layer'}${LAYER_EXT}`;
    const saved = await saveToComputer(file, new Blob([text], { type: 'application/json' }));
    say(saved ? `Layer ${l.name} saved as ${file}.` : 'Not saved.');
}

async function base64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    return btoa(s);
}

/** Layer file `file` read into the area as a new layer, in one edit: what doesn't fit is left out and said. */
export async function importLayer(file) {
    const a = ctx.area();
    if (!a || ctx.readOnly()) return;
    let v;
    try {
        v = readLayerFile(await file.text());
    } catch (e) {
        say(e.message);
        return;
    }
    const plan = planLayerImport(a, v, ctx.hasTexture);
    const room = PICTURES_MAX - a.underlays.length;
    if (plan.pictures.length > room) {
        for (let k = room; k < plan.pictures.length; k++) plan.refused.push(`a picture: the area keeps at most ${PICTURES_MAX}.`);
        plan.pictures.length = Math.max(0, room);
    }
    if (!plan.curves.length && !plan.pictures.length) {
        say(`Nothing in ${file.name} fits this area. ${plan.refused.join(' ')}`);
        return;
    }
    if (plan.refused.length) {
        const go = await ask({
            title: `Import ${v.layer.name}?`,
            text: `${plan.curves.length} curves and ${plan.pictures.length} pictures fit. Left out: ${plan.refused.join(' ')}`,
            ok: 'Import',
            cancel: 'Cancel',
        });
        if (!go) return;
    }
    // (the pictures' bytes go to the engine first: the edit only places them)
    // (files left from removed pictures would count toward the engine's 16)
    if (plan.pictures.length) await ctx.prunePictures?.();
    const pictures = [];
    for (const p of plan.pictures) {
        const id = newPictureId();
        let bytes;
        try {
            bytes = Uint8Array.from(atob(p.data), c => c.charCodeAt(0));
        } catch {
            plan.refused.push('a picture whose bytes are not base64.');
            continue;
        }
        const res = await api(`/api/underlay?name=${encodeURIComponent(a.name)}&picture=${id}`, { method: 'PUT', body: bytes });
        if (!res.ok) {
            plan.refused.push(`a picture: ${await failure(res)}`);
            continue;
        }
        pictures.push({ id, value: pictureValue(p) });
    }
    const out = run({
        type: 'layerImport',
        id: newLayerId(),
        name: v.layer.name,
        ...(v.layer.hidden === true && { hidden: true }),
        ...(v.layer.locked === true && { locked: true }),
        curves: plan.curves.map(({ type: _t, ...c }) => c),
        pictures,
    });
    if (!out) {
        // (the edit was refused: the bytes sent for it go too, or they would count toward the area's pictures)
        for (const p of pictures) await api(`/api/underlay?name=${encodeURIComponent(a.name)}&picture=${p.id}`, { method: 'DELETE' });
        return;
    }
    const kept = out.imported?.length ?? 0;
    say(
        `Imported ${v.layer.name}: ${kept} item${kept === 1 ? '' : 's'}.${plan.refused.length ? ` Left out: ${plan.refused.join(' ')}` : ''}`,
    );
}

/** Wires the panel. */
export function initLayers(c) {
    ctx = c;
    $('layerActive').onchange = () => {
        active = $('layerActive').value;
        refreshLayers();
    };
    $('layerNew').onclick = async () => {
        const a = ctx.area();
        if (!a || ctx.readOnly()) return;
        const name = await ask({
            title: 'New layer',
            text: 'A layer on top. The curve open in Draw goes in it, and new curves too while it is chosen in Draw into.',
            ok: 'Make',
            cancel: 'Cancel',
            input: { label: 'Name', value: nextLayerName(a) },
            submit: v => {
                try {
                    layerName(v);
                } catch (e) {
                    return e.message;
                }
            },
        });
        if (!name) return;
        const open = ctx.openCurve(),
            item = open == null ? null : `curve:${open}`;
        const out = run({ type: 'layer', action: 'create', id: newLayerId(), name, ...(item && itemFree(a, item) && { items: [item] }) });
        if (out?.layer) active = out.layer.id;
        refreshLayers();
    };
    $('layerOut').onclick = () => {
        const open = ctx.openCurve();
        if (open != null) run({ type: 'layer', action: 'put', id: null, items: [`curve:${open}`] });
    };
    $('layerImport').onclick = () => $('layerFile').click();
    $('layerFile').onchange = () => {
        const f = $('layerFile').files[0];
        $('layerFile').value = '';
        if (f) importLayer(f);
    };
    refreshLayers();
}

/** The curves of `a` Draw may pick: those in no layer, or in one shown and unlocked. */
export const pickableCurves = a => a.curves.filter(c => itemFree(a, curveItem(c)));

export { curveName };
