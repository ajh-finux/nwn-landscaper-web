// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An NWN area being sculpted: its size in tiles and its heights in metres
// on landscaper's walkmesh sample grid (0.625 m, 16 cells a 10 m tile).
// Rows run from the south edge (NWN y = 0) north; each row west to east,
// the order `landscaper export` reads.

import { generateHeightMap } from './noise.js';
import { readGroups } from './persistent-groups.js';
import { defaultAtmosphere, copyPreset, PRESETS } from './atmosphere.js';

export const TILE = 10;
export const DEFAULT_TEXTURE = 'grassMedium';
export const SPACING = 0.625;
const SAMPLES_PER_TILE = TILE / SPACING;
// landscaper's slope limit: a sample is walkable if no neighbour rises more
// than this over one spacing (normal z >= 0.64, about 50 degrees).
export const WALKABLE_NZ = 0.64;
export const MAX_RISE = (SPACING * Math.sqrt(1 - WALKABLE_NZ * WALKABLE_NZ)) / WALKABLE_NZ;
// Water deeper than this can't be walked (landscaper's SHALLOW).
export const SHALLOW = 0.5;
// A cave starts as rock this high over its floor; its tops (from VOID_BELOW
// under the roof up) are void, drawn black (landscaper's VOID_BELOW).
export const CAVE_ROCK = 6;
export const VOID_BELOW = 0.3;

/** An area being edited: its ground (heights and textures on a 0.625 m grid), and the objects, water, entrances, things and
 *  settings on it, with undo. Saved and sent to the engine as JSON (toJSON, fromJSON). */
export class Area {
    /** `tiles` across (west to east), `tilesY` up (south to north). */
    constructor(name, tiles, heights, materials, palette, tilesY = tiles) {
        this.name = name;
        this.tiles = tiles;
        this.tilesY = tilesY;
        // Samples across and up (rows from the south, nx a row), and metres.
        this.nx = tiles * SAMPLES_PER_TILE + 1;
        this.ny = tilesY * SAMPLES_PER_TILE + 1;
        this.sizeX = tiles * TILE;
        this.sizeY = tilesY * TILE;
        this.heights = heights ?? new Float32Array(this.nx * this.ny);
        // The painted texture of each sample: an index into `palette`
        // (texture ids from the library catalog).
        this.materials = materials ?? new Uint8Array(this.nx * this.ny);
        this.paintCurves = [];
        this.palette = palette ?? [DEFAULT_TEXTURE];
        // Light and fog (see atmosphere.js).
        this.atmosphere = defaultAtmosphere();
        // Bodies of water, each filled from sample (i, j) to `level`; and
        // each sample's water level from them (NaN: dry), as landscaper
        // floods them.
        this.water = [];
        // Baked shadows' strength, 0 (none) to 1.
        this.shadow = 0.6;
        // Cave entrances (entrance.js), each with an `id` that tags its door (`<area>_ent<id>`), and the next id to give.
        // An id is never given twice or changed: transitions and scripts name the door by its tag (the engine refuses an
        // export that reuses a taken-out entrance's id). So the counter only goes up: undo puts entrances back with their
        // ids but leaves it as it is.
        this.entrances = [];
        this.entranceNextId = 1;
        // Placeables: { id, model, appearance, x, y, z, bearing, scale,
        // solid, baked }; baked: false is a real placeable (object mode).
        this.objects = [];
        this.nextObjectId = 1;
        // Creatures, waypoints, triggers, sounds... (things.js): { id, kind, blueprint, x, y, bearing, outline, tag, name,
        // vars, fields }. And the area's own settings (scripts, weather, music...): null until set.
        this.things = [];
        this.nextThingId = 1;
        this.settings = null;
        // An imported area's own objects, as the editor changed them: { removed: ["Creature List:3"], moved: { "Placeable List:7": { x, y, bearing } } }.
        this.originals = { removed: [], moved: {}, edited: {} };
        this.groups = [];
        // 'surface', 'underground' (a cave dug out of rock up to `roof`) or
        // 'interior' (rooms cut out of a solid mass, the same way).
        this.kind = 'surface';
        this.roof = null;
        // Metres of headroom the roof keeps over the floor everywhere (null: one flat roof, so a floor that drops gets more).
        this.clearance = null;
        // The NWN module it is exported into (another area's, to link them).
        this.module = name;
        this.waterLevel = new Float32Array(this.nx * this.ny).fill(NaN);
        // An id given when the area is made (New), kept in its saves: the engine refuses a save whose `created` differs from
        // its saved copy's, which is another area of the same name made since (from another tab or computer). null for an
        // area made before ids, or by the engine (an import).
        this.created = null;
        this.undoStack = [];
        this.redoStack = [];
    }

