// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Design layers: Draw's curves (roads, streams, lakes, coasts, cliffs, forest edges, waterfalls) and the underlay's pictures
// sorted into named layers, each shown or hidden, locked or not, in an order. ajh-finux's authoring layers (Finux contributors),
// from his fork's authoring-layers.js and layer-panel.js, on this editor's edit commands.
//
// An area's `layers` is `[{ id, name, order, items, hidden?, locked? }]`, the panel's top first (lowest `order`). An item is
// `curve:<id>` or `picture:<id>` (underlay.js), in one layer at most; one in none is in no layer, shown and free. A hidden layer's
// lines and pictures aren't drawn and its curves can't be picked; a locked one's are drawn but can't be picked or changed. Hiding
// is design organisation only: what a curve did to the ground stays, and an export makes the area as if no layer were hidden.
//
// Every change is the `layer` command (commands.js), one undo step, never refused once checkLayerCommand passed it: in a live
// session someone else's may find the area changed, and then does what still can be done, the same in every editor. Every
// command ends with tidy(), which reads the layers as a save is and drops items no longer in the area.

import { checkPictureCommand } from './pictures.js';
import * as dm from './dmath.js';

/** The most layers an area keeps. */
export const LAYERS_MAX = 64;
/** The longest layer name. */
export const LAYER_NAME_MAX = 80;
/** The most items one command moves (an area's curves and pictures, and room). */
export const ITEMS_MAX = 4096;

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const ITEM = /^(?:curve:(?:[1-9]\d{0,8})|picture:[a-z0-9]{1,16})$/;

/** Whether `s` names a layer item: `curve:<id>` or `picture:<id>`. */
export const isItem = s => typeof s === 'string' && ITEM.test(s);
/** Whether `s` is a layer's id. */
export const isLayerId = s => typeof s === 'string' && ID.test(s);

/** Name `name` as a layer keeps it (trimmed, one line), or throws a line saying what it must be. */
export function layerName(name) {
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
    if (!n || n.length > LAYER_NAME_MAX) throw new Error(`A layer's name is 1 to ${LAYER_NAME_MAX} characters.`);
    return n;
}

const byOrder = (p, q) => p.order - q.order || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0);

/** The layers in a save's `value` that can be read, top first; none for an area saved before layers. A record that isn't one is
 *  left out, and an item another layer already has. Orders are kept as written (a revert puts them back one by one). */
export function readLayers(value) {
    if (!Array.isArray(value)) return [];
    const ids = new Set(),
        taken = new Set(),
        out = [];
    const ok = value
        .filter(l => l && typeof l === 'object' && isLayerId(l.id) && Number.isSafeInteger(l.order))
        .sort(byOrder)
        .slice(0, LAYERS_MAX);
    for (const l of ok) {
        if (ids.has(l.id)) continue;
        let name;
        try {
            name = layerName(l.name);
        } catch {
            continue;
        }
        const items = Array.isArray(l.items) ? [...new Set(l.items.filter(isItem))].filter(m => !taken.has(m)) : [];
        for (const m of items) taken.add(m);
        ids.add(l.id);
        const r = { id: l.id, name, order: l.order, items };
        if (l.hidden === true) r.hidden = true;
        if (l.locked === true) r.locked = true;
        out.push(r);
    }
    return out;
}

/** A test of whether item `item` is in `area` now. */
export function presence(area) {
    const curves = new Set((area.curves ?? []).map(c => `curve:${c.id}`)),
        pictures = new Set((area.underlays ?? []).map(u => `picture:${u.id}`));
    return item => curves.has(item) || pictures.has(item);
}

/** Brings `area.layers` to what the area holds: read as a save is, each item there and in one layer. Run at the end of every
 *  command, so every editor of a live session holds the same. Returns whether it changed anything. */
export function tidy(area) {
    if (Array.isArray(area.layers) && !area.layers.length) return false;
    const read = readLayers(area.layers);
    let changed = !Array.isArray(area.layers) || JSON.stringify(read) !== JSON.stringify(area.layers);
    const there = presence(area);
    const next = read.map(l => {
        const items = l.items.filter(there);
        if (items.length === l.items.length) return l;
        changed = true;
        return { ...l, items };
    });
    if (changed) area.layers = next;
    return changed;
}

/** The layer item `item` is in, or null. */
export const layerOf = (area, item) => area?.layers?.find(l => l.items.includes(item)) ?? null;

