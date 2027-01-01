// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Undo of one's own change in a live session (share.js), whatever others did since. The area's own undo can't do it: its steps
// are in the log's order, and someone who joined late, or loaded the area again, has none of them. So the undo is a command that
// carries what it needs: what one change found and what it left (`b` and `a`: before and after), for the samples, records and fields it
// changed. Every editor applies it at its place in the log as a three-way revert: each sample, record field or setting goes back
// to `b` only where it still holds `a`; where someone has changed it since, it stays as they left it. A redo is the same command
// with `b` and `a` swapped (flip).
//
// Compared as a save keeps them, since an editor that loaded the area holds what the save kept: objects' numbers rounded and
// their defaults left out (area.js savedObject), the band's heights to the centimetre (band.js), a weightless blend as 0, and
// paint by texture id, not palette index, as indices differ once someone else adds a texture.

import { toBase64, fromBase64, savedObject, OBJECT_DEFAULTS, same } from './area.js';
import { clashes } from './groups.js';
import { LAYERS_MAX } from './layers.js';
import { PICTURES_MAX } from './pictures.js';
import { CURVES_MAX } from './roads.js';

/** The engine's limit on one command (session.rs COMMAND_MAX), less room for the rest of its request. */
export const CARRY_MAX = (2 << 20) - 256;
/** The lists of records with ids: one is put back field by field. */
const RECORDS = ['objects', 'things', 'entrances', 'water', 'groups', 'layers', 'underlays', 'curves'];
/** Draw's curves with no bed in the ground, which can go back one by one; a change to any other carries the whole stack, as each
 *  bed keeps what the curves under it left. */
const BEDLESS = ['waterfall', 'forest-edge'];

/** `v` as JSON with every object's keys sorted, so the same data reads the same whatever order its keys were written in. */
export function canonical(v) {
    return JSON.stringify(v, (_, x) =>
        x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1))) : x,
    );
}

const eq = (x, y) => canonical(x) === canonical(y);
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/** A blend value as a save keeps it: no weight, no second texture. */
const flat = v => (v < 256 ? 0 : v);
const bits = a => new Uint32Array(a.buffer, a.byteOffset, a.length);
const enc = t => toBase64(new Uint8Array(t.buffer, t.byteOffset, t.byteLength));
function dec(text, Type) {
    const u = fromBase64(text);
    return new Type(u.buffer, 0, u.length / Type.BYTES_PER_ELEMENT);
}

/** Field `f`'s value as a save keeps it. */
function saved(f, v) {
    if (f === 'objects') return v.map(savedObject);
    if (f === 'lights') return v?.some(p => p[0] || p[1]) ? v : null;
    return v;
}

// --- What a change did -------------------------------------------------------------------------------------------------------

/**
 * What area `area` changed since `before`, as a revert carries it, or null when nothing did. `before`: `grids` and `band` (the
 * area's undo base and the band's, as area.js keeps them: the samples as they were) and `meta` (fields as they were; only those
 * it holds are compared).
 */
export function carryChange(area, before) {
    const out = {};
    if (before.grids?.h.length === area.heights.length) {
        const rect = area.changedSince(before.grids);
        if (rect) out.grid = carrySamples(area, before.grids, rect, null);
    }
    const band = area.band;
    if (band && before.band?.h.length === band.heights.length) {
        const rect = bandRect(band, before.band, area);
        if (rect) out.band = carrySamples(band, before.band, rect, (i, j) => !band.inArea(i, j, area));
    }
    const meta = before.meta ?? {};
    if (out.grid?.p || out.band?.p || ('palette' in meta && !eq(meta.palette, area.palette)))
        out.pal = { b: [...(meta.palette ?? area.palette)], a: [...area.palette] };
    for (const f of Object.keys(meta)) {
        if (f === 'palette' || same(meta[f], area[f])) continue;
        const b = saved(f, meta[f]),
            a = saved(f, area[f]);
        if (eq(b, a)) continue;
        if (RECORDS.includes(f) && Array.isArray(b) && Array.isArray(a)) {
            const r = carryRecords(b, a);
            if (r && (f !== 'curves' || r.every(e => bedless(e, b)))) {
                out.records ??= {};
                out.records[f] = r;
                continue;
            }
        }
        const beds = f === 'curves' && Array.isArray(b) && Array.isArray(a) ? carryBeds(b, a) : null;
        if (beds) {
            out.beds = beds;
            continue;
        }
        if (f === 'ambience' && Array.isArray(b) && Array.isArray(a)) out.ambience = carryParticles(b, a);
        else if (f === 'lights') out.lights = carryLights(b, a, area.tiles * area.tilesY);
        else {
            out.fields ??= {};
            out.fields[f] = patch(b, a);
        }
    }
    return Object.keys(out).length ? out : null;
}

