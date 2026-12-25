// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as dm from './dmath.js';
import { SPACING } from './area.js';
import { WATTLE_SPLINE } from './wattle-spline-fit.js';
import { paintRadius, visitPaintSamples } from './tools.js';
import { appendPaintRun, validRunBlend } from './paint-ownership.js';

export const MAX_ANCHORS = 48;
export const MAX_FILL_ANCHORS = 128;
/** Shared generated-shape metadata. Freeform and open roads are not presets. */
export const SHAPE_PRESETS = Object.freeze(
    [
        { id: 'rectangle', label: 'Rectangle', minNodes: 4, defaultNodes: 4 },
        { id: 'ellipse', label: 'Ellipse', minNodes: 3, defaultNodes: 4 },
        { id: 'square', label: 'Square', minNodes: 4, defaultNodes: 4 },
        { id: 'circle', label: 'Circle', minNodes: 4, defaultNodes: 4 },
        { id: 'squircle', label: 'Squircle', minNodes: 4, defaultNodes: 4 },
        { id: 'triangle', label: 'Triangle', minNodes: 3, defaultNodes: 3 },
        { id: 'pentagon', label: 'Pentagon', minNodes: 5, defaultNodes: 5 },
        { id: 'hexagon', label: 'Hexagon', minNodes: 6, defaultNodes: 6 },
        { id: 'octagon', label: 'Octagon', minNodes: 8, defaultNodes: 8 },
    ].map(p => Object.freeze(p)),
);

export const ANGULAR_CURVE = Object.freeze({ id: 'open-zigzag', label: 'Angular curve', minNodes: 2, defaultNodes: 2 });
export const OPEN_RECTANGLE = Object.freeze({ id: 'open-rectangle', label: 'Open rectangle', minNodes: 4, defaultNodes: 4 });

export function isOpenBarrierShape(value) {
    return value === 'open-rectangle' || value === 'open-polyline' || value === ANGULAR_CURVE.id || value === WATTLE_SPLINE;
}

export function angularFenceRun(first, last, turn, legLength, legLimit, lead) {
    if (!Number.isFinite(turn) || turn < 5 || turn > 120) throw new Error('Set a minimum turn of 5°–120°.');
    const dx = last.x - first.x, dy = last.y - first.y, distance = dm.hypot(dx, dy);
    if (distance < SPACING) throw new Error('Choose an endpoint at least one ground sample away.');
    const heading = dm.atan2(dy, dx), halfTurn = turn * Math.PI / 360;
    if (lead !== undefined && !legLength) {
        if (!Number.isFinite(lead) || lead < SPACING)
            throw new Error('Lead-in length must be at least one ground sample.');
        const leadAdvance = lead * dm.cos(halfTurn);
        const remaining = distance - 2 * leadAdvance;
        if (remaining < -1e-7) throw new Error('The lead-in does not fit between these endpoints. Use a shorter lead-in.');
        const pairs = remaining <= 1e-7 ? 0 : Math.min(Math.floor(legLimit / 2) - 1, Math.max(1, Math.round(remaining / 4)));
        const advances = [leadAdvance, leadAdvance, ...Array(2 * pairs).fill(pairs ? remaining / (2 * pairs) : 0)];
        let along = 0;
        return [
            { ...first, incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 } },
            ...advances.map((step, i) => {
                along += step;
                const across = i % 2 ? 0 : step * dm.tan(halfTurn);
                return {
                    x: first.x + along * dm.cos(heading) - across * dm.sin(heading),
                    y: first.y + along * dm.sin(heading) + across * dm.cos(heading),
                    incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 },
                };
            }),
        ];
    }
    const step = legLength ? legLength * dm.cos(halfTurn) : 2;
    const pairs = Math.min(Math.floor(legLimit / 2), Math.max(2, Math.round(distance / (2 * step))));
    const legs = pairs * 2, advance = legLength ? step : distance / legs;
    const offset = advance * dm.tan(halfTurn);
    return Array.from({ length: legs + 1 }, (_, i) => {
        const along = i * advance, across = i % 2 ? offset : 0;
        return {
            x: first.x + along * dm.cos(heading) - across * dm.sin(heading),
            y: first.y + along * dm.sin(heading) + across * dm.cos(heading),
            incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 },
        };
    });
}

export function angularFenceTurn(anchors) {
    if (anchors.length < 3) return 45;
    const [a, b, c] = anchors;
    const change = dm.atan2(c.y - b.y, c.x - b.x) - dm.atan2(b.y - a.y, b.x - a.x);
    return Math.round(Math.abs(dm.atan2(dm.sin(change), dm.cos(change))) * 180 / Math.PI);
}

