// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area from a 3D model (a diorama GLB): the engine reads the model, makes the ground and paint, and finds roads, lakes,
// rivers, tree patches and buildings (its features file); this file turns those features into the editor's own edits, so each
// is a real road, lake, stream, waterfall, forest or waypoint that can be selected, changed and undone, one undo step each.
// The dialog (glbdialog.js) and the MCP's import_model both use it. Design: the engine's docs/DESIGN-glb-import.md, "Where
// each part runs"; the route and the features file: its import contract.

/** How many trees a tree patch plants by default, and the trees left out of the default: a model's woods are green. */
export const PLANTS_DEFAULT = 3;
const ODD_TREES = /snow|dead|burn|palm|stump|fallen|log/i;

/** The default trees of `list` (placeables `{ model, name }` a tree search found, in its order): the first green ones, else
 *  the first. */
export function defaultTrees(list) {
    const green = list.filter(p => !ODD_TREES.test(p.name ?? ''));
    return (green.length ? green : list).slice(0, PLANTS_DEFAULT).map(p => p.model);
}

/** The rocks boulders may be placed as: of `list` (placeables `{ model, name }` searches for boulders, rocks and stones found),
 *  the loose ones (not a secret door's, a statue's, a wall's...), at most ROCKS_LOOKED_AT; fitRocks then keeps those shaped as
 *  boulders are. */
const ROCKS_LOOKED_AT = 40;
const LOOSE_ROCK = /\b(boulders?|rocks?|stones?)\b/i;
const ODD_ROCKS =
    /secret|statue|door|man |carrying|fence|balcony|block|grate|sign|golem|rune|patch|ledge|throne|altar|bench|table|grave|head|marker|monument|circle|pillar|wall|coffin|well|chair|bridge|stair|path|floor|tile|standing/i;
export function defaultBoulders(list) {
    const seen = new Set();
    return list
        .filter(
            p =>
                p.source !== 'buildings' &&
                LOOSE_ROCK.test(p.name ?? '') &&
                !ODD_ROCKS.test(p.name ?? '') &&
                !seen.has(p.model) &&
                seen.add(p.model),
        )
        .slice(0, ROCKS_LOOKED_AT)
        .map(p => p.model);
}

/** A rock's size from its model `flat` (the engine's `/api/model`): `{ width, height }`, width the square root of its box's two
 *  sides across; null when it has no size. */
export function rockSize(flat) {
    const d = [0, 1, 2].map(i => (flat?.max?.[i] ?? 0) - (flat?.min?.[i] ?? 0));
    const width = Math.sqrt(Math.max(0, d[0] * d[1]));
    return width > 0 && d[2] > 0 ? { width, height: d[2] } : null;
}

/** Of `rocks` (`{ model, width, height }`, rockSize's), the ones shaped as a model's boulders
 *  are, a lump wider than tall (ROCK_SHAPE, height over width) and not a pebble (ROCK_LEAST m), at most ROCKS_KEPT, the widest
 *  first; all of them when none is. A tall standing stone scaled to a boulder's width stood as a slab over a person. */
const ROCK_SHAPE = [0.2, 0.9];
const ROCK_LEAST = 0.8;
const ROCKS_KEPT = 12;
export function fitRocks(rocks) {
    const fit = rocks.filter(r => r.width >= ROCK_LEAST && r.height / r.width >= ROCK_SHAPE[0] && r.height / r.width <= ROCK_SHAPE[1]);
    return (fit.length ? fit : rocks).toSorted((a, b) => b.width - a.width).slice(0, ROCKS_KEPT);
}

/** How unlike a rock and a boulder may be in shape (height over width) and in colour (stoneApart) for one step of either. */
const ROCK_SHAPE_STEP = 0.15;
const ROCK_COLOUR_STEP = 25;

/** How unlike colours `a` and `b` (sRGB, 0 to 255) are as stone: their tint counts fully, their lightness half, as a model's
 *  colours have its light baked in and a texture's don't. */
export function stoneApart(a, b) {
    const la = (a[0] + a[1] + a[2]) / 3,
        lb = (b[0] + b[1] + b[2]) / 3;
    return Math.hypot(a[0] - la - (b[0] - lb), a[1] - la - (b[1] - lb), a[2] - la - (b[2] - lb), 0.5 * (la - lb));
}

