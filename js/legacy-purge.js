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

// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Clearing an imported outdoor area of its original tiles: their ground picture painted over with grass, and the scenery the
// import cut from the tiles taken out. Ported from ajh-finux's legacy tile purge (legacy-purge.js), re-expressed as one command
// (`legacyPurge`, commands.js) that carries the plan it applies: the samples and the objects, by id and model. planPurge works
// the plan out from the area and the engine's record of the import (`/api/legacy-tiles`); applyPurge applies it, and only
// where the area still holds what the plan saw, so a replay makes the same area and a live session's later edits are kept.
//
// The builder's own work stays: their textures, the roads' and streams' paint (what a curve put down, and what it keeps of the
// ground under it is rebased to the grass, so moving or removing it can't bring the old ground back), heights, water, doors,
// things, and every object not proven to be one of the tiles' own.

/** The id the import gives an area's ground picture in its palette, and the start of its tile objects' models. */
export const IMPORT = '@import:';
/** A texture id as the library gives them. */
const TEXTURE_ID = /^[A-Za-z0-9_.-]{1,64}$/;

/** The import name `a`'s ground picture is from (its palette's first entry, as an import writes it), or null. */
export function importOf(a) {
    const p = a.palette[0];
    if (typeof p !== 'string' || !p.startsWith(IMPORT)) return null;
    const name = p.slice(IMPORT.length);
    return /^[A-Za-z0-9_]{1,32}$/.test(name) ? name : null;
}

/** Why `a` can't be cleared, or null. */
export function purgeRefusal(a) {
    if (!a) return 'no area is open';
    if (a.kind !== 'surface') return 'only an outdoor area: an interior or underground one keeps its tiles';
    if (!importOf(a)) return "this area wasn't imported from a tileset";
    return null;
}

/** A second texture's palette index in blend word `b` (low byte), when it shows (its weight, the high byte, isn't 0). */
const second = b => (b >> 8 ? b & 255 : -1);
const swapSecond = (b, m, g) => (second(b) === m ? (b & 0xff00) | g : b);

/** Sample runs `[[first, count], ...]` of the ascending keys `keys`. */
function runsOf(keys) {
    const out = [];
    for (const k of keys) {
        const t = out.at(-1);
        if (t && t[0] + t[1] === k) t[1]++;
        else out.push([k, 1]);
    }
    return out;
}

/** A curve paint run's samples ([first, count, under paint, under blend, own paint, own blend?], roads.js paintRuns) with
 *  palette index `m` in it, under the curve or its own. */
const runHas = (run, m) => run[2] === m || second(run[3]) === m || run[4] === m || second(run[5] ?? 0) === m;

/**
 * The plan for area `a`, from `source` (the engine's `/api/legacy-tiles` answer for its import) and `opts` `{ grass, scenery }`
 * (`grass`: a texture id to paint over the ground picture, or null to leave it). Returns `{ refused }`, or the plan:
 * - `command`: the `legacyPurge` command that applies it (null when there is nothing to do);
 * - `ground`: samples painted over (`samples`), of them under a road or stream (`curved`), and curves rebased (`curves`, ids);
 * - `removed`: `[{ id, model, key, x, y }]`, the tiles' objects taken out; `kept`: `[{ id, model, why }]`, the import's
 *   objects that stay because they can't be proven the tiles' own;
 * - `note`: what the engine said of its record, if anything.
 */
