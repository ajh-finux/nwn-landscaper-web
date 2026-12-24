// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The underlay: pictures laid flat over the ground to trace over (a virtual tabletop battlemat, a map from a book), see-through,
// each moved by dragging, scaled by two points a known distance apart, turned, shown or hidden, put over or under another.
// Where each lies is the area's (area.underlays, pictures.js, saved with it); the pictures themselves the engine keeps beside
// the area (/api/underlay?picture=<id>), so they are there on another computer too. The panel works on the chosen one.

import { api, failure } from './api.js';
import { VOID_BELOW } from './area.js';
import { digFloor } from './roof.js';
import { ask } from './ask.js';
import { $, say } from './dom.js';
import { edit, editLive } from './edits.js';
import { MAIN, PICTURES_MAX, newPictureId, prunable } from './pictures.js';
import { itemShown, itemFree } from './layers.js';

/** What app.js gives this file (initUnderlay): `area()`, `readOnly()`, `view` and `saveSoon()`. */
let ctx = null;

// The engine's limit on a picture (its body_max::UNDERLAY).
const MAX_BYTES = 16 << 20;
// A foot, in metres: distances may be given in feet, as battlemats are (5 ft a square).
const FOOT = 0.3048;

/** The pictures loaded: the area they belong to (by name), and by id each one's image (null: loading) or `failed`. */
let shown = { name: null, images: new Map() };
/** The picture the panel works on, by id (null: the area's first). This editor's own. */
let chosen = null;
/** What a press on the ground does while the panel says so: null (the tools have it), 'move' or 'measure'. */
let mode = null;
/** The first point of a measure (area metres), or null; and a drag under way: the pointer's start and the picture's. */
let first = null;
let drag = null;

