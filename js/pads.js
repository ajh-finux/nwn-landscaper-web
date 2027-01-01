// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The ground levelled under a placed object (a building from Place, a rock, a statue) or a placeable or door from Things: its
// pad. An object with `level` (`{ amount, outline, door? }`: how level, 0 to 1; its base's outline in model metres, footing.js
// outlineOf; and with a building's door, where it stands) lays a pad at one height over the ground under its outline, eased
// out round it so it meets the ground without a step. Off, moved, turned, sized or taken out, the pad comes off and the ground
// under it comes back.
//
// A pad owns the heights it changed, as a levelled road does (roads.js): for each sample, the height under it and the height it
// made (`levelled`, the object's own record). Taking it off puts back the height under it, and only where its own still shows,
// so ground the builder changed since stays theirs. Pads over pads: the one laid last lies on top, and one under it taken off
// gives the one on top the ground it lay on.
//
// The pads are settled after every edit (settlePads, from commands.js) from the records alone, so each editor of a live session
// and a replay of the log make the same ground, and undo takes back the pad with the edit that made it.

import { SPACING } from './area.js';
import { heightRuns } from './roads.js';
import { footPoints, outlineOf } from './footing.js';
import * as dm from './dmath.js';

/** The lists whose records may have a pad. Only an object's height follows its pad: a thing's is the export's, on the ground. */
export const PAD_LISTS = ['objects', 'things'];
/** How far (m) past its outline a pad lies flat, so the walls stand on it and not on its edge. */
export const PAD_MARGIN = 0.5;
/** Its edge, past that: a bank down to the ground or up to it, no steeper than EDGE_GRADE (rise over run, about 27 degrees,
 *  walkable), its foot and its top rounded over EDGE_SOFT m of height; at most EDGE_MAX m wide. On ground steeper than that, the
 *  bank is as steep as meets the ground within EDGE_MAX (the ground's own slope and a little more), and past it eases back to the
 *  ground over EDGE_FADE m. */
export const EDGE_GRADE = 0.5;
export const EDGE_SOFT = 0.5;
export const EDGE_MAX = 16;
export const EDGE_FADE = 2;
/** A door's step: the ground within STEP_RADIUS m of a door is laid at the pad's level however level the rest is, easing back to
 *  the rest over STEP_FADE m, so the door stays flush with the ground. */
export const STEP_RADIUS = 1.25;
export const STEP_FADE = 1.5;
/** How far (m) from its origin an outline's corner or a door may lie, and the most corners an outline has (footing.js
 *  OUTLINE_MAX). */
const REACH = 100;
const CORNERS_MAX = 24;

const finite = v => typeof v === 'number' && Number.isFinite(v);
const point = p => Array.isArray(p) && p.length === 2 && p.every(v => finite(v) && Math.abs(v) <= REACH);

/** How high (m) over its model's own ground a door may stand and still be its way in at the ground: a step or two up (a city
 *  house's doors stand 0.18 m up), not an upper floor's (3.2 m) or a hut's on stilts (2 m). */
export const DOOR_HIGH = 0.6;
/** How far (m) outside its outline a door may stand and still be its own (a tile's doors can be another building's). */
const DOOR_NEAR = 1.5;

/** The pad a model can lay (`flat`, the engine's `/api/model`): `{ outline, door }`, its base's outline (footing.js outlineOf) and
 *  where its door stands (model metres, to the centimetre; null when it has none at the ground: its lowest, the first of those).
 *  Null for a model with no base, or an import's part fixed to its tile. */
export function padShape(flat) {
    const outline = flat && !flat.fixed ? outlineOf(flat) : null;
    if (!outline?.length) return null;
    const doors = (Array.isArray(flat.doors) ? flat.doors : []).filter(
        d =>
            Array.isArray(d) &&
            d.length >= 3 &&
            d.slice(0, 3).every(finite) &&
            Math.abs(d[2]) <= DOOR_HIGH &&
            outside(outline, d[0], d[1]) <= DOOR_NEAR,
    );
    const door = doors.reduce((best, d) => (!best || d[2] < best[2] ? d : best), null);
    return { outline, door: door ? [Math.round(door[0] * 100) / 100, Math.round(door[1] * 100) / 100] : null };
}

