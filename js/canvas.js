// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A canvas (the engine's docs/DESIGN-canvas-cut.md, step 5): a landscape larger than one area, up to 128 by 128 tiles, that is
// later cut into pieces. The editor holds its ground whole, as an area's (18 bytes a sample, 76 MB at 128), so every tool and
// the region undo work on it unchanged; the engine keeps it in fixed blocks of 16 by 16 tiles (its src/canvas.rs), and a save
// sends only the blocks a change reached.

import { Area, SPACING, TILE } from './area.js';
import { generateHeightMap } from './noise.js';
import { validCurves, curvesOnto, curvesResized } from './roads.js';
import { streamBodies, curvesForSave, curvesFromSave } from './streams.js';
import { tidy as tidyGroups } from './groups.js';
import { tidy as tidyLayers } from './layers.js';
import { picturesForSave } from './pictures.js';

/** Tiles a block covers each way, and its samples a side less one (blocks share their edge row, as pieces do). */
export const BLOCK_TILES = 16;
export const BLOCK_STEP = BLOCK_TILES * (TILE / SPACING);
/** A canvas's least and most tiles each way (the engine's MIN_TILES and MAX_TILES). */
export const MIN_TILES = 3;
export const MAX_TILES = 128;
/** The version of a block the engine has no file for: flat ground at the header's `ground`. */
export const NONE = 'none';

/**
 * The per-sample grids a block carries, in the block file's order: the canvas's field, the save's key, its typed array (one
 * value a sample, little-endian in the file), and for one a block may leave out, the block file's flag and when it counts as
 * empty. The chasm mask is left out without a chasm sample, and the canvas keeps none then (`drop`), as an area does; the soft
 * paint's blend layer (the second texture in the low byte, its weight in the high one: the soft paint format of 2026-11-28)
 * without a weight; painted ground cover (cover.js) without any. A new per-sample layer joins here like these.
 */
export const LAYERS = [
    { field: 'heights', key: 'heights', Type: Float32Array },
    { field: 'materials', key: 'paint', Type: Uint8Array },
    { field: 'chasm', key: 'chasm', Type: Uint8Array, flag: 1, empty: a => !a.includes(1), drop: true },
    { field: 'blend', key: 'blend', Type: Uint16Array, flag: 2, empty: a => !a.some(v => v >= 256) },
    { field: 'cover', key: 'cover', Type: Uint8Array, flag: 4, empty: a => !a.some(v => v), drop: true },
];

/** Whether `name` can be a canvas's: 1 to 7 lower case letters, digits or `_` (a piece's default name adds two digits). */
export const canvasNameOk = name => /^[a-z0-9_]{1,7}$/.test(name);

/** Block (x, y)'s name, as the engine names its file: `b03_02`. */
export const blockKey = (x, y) => `b${String(x).padStart(2, '0')}_${String(y).padStart(2, '0')}`;

/** The area's fields the canvas header keeps (Area.toJSON's but the grids, the band and `lights`, which header() adds). */
const HEADER_FIELDS = [
    'name',
    'tiles',
    'tilesY',
    'palette',
    'atmosphere',
    'export',
    'water',
    'shadow',
    'entrances',
    'objects',
    'nextObjectId',
    'ambience',
    'roof',
    'clearance',
    'module',
    'things',
    'nextThingId',
    'entranceNextId',
    'curves',
    'nextCurveId',
    'bridges',
    'nextBridgeId',
    'walls',
    'nextWallId',
    'settings',
    'originals',
    'groups',
    'layers',
    'created',
    'roundTrips',
];

/** A canvas being edited: an Area over the whole canvas, with the engine's block versions and the blocks changed since the
 *  last save. */
/**
 * Coast record `r` as a canvas saved before kept it, how deep each sample past its old area's edge was cut (`carried`), with
 * where that area lies instead (`frame`, roads.js coastOnto). Make a canvas centres the area with the same room on every side,
 * and every carried sample lies in that room, the sea crossing the edge carried from the first sample past it: so the room
 * reaches one sample further in than the carried sample furthest from the canvas's edge, rounded up to whole tiles. (Its bed
 * isn't a guide: ground kept by hand past the edge was in it too. Piece 1 tells it only until pieces are recut.)
 */
