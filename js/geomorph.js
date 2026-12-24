// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Geomorphs (the engine's docs/DESIGN-geomorphs.md): a square of whole tiles cut from an area with every grid and list it holds,
// kept in a set beside the areas, and stamped into another area turned by 90° steps and mirrored, its paint mapped to that
// area's palette by texture name and its records given fresh ids and tags. Where a stamp meets ground already there, the
// shared sample row takes the mean of the two and half a tile each side eases towards it (the seam); rock stays rock.
//
// A geomorph as the engine's API carries it (its docs/DESIGN-geomorphs.md and the set files): { id, name, kind (the area's:
// 'underground' or 'interior'), roof, base (the height its sockets' levels count from), palette (texture ids), sockets,
// ground: { width, heights, paint, chasm?, blend?, cover? }, lists: { objects, things, entrances, water, ambience, lights } }. The
// ground's grids are a canvas block's (base64), `width` samples a side (size·16+1), rows from the south; the lists' points are
// metres from the geomorph's south-west corner, water seeds its samples, lights a pair a tile. Nothing here reads the page:
// commands.js applies it.

import { TILE, VOID_BELOW, toBase64, fromBase64 } from './area.js';
import { digFloor, moveCarve, roofMove } from './roof.js';
import { blendValue, secondOf, weightOf } from './blend.js';
import { coverFrom } from './cover.js';

// (16 samples a tile, area.js TILE / SPACING: written out, as area.js imports this file for validLayout)
const PER_TILE = 16;
/** Samples each side of a seam that ease towards it: half a tile. */
export const SEAM = PER_TILE / 2;
/** The sides. */
export const SIDES = ['n', 'e', 's', 'w'];
/** Floor levels count in steps of this many metres (the engine's TRANSITION). */
export const LEVEL_STEP = 5;

/** The geomorph kind of `area` (its own: 'underground' or 'interior'), or null when it has none (open ground: not yet). */
export function kindOf(area) {
    return area.enclosed() ? area.kind : null;
}

/** The floor level a cave's or interior's sockets count from: the floor it is dug down to. */
export function baseOf(area) {
    return digFloor(area);
}

/** Geomorph `gm` (cutGeomorph's) as set `info` (its roof and rock) holds its geomorphs: its rock at the set's roof and its floor
 *  at the set's, so one cut from a higher or lower cave joins the others. */
export function fitToSet(gm, info) {
    const lift = baseOf(info) - baseOf(gm);
    if (gm.roof == null || info.roof == null || (gm.roof === info.roof && lift === 0)) return gm;
    const out = structuredClone(gm),
        move = roofMove(gm.roof, info.roof, lift),
        heights = new Float32Array(fromBase64(gm.ground.heights).buffer),
        top = info.roof - VOID_BELOW;
    if (heights.some(v => v < gm.roof - VOID_BELOW && v + lift >= top && v <= gm.roof - 2))
        throw new Error(
            `its floors reach higher than this set's roof, ${round(info.roof - baseOf(info))} m over the floor: start a new set`,
        );
    out.ground.heights = toBase64(new Uint8Array(heights.map(move).buffer));
    for (const list of ['objects', 'things', 'entrances', 'ambience'])
        for (const r of out.lists?.[list] ?? []) if (Number.isFinite(r.z)) r.z = round(r.z + lift);
    for (const e of out.lists?.entrances ?? []) {
        if (Number.isFinite(e.floor)) e.floor = round(e.floor + lift);
        moveCarve(e, move);
    }
    for (const w of out.lists?.water ?? []) w.level += lift;
    return Object.assign(out, { roof: info.roof, rock: info.rock, base: baseOf(info) });
}

// --- Turning and mirroring ----------------------------------------------------------------------------------------------------

/** Sample (i, j) of a square grid `n` samples a side, mirrored west to east when `mirror`, then turned `turn` × 90°
 *  anticlockwise: where it lands, [i, j]. Exact on the grid: nothing is resampled. */
export function turnIndex(i, j, n, turn, mirror) {
    if (mirror) i = n - 1 - i;
    for (let t = 0; t < (turn & 3); t++) [i, j] = [n - 1 - j, i];
    return [i, j];
}

