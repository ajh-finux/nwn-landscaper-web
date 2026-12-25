// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// Authoritative world-metre cubic curves. No DOM, terrain or network dependency.
import * as dm from '../js/dmath.js';
const MAX_ANCHORS = 256;
const MAX_POINTS = 16384;
const EPS = 1e-7;
const finite = Number.isFinite;
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
const xy = p => [p.x, p.y];
const distance = (a, b) => dm.hypot(a[0] - b[0], a[1] - b[1]);
const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const coordinate = v => finite(v) && Math.abs(v) <= 10000000;

export function validateSpline(spline) {
    fail(
        spline?.type === 'cubic-bezier' &&
            Array.isArray(spline.anchors) &&
            spline.anchors.length >= 2 &&
            spline.anchors.length <= MAX_ANCHORS,
        'Invalid cubic spline or anchor limit exceeded (256)',
    );
    for (const [i, p] of spline.anchors.entries()) {
        fail(p && coordinate(p.x) && coordinate(p.y) && (p.z === undefined || finite(p.z)), 'Invalid spline anchor');
        for (const key of ['incoming', 'outgoing']) {
            const h = p[key];
            fail(h === undefined || (h && coordinate(h.x) && coordinate(h.y)), 'Invalid spline handle offset');
        }
        if (i) fail(distance(xy(p), xy(spline.anchors[i - 1])) > EPS, 'Coincident spline anchors');
    }
    return spline;
}

// Centripetal Catmull-Rom auto handles, exactly the open paintCurves convention.
// Explicit handles are relative offsets, not absolute world positions.
export function handlePoint(anchors, i, key) {
    const p = anchors[i],
        prev = anchors[Math.max(0, i - 1)],
        next = anchors[Math.min(anchors.length - 1, i + 1)];
    const a = Math.sqrt(distance(xy(p), xy(prev))),
        b = Math.sqrt(distance(xy(next), xy(p)));
    const s = a ? (b ? b / (a * (a + b)) : 1 / a) : 0;
    const t = b ? (a ? a / (b * (a + b)) : 1 / b) : 0;
    const d = key === 'incoming' ? -a / 3 : b / 3;
    return ['x', 'y'].map(k => p[k] + (p[key]?.[k] ?? ((p[k] - prev[k]) * s + (next[k] - p[k]) * t) * d));
}

export function splineSegments(spline) {
    const a = validateSpline(spline).anchors;
    return a.slice(1).map((p, j) => [xy(a[j]), handlePoint(a, j, 'outgoing'), handlePoint(a, j + 1, 'incoming'), xy(p)]);
}

export function routeControls(route) {
    const a = route.properties?.spline?.anchors;
    return a ? a.map(p => (p.z === undefined ? xy(p) : [...xy(p), p.z])) : route.geometry.coordinates;
}

export function routePath(route) {
    const spline = route.properties?.spline;
    const pair = p => p[0] + ' ' + -p[1];
    if (spline === undefined) return route.geometry.coordinates.map((p, i) => (i ? 'L' : 'M') + pair(p)).join(' ');
    const segments = splineSegments(spline);
    return 'M' + pair(segments[0][0]) + segments.map(s => ' C' + s.slice(1).map(pair).join(' ')).join('');
}

function pointDistance(p, a, b) {
    const dx = b[0] - a[0],
        dy = b[1] - a[1],
        d = dx * dx + dy * dy;
    const t = d ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / d)) : 0;
    return distance(p, [a[0] + dx * t, a[1] + dy * t]);
}