/** Record `r`'s pad settings, checked (another editor's, or an AI's): null when it has none, or they aren't a pad's. */
export function levelOf(r) {
    const l = r?.level;
    if (!l || typeof l !== 'object' || Array.isArray(l)) return null;
    if (!finite(l.amount) || l.amount < 0 || l.amount > 1) return null;
    if (!Array.isArray(l.outline) || !l.outline.length || l.outline.length > CORNERS_MAX || !l.outline.every(point)) return null;
    if (l.door !== undefined && !point(l.door)) return null;
    if (![r.x, r.y].every(finite)) return null;
    return l;
}

/** Gives record `r` a pad (`on`) of `amount` (0 to 1, to the percent) over `outline` (model metres, footing.js outlineOf), level
 *  with its door at `door` (model metres) when given; or takes it away. Left out of `r` when off, so a save without one is as
 *  before. */
export function setLevel(r, on, amount = 1, outline = null, door = null) {
    if (!on || !outline?.length) {
        delete r.level;
        return;
    }
    const a = Math.round(Math.min(1, Math.max(0, finite(amount) ? amount : 1)) * 100) / 100;
    r.level = { amount: a, outline: outline.map(([x, y]) => [x, y]) };
    if (door) r.level.door = [door[0], door[1]];
}

/** What a laid pad was laid for: where record `r` stands, turned, sized and raised, and its settings. A record whose key changed
 *  lays its pad again (and stands on it again). Null when it has none. */
export function padKey(r) {
    const l = levelOf(r);
    return l ? JSON.stringify([r.x, r.y, r.bearing ?? 0, r.scale ?? 1, r.lift ?? 0, l.amount, l.outline, l.door ?? null]) : null;
}

/** Point (x, y) of record `r`'s model (model metres) in the area (metres), turned by its bearing and sized by its scale. */
function onArea(r, [x, y]) {
    const c = dm.cos(r.bearing ?? 0),
        s = dm.sin(r.bearing ?? 0),
        k = r.scale ?? 1;
    return [r.x + (c * x - s * y) * k, r.y + (s * x + c * y) * k];
}

/** How far (m) (x, y) lies outside polygon `poly` (area metres), 0 inside it; a polygon of one or two corners is a point or a line. */
export function outside(poly, x, y) {
    let best = Infinity,
        inside = false;
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
        const [xa, ya] = poly[k],
            [xb, yb] = poly[j];
        if (poly.length >= 3 && ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
        const dx = xb - xa,
            dy = yb - ya,
            len = dx * dx + dy * dy,
            t = len > 0 ? Math.min(1, Math.max(0, ((x - xa) * dx + (y - ya) * dy) / len)) : 0;
        best = Math.min(best, dm.hypot(x - xa - t * dx, y - ya - t * dy));
    }
    return inside ? 0 : best;
}

const smooth = t => t * t * (3 - 2 * t);
/** The lower of `a` and `b`, rounded where they meet within `k` (a polynomial smooth minimum): a bank's top and foot. */
const smoothMin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - (h * h * k) / 4;
};

/**
 * The pad record `r` lays over `area`'s ground as it is now: `{ keys (ascending), under, own, level }`, the area's samples it
 * changes, their heights now and the heights it makes, and its level (m). Null for a record without one. Its level is the
 * ground at its door when it has one (so the door is flush with it), else the average of the ground under its outline (as much
 * dug out as filled in). Under its outline and PAD_MARGIN past it the ground is laid at the level; past that, a bank runs down
 * or up to the ground at EDGE_GRADE (steeper on steep ground, so it meets the ground within EDGE_MAX). Then the ground goes
 * `amount` of the way there, but round a door all the way (STEP_RADIUS, STEP_FADE).
 */