/** Point (x, y) (metres) of a square `s` metres a side, mirrored and turned as turnIndex. */
export function turnPoint(x, y, s, turn, mirror) {
    if (mirror) x = s - x;
    for (let t = 0; t < (turn & 3); t++) [x, y] = [s - y, x];
    return [x, y];
}

/** A bearing (radians anticlockwise from east) mirrored and turned as turnIndex, kept in [0, 2π) to the millionth. */
export function turnBearing(b, turn, mirror) {
    let r = (mirror ? Math.PI - b : b) + ((turn & 3) * Math.PI) / 2;
    r %= 2 * Math.PI;
    if (r < 0) r += 2 * Math.PI;
    return Math.round(r * 1e6) / 1e6;
}

/** Sides' sockets ({ n, e, s, w }: n and s read west to east, e and w south to north) mirrored and turned as turnIndex. */
export function turnSockets(sockets, turn, mirror) {
    let s = { n: [...sockets.n], e: [...sockets.e], s: [...sockets.s], w: [...sockets.w] };
    if (mirror) s = { n: [...s.n].reverse(), s: [...s.s].reverse(), e: s.w, w: s.e };
    for (let t = 0; t < (turn & 3); t++) s = { w: s.n, n: [...s.e].reverse(), e: s.s, s: [...s.w].reverse() };
    return s;
}

/** Ground `g` (readGround's) mirrored and turned as turnIndex: a new one. */
export function turnGround(g, turn, mirror) {
    const { n, size } = g,
        out = {
            size,
            n,
            heights: new Float32Array(n * n),
            materials: new Uint8Array(n * n),
            blend: g.blend ? new Uint16Array(n * n) : null,
            chasm: g.chasm ? new Uint8Array(n * n) : null,
            cover: g.cover ? new Uint8Array(n * n) : null,
            lights: g.lights ? new Array(size * size) : null,
        };
    for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
            const [a, b] = turnIndex(i, j, n, turn, mirror),
                from = j * n + i,
                to = b * n + a;
            out.heights[to] = g.heights[from];
            out.materials[to] = g.materials[from];
            if (g.blend) out.blend[to] = g.blend[from];
            if (g.chasm) out.chasm[to] = g.chasm[from];
            if (g.cover) out.cover[to] = g.cover[from];
        }
    if (g.lights)
        for (let ty = 0; ty < size; ty++)
            for (let tx = 0; tx < size; tx++) {
                const [a, b] = turnIndex(tx, ty, size, turn, mirror);
                out.lights[b * size + a] = [...g.lights[ty * size + tx]];
            }
    return out;
}

/** Lists `lists` (a geomorph's) mirrored and turned as turnIndex in a square of `size` tiles: new copies. A thing's outline
 *  keeps its winding (a mirror reverses its corners). */
export function turnLists(lists, size, turn, mirror) {
    const s = size * TILE,
        n = size * PER_TILE + 1,
        at = r => {
            const [x, y] = turnPoint(r.x, r.y, s, turn, mirror);
            return { x: round(x), y: round(y) };
        };
    // (Mirrored, a tilt tips the other way: its own X stays its X, its Y points the other way.)
    const turned = r => ({
        ...('bearing' in r && { bearing: turnBearing(r.bearing ?? 0, turn, mirror) }),
        ...(mirror && r.pitch && { pitch: -r.pitch }),
    });
    return {
        objects: (lists?.objects ?? []).map(o => ({ ...structuredClone(o), ...at(o), ...turned(o) })),
        ambience: (lists?.ambience ?? []).map(o => ({ ...structuredClone(o), ...at(o), ...turned(o) })),
        things: (lists?.things ?? []).map(t => {
            const c = { ...structuredClone(t), ...at(t), ...turned(t) };
            if (Array.isArray(t.outline)) {
                const o = t.outline.map(([x, y]) => turnPoint(x, y, s, turn, mirror).map(round));
                c.outline = mirror ? o.reverse() : o;
            }
            return c;
        }),
        entrances: (lists?.entrances ?? []).map(e => ({ ...structuredClone(e), ...at(e), dir: turnBearing(e.dir ?? 0, turn, mirror) })),
        water: (lists?.water ?? []).map(w => {
            const [i, j] = turnIndex(w.i, w.j, n, turn, mirror);
            const { bounds: _, ...rest } = structuredClone(w);
            return { ...rest, i, j };
        }),
    };
}

const round = v => Math.round(v * 1000) / 1000;