export function validatedCurvePreset(value, closed) {
    if (value === undefined) return undefined;
    if (!closed && (isOpenBarrierShape(value) || value === 'circle-arc')) return value;
    if (!closed || (value !== 'freeform' && !SHAPE_PRESETS.some(p => p.id === value)))
        throw new Error('Invalid closed shape preset');
    return value;
}

export function savedCurveShape(record) {
    const closed = !!(record.closed || record.fill);
    if (record.shapePreset) return validatedCurvePreset(record.shapePreset, closed);
    if (!closed) return 'road';
    // Dry-stone's original closed fitter was Catmull–Rom, including saves
    // with circle-like handles. Only an explicit new circle preset opts in
    // to the exact circular guide used by preview and native export.
    if (record.profile?.dryStone) return 'freeform';
    // Older saves lost their template. Recognize an intact legacy circle from
    // its anchors and handles so we never lock an already-deformed outline.
    const { anchors } = record;
    if (anchors.length < 4) return 'freeform';
    const xs = anchors.map(p => p.x), ys = anchors.map(p => p.y);
    const first = { x: Math.min(...xs), y: Math.min(...ys) };
    const second = { x: Math.max(...xs), y: Math.max(...ys) };
    if (Math.min(second.x - first.x, second.y - first.y) < SPACING) return 'freeform';
    const expected = generateShape('circle', first, second, anchors.length);
    const near = (a, b) => !!a && dm.hypot(a.x - b.x, a.y - b.y) < 1e-6;
    return anchors.every((p, i) => near(p, expected[i]) &&
        near(p.incoming, expected[i].incoming) && near(p.outgoing, expected[i].outgoing)) ? 'circle' : 'freeform';
}

/** Validate the exact number of starting anchors before placing a generated shape. */
export function startingNodeCount(kind, value) {
    const preset = kind === OPEN_RECTANGLE.id ? OPEN_RECTANGLE : SHAPE_PRESETS.find(p => p.id === kind);
    if (!preset) throw new Error('Only generated shapes have a starting node count');
    const min = preset.minNodes;
    const count = Number(value);
    if (kind === OPEN_RECTANGLE.id && count !== OPEN_RECTANGLE.defaultNodes)
        throw new Error('An open rectangle uses four corners');
    if ((typeof value !== 'number' && typeof value !== 'string') || !Number.isInteger(count) || count < min || count > MAX_FILL_ANCHORS)
        throw new Error(`Enter a whole number of starting nodes (${min}–${MAX_FILL_ANCHORS})`);
    return count;
}

// Every polygon corner survives. Extra nodes divide the longest current
// interval first, with the same deterministic tie order as the rectangle.
function polygonAnchors(corners, lengths, n) {
    const sides = corners.length;
    const parts = Array(sides).fill(1);
    for (let j = sides; j < n; j++) {
        let edge = 0;
        for (let i = 1; i < sides; i++) if (lengths[i] / parts[i] > lengths[edge] / parts[edge]) edge = i;
        parts[edge]++;
    }
    return corners.flatMap(([x, y], i) => {
        const [nx, ny] = corners[(i + 1) % sides];
        return Array.from({ length: parts[i] }, (_, j) => ({
            x: x + ((nx - x) * j) / parts[i],
            y: y + ((ny - y) * j) / parts[i],
            incoming: { x: 0, y: 0 },
            outgoing: { x: 0, y: 0 },
        }));
    });
}

// Keep the four cardinal extrema even when the requested count is not a
// multiple of four. Unequal adjacent arc lengths need separate handle lengths.
const quadrantParts = n => Array.from({ length: 4 }, (_, i) => Math.floor(n / 4) + (i < n % 4 ? 1 : 0));

function circleAnchors(cx, cy, r, n) {
    const parts = quadrantParts(n);
    const quarter = Math.PI / 2;
    return parts.flatMap((count, q) =>
        Array.from({ length: count }, (_, j) => {
            const step = quarter / count;
            const angle = q * quarter + j * step;
            const sin = dm.sin(angle),
                cos = dm.cos(angle);
            const incoming = (4 / 3) * dm.tan((j === 0 ? quarter / parts[(q + 3) % 4] : step) / 4) * r;
            const outgoing = (4 / 3) * dm.tan(step / 4) * r;
            return {
                x: cx + r * sin,
                y: cy - r * cos,
                incoming: { x: -incoming * cos, y: -incoming * sin },
                outgoing: { x: outgoing * cos, y: outgoing * sin },
            };
        }),
    );
}