export function padPlan(area, r) {
    const l = levelOf(r);
    if (!l) return null;
    const poly = l.outline.map(p => onArea(r, p)),
        door = l.door ? onArea(r, l.door) : null,
        { nx, ny, heights } = area,
        far = EDGE_MAX,
        xs = [...poly.map(p => p[0]), ...(door ? [door[0]] : [])],
        ys = [...poly.map(p => p[1]), ...(door ? [door[1]] : [])],
        reach = Math.max(PAD_MARGIN + far, STEP_RADIUS + STEP_FADE),
        i0 = Math.max(0, Math.floor((Math.min(...xs) - reach) / SPACING)),
        i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) + reach) / SPACING)),
        j0 = Math.max(0, Math.floor((Math.min(...ys) - reach) / SPACING)),
        j1 = Math.min(ny - 1, Math.ceil((Math.max(...ys) + reach) / SPACING));
    if (i0 > i1 || j0 > j1) return null;
    // (each sample's distance past the outline, read once: the level and the heights both need it)
    const near = [];
    let sum = 0,
        count = 0;
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const k = j * nx + i,
                x = i * SPACING,
                y = j * SPACING,
                d = outside(poly, x, y) - PAD_MARGIN,
                dd = door ? dm.hypot(x - door[0], y - door[1]) : Infinity;
            if (!finite(heights[k]) || (d >= far && dd >= STEP_RADIUS + STEP_FADE)) continue;
            near.push([k, d, dd]);
            if (d <= 0) {
                sum += heights[k];
                count++;
            }
        }
    const level = door ? area.groundAt(...door) : count ? sum / count : area.groundAt(r.x, r.y);
    if (!finite(level)) return null;
    // (on ground steeper than its grade a bank would never meet it: there it is as steep as meets the ground within EDGE_MAX)
    let grade = EDGE_GRADE;
    for (const [k, d] of near) if (d >= EDGE_MAX - EDGE_FADE && d < EDGE_MAX) grade = Math.max(grade, Math.abs(heights[k] - level) / d);
    const out = { keys: [], under: [], own: [], level: Math.fround(level) };
    for (const [k, d, dd] of near) {
        const now = heights[k],
            rise = Math.max(0, d) * grade,
            // (a bank's surface: below the ground, filled up to it; above, cut down to it; both rounded where they meet it, but
            // never past the level, so ground at the level beside the pad, as at a door, stays at it)
            bank =
                d <= 0
                    ? level
                    : now < level
                      ? Math.min(level, -smoothMin(-now, -(level - rise), EDGE_SOFT))
                      : Math.max(level, smoothMin(now, level + rise, EDGE_SOFT)),
            fade = d <= EDGE_MAX - EDGE_FADE ? 1 : d < EDGE_MAX ? 1 - smooth((d - EDGE_MAX + EDGE_FADE) / EDGE_FADE) : 0,
            w = Math.max(
                l.amount * fade,
                dd <= STEP_RADIUS ? 1 : dd < STEP_RADIUS + STEP_FADE ? 1 - smooth((dd - STEP_RADIUS) / STEP_FADE) : 0,
            ),
            v = Math.fround(now + (bank - now) * w);
        if (!(w > 0) || v === now) continue;
        out.keys.push(k);
        out.under.push(now);
        out.own.push(v);
    }
    return out;
}

/** The heights a laid pad owns (`levelled`): `{ keys, under, own }`, decoded once for each record. */
const decoded = new WeakMap();
export function padHeights(levelled) {
    if (!levelled?.runs) return { keys: [], under: [], own: [] };
    if (!decoded.has(levelled)) decoded.set(levelled, heightRuns.decode(levelled));
    return decoded.get(levelled);
}

/** A laid pad as its record keeps it: its heights (roads.js heightRuns), what it was laid for (`at`, padKey), the order it was
 *  laid in (`seq`, the higher on top) and its level (m). */
function laid(o, at, seq, level) {
    const v = { ...(heightRuns.encode(o) ?? { runs: [], under: '', applied: '' }), at, seq, level };
    decoded.set(v, o);
    return v;
}

/** The pads `area` has laid now, as a Map from `list:id` to its record's `levelled`: what settlePads compares the records with
 *  after an edit. */