// --- Ground as the files carry it ---------------------------------------------------------------------------------------------

/** A geomorph's `ground` (base64 grids, a canvas block's) and its `lights` (a pair a tile, or none) as arrays: { size, n,
 *  heights, materials, blend, chasm, cover, lights }. */
export function readGround(o, lights = null) {
    const n = o.width,
        size = (n - 1) / PER_TILE;
    if (!Number.isInteger(size) || size < 1) throw new Error(`a geomorph's ground is a whole number of tiles, not ${n} samples`);
    const heights = new Float32Array(fromBase64(o.heights).buffer.slice(0));
    if (heights.length !== n * n) throw new Error(`a ${size}-tile geomorph's heights are ${n * n} samples`);
    const materials = o.paint ? fromBase64(o.paint) : new Uint8Array(n * n);
    if (materials.length !== n * n) throw new Error('its paint is another size');
    let blend = null;
    if (o.blend) {
        const b = fromBase64(o.blend);
        if (b.length === 2 * n * n) {
            blend = new Uint16Array(n * n);
            for (let k = 0; k < n * n; k++) blend[k] = blendValue(b[2 * k], b[2 * k + 1]);
        }
    }
    const chasm = o.chasm ? fromBase64(o.chasm) : null;
    return {
        size,
        n,
        heights,
        materials,
        blend,
        chasm: chasm?.length === n * n ? chasm : null,
        cover: o.cover ? coverFrom(fromBase64(o.cover), n * n) : null,
        lights: Array.isArray(lights) && lights.length === size * size ? lights : null,
    };
}

/** Arrays `g` (readGround's) as the API carries them: the ground (lights aside, which go in the lists). */
export function groundJSON(g) {
    const out = { width: g.n, heights: toBase64(new Uint8Array(g.heights.buffer.slice(0))), paint: toBase64(g.materials) };
    if (g.blend?.some(v => v >= 256)) {
        const b = new Uint8Array(2 * g.blend.length);
        g.blend.forEach((v, k) => {
            if (v < 256) return;
            b[2 * k] = secondOf(v);
            b[2 * k + 1] = weightOf(v);
        });
        out.blend = toBase64(b);
    }
    if (g.chasm?.includes(1)) out.chasm = toBase64(g.chasm);
    if (g.cover?.some(v => v)) out.cover = toBase64(g.cover);
    return out;
}

/** The size in tiles of geomorph `gm`. */
export const sizeOf = gm => (gm?.ground?.width - 1) / PER_TILE;

// --- Cutting one out ------------------------------------------------------------------------------------------------------------

/** Whether tile rectangle (tx, ty, `size` a side) lies inside `area`. */
export function fits(area, tx, ty, size) {
    return Number.isInteger(tx) && Number.isInteger(ty) && tx >= 0 && ty >= 0 && tx + size <= area.tiles && ty + size <= area.tilesY;
}

/** The geomorph of `area`'s square of `size` tiles from tile (tx, ty) (its south-west corner): every grid, its own palette (only
 *  the textures it uses), and the records standing in it, their points from its corner. No id, name or sockets (the engine reads
 *  those when it is saved). */