/** The band samples beyond the area that differ from `base`, as a rectangle (null: none). */
function bandRect(band, base, area) {
    const h = bits(band.heights),
        bh = bits(base.h);
    let r = null;
    for (let j = 0, k = 0; j < band.ny; j++)
        for (let i = 0; i < band.nx; i++, k++) {
            if (h[k] === bh[k] && band.materials[k] === base.m[k] && flat(band.blend[k]) === flat(base.b[k])) continue;
            if (band.inArea(i, j, area)) continue;
            r = r
                ? { i0: Math.min(r.i0, i), i1: Math.max(r.i1, i), j0: Math.min(r.j0, j), j1: Math.max(r.j1, j) }
                : { i0: i, i1: i, j0: j, j1: j };
        }
    return r;
}

/**
 * The samples of `rect` in grids `t` (`heights`, `materials`, `blend`, and `chasm` and `cover` for the area) that differ from `base`
 * (`h`, `m`, `b`, `ch`, `cv`), for `keep(i, j)` samples only (the band's: it has neither). Each channel (height, paint, chasm, cover) holds a mask of the rectangle's
 * samples it changed, and their values before and after, in the mask's order.
 */
function carrySamples(t, base, rect, keep) {
    const w = rect.i1 - rect.i0 + 1,
        size = w * (rect.j1 - rect.j0 + 1),
        bytes = (size + 7) >> 3;
    const hb = bits(base.h),
        ha = bits(t.heights),
        chasm = keep ? null : (t.chasm ?? new Uint8Array(t.heights.length)),
        cover = keep ? null : (t.cover ?? new Uint8Array(t.heights.length));
    const mask = { h: new Uint8Array(bytes), p: new Uint8Array(bytes), c: new Uint8Array(bytes), v: new Uint8Array(bytes) };
    const v = { hb: [], ha: [], mb: [], ma: [], bb: [], ba: [], cb: [], ca: [], vb: [], va: [] };
    for (let j = rect.j0, r = 0; j <= rect.j1; j++)
        for (let i = rect.i0, k = j * t.nx + i; i <= rect.i1; i++, k++, r++) {
            if (keep && !keep(i, j)) continue;
            const bit = 1 << (r & 7);
            if (ha[k] !== hb[k]) {
                mask.h[r >> 3] |= bit;
                v.hb.push(hb[k]);
                v.ha.push(ha[k]);
            }
            const fb = flat(base.b[k]),
                fa = flat(t.blend[k]);
            if (base.m[k] !== t.materials[k] || fb !== fa) {
                mask.p[r >> 3] |= bit;
                v.mb.push(base.m[k]);
                v.ma.push(t.materials[k]);
                v.bb.push(fb);
                v.ba.push(fa);
            }
            if (chasm && base.ch[k] !== chasm[k]) {
                mask.c[r >> 3] |= bit;
                v.cb.push(base.ch[k]);
                v.ca.push(chasm[k]);
            }
            if (cover && base.cv[k] !== cover[k]) {
                mask.v[r >> 3] |= bit;
                v.vb.push(base.cv[k]);
                v.va.push(cover[k]);
            }
        }
    const out = { rect: { ...rect } };
    if (v.hb.length) out.h = { mask: enc(mask.h), b: enc(Uint32Array.from(v.hb)), a: enc(Uint32Array.from(v.ha)) };
    if (v.mb.length)
        out.p = {
            mask: enc(mask.p),
            b: { m: enc(Uint8Array.from(v.mb)), bl: enc(Uint16Array.from(v.bb)) },
            a: { m: enc(Uint8Array.from(v.ma)), bl: enc(Uint16Array.from(v.ba)) },
        };
    if (v.cb.length) out.c = { mask: enc(mask.c), b: enc(Uint8Array.from(v.cb)), a: enc(Uint8Array.from(v.ca)) };
    if (v.vb.length) out.v = { mask: enc(mask.v), b: enc(Uint8Array.from(v.vb)), a: enc(Uint8Array.from(v.va)) };
    return out.h || out.p || out.c || out.v ? out : null;
}