export function planPurge(a, source, { grass = null, scenery = false } = {}) {
    const refused = purgeRefusal(a);
    if (refused) return { refused };
    if (grass === null && !scenery) return { refused: 'choose the ground, the scenery or both' };
    if (grass !== null && !TEXTURE_ID.test(grass)) return { refused: 'choose a grass texture' };
    const name = importOf(a);
    if (!source || source.name !== name) return { refused: "the engine's record of the import didn't come" };
    if (source.available !== true) return { refused: source.note || 'the engine kept no record of this import' };
    if (source.kind !== 'surface') return { refused: 'the original is an interior or underground area: it keeps its tiles' };
    if (source.tiles !== a.tiles || source.tilesY !== a.tilesY) return { refused: 'the area is no longer the size it was imported at' };
    const plan = { ground: { samples: 0, curved: 0, curves: [] }, removed: [], kept: [], note: source.note || '' };
    const cmd = { type: 'legacyPurge', from: IMPORT + name, grass, samples: [], objects: [] };
    if (grass !== null) {
        const m = 0;
        const keys = [];
        for (let k = 0; k < a.materials.length; k++) if (a.materials[k] === m || second(a.blend[k]) === m) keys.push(k);
        const listed = new Uint8Array(a.materials.length);
        for (const k of keys) listed[k] = 1;
        const under = new Uint8Array(a.materials.length);
        for (const c of a.curves) {
            if (!Array.isArray(c.runs)) continue;
            let touched = false;
            for (const run of c.runs)
                for (let k = run[0]; k < run[0] + run[1]; k++) {
                    under[k] = 1;
                    if (runHas(run, m)) {
                        touched = true;
                        // (a road over the ground picture: its sample is rebased with it)
                        if (!listed[k]) {
                            listed[k] = 1;
                            keys.push(k);
                        }
                    }
                }
            if (touched) plan.ground.curves.push(c.id);
        }
        keys.sort((p, q) => p - q);
        for (const k of keys) {
            if (a.materials[k] === m || second(a.blend[k]) === m) plan.ground.samples++;
            if (under[k]) plan.ground.curved++;
        }
        cmd.samples = runsOf(keys);
        if (keys.length && !a.canPaint(grass)) return { refused: 'the area has no room for another texture (255 at most)' };
    }
    if (scenery) {
        const prefix = `${IMPORT}${name}:`;
        const keys = Array.isArray(source.keys) ? source.keys : null;
        // (ids are given once: with the counter past the import's, an id the import gave can't have been given again)
        const trusted = !!keys && int(a.nextObjectId) && a.nextObjectId > keys.length;
        const count = new Map();
        for (const o of a.objects) count.set(o.id, (count.get(o.id) ?? 0) + 1);
        for (const o of a.objects) {
            if (typeof o.model !== 'string' || !o.model.startsWith(IMPORT)) continue;
            const item = { id: o.id, model: o.model, x: o.x, y: o.y };
            let why = '';
            if (!o.model.startsWith(prefix)) why = "another import's";
            else if (o.baked !== true || o.name || o.tag) why = 'made a placeable';
            else if (!trusted) why = source.note || "the import's record of its objects can't be read";
            else if (!int(o.id) || o.id < 1 || o.id > keys.length || count.get(o.id) !== 1 || o.model !== prefix + keys[o.id - 1])
                why = 'a copy, or not from the tiles';
            if (why) plan.kept.push({ ...item, why });
            else {
                plan.removed.push({ ...item, key: keys[o.id - 1] });
                cmd.objects.push({ id: o.id, model: o.model });
            }
        }
    }
    plan.command = cmd.samples.length || cmd.objects.length ? cmd : null;
    return plan;
}

/** Refuses `cmd`, a `legacyPurge` command, before it changes anything: on anything but an outdoor area, or not as planPurge
 *  makes them (and the texture with no room left in the palette, when it would be needed). */
