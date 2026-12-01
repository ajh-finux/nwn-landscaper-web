// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { SPACING } from './area.js';
import { filledOutline, filledSamples, sampleCurve } from './paint-curve.js';
import { validPlacement } from './draw-tools.js';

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
                const t = Math.max(0, Math.min(1, (x * dx + y * dy) / len2));
                const d2 = (x - t * dx) ** 2 + (y - t * dy) ** 2;
                if (d2 > (radius + EPS) ** 2) continue;
                const k = j * a.nx + i;
                if (!nearest.has(k) || d2 < nearest.get(k).d2 - EPS * EPS) nearest.set(k, { d2, side: dx * y - dy * x });
            }
        if (nearest.size > MAX_FEATURE_SAMPLES * 2) throw new Error('Terrain paint footprint is too large; use a shorter section.');
    }
    const result = new Set(
        [...nearest]
            .filter(([, p]) => paintPlacement === 'centre' || (paintPlacement === 'left' ? p.side >= -EPS : p.side <= EPS))
            .map(([k]) => k),
    );
    if (!result.size || result.size > MAX_FEATURE_SAMPLES) throw new Error('Terrain paint footprint is empty or too large.');
    return result;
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

// The same flattened closed outline supplies both interior and shoreline
// distance. No depth interpolation across unselected/outside samples.
export function lakeDepths(a, record) {
    const outline = filledOutline(a, record.anchors);
    const samples = filledSamples(a, record.anchors, outline);
    if (samples.size > MAX_FEATURE_SAMPLES || samples.size * outline.length > MAX_WORK)
        throw new Error('Lake outline or footprint is too large; simplify or split it.');
    const depths = new Map();
    const { height, bankWidth, depthPoints } = record.profile;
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
            distance = Math.min(distance, Math.hypot(x - p.x - t * dx, y - p.y - t * dy));
        }
        depths.set(k, height * depthFraction(depthPoints, distance / bankWidth));
    }
    return depths;
}
