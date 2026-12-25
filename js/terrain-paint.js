// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { SPACING } from './area.js';
import { filledOutline, filledSamples, sampleCurve } from './paint-curve.js';
import {
    validPlacement,
    validLakePreset,
    isAnalyticLakePreset,
    validCapDepth,
    validDepthPoints,
    validSeaSide,
    depthPointsFor,
} from './draw-tools.js';

export const MAX_FEATURE_SAMPLES = 12000;
const MAX_WORK = 4000000;
const EPS = 1e-7;

// Coordinates are east/north, not renderer x/z. Positive cross product is left
// when travelling from the first anchor towards the last. Rasterise the closest
// directed segment with round joins/caps; ties use the first segment.
export function terrainSamples(a, record) {
    const { width, paintPlacement = 'centre' } = record.profile;
    if (!validPlacement(paintPlacement) || !Number.isFinite(width) || width < 0.1 || width > 100)
        throw new Error('Invalid terrain paint placement or width');
    if (record.fill) {
        const result = filledSamples(a, record.anchors);
        if (result.size > MAX_FEATURE_SAMPLES) throw new Error('Filled terrain region is too large; split it into smaller regions.');
        return result;
    }
    const radius = paintPlacement === 'centre' ? width / 2 : width;
    const points = record.closed ? filledOutline(a, record.anchors) : sampleCurve(record.anchors, SPACING / 2, a);
    const nearest = nearestCourseSamples(a, points, radius);
    const result = new Set(
        [...nearest]
            .filter(([, p]) => paintPlacement === 'centre' || (paintPlacement === 'left' ? p.side >= -EPS : p.side <= EPS))
            .map(([k]) => k),
    );
    if (!result.size || result.size > MAX_FEATURE_SAMPLES) throw new Error('Terrain paint footprint is empty or too large.');
    return result;
}

function nearestCourseSamples(a, points, radius) {
    const nearest = new Map();
    let work = 0;
    for (let n = 1; n < points.length; n++) {
        const p = points[n - 1],
            q = points[n],
            dx = q.x - p.x,
            dy = q.y - p.y,
            len2 = dx * dx + dy * dy;
        if (len2 < EPS * EPS) continue;
        const i0 = Math.max(0, Math.ceil((Math.min(p.x, q.x) - radius - EPS) / SPACING));
        const i1 = Math.min(a.nx - 1, Math.floor((Math.max(p.x, q.x) + radius + EPS) / SPACING));
        const j0 = Math.max(0, Math.ceil((Math.min(p.y, q.y) - radius - EPS) / SPACING));
        const j1 = Math.min(a.ny - 1, Math.floor((Math.max(p.y, q.y) + radius + EPS) / SPACING));
        work += Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
        if (work > MAX_WORK) throw new Error('Terrain paint footprint is too complex; use a shorter or narrower section.');
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const x = i * SPACING - p.x,
                    y = j * SPACING - p.y;
                const projection = (x * dx + y * dy) / len2;
                const t = Math.max(0, Math.min(1, projection));
                const d2 = dm.sq(x - t * dx) + dm.sq(y - t * dy);
                if (d2 > dm.sq(radius + EPS)) continue;
                const k = j * a.nx + i;
                if (!nearest.has(k) || d2 < nearest.get(k).d2 - EPS * EPS)
                    nearest.set(k, { d2, side: dx * y - dy * x, segment: n, projection });
            }
        if (nearest.size > MAX_FEATURE_SAMPLES * 2) throw new Error('Terrain paint footprint is too large; use a shorter section.');
    }
    return nearest;
}

export function depthFraction(points, t) {
    t = Math.max(0, Math.min(1, t));
    for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i];
        if (t <= x) {
            const [px, py] = points[i - 1];
            return py + ((y - py) * (t - px)) / (x - px);
        }
    }
    return 1;
}

const unit = t => Math.max(0, Math.min(1, t));
const smooth = t => {
    t = unit(t);
    return t * t * (3 - 2 * t);
};

