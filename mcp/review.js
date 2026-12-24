// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What review_area measures of an area, as a player would object to it and the AI's own pictures may not show: the band past
// the edge in streaks, objects floating or buried, steep faces with no rock, and empty, one-texture ground. Each check is a
// number and the places it found; the AI weighs them with the pictures.

import { SHALLOW, SPACING } from '../js/area.js';
import { pointsOnBase } from '../js/footing.js';
import { slopes } from '../js/rules.js';

/** Samples out from the edge a streak check starts (the first ring is the edge's own copy). */
const STREAK_FROM = 2;
/** A side of the band is streaked when its paint repeats outward this much more often than along the edge. */
const STREAK_GAP = 0.05;
const STREAK_OUT = 0.97;
/** Metres an object's origin may stand off the ground before it counts as floating, or into it as buried. */
const FLOAT = 0.4;
const BURY = 0.6;
/** Degrees from which ground is a face, and how much of a 10 m cell before it counts. */
const FACE = 50;
const FACE_M2 = 8;
/** A 10 m cell is one texture when one has this share of it. */
const ONE_TEXTURE = 0.9;
const CELL = 10;
/** How many places each check lists. */
const LIST = 12;

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * How the band's paint runs on each side: `outward`, the share of its samples painted as the next one out, and `along`, as
 * the next one along the edge (dry samples only: paint under water isn't seen). The edge carried straight out has outward
 * near 1 and along lower: every detail on the edge a streak 50 m long.
 */
export function bandStreaks(a) {
    const b = a.band;
    if (!b) return null;
    b.sync(a);
    const { n, nx } = b,
        ax = a.nx,
        ay = a.ny;
    const dry = k => Number.isNaN(b.waterLevel[k]);
    const sides = {
        west: { out: [-1, 0], along: [0, 1], i: [0, n - STREAK_FROM], j: [n, n + ay - 2] },
        east: { out: [1, 0], along: [0, 1], i: [n + ax - 1 + STREAK_FROM, b.nx - 2], j: [n, n + ay - 2] },
        south: { out: [0, -1], along: [1, 0], i: [n, n + ax - 2], j: [1, n - STREAK_FROM] },
        north: { out: [0, 1], along: [1, 0], i: [n, n + ax - 2], j: [n + ay - 1 + STREAK_FROM, b.ny - 2] },
    };
    const out = {};
    for (const [side, s] of Object.entries(sides)) {
        let seen = 0,
            sameOut = 0,
            sameAlong = 0;
        for (let j = Math.max(1, s.j[0]); j <= s.j[1]; j++)
            for (let i = Math.max(1, s.i[0]); i <= s.i[1]; i++) {
                const k = j * nx + i,
                    ko = (j + s.out[1]) * nx + i + s.out[0],
                    ka = (j + s.along[1]) * nx + i + s.along[0];
                if (!dry(k)) continue;
                seen++;
                if (b.materials[ko] === b.materials[k]) sameOut++;
                if (b.materials[ka] === b.materials[k]) sameAlong++;
            }
        if (!seen) continue;
        const o = sameOut / seen,
            l = sameAlong / seen;
        out[side] = { outward: round(o, 2), along: round(l, 2), streaked: o > STREAK_OUT && o - l > STREAK_GAP };
    }
    return out;
}

/**
 * Objects (not an import's tile pieces, nor one holding its height) standing off the ground or sunk into it, by their
 * model's box (`boxOf(o)`: `{ min, max }`, or null when unknown: then by its origin alone). Floating: its base above the
 * highest ground under its corners. Sunk: its top below the ground under its corners on average (a wide plant set on a
 * slope at its lowest corner, mostly in the hill).
 */
export function offGround(a, boxOf = () => null) {
    const found = [];
    for (const o of a.objects) {
        if (o.fixed || String(o.model).startsWith('@import:')) continue;
        const m = boxOf(o),
            k = o.scale ?? 1;
        const under = m ? cornersOf(o, m, k).map(([x, y]) => a.groundAt(x, y)) : [a.groundAt(o.x, o.y)];
        const high = Math.max(...under),
            mean = under.reduce((s, v) => s + v, 0) / under.length,
            top = o.z + (m ? m.max[2] * k : 0);
        const lift = o.z + (m ? m.min[2] * k : 0) - high,
            sunk = top - mean;
        if (lift > FLOAT) found.push({ id: o.id, model: o.model, at: [round(o.x), round(o.y)], floats_m: round(lift, 2) });
        else if (sunk < (m ? 0 : -BURY)) found.push({ id: o.id, model: o.model, at: [round(o.x), round(o.y)], sunk_m: round(-sunk, 2) });
    }
    const size = f => f.floats_m ?? f.sunk_m;
    found.sort((p, q) => size(q) - size(p));
    return {
        floating: found.filter(f => f.floats_m).length,
        sunk: found.filter(f => f.sunk_m).length,
        worst: found.slice(0, LIST),
    };
}

/** How far (m) round a spot its cave's floor is looked for, how far over that floor the wall's face begins, and the room a thing
 *  needs round it. */
const FLOOR_REACH = 2,
    FACE_UP = 0.5,
    ROOM = 1;
/** The kinds that stand on a floor. (A door stands in its opening, a sound anywhere; a trigger is an outline.) */
const STANDS = new Set(['creature', 'item', 'placeable', 'store', 'waypoint']);

/** What keeps a thing at (x, y) of a cave or an interior from being seen or reached: the rock it is in, or the wall's face it is on;
 *  null when it is on the floor, or outdoors. */
function rockAt(a, x, y) {
    if (!a.enclosed() || a.beyond(x, y)) return null;
    const { i, j } = a.sampleAt(x, y);
    if (a.void(i, j)) return 'inside the solid rock: nobody sees it';
    if (a.walkable(i, j) || a.isChasm(i, j) || a.depth(i, j) > SHALLOW) return null;
    const n = Math.round(FLOOR_REACH / SPACING);
    let floor = Infinity;
    for (let q = Math.max(0, j - n); q <= Math.min(a.ny - 1, j + n); q++)
        for (let p = Math.max(0, i - n); p <= Math.min(a.nx - 1, i + n); p++)
            if (a.walkable(p, q)) floor = Math.min(floor, a.heights[q * a.nx + p]);
    const up = a.groundAt(x, y) - floor;
    return up > FACE_UP && floor < Infinity ? `on the wall's face, ${round(up)} m over the floor` : null;
}

/** The nearest floor to (x, y) with ROOM round it: `[x, y]`, or null within 15 m. */
function floorNear(a, x, y) {
    const n = Math.ceil(ROOM / SPACING),
        c = a.sampleAt(x, y),
        most = Math.round(15 / SPACING);
    const roomy = (i, j) => {
        for (let q = j - n; q <= j + n; q++)
            for (let p = i - n; p <= i + n; p++) if (p < 0 || q < 0 || p >= a.nx || q >= a.ny || !a.walkable(p, q)) return false;
        return true;
    };
    let best = null,
        near = Infinity;
    for (let j = c.j - most; j <= c.j + most; j++)
        for (let i = c.i - most; i <= c.i + most; i++) {
            const d = Math.hypot(i * SPACING - x, j * SPACING - y);
            if (d < near && roomy(i, j)) [best, near] = [[round(i * SPACING), round(j * SPACING)], d];
        }
    return best;
}

/**
 * The `things` standing in the wall of a cave or an interior `a`, and the `objects` wholly inside its rock (a boulder half in the wall
 * is how a cave is dressed; `baseOf(o)`: its model's base, footing.js): `[{ id, what, at, why, nearest_floor }]`.
 */
export function inRock(a, { things = [], objects = [], baseOf = () => null }) {
    const found = [];
    const add = (o, what, why) =>
        found.push({ id: o.id, what, at: [round(o.x), round(o.y)], why, nearest_floor: floorNear(a, o.x, o.y) ?? 'none within 15 m' });
    for (const t of things) {
        const why = STANDS.has(t.kind) && Number.isFinite(t.x) && rockAt(a, t.x, t.y);
        if (why) add(t, `${t.kind} ${t.blueprint || t.tag || ''}`.trim(), why);
    }
    for (const o of a.enclosed() ? objects : []) {
        if (o.fixed || String(o.model).startsWith('@import:') || !rockAt(a, o.x, o.y)) continue;
        const all = pointsOnBase({ bearing: 0, scale: 1, ...o }, baseOf(o)).every(([x, y]) => {
            const { i, j } = a.sampleAt(x, y);
            return a.void(i, j);
        });
        if (all) add(o, `object ${o.model}`, 'inside the solid rock: nobody sees it');
    }
    return found;
}

/** The four corners of `m`'s box under object `o` (turned by its bearing, sized by `k`), in area metres. */
function cornersOf(o, m, k) {
    const c = Math.cos(o.bearing ?? 0),
        s = Math.sin(o.bearing ?? 0);
    return [
        [m.min[0], m.min[1]],
        [m.max[0], m.min[1]],
        [m.min[0], m.max[1]],
        [m.max[0], m.max[1]],
    ].map(([x, y]) => [o.x + (c * x - s * y) * k, o.y + (s * x + c * y) * k]);
}

/** Each 10 m cell's samples: `[i0, i1, j0, j1]` for cell (cx, cy) of area `a`. */
function cellSamples(a, cx, cy) {
    const per = Math.round(CELL / SPACING);
    return [cx * per, Math.min(a.nx - 1, (cx + 1) * per - 1), cy * per, Math.min(a.ny - 1, (cy + 1) * per - 1)];
}

/**
 * The 10 m cells with steep faces (FACE degrees or more, dry): their metres of face, the main texture on them and whether it
 * is a rock (`rocky`, from `category` of each texture id). A face painted grass, or a rock texture stretched up a lump, is
 * what a player sees as a smear.
 */
export function steepFaces(a, category) {
    const steep = slopes(a),
        cells = [];
    for (let cy = 0; cy * CELL < a.sizeY; cy++)
        for (let cx = 0; cx * CELL < a.sizeX; cx++) {
            const [i0, i1, j0, j1] = cellSamples(a, cx, cy);
            const paint = new Map();
            let n = 0;
            for (let j = j0; j <= j1; j++)
                for (let i = i0; i <= i1; i++) {
                    const k = j * a.nx + i;
                    if (steep[k] < FACE || a.depth(i, j) > 0.1) continue;
                    n++;
                    paint.set(a.materials[k], (paint.get(a.materials[k]) ?? 0) + 1);
                }
            const m2 = n * SPACING * SPACING;
            if (m2 < FACE_M2) continue;
            const main = [...paint].sort((p, q) => q[1] - p[1])[0][0],
                id = a.palette[main];
            cells.push({
                at: [cx * CELL + CELL / 2, cy * CELL + CELL / 2],
                m2: Math.round(m2),
                texture: id,
                rocky: category(id) === 'Rock',
            });
        }
    cells.sort((p, q) => q.m2 - p.m2);
    return { cells: cells.length, not_rock: cells.filter(c => !c.rocky).length, worst: cells.slice(0, LIST) };
}

/** The dry, walkable 10 m cells with one texture (ONE_TEXTURE of them) and nothing standing in them: ground with nothing to see. */
export function emptyCells(a) {
    const steep = slopes(a),
        has = new Set();
    for (const o of a.objects) has.add(`${Math.floor(o.x / CELL)},${Math.floor(o.y / CELL)}`);
    for (const t of a.things) if (Number.isFinite(t.x)) has.add(`${Math.floor(t.x / CELL)},${Math.floor(t.y / CELL)}`);
    let land = 0;
    const empty = [];
    for (let cy = 0; cy * CELL < a.sizeY; cy++)
        for (let cx = 0; cx * CELL < a.sizeX; cx++) {
            const [i0, i1, j0, j1] = cellSamples(a, cx, cy);
            const paint = new Map();
            let n = 0,
                wet = 0,
                rock = 0,
                faces = 0;
            for (let j = j0; j <= j1; j++)
                for (let i = i0; i <= i1; i++) {
                    const k = j * a.nx + i;
                    n++;
                    if (a.void(i, j)) rock++;
                    if (a.depth(i, j) > 0.1) wet++;
                    if (steep[k] >= FACE) faces++;
                    paint.set(a.materials[k], (paint.get(a.materials[k]) ?? 0) + 1);
                }
            // (a cave's solid rock is no land)
            if (wet > n / 2 || rock > n / 2 || faces > n / 4) continue;
            land++;
            const top = Math.max(...paint.values());
            if (top / n >= ONE_TEXTURE && !has.has(`${cx},${cy}`)) empty.push([cx * CELL + CELL / 2, cy * CELL + CELL / 2]);
        }
    return { land_cells: land, empty: empty.length, share: round(empty.length / Math.max(1, land), 2), some: empty.slice(0, LIST) };
}

/** Ground a person can stand on: walkable, and not in deep water. */
const stands = (a, p) => {
    const { i, j } = a.sampleAt(p.x, p.y);
    return a.walkable(i, j);
};

/** `p`, or the nearest place to it within `reach` m where a person can stand; null when there is none. */
function standing(a, p, reach = 15) {
    if (stands(a, p)) return p;
    for (let r = 1; r <= reach; r++)
        for (let k = 0; k < 8 * r; k++) {
            const t = (k / (8 * r)) * Math.PI * 2,
                q = { x: p.x + r * Math.cos(t), y: p.y + r * Math.sin(t) };
            if (q.x >= 1 && q.y >= 1 && q.x <= a.sizeX - 1 && q.y <= a.sizeY - 1 && stands(a, q)) return q;
        }
    return null;
}

/** Halls a cave's or interior's review looks at, at most, and how far apart (m) their middles are. */
const HALLS = 6;
const HALL_APART = 14;
/** How far (m) from a wall or an entrance its picture is taken. */
const WALL_FROM = 9;
/** How far (m) a ring's sides must be from its middle to be looked at from inside. */
const RING_ROOM = 4;

/** The floor's roomiest places in a cave or an interior `a`, each with the way it is longest open: pictures of its halls. */
function hallShots(a) {
    const spots = [];
    const open = (x, y) => x > 0 && y > 0 && x < a.sizeX && y < a.sizeY && !a.void(a.sampleAt(x, y).i, a.sampleAt(x, y).j);
    for (let y = 2.5; y < a.sizeY; y += 2.5)
        for (let x = 2.5; x < a.sizeX; x += 2.5) {
            if (!stands(a, { x, y })) continue;
            const ways = [];
            for (let k = 0; k < 16; k++) {
                const t = (k / 16) * Math.PI * 2;
                let d = 0;
                while (d < 40 && open(x + (d + 1) * Math.cos(t), y + (d + 1) * Math.sin(t))) d++;
                ways.push({ t, d });
            }
            ways.sort((p, q) => q.d - p.d);
            spots.push({ x, y, room: ways.reduce((n, w) => n + Math.min(w.d, 12), 0), far: ways[0] });
        }
    spots.sort((p, q) => q.room - p.room);
    const kept = [];
    for (const s of spots) {
        if (kept.length === HALLS) break;
        if (kept.every(q => Math.hypot(q.x - s.x, q.y - s.y) >= HALL_APART)) kept.push(s);
    }
    // (from the hall's far side, looking through its middle down its longest way)
    return kept.map((s, k) => {
        const [c, d] = [Math.cos(s.far.t), Math.sin(s.far.t)];
        let back = 0;
        while (back < 8 && stands(a, { x: s.x - (back + 1.5) * c, y: s.y - (back + 1.5) * d })) back += 0.5;
        return {
            why: `hall ${k + 1}, at ${round(s.x)}, ${round(s.y)}`,
            from: { x: s.x - back * c, y: s.y - back * d },
            to: { x: s.x + Math.max(3, s.far.d) * c, y: s.y + Math.max(3, s.far.d) * d },
        };
    });
}

/** Each wall, fence and hedge of `a` from the side a player comes by: a ring with room in it from inside, across its middle, a
 *  smaller one over it from outside, any other at its middle. */
function wallShots(a) {
    return a.walls.flatMap(w => {
        const p = w.points.map(([x, y]) => ({ x, y }));
        if (p.length < 2) return [];
        const mid = { x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length },
            k = Math.floor((p.length - 1) / 2),
            at = w.closed ? mid : { x: (p[k].x + p[k + 1].x) / 2, y: (p[k].y + p[k + 1].y) / 2 };
        const far = w.closed ? Math.max(...p.map(q => Math.hypot(q.x - mid.x, q.y - mid.y))) : 0,
            t = Math.atan2(p[k + 1].y - p[k].y, p[k + 1].x - p[k].x) + Math.PI / 2;
        if (w.closed) {
            // (how far its nearest side is from its middle)
            const near = Math.min(
                ...p.map((q, n) => {
                    const o = p[(n + 1) % p.length],
                        [dx, dy] = [o.x - q.x, o.y - q.y],
                        s = Math.min(1, Math.max(0, ((mid.x - q.x) * dx + (mid.y - q.y) * dy) / (dx * dx + dy * dy || 1)));
                    return Math.hypot(q.x + s * dx - mid.x, q.y + s * dy - mid.y);
                }),
            );
            if (near >= RING_ROOM)
                for (let n = 0; n < 4; n++) {
                    const c = Math.cos(t + (n * Math.PI) / 2) * near * 0.8,
                        d = Math.sin(t + (n * Math.PI) / 2) * near * 0.8,
                        from = { x: mid.x - c, y: mid.y - d };
                    if (stands(a, from))
                        return [{ why: `inside wall ${w.id} (${w.style ?? 'stone'})`, from, to: { x: mid.x + c, y: mid.y + d } }];
                }
        }
        for (const turn of w.closed ? [0, 1, 2, 3].map(n => t + (n * Math.PI) / 2) : [t, t + Math.PI]) {
            const from = { x: at.x + (far + WALL_FROM) * Math.cos(turn), y: at.y + (far + WALL_FROM) * Math.sin(turn) };
            if (from.x < 1 || from.y < 1 || from.x > a.sizeX - 1 || from.y > a.sizeY - 1 || !stands(a, from)) continue;
            // (a ring from a little up, to see over it as the game's camera does)
            const why = `${w.closed ? 'over' : 'along'} wall ${w.id} (${w.style ?? 'stone'})`;
            return [{ why, from, to: at, ...(w.closed && { height: 5 }) }];
        }
        return [];
    });
}

/** Where to look from, at a person's eye, standing where a person can: each transition from 8 m inside, each entrance's mouth,
 *  each edge's middle looking out across it (in a cave or an interior, its halls instead: there is nothing past its edge), its
 *  walls, and along each road. `why` says what each is for. At most `most`: each sort in turn, so none crowds the others out. */
export function reviewShots(a, transitions, roads, most = 16) {
    const cx = a.sizeX / 2,
        cy = a.sizeY / 2;
    const inside = (x, y) => ({ x: Math.min(a.sizeX - 1, Math.max(1, x)), y: Math.min(a.sizeY - 1, Math.max(1, y)) });
    const ways = transitions.map(g => {
        const d = Math.hypot(cx - g.x, cy - g.y) || 1,
            from = inside(g.x + ((cx - g.x) / d) * 8, g.y + ((cy - g.y) / d) * 8);
        return { why: `the way to ${g.name}`, from: standing(a, from) ?? from, to: inside(g.x, g.y) };
    });
    const mouths = a.entrances.flatMap(e => {
        const from = standing(a, inside(e.x - WALL_FROM * Math.cos(e.dir), e.y - WALL_FROM * Math.sin(e.dir)), 6);
        return from ? [{ why: `entrance ${e.id}`, from, to: { x: e.x, y: e.y } }] : [];
    });
    // (from 3 m inside each edge's middle, a little up, looking 35 m out over the band: a hill inside can't block it)
    const m = 3,
        out = 35;
    const edges = [
        ['north', [cx, a.sizeY - m], [cx, a.sizeY + out]],
        ['east', [a.sizeX - m, cy], [a.sizeX + out, cy]],
        ['south', [cx, m], [cx, -out]],
        ['west', [m, cy], [-out, cy]],
    ].map(([side, from, to]) => ({ why: `past the ${side} edge`, from: inside(...from), to: { x: to[0], y: to[1] }, height: 3 }));
    const along = roads.flatMap(r => {
        const p = r.anchors;
        if (p.length < 2) return [];
        const k = Math.floor((p.length - 1) / 2);
        return [{ why: `along road ${r.id}`, from: inside(p[k].x, p[k].y), to: inside(p[k + 1].x, p[k + 1].y) }];
    });
    const sorts = [ways, a.enclosed() ? hallShots(a) : edges, mouths, wallShots(a), along];
    const taken = sorts.map(() => 0);
    let n = 0;
    for (let more = true; more && n < most; ) {
        more = false;
        for (const [k, s] of sorts.entries())
            if (n < most && taken[k] < s.length) {
                taken[k]++;
                n++;
                more = true;
            }
    }
    return sorts.flatMap((s, k) => s.slice(0, taken[k]));
}

/** What the engine's game check (/api/game-check) is sent of area `a`, its import's placed `originals` among them: the sky as the
 *  export reads it, every door and transition that leads somewhere, and the area's own waypoint and door tags (a link to one of
 *  them stays inside the area). */
export function gameCheckBody(a, originals) {
    const links = [],
        waypoints = [],
        doors = [];
    const add = (g, original) => {
        const f = g.fields ?? {};
        if (g.kind === 'waypoint' && g.tag) waypoints.push(g.tag);
        if (g.kind === 'door' && g.tag) doors.push(g.tag);
        if (typeof f.LinkedTo === 'string' && f.LinkedTo)
            links.push({ what: g.tag || g.key || g.blueprint || g.kind, to: f.LinkedTo, flags: Number(f.LinkedToFlags) || 0, original });
    };
    for (const g of originals) add(g, true);
    for (const t of a.things) add(t, false);
    return { kind: a.kind, atmosphere: a.atmosphere ?? {}, links, waypoints, doors };
}