/** Records lists `b` and `a` (as saved) by id: each record added, taken out (with its place, to put it back there) or changed
 *  (a patch of its fields). null when a record has no id, or two share one: the list is then patched whole. */
function carryRecords(b, a) {
    const ok = r => plain(r) && (Number.isInteger(r.id) || typeof r.id === 'string');
    if (!b.every(ok) || !a.every(ok)) return null;
    const bm = new Map(b.map((r, k) => [r.id, k])),
        am = new Map(a.map((r, k) => [r.id, k]));
    if (bm.size !== b.length || am.size !== a.length) return null;
    const out = [];
    for (const id of new Set([...bm.keys(), ...am.keys()])) {
        const bi = bm.get(id),
            ai = am.get(id);
        if (bi !== undefined && ai !== undefined) {
            const p = patch(b[bi], a[ai]);
            if (p) out.push({ id, o: p.o });
        } else if (bi !== undefined) out.push({ id, b: clone(b[bi]), bi });
        else out.push({ id, a: clone(a[ai]), ai });
    }
    return out;
}

/** Whether carried curve `e` (carryRecords', from list `b`) has no bed. */
const bedless = (e, b) => BEDLESS.includes((e.a ?? e.b ?? b.find(c => c.id === e.id)).featureKind);

/** What a curve keeps besides its bed that a brush over it changes: a road's paint and heights, the band's past the edge. */
const KEPT = ['runs', 'bandRuns', 'heights', 'bandHeights', 'bandKept'];

/** What curves `b` and `a` differ by when it is only what a brush over them changes (the ground a bed left there, in the area
 *  and past its edge): `{ id, e, o }` for each curve, `e` each bed sample's entry `[k, before, after]` (null: none), `o` a patch
 *  of the rest it keeps (KEPT). null when anything else differs. */
function carryBeds(b, a) {
    if (b.length !== a.length) return null;
    const out = [];
    for (const [n, x] of b.entries()) {
        const y = a[n];
        if (x === y) continue;
        const { bed: bx, ...rx } = x,
            { bed: by, ...ry } = y,
            o = {};
        for (const f of KEPT) {
            const p = patch(rx[f], ry[f]);
            if (p) o[f] = p;
            delete rx[f];
            delete ry[f];
        }
        if (!eq(rx, ry)) return null;
        // (a cliff or a road has none)
        if (!Array.isArray(bx) || !Array.isArray(by)) {
            if (bx !== by) return null;
            if (Object.keys(o).length) out.push({ id: x.id, e: [], o });
            continue;
        }
        const was = new Map(bx.map(v => [v[0], v])),
            e = [];
        for (const v of by) {
            const w = was.get(v[0]);
            was.delete(v[0]);
            if (!w || `${w}` !== `${v}`) e.push([v[0], w ? [...w] : null, [...v]]);
        }
        for (const [k, w] of was) e.push([k, [...w], null]);
        if (e.length || Object.keys(o).length) out.push({ id: x.id, e, o });
    }
    return out.length ? out : null;
}

/** Puts back the bed samples of `list` (carryBeds') that still hold what the change left, in new records: a step of the area's
 *  own undo may hold the old ones. */