function carriedToFrame(r, c) {
    if (r?.carried === undefined) return r;
    const { carried, ...out } = r,
        t = TILE / SPACING,
        { nx, ny } = c;
    let far = -1;
    for (const [k] of carried) {
        const i = k % nx,
            j = (k / nx) | 0;
        far = Math.max(far, Math.min(i, nx - 1 - i, j, ny - 1 - j));
    }
    let room = far < 0 ? null : Math.ceil((far + 1) / t) * t;
    if (room === null) {
        const p = c.canvas.pieces.find(q => q.id === 1),
            ph = p?.h ?? p?.w;
        if (p && Number.isInteger(p.x) && p.x === p.y && 2 * p.x + p.w === c.tiles && 2 * p.y + ph === c.tilesY) room = p.x * t;
    }
    if (room !== null && nx - 2 * room >= 2 && ny - 2 * room >= 2) out.frame = [room, room, nx - 2 * room, ny - 2 * room];
    return out;
}

export class CanvasArea extends Area {
    constructor(name, tiles, tilesY = tiles, ground = 0) {
        super(name, tiles, undefined, undefined, undefined, tilesY);
        this.canvas = {
            ground,
            // The header's version (null: not on the engine yet) and the header text last saved, to tell whether it changed.
            version: null,
            savedHeader: null,
            // Each block's version on the engine (a block left out is NONE).
            versions: new Map(),
            // Blocks changed since they were last saved: name to a count that moves on with each change, so a save answered
            // after a later change leaves the block to save again.
            dirty: new Map(),
            stamp: 0,
            // Cutting (step 6): the pieces, rectangles of tiles, and the counter their numbers come from.
            pieces: [],
            pieceNextId: 1,
            // What the engine's tags start with in every piece (null: the canvas's name): a canvas made from an area keeps its.
            tagPrefix: null,
        };
        this.module = name;
        // The soft paint's blend layer (LAYERS): the area's own where it has one, else null until a block gives it one.
        this.blend ??= null;
    }

    /** The tag of entrance `e`'s door, as the engine tags it in the piece it ends up in. */
    doorTag(e) {
        return `${this.canvas.tagPrefix ?? this.name}_ent${e.id}`;
    }

    /** Blocks each way. */
    blocks() {
        return [Math.ceil(this.tiles / BLOCK_TILES), Math.ceil(this.tilesY / BLOCK_TILES)];
    }

    /** Block (bx, by)'s first sample and its width and height in samples. */
    blockRect(bx, by) {
        const i0 = bx * BLOCK_STEP,
            j0 = by * BLOCK_STEP;
        return { i0, j0, w: Math.min(BLOCK_STEP, this.nx - 1 - i0) + 1, h: Math.min(BLOCK_STEP, this.ny - 1 - j0) + 1 };
    }