export function cutGeomorph(area, tx, ty, size) {
    const kind = kindOf(area);
    if (!kind) throw new Error('only a cave or an interior can be saved as a geomorph');
    if (!fits(area, tx, ty, size)) throw new Error(`a square of ${size} tiles from tile ${tx}, ${ty} doesn't fit in the area`);
    const n = size * PER_TILE + 1,
        i0 = tx * PER_TILE,
        j0 = ty * PER_TILE,
        g = {
            size,
            n,
            heights: new Float32Array(n * n),
            materials: new Uint8Array(n * n),
            blend: new Uint16Array(n * n),
            chasm: area.chasm ? new Uint8Array(n * n) : null,
            cover: area.cover ? new Uint8Array(n * n) : null,
            lights: area.lights ? [] : null,
        };
    const palette = [],
        index = new Map(),
        map = m => {
            if (!index.has(m)) {
                index.set(m, palette.length);
                palette.push(area.palette[m]);
            }
            return index.get(m);
        };
    for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
            const k = (j0 + j) * area.nx + i0 + i,
                o = j * n + i;
            g.heights[o] = area.heights[k];
            g.materials[o] = map(area.materials[k]);
            const v = area.blend[k];
            if (v >= 256) g.blend[o] = blendValue(map(secondOf(v)), weightOf(v));
            if (g.chasm) g.chasm[o] = area.chasm[k];
            if (g.cover) g.cover[o] = area.cover[k];
        }
    if (g.lights) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) g.lights.push([...area.lightAt(tx + x, ty + y)]);
    const x0 = tx * TILE,
        y0 = ty * TILE,
        s = size * TILE,
        inside = r => r.x >= x0 && r.x < x0 + s && r.y >= y0 && r.y < y0 + s,
        local = r => ({ ...structuredClone(r), x: round(r.x - x0), y: round(r.y - y0) });
    const lists = {
        objects: area.objects.filter(inside).map(local),
        things: area.things.filter(inside).map(t => {
            const c = local(t);
            if (Array.isArray(t.outline)) c.outline = t.outline.map(([x, y]) => [round(x - x0), round(y - y0)]);
            return c;
        }),
        entrances: area.entrances.filter(inside).map(local),
        ambience: area.ambience.filter(inside).map(local),
        water: area.water
            .filter(w => w.i >= i0 && w.i <= i0 + n - 1 && w.j >= j0 && w.j <= j0 + n - 1)
            .map(w => {
                const { bounds: _, ...rest } = structuredClone(w);
                return { ...rest, i: w.i - i0, j: w.j - j0 };
            }),
        ...(g.lights?.some(p => p[0] || p[1]) && { lights: g.lights }),
    };
    return { kind, roof: area.roof, rock: area.rock, clearance: area.clearance, base: baseOf(area), palette, ground: groundJSON(g), lists };
}

// --- Sockets --------------------------------------------------------------------------------------------------------------------

/** The sockets of ground `g` (readGround's) as the engine reads them (its contract, for the tests and a preview before a
 *  save; the engine's reader is the one kept): for tile edge k of each side, the 13 samples k·16+2 to k·16+14 on the edge row;
 *  floor where under the rock's top (`roof` less 0.3 m) and not chasm; open when 5 or more are floor, `wide` when all 17 of the
 *  tile edge are; its level the median floor's height over `base` in 5 m steps. */
export function readSockets(g, roof, base) {
    const n = g.n,
        top = roof - VOID_BELOW,
        floor = k => g.heights[k] < top && !g.chasm?.[k];
    const side = at => {
        const out = [];
        for (let t = 0; t < g.size; t++) {
            const from = t * PER_TILE,
                mid = [];
            let all = 0;
            for (let d = 0; d <= PER_TILE; d++) {
                const k = at(from + d);
                if (!floor(k)) continue;
                all++;
                if (d >= 2 && d <= 14) mid.push(g.heights[k]);
            }
            if (mid.length < 5) {
                out.push(null);
                continue;
            }
            mid.sort((a, b) => a - b);
            const median = mid.length % 2 ? mid[(mid.length - 1) / 2] : (mid[mid.length / 2 - 1] + mid[mid.length / 2]) / 2;
            out.push({ level: Math.round((median - base) / LEVEL_STEP), width: all === PER_TILE + 1 ? 'wide' : 'passage' });
        }
        return out;
    };
    return {
        n: side(d => (n - 1) * n + d),
        s: side(d => d),
        e: side(d => d * n + n - 1),
        w: side(d => d * n),
    };
}

/** A geomorph's sockets as the generator matches them: its override where it has one ("closed": closed), else the read one. */
export function effectiveSockets(gm) {
    const out = {};
    for (const side of SIDES)
        out[side] = (gm.sockets?.[side] ?? []).map((s, k) => {
            const o = gm.override?.[side]?.[k];
            return o === 'closed' ? null : (o ?? s);
        });
    return out;
}

/** Whether side `a` (read as its own side reads) meets side `b` of the neighbour across it: closed to closed, open to open at
 *  the same level and width. Both are read in the same direction along the shared line (n/s west to east, e/w south to north). */
export function sidesMeet(a, b) {
    return (
        a.length === b.length &&
        a.every((x, k) => (x === null) === (b[k] === null) && (!x || (x.level === b[k].level && x.width === b[k].width)))
    );
}

// --- Stamping -------------------------------------------------------------------------------------------------------------------