/** How far a boulder is sunk into the ground, as a share of its height: set on the ground it sat on, it looked dropped there. */
const BOULDER_SINK = 0.2;
/** A boulder's height over its width when the features don't say. */
const BOULDER_SHAPE = 0.45;
/** The most a rock is scaled up to a boulder: a model's boulders are up to 13 m across, the library's rocks 1 to 3. */
const ROCK_SCALE = [0.3, 8];

/** The dialog's choices and their defaults (the design's decisions 4 and the smoothing it lists). */
export const TILES_DEFAULT = 16;
export const TILES_MIN = 3;
export const TILES_MAX = 32;
export const EXAGGERATE_DEFAULT = 1;
export const SMOOTHING = ['off', 'light', 'medium'];
/** What a colour group can be (the engine's GroupRoles). */
export const ROLES = ['grass', 'earth', 'rock', 'road', 'water', 'white_water', 'tree', 'roof', 'other'];
/** The features the person can leave out. */
export const FEATURE_KINDS = ['roads', 'water', 'trees', 'buildings', 'boulders'];
/** A curve's anchors, at most (roads.js ANCHORS_MAX). */
export const ANCHORS_MAX = 64;
/** Textures a road or a stream bed falls back to when no colour group is a road or water: the starter library's. */
export const BED_TEXTURES = ['gravelPebbles', 'gravelGrey', 'dirtDark'];

/** How a lake, a river's bed and its pools are cut, and a tree patch planted (metres). */
const LAKE_DEPTH = 1.5;
const POOL_DEPTH = 0.8;
const BED_DEPTH = 1;
const BED_FADE = 1;
/** A dry stretch between a river's steps, and how near a fall may be to a step's own drop and still be left to it (m). */
const DRY_DEPTH = 0.5;
const FALL_NEAR = 3;
/** How far past both banks a dry bed stops short of another river's water or a lake (m): its cut there lets that water spill. */
const DRY_CLEAR = 2;
/** A drop under this is rapids, not a waterfall (draw_stream's own rule), metres. */
const FALL_MIN = 1;
const ROAD_FADE = 0.5;
const ROAD_WIDTH = [2, 30];
const STREAM_WIDTH = [1.25, 30];
const TREE_SPACING = 4;
/** The shortest line worth drawing, metres. */
const SHORTEST = 2;

const finite = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = v => Math.round(v * 100) / 100;

/** Whether File > New area from a 3D model shows: the engine is up (`engineUp`) and not the page's own (`web`), the person
 *  isn't viewing another's workspace (`readOnly`) or a guest by invite, and the engine, when it says (`me.import_glb`), has
 *  the route and lets them make areas. */
export function modelImportShown(me, { engineUp = true, readOnly = false, guest = false, web = false } = {}) {
    if (!engineUp || web || readOnly || guest) return false;
    return me?.import_glb !== false;
}

/** The upload's path: the model's size in tiles, its heights' exaggeration and smoothing. */
export function uploadPath({ tiles = TILES_DEFAULT, exaggerate = EXAGGERATE_DEFAULT, smooth = 'light' } = {}) {
    const t = clamp(Math.round(+tiles || TILES_DEFAULT), TILES_MIN, TILES_MAX);
    const x = clamp(+exaggerate || EXAGGERATE_DEFAULT, 0.25, 4);
    const s = SMOOTHING.includes(smooth) ? smooth : 'light';
    return `/api/import/glb?tiles=${t}&exaggerate=${x}&smooth=${s}`;
}

/** The confirm's path for upload `job`; `replace` when the person agreed to replace an area of that name. */
export const confirmPath = (job, replace = false) => `/api/import/glb/confirm?job=${encodeURIComponent(job)}${replace ? '&replace=1' : ''}`;

/** The confirm's body: the area's `name`, each group's texture and role (`choices`: { id: { texture, role } }), and which
 *  features to find (`features`: { roads, water, trees, buildings }, each true unless false). */
