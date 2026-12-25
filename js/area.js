// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An NWN area being sculpted: its size in tiles and its heights in metres
// on landscaper's walkmesh sample grid (0.625 m, 16 cells a 10 m tile).
// Rows run from the south edge (NWN y = 0) north; each row west to east,
// the order `landscaper export` reads.

import { createAuthoringLayers } from './authoring-layers.js';
import { buildingPlacementKey, readBuildingPlacements } from './landscaper-building-placement.js';
import { Band, BAND } from './band.js';
import { blendForSave, blendFromSave } from './blend.js';
import { generateHeightMap } from './noise.js';
import { readGroups as readFinuxGroups } from './persistent-groups.js';
import { readGroups, tidy as tidyGroups } from './groups.js';
import { defaultAtmosphere, copyPreset, PRESETS } from './atmosphere.js';
import { validCurves, CURVES_MAX } from './roads.js';
import { curvesForSave, curvesFromSave } from './streams.js';
import { checkBridge, BRIDGES_MAX } from './bridges.js';
import { readLayers, tidy as tidyLayers } from './layers.js';
import { readPictures, picturesForSave } from './pictures.js';
import { readLayout, slotEdited } from './geomorph.js';
import * as dm from './dmath.js';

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
// Water shallower than this is dry ground to walk and paint (landscaper's WET_DEPTH): the game draws it almost clear, so it reads
// as dry. Its surface is still drawn (surfaceLevel), so a shore isn't cut along the cells where the shallows begin.
export const WET_DEPTH = 0.15;

/** `surface` (levels, NaN: none) into `out` with the samples under less than WET_DEPTH dry: what can be walked and painted. */
export function dryShallows(surface, heights, out) {
    for (let k = 0; k < surface.length; k++) out[k] = surface[k] - heights[k] < WET_DEPTH ? NaN : surface[k];
    return out;
}
// A cave starts as rock this high over its floor; its tops (from VOID_BELOW
// under the roof up) are void, drawn black (landscaper's VOID_BELOW).
export const CAVE_ROCK = 6;
export const VOID_BELOW = 0.3;
// A sample cell rising more than this (m) in an interior is a wall, which the game draws upright (landscaper's WALL_RISE).
export const WALL_RISE = 1.5;

/** How far (m east, m north) the view moves sample (i, j)'s vertex of an interior's `heights` (nx a row, ny rows) so its walls
 *  stand upright on the room's edge, as the game draws them (landscaper's Heightmap::upright): a wall's top goes onto its foot's
 *  line. [0, 0] elsewhere, and for a top with a foot each way (a wall a sample thick), which can't go to both. */
export function uprightShift(heights, nx, ny, i, j) {
    const k = j * nx + i,
        h = heights[k];
    const axis = (lower, higher, d) => {
        const down = lower && h - heights[k - d] > WALL_RISE,
            up = higher && h - heights[k + d] > WALL_RISE;
        return up && !down ? SPACING : down && !up ? -SPACING : 0;
    };
    return [axis(i > 0, i < nx - 1, 1), axis(j > 0, j < ny - 1, nx)];
}

/** Whether sample (i, j) of an interior's `heights` is a wall's foot: a neighbour's top moved onto it (uprightShift). The view
 *  paints a face between feet and tops all in the top's paint, as the game does: the wall is one paint down to the floor. */
export function uprightFoot(heights, nx, ny, i, j) {
    const onto = (di, dj, d) =>
        i + di >= 0 &&
        i + di < nx &&
        j + dj >= 0 &&
        j + dj < ny &&
        uprightShift(heights, nx, ny, i + di, j + dj)[d] === -(di + dj) * SPACING;
    return onto(1, 0, 0) || onto(-1, 0, 0) || onto(0, 1, 1) || onto(0, -1, 1);
}

// A chasm drops this far under its rim (the nearest ground that isn't chasm), and ground more than CHASM_BELOW under its rim is in
// it: nobody walks there. Its walls fade to black, all black from CHASM_DARK of the way down (landscaper's CHASM_DEPTH,
// CHASM_BELOW and CHASM_DARK).
export const CHASM_DEPTH = 20;
export const CHASM_BELOW = 0.3;
export const CHASM_DARK = 0.65;
// A tile's main lights are rows 0 to MAX_LIGHT of lightcolor.2da (the game's TILE_MAIN_LIGHT_COLOR_*; lights.js).
export const MAX_LIGHT = 31;
// Undo keeps this many steps.
export const UNDO_STEPS = 40;
/** Rough hills' patches of too steep ground smaller than this many samples (about 16 m²) are smoothed away (Area.easeSpecks). */
const SPECK = 40;
// What undo brings back besides the ground's grids (heights, paint, chasm). Not `entranceNextId` (see the constructor).
export const UNDO_FIELDS = [
    buildingPlacementKey,
    'palette',
    'water',
    'entrances',
    'objects',
    'things',
    'settings',
    'originals',
    'clearance',
    'atmosphere',
    'export',
    'shadow',
    'ambience',
    'lights',
    'bridges',
    'groups',
    'groupPolicy',
    'paintCurves',
    'authoringLayers',
    'roof',
    'module',
    'curves',
    'layers',
    'underlays',
    'layout',
];

/** How bright a chasm wall is `t` of the way down (0 at the rim, 1 at the floor), in the game's colours: the fade landscaper
 *  bakes into its walls (shared.rs, chasm_fade). */