/** Refuses stamping geomorph `gm` into `area` at tile (tx, ty) when it can't be: another kind of area, or not fitting. */
export function checkStamp(area, gm, tx, ty) {
    const kind = kindOf(area);
    if (!kind) throw new Error('geomorphs stamp into a cave or an interior');
    const noun = k => (k === 'underground' ? 'cave' : k);
    if (gm.kind && gm.kind !== kind)
        throw new Error(`a ${noun(gm.kind)}'s geomorph doesn't stamp into an ${noun(kind)}`.replace('an cave', 'a cave'));
    const size = sizeOf(gm);
    if (!Number.isInteger(size) || size < 1) throw new Error('the geomorph has no ground');
    if (!fits(area, tx, ty, size)) throw new Error(`a geomorph of ${size} tiles at tile ${tx}, ${ty} doesn't fit in the area`);
}

/**
 * Stamps geomorph `gm` into `area` with its south-west corner at tile (tx, ty), mirrored (`mirror`, west to east) and then
 * turned `turn` × 90° anticlockwise: every grid copied (paint mapped to the area's palette by texture id), the area's records
 * standing in the square taken out and the geomorph's put in with fresh ids and tags, then the seam blended where the square
 * meets ground already there (`seam`). Its rock stays rock at the area's roof; its floor is lifted by the difference of the two
 * floors (roof.js digFloor), or for a slot of a layout by `level` 5 m steps over `floor` (the layout's lift at level 0: geomorph.js keepLayout's).
 * Returns { rect (samples), added, removed, entrances }.
 */
export function stampGeomorph(area, gm, { tx, ty, turn = 0, mirror = false, seam = true, level = null, floor = 0 }) {
    checkStamp(area, gm, tx, ty);
    const g = turnGround(readGround(gm.ground, gm.lists?.lights), turn, mirror),
        { n, size } = g,
        nx = area.nx,
        i0 = tx * PER_TILE,
        j0 = ty * PER_TILE,
        roof = gm.roof ?? area.roof,
        rockTop = roof - VOID_BELOW,
        lift = Number.isInteger(level) ? level * LEVEL_STEP + floor : gm.roof == null ? 0 : baseOf(area) - baseOf(gm);
    const map = (gm.palette ?? []).map(id => area.materialIndex(id));
    const mat = m => map[m] ?? 0;
    // The rows where the square meets ground already there, as they were.
    const edges = seam ? seamEdges(area, i0, j0, n) : [];
    if (g.chasm?.includes(1)) area.chasm ??= new Uint8Array(area.nx * area.ny);
    if (g.cover?.some(v => v)) area.cover ??= new Uint8Array(area.nx * area.ny);
    for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
            const k = (j0 + j) * nx + i0 + i,
                o = j * n + i;
            area.heights[k] = g.heights[o] >= rockTop ? area.roof : g.heights[o] + lift;
            area.materials[k] = mat(g.materials[o]);
            const v = g.blend?.[o] ?? 0;
            area.blend[k] = v >= 256 ? blendValue(mat(secondOf(v)), weightOf(v)) : 0;
            if (area.chasm) area.chasm[k] = g.chasm?.[o] ?? 0;
            if (area.cover) area.cover[k] = g.cover?.[o] ?? 0;
        }
    if (g.lights || area.lights)
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) area.setLight(tx + x, ty + y, g.lights?.[y * size + x] ?? [0, 0]);
    for (const e of edges) blendSeam(area, e);
    const lists = turnLists(gm.lists, size, turn, mirror);
    const { added, removed, entrances } = placeLists(area, lists, tx, ty, size, lift, roofMove(roof, area.roof, lift));
    const pad = edges.length ? SEAM : 0;
    return {
        rect: {
            i0: Math.max(0, i0 - pad),
            j0: Math.max(0, j0 - pad),
            i1: Math.min(nx - 1, i0 + n - 1 + pad),
            j1: Math.min(area.ny - 1, j0 + n - 1 + pad),
        },
        added,
        removed,
        entrances,
    };
}

/** The area's records in the square (tx, ty, `size` tiles) taken out and `lists` (turned, from the square's corner) put in, with
 *  fresh ids, tags (a cave entrance's door from the area's next id) and heights lifted by `lift` (`move`: the ground's, kept under an
 *  entrance). */