    /** The names of the blocks holding any sample of rectangle `r` (i0..i1, j0..j1): a sample on a shared row is in both. */
    blocksOf(r) {
        const [bx, by] = this.blocks(),
            out = [];
        const range = (a, b, n) => [Math.max(0, Math.ceil(a / BLOCK_STEP) - 1), Math.min(n - 1, Math.floor(b / BLOCK_STEP))];
        const [x0, x1] = range(r.i0, r.i1, bx),
            [y0, y1] = range(r.j0, r.j1, by);
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                const b = this.blockRect(x, y);
                if (r.i1 >= b.i0 && r.i0 <= b.i0 + b.w - 1 && r.j1 >= b.j0 && r.j0 <= b.j0 + b.h - 1) out.push(blockKey(x, y));
            }
        return out;
    }

    /** Notes that samples `r` changed: their blocks go with the next save. */
    markChanged(r) {
        if (!r) return;
        const c = this.canvas;
        c.stamp++;
        for (const k of this.blocksOf(r)) c.dirty.set(k, c.stamp);
    }

    /** Every block changed (a new canvas whose ground isn't flat). */
    markAll() {
        this.markChanged({ i0: 0, i1: this.nx - 1, j0: 0, j1: this.ny - 1 });
    }

    // A change found when an undo step settles, and one an undo or redo puts back, both reach blocks.
    changedSince(base) {
        const r = super.changedSince(base);
        this.markChanged(r);
        return r;
    }

    apply(s) {
        this.markChanged(s.rect);
        return super.apply(s);
    }

    /** Finds what changed since the last undo step began (into that step, as an undo would), so its blocks are dirty. */
    settleChanges() {
        this.settle(this.undoStack.at(-1));
    }

    /** Block `key`'s grids, copied out of the canvas, in the layers' order (null for a layer that may be left out and is
     *  empty there). */
    blockData(key) {
        const [x, y] = parseKey(key),
            { i0, j0, w, h } = this.blockRect(x, y);
        return LAYERS.map(({ field, Type, empty }) => {
            const src = this[field];
            if (!src) return empty ? null : new Type(w * h);
            const out = new Type(w * h);
            for (let j = 0; j < h; j++) {
                const a = (j0 + j) * this.nx + i0;
                out.set(src.subarray(a, a + w), j * w);
            }
            return empty?.(out) ? null : out;
        });
    }

    /** Puts block `key`'s grids (blockData's form) into the canvas. */
    setBlock(key, layers) {
        const [x, y] = parseKey(key),
            { i0, j0, w, h } = this.blockRect(x, y);
        LAYERS.forEach(({ field, Type, empty }, n) => {
            // (a layer a block leaves out is empty there: cleared where the canvas has it)
            const src = layers[n] ?? (empty && this[field] ? new Type(w * h) : null);
            if (!src) return;
            this[field] ??= new Type(this.nx * this.ny);
            for (let j = 0; j < h; j++) this[field].set(src.subarray(j * w, (j + 1) * w), (j0 + j) * this.nx + i0);
        });
    }

    /** The header the engine keeps (canvas.json): what an area's JSON holds besides its ground's grids, which are in the
     *  blocks. (Not Area.toJSON: it encodes the whole grid, 30 ms at 64 by 64, only to drop it.) */
    header() {
        const o = Object.fromEntries(HEADER_FIELDS.map(f => [f, this[f]]));
        // (none set: no key, so a canvas saved before the Export dialog reads the same to publish)
        if (o.export == null) delete o.export;
        // (no roads: no keys, so a canvas without any reads as before them)
        if (!o.curves.length) delete o.curves;
        else o.curves = curvesForSave(o.curves);
        if (o.nextCurveId <= 1) delete o.nextCurveId;
        // (no bridges or walls: no keys, as an area's)
        for (const [list, id] of [
            ['bridges', 'nextBridgeId'],
            ['walls', 'nextWallId'],
        ]) {
            if (!o[list].length) delete o[list];
            if (o[id] <= 1) delete o[id];
        }
        // (no groups: no key, as an area's)
        if (!o.groups.length) delete o.groups;
        if (!o.layers.length) delete o.layers;
        // (what its pieces brought back from the toolset, roundtrip.js: none, no key)
        if (!o.roundTrips?.length) delete o.roundTrips;
        Object.assign(o, picturesForSave(this.underlays));
        o.lights = this.lightsForExport();
        const prefix = this.canvas.tagPrefix ? { tagPrefix: this.canvas.tagPrefix } : {};
        return {
            ...o,
            ...prefix,
            kind: 'surface',
            ground: this.canvas.ground,
            pieces: this.canvas.pieces,
            pieceNextId: this.canvas.pieceNextId,
        };
    }

    /** What the next save sends: the header when it changed (with its base), and each dirty block with its base; `stamps`, the
     *  count each block was sent at (see `dirty`). null when nothing changed. */
    saveBody() {
        this.settleChanges();
        const c = this.canvas,
            header = JSON.stringify(this.header()),
            blocks = [],
            stamps = new Map();
        for (const [key, stamp] of c.dirty) {
            const b = { block: key, base: c.versions.get(key) ?? NONE };
            this.blockData(key).forEach((data, n) => {
                if (data) b[LAYERS[n].key] = toB64(new Uint8Array(data.buffer));
            });
            blocks.push(b);
            stamps.set(key, stamp);
        }
        const headerChanged = header !== c.savedHeader;
        if (!headerChanged && !blocks.length) return null;
        const body = { blocks };
        if (headerChanged) Object.assign(body, { header: JSON.parse(header), base: c.version });
        return { body, header, stamps };
    }

    /** The engine saved `sent` (saveBody's) and answered `answer` (`{ version, blocks }`): its versions are the canvas's now,
     *  and the blocks not changed again since are clean. */
    saved(sent, answer) {
        const c = this.canvas;
        if (answer.version) c.version = answer.version;
        if (sent.body.header) c.savedHeader = sent.header;
        for (const [key, v] of Object.entries(answer.blocks ?? {})) c.versions.set(key, v);
        for (const [key, stamp] of sent.stamps) if (c.dirty.get(key) === stamp) c.dirty.delete(key);
    }

    /** A new canvas: its ground as Area.create starts it ('flat', 'hills' or 'rough', at `base` metres), every block that
     *  isn't flat at `base` to save. */
    static create(name, tiles, start = 'flat', base = 5, tilesY = tiles) {
        const c = new CanvasArea(name, tiles, tilesY, base);
        c.created = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
        const { nx, ny } = c;
        c.heights.fill(base);
        if (start === 'hills' || start === 'rough') {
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
            for (let k = 0; k < nx * ny; k++) c.heights[k] = base + noise[k] * amplitude;
            c.markAll();
        }
        c.floodWater();
        return c;
    }

    /**
     * Canvas `name` made from surface area `a` (File, Make a canvas from this area: docs/DESIGN-canvas-cut.md, step 8), `room`
     * tiles bigger on each side. The area becomes piece 1, named as it is, where it was: its band is the canvas's ground round
     * it, as far as a piece's halo reaches, so cutting that piece out gives the area back; past the band, the band's edge carried
     * outward, as the engine carries a canvas's edge. Its tags keep the area's name (`tagPrefix`), so its doors keep theirs.
     * `a` is left as it was.
     */
    static fromArea(a, name, room) {
        if (a.enclosed()) throw new Error('A cave or an interior has no edge to grow from: only an open area becomes a canvas.');
        const tiles = a.tiles + 2 * room,
            tilesY = a.tilesY + 2 * room;
        if (tiles > MAX_TILES || tilesY > MAX_TILES)
            throw new Error(`That makes it ${tiles}×${tilesY} tiles: at most ${MAX_TILES} each way.`);
        const c = new CanvasArea(name, tiles, tilesY, 0),
            off = room * (TILE / SPACING),
            metres = room * TILE;
        c.created = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
        // The ground: the band's grids (the area's own in their middle), or the area's without one, their edge carried out.
        a.band?.sync(a);
        const g = a.band ?? { nx: a.nx, ny: a.ny, n: 0, heights: a.heights, materials: a.materials },
            at = (i, n) => Math.min(Math.max(i, 0), n - 1);
        for (let j = 0; j < c.ny; j++) {
            const row = at(j - off + g.n, g.ny) * g.nx;
            for (let i = 0; i < c.nx; i++) {
                const k = row + at(i - off + g.n, g.nx);
                c.heights[j * c.nx + i] = g.heights[k];
                c.materials[j * c.nx + i] = g.materials[k];
            }
        }
        // The soft paint's blend layer as far as the band's (a road's soft edge past the area's edge too), the chasm and the cover the area's.
        if (a.band) {
            c.blend = new Uint16Array(c.nx * c.ny);
            for (let j = 0; j < c.ny; j++) {
                const bj = j - off + g.n;
                if (bj < 0 || bj >= g.ny) continue;
                for (let i = 0; i < c.nx; i++) {
                    const bi = i - off + g.n;
                    if (bi >= 0 && bi < g.nx) c.blend[j * c.nx + i] = g.blend[bj * g.nx + bi];
                }
            }
        }
        for (const field of a.band ? ['chasm', 'cover'] : ['chasm', 'cover', 'blend']) {
            const src = a[field];
            if (!src) continue;
            const out = new src.constructor(c.nx * c.ny);
            for (let j = 0; j < a.ny; j++) out.set(src.subarray(j * a.nx, (j + 1) * a.nx), (j + off) * c.nx + off);
            c[field] = out;
        }
        dropEmpty(c);
        const moved = p => ({ ...p, x: p.x + metres, y: p.y + metres }),
            outline = t => (Array.isArray(t.outline) ? { ...t, outline: t.outline.map(([x, y]) => [x + metres, y + metres]) } : t);
        c.palette = [...a.palette];
        c.water = a.water.map(w => ({ ...w, i: w.i + off, j: w.j + off, ...(w.bounds && { bounds: w.bounds.map(v => v + off) }) }));
        c.objects = a.objects.map(moved);
        c.things = structuredClone(a.things).map(t => outline(moved(t)));
        c.entrances = a.entrances.map(e => withDoor(moved(e), metres, metres));
        c.ambience = a.ambience.map(moved);
        const by = ([x, y]) => [x + metres, y + metres];
        c.bridges = structuredClone(a.bridges).map(b => ({ ...b, from: by(b.from), to: by(b.to), ...(b.via && { via: b.via.map(by) }) }));
        c.walls = structuredClone(a.walls).map(w => ({ ...w, points: w.points.map(by) }));
        // The roads, onto the canvas's samples (their paint past the area's edge now the canvas's own ground).
        c.curves = curvesOnto(a, c.nx, c.ny, off);
        // (a coast's sea runs on past the band to the canvas's edge, as its ground does: its water there too)
        for (const s of c.curves) if (s.frame) floodAgain(c, s);
        // The saved groups, but an imported object: those stay with the area's piece, which the canvas doesn't show (groups.js).
        c.groups = a.groups.map(g => ({ ...g, members: g.members.filter(m => !m.startsWith('original:')) }));
        tidyGroups(c);
        // The layers, as the area had them (curves keep their ids); its pictures are the area's, kept under its name, as before.
        c.layers = structuredClone(a.layers);
        tidyLayers(c);
        if (a.lights) {
            c.lights = Array.from({ length: tiles * tilesY }, () => [0, 0]);
            for (let ty = 0; ty < a.tilesY; ty++)
                for (let tx = 0; tx < a.tiles; tx++) c.lights[(ty + room) * tiles + tx + room] = [...a.lights[ty * a.tiles + tx]];
        }
        Object.assign(c, {
            atmosphere: structuredClone(a.atmosphere),
            shadow: a.shadow,
            nextObjectId: a.nextObjectId,
            nextThingId: a.nextThingId,
            entranceNextId: a.entranceNextId,
            nextCurveId: a.nextCurveId,
            nextBridgeId: a.nextBridgeId,
            nextWallId: a.nextWallId,
            // (the canvas's own, for pieces cut later: the area's tag stays with the area's piece)
            settings: (({ tag, ...rest }) => structuredClone(rest))(a.settings ?? {}),
        });
        c.canvas.tagPrefix = a.name;
        c.canvas.pieces = [
            {
                id: 1,
                name: a.name,
                x: room,
                y: room,
                w: a.tiles,
                h: a.tilesY,
                ...(a.settings && { settings: structuredClone(a.settings) }),
                ...(a.atmosphere && { atmosphere: structuredClone(a.atmosphere) }),
                // (an imported area's own objects, as changed, in its own metres: they belong to the area this piece replaces)
                originals: structuredClone(a.originals),
            },
        ];
        c.canvas.pieceNextId = 2;
        c.markAll();
        c.floodWater();
        return c;
    }

    /** Why the canvas can't have `sides` (resized) more tiles, or null when it can: its size, or the pieces it would cut. */
    whyNotResize({ west, east, south, north }) {
        const sides = [west, east, south, north],
            tiles = this.tiles + west + east,
            tilesY = this.tilesY + south + north;
        if (!sides.every(Number.isInteger)) return 'Each side is a whole number of tiles.';
        if (!sides.some(v => v)) return 'Nothing to change yet: every side is 0.';
        if (Math.min(tiles, tilesY) < MIN_TILES || Math.max(tiles, tilesY) > MAX_TILES)
            return `That makes it ${tiles}×${tilesY} tiles: a canvas is ${MIN_TILES} to ${MAX_TILES} each way.`;
        const cut = this.canvas.pieces.filter(
            p => p.x + west < 0 || p.y + south < 0 || p.x + west + p.w > tiles || p.y + south + p.h > tilesY,
        );
        if (!cut.length) return null;
        const names = cut.map(p => p.name).join(', ');
        return `That would cut into ${names}: take ${cut.length > 1 ? 'those pieces' : 'that piece'} out in Pieces mode first, or leave ${cut.length > 1 ? 'them' : 'it'} room.`;
    }

    /**
     * The canvas with `west`, `east`, `south` and `north` tiles more on each side, fewer where negative (File, Resize canvas): a
     * new CanvasArea, this one left as it was. Everything keeps its place on the ground. Room added carries the edge outward, as
     * the engine carries a canvas's edge, so the pieces along it look as they did. What lies past a side taken in is left out:
     * `{ canvas, lost }`, `lost` how many `objects`, `things`, `entrances`, `effects`, `bridges` and `walls` went, and the drawn
     * curves let go of or gone (curvesResized). Throws where whyNotResize says why not.
     */
    resized(sides) {
        const why = this.whyNotResize(sides);
        if (why) throw new Error(why);
        const { west, east, south, north } = sides,
            t = TILE / SPACING,
            di = west * t,
            dj = south * t,
            mx = west * TILE,
            my = south * TILE,
            c = new CanvasArea(this.name, this.tiles + west + east, this.tilesY + south + north, this.canvas.ground),
            { nx, ny } = this,
            at = (i, n) => Math.min(Math.max(i, 0), n - 1);
        for (const f of [...HEADER_FIELDS, 'underlays']) if (!['name', 'tiles', 'tilesY'].includes(f)) c[f] = structuredClone(this[f]);
        for (const { field, Type } of LAYERS) {
            const src = this[field];
            if (!src) continue;
            const out = new Type(c.nx * c.ny);
            for (let j = 0; j < c.ny; j++) {
                const row = at(j - dj, ny) * nx;
                for (let i = 0; i < c.nx; i++) out[j * c.nx + i] = src[row + at(i - di, nx)];
            }
            c[field] = out;
        }
        dropEmpty(c);
        // (only a side taken in leaves anything out: an object may stand a little past an edge that stays)
        const on = (x, y) => !((west < 0 && x < 0) || (south < 0 && y < 0) || (east < 0 && x > c.sizeX) || (north < 0 && y > c.sizeY)),
            lost = {},
            keep = (name, list, points, move) => {
                const kept = list.map(move).filter(o => points(o).every(([x, y]) => on(x, y)));
                lost[name] = list.length - kept.length;
                return kept;
            },
            moved = p => ({ ...p, x: p.x + mx, y: p.y + my }),
            point = ([x, y]) => [x + mx, y + my],
            place = p => [[p.x, p.y]];
        c.objects = keep('objects', c.objects, place, moved);
        c.things = keep(
            'things',
            c.things,
            o => [[o.x, o.y], ...(Array.isArray(o.outline) ? o.outline : [])],
            o => ({ ...moved(o), ...(Array.isArray(o.outline) && { outline: o.outline.map(point) }) }),
        );
        c.entrances = keep('entrances', c.entrances, place, e => withDoor(moved(e), mx, my));
        // (what those notes would put back stands where it did before)
        c.roundTrips = [];
        c.ambience = keep('effects', c.ambience, place, moved);
        c.bridges = keep(
            'bridges',
            c.bridges,
            b => [b.from, b.to],
            b => ({ ...b, from: point(b.from), to: point(b.to), ...(b.via && { via: b.via.map(point) }) }),
        );
        c.walls = keep(
            'walls',
            c.walls,
            w => w.points,
            w => ({ ...w, points: w.points.map(point) }),
        );
        c.underlays = c.underlays.map(moved);
        const there = new Set(c.objects.map(o => o.id)),
            was = new Set(this.objects.map(o => o.id)),
            curves = curvesResized(this.curves, this, c, di, dj, id => there.has(id) || !was.has(id));
        c.curves = curves.curves;
        lost.letGo = curves.letGo;
        lost.gone = curves.gone;
        resizeWater(this, c, di, dj);
        // (a sea, or a stream that ran out past its old area, goes on over the room beyond the edge it reached)
        const edge = k => k < nx || k >= nx * (ny - 1) || k % nx === 0 || k % nx === nx - 1,
            reached = new Set(this.curves.filter(r => r.bed?.some(([k]) => edge(k))).map(r => r.id));
        for (const s of c.curves) if (reached.has(s.id) && (s.frame || s.shape === 'coast')) floodAgain(c, s);
        if (this.lights) {
            c.lights = Array.from({ length: c.tiles * c.tilesY }, (_, k) => {
                const tx = (k % c.tiles) - west,
                    ty = Math.floor(k / c.tiles) - south;
                return tx >= 0 && ty >= 0 && tx < this.tiles && ty < this.tilesY ? [...this.lights[ty * this.tiles + tx]] : [0, 0];
            });
        }
        tidyGroups(c);
        tidyLayers(c);
        Object.assign(c.canvas, {
            tagPrefix: this.canvas.tagPrefix,
            pieces: this.canvas.pieces.map(p => ({ ...structuredClone(p), x: p.x + west, y: p.y + south })),
            pieceNextId: this.canvas.pieceNextId,
        });
        c.markAll();
        c.floodWater();
        return { canvas: c, lost };
    }

    /** The canvas from its header (the engine's `GET /api/canvas` answer: `header`, `version`, `blocks`) and its blocks' files
     *  (`files`: name to the block file's bytes, for those that have one; the rest are flat at the header's ground). */
    static fromHeader(answer, files) {
        const h = answer.header,
            c = new CanvasArea(h.name, h.tiles, h.tilesY ?? h.tiles, h.ground ?? 0);
        // (everything but the grids, read as an area's)
        const area = Area.fromJSON({
            ...h,
            tiles: 3,
            tilesY: 3,
            heights: toB64(new Uint8Array(new Float32Array(49 * 49).buffer)),
            materials: null,
            band: null,
            water: [],
            // (its curves are read below, against the canvas's samples: against these few, most would be left out, and said so)
            curves: undefined,
        });
        for (const f of Object.keys(area)) {
            if (
                [
                    'name',
                    'tiles',
                    'tilesY',
                    'nx',
                    'ny',
                    'sizeX',
                    'sizeY',
                    'heights',
                    'materials',
                    'blend',
                    'chasm',
                    'cover',
                    'waterLevel',
                    'surfaceLevel',
                ].includes(f)
            )
                continue;
            if (['undoStack', 'redoStack', 'undoBase', 'band', 'bandBase', 'canvas'].includes(f)) continue;
            c[f] = area[f];
        }
        c.band = null;
        c.lights = Array.isArray(h.lights) && h.lights.length === c.tiles * c.tilesY ? h.lights : null;
        c.heights.fill(c.canvas.ground);
        const [bx, by] = c.blocks();
        for (let y = 0; y < by; y++)
            for (let x = 0; x < bx; x++) {
                const key = blockKey(x, y),
                    bytes = files[key];
                if (!bytes) continue;
                const { w, h: bh } = c.blockRect(x, y);
                c.setBlock(key, decodeBlock(bytes, w, bh));
            }
        c.canvas.version = answer.version;
        c.canvas.versions = new Map(Object.entries(answer.blocks ?? {}));
        c.canvas.pieces = Array.isArray(h.pieces) ? h.pieces : [];
        c.canvas.pieceNextId = h.pieceNextId ?? 1;
        c.canvas.tagPrefix = typeof h.tagPrefix === 'string' && h.tagPrefix ? h.tagPrefix : null;
        c.roundTrips = Array.isArray(h.roundTrips) ? h.roundTrips : [];
        c.water = Array.isArray(h.water) ? h.water : [];
        // (read against the canvas's own samples: the area read above was 3 tiles)
        const curves = curvesFromSave(h.curves);
        c.curves = validCurves(curves, c.nx * c.ny, 0, c.nx) ? curves.map(r => carriedToFrame(r, c)) : [];
        c.nextCurveId = Math.max(Number.isInteger(h.nextCurveId) ? h.nextCurveId : 1, ...c.curves.map(r => r.id + 1));
        dropEmpty(c);
        c.floodWater();
        c.canvas.savedHeader = JSON.stringify(c.header());
        return c;
    }
}