export function confirmBody(name, choices, features = {}) {
    const textures = {},
        roles = {};
    for (const [id, c] of Object.entries(choices)) {
        if (c.texture) textures[id] = c.texture;
        if (ROLES.includes(c.role)) roles[id] = c.role;
    }
    return { name, textures, roles, features: Object.fromEntries(FEATURE_KINDS.map(k => [k, features[k] !== false])) };
}

/** The texture of the group with role `role` that covers the most ground (`groups` as the upload answered, `choices` the
 *  person's), or the first of `fallbacks` that `has(id)`. */
export function textureFor(role, groups, choices, has, fallbacks = BED_TEXTURES) {
    const best = groups
        .filter(g => (choices[g.id]?.role ?? g.role) === role)
        .sort((a, b) => b.share - a.share)
        .map(g => choices[g.id]?.texture ?? g.suggested)
        .find(t => t && has(t));
    return best ?? fallbacks.find(has) ?? null;
}

/** A features file's point ([x, y] or { x, y }) as { x, y }, or null. */
const pointOf = p => {
    const x = Array.isArray(p) ? p[0] : p?.x,
        y = Array.isArray(p) ? p[1] : p?.y;
    return finite(x) && finite(y) ? { x, y } : null;
};

/** `pts` with each point moved onto the area grown by `band` metres, and points that then repeat dropped. */
function onto(pts, size, band = 0) {
    const out = [];
    for (const raw of pts ?? []) {
        const p = pointOf(raw);
        if (!p) continue;
        const q = { x: round(clamp(p.x, -band, size.x + band)), y: round(clamp(p.y, -band, size.y + band)) };
        const last = out[out.length - 1];
        if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 0.05) out.push(q);
    }
    return out;
}

/** Distance from `p` to the segment `a`–`b`. */
function toSegment(p, a, b) {
    const dx = b.x - a.x,
        dy = b.y - a.y,
        l = dx * dx + dy * dy;
    const t = l ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l, 0, 1) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Douglas-Peucker: the points of `pts` that keep it within `tol` metres. */
function peucker(pts, tol) {
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop();
        let far = -1,
            at = -1;
        for (let k = i + 1; k < j; k++) {
            const d = toSegment(pts[k], pts[i], pts[j]);
            if (d > far) [far, at] = [d, k];
        }
        if (far > tol) {
            keep[at] = 1;
            stack.push([i, at], [at, j]);
        }
    }
    return pts.filter((_, k) => keep[k]);
}

/** Line `pts` as at most `max` points, as close to it as that allows: Douglas-Peucker from 0.25 m, doubling the tolerance. */
export function simplify(pts, max = ANCHORS_MAX) {
    let tol = 0.25,
        out = peucker(pts, tol);
    while (out.length > max) {
        tol *= 2;
        out = peucker(pts, tol);
    }
    return out;
}

/** A closed outline as at most `max` points: its first point not repeated at its end. */
function outline(pts, size, max = ANCHORS_MAX) {
    const o = onto(pts, size);
    if (o.length > 1 && Math.hypot(o[0].x - o[o.length - 1].x, o[0].y - o[o.length - 1].y) < 0.05) o.pop();
    // (split at its farthest point from the first, so Douglas-Peucker keeps both ends of the ring)
    if (o.length <= max) return o;
    let far = 0;
    for (let k = 1; k < o.length; k++)
        if (Math.hypot(o[k].x - o[0].x, o[k].y - o[0].y) > Math.hypot(o[far].x - o[0].x, o[far].y - o[0].y)) far = k;
    const half = Math.floor(max / 2);
    const a = simplify(o.slice(0, far + 1), half),
        b = simplify([...o.slice(far), o[0]], max - half + 1);
    return [...a, ...b.slice(1, -1)];
}

const length = pts => pts.reduce((s, p, k) => (k ? s + Math.hypot(p.x - pts[k - 1].x, p.y - pts[k - 1].y) : 0), 0);

/** Whether `p` is inside ring `ring`. */
function inside(p, ring) {
    let yes = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i],
            b = ring[j];
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes;
    }
    return yes;
}