export function chasmFade(t) {
    return dm.pow(Math.max(0, 1 - t / CHASM_DARK), 1.6);
}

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
        this.extraJSON = {};
        this[buildingPlacementKey] = [];
        this.authoringLayers = null;
        this.palette = palette ?? [DEFAULT_TEXTURE];
        // Each sample's second texture and its weight (blend.js): the second's palette index in the low byte, its weight (0 to
        // 255, 0: none) in the high one, so the bytes are the file's and the engine's interleaved [second, weight].
        this.blend = new Uint16Array(this.nx * this.ny);
        // Light and fog (see atmosphere.js).
        this.atmosphere = defaultAtmosphere();
        // What the export builds (exportsettings.js; null: the defaults, or an older save's ground and download in atmosphere),
        // and what the last export measured (its hak's bytes, seconds and the settings it was made with).
        this.export = null;
        this.lastExport = null;
        // Bodies of water, each filled from sample (i, j) to `level`; and
        // each sample's water level from them (NaN: dry), as landscaper
        // floods them.
        this.water = [];
        // The samples that drop away into a chasm (1), as a mask in the heights' order; null: none. Their heights stay as they
        // were (filling a chasm in brings the ground back); what is drawn and exported is chasmFit's.
        this.chasm = null;
        // Baked shadows' strength, 0 (none) to 1; null: the engine's default (an import's file sets none).
        this.shadow = 0.6;
        // Each tile's two main lights (the Light tool, lights.js): [light1, light2], rows of lightcolor.2da, tiles in rows from
        // the south, each west to east; null: all off (black).
        this.lights = null;
        // Cave entrances (entrance.js), each with an `id` that tags its door (`<area>_ent<id>`), and the next id to give.
        // An id is never given twice or changed: transitions and scripts name the door by its tag (the engine refuses an
        // export that reuses a taken-out entrance's id). So the counter only goes up: undo puts entrances back with their
        // ids but leaves it as it is.
        this.entrances = [];
        this.entranceNextId = 1;
        // Placeables: { id, model, appearance, x, y, z, bearing, scale,
        // solid, baked, walkTop, walkSurface }; baked: false is a real placeable (object mode); walkTop: walked on (setWalkTop).
        this.objects = [];
        this.nextObjectId = 1;
        // Particles baked into the tiles on export (the Ambience tool, ambience.js): { kind, x, y, z, scale, seed, bearing }.
        this.ambience = [];
        // Creatures, waypoints, triggers, sounds... (things.js): { id, kind, blueprint, x, y, bearing, outline, tag, name,
        // vars, fields }. And the area's own settings (scripts, weather, music...): null until set.
        this.things = [];
        this.nextThingId = 1;
        // The Draw tool's curves: roads (roads.js) { id, featureKind, anchors, width, texture | mix, runs } and streams
        // (streams.js) { id, featureKind, anchors, width, depth, level?, bed, water }. Ids as things' are given.
        this.curves = [];
        this.nextCurveId = 1;
        // Bridges (Draw > Bridge, bridges.js): { id, from, to, width, deck, style, rails }. Ids as curves' are given.
        this.bridges = [];
        this.nextBridgeId = 1;
        // What opening it left out, to say once it shows (app.js setArea); never saved.
        this.openNotes = [];
        this.settings = null;
        // Pictures laid flat over the ground to trace over (underlay.js, pictures.js): where each lies { id, order, x, y, w, h,
        // angle, opacity, shown, name? }; the engine keeps the pictures themselves.
        this.underlays = [];
        // Design layers (layers.js): [{ id, name, order, items: ['curve:3', 'picture:main'], hidden?, locked? }], top first.
        this.layers = [];
        // The geomorph layout it was generated from (geomorph.js validLayout), kept for rerolls: null when none.
        this.layout = null;
        // An imported area's own objects, as the editor changed them: { removed: ["Creature List:3"], moved: { "Placeable List:7": { x, y, bearing } } }.
        this.originals = { removed: [], moved: {}, edited: {} };
        // Saved groups (groups.js): [{ id, name, members: ['object:3', 'thing:7', 'original:Door List:2'] }], the first member what
        // the group turns round.
        this.groups = [];
        this.groupPolicy = null;
        // 'surface', 'underground' (a cave dug out of rock up to `roof`) or
        // 'interior' (rooms cut out of a solid mass, the same way).
        this.kind = 'surface';
        this.roof = null;
        // Metres of headroom the roof keeps over the floor everywhere (null: one flat roof, so a floor that drops gets more).
        this.clearance = null;
        // The NWN module it is exported into (another area's, to link them).
        this.module = name;
        this.waterLevel = new Float32Array(this.nx * this.ny).fill(NaN);
        // The water's surface over each sample (NaN: none), the shallows under WET_DEPTH included (landscaper's surface_level):
        // the view draws the water from it, so the shore is where the ground comes up through it, not the cells' edges.
        this.surfaceLevel = new Float32Array(this.nx * this.ny).fill(NaN);
        // An id given when the area is made (New), kept in its saves: the engine refuses a save whose `created` differs from
        // its saved copy's, which is another area of the same name made since (from another tab or computer). null for an
        // area made before ids, or by the engine (an import).
        this.created = null;
        // How the area was made, for Open's list (openlist.js originText): { kind: 'new' | 'showcase' | 'file', from }, set when it is
        // made and never changed. null: not recorded (an older area, or an import, whose engine note says where it came from).
        this.origin = null;
        // Undo and redo: steps of the old values of what each changed (beginStroke), and the grids and fields as they were
        // when the last one began, to find what the next one changes (settle). null until the first step.
        this.undoStack = [];
        this.redoStack = [];
        this.undoBase = null;
        // The band of ground round it (band.js), shown past its edge in the game (a cave's past its open edges). And its undo
        // base, as undoBase is the area's.
        this.band = null;
        this.bandBase = null;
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
            if (rough) {
                // Smoothed, then stretched back to the hills' whole height (the smoothing can take the top off a peak).
                area.easeSpecks(SPECK);
                const h = area.heights,
                    low = h.reduce((m, v) => Math.min(m, v), Infinity),
                    high = h.reduce((m, v) => Math.max(m, v), -Infinity);
                for (let k = 0; k < h.length; k++) h[k] = base + ((h[k] - low) / (high - low)) * amplitude;
            }
        }
        area.band = Band.fill(area);
        return area;
    }

    /** Smooths away each patch of ground too steep to walk smaller than `most` samples, and the ground round it, until none is
     *  left: rough noise scatters them over walkable slopes, and NWN's route search gets lost among the holes they leave in the
     *  walkmesh (the path check's "too winding" tiles and blocked routes). Larger steep ground stays as it is. */
    easeSpecks(most) {
        const { nx, ny, heights: h } = this;
        for (let pass = 0; pass < 12; pass++) {
            const seen = new Uint8Array(nx * ny),
                ease = new Uint8Array(nx * ny);
            let any = false;
            for (let start = 0; start < nx * ny; start++) {
                if (seen[start] || this.walkable(start % nx, Math.floor(start / nx))) continue;
                const patch = [start],
                    stack = [start];
                seen[start] = 1;
                while (stack.length) {
                    const k = stack.pop(),
                        i = k % nx,
                        j = (k - i) / nx;
                    for (const q of [i > 0 && k - 1, i < nx - 1 && k + 1, j > 0 && k - nx, j < ny - 1 && k + nx]) {
                        if (q === false || seen[q] || this.walkable(q % nx, Math.floor(q / nx))) continue;
                        seen[q] = 1;
                        patch.push(q);
                        stack.push(q);
                    }
                }
                if (patch.length >= most) continue;
                any = true;
                for (const k of patch) {
                    const i = k % nx,
                        j = (k - i) / nx;
                    for (let dj = -1; dj <= 1; dj++)
                        for (let di = -1; di <= 1; di++)
                            if (i + di >= 0 && i + di < nx && j + dj >= 0 && j + dj < ny) ease[k + dj * nx + di] = 1;
                }
            }
            if (!any) return;
            const before = h.slice();
            for (let k = 0; k < nx * ny; k++) {
                if (!ease[k]) continue;
                const i = k % nx,
                    j = (k - i) / nx;
                let sum = 0,
                    n = 0;
                for (const q of [i > 0 && k - 1, i < nx - 1 && k + 1, j > 0 && k - nx, j < ny - 1 && k + nx])
                    if (q !== false) {
                        sum += before[q];
                        n++;
                    }
                h[k] = 0.5 * before[k] + (0.5 * sum) / n;
            }
        }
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

    /** Whether area point (x, y) is past the area's edge on its band (false without one). */
    beyond(x, y) {
        return !!this.band && (x < 0 || y < 0 || x > this.sizeX || y > this.sizeY);
    }

    /** Whether (x, y) is on ground an object may stand on, `margin` metres in from its rim: the area, and with a band the
     *  band too (the engine's halo, drawn past the edge in the game). */
    onGround(x, y, margin = 0) {
        const r = (this.band?.offset ?? 0) - margin;
        return x >= -r && y >= -r && x <= this.sizeX + r && y <= this.sizeY + r;
    }

    /** The ground's height at area point (x, y): the area's (heightAt), or past its edge the band's. */
    groundAt(x, y) {
        return this.beyond(x, y) ? this.band.groundAt(this, x, y) : this.heightAt(x, y);
    }

    /** Whether the ground at area point (x, y) is walkable and dry; past the edge, whether the band there is (Band.firm). */
    firmAt(x, y) {
        if (this.beyond(x, y)) return this.band.firm(this, x, y);
        const { i, j } = this.sampleAt(x, y);
        return this.walkable(i, j) && this.depth(i, j) <= 0;
    }

    /** In an interior, (x, y) in a wall's cell moved onto the wall's foot, where the wall is drawn upright (uprightShift); else
     *  [x, y] (landscaper's Heightmap::wall_foot). */
    wallFoot(x, y) {
        if (this.kind !== 'interior') return [x, y];
        const foot = (u, h) => {
            const a = Math.floor(u / SPACING) * SPACING,
                b = a + SPACING;
            if (u - a <= 1e-3 || b - u <= 1e-3) return u;
            const [ha, hb] = [h(a), h(b)];
            return hb - ha > WALL_RISE ? a : ha - hb > WALL_RISE ? b : u;
        };
        return [foot(x, u => this.heightAt(u, y)), foot(y, v => this.heightAt(x, v))];
    }

    /** The ground a thing at (x, y) stands on: in an interior, one in a wall's cell stands at the wall's foot (wallFoot), not
     *  up its slope; elsewhere heightAt (landscaper's Heightmap::floor_at). */
    floorAt(x, y) {
        return this.heightAt(...this.wallFoot(x, y));
    }

    /** Each body's samples: joined to its own (4-connected) through samples
     *  lower than its level, within its bounds if it has them ([i0, j0, i1,
     *  j1]: an imported area's water stays where its tiles drew it). `wet`: a cleared grid to fill instead of a new one, and
     *  `each(k)` called for each sample it floods. */
    flood(body, wet = new Uint8Array(this.nx * this.ny), each = null) {
        const n = this.nx,
            rows = this.ny,
            h = this.heights;
        if (body.i < 0 || body.j < 0 || body.i >= n || body.j >= rows) return wet;
        const [i0, j0, i1, j1] = body.bounds ?? [0, 0, n - 1, rows - 1];
        const stack = [body.j * n + body.i];
        while (stack.length) {
            const k = stack.pop();
            const x = k % n,
                y = (k / n) | 0;
            // (water never runs into a chasm)
            if (wet[k] || h[k] >= body.level || x < i0 || x > i1 || y < j0 || y > j1 || this.chasm?.[k]) continue;
            wet[k] = 1;
            each?.(k);
            if (x > 0) stack.push(k - 1);
            if (x + 1 < n) stack.push(k + 1);
            if (y > 0) stack.push(k - n);
            if (y + 1 < rows) stack.push(k + n);
        }
        return wet;
    }

    /** Recomputes surfaceLevel and waterLevel from the bodies (after the ground or water changed); in waterLevel a sample
     *  under less than WET_DEPTH is dry, as landscaper's water_level has it. */
    floodWater() {
        const surface = this.surfaceLevel.fill(NaN),
            h = this.heights;
        // (one grid for every body, and only the samples each floods visited and cleared after it: a stream's many small bodies
        // cost what they flood, not the area's samples each)
        const wet = new Uint8Array(this.nx * this.ny),
            seen = [];
        for (const b of this.water) {
            this.flood(b, wet, k => {
                seen.push(k);
                if (!(surface[k] >= b.level)) surface[k] = b.level;
            });
            for (const k of seen) wet[k] = 0;
            seen.length = 0;
        }
        dryShallows(surface, h, this.waterLevel);
        if (this.band) {
            this.band.sync(this);
            this.band.floodWater(this);
        }
    }

    /** The body of water over sample (i, j), if any (the highest); none where it is too shallow to show. */
    bodyAt(i, j) {
        const k = j * this.nx + i;
        if (Number.isNaN(this.waterLevel[k])) return null;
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

    /** Whether sample (i, j) drops away into a chasm. */
    isChasm(i, j) {
        return !!this.chasm?.[j * this.nx + i];
    }

    /** Whether any sample is in a chasm. */
    hasChasm() {
        return !!this.chasm?.includes(1);
    }

    /**
     * The chasm as it is drawn and exported (as landscaper's fit_chasm makes it), over `base` (the heights as drawn without it,
     * the ceiling's cut rock in a cave): each chasm sample's rim is the height of the nearest sample that isn't chasm (breadth
     * first, east, west, north, south in turn), and it lies CHASM_DEPTH under it. In a cave the rock is never a rim: a chasm
     * against a wall drops under the floor beside it, and the rock's own depth is under 0 (its height over that floor), so
     * the wall stays lit down to the floor and fades only below it. `shown` is the heights with the chasm dropped, `deep` each
     * sample's depth under its rim over CHASM_DEPTH (0 on open ground, 1 in the chasm, under 0 on a cave's rock). null with no
     * chasm.
     */
    chasmFit(base = this.heights) {
        if (!this.hasChasm()) return null;
        const { nx, chasm } = this,
            n = nx * this.ny;
        if (this.chasmWork?.from.length !== n) this.chasmWork = { from: new Int32Array(n), queue: new Int32Array(n) };
        const { from, queue } = this.chasmWork;
        from.fill(-1);
        const roof = this.enclosed() ? this.roof - VOID_BELOW : Infinity,
            h = this.heights,
            rim = k => !chasm[k] && h[k] < roof;
        let head = 0,
            tail = 0;
        // (no floor outside the chasm at all: the rock is its rim after all)
        let anyFloor = false;
        for (let k = 0; k < n && !anyFloor; k++) anyFloor = rim(k);
        for (let k = 0; k < n; k++)
            if (anyFloor ? rim(k) : !chasm[k]) {
                from[k] = k;
                queue[tail++] = k;
            }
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
        const shown = new Float32Array(base),
            deep = new Float32Array(n),
            ny = this.ny;
        const besideChasm = k => {
            const i = k % nx,
                j = (k - i) / nx;
            for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++)
                for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) if (chasm[b * nx + a]) return true;
            return false;
        };
        for (let k = 0; k < n; k++) {
            if (!chasm[k]) {
                // (only the rock beside a chasm needs its depth: the walls' faces; the rest stays 0, so an edit far off redraws nothing)
                if (from[k] !== k && from[k] >= 0 && besideChasm(k)) deep[k] = Math.min(0, (base[from[k]] - base[k]) / CHASM_DEPTH);
                continue;
            }
            // (all of it chasm: no rim, so each sample its own)
            shown[k] = (from[k] < 0 ? base[k] : base[from[k]]) - CHASM_DEPTH;
            deep[k] = 1;
        }
        return { shown, deep };
    }

    /** The chasm as runs of samples, `[first, count]` each, for the engine (its header's `chasm`); null with none. */
    chasmRuns() {
        if (!this.hasChasm()) return null;
        const runs = [],
            c = this.chasm;
        for (let k = 0; k < c.length; k++) {
            if (!c[k]) continue;
            const first = k;
            while (k + 1 < c.length && c[k + 1]) k++;
            runs.push([first, k - first + 1]);
        }
        return runs;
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
        // In a chasm, or on its edge (the drop beside it is far steeper than MAX_RISE).
        const c = this.chasm,
            k = j * n + i;
        if (c && (c[k] || (i > 0 && c[k - 1]) || (i < n - 1 && c[k + 1]) || (j > 0 && c[k - n]) || (j < this.ny - 1 && c[k + n])))
            return false;
        if (i > 0 && Math.abs(h[j * n + i - 1] - z) > MAX_RISE) return false;
        if (i < n - 1 && Math.abs(h[j * n + i + 1] - z) > MAX_RISE) return false;
        if (j > 0 && Math.abs(h[(j - 1) * n + i] - z) > MAX_RISE) return false;
        if (j < this.ny - 1 && Math.abs(h[(j + 1) * n + i] - z) > MAX_RISE) return false;
        return true;
    }

    /** The state outside the ground's grids that undo brings back, as a copy: `before` for beginStroke, for a change confirmed
     *  later (a transform). The grids aren't copied: their changed rectangle is found when the step settles. */
    snapshot() {
        return { meta: structuredClone(pick(this, UNDO_FIELDS)) };
    }

    /** A transient full before-image for a shared command's patch or rollback, not an undo step. */
    sharedSnapshot() {
        return {
            ...this.snapshot(),
            h: this.heights.slice(),
            m: this.materials.slice(),
            b: this.blend.slice(),
            ch: this.chasm?.slice() ?? new Uint8Array(this.heights.length),
            chNull: this.chasm === null,
            curves: this.paintCurves,
            band: this.band ? { h: this.band.heights.slice(), m: this.band.materials.slice(), b: this.band.blend.slice() } : null,
        };
    }

    /** Restores a rejected shared command. The caller also restores the undo boundary. */
    restoreShared(s) {
        this.heights.set(s.h);
        this.materials.set(s.m);
        this.blend.set(s.b);
        this.chasm = s.chNull ? null : s.ch.slice();
        Object.assign(this, structuredClone(s.meta));
        if (this.band && s.band) {
            this.band.heights.set(s.band.h);
            this.band.materials.set(s.band.m);
            this.band.blend.set(s.band.b);
        }
        this.floodWater();
        this.band?.sync(this);
    }

    /** Records the rectangle and metadata changed since a shared command's transient before-image. */
    noteChange(s) {
        let rect = this.changedSince(s),
            heights = null;
        if (rect) {
            const h = bits(this.heights),
                old = bits(s.h);
            for (let j = rect.j0; j <= rect.j1; j++)
                for (let i = rect.i0; i <= rect.i1; i++) {
                    const k = j * this.nx + i;
                    if (h[k] !== old[k] || (this.chasm?.[k] ?? 0) !== s.ch[k]) heights = grow(heights, i, j);
                }
        }
        if (s.meta.clearance !== this.clearance || s.meta.roof !== this.roof) rect = { i0: 0, i1: this.nx - 1, j0: 0, j1: this.ny - 1 };
        const key = e => JSON.stringify(e),
            was = new Set(s.meta.entrances.map(key)),
            now = new Set(this.entrances.map(key));
        const entrances = [...s.meta.entrances.filter(e => !now.has(key(e))), ...this.entrances.filter(e => !was.has(key(e)))];
        this.lastChange = { rect, heights, entrances, shadow: s.meta.shadow !== this.shadow };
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

    /** Gives the bodies of water without an id one (an area saved before ids): the next after the highest, in the list's
     *  order. A live session's undo (revert.js) finds a body by its id, not its place in the list. */
    giveWaterIds() {
        for (const w of this.water) if (!Number.isInteger(w.id)) w.id = this.newWaterId();
    }

    /** A new body of water's id: one past the highest there is. */
    newWaterId() {
        return Math.max(0, ...this.water.map(w => (Number.isInteger(w.id) ? w.id : 0))) + 1;
    }

    /** A new entrance's id: the counter's, which then moves on. */
    newEntranceId() {
        return this.entranceNextId++;
    }

    /** Tile (tx, ty)'s two main lights, [light1, light2] (0: off). */
    lightAt(tx, ty) {
        return this.lights?.[ty * this.tiles + tx] ?? [0, 0];
    }

    /** Gives tile (tx, ty) the lights `pair`. Returns whether they changed. */
    setLight(tx, ty, pair) {
        const k = ty * this.tiles + tx,
            was = this.lightAt(tx, ty);
        if (was[0] === pair[0] && was[1] === pair[1]) return false;
        this.lights ??= Array.from({ length: this.tiles * this.tilesY }, () => [0, 0]);
        this.lights[k] = [pair[0], pair[1]];
        return true;
    }

    /** The tiles' lights as the engine takes them (its header's `lights`), null when every tile's are off. */
    lightsForExport() {
        return this.lights?.some(p => p[0] || p[1]) ? this.lights.map(p => [p[0], p[1]]) : null;
    }

    /** The tag of entrance `e`'s door, as the engine tags it (`entrance::door_tag`). */
    doorTag(e) {
        return `${this.name}_ent${e.id}`;
    }

    /**
     * One undo step begins: from the area as it is now, or from `before` (a snapshot() taken earlier, for a change confirmed
     * later; it holds only the state outside the grids, so the grids mustn't change between the two). A step keeps the old
     * values of the rectangle of samples it changed and of the fields it changed, never a copy of the whole area: 40 whole
     * copies of a 32×32 area held 63 MB. What it changed is found when the next step begins, or at undo (settle).
     */
    beginStroke(before = null) {
        this.settle(this.undoStack.at(-1), before?.meta);
        this.undoStack.push({ rect: null, h: null, m: null, b: null, ch: null, chNull: this.chasm === null, meta: {}, band: null });
        if (this.undoStack.length > UNDO_STEPS) this.undoStack.shift();
        this.redoStack = [];
    }

    undo() {
        return this.step(this.undoStack, this.redoStack);
    }

    redo() {
        return this.step(this.redoStack, this.undoStack);
    }

    /** Takes the last step off `from`, goes back to the state it holds, and puts the way back on `to`. */
    step(from, to) {
        if (!from.length) return false;
        this.settle(from.at(-1));
        const s = from.pop();
        const back = this.apply(s);
        // (a tile swap's undo and redo ask the engine for the tile first: tileswap.js)
        if (s.tileSwap) back.tileSwap = s.tileSwap;
        to.push(back);
        return true;
    }

    /**
     * Settles what changed since the undo base (`undoBase`: the grids and fields as they were when the last step began, or
     * the last undo or redo) into step `into`, then moves the base up to now. `into` is the step still being made, or the
     * last one when the change came without beginStroke: undo then takes it back with that step, as a whole snapshot did.
     * `meta`: the fields to settle, a snapshot()'s, instead of the area's own (beginStroke's `before`).
     */
    settle(into, meta = null) {
        this.settleBand(into);
        const now = meta ?? this,
            n = this.nx * this.ny;
        const base = this.undoBase;
        if (base?.h.length !== n) {
            this.undoBase = {
                h: this.heights.slice(),
                m: this.materials.slice(),
                b: this.blend.slice(),
                ch: this.chasm?.slice() ?? new Uint8Array(n),
                meta: structuredClone(pick(now, UNDO_FIELDS)),
            };
            return;
        }
        const rect = this.changedSince(base),
            fields = UNDO_FIELDS.filter(f => !same(now[f], base.meta[f]));
        if (into) {
            if (rect) widen(into, rect, base, this.nx);
            for (const f of fields) if (!(f in into.meta)) into.meta[f] = base.meta[f];
        }
        for (const f of fields) base.meta[f] = structuredClone(now[f]);
        if (!rect) return;
        const { nx } = this,
            c = this.chasm;
        for (let j = rect.j0; j <= rect.j1; j++) {
            const a = j * nx + rect.i0,
                b = j * nx + rect.i1 + 1;
            base.h.set(this.heights.subarray(a, b), a);
            base.m.set(this.materials.subarray(a, b), a);
            base.b.set(this.blend.subarray(a, b), a);
            if (c) base.ch.set(c.subarray(a, b), a);
            else base.ch.fill(0, a, b);
        }
    }

    /** Settles what changed in the band (its samples beyond the area) since its undo base into step `into`, as settle does
     *  the area's, then moves its base up to now. */
    settleBand(into) {
        const b = this.band;
        if (!b) return;
        const n = b.nx * b.ny;
        if (this.bandBase?.h.length !== n) {
            this.bandBase = { h: b.heights.slice(), m: b.materials.slice(), b: b.blend.slice(), ch: new Uint8Array(n) };
            return;
        }
        const base = this.bandBase,
            h = bits(b.heights),
            bh = bits(base.h);
        let r = null;
        for (let j = 0, k = 0; j < b.ny; j++)
            for (let i = 0; i < b.nx; i++, k++)
                if (!b.inArea(i, j, this) && (h[k] !== bh[k] || b.materials[k] !== base.m[k] || b.blend[k] !== base.b[k]))
                    r = grow(r, i, j);
        if (!r) return;
        if (into) {
            into.band ??= { rect: null, h: null, m: null, b: null, ch: null };
            widen(into.band, r, base, b.nx);
        }
        for (let j = r.j0; j <= r.j1; j++) {
            const a = j * b.nx + r.i0,
                e = j * b.nx + r.i1 + 1;
            base.h.set(b.heights.subarray(a, e), a);
            base.m.set(b.materials.subarray(a, e), a);
            base.b.set(b.blend.subarray(a, e), a);
        }
    }

    /** Puts the band back to step `s`'s (its `band`, the old values of the rectangle it changed), and returns the way back. */
    applyBand(s) {
        const b = this.band,
            base = this.bandBase;
        if (!b || !s?.rect || base?.h.length !== b.nx * b.ny) return null;
        const { i0, i1, j0, j1 } = s.rect,
            size = (i1 - i0 + 1) * (j1 - j0 + 1),
            back = { rect: s.rect, h: new Float32Array(size), m: new Uint8Array(size), b: new Uint16Array(size), ch: new Uint8Array(size) };
        for (let j = j0, r = 0; j <= j1; j++)
            for (let i = i0, k = j * b.nx + i0; i <= i1; i++, k++, r++) {
                back.h[r] = b.heights[k];
                back.m[r] = b.materials[k];
                back.b[r] = b.blend[k];
                b.heights[k] = base.h[k] = s.h[r];
                b.materials[k] = base.m[k] = s.m[r];
                b.blend[k] = base.b[k] = s.b[r];
            }
        return back;
    }

    /** The samples whose height, paint or chasm differ from undo base `base` (i0..i1, j0..j1), null when none do. Heights are
     *  compared as bits, so a NaN is the same as itself. */
    changedSince(base) {
        const { nx, ny } = this,
            h = bits(this.heights),
            bh = bits(base.h),
            m = this.materials,
            bm = base.m,
            bl = this.blend,
            bb = base.b,
            c = this.chasm,
            bc = base.ch;
        let i0 = nx,
            i1 = -1,
            j0 = -1,
            j1 = -1;
        for (let j = 0, k = 0; j < ny; j++) {
            let first = -1,
                last = -1;
            for (let i = 0; i < nx; i++, k++) {
                if (h[k] === bh[k] && m[k] === bm[k] && bl[k] === bb[k] && (c ? c[k] : 0) === bc[k]) continue;
                if (first < 0) first = i;
                last = i;
            }
            if (first < 0) continue;
            if (j0 < 0) j0 = j;
            j1 = j;
            if (first < i0) i0 = first;
            if (last > i1) i1 = last;
        }
        return j0 < 0 ? null : { i0, i1, j0, j1 };
    }

    /**
     * Goes back to the state step `s` holds, and returns the way back to now (a step of the same rectangle and fields). Notes
     * what changed in `lastChange`, for the view to redraw only that: `rect`, the samples whose height, paint or chasm differ
     * (i0..i1, j0..j1; null when none do, the whole area when the ceiling height differs); `heights`, those whose height or
     * chasm differ (the shadows follow the drawn heights, not the paint); `entrances`, the ones added, taken out or changed
     * (their dark mouths are in the shadows); and `shadow`, whether the shadows' strength differs.
     */
    apply(s) {
        const base = this.undoBase,
            { nx, ny } = this,
            back = {
                rect: s.rect,
                h: null,
                m: null,
                b: null,
                ch: null,
                chNull: this.chasm === null,
                meta: {},
                band: this.applyBand(s.band),
            };
        let rect = null,
            heights = null;
        // (a state with a chasm array has one again, if only of zeros, as a whole snapshot gave it back)
        if (s.rect || !s.chNull) this.chasm ??= new Uint8Array(nx * ny);
        if (s.rect) {
            const { i0, i1, j0, j1 } = s.rect,
                size = (i1 - i0 + 1) * (j1 - j0 + 1);
            back.h = new Float32Array(size);
            back.m = new Uint8Array(size);
            back.b = new Uint16Array(size);
            back.ch = new Uint8Array(size);
            const h = this.heights,
                m = this.materials,
                bl = this.blend,
                c = this.chasm;
            for (let j = j0, r = 0; j <= j1; j++)
                for (let i = i0, k = j * nx + i0; i <= i1; i++, k++, r++) {
                    const oh = h[k],
                        om = m[k],
                        ob = bl[k],
                        oc = c[k],
                        nh = s.h[r],
                        nm = s.m[r],
                        nb = s.b[r],
                        nc = s.ch[r];
                    back.h[r] = oh;
                    back.m[r] = om;
                    back.b[r] = ob;
                    back.ch[r] = oc;
                    h[k] = base.h[k] = nh;
                    m[k] = base.m[k] = nm;
                    bl[k] = base.b[k] = nb;
                    c[k] = base.ch[k] = nc;
                    const moved = oh !== nh || oc !== nc;
                    if (moved || om !== nm || ob !== nb) rect = grow(rect, i, j);
                    // (a chasm opened or filled in moves the drawn ground, and so the shadows)
                    if (moved) heights = grow(heights, i, j);
                }
        }
        // (a state from before any chasm: none, once nothing is in one)
        if (s.chNull && this.chasm && !this.chasm.includes(1)) this.chasm = null;
        const was = this.entrances;
        let entrances = [],
            shadow = false;
        for (const f in s.meta) {
            if ((f === 'clearance' || f === 'roof') && s.meta[f] !== this[f]) rect = { i0: 0, i1: nx - 1, j0: 0, j1: ny - 1 };
            if (f === 'shadow') shadow = s.meta.shadow !== this.shadow;
            if (f === 'entrances') {
                const key = e => JSON.stringify(e),
                    then = new Set(s.meta.entrances.map(key)),
                    now = new Set(was.map(key));
                entrances = [...s.meta.entrances.filter(e => !now.has(key(e))), ...was.filter(e => !then.has(key(e)))];
            }
            // (the base is a copy of now: it becomes the way back, and a new copy the base)
            back.meta[f] = base.meta[f];
            this[f] = s.meta[f];
            base.meta[f] = structuredClone(s.meta[f]);
        }
        this.floodWater();
        this.lastChange = { rect, heights, entrances, shadow };
        return back;
    }

    // Saved in the browser between sessions.
    toJSON({ exactObjects = false } = {}) {
        this.band?.sync(this);
        const blend = blendForSave(this.blend);
        return {
            ...this.extraJSON,
            ...(this[buildingPlacementKey].length ? { [buildingPlacementKey]: this[buildingPlacementKey] } : {}),
            name: this.name,
            tiles: this.tiles,
            tilesY: this.tilesY,
            heights: toBase64(new Uint8Array(this.heights.buffer, this.heights.byteOffset, this.heights.byteLength)),
            materials: toBase64(this.materials),
            // (no key at all for an area that never had weights)
            ...(blend && { blend }),
            chasm: this.hasChasm() ? toBase64(this.chasm) : null,
            palette: this.palette,
            ...(this.paintCurves.length ? { paintCurves: this.paintCurves } : {}),
            ...(this.authoringLayers ? { authoringLayers: this.authoringLayers } : {}),
            atmosphere: this.atmosphere,
            ...(this.export && { export: this.export }),
            ...(this.lastExport && { lastExport: this.lastExport }),
            water: this.water,
            shadow: this.shadow,
            lights: this.lightsForExport(),
            entrances: this.entrances,
            objects: this.objects.map(o => (exactObjects || exactObject(o) ? { ...o } : savedObject(o))),
            nextObjectId: this.nextObjectId,
            ambience: this.ambience,
            kind: this.kind,
            roof: this.roof,
            clearance: this.clearance,
            module: this.module,
            things: this.things,
            nextThingId: this.nextThingId,
            entranceNextId: this.entranceNextId,
            settings: this.settings,
            originals: this.originals,
            created: this.created,
            // (no key for an area made before origins were recorded)
            ...(this.origin && { origin: this.origin }),
            // (no key for an area that never came back from the toolset: roundtrip.js)
            ...(this.roundTrip && { roundTrip: this.roundTrip }),
            // (one picture as before: `underlay`; several: `underlays`)
            ...picturesForSave(this.underlays),
            band: this.band?.toJSON(this) ?? null,
            // (no keys at all for an area that never had a curve, so its file is as before)
            ...(this.curves.length && { curves: curvesForSave(this.curves) }),
            ...(this.nextCurveId > 1 && { nextCurveId: this.nextCurveId }),
            // (no keys for an area that never had a bridge, so its file is as before)
            ...(this.bridges.length && { bridges: this.bridges }),
            ...(this.nextBridgeId > 1 && { nextBridgeId: this.nextBridgeId }),
            // (no key for an area without groups, so its file is as before)
            ...(this.groups.length && { groups: this.groups }),
            ...(this.groupPolicy && { groupPolicy: this.groupPolicy }),
            // (no key for an area without layers, so its file is as before)
            ...(this.layers.length && { layers: this.layers }),
            // (no key for an area not generated from geomorphs; `edited`, the slots changed since they were stamped, for the engine)
            ...(this.layout && {
                geomorphs: { layout: this.layout, edited: this.layout.slots.filter(s => slotEdited(this, s)).map(s => [s.x, s.y]) },
            }),
        };
    }

    static fromJSON(o) {
        const heights = new Float32Array(fromBase64(o.heights).buffer);
        const materials = o.materials ? fromBase64(o.materials) : undefined;
        const area = new Area(o.name, o.tiles, heights, materials, o.palette, o.tilesY ?? o.tiles);
        // Keep extension metadata without allowing it to override fields owned by this editor.
        const known = new Set([
            buildingPlacementKey,
            'name',
            'tiles',
            'tilesY',
            'heights',
            'materials',
            'blend',
            'chasm',
            'palette',
            'paintCurves',
            'groupPolicy',
            'authoringLayers',
            'atmosphere',
            'export',
            'lastExport',
            'water',
            'shadow',
            'lights',
            'entrances',
            'objects',
            'nextObjectId',
            'ambience',
            'kind',
            'roof',
            'clearance',
            'module',
            'things',
            'nextThingId',
            'entranceNextId',
            'settings',
            'originals',
            'groups',
            'created',
            'underlay',
            'underlays',
            'layers',
            'band',
            'curves',
            'nextCurveId',
        ]);
        area.extraJSON = Object.fromEntries(Object.entries(o).filter(([key]) => !known.has(key)));
        area[buildingPlacementKey] = readBuildingPlacements(o, { width: area.sizeX, height: area.sizeY });
        if (Array.isArray(o.paintCurves)) area.paintCurves = o.paintCurves;
        if (o.authoringLayers != null) area.authoringLayers = createAuthoringLayers(o.authoringLayers);
        const blend = blendFromSave(o.blend, area.nx * area.ny, area.palette.length);
        if (blend) area.blend = blend;
        if (typeof o.chasm === 'string' && o.chasm) {
            const chasm = fromBase64(o.chasm);
            if (chasm.length === area.nx * area.ny) area.chasm = chasm;
        }
        if (o.atmosphere) area.atmosphere = o.atmosphere;
        if (o.export && typeof o.export === 'object') area.export = o.export;
        if (o.lastExport && typeof o.lastExport === 'object') area.lastExport = o.lastExport;
        // (An import's file sets none: left unset, the engine bakes none on its rebuilt tiles, as the original tiles have none; a
        // strength saved for it would rebuild every tile.)
        if (typeof o.shadow === 'number') area.shadow = o.shadow;
        else if (area.palette.some(id => id.startsWith('@import:'))) area.shadow = null;
        if (validLights(o.lights, area.tiles * area.tilesY)) area.lights = o.lights;
        if (o.entrances) area.entrances = o.entrances;
        area.giveEntranceIds(o.entranceNextId);
        if (Array.isArray(o.objects)) area.objects = o.objects.map(x => (exactObject(x) ? { ...x } : { ...OBJECT_DEFAULTS, ...x }));
        if (validAmbience(o.ambience)) area.ambience = o.ambience;
        if (o.kind) {
            area.kind = o.kind;
            area.roof = o.roof;
            area.clearance = o.clearance ?? null;
        }
        if (o.module) area.module = o.module;
        if (typeof o.created === 'string' && o.created) area.created = o.created;
        if (o.origin && typeof o.origin === 'object' && typeof o.origin.kind === 'string') area.origin = o.origin;
        if (o.roundTrip && typeof o.roundTrip === 'object' && !Array.isArray(o.roundTrip)) area.roundTrip = o.roundTrip;
        if (Array.isArray(o.things)) area.things = o.things;
        area.nextThingId = o.nextThingId ?? Math.max(0, ...area.things.map(x => x.id ?? 0)) + 1;
        // (a curve this editor can't keep is left out alone, and said so: never every curve for one; past CURVES_MAX, the first)
        const fits = c => validCurves([c], area.nx * area.ny, (area.nx + 2 * BAND) * (area.ny + 2 * BAND), area.nx);
        if (Array.isArray(o.curves)) {
            const all = curvesFromSave(o.curves),
                kept = all.filter(fits),
                out = all.length - kept.length;
            area.curves = kept.slice(0, CURVES_MAX);
            if (out)
                area.openNotes.push(
                    `${out} of its Draw curves couldn't be read and were left out: their ground and water stay as they were.`,
                );
            if (kept.length > CURVES_MAX)
                area.openNotes.push(
                    `It holds ${kept.length} Draw curves, more than the ${CURVES_MAX} an area keeps: the first ${CURVES_MAX} opened, the rest left out, their ground and water as they were.`,
                );
        }
        area.nextCurveId = Math.max(Number.isInteger(o.nextCurveId) ? o.nextCurveId : 1, ...area.curves.map(c => c.id + 1));
        if (Array.isArray(o.bridges)) {
            const kept = o.bridges.filter(b => {
                try {
                    checkBridge(b);
                    return Number.isInteger(b.id);
                } catch {
                    return false;
                }
            });
            area.bridges = kept.slice(0, BRIDGES_MAX);
            if (kept.length < o.bridges.length)
                area.openNotes.push(`${o.bridges.length - kept.length} of its bridges couldn't be read and were left out.`);
        }
        area.nextBridgeId = Math.max(Number.isInteger(o.nextBridgeId) ? o.nextBridgeId : 1, ...area.bridges.map(b => b.id + 1));
        if (o.settings) area.settings = o.settings;
        area.underlays = readPictures(o);
        if (o.originals)
            area.originals = { removed: o.originals.removed ?? [], moved: o.originals.moved ?? {}, edited: o.originals.edited ?? {} };
        area.nextObjectId = o.nextObjectId ?? Math.max(0, ...area.objects.map(x => x.id ?? 0)) + 1;
        if (o.groupPolicy != null && o.groupPolicy !== 'finux-guarded') throw new Error('Unknown saved group policy');
        // Before the guard was recorded explicitly, Finux Select assigned
        // UUIDs. Ordinary upstream groups use its own short IDs instead.
        area.groupPolicy = o.groupPolicy ?? (Array.isArray(o.groups) && o.groups.some(g =>
            typeof g?.id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(g.id))
            ? 'finux-guarded' : null);
        const finuxGroups = !!area.groupPolicy || !!o.authoringLayers || !!o.paintCurves?.length ||
            (Array.isArray(o.groups) && o.groups.some(g => !!g?.barrier));
        area.groups = finuxGroups ? readFinuxGroups(o.groups) : readGroups(o.groups);
        if (!finuxGroups) tidyGroups(area);
        area.layers = readLayers(o.layers);
        tidyLayers(area);
        area.layout = readLayout(o.geomorphs?.layout);
        // (before the band's fill, which keeps the beds of rivers running out past the edge)
        if (o.water) area.water = structuredClone(o.water);
        area.giveWaterIds();
        // (an area saved before bands, or whose band was the untouched first fill, gets its first fill)
        let band = Band.fromJSON(o.band, area);
        if (!area.enclosed()) {
            // Whole float bands that CAN be encoded in centimetres predate the
            // current save format. Migrate ordinary scenery from those saves.
            // The current whole-float fallback (range too wide) is not legacy
            // evidence, and identified Finux poses otherwise remain exact.
            if (band?.legacy && band.cmBase(band.ownKeys(area)) !== null) {
                const protectedIds = new Set(
                    area.groups.flatMap(g => g.members.filter(id => id.startsWith('object:')).map(id => Number(id.slice(7)))),
                );
                for (const assignment of area.authoringLayers?.assignments ?? [])
                    if (assignment.collection === 'objects' && assignment.areaId === undefined) protectedIds.add(assignment.id);
                for (const curve of area.curves)
                    if (curve.featureKind === 'forest-edge') for (const tree of curve.trees ?? []) protectedIds.add(tree[0]);
                for (const object of area.objects) if (!protectedIds.has(object.id) && legacyScenery(object)) normalizeScenery(object);
            }
        }
        // (A band saved whole as the first fill left it, before the fill was eased or after, is the fill: nobody shaped it.)
        if (band?.legacy && band.same(Band.extruded(area), area)) band = null;
        if (band?.legacy) {
            band.asSaved(area);
            const fill = Band.fill(area);
            if (band.same(fill, area)) band = fill;
        }
        area.band = band ?? Band.fill(area);
        // (an older save's objects, or a band saved whole, as a save now keeps them)
        area.asSaved();
        area.floodWater();
        return area;
    }

    /** Brings what a save rounds or leaves out to what reading the save back gives (toJSON, fromJSON): the band's heights to
     *  the centimetre, objects' points to the millimetre with their default fields, and no second texture without a weight.
     *  Commands do this at their start and end (commands.js), so an editor that opened a save and one that made it hold the
     *  same area and every command gives both the same. Returns the area. */
    asSaved() {
        this.band?.asSaved(this);
        for (const o of this.objects) {
            // Stable identified poses and original provenance are exact in Finux saves.
            if (exactObject(o)) continue;
            normalizeScenery(o);
        }
        const bl = this.blend,
            n = this.palette.length;
        for (let k = 0; k < bl.length; k++) if (bl[k] && (bl[k] < 256 || (bl[k] & 255) >= n)) bl[k] = 0;
        return this;
    }
}

