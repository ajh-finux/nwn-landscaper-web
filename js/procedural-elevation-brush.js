// SPDX-License-Identifier: MIT

export const maxPoints = 1024;
export const maxStrokes = 128;
const EPS = 1e-7;

export function validStroke(s) {
    const inRange = (n, a, b) => Number.isFinite(n) && n >= a && n <= b;
    return !!s && inRange(s.diameter, 0.5, 2000) && inRange(s.fuzz, 0, 1)
        && inRange(Math.abs(s.delta), 0.1, 20)
        && typeof s.delta === 'number'
        && Array.isArray(s.points) && s.points.length > 0 && s.points.length <= maxPoints
        && s.points.every(p => Array.isArray(p) && p.length === 2 && p.every(v => inRange(v, -1e8, 1e8)));
}

function* segments(points) {
    for (let i = 0; i < Math.max(1, points.length - 1); i++)
        yield [points[i], points[i + 1] ?? points[i]];
}

export function distanceToSegment(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const squared = dx * dx + dy * dy;
    const t = squared ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / squared)) : 0;
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

export function brushWeight(distance, radius, fuzz) {
    if (distance > radius + EPS) return 0;
    if (!fuzz) return 1;
    const t = Math.max(0, Math.min(1, (radius - distance) / (radius * fuzz)));
    return t * t * (3 - 2 * t);
}

function hitsBox(a, b, loX, loY, hiX, hiY) {
    let start = 0, end = 1;
    for (const [i, lo, hi] of [[0, loX, hiX], [1, loY, hiY]]) {
        const d = b[i] - a[i];
        if (Math.abs(d) < EPS) {
            if (a[i] < lo || a[i] > hi) return false;
            continue;
        }
        const l = (lo - a[i]) / d, h = (hi - a[i]) / d;
        start = Math.max(start, Math.min(l, h));
        end = Math.min(end, Math.max(l, h));
        if (start > end) return false;
    }
    return true;
}

export function touches(stroke, b) {
    const r = stroke.diameter / 2;
    for (const [a, z] of segments(stroke.points))
        if (hitsBox(a, z, b.west - r, b.south - r, b.east + r, b.north + r)) return true;
    return false;
}

export function applyElevationStroke(grid, placement, stroke) {
    const radius = stroke.diameter / 2;
    const ox = grid.origin[0] + placement.x, oy = grid.origin[1] + placement.y;
    const w = grid.width, h = grid.height, step = grid.spacing;
    if (!touches(stroke, { west: ox, south: oy, east: ox + (w - 1) * step, north: oy + (h - 1) * step })) return grid;
    const weights = new Map();
    for (const [a, b] of segments(stroke.points)) {
        const l = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - radius - ox - EPS) / step));
        const r = Math.min(w - 1, Math.floor((Math.max(a[0], b[0]) + radius - ox + EPS) / step));
        const low = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - radius - oy - EPS) / step));
        const high = Math.min(h - 1, Math.floor((Math.max(a[1], b[1]) + radius - oy + EPS) / step));
        for (let row = low; row <= high; row++) for (let col = l; col <= r; col++) {
            const ix = row * w + col;
            const weight = brushWeight(distanceToSegment(ox + col * step, oy + row * step, a, b), radius, stroke.fuzz);
            if (weight > (weights.get(ix) ?? 0)) weights.set(ix, weight);
        }
    }
    if (!weights.size) return grid;
    const values = grid.values.slice();
    for (const [i, weight] of weights) values[i] += weight * stroke.delta;
    return { ...grid, values };
}

function bounds(e) {
    return { west: e.placement.x, east: e.placement.x + e.width,
        south: e.placement.y, north: e.placement.y + e.height };
}

export function qualifyElevationStroke(doc, stroke, seams) {
    if (!validStroke(stroke)) throw new Error('Invalid stroke, or too many points in one stroke.');
    const affected = new Set();
    const areas = new Map(doc.areas.map(a => [a.id, a.elevation]));
    const entries = new Map(doc.region.areaIndex.map(e => [e.areaId, e]));
    for (const e of entries.values()) {
        if (!touches(stroke, bounds(e))) continue;
        const grid = areas.get(e.areaId);
        if (!grid || e.placement.z === null)
            throw new Error('Brush touches an area without qualified elevation: ' + e.name);
        if (applyElevationStroke(grid, e.placement, stroke) !== grid) affected.add(e.areaId);
    }
    for (const row of seams) {
        const [a, b] = row.areas.map(id => entries.get(id));
        if (!(affected.has(a.areaId) || affected.has(b.areaId))) continue;
        const A = bounds(a), B = bounds(b);
        const vertical = Math.abs(A.east - B.west) < EPS || Math.abs(B.east - A.west) < EPS;
        const x = Math.max(A.west, B.west), y = Math.max(A.south, B.south);
        const edge = vertical
            ? { west: x, east: x, south: y, north: Math.min(A.north, B.north) }
            : { west: x, east: Math.min(A.east, B.east), south: y, north: y };
        if (!touches(stroke, edge)) continue;
        const ga = areas.get(a.areaId), gb = areas.get(b.areaId);
        const i = vertical ? 1 : 0, coord = vertical ? 'y' : 'x';
        if (!ga || !gb || row.maxDifference == null || row.maxDifference > EPS ||
            Math.abs(ga.spacing - gb.spacing) > EPS ||
            Math.abs((ga.origin[i] + a.placement[coord] - gb.origin[i] - b.placement[coord]) / ga.spacing
                - Math.round((ga.origin[i] + a.placement[coord] - gb.origin[i] - b.placement[coord]) / ga.spacing)) > EPS)
            throw new Error('Existing shared edge is not qualified: ' + a.name + ' / ' + b.name + '. Draft left unchanged.');
        // A sample-aligned boundary is edited on both sides by the same function.
        const axis = vertical ? 0 : 1, station = vertical ? x : y;
        for (const [e, g] of [[a, ga], [b, gb]]) {
            const index = (station - e.placement[vertical ? 'x' : 'y'] - g.origin[axis]) / g.spacing;
            if (Math.abs(index - Math.round(index)) > EPS || index < -EPS ||
                index > (vertical ? g.width : g.height) - 1 + EPS)
                throw new Error('Shared edge does not lie on both sample grids: ' + a.name + ' / ' + b.name);
        }
    }
    if (!affected.size) throw new Error('No elevation samples under this stroke. Try a wider brush.');
    return [...affected].sort();
}

export class ElevationHistory {
    constructor() { this.strokes = []; this.back = []; }
    add(stroke) {
        if (this.strokes.length >= maxStrokes) throw new Error('Elevation draft is at the stroke limit. Undo a stroke first.');
        this.strokes = [...this.strokes, stroke];
        this.back = [];
    }
    undo() {
        if (!this.strokes.length) return false;
        this.back.push(this.strokes.at(-1));
        this.strokes = this.strokes.slice(0, -1);
        return true;
    }
    redo() {
        if (!this.back.length) return false;
        this.strokes = [...this.strokes, this.back.pop()];
        return true;
    }
}

export const elevationHandoffKey = 'landscaper:regional-elevation-handoff';

export function interiorElevationStroke(stroke, bounds) {
    if (!validStroke(stroke) || ![bounds?.width, bounds?.height, bounds?.x, bounds?.y].every(Number.isFinite)) return false;
    const radius = stroke.diameter / 2;
    return stroke.points.every(([x, y]) => x - radius > bounds.x && x + radius < bounds.x + bounds.width &&
        y - radius > bounds.y && y + radius < bounds.y + bounds.height);
}