/** Whether item `item` is drawn: in no layer, or in a shown one. */
export const itemShown = (area, item) => !layerOf(area, item)?.hidden;

/** Whether item `item` can be picked and changed: in no layer, or in one shown and not locked. */
export function itemFree(area, item) {
    const l = layerOf(area, item);
    return !l || (!l.hidden && !l.locked);
}

/** Curve `c` as a layer item. */
export const curveItem = c => `curve:${c.id}`;
/** Picture `u` as a layer item. */
export const pictureItem = u => `picture:${u.id}`;

/** A new layer's id: random, so two editors of a live session don't make the same one (the command still makes it unique). */
export function newLayerId() {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    return `l${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The next name to offer: "Layer 1", "Layer 2"... one no layer has. */
export function nextLayerName(area) {
    const names = new Set((area?.layers ?? []).map(l => l.name));
    let n = 1;
    while (names.has(`Layer ${n}`)) n++;
    return `Layer ${n}`;
}

const ACTIONS = new Set(['create', 'rename', 'remove', 'show', 'lock', 'move', 'put']);

/** Refuses a `layer` command that isn't one: its shape only, which every editor reads the same. */
export function checkLayerCommand(cmd) {
    if (!ACTIONS.has(cmd.action)) throw new Error(`no layer action ${cmd.action}`);
    if (cmd.action === 'put') {
        if (cmd.id !== null && !isLayerId(cmd.id)) throw new Error("a layer's id is 1 to 40 letters, digits, - or _ (null: none)");
        if (!Array.isArray(cmd.items) || !cmd.items.length || cmd.items.length > ITEMS_MAX)
            throw new Error(`a put moves 1 to ${ITEMS_MAX} items`);
        if (!cmd.items.every(isItem)) throw new Error('an item is a curve: or picture: identity');
        return;
    }
    if (!isLayerId(cmd.id)) throw new Error("a layer's id is 1 to 40 letters, digits, - or _");
    if (cmd.action === 'create' || cmd.action === 'rename') layerName(cmd.name);
    if (cmd.action === 'create' && cmd.items !== undefined && (!Array.isArray(cmd.items) || !cmd.items.every(isItem)))
        throw new Error('an item is a curve: or picture: identity');
    if ((cmd.action === 'show' && typeof cmd.hidden !== 'boolean') || (cmd.action === 'lock' && typeof cmd.locked !== 'boolean'))
        throw new Error('show takes hidden, lock takes locked: true or false');
    if (cmd.action === 'move' && cmd.before !== null && !isLayerId(cmd.before)) throw new Error('move takes before: a layer id or null');
}

/** `layers` renumbered 0, 1, 2... in their order. */
const renumber = layers => layers.map((l, order) => (l.order === order ? l : { ...l, order }));

/** Moves `items` into layer `to` (a layer record, or null for none), each from wherever it is; an item in a locked layer, or not
 *  in the area, stays where it is. Into a locked layer, none moves. Returns the layers after and how many moved. */
function putItems(area, layers, to, items) {
    if (to?.locked) return { layers, moved: 0 };
    const there = presence(area),
        want = new Set();
    for (const m of items) {
        const from = layers.find(l => l.items.includes(m));
        if (!there(m) || from?.locked || from?.id === (to?.id ?? undefined) || (!from && !to)) continue;
        want.add(m);
    }
    if (!want.size) return { layers, moved: 0 };
    const out = layers.map(l => {
        let items2 = l.items.filter(m => !want.has(m));
        if (to && l.id === to.id) items2 = [...items2, ...[...want].filter(m => !items2.includes(m))];
        return items2.length === l.items.length && !(to && l.id === to.id) ? l : { ...l, items: items2 };
    });
    return { layers: out, moved: want.size };
}

/**
 * Applies a `layer` command. It never refuses one that checkLayerCommand passed: a create whose id is taken takes the next free
 * one; a change to a layer no longer there does nothing; a rename, move or remove of a locked layer does nothing (unlock it
 * first), as does a put into or out of one. Returns `{ layer }`: the layer made or changed, or null; and `moved` for a put.
 */
export function applyLayerCommand(area, cmd) {
    area.layers = readLayers(area.layers);
    const layers = area.layers;
    if (cmd.action === 'create') {
        if (layers.length >= LAYERS_MAX) return { layer: null };
        let id = cmd.id;
        for (let n = 2; layers.some(l => l.id === id); n++) id = `${cmd.id.slice(0, 36)}-${n}`;
        // (a new layer goes on top)
        const l = { id, name: layerName(cmd.name), order: 0, items: [] };
        let next = renumber([l, ...layers]);
        let moved = 0;
        if (cmd.items?.length) ({ layers: next, moved } = putItems(area, next, next[0], cmd.items));
        area.layers = next;
        return { layer: next[0], moved };
    }
    if (cmd.action === 'put') {
        const to = cmd.id === null ? null : layers.find(l => l.id === cmd.id);
        if (cmd.id !== null && !to) return { layer: null, moved: 0 };
        const { layers: next, moved } = putItems(area, layers, to, cmd.items);
        area.layers = next;
        return { layer: to ? next.find(l => l.id === to.id) : null, moved };
    }
    const l = layers.find(x => x.id === cmd.id);
    if (!l) return { layer: null };
    const change = patch => {
        const r = { ...l, ...patch };
        for (const k of ['hidden', 'locked']) if (!r[k]) delete r[k];
        area.layers = layers.map(x => (x === l ? r : x));
        return { layer: r };
    };
    switch (cmd.action) {
        case 'show':
            return change({ hidden: cmd.hidden });
        case 'lock':
            return change({ locked: cmd.locked });
        case 'rename':
            return l.locked ? { layer: null } : change({ name: layerName(cmd.name) });
        case 'remove':
            // (its items stay in the area, in no layer)
            if (l.locked) return { layer: null };
            area.layers = renumber(layers.filter(x => x !== l));
            return { layer: l };
        case 'move': {
            if (l.locked || cmd.before === l.id) return { layer: null };
            const rest = layers.filter(x => x !== l),
                k = cmd.before === null ? rest.length : rest.findIndex(x => x.id === cmd.before);
            if (k < 0) return { layer: null };
            rest.splice(k, 0, l);
            area.layers = renumber(rest);
            return { layer: area.layers.find(x => x.id === l.id) };
        }
    }
    return { layer: null };
}

// --- Layer files -------------------------------------------------------------------------------------------------------------

/** A layer file's `format`, and its extension. */
export const LAYER_FORMAT = 'ls-layer';
export const LAYER_EXT = '.ls-layer.json';
/** The version this editor writes; a file of a newer one is refused, naming it. */
export const LAYER_VERSION = 1;
/** The largest layer file read, and the most curves and pictures in one. */
export const LAYER_FILE_MAX = 48 << 20;
export const LAYER_CURVES_MAX = 512;
export const LAYER_PICTURES_MAX = 16;

/** The fields a curve keeps that the area makes from it again (its stack's paint and heights, its water): left out of a layer
 *  file, which keeps what the builder drew. */
const MADE = new Set([
    'id',
    'runs',
    'heights',
    'bandRuns',
    'bandHeights',
    'bed',
    'water',
    'bandBed',
    'bandKept',
    'carried',
    'kept',
    'trees',
    'owned',
    'lip',
]);

/** Curve `c` as a layer file keeps it: what the builder drew, none of what drawing it made in the area. */
export function curveForFile(c) {
    return structuredClone(Object.fromEntries(Object.entries(c).filter(([k]) => !MADE.has(k))));
}

/** Layer `layer` of `area` as a layer file's JSON (pictures: `[{ ...record, mime, data (base64) }]`, given by the caller, which
 *  fetches them). Hidden or locked, a layer exports whole: hiding is organisation, not deletion. */
export function layerFile(area, layer, pictures = [], madeBy = '') {
    const ids = new Set(layer.items);
    return {
        format: LAYER_FORMAT,
        version: LAYER_VERSION,
        madeBy,
        from: { area: area.name ?? '', sizeX: area.sizeX, sizeY: area.sizeY },
        layer: { name: layer.name, ...(layer.hidden && { hidden: true }), ...(layer.locked && { locked: true }) },
        curves: area.curves.filter(c => ids.has(curveItem(c))).map(curveForFile),
        pictures,
    };
}

/** Reads a layer file's text: its JSON checked for shape, else throws a line saying what is wrong. Curves are checked for what
 *  they are when imported (planLayerImport), pictures' bytes when sent to the engine. */
export function readLayerFile(text) {
    if (typeof text !== 'string' || text.length > LAYER_FILE_MAX) throw new Error(`A layer file is at most ${LAYER_FILE_MAX >> 20} MB.`);
    let v;
    try {
        v = JSON.parse(text);
    } catch {
        throw new Error("That isn't a layer file: it isn't JSON.");
    }
    if (!v || typeof v !== 'object' || v.format !== LAYER_FORMAT) throw new Error(`That isn't a layer file (${LAYER_EXT}).`);
    if (!Number.isInteger(v.version) || v.version < 1) throw new Error("The layer file's version isn't one.");
    if (v.version > LAYER_VERSION)
        throw new Error(`The layer file is version ${v.version}; this editor reads up to ${LAYER_VERSION}: update it.`);
    layerName(v.layer?.name);
    if (!Array.isArray(v.curves) || v.curves.length > LAYER_CURVES_MAX)
        throw new Error(`A layer file holds at most ${LAYER_CURVES_MAX} curves.`);
    if (!Array.isArray(v.pictures) || v.pictures.length > LAYER_PICTURES_MAX)
        throw new Error(`A layer file holds at most ${LAYER_PICTURES_MAX} pictures.`);
    for (const c of v.curves) if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error("A curve in the layer file isn't one.");
    for (const p of v.pictures) {
        if (!p || typeof p !== 'object' || typeof p.data !== 'string' || !pictureFits(p))
            throw new Error("A picture in the layer file isn't one.");
        // (checked as the import's edit will check it, before any bytes are sent: a refused edit would leave them on the engine)
        try {
            checkPictureCommand({ action: 'put', id: 'p', value: pictureValue(p) });
        } catch (e) {
            throw new Error(`A picture in the layer file isn't one: ${e.message}.`);
        }
    }
    return v;
}