function revertBeds(area, list, out) {
    let any = false;
    for (const { id, e, o } of list) {
        const at = area.curves.findIndex(c => c.id === id),
            bed = area.curves[at]?.bed ?? [];
        if (at < 0) {
            out.kept += e.length || 1;
            continue;
        }
        const now = new Map(bed.map(v => [v[0], v]));
        let n = 0;
        for (const [k, b, a] of e) {
            if (eq(now.get(k) ?? null, a)) {
                if (b) now.set(k, [...b]);
                else now.delete(k);
                n++;
            } else if (!eq(now.get(k) ?? null, b)) out.kept++;
        }
        const rec = { ...area.curves[at] },
            before = out.done;
        if (n) rec.bed = [...now.values()].sort((p, q) => p[0] - q[0]);
        out.done += n;
        for (const f of KEPT)
            if (o?.[f]) {
                // (patched in a copy too: roads.js keeps what it read of the old one by its object)
                if (plain(rec[f])) rec[f] = { ...rec[f] };
                applyPatch(rec, f, o[f], out);
            }
        if (out.done === before) continue;
        any = true;
        area.curves = area.curves.map((c, m) => (m === at ? rec : c));
    }
    if (any) out.fields.push('curves');
}

/** Particle lists `b` and `a` as multisets: those only in `b` and those only in `a`. */
function carryParticles(b, a) {
    const count = new Map();
    for (const p of a) {
        const k = canonical(p);
        count.set(k, (count.get(k) ?? 0) + 1);
    }
    const onlyB = [];
    for (const p of b) {
        const k = canonical(p),
            n = count.get(k) ?? 0;
        if (n) count.set(k, n - 1);
        else onlyB.push(clone(p));
    }
    const onlyA = [];
    for (const p of a) {
        const k = canonical(p),
            n = count.get(k) ?? 0;
        if (n) {
            count.set(k, n - 1);
            onlyA.push(clone(p));
        }
    }
    return { b: onlyB, a: onlyA };
}

/** Each tile whose lights differ: [tile, before, after]. */
function carryLights(b, a, tiles) {
    const out = [];
    for (let k = 0; k < tiles; k++) {
        const pb = b?.[k] ?? [0, 0],
            pa = a?.[k] ?? [0, 0];
        if (pb[0] !== pa[0] || pb[1] !== pa[1]) out.push([k, [pb[0], pb[1]], [pa[0], pa[1]]]);
    }
    return out;
}

/** What takes `a` back to `b`: null when they are the same; for two plain objects, a patch of each key that differs (`o`);
 *  else both values (`b`, `a`; one left out is a key that wasn't there). */
function patch(b, a) {
    if (eq(b, a)) return null;
    if (plain(b) && plain(a)) {
        const o = {};
        for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
            const p = patch(b[k], a[k]);
            if (p) o[k] = p;
        }
        return { o };
    }
    return { b: clone(b), a: clone(a) };
}

/** The change `c` (carryChange's) the other way round: what a redo carries. */
export function flip(c) {
    const swap = x => (x ? { ...x, b: x.a, a: x.b } : x);
    const samples = g =>
        g && {
            rect: g.rect,
            ...(g.h && { h: swap(g.h) }),
            ...(g.p && { p: swap(g.p) }),
            ...(g.c && { c: swap(g.c) }),
            ...(g.v && { v: swap(g.v) }),
        };
    const out = {};
    if (c.pal) out.pal = swap(c.pal);
    if (c.grid) out.grid = samples(c.grid);
    if (c.band) out.band = samples(c.band);
    if (c.records)
        out.records = Object.fromEntries(
            Object.entries(c.records).map(([f, list]) => [
                f,
                list.map(e => (e.o ? { id: e.id, o: flipPatch({ o: e.o }).o } : { id: e.id, b: e.a, bi: e.ai, a: e.b, ai: e.bi })),
            ]),
        );
    if (c.fields) out.fields = Object.fromEntries(Object.entries(c.fields).map(([f, p]) => [f, flipPatch(p)]));
    if (c.beds) out.beds = c.beds.map(({ id, e, o }) => ({ id, e: e.map(([k, b, a]) => [k, a, b]), o: flipPatch({ o }).o }));
    if (c.ambience) out.ambience = swap(c.ambience);
    if (c.lights) out.lights = c.lights.map(([k, b, a]) => [k, a, b]);
    return JSON.parse(JSON.stringify(out));
}