// Four tangent-matched cubic arcs with longer handles than a circle
// (0.9 r rather than 0.5523 r) form a smooth, convex rounded square.
// Subdivision preserves the exact outline, including its fourfold symmetry.
function squircleAnchors(cx, cy, r, n) {
    const h = 0.9 * r;
    let anchors = [
        { x: cx, y: cy - r, incoming: { x: -h, y: 0 }, outgoing: { x: h, y: 0 } },
        { x: cx + r, y: cy, incoming: { x: 0, y: -h }, outgoing: { x: 0, y: h } },
        { x: cx, y: cy + r, incoming: { x: h, y: 0 }, outgoing: { x: -h, y: 0 } },
        { x: cx - r, y: cy, incoming: { x: 0, y: h }, outgoing: { x: 0, y: -h } },
    ];
    const parts = quadrantParts(n);
    // Work backwards so the original quadrant indices remain valid.
    for (let q = 3; q >= 0; q--) {
        for (let j = parts[q] - 1; j >= 1; j--) anchors = insertAnchor(anchors, q, j / (j + 1), true);
    }
    return anchors;
}

/** Generate a closed editable outline from opposite bounding corners, in area metres. */
export function generateShape(kind, first, second, count) {
    const n = startingNodeCount(kind, count);
    let x0 = Math.min(first?.x, second?.x),
        x1 = Math.max(first?.x, second?.x),
        y0 = Math.min(first?.y, second?.y),
        y1 = Math.max(first?.y, second?.y);
    const width = x1 - x0,
        height = y1 - y0;
    if (
        ![first?.x, first?.y, second?.x, second?.y, width * n, height * n, x0 + x1, y0 + y1].every(Number.isFinite) ||
        width < SPACING ||
        height < SPACING
    )
        throw new Error('Choose an opposite corner at least one ground sample away in both directions.');
    if (kind === 'square' || kind === 'circle' || kind === 'squircle') {
        // Centre the largest axis-aligned square in the drag box.
        const side = Math.min(width, height);
        x0 += (width - side) / 2;
        y0 += (height - side) / 2;
        x1 = x0 + side;
        y1 = y0 + side;
        const r = side / 2;
        if (kind === 'circle') return circleAnchors(x0 + r, y0 + r, r, n);
        if (kind === 'squircle') return squircleAnchors(x0 + r, y0 + r, r, n);
    }
    if (kind === 'ellipse') {
        const cx = (x0 + x1) / 2,
            cy = (y0 + y1) / 2,
            rx = (x1 - x0) / 2,
            ry = (y1 - y0) / 2,
            step = (2 * Math.PI) / n,
            k = (4 / 3) * dm.tan(step / 4);
        // Tangent-matched cubic arcs. For N >= 3 the unit-circle radial error
        // is under 0.002; affine scaling bounds ellipse error by 0.002
        // times its larger radius. Subsequent de Casteljau edits are exact.
        return Array.from({ length: n }, (_, i) => {
            const angle = i * step;
            const sin = dm.sin(angle),
                cos = dm.cos(angle);
            const hx = k * rx * cos,
                hy = k * ry * sin;
            return { x: cx + rx * sin, y: cy - ry * cos, incoming: { x: -hx, y: -hy }, outgoing: { x: hx, y: hy } };
        });
    }
    if (kind === OPEN_RECTANGLE.id)
        return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({
            x, y, incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 },
        }));
    if (kind === 'rectangle' || kind === 'square') {
        const corners = [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
        ];
        return polygonAnchors(corners, [x1 - x0, y1 - y0, x1 - x0, y1 - y0], n);
    }
    // Regular polygons start at the minimum-y vertex. Scale uniformly by
    // their actual vertex extents, then centre the fitted outline in the box.
    const sides = SHAPE_PRESETS.find(p => p.id === kind).minNodes;
    const vertices = Array.from({ length: sides }, (_, i) => {
        const angle = (2 * Math.PI * i) / sides;
        return [dm.sin(angle), -dm.cos(angle)];
    });
    const minX = Math.min(...vertices.map(p => p[0])),
        minY = Math.min(...vertices.map(p => p[1])),
        spanX = Math.max(...vertices.map(p => p[0])) - minX,
        spanY = Math.max(...vertices.map(p => p[1])) - minY;
    const scale = Math.min(width / spanX, height / spanY);
    const left = x0 + (width - spanX * scale) / 2,
        bottom = y0 + (height - spanY * scale) / 2;
    const corners = vertices.map(([x, y]) => [
        Math.max(x0, Math.min(x1, left + (x - minX) * scale)),
        Math.max(y0, Math.min(y1, bottom + (y - minY) * scale)),
    ]);
    // All sides are equal by construction; use the same length for tie order.
    return polygonAnchors(corners, Array(sides).fill(1), n);
}

