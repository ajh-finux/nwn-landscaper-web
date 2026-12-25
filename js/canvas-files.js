// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// File work is ordered by the shared host, never by a competing guest save.
import { Area } from './area.js';
import { DESCENT_STARTERS, newAreaTextSettings, seedDescent, starterFloor } from './newarea.js';
import { api, failure } from './api.js';
import { flushSave, loadArea, noteOpen, unsaved } from './save.js';
import { sendArea } from './export.js';
import { shared } from './canvas-state.js';
const nameOf = name => {
    if (typeof name !== 'string' || !/^[a-z0-9_]{1,9}$/.test(name)) throw new Error('Area ID must use 1–9 lowercase letters (a–z), digits (0–9), or underscores (_).');
    return name;
};
async function json(url, options) {
    const r = await api(url, options);
    if (!r.ok) throw new Error(await failure(r));
    return r.json();
}
export async function mapFile(c, ctx) {
    if (!shared.host || !shared.connected) throw new Error('file operations require the connected host');
    const current = ctx.area();
    await flushSave();
    const saved = await json(`/api/area?name=${encodeURIComponent(current.name)}`);
    if (unsaved(current) || JSON.stringify(Area.fromJSON(saved).toJSON()) !== JSON.stringify(current.toJSON()))
        throw new Error('Current map is not safely saved; resolve the save before file operations');
    if (c.action === 'save') return { changed: false, saved: current.name };
    if (c.action === 'export') return { changed: false, report: await sendArea('export') };
    if (c.action === 'package')
        return {
            changed: false,
            package: await json(`/api/package?name=${encodeURIComponent(current.name)}&whole=${c.whole ? 1 : 0}`, { method: 'POST' }),
        };
    if (c.action === 'resource') {
        if (!['script', 'conversation', 'blueprint'].includes(c.resource) || !['create', 'save', 'delete', 'gear'].includes(c.operation))
            throw new Error('invalid resource operation');
        if (!/^[a-z0-9_]{1,16}$/.test(c.resref)) throw new Error('invalid resource resref');
        if (c.operation === 'delete' && c.confirm !== c.resref) throw new Error('confirm must equal the exact resource resref');
        const query = new URLSearchParams({ resref: c.resref });
        for (const key of ['from', 'kind', 'ext', 'name'])
            if (c[key]) {
                if (typeof c[key] !== 'string' || c[key].length > 160) throw new Error('invalid resource parameter');
                query.set(key, c[key]);
            }
        const routes = {
            script: { create: 'script', save: 'script-save', delete: 'script-delete' },
            conversation: { create: 'dialog', save: 'dialog-save', delete: 'dialog-delete' },
            blueprint: { create: 'new-blueprint', save: 'new-blueprint-edit', delete: 'new-blueprint-delete', gear: 'new-blueprint-gear' },
        };
        const route = routes[c.resource][c.operation];
        if (!route) throw new Error('unsupported operation for this resource');
        const body = c.resource === 'script' && c.operation === 'save' ? c.source : JSON.stringify(c.data || {});
        if (typeof body !== 'string' || body.length > 32768) throw new Error('resource command needs at most 32 KiB');
        return {
            changed: false,
            resource: c.resref,
            result: await json(`/api/${route}?${query}`, {
                method: 'POST',
                headers: { 'Content-Type': c.resource === 'script' ? 'text/plain' : 'application/json' },
                body,
            }),
        };
    }
    const name = nameOf(c.name);
    if (c.action === 'open') {
        if (c.catalog && name === current.name) return { changed: false };
        return { changed: true, replacement: await loadArea(name, !c.catalog, c.catalog ?? null) };
    }
    if (c.action === 'create') {
        if (!['flat', 'hills', 'rough', 'cave', 'interior', 'crypt', 'dungeon', 'descending-cave'].includes(c.start))
            throw new Error('invalid starting terrain');
        for (const n of [c.tiles, c.tilesY])
            if (!Number.isInteger(n) || n < 3 || n > 32) throw new Error('map dimensions must be 3–32 tiles');
        if (!Number.isFinite(c.base) || c.base < 0 || c.base > 100) throw new Error('base height must be 0–100 m');
        const starter = DESCENT_STARTERS[c.start];
        const a = Area.create(name, c.tiles, starter?.from ?? c.start, c.base, c.tilesY);
        if (starter) {
            if (!ctx.library.catalog.length) await ctx.library.load();
            seedDescent(a, starter, starterFloor(starter, ctx.library));
        }
        if (c.module) {
            if (!/^[a-zA-Z0-9_]{1,16}$/.test(c.module)) throw new Error('invalid module resref');
            a.module = c.module;
        }
        a.created = crypto.randomUUID();
        const meta = await ctx.thingsTool.loadMeta();
        a.settings = { ...structuredClone(meta.template || {}), tag: name, ...newAreaTextSettings(c.label, c.note) };
        delete a.settings._note;
        const result = await json(`/api/save?name=${name}&new=1`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(a.toJSON()),
        });
        return { changed: false, created: name, result };
    }
    if (c.action === 'copy') {
        const result = await json(`/api/copy?name=${name}&source=${encodeURIComponent(current.name)}`, {
            method: 'POST',
            headers: { 'X-Canvas-Host': shared.token },
        });
        return { changed: false, copied: name, result };
    }
    if (c.action === 'import') {
        const query = new URLSearchParams({ name });
        for (const key of ['area', 'source', 'upload'])
            if (c[key]) {
                if (typeof c[key] !== 'string' || c[key].length > 512) throw new Error('invalid import source');
                query.set(key, c[key]);
            }
        if (c.editorExport) {
            if (c.area || c.source || c.upload) throw new Error('Choose exactly one import source');
            query.set('editor_export', nameOf(c.editorExport));
        } else if (!c.area && !c.source) throw new Error('select an import source first');
        return { changed: false, imported: name, result: await json(`/api/import?${query}`, { method: 'POST' }) };
    }
    if (c.action === 'delete') {
        if (name === current.name) throw new Error('open another map before deleting this one');
        if (c.confirm !== name) throw new Error('confirm must equal the exact map name');
        const loaded = await api(`/api/area?name=${name}`);
        if (!loaded.ok) throw new Error(await failure(loaded));
        const base = loaded.headers.get('X-Landscaper-Version');
        return {
            changed: false,
            deleted: name,
            result: await json(`/api/area?name=${name}&base=${encodeURIComponent(base || 'none')}`, { method: 'DELETE' }),
        };
    }
    throw new Error('unsupported file action');
}
export function rememberMap(a) {
    noteOpen(a.name);
}
