// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The underlay's pictures (underlay.js), several to an area: `area.underlays` is `[{ id, order, x, y, w, h, angle, opacity, shown,
// name?, look?, note? }]`, the lowest `order` drawn first. A `look` picture is one to match (a photo of the place it should feel
// like), not laid on the ground; `note` says what to take from it. Both are for whoever builds the area, an AI too (the MCP's
// references). Each picture's bytes the engine keeps beside the area (/api/underlay?picture=<id>);
// picture `main` is the one file an area had before there could be several, so an area saved then opens as it was, and one with
// only that picture saves as before (its `underlay` key). Every change is the `picture` command (commands.js), one undo step.

/** The most pictures an area keeps (the engine's limit too: underlay.rs PICTURES_MAX). */
export const PICTURES_MAX = 16;
/** The picture an area had before there could be several. */
export const MAIN = 'main';
const ID = /^[a-z0-9]{1,16}$/;
/** Whether `s` is a picture's id. */
export const isPictureId = s => typeof s === 'string' && ID.test(s);

const finite = v => Number.isFinite(v);
/** The longest note a picture keeps. */
export const NOTE_MAX = 500;
const FIELDS = ['x', 'y', 'w', 'h', 'angle', 'opacity'];

/** Picture record `u` as kept: its fields checked, or null when it isn't one. */
function picture(u, id = u?.id, order = u?.order) {
    if (!u || typeof u !== 'object' || !isPictureId(id) || !Number.isSafeInteger(order)) return null;
    if (!FIELDS.every(k => finite(u[k])) || !(u.w > 0 && u.h > 0)) return null;
    const r = {
        id,
        order,
        x: u.x,
        y: u.y,
        w: u.w,
        h: u.h,
        angle: u.angle,
        opacity: Math.min(1, Math.max(0, u.opacity)),
        shown: u.shown !== false,
    };
    if (typeof u.name === 'string' && u.name) r.name = u.name.slice(0, 120);
    if (u.look === true) r.look = true;
    if (typeof u.note === 'string' && u.note.trim()) r.note = u.note.slice(0, NOTE_MAX);
    return r;
}

/** The pictures of a save `o`, lowest first: its `underlays`, or the one `underlay` an area saved before them had. */
export function readPictures(o) {
    if (Array.isArray(o?.underlays)) {
        const ids = new Set(),
            out = [];
        for (const u of o.underlays) {
            const r = picture(u);
            if (!r || ids.has(r.id)) continue;
            ids.add(r.id);
            out.push(r);
        }
        return out.sort((p, q) => p.order - q.order || (p.id < q.id ? -1 : 1)).slice(0, PICTURES_MAX);
    }
    const one = o?.underlay && typeof o.underlay === 'object' ? picture({ angle: 0, opacity: 0.6, ...o.underlay }, MAIN, 0) : null;
    return one ? [one] : [];
}

/** What a save keeps of `pictures`: none, the one `underlay` an area had (as before: only picture `main`, unnamed), or `underlays`. */
export function picturesForSave(pictures) {
    if (!pictures.length) return { underlay: null };
    const [u] = pictures;
    if (pictures.length === 1 && u.id === MAIN && !u.name && !u.look && !u.note)
        return { underlay: { x: u.x, y: u.y, w: u.w, h: u.h, angle: u.angle, opacity: u.opacity, shown: u.shown } };
    return { underlays: pictures };
}

/** Brings `area.underlays` to what a save reads back. Returns whether it changed anything. */
export function tidyPictures(area) {
    if (Array.isArray(area.underlays) && !area.underlays.length) return false;
    const read = readPictures({ underlays: area.underlays });
    if (Array.isArray(area.underlays) && JSON.stringify(read) === JSON.stringify(area.underlays)) return false;
    area.underlays = read;
    return true;
}

/** Refuses a `picture` command that isn't one: its shape only. */
export function checkPictureCommand(cmd) {
    if (!isPictureId(cmd.id)) throw new Error("a picture's id is 1 to 16 small letters or digits");
    if (cmd.action === 'put') {
        if (!cmd.value || typeof cmd.value !== 'object') throw new Error('put takes a value');
        const v = cmd.value;
        const flag = k => k === 'shown' || k === 'look',
            text = k => k === 'name' || k === 'note';
        for (const k of [...FIELDS, 'shown', 'name', 'look', 'note'])
            if (k in v && (flag(k) ? typeof v[k] !== 'boolean' : text(k) ? typeof v[k] !== 'string' : !finite(v[k])))
                throw new Error(`a picture's ${k} isn't one`);
        if (('w' in v && !(v.w > 0)) || ('h' in v && !(v.h > 0))) throw new Error("a picture's size is over 0");
    } else if (cmd.action === 'move') {
        if (cmd.before !== null && !isPictureId(cmd.before)) throw new Error('move takes before: a picture id or null');
    } else if (cmd.action !== 'remove') throw new Error(`no picture action ${cmd.action}`);
}

/** Applies a `picture` command; never refuses one checkPictureCommand passed. A put of a picture not there adds it on top (when
 *  its value has a place, and the area has room); a remove or move of one not there does nothing. Returns `{ picture }`. */
export function applyPictureCommand(area, cmd) {
    const list = readPictures({ underlays: area.underlays });
    const old = list.find(u => u.id === cmd.id);
    if (cmd.action === 'put') {
        if (old) {
            const r = picture({ ...old, ...cmd.value }, old.id, old.order);
            if (!r) return { picture: null };
            area.underlays = list.map(u => (u === old ? r : u));
            return { picture: r };
        }
        if (list.length >= PICTURES_MAX) return { picture: null };
        const r = picture({ angle: 0, opacity: 0.6, shown: true, ...cmd.value }, cmd.id, Math.max(-1, ...list.map(u => u.order)) + 1);
        if (!r) return { picture: null };
        area.underlays = [...list, r];
        return { picture: r };
    }
    if (!old) return { picture: null };
    if (cmd.action === 'remove') {
        area.underlays = list.filter(u => u !== old);
        return { picture: old };
    }
    const rest = list.filter(u => u !== old),
        k = cmd.before === null ? rest.length : rest.findIndex(u => u.id === cmd.before);
    if (k < 0 || cmd.before === old.id) return { picture: null };
    rest.splice(k, 0, old);
    area.underlays = rest.map((u, order) => (u.order === order ? u : { ...u, order }));
    return { picture: area.underlays.find(u => u.id === old.id) };
}

/** A new picture's id: random, so two editors of a live session don't pick the same. */
export function newPictureId() {
    const bytes = new Uint8Array(5);
    globalThis.crypto.getRandomValues(bytes);
    return `p${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Of the engine's picture files `files` (ids), those nothing in `area` can bring back: no picture of it names them, nor any
 *  step its undo or redo holds. Only those may be deleted: a removed picture's file stays while Ctrl+Z can restore it. */
export function prunable(area, files) {
    const named = new Set((area.underlays ?? []).map(u => u.id));
    const steps = [...(area.undoStack ?? []), ...(area.redoStack ?? []), area.undoBase];
    for (const s of steps) for (const u of Array.isArray(s?.meta?.underlays) ? s.meta.underlays : []) named.add(u?.id);
    return files.filter(id => !named.has(id));
}
