// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { blendForSave, pinned } from './blend.js';
import { validRunBlend } from './paint-ownership.js';

// Plan the entire purge before touching the Area or its undo stack.
const fail = message => {
    throw new Error(message);
};
const int = Number.isSafeInteger;

// FNV-1a over UTF-16 bytes, stable across host and guest.
function fingerprint(value) {
    let hi = 0xcbf29ce4,
        lo = 0x84222325;
    const raw = JSON.stringify(value);
    for (let i = 0; i < raw.length; i++) {
        const u = raw.charCodeAt(i);
        for (const byte of [u & 255, u >>> 8]) {
            const n = (lo ^ byte) >>> 0,
                p = n * 435;
            hi = (Math.imul(hi, 435) + Math.floor(p / 4294967296) + (n << 8)) >>> 0;
            lo = p >>> 0;
        }
    }
    return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

// The relay accepts at most 8 MiB per acknowledgement, including snapshot,
// patch and result. Bound apply AND its immediate undo/redo without changing
// the existing patch format or mutating the live map to test its size.
const ACK_LIMIT = 8 * 1024 * 1024;
function jsonBytes(value) {
    const raw = JSON.stringify(value);
    let count = 0;
    for (const ch of raw) {
        const n = ch.codePointAt(0);
        count += n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4;
    }
    return count;
}
function checkPayload(a, before, materials, blend, palette, curves, objects, summary) {
    const after = { ...before, palette, paintCurves: curves, objects };
    const packed = blendForSave(blend);
    if (packed) after.blend = packed;
    else delete after.blend;
    const metadata = doc => {
        const { heights, materials, ...rest } = doc;
        return jsonBytes(rest);
    };
    const rect = { i0: a.nx, i1: -1, j0: a.ny, j1: -1 };
    for (let k = 0; k < materials.length; k++) {
        if (materials[k] === a.materials[k] && blend[k] === a.blend[k]) continue;
        const i = k % a.nx,
            j = (k - i) / a.nx;
        rect.i0 = Math.min(rect.i0, i);
        rect.i1 = Math.max(rect.i1, i);
        rect.j0 = Math.min(rect.j0, j);
        rect.j1 = Math.max(rect.j1, j);
    }
    let gridBytes = 4;
    for (let j = rect.j0; j <= rect.j1; j++)
        for (let i = rect.i0; i <= rect.i1; i++) {
            const k = j * a.nx + i;
            gridBytes += 2 + (blend !== a.blend ? 6 : 0) + JSON.stringify(a.heights[k]).length + Math.max(String(a.materials[k]).length, String(materials[k]).length);
        }
    // Base64 material buffers have identical lengths before and after.
    const size =
        Math.max(jsonBytes(before), jsonBytes(after)) + Math.max(metadata(before), metadata(after)) + gridBytes + jsonBytes(summary) + 4096;
    if (size >= ACK_LIMIT) return 'Atomic purge or undo would exceed the shared relay acknowledgement limit';
    return null;
}

export function prepareLegacyPurge(a, c, source) {
    const p = c.legacyPurge;
    if (
        c.type !== 'brush' ||
        c.tool !== 'paint' ||
        !p ||
        typeof p !== 'object' ||
        Object.keys(c).some(k => !['type', 'tool', 'legacyPurge', 'revision'].includes(k)) ||
        Object.keys(p).some(k => !['action', 'ground', 'scenery', 'grass', 'base'].includes(k)) ||
        !['preview', 'apply'].includes(p.action) ||
        typeof p.ground !== 'boolean' ||
        typeof p.scenery !== 'boolean' ||
        !(p.ground || p.scenery) ||
        !int(c.revision) ||
        c.revision < 0 ||
        (p.ground && (typeof p.grass !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(p.grass))) ||
        (p.action === 'preview' && Object.hasOwn(p, 'base'))
    )
        fail('Invalid legacy purge command');
    if (a.kind !== 'surface' || (source?.available && source.kind !== 'surface'))
        fail('Legacy purge is restricted to outdoor surface areas');
    if (!source || source.area !== a.name) fail('Legacy provenance unavailable or stale');
    const known = source.available === true && source.tiles === a.tiles && source.tilesY === a.tilesY;
    const options = { ground: p.ground, scenery: p.scenery, grass: p.ground ? p.grass : null };
    const before = a.toJSON({ exactObjects: true });
    const base = fingerprint([before, options, source]);
    if (p.action === 'apply' && p.base !== base) fail('Legacy purge preview is stale; preview again');
    const summary = {
        base,
        area: a.name,
        ...options,
        groundSamples: 0,
        underlaySamples: 0,
        protectedRoadSamples: 0,
        removed: [],
        ambiguous: [],
        note: source.note || '',
        primary: known && a.palette[0] === '@import:' + a.name ? a.palette[0] : null,
    };
    const remove = new Set(),
        grouped = new Set((a.groups || []).flatMap(g => g.members || []));
    const counts = new Map();
    for (const o of a.objects) counts.set(o.id, (counts.get(o.id) || 0) + 1);
    const prefix = '@import:' + a.name + ':';
    const trustedIds = known && Array.isArray(source.keys) && int(a.nextObjectId) && a.nextObjectId > source.keys.length;
    if (p.scenery)
        for (const o of a.objects) {
            if (typeof o.model !== 'string' || !o.model.startsWith('@import:')) continue;
            const identity = 'object:' + o.id;
            const item = { identity, model: o.model, x: o.x, y: o.y };
            const key = trustedIds && int(o.id) && o.id > 0 ? source.keys[o.id - 1] : null;
            let reason = '';
            if (grouped.has(identity)) reason = 'group member';
            else if (
                o.baked !== true ||
                o.appearance != null ||
                o.name ||
                o.tag ||
                Object.hasOwn(o, 'origin') ||
                Object.hasOwn(o, 'source')
            )
                reason = 'editable or explicit provenance requires review';
            else if (counts.get(o.id) !== 1 || !key || o.model !== prefix + key)
                reason = 'not a unique retained source identity (copy or unknown origin)';
            if (reason) summary.ambiguous.push({ ...item, reason });
            else {
                remove.add(o);
                summary.removed.push(item);
            }
        }
    let materials = a.materials,
        blend = a.blend,
        curves = a.paintCurves,
        palette = a.palette;
    if (p.ground && summary.primary) {
        const target = palette.includes(p.grass) ? palette.indexOf(p.grass) : palette.length;
        const owned = new Uint8Array(materials.length);
        curves = curves.map((curve, index) => {
            if (!Array.isArray(curve.runs)) fail('Invalid saved curve footprint');
            let last = 0,
                total = 0,
                changed = false;
            const runs = curve.runs.map(run => {
                if (!Array.isArray(run) || ![3, 4, 6].includes(run.length)) fail('Invalid saved curve run');
                const [start, count, under, over = palette.indexOf(curve.texture), underBlend = 0, overBlend = 0] = run;
                if (
                    ![start, count, under, over].every(int) ||
                    start < last ||
                    count < 1 ||
                    start + count > materials.length ||
                    under < -1 ||
                    under >= palette.length ||
                    over < 0 ||
                    over >= palette.length ||
                    !validRunBlend(underBlend, palette.length) ||
                    !validRunBlend(overBlend, palette.length)
                )
                    fail('Invalid saved curve run');
                last = start + count;
                total += count;
                if (total > 100000) fail('Invalid saved curve footprint size');
                if (under >= 0 && over === 0)
                    for (let k = start; k < last; k++)
                        if (materials[k] === over && blend[k] === overBlend) owned[k] = 1;
                if (under !== 0) return run;
                changed = true;
                summary.underlaySamples += count;
                return run.length === 6
                    ? [start, count, target, over, underBlend === pinned(0) ? pinned(target) : underBlend, overBlend]
                    : [start, count, target, ...run.slice(3)];
            });
            return changed ? { ...curve, runs, version: 'legacy-' + base + '-' + index } : curve;
        });
        materials = materials.slice();
        blend = blend.slice();
        for (let i = 0; i < materials.length; i++) {
            if (materials[i] !== 0) continue;
            if (owned[i]) summary.protectedRoadSamples++;
            else {
                materials[i] = target;
                if (blend[i] === pinned(0)) blend[i] = pinned(target);
                summary.groundSamples++;
            }
        }
        if (summary.groundSamples || summary.underlaySamples) {
            if (target >= 255) fail('Texture palette is full');
            if (target === palette.length) palette = [...palette, p.grass];
        } else {
            materials = a.materials;
            blend = a.blend;
            curves = a.paintCurves;
        }
    }
    if (p.ground && !summary.primary)
        summary.note = [summary.note, 'No verified primary imported ground; ground left unchanged'].filter(Boolean).join('. ');
    if (jsonBytes(summary) + 4096 >= ACK_LIMIT) fail('Legacy preview exceeds the shared relay limit');
    const changed = !!(remove.size || summary.groundSamples || summary.underlaySamples);
    const objects = remove.size ? a.objects.filter(o => !remove.has(o)) : a.objects;
    const blocked = changed && checkPayload(a, before, materials, blend, palette, curves, objects, summary);
    if (blocked) {
        summary.blocked = blocked;
        if (p.action === 'apply') fail(blocked);
    }
    const edit = () => {
        if (materials !== a.materials) a.materials.set(materials);
        if (blend !== a.blend) a.blend.set(blend);
        a.paintCurves = curves;
        a.palette = palette;
        if (remove.size) a.objects = objects;
    };
    edit.noop = !changed;
    return { preview: p.action === 'preview', edit, summary };
}

export function assertLegacyPurgeAccess({ readOnly, disconnected, pending, revision, catalogue }, command) {
    if (readOnly) fail('This map is read-only');
    if (disconnected) fail('Shared map is disconnected');
    if (pending) fail('Finish or cancel the pending edit before purging');
    if (command && command.revision !== revision) fail('Map revision changed; preview again');
    if (
        command?.legacyPurge?.ground &&
        !catalogue?.some(t => t.id === command.legacyPurge.grass && String(t.category).toLowerCase() === 'grass')
    )
        fail('Choose a grass texture from the catalogue');
}