/** Entrance `e` with its door, where the toolset put it, moved by `dx`, `dy` too (one deleted there is `false`). */
const withDoor = (e, dx, dy) =>
    e.door && typeof e.door === 'object' ? { ...e, door: { ...e.door, x: e.door.x + dx, y: e.door.y + dy } } : e;

/** Fills stream or coast `s` of canvas `c` again, its bed having grown past the edge it reached; as it was when it can't be. */
function floodAgain(c, s) {
    if (s.level == null) return;
    let bodies;
    try {
        bodies = streamBodies(c, s);
    } catch {
        return; // (its water as it was)
    }
    let nextId = Math.max(0, ...c.water.map(w => w.id ?? 0)) + 1;
    const gone = new Set(s.water);
    c.water = c.water.filter(w => !gone.has(w.id));
    s.water = bodies.map(() => nextId++);
    c.water.push(...bodies.map((b, n) => ({ ...b, bounds: [...b.bounds], id: s.water[n] })));
}

/**
 * Gives canvas `c` the water of `old`, whose sample (i, j) is its (i + di, j + dj). A body the new edge cuts may lose the sample
 * it is filled from, or fall into parts: each part left is filled from one of its own (the first keeps the body's id), and the
 * curves that hold it name them all.
 */
function resizeWater(old, c, di, dj) {
    const { nx, ny } = c,
        inside = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny,
        wet = new Uint8Array(old.nx * old.ny),
        part = new Uint8Array(nx * ny),
        parts = new Map();
    let nextId = Math.max(0, ...old.water.map(w => w.id ?? 0)) + 1;
    c.water = [];
    for (const w of old.water) {
        const body = { ...w, i: w.i + di, j: w.j + dj },
            b = w.bounds?.map((v, n) => v + (n % 2 ? dj : di));
        if (b) body.bounds = [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(nx - 1, b[2]), Math.min(ny - 1, b[3])];
        const whole = b ? inside(b[0], b[1]) && inside(b[2], b[3]) : inside(di, dj) && inside(di + old.nx - 1, dj + old.ny - 1);
        if (whole) {
            c.water.push(body);
            continue;
        }
        const seen = [],
            filled = [],
            made = [];
        old.flood(w, wet, k => seen.push(k));
        // (its own sample first, so the part holding it keeps it)
        for (const k of [w.j * old.nx + w.i, ...seen]) {
            const i = (k % old.nx) + di,
                j = Math.floor(k / old.nx) + dj;
            if (!wet[k] || !inside(i, j) || part[j * nx + i]) continue;
            const one = { ...body, i, j, ...(made.length && w.id != null && { id: nextId++ }) };
            c.flood(one, part, m => filled.push(m));
            made.push(one);
        }
        for (const k of seen) wet[k] = 0;
        for (const m of filled) part[m] = 0;
        c.water.push(...made);
        if (w.id != null)
            parts.set(
                w.id,
                made.map(m => m.id),
            );
    }
    if (parts.size) c.curves = c.curves.map(r => (r.water ? { ...r, water: r.water.flatMap(id => parts.get(id) ?? [id]) } : r));
}