function flipPatch(p) {
    if (p.o) return { o: Object.fromEntries(Object.entries(p.o).map(([k, q]) => [k, flipPatch(q)])) };
    return { b: p.a, a: p.b };
}

/** Whether carried changes `c` and `d` changed any of the same: a sample's height, paint, chasm or cover, a record, a field, a tile's
 *  lights. Where they did, the later one's result stays when the earlier is taken back. */
export function overlaps(c, d) {
    for (const g of ['grid', 'band']) if (c[g] && d[g] && sampled(c[g], d[g])) return true;
    const ids = x => {
        const out = new Set();
        for (const [f, list] of Object.entries(x.records ?? {})) for (const e of list) out.add(`${f}:${e.id}`);
        for (const e of x.beds ?? []) out.add(`curves:${e.id}`);
        for (const f of Object.keys(x.fields ?? {})) out.add(f);
        for (const [k] of x.lights ?? []) out.add(`light:${k}`);
        return out;
    };
    const had = ids(c);
    for (const k of ids(d)) if (had.has(k)) return true;
    return false;
}

/** Whether carried samples `g` and `o` share one they changed alike. */
function sampled(g, o) {
    const r = {
        i0: Math.max(g.rect.i0, o.rect.i0),
        i1: Math.min(g.rect.i1, o.rect.i1),
        j0: Math.max(g.rect.j0, o.rect.j0),
        j1: Math.min(g.rect.j1, o.rect.j1),
    };
    if (r.i0 > r.i1 || r.j0 > r.j1) return false;
    const bit = (mask, q, i, j) => {
        const k = (j - q.j0) * (q.i1 - q.i0 + 1) + i - q.i0;
        return (mask[k >> 3] >> (k & 7)) & 1;
    };
    for (const f of ['h', 'p', 'c', 'v']) {
        if (!g[f] || !o[f]) continue;
        const a = fromBase64(g[f].mask),
            b = fromBase64(o[f].mask);
        for (let j = r.j0; j <= r.j1; j++) for (let i = r.i0; i <= r.i1; i++) if (bit(a, g.rect, i, j) && bit(b, o.rect, i, j)) return true;
    }
    return false;
}

/** The bytes of change `c` as a command, to hold it to the engine's limit. */
export const carrySize = c => new TextEncoder().encode(JSON.stringify({ type: 'revert', ...c })).length;

// --- Reverting ---------------------------------------------------------------------------------------------------------------

/**
 * Applies revert `cmd` (a carried change: what to put back, `b`, where the area still holds `a`). Returns what changed, for the
 * view, and how much: `rect` (samples), `heights` (of those, the ones whose height or chasm changed), `band`, `entrances` (the
 * records added, taken out or changed), `fields`, `water` (bodies changed), `done` (what went back) and `kept` (what stayed
 * as someone else left it).
 */
export function revert(area, cmd) {
    const out = { rect: null, heights: null, band: false, entrances: [], fields: [], water: false, done: 0, kept: 0 };
    const pal = cmd.pal ?? { b: area.palette, a: area.palette };
    if (cmd.grid) revertSamples(area, area, cmd.grid, pal, false, out);
    if (cmd.band && area.band && revertSamples(area, area.band, cmd.band, pal, true, out)) {
        out.band = true;
        // (An editor that loaded the band from a save doesn't know its first fill, so can't find it untouched and leave it out
        // of the save: nor may this one, or their saves differ.)
        area.band.first = null;
    }
    if (cmd.pal) trimPalette(area, cmd.pal);
    for (const [f, list] of Object.entries(cmd.records ?? {})) if (RECORDS.includes(f)) revertRecords(area, f, list, out);
    for (const [f, p] of Object.entries(cmd.fields ?? {})) {
        if (!Object.hasOwn(area, f) || f === 'palette') continue;
        const before = out.done;
        applyPatch(area, f, p, out, f === 'objects' ? { [f]: saved(f, area[f]) } : area);
        if (out.done > before) out.fields.push(f);
        if (f === 'water') out.water = true;
    }
    if (cmd.beds) revertBeds(area, cmd.beds, out);
    if (cmd.ambience) revertParticles(area, cmd.ambience, out);
    if (cmd.lights) revertLights(area, cmd.lights, out);
    return out;
}

