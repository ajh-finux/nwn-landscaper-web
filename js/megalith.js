// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as dm from './dmath.js';

export const MEGALITH_MAX = 64;

/** Points round a circle whose first stone is at the chosen rim. */
export function stoneCirclePoints(centre, rim, count) {
    const dx = rim.x - centre.x,
        dy = rim.y - centre.y;
    return Array.from({ length: count }, (_, i) => {
        const angle = (i * 2 * Math.PI) / count;
        const sin = dm.sin(angle),
            cos = dm.cos(angle);
        return {
            x: centre.x + dx * cos - dy * sin,
            y: centre.y + dx * sin + dy * cos,
            bearing: dm.atan2(dy, dx) + angle + Math.PI / 2,
        };
    });
}

export function planStoneCircle(area, { centre, rim, count }) {
    if (![centre, rim].every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y)))
        throw new Error('Choose a centre and a point on the rim.');
    if (!Number.isInteger(count) || count < 3 || count > MEGALITH_MAX) throw new Error(`Choose 3–${MEGALITH_MAX} stones.`);
    const radius = dm.hypot(rim.x - centre.x, rim.y - centre.y);
    if (2 * radius * dm.sin(Math.PI / count) < 0.5) throw new Error('Make the circle larger or use fewer stones.');
    if (centre.x - radius < 0 || centre.y - radius < 0 || centre.x + radius > area.sizeX || centre.y + radius > area.sizeY)
        throw new Error('Keep the circle inside the area.');
    const points = stoneCirclePoints(centre, rim, count);
    if (
        points.some(p => {
            const { i, j } = area.sampleAt(p.x, p.y);
            return area.isChasm(i, j);
        })
    )
        throw new Error('Every stone needs ground beneath it.');
    return points;
}