function placeLists(area, lists, tx, ty, size, lift, move) {
    const x0 = tx * TILE,
        y0 = ty * TILE,
        s = size * TILE,
        i0 = tx * PER_TILE,
        j0 = ty * PER_TILE,
        last = size * PER_TILE,
        inside = r => r.x >= x0 && r.x < x0 + s && r.y >= y0 && r.y < y0 + s;
    const removed = [...area.objects.filter(inside), ...area.things.filter(inside)];
    area.objects = area.objects.filter(r => !inside(r));
    area.things = area.things.filter(r => !inside(r));
    area.entrances = area.entrances.filter(r => !inside(r));
    area.ambience = area.ambience.filter(r => !inside(r));
    area.water = area.water.filter(w => !(w.i >= i0 && w.i <= i0 + last && w.j >= j0 && w.j <= j0 + last));
    const moved = r => ({ x: round(r.x + x0), y: round(r.y + y0), ...(Number.isFinite(r.z) ? { z: round(r.z + lift) } : {}) });
    const added = [];
    for (const o of lists.objects) {
        const r = { ...o, ...moved(o), id: area.nextObjectId++ };
        area.objects.push(r);
        added.push(r);
    }
    for (const t of lists.things) {
        const id = area.nextThingId++,
            r = { ...t, ...moved(t), id };
        if (Array.isArray(t.outline)) r.outline = t.outline.map(([x, y]) => [round(x + x0), round(y + y0)]);
        if (t.tag) r.tag = freshTag(t.tag, area.name, id);
        area.things.push(r);
        added.push(r);
    }
    const entrances = lists.entrances.map(e => {
        const r = { ...e, ...moved(e), id: area.newEntranceId() };
        if (Number.isFinite(e.floor)) r.floor = round(e.floor + lift);
        moveCarve(r, move);
        area.entrances.push(r);
        return r;
    });
    for (const a of lists.ambience) area.ambience.push({ ...a, ...moved(a) });
    for (const w of lists.water) area.water.push({ ...w, i: w.i + i0, j: w.j + j0, level: w.level + lift, id: area.newWaterId() });
    return { added, removed, entrances };
}

/** A fresh tag for a copy of a thing tagged `tag`, given id `id` in area `name`: a plain one's (`WP_<area>_<id>`) made again for
 *  this area, any other's number at its end made the new id's, so two copies never share a tag. */
export function freshTag(tag, name, id) {
    const plain = /^(WP|TRG|T)_.*_\d+$/.exec(tag);
    if (plain) return `${plain[1]}_${name}_${id}`.slice(0, 32);
    const stem = tag.replace(/_\d+$/, '');
    const end = `_${id}`;
    return stem.slice(0, 32 - end.length) + end;
}

/** The sides of the square (south-west sample i0, j0, `n` a side) that meet ground of the area: each with its shared row's
 *  heights and paint as they were before the stamp. */
function seamEdges(area, i0, j0, n) {
    const { nx, ny } = area,
        out = [],
        last = n - 1;
    const side = (name, at, inward) => {
        const before = [];
        for (let d = 0; d < n; d++) {
            const k = at(d);
            before.push({ h: area.heights[k], m: area.materials[k], c: area.chasm?.[k] ?? 0 });
        }
        out.push({ name, at, inward, before });
    };
    // (inward: the step from the shared row into the square; outward is its opposite)
    if (j0 + last < ny - 1) side('n', d => (j0 + last) * nx + i0 + d, -nx);
    if (j0 > 0) side('s', d => j0 * nx + i0 + d, nx);
    if (i0 + last < nx - 1) side('e', d => (j0 + d) * nx + i0 + last, -1);
    if (i0 > 0) side('w', d => (j0 + d) * nx + i0, 1);
    return out;
}

/** A sample's weight `d` samples from the seam: 1 on it, easing (smoothstep) to 0 half a tile away. */
export function seamWeight(d) {
    const t = Math.min(1, d / SEAM);
    return 1 - t * t * (3 - 2 * t);
}

/** Blends seam `e` (seamEdges'): where both sides' shared samples are open ground (or both are, out of a cave), the shared row
 *  becomes their mean and half a tile each side eases towards it; the paint across it is softened over the same strip with the
 *  other side's paint. Rock stays rock: a sample in the rock's top is never moved, and floor is never raised into it. */