// All depth functions measure metres down from a local datum or explicit
// source plane. Legacy records retain their exact old distance/polyline rule.
export function lakeDepthAt(profile, distance, reach) {
    const { height, bankWidth, depthPreset = 'bowl' } = profile;
    if (!validLakePreset(depthPreset)) throw new Error('Invalid lake depth preset');
    if (!isAnalyticLakePreset(depthPreset)) {
        const points = profile.depthPoints ?? depthPointsFor(depthPreset);
        if (!validDepthPoints(points)) throw new Error('Invalid lake depth control points');
        return height * depthFraction(points, distance / bankWidth);
    }
    const effective = Math.min(bankWidth, reach);
    if (!(effective > 0)) return 0;
    if (depthPreset === 'steep-bank-v1') return height * smooth(distance / (0.18 * effective));
    // The bell reaches its natural maximum only at the deepest interior,
    // even for a broad lake with a short bank width. Narrower banks steepen
    // the shoulder without creating the capped preset's flat central floor.
    const t = unit(distance / reach);
    const shoulder = 0.5 * (1 - effective / reach);
    const u = t + shoulder * t * (1 - t);
    const bell = (height * (1 - dm.cos(Math.PI * u))) / 2;
    if (depthPreset === 'capped-bell-v1') {
        if (!validCapDepth(profile.capDepth)) throw new Error('Invalid capped basin depth');
        return Math.min(profile.capDepth, bell);
    }
    return bell;
}

// The same flattened closed outline supplies both interior and shoreline
// distance. The deepest sampled interior is the effective reach for a narrow
// analytic basin. Legacy curves intentionally keep their original bank width.
export function lakeDepthPlan(a, record) {
    const outline = filledOutline(a, record.anchors);
    const samples = filledSamples(a, record.anchors, outline);
    if (samples.size > MAX_FEATURE_SAMPLES || samples.size * outline.length > MAX_WORK)
        throw new Error('Lake outline or footprint is too large; simplify or split it.');
    const distances = new Map();
    const { height, bankWidth, depthPreset = 'bowl' } = record.profile;
    if (!Number.isFinite(height) || height < 0.25 || height > 10 || !Number.isFinite(bankWidth) || bankWidth < 0.1 || bankWidth > 100)
        throw new Error('Invalid lake depth or bank width');
    let reach = 0;
    for (const k of samples) {
        const x = (k % a.nx) * SPACING,
            y = Math.floor(k / a.nx) * SPACING;
        let distance = Infinity;
        for (let i = 1; i < outline.length; i++) {
            const p = outline[i - 1],
                q = outline[i],
                dx = q.x - p.x,
                dy = q.y - p.y;
            const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy)));
            distance = Math.min(distance, dm.hypot(x - p.x - t * dx, y - p.y - t * dy));
        }
        distances.set(k, distance);
        reach = Math.max(reach, distance);
    }
    if (isAnalyticLakePreset(depthPreset) && reach < EPS) throw new Error('Lake has no interior native ground sample; widen the outline.');
    return { depths: new Map([...distances].map(([k, d]) => [k, lakeDepthAt(record.profile, d, reach)])), reach };
}
export const lakeDepths = (a, record) => lakeDepthPlan(a, record).depths;

export function validCoastProfile(p) {
    return (
        validSeaSide(p.seaSide) &&
        Number.isFinite(p.width) &&
        p.width >= 2 * SPACING &&
        p.width <= 100 &&
        Number.isFinite(p.bankWidth) &&
        p.bankWidth >= SPACING &&
        p.bankWidth <= p.width - SPACING &&
        Number.isFinite(p.height) &&
        p.height >= 0.25 &&
        p.height <= 10
    );
}

