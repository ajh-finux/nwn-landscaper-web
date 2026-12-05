// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's sums, with no page and no 3D view: which outlines a box, circle or lasso takes, what "the same model" and "the
// same type" mean, and the one edit that moves, turns or removes a selection. The shape tests, the matching and the snapped,
// bounded move are ajh-finux's (Finux contributors), from his fork's select-objects.js, select-match.js and
// selection-precision.js; fitted to this editor's objects, things and imported originals, and to its edit commands.
//
// A selection member is named by an identity: `object:<id>` (Place and Scatter), `thing:<id>` (Things) or `original:<key>` (an
// imported area's own object).

/** The most a selection holds. */
export const SELECT_MAX = 1024;

const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** The convex hull of `points` ({ x, y }), anticlockwise on screen. */
export function hull(points) {
    const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y),
        half = [];
    for (const p of sorted) {
        while (half.length > 1 && cross(half.at(-2), half.at(-1), p) <= 0) half.pop();
        half.push(p);
    }
    const lower = half.slice();
    half.length = 0;
    for (const p of sorted.reverse()) {
        while (half.length > 1 && cross(half.at(-2), half.at(-1), p) <= 0) half.pop();
        half.push(p);
    }
    return lower.slice(0, -1).concat(half.slice(0, -1));
}

function onSegment(p, a, b) {
    return (
        Math.abs(cross(a, b, p)) < 1e-6 &&
        p.x >= Math.min(a.x, b.x) - 1e-6 &&
        p.x <= Math.max(a.x, b.x) + 1e-6 &&
        p.y >= Math.min(a.y, b.y) - 1e-6 &&
        p.y <= Math.max(a.y, b.y) + 1e-6
    );
}

/** Whether point `p` is inside `polygon` or on its edge. */
export function inside(p, polygon) {
    let yes = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i],
            b = polygon[j];
        if (onSegment(p, a, b)) return true;
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes;
    }
    return yes;
}

function intersects(a, b, c, d) {
    return (
        (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) ||
        onSegment(a, c, d) ||
        onSegment(b, c, d) ||
        onSegment(c, a, b) ||
        onSegment(d, a, b)
    );
}