function blendSeam(area, e) {
    const top = area.enclosed() ? area.roof - VOID_BELOW : Infinity,
        h = area.heights,
        rock = k => h[k] >= top || !!area.chasm?.[k];
    // (half the other side's paint on the seam, easing to none half a tile away; a heavier weight already there is kept)
    const soften = (q, other, w) => {
        if (other === area.materials[q]) return;
        const weight = Math.round(127 * w);
        if (weight > weightOf(area.blend[q])) area.blend[q] = blendValue(other, weight);
    };
    e.before.forEach((was, d) => {
        const k = e.at(d);
        // (rock or chasm either side: nothing to blend, they don't meet as floor)
        if (was.h >= top || was.c || rock(k)) return;
        const a = h[k],
            mean = (a + was.h) / 2,
            ours = area.materials[k],
            theirs = was.m;
        const ease = (delta, other, sign) => {
            for (let s = 1; s < SEAM; s++) {
                const q = k + sign * s * e.inward;
                if (rock(q)) continue;
                const w = seamWeight(s);
                if (delta) h[q] = Math.min(h[q] + delta * w, top - 0.01);
                soften(q, other, w);
            }
        };
        // (into the square, and out of it into the ground beyond)
        ease(mean - a, theirs, 1);
        ease(mean - was.h, ours, -1);
        soften(k, theirs, 1);
        h[k] = Math.min(mean, top - 0.01);
    });
}

// --- A layout kept with the area -----------------------------------------------------------------------------------------------

/** A fingerprint of `area`'s ground in slot `slot` of layout `layout` (its heights' bits and paint), to tell a slot the builder
 *  has changed since it was stamped. The seam's strip is left out, as a neighbour's reroll blends it again. */
export function slotSum(area, layout, slot) {
    const n = layout.size * PER_TILE,
        i0 = (layout.origin[0] + slot.x * layout.size) * PER_TILE,
        j0 = (layout.origin[1] + slot.y * layout.size) * PER_TILE,
        bits = new Uint32Array(area.heights.buffer, area.heights.byteOffset, area.heights.length);
    let s = 0x811c9dc5;
    for (let j = SEAM; j <= n - SEAM; j++)
        for (let i = SEAM; i <= n - SEAM; i++) {
            const k = (j0 + j) * area.nx + i0 + i;
            s = Math.imul(s ^ bits[k], 0x01000193) >>> 0;
            s = Math.imul(s ^ area.materials[k], 0x01000193) >>> 0;
        }
    return s;
}

/** Whether slot `slot` of the area's layout has been edited since it was stamped. */
export function slotEdited(area, slot) {
    return !!area.layout && slot.sum !== undefined && slotSum(area, area.layout, slot) !== slot.sum;
}

/** Whether `o` reads as a layout: the engine's generate answer ({ set, size, seed, settings, entrance, exit, slots: [{ x, y, id,
 *  turn, mirror, level }], links }) with where it lies in the area, `origin` [tx, ty], the height of its level 0, `floor`, and
 *  each stamped slot's fingerprint, `sum`. */
export function validLayout(o) {
    return (
        !!o &&
        typeof o === 'object' &&
        typeof o.set === 'string' &&
        Number.isInteger(o.size) &&
        Array.isArray(o.origin) &&
        o.origin.length === 2 &&
        Array.isArray(o.slots) &&
        o.slots.every(s => Number.isInteger(s?.x) && Number.isInteger(s?.y) && typeof s.id === 'string')
    );
}

/** Layout `o` as an area file keeps it (its `geomorphs.layout`; one the engine stamped has no `origin` or `floor`: the area's
 *  corner, no lift), or null when it isn't one. */
export function readLayout(o) {
    if (!o || typeof o !== 'object') return null;
    const l = { ...o, origin: o.origin ?? [0, 0], floor: Number.isFinite(o.floor) ? o.floor : 0 };
    return validLayout(l) ? l : null;
}

/**
 * Stamps the slots of `layout` (validLayout's) given by index in `which` (all when null), each with geomorph `geomorphs[slot.id]`,
 * then keeps the layout in the area with each stamped slot's fingerprint (and its neighbours', whose seam it blended, when they
 * were unedited). A slot is stamped where the layout's origin and the set's size put it. Returns { rect, added, removed }.
 */