export function checkPurge(a, cmd) {
    if (a.kind !== 'surface') throw new Error('only an outdoor area can lose its original tiles');
    if (typeof cmd.from !== 'string' || !cmd.from.startsWith(IMPORT)) throw new Error('a purge names the ground picture it paints over');
    if (cmd.grass !== null && (typeof cmd.grass !== 'string' || !TEXTURE_ID.test(cmd.grass))) throw new Error('a purge paints a texture');
    if (!Array.isArray(cmd.samples) || !Array.isArray(cmd.objects)) throw new Error('a purge lists its samples and objects');
    let last = 0;
    for (const r of cmd.samples) {
        if (!Array.isArray(r) || r.length !== 2 || !int(r[0]) || !int(r[1]) || r[0] < last || r[1] < 1 || r[0] + r[1] > a.materials.length)
            throw new Error("a purge's samples are runs [first, count] in order, on the area");
        last = r[0] + r[1];
    }
    if (cmd.grass !== null && cmd.samples.length && !a.canPaint(cmd.grass))
        throw new Error('the area has no room for another texture (255 at most)');
    for (const o of cmd.objects) if (!int(o?.id) || typeof o.model !== 'string') throw new Error("a purge's objects are { id, model }");
}

/**
 * Applies `cmd`, a `legacyPurge` command (`{ from, grass, samples, objects }`, planPurge's), to area `a`: on the samples listed,
 * the ground picture (palette id `from`) painted `grass`, as the first texture or the second, and in each curve's paint what it
 * keeps there, under it and its own, the same; the objects listed taken out where one of that id still has that model. Returns
 * `{ rect, removed, samples }` for the view.
 */
export function applyPurge(a, cmd) {
    const n = a.materials.length;
    const listed = new Uint8Array(n);
    for (const r of cmd.samples) listed.fill(1, r[0], r[0] + r[1]);
    const m = a.palette.indexOf(cmd.from);
    let rect = null,
        samples = 0;
    if (m >= 0 && cmd.grass !== null && cmd.samples.length) {
        // (added only when something takes it: a plan replayed on ground painted over since leaves the palette as it was)
        let g = a.palette.indexOf(cmd.grass);
        const grassIndex = () => {
            if (g < 0) g = a.materialIndex(cmd.grass);
            return g;
        };
        for (let k = 0; k < n; k++) {
            if (!listed[k] || (a.materials[k] !== m && second(a.blend[k]) !== m)) continue;
            const gi = grassIndex();
            if (a.materials[k] === m) a.materials[k] = gi;
            a.blend[k] = swapSecond(a.blend[k], m, gi);
            samples++;
            const i = k % a.nx,
                j = (k - i) / a.nx;
            rect = rect
                ? { i0: Math.min(rect.i0, i), i1: Math.max(rect.i1, i), j0: Math.min(rect.j0, j), j1: Math.max(rect.j1, j) }
                : { i0: i, i1: i, j0: j, j1: j };
        }
        // Each curve's paint on those samples rebased the same: what it shows still matches what it put down (so it still owns
        // it), and lifting it puts back grass, not the old ground. New records, as roads.js caches a curve's runs by identity.
        a.curves = a.curves.map(c => {
            if (!Array.isArray(c.runs) || !c.runs.some(run => runHas(run, m))) return c;
            const runs = [];
            for (const run of c.runs)
                for (let k = run[0]; k < run[0] + run[1]; k++) {
                    let [um, ub, om, ob] = [run[2], run[3], run[4], run[5] ?? 0];
                    if (listed[k] && runHas(run, m)) {
                        const gi = grassIndex();
                        if (um === m) um = gi;
                        if (om === m) om = gi;
                        ub = swapSecond(ub, m, gi);
                        ob = swapSecond(ob, m, gi);
                    }
                    const t = runs.at(-1);
                    if (t && t[0] + t[1] === k && t[2] === um && t[3] === ub && t[4] === om && (t[5] ?? 0) === ob) t[1]++;
                    else runs.push(ob ? [k, 1, um, ub, om, ob] : [k, 1, um, ub, om]);
                }
            return { ...c, runs };
        });
    }
    const gone = new Map(cmd.objects.map(o => [o.id, o.model]));
    const removed = [];
    if (gone.size)
        a.objects = a.objects.filter(o => {
            const out = gone.get(o.id) === o.model && o.baked === true;
            if (out) removed.push(o);
            return !out;
        });
    return { rect, removed, samples };
}