// Bounded deterministic de Casteljau subdivision: the control hull bounds
// lateral approximation error. Also bound chord length for terrain profiles.
export function sampleRoute(route, edgeSegments) {
    const spline = route.properties?.spline;
    if (spline === undefined) {
        if (edgeSegments) for(let i=1;i<route.geometry.coordinates.length;i++) edgeSegments.push(i-1);
        return route.geometry.coordinates;
    }
    const segments = splineSegments(spline),
        a = spline.anchors;
    const sectionWidths = (route.properties?.sections ?? []).map(s => s.properties?.width).filter(v => finite(v) && v > 0);
    const minimumWidth = sectionWidths.length ? Math.min(route.width ?? 4, ...sectionWidths) : (route.width ?? 4);
    const tolerance = Math.min(0.025, minimumWidth / 20);
    fail(finite(tolerance) && tolerance > 0, 'Invalid spline width');
    const point = (p, i, t) => {
        const z0 = a[i].z,
            z1 = a[i + 1].z;
        if (t === 0 && z0 !== undefined) return [...p, z0];
        if (t === 1 && z1 !== undefined) return [...p, z1];
        if (z0 !== undefined && z1 !== undefined) return [...p, z0 * (1 - t) + z1 * t];
        return p;
    };
    const result = [point(segments[0][0], 0, 0)];
    function subdivide(p, q, r, s, i, t0, t1, depth) {
        fail(depth <= 24 && result.length < MAX_POINTS, 'Spline sampling limit exceeded; shorten the route or simplify handles');
        if (distance(p, s) <= 4 && Math.max(pointDistance(q, p, s), pointDistance(r, p, s)) <= tolerance) {
            if (distance(result.at(-1), s) <= EPS) {
                fail(t1 !== 1, 'Degenerate sampled spline segment');
                return;
            }
            result.push(point(s, i, t1));
            edgeSegments?.push(i);
            return;
        }
        const pq = midpoint(p, q),
            qr = midpoint(q, r),
            rs = midpoint(r, s);
        const pqr = midpoint(pq, qr),
            qrs = midpoint(qr, rs),
            m = midpoint(pqr, qrs),
            t = (t0 + t1) / 2;
        subdivide(p, pq, pqr, m, i, t0, t, depth + 1);
        subdivide(m, qrs, rs, s, i, t, t1, depth + 1);
    }
    for (const [i, segment] of segments.entries()) subdivide(...segment, i, 0, 1, 0);
    return result;
}

function withSpline(route, spline, sync = true) {
    validateSpline(spline);
    const next = { ...route, properties: { ...route.properties, spline } };
    return sync ? { ...next, geometry: { type: 'LineString', coordinates: sampleRoute(next) } } : next;
}

// Conversion is explicit, and never runs merely on opening a LineString.
// A retained saved paint curve can be recovered only from its verified area
// binding, with an unclipped control hull and matching existing endpoints.
export function convertRoute(route, region) {
    if (route.properties?.spline !== undefined) return route;
    const c = route.properties?.curve,
        provenance = route.provenance;
    const e = region?.areaIndex.find(x => x.areaId === provenance?.areaId);
    let anchors;
    if (
        c &&
        c.closed !== true &&
        c.fill !== true &&
        provenance?.collection === 'paintCurves' &&
        e?.availability === 'loaded' &&
        provenance.sourceSha256 === region.sourceHashes[e.areaId] &&
        Array.isArray(c.anchors)
    ) {
        try {
            const local = c.anchors.map(p => {
                fail(p.z === undefined, 'Cannot infer saved curve vertical frame');
                const next = { x: p.x, y: p.y };
                for (const k of ['incoming', 'outgoing']) if (p[k] != null) next[k] = { x: p[k].x, y: p[k].y };
                return next;
            });
            const segments = splineSegments({ type: 'cubic-bezier', anchors: local });
            fail(
                segments.flat().every(p => p[0] >= 0 && p[0] <= e.width && p[1] >= 0 && p[1] <= e.height),
                'Saved curve may have been clipped',
            );
            const world = local.map(p => ({ ...p, x: p.x + e.placement.x, y: p.y + e.placement.y }));
            const existing = route.geometry.coordinates;
            fail(
                existing.every(p => p.length === 2) &&
                    distance(xy(world[0]), existing[0]) <= EPS &&
                    distance(xy(world.at(-1)), existing.at(-1)) <= EPS,
                'Saved curve endpoints differ from route',
            );
            // Verify the converter's actual uniform sampling, not merely its endpoints.
            const expected = [[world[0].x, world[0].y]];
            for (const [p, q, r, s] of segments) {
                const steps = Math.max(1, Math.ceil((3 * Math.max(distance(p, q), distance(q, r), distance(r, s))) / 0.625));
                fail(expected.length + steps <= MAX_POINTS, 'Saved curve sample limit');
                for (let k = 1; k <= steps; k++) {
                    const t = k / steps,
                        u = 1 - t;
                    expected.push(
                        p.map(
                            (v, axis) =>
                                u * u * u * v +
                                3 * u * u * t * q[axis] +
                                3 * u * t * t * r[axis] +
                                t * t * t * s[axis] +
                                (axis ? e.placement.y : e.placement.x),
                        ),
                    );
                }
            }
            fail(
                expected.length === existing.length && expected.every((p, i) => distance(p, existing[i]) <= EPS),
                'Saved curve differs from route geometry',
            );
            anchors = world;
        } catch {
            // Historical or contradictory metadata is retained, never asserted as current geometry.
        }
    }
    anchors ??= route.geometry.coordinates.map(p => ({ x: p[0], y: p[1], ...(p.length === 3 ? { z: p[2] } : {}) }));
    return withSpline(route, { type: 'cubic-bezier', anchors });
}