// Editing runs on every peer. Keep control points independent of the renderer.
const distance = (a, b) => dm.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const clamp = (v, max) => Math.max(0, Math.min(max, v));

// Automatic handles follow the centripetal Catmull–Rom tangent at each anchor.
// Manually positioned handles are offsets, so moving an anchor carries its handles.
export function handles(anchors, i, closed = false) {
    const p = anchors[i],
        prev = anchors[closed ? (i + anchors.length - 1) % anchors.length : Math.max(0, i - 1)],
        next = anchors[closed ? (i + 1) % anchors.length : Math.min(i + 1, anchors.length - 1)];
    const a = Math.sqrt(distance(prev, p)), b = Math.sqrt(distance(next, p));
    const left = a ? (b ? b / (a * (a + b)) : 1 / a) : 0;
    const right = b ? (a ? a / (b * (a + b)) : 1 / b) : 0;
    const tangent = k => (p[k] - prev[k]) * left + (next[k] - p[k]) * right;
    function offset(name, scale) {
        const delta = p[name] ?? { x: tangent('x') * scale, y: tangent('y') * scale };
        return { x: p.x + delta.x, y: p.y + delta.y };
    }
    return { incoming: offset('incoming', -a / 3), outgoing: offset('outgoing', b / 3) };
}

/** Add a straight leg while preserving the existing curve at its old endpoint. */
export function extendOpenCurve(anchors, index, point) {
    const first = index === 0;
    if (anchors.length < 2 || (!first && index !== anchors.length - 1))
        throw new Error('Choose a fence endpoint.');
    const endpoint = anchors[index], control = handles(anchors, index);
    const retained = first ? 'outgoing' : 'incoming';
    const replaced = first ? 'incoming' : 'outgoing';
    const zero = { x: 0, y: 0 };
    const next = [...anchors];
    next[index] = { ...endpoint,
        [retained]: { x: control[retained].x - endpoint.x, y: control[retained].y - endpoint.y },
        [replaced]: zero,
    };
    const node = { x: point.x, y: point.y, incoming: zero, outgoing: zero };
    if (first) next.unshift(node);
    else next.push(node);
    return next;
}

function segment(anchors, i, closed = false) {
    const next = (i + 1) % anchors.length;
    return {
        v0: anchors[i],
        v1: handles(anchors, i, closed).outgoing,
        v2: handles(anchors, next, closed).incoming,
        v3: anchors[next],
    };
}

function evaluate({ v0, v1, v2, v3 }, t) {
    const u = 1 - t;
    const axis = k => u * u * u * v0[k] + 3 * u * u * t * v1[k] + 3 * u * t * t * v2[k] + t * t * t * v3[k];
    return { x: axis('x'), y: axis('y') };
}

/** Evaluate a cubic segment at its exact parameter, including the closing edge. */
export function curvePoint(anchors, i, t, closed = false) {
    return evaluate(segment(anchors, i, closed), t);
}

export function sampleCurve(anchors, spacing, area, closed = false) {
    if (!anchors.length) return [];
    const points = [{ x: anchors[0].x, y: anchors[0].y, segment: 0, t: 0 }];
    for (let i = 0; i < anchors.length - (closed ? 0 : 1); i++) {
        const c = segment(anchors, i, closed);
        // A cubic's derivative is a blend of three times its control-polygon edges.
        const longest = Math.max(distance(c.v0, c.v1), distance(c.v1, c.v2), distance(c.v2, c.v3));
        const steps = Math.max(1, Math.ceil((3 * longest) / spacing));
        if (points.length + steps > 16384) throw new Error('Curve too long. Use a shorter section.');
        for (let j = 1; j <= steps; j++) {
            const p = evaluate(c, j / steps);
            points.push({ x: closed ? p.x : clamp(p.x, area.sizeX), y: closed ? p.y : clamp(p.y, area.sizeY), segment: i, t: j / steps });
        }
    }
    return points;
}