// An identified object may join or leave a persistent group, or be used in a
// stale-pose check. Its saved record must not depend on membership. Retained
// import provenance is also kept exactly; only anonymous scenery is compacted.
// Older compact records can omit defaults, which the editor interprets at use.
export const exactObject = o => o.id != null || (typeof o.model === 'string' && /^@(import|original):/.test(o.model));

/** An anonymous object's fields a save leaves out when they hold these: the engine reads a missing one the same (heightmap.rs). */
export const OBJECT_DEFAULTS = { bearing: 0, scale: 1, solid: true, baked: true };

/** Gives object `o` a walkable top with walk surface `surface` (stone when not given), or takes it away: the engine walks on its
 *  top (heightmap.rs `walkTop`, `walkSurface`). Left out of `o` when off, so a save without one is as before. */
export function setWalkTop(o, on, surface) {
    if (on) {
        o.walkTop = true;
        if (surface && surface !== 'stone') o.walkSurface = surface;
        else delete o.walkSurface;
    } else {
        delete o.walkTop;
        delete o.walkSurface;
    }
}

/** How finely a save keeps an object's numbers (one over the step): its point to the millimetre; its bearing and scale to a
 *  ten-thousandth, which moves the tip of a 20 m tree 1 mm at most. */
const OBJECT_STEPS = { x: 1000, y: 1000, z: 1000, bearing: 10000, scale: 10000 };
const STEPPED = Object.keys(OBJECT_STEPS),
    DEFAULTED = Object.keys(OBJECT_DEFAULTS);