export function stampLayout(area, given, geomorphs, which = null) {
    const layout = readLayout(given);
    if (!layout) throw new Error('not a layout');
    const slots = layout.slots,
        pick = which ?? slots.map((_, k) => k),
        size = layout.size;
    const before = new Map(slots.map(s => [s, area.layout ? !slotEdited(area, s) : true]));
    for (const k of pick) {
        const s = slots[k];
        if (!s) throw new Error(`no slot ${k}`);
        const gm = geomorphs[s.id];
        if (!gm) throw new Error(`no geomorph ${s.id} to stamp`);
        if (sizeOf(gm) !== size) throw new Error(`geomorph ${s.id} isn't ${size} tiles a side`);
        checkStamp(area, gm, layout.origin[0] + s.x * size, layout.origin[1] + s.y * size);
    }
    let rect = null;
    const added = [],
        removed = [];
    for (const k of pick) {
        const s = slots[k],
            r = stampGeomorph(area, geomorphs[s.id], {
                tx: layout.origin[0] + s.x * size,
                ty: layout.origin[1] + s.y * size,
                turn: s.turn ?? 0,
                mirror: !!s.mirror,
                level: Number.isInteger(s.level) ? s.level : null,
                floor: layout.floor ?? 0,
            });
        rect = rect
            ? {
                  i0: Math.min(rect.i0, r.rect.i0),
                  j0: Math.min(rect.j0, r.rect.j0),
                  i1: Math.max(rect.i1, r.rect.i1),
                  j1: Math.max(rect.j1, r.rect.j1),
              }
            : r.rect;
        added.push(...r.added);
        removed.push(...r.removed);
    }
    const kept = readLayout(structuredClone(layout)),
        stamped = new Set(pick);
    kept.slots.forEach((s, k) => {
        const old = slots[k];
        // (a stamped slot is fresh; one beside it is fresh again if it was before; any other keeps what it had)
        if (stamped.has(k) || before.get(old)) s.sum = slotSum(area, kept, s);
        else s.sum = old.sum;
    });
    area.layout = kept;
    return { rect, added, removed };
}

/** Layout `layout` (the engine's) as area `area` keeps it: at its south-west corner, its `floor` the lift that puts the highest
 *  level's geomorphs on the area's floor as they were on their set's (`info`: its roof and rock), a lower one 5 m further down
 *  a level; the slots in `locked` (by place) kept locked. */
export function keepLayout(area, layout, info, locked = []) {
    const top = Math.max(0, ...layout.slots.map(x => x.level ?? 0));
    const out = { ...structuredClone(layout), origin: [0, 0], floor: baseOf(area) - baseOf(info) - top * LEVEL_STEP };
    for (const x of out.slots) if (locked.some(l => l.x === x.x && l.y === x.y)) x.locked = true;
    return out;
}

/** Where layout `layout`'s entrance or exit (`which`) opens, as the engine's generate takes one ({ side, index }), or null. */
export function edgeOf(layout, which) {
    const e = layout[which] ?? layout.settings?.[which];
    if (!e?.side) return null;
    return { side: e.side, index: Number.isInteger(e.index) ? e.index : e.side === 'n' || e.side === 's' ? e.x : e.y };
}

/** What the engine's generate takes to reroll slot `slot` of `layout`: its own seed (so the same plan), the fill from
 *  `fillSeed`, every other slot locked, and its entrance and exit, so the slot keeps an opening off the edge. */
export function rerollBody(layout, slot, fillSeed) {
    return {
        ...layout.settings,
        seed: layout.seed,
        fill_seed: fillSeed,
        entrance: edgeOf(layout, 'entrance'),
        exit: edgeOf(layout, 'exit'),
        locked: layout.slots.filter(x => x !== slot).map(lockOf),
    };
}

/** What the engine's generate takes to reroll all of `layout` but its locked slots: a new `seed` (plan and fill), the
 *  builder's settings, the locks. */
export function rerollAllBody(layout, seed) {
    const { fill_seed: _, ...settings } = layout.settings ?? {};
    return { ...settings, seed, locked: layout.slots.filter(x => x.locked).map(lockOf) };
}

/** Slot `s` as the engine's generate takes a locked one. */
export const lockOf = s => ({ x: s.x, y: s.y, id: s.id, turn: s.turn ?? 0, mirror: !!s.mirror, level: s.level ?? 0 });