const offset = (p, origin) => ({ x: p.x - origin.x, y: p.y - origin.y });

// de Casteljau subdivision inserts an anchor without moving the existing path.
export function insertAnchor(anchors, i, t, closed = false) {
    const c = segment(anchors, i, closed);
    const fixed = anchors.map((p, k) => {
        const h = handles(anchors, k, closed);
        return { x: p.x, y: p.y, incoming: offset(h.incoming, p), outgoing: offset(h.outgoing, p) };
    });
    const a = lerp(c.v0, c.v1, t),
        b = lerp(c.v1, c.v2, t),
        d = lerp(c.v2, c.v3, t);
    const left = lerp(a, b, t),
        right = lerp(b, d, t),
        p = lerp(left, right, t);
    fixed[i].outgoing = offset(a, c.v0);
    fixed[(i + 1) % fixed.length].incoming = offset(d, c.v3);
    fixed.splice(i + 1, 0, { x: p.x, y: p.y, incoming: offset(left, p), outgoing: offset(right, p) });
    return fixed;
}

const identifier = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const between = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
export function validateAnchors(a, anchors, closed = false) {
    const min = closed ? 3 : 2,
        max = closed ? MAX_FILL_ANCHORS : MAX_ANCHORS;
    if (!Array.isArray(anchors) || anchors.length < min || anchors.length > max)
        throw new Error(`A ${closed ? 'closed shape' : 'curve'} needs ${min}–${max} anchors`);
    return anchors.map(p => {
        if (!between(p?.x, 0, a.sizeX) || !between(p?.y, 0, a.sizeY)) throw new Error('Curve anchor outside the area');
        const out = { x: p.x, y: p.y };
        for (const key of ['incoming', 'outgoing']) {
            const h = p[key];
            if (h == null) continue;
            if (!between(h.x, -a.sizeX, a.sizeX) || !between(h.y, -a.sizeY, a.sizeY)) throw new Error('Curve handle outside its range');
            out[key] = { x: h.x, y: h.y };
        }
        return out;
    });
}

// Flatten each closed cubic to a deterministic polygon. Bound the deviation
// from its chord and the control polygon's excess length (including backtracking).
// This polygon is also used for the on-map preview and the authoritative fill.
export function filledOutline(a, anchors) {
    anchors = validateAnchors(a, anchors, true);
    const eps = 1e-7,
        tolerance = SPACING / 64,
        points = [{ ...anchors[0], segment: 0, t: 0 }];
    function flatten(p, q, r, s, index, t0, t1, depth) {
        const chord = distance(p, s);
        const excess = distance(p, q) + distance(q, r) + distance(r, s) - chord;
        const deviation =
            chord < eps
                ? Math.max(distance(p, q), distance(p, r))
                : Math.max(
                      Math.abs((s.x - p.x) * (q.y - p.y) - (s.y - p.y) * (q.x - p.x)),
                      Math.abs((s.x - p.x) * (r.y - p.y) - (s.y - p.y) * (r.x - p.x)),
                  ) / chord;
        if (depth >= 2 && deviation <= tolerance && excess <= tolerance) {
            if (points.length >= 4097) throw new Error('Filled shape outline too complex (4096 segments)');
            points.push({ x: s.x, y: s.y, segment: index, t: t1 });
            return;
        }
        if (depth >= 16) throw new Error('Filled shape outline too complex');
        const pq = lerp(p, q, 0.5),
            qr = lerp(q, r, 0.5),
            rs = lerp(r, s, 0.5);
        const left = lerp(pq, qr, 0.5),
            right = lerp(qr, rs, 0.5),
            mid = lerp(left, right, 0.5);
        const t = (t0 + t1) / 2;
        flatten(p, pq, left, mid, index, t0, t, depth + 1);
        flatten(mid, right, rs, s, index, t, t1, depth + 1);
    }
    for (let i = 0; i < anchors.length; i++) {
        const c = segment(anchors, i, true);
        if (distance(c.v0, c.v3) < eps) throw new Error('Filled shape has duplicate neighbouring anchors');
        flatten(c.v0, c.v1, c.v2, c.v3, i, 0, 1, 0);
    }
    const n = points.length - 1;
    const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const within = (p, q, r) =>
        r.x >= Math.min(p.x, q.x) - eps &&
        r.x <= Math.max(p.x, q.x) + eps &&
        r.y >= Math.min(p.y, q.y) - eps &&
        r.y <= Math.max(p.y, q.y) + eps;
    const on = (p, q, r) => Math.abs(cross(p, q, r)) <= eps && within(p, q, r);
    let twiceArea = 0;
    for (let i = 0; i < n; i++) {
        const p = points[i],
            q = points[i + 1],
            prev = points[(i + n - 1) % n];
        if (p.x < -eps || p.y < -eps || p.x > a.sizeX + eps || p.y > a.sizeY + eps)
            throw new Error('Filled shape outline outside the area');
        if (dm.hypot(q.x - p.x, q.y - p.y) < eps || on(p, q, prev) || on(prev, p, q))
            throw new Error('Filled shape has a degenerate or overlapping edge');
        twiceArea += p.x * q.y - q.x * p.y;
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue;
            const r = points[j],
                s = points[j + 1];
            if (
                Math.max(p.x, q.x) < Math.min(r.x, s.x) - eps ||
                Math.max(r.x, s.x) < Math.min(p.x, q.x) - eps ||
                Math.max(p.y, q.y) < Math.min(r.y, s.y) - eps ||
                Math.max(r.y, s.y) < Math.min(p.y, q.y) - eps
            )
                continue;
            if (
                on(p, q, r) ||
                on(p, q, s) ||
                on(r, s, p) ||
                on(r, s, q) ||
                (cross(p, q, r) * cross(p, q, s) < 0 && cross(r, s, p) * cross(r, s, q) < 0)
            )
                throw new Error('Filled shape outline intersects itself');
        }
    }
    if (Math.abs(twiceArea) < dm.sq(SPACING)) throw new Error('Filled shape has too little interior');
    return points;
}