    /** Palette index of a texture id, adding it if new. */
    materialIndex(id) {
        let k = this.palette.indexOf(id);
        if (k < 0) {
            if (this.palette.length >= 255) throw new Error('at most 255 textures in one area');
            this.palette.push(id);
            k = this.palette.length - 1;
        }
        return k;
    }

    /** Whether texture `id` can be painted here: the area has it already, or room for one more (255 at most, as materials
     *  are bytes). materialIndex() throws otherwise. */
    canPaint(id) {
        return this.palette.includes(id) || this.palette.length < 255;
    }

    /** A new area; its ground (or a cave's floor) at `base` metres: start
     *  high to dig valleys and canyons down into it. */
    static create(name, tiles, start, base = 5, tilesY = tiles) {
        const area = new Area(name, tiles, undefined, undefined, undefined, tilesY);
        area.created = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
        const { nx, ny } = area;
        if (start === 'interior') {
            // A solid mass with walls of stone; rooms are cut out of it.
            area.kind = 'interior';
            area.roof = base + CAVE_ROCK;
            area.heights.fill(area.roof);
            area.palette = ['wallFieldstone'];
            area.atmosphere = copyPreset(PRESETS.find(p => p.id === 'indoors'));
            area.shadow = 0.6;
        } else if (start === 'cave') {
            // Solid rock to dig out: its floor at the base, its roof above.
            area.kind = 'underground';
            area.roof = base + CAVE_ROCK;
            area.heights.fill(area.roof);
            area.palette = ['rock'];
            area.atmosphere = copyPreset(PRESETS.find(p => p.id === 'cave'));
            area.shadow = 0.7;
        } else if (start === 'flat') {
            area.heights.fill(base);
        } else {
            // Rolling or rough hills from the upstream fBm noise, scaled to metres.
            const rough = start === 'rough';
            const noise = generateHeightMap({
                seed: Math.floor(Math.random() * 100000),
                width: nx,
                height: ny,
                octaves: rough ? 6 : 4,
                persistence: rough ? 0.5 : 0.4,
                lacunarity: 2.1,
                scale: (rough ? 70 : 140) / SPACING,
            });
            const amplitude = rough ? 14 : 6;
            for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) area.heights[j * nx + i] = base + noise[j * nx + i] * amplitude;
        }
        return area;
    }

    /** The sample nearest to area metres `x`, `y`: `{ i, j }`, clamped to the area. */
    sampleAt(x, y) {
        return {
            i: Math.min(Math.max(Math.round(x / SPACING), 0), this.nx - 1),
            j: Math.min(Math.max(Math.round(y / SPACING), 0), this.ny - 1),
        };
    }

    /** The texture id painted at the sample nearest to area metres `x`, `y`. */
    textureAt(x, y) {
        const { i, j } = this.sampleAt(x, y);
        return this.palette[this.materials[j * this.nx + i]];
    }

    /** Height at area metres (bilinear, clamped). */
    heightAt(x, y) {
        const n = this.nx;
        const fx = Math.min(Math.max(x / SPACING, 0), n - 1);
        const fy = Math.min(Math.max(y / SPACING, 0), this.ny - 1);
        const i = Math.min(Math.floor(fx), n - 2),
            j = Math.min(Math.floor(fy), this.ny - 2);
        const tx = fx - i,
            ty = fy - j;
        const h = this.heights;
        const a = h[j * n + i] + (h[j * n + i + 1] - h[j * n + i]) * tx;
        const b = h[(j + 1) * n + i] + (h[(j + 1) * n + i + 1] - h[(j + 1) * n + i]) * tx;
        return a + (b - a) * ty;
    }

    /** Each body's samples: joined to its own (4-connected) through samples
     *  lower than its level, within its bounds if it has them ([i0, j0, i1,
     *  j1]: an imported area's water stays where its tiles drew it). */
    flood(body) {
        const n = this.nx,
            rows = this.ny,
            h = this.heights,
            wet = new Uint8Array(n * rows);
        if (body.i < 0 || body.j < 0 || body.i >= n || body.j >= rows) return wet;
        const [i0, j0, i1, j1] = body.bounds ?? [0, 0, n - 1, rows - 1];
        const stack = [body.j * n + body.i];
        while (stack.length) {
            const k = stack.pop();
            const x = k % n,
                y = (k / n) | 0;
            if (wet[k] || h[k] >= body.level || x < i0 || x > i1 || y < j0 || y > j1) continue;
            wet[k] = 1;
            if (x > 0) stack.push(k - 1);
            if (x + 1 < n) stack.push(k + 1);
            if (y > 0) stack.push(k - n);
            if (y + 1 < rows) stack.push(k + n);
        }
        return wet;
    }

    /** Recomputes waterLevel from the bodies (after the ground or water changed). */
    floodWater() {
        const level = this.waterLevel.fill(NaN);
        for (const b of this.water) {
            const wet = this.flood(b);
            for (let k = 0; k < wet.length; k++) {
                if (wet[k] && !(level[k] >= b.level)) level[k] = b.level;
            }
        }
    }

    /** The body of water over sample (i, j), if any (the highest). */
    bodyAt(i, j) {
        const k = j * this.nx + i;
        let best = null;
        for (const b of this.water) if (this.flood(b)[k] && (!best || b.level > best.level)) best = b;
        return best;
    }

    /** Water depth over sample (i, j) (0 when dry). */
    depth(i, j) {
        const k = j * this.nx + i,
            l = this.waterLevel[k];
        return Number.isNaN(l) ? 0 : l - this.heights[k];
    }

    /** Whether sample (i, j) is a cave's void (rock at its roof). */
    void(i, j) {
        return this.enclosed() && this.heights[j * this.nx + i] >= this.roof - VOID_BELOW;
    }

    /** With a `clearance`, the roof follows the floor: each sample's ceiling is the nearest open ground's height plus the
     *  clearance, and the rock is cut down to it (as landscaper's fit_ceiling does). `ceiling` is each sample's roof and
     *  `shown` the heights with the rock cut down; null for one flat roof. */
    ceilingFit() {
        if (!this.enclosed() || !(this.clearance > 0)) return null;
        const { nx, ny, heights: h } = this,
            n = nx * ny,
            roof = this.roof;
        // (the two work arrays are kept between calls: the view fits the ceiling again on every frame of a stroke)
        if (this.fitWork?.from.length !== n) this.fitWork = { from: new Int32Array(n), queue: new Int32Array(n) };
        const { from, queue } = this.fitWork;
        from.fill(-1);
        let head = 0,
            tail = 0;
        for (let k = 0; k < n; k++)
            if (h[k] < roof - VOID_BELOW) {
                from[k] = k;
                queue[tail++] = k;
            }
        // Breadth first from all the open ground at once, the neighbours east, west, north, south in turn: this order decides
        // which of two open samples at the same distance gives the rock its ceiling, so it stays the same.
        while (head < tail) {
            const k = queue[head++],
                i = k % nx,
                f = from[k];
            if (i + 1 < nx && from[k + 1] < 0) {
                from[k + 1] = f;
                queue[tail++] = k + 1;
            }
            if (i > 0 && from[k - 1] < 0) {
                from[k - 1] = f;
                queue[tail++] = k - 1;
            }
            if (k + nx < n && from[k + nx] < 0) {
                from[k + nx] = f;
                queue[tail++] = k + nx;
            }
            if (k >= nx && from[k - nx] < 0) {
                from[k - nx] = f;
                queue[tail++] = k - nx;
            }
        }
        const ceiling = new Float32Array(n),
            shown = new Float32Array(h);
        for (let k = 0; k < n; k++) {
            ceiling[k] = from[k] < 0 ? roof : h[from[k]] + this.clearance;
            if (h[k] >= roof - VOID_BELOW) shown[k] = Math.min(ceiling[k], h[k]);
        }
        return { ceiling, shown };
    }

    /** A cave or an interior: dug out of a mass, its tops void, no sky. */
    enclosed() {
        return this.kind === 'underground' || this.kind === 'interior';
    }

    /** Whether ground at sample (i, j) is walkable by landscaper's rule. */
    walkable(i, j) {
        const n = this.nx,
            h = this.heights,
            z = h[j * n + i];
        if (this.depth(i, j) > SHALLOW || this.void(i, j)) return false;
        if (i > 0 && Math.abs(h[j * n + i - 1] - z) > MAX_RISE) return false;
        if (i < n - 1 && Math.abs(h[j * n + i + 1] - z) > MAX_RISE) return false;
        if (j > 0 && Math.abs(h[(j - 1) * n + i] - z) > MAX_RISE) return false;
        if (j < this.ny - 1 && Math.abs(h[(j + 1) * n + i] - z) > MAX_RISE) return false;
        return true;
    }

    // Undo: a snapshot of heights and paint before each stroke.
    snapshot() {
        return {
            h: this.heights.slice(),
            m: this.materials.slice(),
            curves: this.paintCurves,
            p: this.palette.slice(),
            w: this.water.map(b => ({ ...b })),
            e: this.entrances.map(e => ({ ...e })),
            o: this.objects.map(o => ({ ...o })),
            t: structuredClone(this.things),
            s: structuredClone(this.settings),
            r: structuredClone(this.originals),
            groups: structuredClone(this.groups),
            c: this.clearance,
            a: structuredClone(this.atmosphere),
            sh: this.shadow,
            roof: this.roof,
            module: this.module,
        };
    }
    restore(s) {
        this.heights.set(s.h);
        this.materials.set(s.m);
        this.paintCurves = s.curves ?? [];
        this.palette = s.p.slice();
        this.water = s.w.map(b => ({ ...b }));
        this.entrances = s.e.map(e => ({ ...e }));
        this.objects = s.o.map(o => ({ ...o }));
        this.things = structuredClone(s.t ?? []);
        this.settings = structuredClone(s.s ?? null);
        this.originals = structuredClone(s.r ?? { removed: [], moved: {}, edited: {} });
        this.groups = structuredClone(s.groups ?? []);
        // (the Descent tool sets the ceiling height with its floors)
        if ('c' in s) this.clearance = s.c;
        if (s.a) this.atmosphere = structuredClone(s.a);
        if ('sh' in s) this.shadow = s.sh;
        if ('roof' in s) this.roof = s.roof;
        if ('module' in s) this.module = s.module;
        this.floodWater();
    }

    /**
     * Gives the entrances their ids when they have none (an area saved before ids): each its place in the list plus one, the
     * number its door's tag already had, so no tag changes. `next`: the counter saved with the area; it is raised past
     * every id there is, never lowered.
     */
    giveEntranceIds(next = 1) {
        const used = new Set(this.entrances.map(e => e.id).filter(id => Number.isInteger(id) && id > 0));
        let top = Math.max(0, ...used);
        this.entrances.forEach((e, k) => {
            if (Number.isInteger(e.id) && e.id > 0) return;
            // (one without an id among ones with: its place when free, else a new one)
            e.id = used.has(k + 1) ? ++top : k + 1;
            used.add(e.id);
            top = Math.max(top, e.id);
        });
        this.entranceNextId = Math.max(Number.isInteger(next) ? next : 1, top + 1);
    }

    /** A new entrance's id: the counter's, which then moves on. */
    newEntranceId() {
        return this.entranceNextId++;
    }

    /** The tag of entrance `e`'s door, as the engine tags it (`entrance::door_tag`). */
    doorTag(e) {
        return `${this.name}_ent${e.id}`;
    }

    /** One undo step: the area as it is now, or `before` (a snapshot() taken earlier, for a change confirmed later). */
    beginStroke(before = this.snapshot()) {
        this.undoStack.push(before);
        if (this.undoStack.length > 40) this.undoStack.shift();
        this.redoStack = [];
    }

    undo() {
        if (!this.undoStack.length) return false;
        this.redoStack.push(this.snapshot());
        this.restore(this.noteChange(this.undoStack.pop()));
        return true;
    }

    redo() {
        if (!this.redoStack.length) return false;
        this.undoStack.push(this.snapshot());
        this.restore(this.noteChange(this.redoStack.pop()));
        return true;
    }

    /**
     * What going back to snapshot `s` changes, in `lastChange`, for the view to redraw only that: `rect`, the samples whose
     * height or paint differ (i0..i1, j0..j1; null when none do, the whole area when the ceiling height differs); `heights`,
     * those whose height differs (the shadows follow the heights, not the paint); `entrances`, the ones added, taken out or
     * changed (their dark mouths are in the shadows); and `shadow`, whether the shadows' strength differs. Returns `s`.
     */
    noteChange(s) {
        const { nx, heights: h, materials: m } = this;
        const grow = (r, i, j) => {
            if (!r) return { i0: i, i1: i, j0: j, j1: j };
            if (i < r.i0) r.i0 = i;
            if (i > r.i1) r.i1 = i;
            if (j < r.j0) r.j0 = j;
            r.j1 = j;
            return r;
        };
        let rect = null,
            heights = null;
        for (let k = 0; k < h.length; k++) {
            if (h[k] === s.h[k] && m[k] === s.m[k]) continue;
            const i = k % nx,
                j = (k - i) / nx;
            rect = grow(rect, i, j);
            if (h[k] !== s.h[k]) heights = grow(heights, i, j);
        }
        if ('c' in s && s.c !== this.clearance) rect = { i0: 0, i1: nx - 1, j0: 0, j1: this.ny - 1 };
        const key = e => JSON.stringify(e),
            was = new Set(s.e.map(key)),
            now = new Set(this.entrances.map(key));
        const entrances = [...s.e.filter(e => !now.has(key(e))), ...this.entrances.filter(e => !was.has(key(e)))];
        this.lastChange = { rect, heights, entrances, shadow: 'sh' in s && s.sh !== this.shadow };
        return s;
    }

    // Saved in the browser between sessions.
    toJSON() {
        return {
            name: this.name,
            tiles: this.tiles,
            tilesY: this.tilesY,
            heights: toBase64(new Uint8Array(this.heights.buffer, this.heights.byteOffset, this.heights.byteLength)),
            materials: toBase64(this.materials),
            palette: this.palette,
            ...(this.paintCurves.length ? { paintCurves: this.paintCurves } : {}),
            atmosphere: this.atmosphere,
            water: this.water,
            shadow: this.shadow,
            entrances: this.entrances,
            objects: this.objects,
            nextObjectId: this.nextObjectId,
            kind: this.kind,
            roof: this.roof,
            clearance: this.clearance,
            module: this.module,
            things: this.things,
            nextThingId: this.nextThingId,
            entranceNextId: this.entranceNextId,
            settings: this.settings,
            originals: this.originals,
            ...(this.groups.length ? { groups: this.groups } : {}),
            created: this.created,
        };
    }

    static fromJSON(o) {
        const heights = new Float32Array(fromBase64(o.heights).buffer);
        const materials = o.materials ? fromBase64(o.materials) : undefined;
        const area = new Area(o.name, o.tiles, heights, materials, o.palette, o.tilesY ?? o.tiles);
        if (Array.isArray(o.paintCurves)) area.paintCurves = o.paintCurves;
        if (o.atmosphere) area.atmosphere = o.atmosphere;
        if (typeof o.shadow === 'number') area.shadow = o.shadow;
        if (o.entrances) area.entrances = o.entrances;
        area.giveEntranceIds(o.entranceNextId);
        if (o.objects) area.objects = o.objects;
        if (o.kind) {
            area.kind = o.kind;
            area.roof = o.roof;
            area.clearance = o.clearance ?? null;
        }
        if (o.module) area.module = o.module;
        if (typeof o.created === 'string' && o.created) area.created = o.created;
        if (Array.isArray(o.things)) area.things = o.things;
        area.nextThingId = o.nextThingId ?? Math.max(0, ...area.things.map(x => x.id ?? 0)) + 1;
        if (o.settings) area.settings = o.settings;
        area.groups = readGroups(o.groups);
        if (o.originals)
            area.originals = { removed: o.originals.removed ?? [], moved: o.originals.moved ?? {}, edited: o.originals.edited ?? {} };
        area.nextObjectId = o.nextObjectId ?? Math.max(0, ...area.objects.map(x => x.id ?? 0)) + 1;
        if (o.water) {
            area.water = o.water;
            area.floodWater();
        }
        return area;
    }
}

function toBase64(bytes) {
    if (bytes.toBase64 && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.toBase64();
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    return btoa(bin);
}

function fromBase64(text) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return bytes;
}