/** Whether polygons `a` and `b` touch or overlap. */
export function overlaps(a, b) {
    if (!a.length || !b.length) return false;
    if (a.some(p => inside(p, b)) || b.some(p => inside(p, a))) return true;
    return a.some((p, i) => b.some((q, j) => intersects(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
}

/** Whether polygon `inner` lies wholly within `outer`. */
export function enclosed(inner, outer) {
    return (
        inner.length > 0 &&
        inner.every(p => inside(p, outer)) &&
        !inner.some((a, i) =>
            outer.some((c, j) => {
                const b = inner[(i + 1) % inner.length],
                    d = outer[(j + 1) % outer.length];
                return cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
            }),
        )
    );
}

/** The outline a drag through `points` makes in `shape`: a box between its ends, a circle round its start, or the lasso's path. */
export function marquee(shape, points) {
    const a = points[0],
        b = points.at(-1);
    if (shape === 'lasso') return points;
    if (shape === 'circle') {
        const r = Math.hypot(b.x - a.x, b.y - a.y);
        return Array.from({ length: 64 }, (_, i) => ({
            x: a.x + Math.cos((i * Math.PI) / 32) * r,
            y: a.y + Math.sin((i * Math.PI) / 32) * r,
        }));
    }
    return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
}

/**
 * The identities a drag (or a click) takes, from each candidate's screen outline (`outlines`: identity → points). A click (`points`
 * of one place) takes what is under it; a shape takes what it touches, or with `match` 'enclosed' only what lies wholly in it.
 */
export function hitsOf(outlines, shape, points, match = 'touching') {
    const start = points[0],
        end = points.at(-1),
        click = points.length < 3 && Math.hypot(end.x - start.x, end.y - start.y) < 3,
        boundary = marquee(shape, points);
    const out = [];
    for (const [id, ps] of outlines)
        if (click ? inside(end, ps) : match === 'enclosed' ? enclosed(ps, boundary) : overlaps(boundary, ps)) out.push(id);
    // A click takes one: the last drawn, nearest the top.
    return click ? out.slice(-1) : out;
}

/** The next selection after `hits` with `operation` ('replace', 'add' or 'subtract'), or null when it would hold too many. */
export function combine(selection, hits, operation) {
    const next = operation === 'replace' ? new Set() : new Set(selection);
    for (const id of hits) {
        if (operation === 'subtract') next.delete(id);
        else next.add(id);
    }
    return next.size > SELECT_MAX ? null : next;
}

// --- What there is to select ---------------------------------------------------------------------------------------------

/**
 * Everything in `area` the Select tool can take, each `{ identity, kind, x, y, bearing, model, type, record }`: the placed and
 * scattered objects, the things, and the imported originals still there (`ghosts`, ThingsTool.ghosts(): where the editor has
 * them now). `kind` is which list it is in; `type` what "the same type" compares.
 */
export function selectables(area, ghosts = []) {
    const out = [];
    for (const o of area.objects)
        out.push({
            identity: `object:${o.id}`,
            kind: 'object',
            x: o.x,
            y: o.y,
            bearing: o.bearing ?? 0,
            model: o.model,
            type: o.baked === false ? 'placeable' : 'scenery',
            record: o,
        });
    for (const t of area.things)
        out.push({
            identity: `thing:${t.id}`,
            kind: 'thing',
            x: t.x,
            y: t.y,
            bearing: t.bearing ?? 0,
            model: t.blueprint || t.resref || '',
            type: t.kind,
            record: t,
        });
    for (const g of ghosts)
        out.push({
            identity: `original:${g.key}`,
            kind: 'original',
            x: g.x,
            y: g.y,
            bearing: g.bearing ?? 0,
            model: g.resref || g.model || '',
            type: g.kind,
            record: g,
        });
    return out;
}

const identifier = v => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** What `criterion` ('model' or 'type') compares for selectable `s`, or null when it has none to compare. */
export function matchKey(s, criterion) {
    if (criterion === 'type') return identifier(s.type) || null;
    if (criterion !== 'model') return null;
    const m = identifier(s.model);
    // (an imported tile's scenery is named after its tile and place: no two are the same model)
    return m && !m.startsWith('@import:') ? m.replace(/\.mdl$/, '') : null;
}

/** The identities among `all` (selectables, those shown: `shown`) that match a member of `seeds` by `criterion`. */
export function matching(all, seeds, shown, criterion) {
    const keys = new Set(
        all
            .filter(s => seeds.has(s.identity) && shown.has(s.identity))
            .map(s => matchKey(s, criterion))
            .filter(Boolean),
    );
    return all.filter(s => shown.has(s.identity) && keys.has(matchKey(s, criterion))).map(s => s.identity);
}

/** Whether selection `after` (selectables) is `before` as it was: the same members, in the same order, where they were. By
 *  identity and place, not by record: the Things tool makes a moved original's record anew each time it is read. */
export function unchanged(before, after) {
    const place = s => JSON.stringify([s.identity, s.x, s.y, s.bearing, s.record.outline ?? null]);
    return after.length === before.length && after.every((s, k) => place(s) === place(before[k]));
}

// --- Moving and turning --------------------------------------------------------------------------------------------------

/** A step or grid spacing typed in the panel, in metres (0.1 to 100); throws a line saying so. */
export function precisionStep(value, label = 'Step') {
    const step = Number(value);
    if (!Number.isFinite(step) || step < 0.1 || step > 100) throw new Error(`${label} must be 0.1 to 100 m.`);
    return step;
}

const clean = n => Number(n.toPrecision(14));
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/** Where each of `members` (selectables) may stand: `[x0, x1, y0, y1]`. A baked object may stand on the band round the area
 *  (footing.js keepPlaced), anything else stays inside it. */
function reach(area, s) {
    const r = s.kind === 'object' && s.record.baked !== false ? (area.band?.offset ?? 0) : 0;
    return [-r, area.sizeX + r, -r, area.sizeY + r];
}

/** The points of member `s` that must stay in its reach: where it stands, and its outline's corners (a trigger's). */
function pointsOf(s) {
    const out = [[s.x, s.y]];
    for (const p of s.record.outline ?? []) out.push(p);
    return out;
}

/** `[x, y]` turned by `angle` (radians, anticlockwise) round `pivot`; exact for quarter turns. */
function turner(angle, pivot) {
    const quarter = angle / (Math.PI / 2),
        cardinal = Number.isInteger(quarter) ? ((quarter % 4) + 4) % 4 : -1,
        cos = cardinal < 0 ? Math.cos(angle) : [1, 0, -1, 0][cardinal],
        sin = cardinal < 0 ? Math.sin(angle) : [0, 1, 0, -1][cardinal];
    return ([x, y]) =>
        angle ? [pivot.x + cos * (x - pivot.x) - sin * (y - pivot.y), pivot.y + sin * (x - pivot.x) + cos * (y - pivot.y)] : [x, y];
}

/** The middle of `members`' places: what a selection turns round. */
export function pivotOf(members) {
    let x0 = Infinity,
        x1 = -Infinity,
        y0 = Infinity,
        y1 = -Infinity;
    for (const s of members) {
        x0 = Math.min(x0, s.x);
        x1 = Math.max(x1, s.x);
        y0 = Math.min(y0, s.y);
        y1 = Math.max(y1, s.y);
    }
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/**
 * The move `{ dx, dy }` (metres east and north) `members` take after turning by `angle` round `pivot`: kept to `axis`
 * ('free', 'east-west' or 'north-south'), with `snap` the first member put on a grid of `spacing` metres (the others keep their
 * places round it), and held back so every member stays where it may stand. Throws a line when the turn alone takes one out.
 */
export function boundedDelta(area, members, { dx, dy, angle = 0, pivot = null, axis = 'free', snap = false, spacing = 1 }) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('Enter a finite east and north offset.');
    if (!['free', 'east-west', 'north-south'].includes(axis)) throw new Error('Choose a movement axis.');
    if (!Number.isFinite(angle) || Math.abs(angle) > Math.PI * 2) throw new Error('Enter a turn of -360 to 360 degrees.');
    if (!members.length) return { dx: 0, dy: 0 };
    const grid = precisionStep(spacing, 'Grid spacing'),
        turn = turner(angle % (Math.PI * 2), pivot ?? pivotOf(members));
    const range = { x: [-Infinity, Infinity], y: [-Infinity, Infinity] };
    for (const s of members) {
        const [x0, x1, y0, y1] = reach(area, s);
        for (const p of pointsOf(s)) {
            const [x, y] = turn(p);
            range.x = [Math.max(range.x[0], x0 - x), Math.min(range.x[1], x1 - x)];
            range.y = [Math.max(range.y[0], y0 - y), Math.min(range.y[1], y1 - y)];
        }
    }
    if (range.x[0] > range.x[1] + 1e-9 || range.y[0] > range.y[1] + 1e-9)
        throw new Error('Turned that far, the selection would leave the area.');
    const ref = turn([members[0].x, members[0].y]);
    function bounded(value, [lo, hi], reference) {
        // (a turn may leave a member outside: the least move that brings it back)
        if (!snap || value === 0) return Math.max(lo, Math.min(hi, value)) || 0;
        const low = Math.ceil((reference + lo) / grid - 1e-10),
            high = Math.floor((reference + hi) / grid + 1e-10);
        if (low > high) return Math.max(lo, Math.min(hi, 0)) || 0;
        const index = Math.max(low, Math.min(high, Math.round((reference + value) / grid)));
        return clean(index * grid - reference) || 0;
    }
    return {
        dx: bounded(axis === 'north-south' ? 0 : dx, range.x, ref[0]),
        dy: bounded(axis === 'east-west' ? 0 : dy, range.y, ref[1]),
    };
}

/** Where a move takes each of `members`: identity → `{ x, y, bearing, to }` (`to(p)`: where it takes point `[x, y]`). */
export function destinations(members, { dx, dy, angle = 0, pivot = null }) {
    const turn = turner(angle % (Math.PI * 2), pivot ?? pivotOf(members)),
        to = p => {
            const [x, y] = turn(p);
            return [x + dx, y + dy];
        };
    return new Map(
        members.map(s => {
            const [x, y] = to([s.x, s.y]);
            return [
                s.identity,
                { x, y, bearing: angle ? Math.atan2(Math.sin(s.bearing + angle), Math.cos(s.bearing + angle)) : s.bearing, to },
            ];
        }),
    );
}

/**
 * The one edit (a `moveMany`, one undo step) that moves `members` (selectables) by `dx`, `dy` metres after turning them by
 * `angle` round `pivot`. Each turns by the angle too. `heightOf(s)`: an object's new height (its footing on the ground where it
 * goes, footing.js), or undefined to keep the one it has. An imported original is moved as the Things tool moves one: its new
 * place under `originals.moved`.
 */
export function moveCommand(area, members, move, heightOf = () => undefined) {
    const angle = move.angle ?? 0,
        where = destinations(members, move);
    const cmd = { type: 'moveMany', objects: [], things: [], originals: [] };
    for (const s of members) {
        const { x, y, bearing, to } = where.get(s.identity);
        if (s.kind === 'object') {
            const e = { id: s.record.id, x, y };
            if (angle) e.bearing = bearing;
            const z = heightOf(s);
            if (Number.isFinite(z)) e.z = z;
            cmd.objects.push(e);
            continue;
        }
        // (things keep a centimetre and a thousandth of a radian, as the Things tool writes them)
        const at = { x: round(x, 2), y: round(y, 2) };
        if (angle) at.bearing = round(bearing, 3);
        const outline = s.record.outline?.length ? s.record.outline.map(p => to(p).map(v => round(v, 2))) : null;
        if (s.kind === 'thing') cmd.things.push({ id: s.record.id, ...at, ...(outline && { outline }) });
        else {
            // (an original's outline only when it has its own, or turns: else ghosts() shifts the imported one with it)
            const own = !!area.originals.moved[s.record.key]?.outline || (angle && outline);
            cmd.originals.push({
                key: s.record.key,
                ...at,
                bearing: at.bearing ?? round(s.bearing, 3),
                ...(own && outline && { outline }),
            });
        }
    }
    return cmd;
}

/** The one edit (a `removeMany`, one undo step) that takes `members` (selectables) out of the area. */
export function removeCommand(members) {
    const cmd = { type: 'removeMany', objects: [], things: [], originals: [] };
    for (const s of members) {
        if (s.kind === 'object') cmd.objects.push(s.record.id);
        else if (s.kind === 'thing') cmd.things.push(s.record.id);
        else cmd.originals.push(s.record.key);
    }
    return cmd;
}