// Scanline parity on the ground lattice, including the boundary. Object
// footprints are deliberately irrelevant; this changes material samples only.
export function filledSamples(a, anchors, outline = filledOutline(a, anchors)) {
    const covered = new Set(),
        eps = 1e-7;
    const ymin = Math.min(...outline.map(p => p.y)),
        ymax = Math.max(...outline.map(p => p.y));
    for (let j = Math.max(0, Math.ceil((ymin - eps) / SPACING)); j <= Math.min(a.ny - 1, Math.floor((ymax + eps) / SPACING)); j++) {
        const y = j * SPACING,
            crossings = [];
        const span = (lo, hi) => {
            for (let i = Math.max(0, Math.ceil((lo - eps) / SPACING)); i <= Math.min(a.nx - 1, Math.floor((hi + eps) / SPACING)); i++) {
                covered.add(j * a.nx + i);
                // The area grid itself bounds the filled footprint (at most 513 × 513 samples).
            }
        };
        for (let k = 1; k < outline.length; k++) {
            const p = outline[k - 1],
                q = outline[k];
            if (Math.abs(p.y - q.y) < eps) {
                if (Math.abs(y - p.y) < eps) span(Math.min(p.x, q.x), Math.max(p.x, q.x));
                continue;
            }
            if (y >= Math.min(p.y, q.y) - eps && y <= Math.max(p.y, q.y) + eps) {
                const x = p.x + ((y - p.y) * (q.x - p.x)) / (q.y - p.y);
                span(x, x);
                if (p.y > y !== q.y > y) crossings.push(x);
            }
        }
        crossings.sort((x, y) => x - y);
        for (let i = 0; i + 1 < crossings.length; i += 2) span(crossings[i], crossings[i + 1]);
    }
    if (!covered.size) throw new Error('Filled shape contains no ground samples');
    return covered;
}

/** The exact road footprint used by both the local preview and the host. */
export function roadSamples(a, anchors, radius, strength, closed = false) {
    if (closed) filledOutline(a, anchors);
    const covered = new Set();
    const core = paintRadius(radius, strength);
    const points = sampleCurve(anchors, Math.min(2.5, core), a, closed);
    if (points.length * dm.sq((2 * core) / SPACING + 3) > 4000000) throw new Error('Curve too large. Use a shorter or narrower section.');
    for (const p of points) visitPaintSamples(a, p.x, p.y, core, k => covered.add(k));
    if (covered.size > 100000) throw new Error('Curve covers too much ground. Use a shorter section.');
    return covered;
}