export function padsBefore(area) {
    const out = new Map();
    for (const list of PAD_LISTS) for (const r of area[list] ?? []) if (r.levelled) out.set(`${list}:${r.id}`, r.levelled);
    return out;
}

/** Whether laid pads `a` and `b` are the same one (a record replaced whole by a set holds a copy of its own). */
const sameLaid = (a, b) => !!a && !!b && a.seq === b.seq && a.at === b.at;

/** Whether `area` has a pad laid, or a record that wants one: nothing to settle without. */
const anyPad = (area, before) => before.size > 0 || PAD_LISTS.some(list => (area[list] ?? []).some(r => r.level || r.levelled));

/**
 * Lays and lifts `area`'s pads after an edit, so each record with `level` has its pad laid for where it stands now, and no other
 * pad is: `before` is padsBefore's from before the edit. A pad whose record went, turned its level off, or moved, turned or was
 * sized (padKey) comes off, top first; then each record that wants one lays its own on top, in the lists' order, over the
 * ground as that left it. A record that brought a laid pad of its own with it (copied, pasted) lays it again where it is. An
 * object's height goes to its pad's level (above it by its own `lift`); one without a door's, onto the lowest of the ground under
 * its base. The other objects standing on ground a pad moved go up or down with it.
 *
 * Returns what to put back to take it all away (unlayPads), with `rect` (the samples changed, or null) and `objects` (the
 * objects whose height changed), or null when it changed nothing.
 */
export function settlePads(area, before) {
    if (!anyPad(area, before)) return null;
    const journal = { heights: new Map(), records: new Map(), rect: null, objects: new Set() };
    const keep = r => {
        if (!journal.records.has(r)) journal.records.set(r, { levelled: r.levelled, z: r.z });
    };
    const now = new Map();
    for (const list of PAD_LISTS) for (const r of area[list] ?? []) now.set(`${list}:${r.id}`, { list, r });
    // Which laid pads come off: their record's gone, or wants another (or none).
    const lift = [];
    for (const [key, L] of before) {
        const e = now.get(key);
        if (e && sameLaid(e.r.levelled, L) && L.at === padKey(e.r)) continue;
        lift.push({ L, r: e?.r ?? null });
    }
    // (a record holding a pad that isn't the one laid for it, as a copy's: it lays its own again)
    for (const [key, { r }] of now)
        if (r.levelled && !sameLaid(before.get(key), r.levelled)) {
            keep(r);
            delete r.levelled;
        }
    if (lift.length) {
        const staying = [...now.values()].filter(e => e.r.levelled && !lift.some(l => l.r === e.r));
        lift.sort((a, b) => b.L.seq - a.L.seq);
        for (const { L, r } of lift) {
            liftPad(area, L, staying, journal, keep);
            if (sameLaid(r?.levelled, L)) {
                keep(r);
                delete r.levelled;
            }
        }
    }
    // Then each that wants one lays it on top, over the ground as it is now.
    let seq = Math.max(0, ...[...now.values()].map(e => e.r.levelled?.seq ?? 0));
    const laidNow = [];
    for (const { list, r } of now.values()) {
        if (r.levelled || !levelOf(r)) continue;
        const plan = padPlan(area, r);
        keep(r);
        if (!plan) continue;
        for (let n = 0; n < plan.keys.length; n++) setHeight(area, journal, plan.keys[n], plan.own[n]);
        r.levelled = laid(plan, padKey(r), ++seq, plan.level);
        laidNow.push({ list, r });
    }
    if (!journal.heights.size && !journal.records.size) return null;
    followPads(area, journal, laidNow, keep);
    if (!journal.heights.size && ![...journal.records].some(([r, w]) => r.levelled !== w.levelled || r.z !== w.z)) return null;
    return journal;
}