// A legacy ordinary baked scenery record has only the old placement fields.
// Unknown fields, imported models and real placeables may carry authoring
// intent, so never infer that they can be rounded from an object ID alone.
const SCENERY_FIELDS = new Set(['id', 'model', 'appearance', ...STEPPED, ...DEFAULTED]);
const legacyScenery = o =>
    o.baked !== false && typeof o.model === 'string' && !o.model.startsWith('@') && Object.keys(o).every(key => SCENERY_FIELDS.has(key));

function normalizeScenery(o) {
    for (const f of STEPPED) if (Number.isFinite(o[f])) o[f] = Math.round(o[f] * OBJECT_STEPS[f]) / OBJECT_STEPS[f] || 0;
    for (const f of DEFAULTED) if (!(f in o)) o[f] = OBJECT_DEFAULTS[f];
}

/** Object `o` as a save keeps it (OBJECT_STEPS, OBJECT_DEFAULTS): placed by the thousand, objects were most of a save. */
export function savedObject(o) {
    const out = { ...o };
    for (const [f, per] of Object.entries(OBJECT_STEPS)) if (Number.isFinite(out[f])) out[f] = Math.round(out[f] * per) / per || 0;
    for (const [f, v] of Object.entries(OBJECT_DEFAULTS)) if (out[f] === v) delete out[f];
    return out;
}