// A shallow shelf reaches 20% of the seaward depth, then descends smoothly
// to the full depth at the authored seaward limit. The land is never in the
// footprint. Clipping at the area boundary does not rescale the bathymetry.
export function coastDepthAt(p, distance) {
    return (
        p.height *
        (distance <= p.bankWidth
            ? 0.2 * smooth(distance / p.bankWidth)
            : 0.2 + 0.8 * smooth((distance - p.bankWidth) / (p.width - p.bankWidth)))
    );
}
function checkCoastCourse(points) {
    if (points.length < 2) throw new Error('Coastline needs distinct anchors.');
    if (dm.sq(points.length) > MAX_WORK) throw new Error('Coastline is too complex; shorten it.');
    const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const sign = x => (x > EPS ? 1 : x < -EPS ? -1 : 0);
    const boxOverlap = (p, q, r, s) =>
        Math.max(p.x, q.x) + EPS >= Math.min(r.x, s.x) &&
        Math.max(r.x, s.x) + EPS >= Math.min(p.x, q.x) &&
        Math.max(p.y, q.y) + EPS >= Math.min(r.y, s.y) &&
        Math.max(r.y, s.y) + EPS >= Math.min(p.y, q.y);
    for (let i = 1; i < points.length; i++) {
        const p = points[i - 1],
            q = points[i];
        for (let j = i + 2; j < points.length; j++) {
            const r = points[j - 1],
                s = points[j];
            if (
                boxOverlap(p, q, r, s) &&
                sign(cross(p, q, r)) * sign(cross(p, q, s)) <= 0 &&
                sign(cross(r, s, p)) * sign(cross(r, s, q)) <= 0
            )
                throw new Error('Coastline crosses or touches itself; use a simple directed shoreline.');
        }
    }
}
export function coastDepths(a, record) {
    const p = record.profile;
    if (!validCoastProfile(p))
        throw new Error(
            'Coastline needs a left/right sea side, width 1.25–100 m, shelf at least 0.625 m and at least 0.625 m narrower than the width, depth 0.25–10 m.',
        );
    if (record.closed || record.fill) throw new Error('Coastline requires an open shoreline.');
    const points = sampleCurve(record.anchors, SPACING / 2, a).filter(
        (q, i, all) => !i || dm.hypot(q.x - all[i - 1].x, q.y - all[i - 1].y) > EPS,
    );
    checkCoastCourse(points);
    const nearest = nearestCourseSamples(a, points, p.width);
    const depths = new Map();
    for (const [k, hit] of nearest) {
        // Butt ends rather than rounded sea caps spilling past a shoreline.
        // Only the nearest terminal segment is clipped; a bent shoreline
        // can legitimately return across an endpoint's tangent plane.
        if ((hit.segment === 1 && hit.projection < -EPS) || (hit.segment === points.length - 1 && hit.projection > 1 + EPS)) continue;
        if (p.seaSide === 'left' ? hit.side <= EPS : hit.side >= -EPS) continue;
        const d = Math.sqrt(hit.d2);
        if (d > EPS) depths.set(k, coastDepthAt(p, d));
    }
    if (!depths.size || depths.size > MAX_FEATURE_SAMPLES)
        throw new Error('Coastline seaward footprint is empty or too large; move or shorten it.');
    return depths;
}

// Nominal section through the deepest sampled lake reach, mirrored across
// the basin, or a directed sea-side strip. The map preview uses actual
// preflight cuts, which also depend on ground elevation and source level.
export function waterDepthSection(kind, profile, reach) {
    const coast = kind === 'coastline';
    const half = coast ? profile.width : (reach ?? profile.bankWidth);
    const width = coast ? half : 2 * half;
    if (!(width > 0)) return { width: 0, samples: [] };
    const samples = Array.from({ length: 81 }, (_, i) => {
        const x = (width * i) / 80;
        const d = coast ? (profile.seaSide === 'left' ? width - x : x) : Math.min(x, width - x);
        return [x, coast ? coastDepthAt(profile, d) : lakeDepthAt(profile, d, half)];
    });
    return { width, samples };
}