/** Line `pts` (`width` m) as the pieces of it that clear `wet` water ({ line, width, ring }) by DRY_CLEAR past both banks,
 *  sampled every half metre where it comes near: water backs up into a dry bed that touches it, and spills there. */
function clearOf(pts, width, wet) {
    const near = p =>
        wet.some(w => {
            if (w.ring && inside(p, w.line)) return true;
            const line = w.ring ? [...w.line, w.line[0]] : w.line;
            const reach = width / 2 + w.width / 2 + DRY_CLEAR;
            for (let k = 0; k + 1 < line.length; k++) if (toSegment(p, line[k], line[k + 1]) < reach) return true;
            return false;
        });
    const dense = [pts[0]];
    for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1],
            b = pts[k],
            n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5));
        for (let i = 1; i <= n; i++) dense.push({ x: round(a.x + ((b.x - a.x) * i) / n), y: round(a.y + ((b.y - a.y) * i) / n) });
    }
    const pieces = [[]];
    for (const p of dense)
        if (!near(p)) pieces.at(-1).push(p);
        else if (pieces.at(-1).length) pieces.push([]);
    const kept = pieces.filter(q => q.length >= 2 && length(q) >= SHORTEST);
    return kept.length === 1 && kept[0].length === dense.length ? [pts] : kept;
}

/** A waterfall's lip: a line across bed `bed` at the point of it nearest `at`, `width` metres long. */
function lipAcross(bed, at, width) {
    let best = 0,
        near = Infinity;
    for (let k = 0; k + 1 < bed.length; k++) {
        const d = toSegment(at, bed[k], bed[k + 1]);
        if (d < near) [near, best] = [d, k];
    }
    const a = bed[best],
        b = bed[Math.min(best + 1, bed.length - 1)];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / l,
        ny = (b.x - a.x) / l,
        h = width / 2;
    return [
        { x: round(at.x - nx * h), y: round(at.y - ny * h) },
        { x: round(at.x + nx * h), y: round(at.y + ny * h) },
    ];
}

/** The same point, to a centimetre. */
const same = (p, q) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01;

/**
 * A river's steps as runs: steps whose beds meet end to end (each bed from its high end down), from the highest down, each
 * run one stepped stream. `{ steps, beds }`, the beds as points on the area.
 */
function runsOf(river, size) {
    const list = (river.steps ?? [])
        .filter(s => finite(s.level) && (s.bed?.length ?? 0) >= 2)
        .map(s => ({ s, bed: onto(s.bed, size) }))
        .filter(x => x.bed.length >= 2)
        .sort((a, b) => b.s.level - a.s.level);
    const runs = [];
    for (const x of list) {
        const run = runs.at(-1);
        if (run && same(run.at(-1).bed.at(-1), x.bed[0])) run.push(x);
        else runs.push([x]);
    }
    return runs;
}

/** Run `run`'s anchors: each step's bed simplified to its share of ANCHORS_MAX by length, the next step's level and depth as
 *  a section on the anchor where it starts. */
function runAnchors(run) {
    const total = run.reduce((t, x) => t + length(x.bed), 0) || 1;
    const room = ANCHORS_MAX - run.length + 1;
    const anchors = [];
    run.forEach((x, k) => {
        const share = Math.max(2, Math.floor((room * length(x.bed)) / total));
        const pts = simplify(x.bed, share).map(p => ({ ...p }));
        if (k > 0) {
            const at = anchors.at(-1);
            at.section = {
                level: round(x.s.level),
                ...(finite(x.s.depth) && x.s.depth !== run[0].s.depth && { depth: round(clamp(x.s.depth, 0.25, 10)) }),
            };
            pts.shift();
        }
        anchors.push(...pts);
    });
    return anchors.slice(0, ANCHORS_MAX);
}

/**
 * Pushes onto `steps` the edits that draw `river`, as the engine's features file asks (FEATURES, tested on a real model against
 * these tools): each run of its steps one stepped stream holding water (`kind` river), then each stretch with no step a dry
 * bed (`dry`), then a waterfall at each fall away from a step's own drop. A river with neither (an older features
 * file) is a dry bed with its steps as pools.
 */