const finite = (...v) => v.every(Number.isFinite);
/** What of a layer file's picture `p` its place is: the fields a `picture` command takes, those it has. */
export const pictureValue = p => Object.fromEntries(PICTURE_FIELDS.filter(k => k in p).map(k => [k, p[k]]));
const PICTURE_FIELDS = ['x', 'y', 'w', 'h', 'angle', 'opacity', 'shown', 'name'];
/** Whether picture record `p` has a place: its middle, a size over 0 and a turn. */
export const pictureFits = p => finite(p.x, p.y, p.w, p.h) && p.w > 0 && p.h > 0 && (p.angle === undefined || Number.isFinite(p.angle));

/** Whether every anchor of curve `c` lies inside an area `sizeX` by `sizeY` metres. */
const inside = (c, sizeX, sizeY) =>
    Array.isArray(c.anchors) &&
    c.anchors.length > 0 &&
    c.anchors.every(p => finite(p?.x, p?.y) && p.x >= 0 && p.y >= 0 && p.x <= sizeX && p.y <= sizeY);

/** The textures curve `c` paints with. */
const texturesOf = c => [
    ...(typeof c.texture === 'string' ? [c.texture] : []),
    ...(Array.isArray(c.mix?.textures) ? c.mix.textures.map(t => (typeof t === 'string' ? t : t?.id)).filter(Boolean) : []),
    ...(Array.isArray(c.anchors) ? c.anchors.flatMap(p => (typeof p?.section?.texture === 'string' ? [p.section.texture] : [])) : []),
];