/**
 * Puts back the samples of `g` in grids `t` (the area, or its band: `band`) where they still hold the values after: height
 * (the band's to the centimetre), paint (by texture id: `pal`'s palettes before and after), chasm and cover, each on its own. Returns
 * how many values it wrote.
 */
function revertSamples(area, t, g, pal, band, out) {
    const { rect } = g,
        { nx } = t;
    const has = (mask, r) => mask && (mask[r >> 3] >> (r & 7)) & 1;
    const H = g.h && { mask: fromBase64(g.h.mask), b: dec(g.h.b, Uint32Array), a: dec(g.h.a, Uint32Array), n: 0 };
    const P = g.p && {
        mask: fromBase64(g.p.mask),
        mb: fromBase64(g.p.b.m),
        ma: fromBase64(g.p.a.m),
        bb: dec(g.p.b.bl, Uint16Array),
        ba: dec(g.p.a.bl, Uint16Array),
        n: 0,
    };
    const C = !band && g.c && { mask: fromBase64(g.c.mask), b: fromBase64(g.c.b), a: fromBase64(g.c.a), n: 0 };
    const V = !band && g.v && { mask: fromBase64(g.v.mask), b: fromBase64(g.v.b), a: fromBase64(g.v.a), n: 0 };
    const h = bits(t.heights),
        f32 = new Float32Array(1),
        u32 = new Uint32Array(f32.buffer);
    // (a cliff taken off the ground and laid back, as its own undo does, leaves the last digits different)
    const off = band ? 0.011 : 0.00002;
    const metres = x => {
        u32[0] = x;
        return f32[0];
    };
    const near = (x, y) => x === y || Math.abs(metres(x) - metres(y)) <= off;
    const palette = area.palette;
    const index = id => {
        if (id === undefined) return -1;
        const k = palette.indexOf(id);
        return k >= 0 ? k : area.canPaint(id) ? area.materialIndex(id) : -1;
    };
    // (a blend's second texture by id; a weightless one is 0 whatever its index)
    const sameBlend = (v, want, ids) => {
        const x = flat(v);
        return x >> 8 === want >> 8 && (x < 256 || palette[x & 255] === ids[want & 255]);
    };
    const done = out.done;
    for (let j = rect.j0, r = 0; j <= rect.j1; j++)
        for (let i = rect.i0, k = j * nx + i; i <= rect.i1; i++, k++, r++) {
            let moved = false,
                touched = false;
            if (H && has(H.mask, r)) {
                const n = H.n++;
                if (near(h[k], H.a[n])) {
                    if (h[k] !== H.b[n]) moved = true;
                    h[k] = H.b[n];
                    out.done++;
                } else if (!near(h[k], H.b[n])) out.kept++;
            }
            if (P && has(P.mask, r)) {
                const n = P.n++,
                    m = t.materials[k],
                    v = t.blend[k];
                if (palette[m] === pal.a[P.ma[n]] && sameBlend(v, P.ba[n], pal.a)) {
                    const want = P.bb[n],
                        mi = index(pal.b[P.mb[n]]),
                        si = want < 256 ? 0 : index(pal.b[want & 255]);
                    if (mi < 0 || si < 0) out.kept++;
                    else {
                        t.materials[k] = mi;
                        t.blend[k] = want < 256 ? 0 : (want & 0xff00) | si;
                        touched = t.materials[k] !== m || t.blend[k] !== v;
                        out.done++;
                    }
                } else if (!(palette[m] === pal.b[P.mb[n]] && sameBlend(v, P.bb[n], pal.b))) out.kept++;
            }
            if (C && has(C.mask, r)) {
                const n = C.n++,
                    now = area.chasm ? area.chasm[k] : 0;
                if (now === C.a[n]) {
                    if (C.b[n] && !area.chasm) area.chasm = new Uint8Array(area.nx * area.ny);
                    if (area.chasm) area.chasm[k] = C.b[n];
                    moved ||= now !== C.b[n];
                    out.done++;
                } else if (now !== C.b[n]) out.kept++;
            }
            if (V && has(V.mask, r)) {
                const n = V.n++,
                    now = area.cover ? area.cover[k] : 0;
                if (now === V.a[n]) {
                    if (V.b[n] && !area.cover) area.cover = new Uint8Array(area.nx * area.ny);
                    if (area.cover) area.cover[k] = V.b[n];
                    touched ||= now !== V.b[n];
                    out.done++;
                } else if (now !== V.b[n]) out.kept++;
            }
            if (band || (!moved && !touched)) continue;
            out.rect = grow(out.rect, i, j);
            if (moved) out.heights = grow(out.heights, i, j);
        }
    return out.done - done;
}