/** Whether `v` is a list of particle placements as an area keeps them (ambience.js): each a kind and a point. */
function validAmbience(v) {
    const n = x => typeof x === 'number' && Number.isFinite(x);
    return Array.isArray(v) && v.every(p => p && typeof p.kind === 'string' && p.kind && n(p.x) && n(p.y) && n(p.z));
}

/** Whether `v` is a whole area's tile lights: `tiles` pairs of rows of lightcolor.2da. */
function validLights(v, tiles) {
    const row = c => Number.isInteger(c) && c >= 0 && c <= MAX_LIGHT;
    return Array.isArray(v) && v.length === tiles && v.every(p => Array.isArray(p) && p.length === 2 && row(p[0]) && row(p[1]));
}

export function toBase64(bytes) {
    if (bytes.toBase64) return bytes.toBase64();
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    return btoa(bin);
}

export function fromBase64(text) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return bytes;
}

/** Fields `fields` of `o`, as an object of their own (not copied). */
function pick(o, fields) {
    return Object.fromEntries(fields.map(f => [f, o[f]]));
}

/** Whether `a` and `b` hold the same data: the same primitives, or arrays and plain objects with the same keys and values. */
export function same(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    // (an array by its items, not its keys as strings: a coast's bed holds millions)
    if (Array.isArray(a)) {
        if (a.length !== b.length) return false;
        for (let n = 0; n < a.length; n++) {
            const x = a[n],
                y = b[n];
            // (equal numbers without a call: but 0 and -0, which Object.is tells apart)
            if ((x === y && x !== 0) || same(x, y)) continue;
            return false;
        }
        return true;
    }
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    for (const k of ka) if (!Object.hasOwn(b, k) || !same(a[k], b[k])) return false;
    return true;
}