function riverSteps(river, name, size, tex, steps, wet = []) {
    const skip = (kind, label, why) => steps.push({ kind, label, skip: why });
    const width = clamp(finite(river.width) ? river.width : 3, ...STREAM_WIDTH);
    const paint = fade => (tex.bed ? { texture: tex.bed, fade: Math.min(fade, width / 2) } : {});
    const stream = (anchors, more) => ({ type: 'curve', featureKind: 'stream', anchors, width: round(width), ...more });
    const runs = runsOf(river, size);
    const drops = [];
    if (runs.length || Array.isArray(river.dry)) {
        // (lowest run first: a higher one drawn after steps down into it at its mouth)
        [...runs].reverse().forEach(run => {
            const label = `${name}, water from ${round(run[0].s.level)} m${run.length > 1 ? ` down ${run.length} steps` : ''}`;
            const anchors = runAnchors(run);
            if (anchors.length < 2 || length(anchors) < SHORTEST) {
                skip('river', label, 'it is shorter than 2 m');
                return;
            }
            for (const p of anchors) if (p.section) drops.push(p);
            drops.push(anchors[0], anchors.at(-1));
            const depth = round(clamp(finite(run[0].s.depth) ? run[0].s.depth : POOL_DEPTH, 0.25, 10));
            steps.push({
                kind: 'river',
                label,
                n: run.length,
                cmd: stream(anchors, { depth, level: round(run[0].s.level), ...paint(0.5) }),
            });
        });
        (river.dry ?? []).forEach((d, k) => {
            const label = `${name}, dry bed ${k + 1}`;
            const line = onto(d, size);
            if (line.length < 2 || length(line) < SHORTEST) {
                skip('dry', label, 'it is shorter than 2 m');
                return;
            }
            const pieces = clearOf(line, width, wet);
            if (!pieces.length) skip('dry', label, 'it runs into the water of another river or a lake');
            for (const [i, q] of pieces.entries())
                steps.push({
                    kind: 'dry',
                    label: pieces.length > 1 ? `${label}, part ${i + 1}` : label,
                    cmd: stream(simplify(q), { depth: DRY_DEPTH, ...paint(0.5) }),
                });
        });
    } else {
        const bed = simplify(onto(river.bed, size));
        if (bed.length < 2 || length(bed) < SHORTEST) {
            skip('dry', name, 'its bed is shorter than 2 m');
            return;
        }
        steps.push({ kind: 'dry', label: `${name}, dry bed`, cmd: stream(bed, { depth: BED_DEPTH, ...paint(BED_FADE) }) });
        [...(river.steps ?? [])]
            .filter(s => finite(s.level))
            .sort((a, b) => a.level - b.level)
            .forEach((pool, k) => {
                const label = `pool ${k + 1} of ${name}`;
                const anchors = outline(pool.outline, size);
                if (anchors.length < 3) {
                    skip('pool', label, 'its outline is under 3 points');
                    return;
                }
                steps.push({
                    kind: 'pool',
                    label,
                    cmd: {
                        type: 'curve',
                        featureKind: 'stream',
                        shape: 'lake',
                        anchors,
                        depth: POOL_DEPTH,
                        bank: 2,
                        profile: 'bell',
                        level: round(pool.level),
                        ...(tex.bed && { texture: tex.bed, fade: 0.5 }),
                    },
                });
            });
    }
    const line = runs.length ? runs.flatMap(r => r.flatMap(x => x.bed)) : onto(river.bed, size);
    (river.falls ?? []).forEach((fall, k) => {
        const at = pointOf(fall.at);
        const label = `waterfall ${k + 1} of ${name}`;
        if (!at) {
            skip('waterfall', label, 'it has no place');
            return;
        }
        // (a drop under a metre is rapids; a step's own drop of a metre or more falls by itself: draw_stream's sections)
        if (finite(fall.drop) && fall.drop < FALL_MIN) return;
        if (drops.some(p => Math.hypot(p.x - at.x, p.y - at.y) < FALL_NEAR)) return;
        const lip = onto(lipAcross(line.length >= 2 ? line : [at, { x: at.x + 1, y: at.y }], at, width + 2), size);
        if (lip.length < 2) {
            skip('waterfall', label, 'its lip is off the area');
            return;
        }
        steps.push({
            kind: 'waterfall',
            label,
            cmd: {
                type: 'curve',
                featureKind: 'waterfall',
                anchors: lip,
                ...(finite(fall.drop) && fall.drop > 0 && { height: round(fall.drop) }),
            },
        });
    });
}