// Return a new route; temporary drag geometry need not be sampled on every move.
export function moveRouteControl(route, index, position, key = 'anchor', sync = true) {
    fail(
        route && Number.isInteger(index) && index >= 0 && coordinate(position?.[0]) && coordinate(position?.[1]),
        'Invalid route control move',
    );
    const spline = route.properties?.spline;
    if (spline === undefined) {
        fail(key === 'anchor' && index < route.geometry.coordinates.length, 'Invalid polyline node');
        const coordinates = route.geometry.coordinates.map((p, i) => (i === index ? [position[0], position[1], ...p.slice(2)] : p));
        return { ...route, geometry: { ...route.geometry, coordinates } };
    }
    fail(index < spline.anchors.length && ['anchor', 'incoming', 'outgoing'].includes(key), 'Invalid spline control');
    const anchors = spline.anchors.map((p, i) => {
        if (i !== index) return p;
        if (key === 'anchor') return { ...p, x: position[0], y: position[1] };
        return { ...p, [key]: { x: position[0] - p.x, y: position[1] - p.y } };
    });
    return withSpline(route, { ...spline, anchors }, sync);
}

// Resolve overlapping SVG controls by actual screen-space centre distance,
// not DOM paint order. Anchors win exact ties, then lower index, then incoming.
export function nearestRouteControl(route, worldXY, scale, radius = 8) {
    if (!route || !Number.isFinite(scale) || scale <= 0 || !Array.isArray(worldXY) || !worldXY.slice(0, 2).every(Number.isFinite))
        return null;
    const controls = routeControls(route);
    if (controls.length > 16384) return null;
    const anchors = route.properties?.spline?.anchors;
    let best = null,
        bestDistance = radius;
    function consider(p, index, key) {
        const d = dm.hypot((p[0] - worldXY[0]) * scale, (p[1] - worldXY[1]) * scale);
        if (d > radius || (best && d >= bestDistance - 1e-9)) return;
        best = { index, key };
        bestDistance = d;
    }
    // Stable ordering makes anchors first at equal distance, irrespective of
    // which control was appended last in the SVG.
    controls.forEach((p, i) => {
        consider(p, i, 'anchor');
    });
    if (anchors)
        anchors.forEach((p, i) => {
            if (i > 0) consider(handlePoint(anchors, i, 'incoming'), i, 'incoming');
            if (i < anchors.length - 1) consider(handlePoint(anchors, i, 'outgoing'), i, 'outgoing');
        });
    return best;
}

// Generic linework shares cubic geometry but only supported, non-authoring-only
// road/river features can enter the existing terrain preview kernels.
export function isTerrainRoute(route) {
    return !!route && ['road', 'river'].includes(route.kind) && route.properties?.authoringOnly !== true && route.authoringOnly !== true;
}

export function translateRoute(route, dx, dy) {
    fail(route && finite(dx) && finite(dy) && Math.abs(dx) <= 10000000 && Math.abs(dy) <= 10000000, 'Invalid route translation');
    if (route.properties?.spline === undefined) {
        const coordinates = route.geometry.coordinates.map(p => [p[0] + dx, p[1] + dy, ...p.slice(2)]);
        fail(
            coordinates.every(p => p.every(finite)),
            'Route translation overflow',
        );
        return { ...route, geometry: { ...route.geometry, coordinates } };
    }
    const anchors = validateSpline(route.properties.spline).anchors.map(p => ({ ...p, x: p.x + dx, y: p.y + dy }));
    fail(
        anchors.every(p => coordinate(p.x) && coordinate(p.y)),
        'Route translation overflow',
    );
    const next = { ...route, properties: { ...route.properties, spline: { ...route.properties.spline, anchors } } };
    return { ...next, geometry: { type: 'LineString', coordinates: sampleRoute(next) } };
}