/** Float32Array `a`'s bits, to compare samples exactly. */
const bits = a => new Uint32Array(a.buffer, a.byteOffset, a.length);

/** Rectangle `r` (null: none) grown to take in sample (i, j). */
function grow(r, i, j) {
    if (!r) return { i0: i, i1: i, j0: j, j1: j };
    if (i < r.i0) r.i0 = i;
    if (i > r.i1) r.i1 = i;
    if (j < r.j0) r.j0 = j;
    if (j > r.j1) r.j1 = j;
    return r;
}

/** Undo step `s` widened to take in rectangle `r` of an area `nx` samples across: the samples it held keep its values, the
 *  new ones take the undo base's `base` (the state before them, which the step never changed). */
function widen(s, r, base, nx) {
    const was = s.rect;
    if (was && r.i0 >= was.i0 && r.i1 <= was.i1 && r.j0 >= was.j0 && r.j1 <= was.j1) return;
    const u = was
        ? { i0: Math.min(was.i0, r.i0), i1: Math.max(was.i1, r.i1), j0: Math.min(was.j0, r.j0), j1: Math.max(was.j1, r.j1) }
        : { ...r };
    const w = u.i1 - u.i0 + 1,
        size = w * (u.j1 - u.j0 + 1),
        h = new Float32Array(size),
        m = new Uint8Array(size),
        b = new Uint16Array(size),
        ch = new Uint8Array(size);
    for (let j = u.j0, q = 0; j <= u.j1; j++, q += w) {
        const a = j * nx + u.i0;
        h.set(base.h.subarray(a, a + w), q);
        m.set(base.m.subarray(a, a + w), q);
        b.set(base.b.subarray(a, a + w), q);
        ch.set(base.ch.subarray(a, a + w), q);
        if (!was || j < was.j0 || j > was.j1) continue;
        const ww = was.i1 - was.i0 + 1,
            p = (j - was.j0) * ww,
            at = q + was.i0 - u.i0;
        h.set(s.h.subarray(p, p + ww), at);
        m.set(s.m.subarray(p, p + ww), at);
        b.set(s.b.subarray(p, p + ww), at);
        ch.set(s.ch.subarray(p, p + ww), at);
    }
    Object.assign(s, { rect: u, h, m, b, ch });
}