/**
 * The edits that draw `features` (a features file) on an area `size` ({ x, y } metres; `band` metres of scenery past its edge
 * that a road may run into), in order: lakes, then each river's stepped water and dry stretches and its falls, then roads
 * (over the streams, so they cross them), tree patches and buildings. `opts`: which kinds (`roads`, `water`, `trees`,
 * `buildings`, each on unless false), `textures` ({ road, bed, lake }: texture ids, or null for none where that may be), the
 * trees' `plants` ({ models, min, max } as the Draw tool's forest takes them, or null: tree patches are then left out), and
 * `seed`. Each step: `{ kind, label, cmd }`, or `{ kind, label, skip }` when it can't be drawn (why).
 */
export function featureSteps(features, size, opts = {}) {
    const on = k => opts[k] !== false;
    const tex = opts.textures ?? {};
    const band = size.band ?? 0;
    const steps = [];
    const f = features ?? {};
    const skip = (kind, label, why) => steps.push({ kind, label, skip: why });
    if (on('water')) {
        (f.lakes ?? []).forEach((lake, n) => {
            const label = `lake ${n + 1}`;
            const anchors = outline(lake.outline, size);
            if (anchors.length < 3 || !finite(lake.level)) {
                skip('lake', label, 'its outline is under 3 points or has no level');
                return;
            }
            steps.push({
                kind: 'lake',
                label,
                cmd: {
                    type: 'curve',
                    featureKind: 'stream',
                    shape: 'lake',
                    anchors,
                    depth: LAKE_DEPTH,
                    bank: 4,
                    profile: 'bell',
                    level: round(lake.level),
                    ...(tex.lake && { texture: tex.lake, fade: 1 }),
                },
            });
        });
        // (each river's dry beds stop short of the other rivers' water and the lakes)
        const wetOf = river =>
            runsOf(river, size).flatMap(run =>
                run.map(x => ({ line: x.bed, width: clamp(finite(river.width) ? river.width : 3, ...STREAM_WIDTH) })),
            );
        const lakes = (f.lakes ?? []).map(l => ({ line: outline(l.outline, size), width: 0, ring: true })).filter(l => l.line.length >= 3);
        const rivers = f.rivers ?? [];
        const wets = rivers.map(wetOf);
        for (const [n, river] of rivers.entries())
            riverSteps(river, `river ${n + 1}`, size, tex, steps, [...lakes, ...wets.filter((_, k) => k !== n).flat()]);
    }
    if (on('roads'))
        (f.roads ?? []).forEach((road, n) => {
            const label = `road ${n + 1}`;
            const anchors = simplify(onto(road.points, size, band));
            if (anchors.length < 2 || length(anchors) < SHORTEST) {
                skip('road', label, 'it is shorter than 2 m');
                return;
            }
            if (!tex.road) {
                skip('road', label, 'no texture to paint it with');
                return;
            }
            const width = clamp(finite(road.width) ? road.width : 3, ...ROAD_WIDTH);
            steps.push({
                kind: 'road',
                label,
                cmd: {
                    type: 'curve',
                    featureKind: 'road',
                    anchors,
                    width: round(width),
                    texture: tex.road,
                    fade: Math.min(ROAD_FADE, width / 2),
                },
            });
        });
    if (on('trees'))
        (f.trees ?? []).forEach((patch, n) => {
            const label = `tree patch ${n + 1}`;
            const anchors = outline(patch.outline, size);
            if (anchors.length < 3) {
                skip('trees', label, 'its outline is under 3 points');
                return;
            }
            if (!opts.plants?.models?.length) {
                skip('trees', label, 'no trees were picked to plant');
                return;
            }
            steps.push({
                kind: 'trees',
                label,
                cmd: {
                    type: 'curve',
                    featureKind: 'forest-edge',
                    anchors,
                    closed: true,
                    spacing: TREE_SPACING,
                    density: round(clamp(finite(patch.density) ? patch.density : 0.6, 0.05, 1)),
                    seed: ((opts.seed ?? 1) + n * 7919) % 2 ** 31,
                    models: opts.plants.models,
                    min: opts.plants.min ?? 0.8,
                    max: opts.plants.max ?? 1.25,
                    steep: true,
                    solid: true,
                },
            });
        });
    if (on('boulders') && (f.boulders ?? []).length) {
        const rocks = opts.rocks?.models ?? [];
        const list = f.boulders
            .map(b => ({
                at: pointOf(b.at),
                size: finite(b.size) ? b.size : 0,
                shape: finite(b.height) && b.size > 0 ? b.height / b.size : BOULDER_SHAPE,
                colour: Array.isArray(b.colour) && b.colour.length === 3 && b.colour.every(finite) ? b.colour : null,
            }))
            .filter(b => b.at && b.size > 0);
        const label = counted(list.length, 'boulder');
        if (!rocks.length) skip('boulders', label, 'no rocks were picked to place');
        else if (list.length) {
            // (each one of the rocks of the pick within a step of the nearest in shape and colour, scaled to its width, turned at random)
            let seed = ((opts.seed ?? 1) * 7919 + 17) % 2 ** 31;
            const rand = () => {
                seed = (seed * 1103515245 + 12345) % 2 ** 31;
                return seed / 2 ** 31;
            };
            const shapeOf = r => (r.height ?? r.width * BOULDER_SHAPE) / (r.width || 2);
            const apart = (r, b) =>
                ((shapeOf(r) - b.shape) / ROCK_SHAPE_STEP) ** 2 +
                (r.colour && b.colour ? (stoneApart(r.colour, b.colour) / ROCK_COLOUR_STEP) ** 2 : 0);
            steps.push({
                kind: 'boulders',
                label,
                cmd: {
                    type: 'add',
                    list: 'objects',
                    values: list.map(b => {
                        const sorted = rocks.toSorted((p, q) => apart(p, b) - apart(q, b));
                        const best = apart(sorted[0], b);
                        const near = sorted.filter(r => apart(r, b) <= best + 1).slice(0, 3);
                        const r = near[Math.floor(rand() * near.length) % near.length];
                        const p = onto([b.at], size)[0];
                        const scale = round(clamp(b.size / (r.width || 2), ...ROCK_SCALE));
                        return {
                            id: null,
                            model: r.model,
                            appearance: r.appearance,
                            x: p.x,
                            y: p.y,
                            z: 0,
                            bearing: round(rand() * 2 * Math.PI),
                            scale,
                            solid: true,
                            baked: true,
                            sink: BOULDER_SINK * (r.height ?? (r.width || 2) * BOULDER_SHAPE) * scale,
                        };
                    }),
                },
            });
        }
    }
    if (on('buildings'))
        (f.buildings ?? []).forEach((b, n) => {
            const at = pointOf(b.at);
            const label = `building ${n + 1}`;
            if (!at) {
                skip('building', label, 'it has no place');
                return;
            }
            const [w, d] = Array.isArray(b.size) ? b.size : [0, 0];
            const note = `Building ${n + 1}: ${Math.round(w)} by ${Math.round(d)} m${finite(b.height) ? `, ${Math.round(b.height)} m high` : ''}`;
            const p = onto([at], size)[0];
            steps.push({
                kind: 'building',
                label,
                // (its id is the area's next when it is added: drawSteps)
                cmd: {
                    type: 'add',
                    list: 'things',
                    values: [
                        {
                            id: null,
                            kind: 'waypoint',
                            blueprint: '',
                            x: p.x,
                            y: p.y,
                            bearing: finite(b.turn) ? b.turn : 0,
                            label: note,
                            fields: { HasMapNote: true, MapNoteEnabled: true, MapNote: note },
                        },
                    ],
                },
            });
        });
    return steps;
}