/**
 * What importing layer file `v` into `area` does: `{ curves (curve commands, in the file's order), pictures (records still to be
 * given ids), refused: [lines] }`. A curve that doesn't fit is left out with a line saying why: one with anchors outside the area,
 * one painting with a texture `hasTexture` says this editor hasn't got. Its paint and heights are made again by drawing it here.
 */
export function planLayerImport(area, v, hasTexture = () => true) {
    const curves = [],
        refused = [];
    for (const [k, c] of v.curves.entries()) {
        const noun = `${c.shape ?? String(c.featureKind ?? 'curve').replace('-', ' ')} ${k + 1}`;
        if (!inside(c, area.sizeX, area.sizeY)) {
            refused.push(`${noun}: it lies outside this area.`);
            continue;
        }
        const missing = texturesOf(c).filter(t => !hasTexture(t));
        if (missing.length) {
            refused.push(`${noun}: no texture ${[...new Set(missing)].join(', ')} here.`);
            continue;
        }
        const { closed, ...rest } = curveForFile(c);
        curves.push({ ...rest, ...(closed && { closed }), type: 'curve' });
    }
    const pictures = [];
    for (const [k, p] of v.pictures.entries()) {
        const half = dm.hypot(p.w, p.h) / 2;
        if (p.x + half < 0 || p.y + half < 0 || p.x - half > area.sizeX || p.y - half > area.sizeY) {
            refused.push(`picture ${k + 1}: it lies outside this area.`);
            continue;
        }
        pictures.push(p);
    }
    return { curves, pictures, refused };
}