/** Takes off the palette's last textures that the revert's palette `pal.b` doesn't have (the change added them), while no
 *  sample paints with them: the palette as the change found it, where nobody else has used them since. */
function trimPalette(area, pal) {
    const added = new Set(pal.a.filter(id => !pal.b.includes(id)));
    const band = area.band;
    const uses = k => {
        const hit = (m, b, n, own) => {
            for (let s = 0; s < n; s++) if (own(s) && (m[s] === k || (b[s] >= 256 && (b[s] & 255) === k))) return true;
            return false;
        };
        if (hit(area.materials, area.blend, area.materials.length, () => true)) return true;
        if (!band) return false;
        return hit(band.materials, band.blend, band.materials.length, s => !band.inArea(s % band.nx, Math.floor(s / band.nx), area));
    };
    while (area.palette.length > 1 && added.has(area.palette.at(-1)) && !uses(area.palette.length - 1)) area.palette.pop();
}

/** The layer items held by a layer of `area` (or one `back` puts back) other than the one of id `id`. */
function heldElsewhere(area, back, id) {
    const out = new Set();
    for (const l of [...(area.layers ?? []), ...back.map(x => x[1])])
        if (l.id !== id && Array.isArray(l.items)) for (const m of l.items) out.add(m);
    return out;
}

/** Puts records of list `f` back by id: one added is taken out, one taken out is put back at its place, one changed gets the
 *  fields that still hold what the change left. */
function revertRecords(area, f, list, out) {
    const view = r => (f === 'objects' ? savedObject(r) : r);
    const open = r => (f === 'objects' ? { ...OBJECT_DEFAULTS, ...r } : r);
    const byId = new Map(area[f].map(r => [r.id, r]));
    const gone = new Set(),
        back = [];
    for (const e of list) {
        const rec = byId.get(e.id);
        if (e.o) {
            if (!rec || gone.has(rec)) {
                out.kept++;
                continue;
            }
            // (a group's members put back only while none of them is in another group: someone may have grouped one since)
            if (f === 'groups' && e.o.members?.b && clashes(area.groups, e.id, e.o.members.b)) {
                out.kept++;
                const { members, ...rest } = e.o;
                for (const [k, p] of Object.entries(rest)) applyPatch(rec, k, p, out, rec);
                continue;
            }
            const before = out.done,
                had = f === 'layers' && Array.isArray(rec.items) ? new Set(rec.items) : null;
            const v = view(rec);
            // (an object is patched as a copy put in its place: the view finds moved objects by comparing old with new)
            const r = f === 'objects' ? { ...rec } : rec;
            for (const [k, p] of Object.entries(e.o)) applyPatch(r, k, p, out, v);
            // (an item put back in a layer only while no other layer holds it: someone may have placed it since)
            if (had && Array.isArray(r.items)) {
                const elsewhere = heldElsewhere(area, back, r.id);
                const items = r.items.filter(m => had.has(m) || !elsewhere.has(m));
                if (items.length !== r.items.length) {
                    r.items = items;
                    out.kept++;
                }
            }
            if (f === 'objects') for (const [k, d] of Object.entries(OBJECT_DEFAULTS)) if (!(k in r)) r[k] = d;
            if (out.done === before) continue;
            if (r !== rec) {
                area[f][area[f].indexOf(rec)] = r;
                byId.set(e.id, r);
            }
            note(f, r, out);
        } else if (e.a === undefined) {
            if (rec) {
                if (!eq(view(rec), e.b)) out.kept++;
                continue;
            }
            if (f === 'groups' && clashes([...area.groups, ...back.map(x => x[1])], e.id, e.b?.members)) {
                out.kept++;
                continue;
            }
            // (at the most layers, pictures or curves an area keeps, the undo gives way: not someone else's newer one)
            const most = { layers: LAYERS_MAX, underlays: PICTURES_MAX, curves: CURVES_MAX }[f] ?? Infinity;
            if (area[f].length - gone.size + back.length >= most) {
                out.kept++;
                continue;
            }
            const r = open(clone(e.b));
            if (f === 'layers' && Array.isArray(r.items)) {
                const elsewhere = heldElsewhere(area, back, r.id);
                const items = r.items.filter(m => !elsewhere.has(m));
                if (items.length !== r.items.length) {
                    r.items = items;
                    out.kept++;
                }
            }
            back.push([e.bi ?? Infinity, r]);
            byId.set(e.id, r);
            note(f, r, out);
            out.done++;
        } else if (rec) {
            if (eq(view(rec), e.a)) {
                gone.add(rec);
                note(f, rec, out);
                out.done++;
            } else out.kept++;
        }
    }
    if (!gone.size && !back.length) return;
    const next = area[f].filter(r => !gone.has(r));
    for (const [at, r] of back.sort((x, y) => x[0] - y[0])) next.splice(Math.min(at, next.length), 0, r);
    area[f] = next;
}