/** What the kinds are called, one and several. */
const NOUNS = {
    lake: ['lake', 'lakes'],
    river: ['river stretch with water', 'river stretches with water'],
    dry: ['dry river bed', 'dry river beds'],
    pool: ['pool', 'pools'],
    waterfall: ['waterfall', 'waterfalls'],
    road: ['road', 'roads'],
    trees: ['tree patch', 'tree patches'],
    building: ['building pin', 'building pins'],
    boulders: ['set of boulders', 'sets of boulders'],
    boulder: ['boulder', 'boulders'],
};
const counted = (n, kind) => `${n} ${NOUNS[kind]?.[n === 1 ? 0 : 1] ?? kind}`;

/**
 * Draws `steps` (featureSteps) one edit each through `run(cmd)`, which applies an edit and answers `{ ok, error }` (it may be
 * async), in order. `area()` gives the area as it is (a building's waypoint takes its next thing id). `progress(k, n, step)`
 * is told before each. Answers `{ drawn: { kind: n }, refused: [{ label, why }] }`; a step that can't be drawn is refused.
 */
export async function drawSteps(steps, run, area, progress = () => {}) {
    const drawn = {},
        refused = [];
    for (const [k, s] of steps.entries()) {
        progress(k, steps.length, s);
        if (s.skip) {
            refused.push({ kind: s.kind, label: s.label, why: s.skip });
            continue;
        }
        let cmd = s.cmd;
        if (cmd.type === 'add' && cmd.list === 'objects') {
            // (ids from the area's next, each set on the ground where it stands, sunk a little)
            const a = area();
            cmd = {
                ...cmd,
                values: cmd.values.map(({ sink, ...v }, i) => ({
                    ...v,
                    id: a.nextObjectId + i,
                    z: round(a.groundAt(v.x, v.y) - (sink ?? 0)),
                })),
            };
        }
        if (cmd.type === 'add' && cmd.list === 'things') {
            const a = area();
            const tag = `WP_${a.name}_house${a.nextThingId}`.slice(0, 32);
            cmd = { ...cmd, values: cmd.values.map((v, i) => ({ ...v, id: a.nextThingId + i, tag })) };
        }
        let r;
        try {
            r = await run(cmd);
        } catch (err) {
            r = { ok: false, error: err.message };
        }
        if (r.ok) drawn[s.kind] = (drawn[s.kind] ?? 0) + 1;
        else refused.push({ kind: s.kind, label: s.label, why: r.error || 'refused' });
    }
    return { drawn, refused };
}