// One compact shared brush command produces one global undo step. All work and
// validation finish before touching the host's palette, material grid or records.
export function prepareCurve(a, c, textureIndex) {
    const { id, base, version, action } = c.curve;
    const deleting = action === 'delete',
        repainting = action === 'repaint';
    if (action !== undefined && !deleting && !repainting) throw new Error('Invalid curve action');
    if (!identifier(id) || !identifier(version) || version === base) throw new Error('Invalid curve identity');
    const matches = a.paintCurves.filter(s => s.id === id);
    if (matches.length > 1) throw new Error('Ambiguous saved curve identity');
    const old = matches[0];
    if ((old?.version ?? null) !== base || ((deleting || repainting) && (!old || !identifier(base))))
        throw new Error('This curve changed. Reopen it to edit the current version.');
    if (!old && a.paintCurves.length >= 128) throw new Error('This area already has 128 editable curves');
    if (c.curve.fill !== undefined && c.curve.fill !== true) throw new Error('Invalid curve fill mode');
    if ((deleting || repainting) && c.curve.fill !== undefined) throw new Error('Unexpected fill mode for saved footprint action');
    if (c.curve.closed !== undefined && c.curve.closed !== true) throw new Error('Invalid curve closure');
    if ((deleting || repainting) && c.curve.closed !== undefined) throw new Error('Unexpected closure for saved footprint action');
    const fill = c.curve.fill === true,
        closed = fill || c.curve.closed === true;
    const radius = fill ? 1 : c.radius,
        strength = fill ? 1 : c.strength;
    if (old && !deleting && !repainting && (!!old.fill !== fill || !!(old.fill || old.closed) !== closed))
        throw new Error('Cannot change a saved curve between open road, closed outline and filled shape');
    // A footprint-only action deliberately does not send the shape again.
    const shapePreset = validatedCurvePreset(
        c.curve.shapePreset ?? old?.shapePreset,
        deleting || repainting ? !!(old.fill || old.closed) : closed,
    );
    const anchors = deleting || repainting ? [] : validateAnchors(a, c.curve.anchors, closed);
    if (
        !deleting &&
        !repainting &&
        old &&
        old.texture === c.texture &&
        old.radius === radius &&
        old.strength === strength &&
        (old.shapePreset === shapePreset || (old.shapePreset === undefined && shapePreset === savedCurveShape(old))) &&
        JSON.stringify(old.anchors) === JSON.stringify(anchors)
    )
        return Object.assign(() => {}, { noop: true });
    const covered =
        deleting || repainting ? new Set() : fill ? filledSamples(a, anchors) : roadSamples(a, anchors, radius, strength, closed);
    // Legacy paint curves must not claim native authoring-generation footprints.
    for (const curve of a.paintCurves) {
        if (!curve.generation || curve === old) continue;
        const crosses =
            (curve.generation.heights ?? []).some(([k]) => covered.has(k)) ||
            curve.runs.some(([start, count]) => {
                for (let k = start; k < start + count; k++) if (covered.has(k)) return true;
                return false;
            });
        if (crosses) throw new Error('Road crosses a generated feature; stop before the crossing.');
    }
    if (old && !Array.isArray(old.runs)) throw new Error('Invalid saved curve footprint');
    const affected = new Set(covered),
        previous = new Map(),
        oldIndex = a.palette.indexOf(old?.texture);
    let end = 0,
        length = 0;
    for (const [start, count, under, owned = oldIndex, underBlend = 0, ownedBlend = 0] of old?.runs ?? []) {
        length += count;
        if (
            !Number.isInteger(start) ||
            !Number.isInteger(count) ||
            !Number.isInteger(under) ||
            under < -1 ||
            under >= a.palette.length ||
            !Number.isInteger(owned) ||
            owned < 0 ||
            owned >= a.palette.length ||
            !validRunBlend(underBlend, a.palette.length) ||
            !validRunBlend(ownedBlend, a.palette.length) ||
            start < end ||
            count < 1 ||
            start + count > a.materials.length ||
            length > (old.fill ? a.materials.length : 100000)
        )
            throw new Error('Invalid saved curve footprint');
        end = start + count;
        for (let k = start; k < start + count; k++) {
            affected.add(k);
            previous.set(k, { under, owned, underBlend, ownedBlend });
        }
    }
    // Curve layers retain independent ownership at crossings. Ordinary brushes
    // still relinquish every touched curve via protectPaintCurves(). The latest
    // curve is on top; restoring an older footprint reveals a still-present road
    // or its clean underlay, never a captured baked road from a departed branch.
    const layers = new Map(),
        above = new Map();
    let afterSelected = false;
    for (const curve of a.paintCurves) {
        if (curve.id === id) {
            afterSelected = true;
            continue;
        }
        if (!Array.isArray(curve.runs)) throw new Error('Invalid saved curve footprint');
        let last = 0,
            total = 0;
        for (const [start, count, under, owned = a.palette.indexOf(curve.texture), underBlend = 0, ownedBlend = 0] of curve.runs) {
            total += count;
            if (
                !Number.isInteger(start) ||
                !Number.isInteger(count) ||
                start < last ||
                count < 1 ||
                start + count > a.materials.length ||
                total > (curve.fill ? a.materials.length : 100000) ||
                !Number.isInteger(under) ||
                under < -1 ||
                under >= a.palette.length ||
                !Number.isInteger(owned) ||
                owned < 0 ||
                owned >= a.palette.length ||
                !validRunBlend(underBlend, a.palette.length) ||
                !validRunBlend(ownedBlend, a.palette.length)
            )
                throw new Error('Invalid saved curve footprint');
            last = start + count;
            if (under < 0) continue;
            for (let k = start; k < last; k++) {
                if (!affected.has(k)) continue;
                const layer = { under, owned, underBlend, ownedBlend };
                layers.set(k, layer);
                if (repainting && afterSelected) above.set(k, layer);
            }
        }
    }
    const matchesPaint = (k, layer) => !!layer && a.materials[k] === layer.owned && a.blend[k] === layer.ownedBlend;
    const writePaint = (k, material, blend) => {
        a.materials[k] = material;
        a.blend[k] = blend;
    };
    if (repainting) {
        // The saved runs are the exact footprint, including adopted roads with
        // mixed materials and manual-paint holes. Do not sample a new footprint
        // or promote this curve above its crossing roads.
        if (!previous.size) throw new Error('This curve has no saved paint footprint');
        const runs = [],
            materials = [];
        for (const [k, layer] of previous) {
            const { under, owned, underBlend, ownedBlend } = layer;
            const current = a.materials[k],
                other = layers.get(k);
            if (!Number.isInteger(current) || current < 0 || current >= a.palette.length) throw new Error('Invalid current road material');
            // Preserve a clean underlay that is still owned. A relinquished
            // sample takes its current manual paint as the new underlay, unless
            // it is already covered by a surviving curve (use its clean ground).
            const clean =
                under >= 0 && (matchesPaint(k, layer) || matchesPaint(k, other))
                    ? { under, underBlend }
                    : matchesPaint(k, other)
                      ? other
                      : { under: current, underBlend: a.blend[k] };
            appendPaintRun(runs, k, clean.under, owned, clean.underBlend, ownedBlend, true);
            const top = above.get(k) ?? layer;
            materials.push([k, top.owned, top.ownedBlend]);
        }
        return () => {
            for (const [k, owned, blend] of materials) writePaint(k, owned, blend);
            a.paintCurves = a.paintCurves.map(curve => (curve === old ? { ...old, version, runs } : curve));
        };
    }
    for (const [k, layer] of previous)
        previous.set(k, matchesPaint(k, layer) || matchesPaint(k, layers.get(k)) ? layer : { under: -1, underBlend: 0 });
    const runs = [],
        writable = new Set(),
        newIndex = a.palette.includes(c.texture) ? a.palette.indexOf(c.texture) : a.palette.length;
    for (const k of Array.from(covered).sort((x, y) => x - y)) {
        const other = layers.get(k);
        const clean = previous.get(k) ?? (matchesPaint(k, other) ? other : { under: a.materials[k], underBlend: a.blend[k] });
        appendPaintRun(runs, k, clean.under, newIndex, clean.underBlend);
        if (clean.under >= 0) writable.add(k);
    }
    return () => {
        // Deletion is a move to an empty footprint, with no new palette entry.
        const index = deleting ? null : textureIndex();
        for (const [k, { under, underBlend }] of previous) {
            if (covered.has(k) || under < 0) continue;
            const other = layers.get(k);
            writePaint(k, other?.owned ?? under, other?.ownedBlend ?? underBlend);
        }
        if (deleting) {
            a.paintCurves = a.paintCurves.filter(s => s.id !== id);
            return;
        }
        for (const k of writable) writePaint(k, index, 0);
        const updated = {
            id,
            version,
            ...(old?.name ? { name: old.name } : {}),
            anchors,
            ...(fill ? { fill: true } : closed ? { closed: true } : {}),
            ...(shapePreset ? { shapePreset } : {}),
            radius,
            strength,
            texture: c.texture,
            runs,
        };
        a.paintCurves = [...a.paintCurves.filter(s => s.id !== id), updated];
    };
}