function note(f, r, out) {
    if (f === 'entrances') out.entrances.push(r);
    if (f === 'water') out.water = true;
    if (!out.fields.includes(f)) out.fields.push(f);
}

/** Applies patch `p` to `holder[key]`: a value goes back to `p.b` where it still holds `p.a` (compared in `view`, `holder` as
 *  a save keeps it); an object's keys one by one. */
function applyPatch(holder, key, p, out, view = holder) {
    const now = view[key];
    if (p.o) {
        if (!plain(holder[key])) {
            out.kept++;
            return;
        }
        for (const [k, q] of Object.entries(p.o)) applyPatch(holder[key], k, q, out, plain(now) ? now : holder[key]);
        return;
    }
    if (eq(now, p.a)) {
        if (p.b === undefined) delete holder[key];
        else holder[key] = clone(p.b);
        out.done++;
    } else if (!eq(now, p.b)) out.kept++;
}

/** Takes out one of each particle the change added and puts back each it took out (at the end: the order draws nothing). */
function revertParticles(area, c, out) {
    const want = new Map();
    for (const p of c.a) {
        const k = canonical(p);
        want.set(k, (want.get(k) ?? 0) + 1);
    }
    const kept = [];
    for (const p of area.ambience) {
        const k = canonical(p),
            n = want.get(k) ?? 0;
        if (n) {
            want.set(k, n - 1);
            out.done++;
        } else kept.push(p);
    }
    for (const n of want.values()) out.kept += n;
    for (const p of c.b) kept.push(clone(p));
    out.done += c.b.length;
    if (c.a.length || c.b.length) {
        area.ambience = kept;
        out.fields.push('ambience');
    }
}

/** Puts back each tile's lights that still hold what the change left. */
function revertLights(area, list, out) {
    let any = false;
    for (const [k, b, a] of list) {
        const tx = k % area.tiles,
            ty = Math.floor(k / area.tiles),
            now = area.lightAt(tx, ty);
        if (now[0] === a[0] && now[1] === a[1]) {
            any = area.setLight(tx, ty, b) || any;
            out.done++;
        } else if (now[0] !== b[0] || now[1] !== b[1]) out.kept++;
    }
    if (any) out.fields.push('lights');
}

function grow(r, i, j) {
    if (!r) return { i0: i, i1: i, j0: j, j1: j };
    if (i < r.i0) r.i0 = i;
    if (i > r.i1) r.i1 = i;
    if (j < r.j0) r.j0 = j;
    if (j > r.j1) r.j1 = j;
    return r;
}