/** What drawSteps did, in plain words for the status line or an AI; `why` false leaves out the reasons (listed apart). */
export function reportText({ drawn, refused }, { why = true } = {}) {
    const order = Object.keys(NOUNS);
    const made = order.filter(k => drawn[k]).map(k => counted(drawn[k], k));
    const parts = [made.length ? `Drew ${made.join(', ')}.` : 'Drew no features.'];
    if (refused.length) {
        const by = {};
        for (const r of refused) by[r.kind] = (by[r.kind] ?? 0) + 1;
        parts.push(
            `Not drawn: ${order
                .filter(k => by[k])
                .map(k => counted(by[k], k))
                .join(', ')}${
                why
                    ? ` (${refused
                          .slice(0, 3)
                          .map(r => `${r.label}: ${r.why}`)
                          .join('; ')}${refused.length > 3 ? '; …' : ''})`
                    : ''
            }.`,
        );
    }
    parts.push('Each is one undo step (Ctrl+Z).');
    return parts.join(' ');
}

/** Bytes of a `data:` URL (the route's pictures), or null when it isn't one in base64. */
export function dataUrlBytes(url) {
    const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,(.*)$/i.exec(url ?? '');
    if (!m) return null;
    const bin = atob(m[2]);
    const out = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
    return { mime: m[1], bytes: out };
}

/** Where a reference picture lies: a map (`look` false) over the whole area, a look to match over it as large as fits. */
export function referenceValue(size, name, look, aspect = 1) {
    let w = size.x,
        h = w / aspect;
    if (h > size.y) {
        h = size.y;
        w = h * aspect;
    }
    return {
        x: size.x / 2,
        y: size.y / 2,
        w,
        h,
        angle: 0,
        opacity: 0.6,
        shown: true,
        name: String(name ?? 'model').slice(0, 120),
        ...(look && { look: true }),
    };
}