/** Sets sample `k`'s height to `v`, noting what it was in `journal`. */
function setHeight(area, journal, k, v) {
    if (area.heights[k] === v) return;
    if (!journal.heights.has(k)) journal.heights.set(k, area.heights[k]);
    area.heights[k] = v;
    const i = k % area.nx,
        j = (k - i) / area.nx,
        r = journal.rect;
    journal.rect = r
        ? { i0: Math.min(r.i0, i), i1: Math.max(r.i1, i), j0: Math.min(r.j0, j), j1: Math.max(r.j1, j) }
        : { i0: i, i1: i, j0: j, j1: j };
}

/** Takes laid pad `L` off: each sample it owns goes back to the height under it, where its own still shows; where a pad laid later
 *  (of `staying`) lies over it, that one now lies on what was under this one. */
function liftPad(area, L, staying, journal, keep) {
    const mine = padHeights(L),
        over = staying.filter(e => e.r.levelled.seq > L.seq).sort((a, b) => a.r.levelled.seq - b.r.levelled.seq);
    const above = over.map(e => ({ e, h: padHeights(e.r.levelled), at: new Map() }));
    for (const a of above)
        a.h.keys.forEach((k, n) => {
            a.at.set(k, n);
        });
    const rebased = new Map();
    for (let n = 0; n < mine.keys.length; n++) {
        const k = mine.keys[n];
        // (the lowest of those laid over it here, laid on its own: it lies on the ground under this one now)
        const a = above.find(x => x.at.has(k));
        if (a) {
            const q = a.at.get(k);
            if (a.h.under[q] === mine.own[n]) {
                if (!rebased.has(a)) rebased.set(a, a.h.under.slice());
                rebased.get(a)[q] = mine.under[n];
            }
            continue;
        }
        if (area.heights[k] === mine.own[n]) setHeight(area, journal, k, mine.under[n]);
    }
    for (const [a, under] of rebased) {
        const r = a.e.r,
            v = r.levelled;
        keep(r);
        r.levelled = laid({ keys: a.h.keys, under, own: a.h.own }, v.at, v.seq, v.level);
    }
}

/** Gives the objects whose pads were laid (`laid`) their height on them, and moves the other objects standing on ground the
 *  pads changed with it. */
function followPads(area, journal, laidNow, keep) {
    const mm = v => Math.round(v * 1000) / 1000;
    const padded = new Set(laidNow.map(e => e.r));
    if (journal.heights.size) {
        // (where each stood: the ground under its origin before the pads changed it)
        const after = new Map([...journal.heights.keys()].map(k => [k, area.heights[k]]));
        const r = journal.rect,
            x0 = (r.i0 - 1) * SPACING,
            x1 = (r.i1 + 1) * SPACING,
            y0 = (r.j0 - 1) * SPACING,
            y1 = (r.j1 + 1) * SPACING;
        const moved = area.objects.filter(o => !padded.has(o) && !o.fixed && o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1);
        const now = moved.map(o => area.groundAt(o.x, o.y));
        for (const [k, h] of journal.heights) area.heights[k] = h;
        const was = moved.map(o => area.groundAt(o.x, o.y));
        for (const [k, h] of after) area.heights[k] = h;
        moved.forEach((o, n) => {
            const d = now[n] - was[n];
            if (!d || !finite(d)) return;
            keep(o);
            o.z = mm(o.z + d);
            journal.objects.add(o);
        });
    }
    for (const { list, r } of laidNow) {
        if (list !== 'objects' || r.fixed) continue;
        const l = levelOf(r),
            ground = l.door ? r.levelled.level : Math.min(...footPoints(r, l.outline).map(([x, y]) => area.groundAt(x, y)));
        const z = mm(ground + (r.lift ?? 0));
        if (z !== r.z) {
            r.z = z;
            journal.objects.add(r);
        }
    }
}

/** Takes back what settlePads did (its `journal`): the heights, the records' pads and heights as they were. */
export function unlayPads(area, journal) {
    if (!journal) return;
    for (const [k, h] of journal.heights) area.heights[k] = h;
    for (const [r, w] of journal.records) {
        if (w.levelled === undefined) delete r.levelled;
        else r.levelled = w.levelled;
        if (w.z !== undefined) r.z = w.z;
    }
}