/** Drops canvas `c`'s layers it keeps none of when they are empty everywhere (`drop`), as an area keeps no chasm mask without
 *  a chasm. */
export function dropEmpty(c) {
    for (const { field, empty, drop } of LAYERS) if (drop && c[field] && empty(c[field])) c[field] = null;
}

/** Layer `layer`'s values from their little-endian `bytes` (a save's or a block file's). */
export const layerFrom = (bytes, layer) => new layer.Type(bytes.slice().buffer);

/** Block name `b03_02` as [3, 2]. */
function parseKey(key) {
    const m = /^b(\d{2})_(\d{2})$/.exec(key);
    if (!m) throw new Error(`bad block name ${key}`);
    return [+m[1], +m[2]];
}

/** The grids in block file `bytes` (the engine's format 1, src/canvas.rs), which must be `w` by `h` samples: [heights, paint,
 *  chasm or null]. Its check sum is the engine's to check: it read the file whole before sending it. */
export function decodeBlock(bytes, w, h) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'LSCB' || v.getUint16(4, true) !== 1) throw new Error('not a canvas block (format 1)');
    const flags = v.getUint16(6, true),
        n = w * h;
    if (v.getUint16(8, true) !== w || v.getUint16(10, true) !== h)
        throw new Error(`a block of ${v.getUint16(8, true)} by ${v.getUint16(10, true)} samples, not ${w} by ${h}`);
    const heights = new Float32Array(n);
    for (let k = 0; k < n; k++) heights[k] = v.getFloat32(12 + k * 4, true);
    let at = 12 + n * 4;
    const out = [heights];
    for (const layer of LAYERS.slice(1)) {
        if (layer.flag && !(flags & layer.flag)) {
            out.push(null);
            continue;
        }
        const size = n * layer.Type.BYTES_PER_ELEMENT;
        out.push(layerFrom(bytes.subarray(at, at + size), layer));
        at += size;
    }
    if (bytes.length !== at + 8) throw new Error('a block of the wrong length');
    return out;
}

/** Bytes as base64. */
export function toB64(bytes) {
    let bin = '';
    for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
    return btoa(bin);
}

/** Base64 as bytes. */
export function fromB64(text) {
    const bin = atob(text),
        out = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
    return out;
}