/** Parses a distance: metres, or feet with `ft`, `feet` or `'` after it (`30`, `30 m`, `100 ft`). NaN when it isn't one. */
export function parseDistance(text) {
    const m = /^\s*(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?|ft|feet|foot|')?\s*$/i.exec(text ?? '');
    if (!m) return Number.NaN;
    const n = Number(m[1].replace(',', '.'));
    return m[2] && /^(ft|feet|foot|')$/i.test(m[2]) ? n * FOOT : n;
}

/** Underlay `u` scaled by `k` about area point `p` (metres): `p` stays where it is on the picture. */
export function scaleAbout(u, p, k) {
    return { ...u, x: p.x + (u.x - p.x) * k, y: p.y + (u.y - p.y) * k, w: u.w * k, h: u.h * k };
}

/** Where a picture `aspect` (width over height) lies at first: the whole of it over area `a`, as large as fits, unturned. */
export function fitToArea(a, aspect) {
    let w = a.sizeX,
        h = w / aspect;
    if (h > a.sizeY) {
        h = a.sizeY;
        w = h * aspect;
    }
    return { x: a.sizeX / 2, y: a.sizeY / 2, w, h, angle: 0, opacity: 0.6, shown: true };
}

/** The area point (metres) under spot (s, t) of underlay `u`'s picture: 0 to 1 from its left and bottom edges. */
export function pictureToArea(u, s, t) {
    const c = Math.cos(u.angle ?? 0),
        n = Math.sin(u.angle ?? 0),
        dx = (s - 0.5) * u.w,
        dy = (t - 0.5) * u.h;
    return { x: u.x + c * dx - n * dy, y: u.y + n * dx + c * dy };
}

/** The one height the underlay lies flat at in area `a`: the floor dug out (a fresh cave's dig depth before any is), else the
 *  ground's mean, so it sits among what is traced and no rock or hill bends it. Sampled sparsely: a canvas has millions. */
export function underlayHeight(a) {
    const h = a.heights,
        step = Math.max(1, Math.floor(h.length / 65536)),
        top = a.enclosed() ? a.roof - VOID_BELOW : Infinity;
    let sum = 0,
        n = 0;
    for (let k = 0; k < h.length; k += step) {
        if (h[k] >= top) continue;
        sum += h[k];
        n++;
    }
    if (n) return sum / n;
    return a.enclosed() ? digFloor(a) : 0;
}

/** The URL of picture `id` of area `name` on the engine (picture main: the one file an area had before there could be several). */
const pictureUrl = (name, id) => `/api/underlay?name=${encodeURIComponent(name)}${id === MAIN ? '' : `&picture=${id}`}`;

/** The picture the panel works on: the chosen one while it is there, else the topmost. */
function current() {
    const list = ctx.area()?.underlays ?? [];
    return list.find(u => u.id === chosen) ?? list.at(-1) ?? null;
}

/** Gives the chosen picture value `v` (its fields to change), as an edit (commands.js `picture`). With `live` (editLive's, or null),
 *  as part of a drag's edit: returns the edit, to give it to the next. */
function setPicture(v, live, id = current()?.id) {
    if (!id) return live;
    const cmd = { type: 'picture', action: 'put', id, value: v };
    if (live === undefined) return edit(ctx.area(), cmd);
    if (live?.open) {
        live.update(cmd);
        return live;
    }
    return editLive(ctx.area(), cmd);
}

/** A picture drawn by the editor over the others (geomorphui.js's slot grid): { id, u, image }, or null. */
let overlay = null;

/** Lays `o` ({ id, u, image }, as setPictures takes them) over the area's pictures, or takes it away (null). */
export function setOverlay(o) {
    overlay = o;
    if (ctx) place();
}

/** Shows the area's pictures as they lie now (after any change to area.underlays or its layers). */
function place() {
    const a = ctx.area();
    const list = shown.name === a?.name ? (a?.underlays ?? []) : [];
    ctx.view.setPictures([
        ...list.map(u => ({
            id: u.id,
            // (a look to match isn't laid on the ground)
            u: u.shown && !u.look && itemShown(a, `picture:${u.id}`) ? u : null,
            image: shown.images.get(u.id)?.image ?? null,
        })),
        ...(overlay ? [overlay] : []),
    ]);
    refreshPanel();
}

/** After any edit (app.js refreshAll): the pictures as they lie, and any new one loaded. */
export function refreshPictures() {
    if (!ctx) return;
    place();
    loadMissing();
}

/** The panel's fields from the chosen picture. */
function refreshPanel() {
    const a = ctx.area(),
        list = a?.underlays ?? [],
        u = current(),
        free = !!u && itemFree(a, `picture:${u.id}`),
        locked = !a || ctx.readOnly();
    $('underlayControls').hidden = !u;
    $('underlayRemove').hidden = !u;
    $('underlayPick').textContent = u ? 'Another picture…' : 'Choose picture…';
    $('underlayAdd').hidden = !u;
    $('underlayAdd').disabled = locked || list.length >= PICTURES_MAX;
    const sel = $('underlayList');
    sel.replaceChildren(
        ...[...list]
            .reverse()
            .map((p, k) =>
                Object.assign(document.createElement('option'), { value: p.id, textContent: p.name ?? `Picture ${list.length - k}` }),
            ),
    );
    sel.value = u?.id ?? '';
    $('underlayListRow').hidden = list.length < 2;
    const k = u ? list.indexOf(u) : -1;
    $('underlayUp').disabled = locked || !free || k < 0 || k === list.length - 1;
    $('underlayDown').disabled = locked || !free || k <= 0;
    for (const id of [
        'underlayPick',
        'underlayRemove',
        'underlayMove',
        'underlayMeasure',
        'underlayFit',
        'underlayWidth',
        'underlayAngle',
        'underlayShown',
        'underlayOpacity',
        'underlayLook',
        'underlayLookNote',
    ])
        $(id).disabled = locked || (id !== 'underlayPick' && !!u && !free);
    const layerSel = $('underlayLayer'),
        holder = u ? a.layers.find(l => l.items.includes(`picture:${u.id}`)) : null;
    layerSel.replaceChildren(
        Object.assign(document.createElement('option'), { value: '', textContent: 'No layer' }),
        ...(a?.layers ?? []).map(l =>
            Object.assign(document.createElement('option'), { value: l.id, textContent: l.name, disabled: !!l.locked }),
        ),
    );
    layerSel.value = holder?.id ?? '';
    layerSel.disabled = locked || !u || !!holder?.locked;
    $('underlayMove').classList.toggle('active', mode === 'move');
    $('underlayMeasure').classList.toggle('active', mode === 'measure');
    if (!u) return;
    $('underlayLook').checked = !!u.look;
    $('underlayPlaced').hidden = !!u.look;
    if (document.activeElement !== $('underlayLookNote')) $('underlayLookNote').value = u.note ?? '';
    $('underlayShown').checked = u.shown;
    $('underlayOpacity').value = u.opacity;
    $('underlayOpacityOut').textContent = `${Math.round(u.opacity * 100)}% solid`;
    if (document.activeElement !== $('underlayWidth')) $('underlayWidth').value = +u.w.toFixed(1);
    if (document.activeElement !== $('underlayAngle')) $('underlayAngle').value = Math.round((u.angle * 180) / Math.PI);
    const hiddenBy = itemShown(a, `picture:${u.id}`) ? null : 'its layer is hidden';
    $('underlayNote').textContent = shown.images.get(u.id)?.failed
        ? 'The picture could not be loaded from the engine: choose it again.'
        : u.look
          ? 'Not on the ground: kept with the area as a look to match.'
          : !free
            ? `Its layer is ${hiddenBy ? 'hidden' : 'locked'} (Draw > Layers).`
            : `${u.w.toFixed(1)} × ${u.h.toFixed(1)} m.`;
}

/** Image `blob`, decoded. */
async function decode(blob) {
    const url = URL.createObjectURL(blob);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** Loads from the engine each picture of the area not loaded yet. */
async function loadMissing() {
    const a = ctx.area();
    if (!a) return;
    const name = a.name;
    for (const u of a.underlays) {
        if (shown.name !== name || shown.images.has(u.id)) continue;
        shown.images.set(u.id, { image: null });
        try {
            const res = await api(pictureUrl(name, u.id));
            if (!res.ok) throw new Error(res.statusText);
            const image = await decode(await res.blob());
            if (shown.name === name) shown.images.set(u.id, { image });
        } catch {
            // None shown: the panel says so.
            if (shown.name === name) shown.images.set(u.id, { image: null, failed: true });
        }
        if (ctx.area()?.name === name) place();
    }
}

/** Picture `id`'s bytes from the engine (a layer file carries them), or null. */
export async function pictureBytes(id) {
    const a = ctx?.area();
    if (!a) return null;
    const res = await api(pictureUrl(a.name, id));
    return res.ok ? res.blob() : null;
}

/** After another area opens (app.js setArea): its pictures, from the engine. */
export async function underlayAreaChanged() {
    if (!ctx) return;
    setMode(null);
    const a = ctx.area();
    if (shown.name !== a?.name) {
        shown = { name: a?.name ?? null, images: new Map() };
        chosen = null;
    }
    place();
    await loadMissing();
}

/** Turns the panel's ground mode on or off ('move', 'measure' or null). */
function setMode(m) {
    mode = m;
    first = null;
    drag = null;
    const canvas = ctx.view.renderer.domElement;
    canvas.style.cursor = m === 'move' ? 'move' : m === 'measure' ? 'crosshair' : '';
    refreshPanel();
}

/** Escape: stops a move or measure. True when there was one to stop. */
export function underlayEscape() {
    if (!mode) return false;
    setMode(null);
    say('');
    return true;
}

/** The U key: shows or hides the chosen picture. */
export function toggleUnderlay() {
    const u = current();
    if (!u || ctx.readOnly() || !itemFree(ctx.area(), `picture:${u.id}`)) return;
    setPicture({ shown: !u.shown });
    place();
    ctx.saveSoon();
}

/** The engine's pictures of the area nothing in it can bring back (pictures.js prunable), removed before another is added. Not
 *  in a live session: another editor's picture may be on the engine before its edit reaches this one, and their undo may need
 *  theirs; there the files stay until the area is replaced or deleted, and the engine clears old unnamed ones when full. */
async function prune(a, keep) {
    if (ctx.live?.()) return;
    let pictures = [];
    try {
        const res = await api(`/api/underlay?name=${encodeURIComponent(a.name)}&list=1`);
        if (!res.ok) return;
        ({ pictures = [] } = await res.json());
    } catch {
        // (an engine from before several pictures: nothing to prune)
        return;
    }
    for (const id of prunable(a, pictures)) if (id !== keep) await api(pictureUrl(a.name, id), { method: 'DELETE' });
}

/** Clears the engine's pictures of the open area that nothing can bring back (prune), before a layer file's are sent. */
export async function prunePictures() {
    const a = ctx?.area();
    if (a && !ctx.readOnly()) await prune(a, null);
}

/** Keeps `file` as a picture of the area: the chosen one's bytes, or (`add`) a new one's. Sent to the engine, then shown (where
 *  the chosen lay before, its height to the new shape; a new one over the whole area). */
async function pick(file, add) {
    const a = ctx.area();
    if (!a || ctx.readOnly()) return;
    if (file.size > MAX_BYTES) {
        say(`${file.name} is over ${MAX_BYTES >> 20} MB: make it smaller first (a battlemat needs about 100 pixels a square).`);
        return;
    }
    const old = add ? null : current();
    if (add && a.underlays.length >= PICTURES_MAX) {
        say(`An area keeps at most ${PICTURES_MAX} pictures.`);
        return;
    }
    let img;
    try {
        img = await decode(file);
    } catch {
        say(`${file.name} isn't a picture this browser can show (PNG, JPEG, WebP, GIF or BMP).`);
        return;
    }
    // (the first picture is main: the file an area had before there could be several)
    const id = old?.id ?? (a.underlays.some(u => u.id === MAIN) ? newPictureId() : MAIN);
    if (!old) await prune(a, id);
    const res = await api(pictureUrl(a.name, id), { method: 'PUT', body: file });
    if (!res.ok) {
        say(`The picture wasn't kept: ${await failure(res)}`);
        return;
    }
    shown.images.set(id, { image: img });
    const aspect = img.naturalWidth / img.naturalHeight;
    const name = a.underlays.length || add ? { name: file.name.slice(0, 120) } : {};
    setPicture(old ? { h: old.w / aspect, shown: true, ...name } : { ...fitToArea(a, aspect), ...name }, undefined, id);
    chosen = id;
    place();
    ctx.saveSoon();
    say(`Underlay: ${file.name}. Move it, scale it by two points a known distance apart, or set its width.`);
}

/** The press of a move or measure at the canvas: taken before the tools see it. */
function down(e) {
    if (!mode || e.button !== 0 || e.target !== ctx.view.renderer.domElement) return;
    const u = current(),
        p = ctx.view.pick(e.clientX, e.clientY);
    e.stopImmediatePropagation();
    e.preventDefault();
    if (!u || !p) return;
    if (mode === 'move') {
        drag = { id: u.id, from: { x: p.x, y: p.y }, start: { x: u.x, y: u.y } };
        e.target.setPointerCapture?.(e.pointerId);
        return;
    }
    if (!first) {
        first = { x: p.x, y: p.y };
        say('Now click the second point.');
        return;
    }
    const second = { x: p.x, y: p.y },
        from = first;
    setMode(null);
    measure(from, second);
}

/** Asks how far apart two points of the picture are, and scales it about the first so they are. */
async function measure(from, to) {
    const now = Math.hypot(to.x - from.x, to.y - from.y);
    if (now < 0.05) {
        say('Those two points are the same: click two points apart.');
        return;
    }
    const text = await ask({
        title: 'How far apart?',
        text: `On the ground now those two points are ${now.toFixed(2)} m apart. How far apart should they be? In metres, or feet with "ft" (a battlemat's square is usually 5 ft).`,
        ok: 'Scale',
        input: { label: 'Distance', value: '', placeholder: 'e.g. 1.5 or 5 ft' },
        submit: v => (parseDistance(v) > 0 ? undefined : 'A distance: a number of metres, or of feet with "ft".'),
    });
    const u = current();
    if (text === null || !u) return;
    const k = parseDistance(text) / now,
        s = scaleAbout(u, from, k);
    setPicture({ x: s.x, y: s.y, w: s.w, h: s.h });
    place();
    ctx.saveSoon();
    const after = current();
    say(`Scaled by ${k.toFixed(3)}: the picture is ${after.w.toFixed(1)} × ${after.h.toFixed(1)} m.`);
}

/** Wires the Underlay panel. `c`: { area(), readOnly(), view, saveSoon() } from app.js. */
export function initUnderlay(c) {
    ctx = c;
    const canvas = ctx.view.renderer.domElement;
    // (on the document, capturing: before the canvas's own listeners, which are the tools')
    document.addEventListener('pointerdown', down, true);
    document.addEventListener(
        'pointermove',
        e => {
            const u = ctx.area()?.underlays.find(x => x.id === drag?.id);
            if (!drag || !u) return;
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (!p) return;
            e.stopImmediatePropagation();
            drag.live = setPicture(
                { x: drag.start.x + p.x - drag.from.x, y: drag.start.y + p.y - drag.from.y },
                drag.live ?? null,
                drag.id,
            );
            place();
        },
        true,
    );
    document.addEventListener(
        'pointerup',
        e => {
            if (!drag) return;
            e.stopImmediatePropagation();
            drag.live?.end();
            drag = null;
            ctx.saveSoon();
        },
        true,
    );
    canvas.addEventListener('contextmenu', e => {
        if (mode) e.preventDefault();
    });
    let adding = false;
    $('underlayPick').onclick = () => {
        adding = !current();
        $('underlayFile').click();
    };
    $('underlayAdd').onclick = () => {
        adding = true;
        $('underlayFile').click();
    };
    $('underlayFile').onchange = () => {
        const f = $('underlayFile').files[0];
        $('underlayFile').value = '';
        if (f) pick(f, adding);
    };
    $('underlayList').onchange = () => {
        chosen = $('underlayList').value || null;
        setMode(null);
        place();
    };
    // (the list shows the top first: Up puts the picture over the one above it)
    const reorder = up => {
        const list = ctx.area()?.underlays ?? [],
            u = current(),
            k = list.indexOf(u);
        if (!u || ctx.readOnly()) return;
        const before = up ? (list[k + 2]?.id ?? null) : list[k - 1]?.id;
        if (before === undefined) return;
        edit(ctx.area(), { type: 'picture', action: 'move', id: u.id, before });
        place();
        ctx.saveSoon();
    };
    $('underlayUp').onclick = () => reorder(true);
    $('underlayDown').onclick = () => reorder(false);
    $('underlayRemove').onclick = () => {
        const u = current();
        if (!u || ctx.readOnly()) return;
        // (its bytes stay on the engine until another picture is added, so Ctrl+Z brings it back)
        edit(ctx.area(), { type: 'picture', action: 'remove', id: u.id });
        chosen = null;
        setMode(null);
        place();
        ctx.saveSoon();
    };
    $('underlayLayer').onchange = () => {
        const u = current();
        if (!u || ctx.readOnly()) return;
        edit(ctx.area(), { type: 'layer', action: 'put', id: $('underlayLayer').value || null, items: [`picture:${u.id}`] });
        place();
        ctx.saveSoon();
    };
    $('underlayLook').onchange = () => {
        if (!current() || ctx.readOnly()) return;
        // (read first: setMode redraws the panel from the picture as it was)
        const look = $('underlayLook').checked;
        setMode(null);
        setPicture({ look });
        place();
        ctx.saveSoon();
    };
    $('underlayLookNote').onchange = () => {
        if (!current() || ctx.readOnly()) return;
        setPicture({ note: $('underlayLookNote').value.trim() });
        place();
        ctx.saveSoon();
    };
    $('underlayShown').onchange = () => {
        const u = current();
        if (u && u.shown !== $('underlayShown').checked) toggleUnderlay();
    };
    // (one edit for a drag of the slider)
    let fading = null;
    $('underlayOpacity').oninput = () => {
        if (!current()) return;
        fading = setPicture({ opacity: Number($('underlayOpacity').value) }, fading);
        place();
    };
    $('underlayOpacity').onchange = () => {
        fading?.end();
        fading = null;
        if (!ctx.readOnly()) ctx.saveSoon();
    };
    $('underlayMove').onclick = () => {
        setMode(mode === 'move' ? null : 'move');
        if (mode) say('Drag the picture over the ground; Esc or Move again stops.');
    };
    $('underlayMeasure').onclick = () => {
        setMode(mode === 'measure' ? null : 'measure');
        if (mode) say('Click a point of the picture, then a second one a distance you know from it (the corners of a square).');
    };
    $('underlayFit').onclick = () => {
        const a = ctx.area(),
            u = current();
        if (!u) return;
        const { opacity: _o, shown: _s, ...fit } = fitToArea(a, u.w / u.h);
        setPicture(fit);
        place();
        ctx.saveSoon();
    };
    $('underlayWidth').onchange = () => {
        const u = current(),
            w = Number($('underlayWidth').value);
        if (!u || !(w > 0)) return;
        const s = scaleAbout(u, u, w / u.w);
        setPicture({ w: s.w, h: s.h });
        place();
        ctx.saveSoon();
    };
    $('underlayAngle').onchange = () => {
        const deg = Number($('underlayAngle').value);
        if (!current() || !Number.isFinite(deg)) return;
        setPicture({ angle: (deg * Math.PI) / 180 });
        place();
        ctx.saveSoon();
    };
}

/** The panel was opened: its fields as they are now. */
export function showUnderlay() {
    if (ctx) refreshPanel();
}

/** The panel was closed: a move or measure stops. */
export function hideUnderlay() {
    if (ctx && mode) setMode(null);
}
