// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Same-picket 90° roles only, from the isolated Wooden Palisade shape QA.
// Offsets were fitted from decompiled mesh section contact and actual PWK
// rectangles. The asymmetry is intentional; do not mirror an offset.
import * as dm from './dmath.js';
const SETBACKS = Object.freeze({
    "fx_palis041": {
        "-90": [
            0.3300937096223562,
            0.32231553502930416
        ],
        "90": [
            0.3693652580789363,
            0.3646983533231051
        ]
    },
    "fx_palis042": {
        "-90": [
            0.3300937096223562,
            0.32231553502930416
        ],
        "90": [
            0.3683959015383066,
            0.3635032107384846
        ]
    },
    "fx_palis043": {
        "-90": [
            0.49998401312581453,
            0.489554188103313
        ],
        "90": [
            0.4527549819775683,
            0.446461731625008
        ]
    },
    "fx_palis044": {
        "-90": [
            0.49998401312581453,
            0.489554188103313
        ],
        "90": [
            0.4527549819775683,
            0.446461731625008
        ]
    },
    "fx_palis045": {
        "-90": [
            0.5694874705523353,
            0.5565959958506518
        ],
        "90": [
            0.6306837216512146,
            0.6227641257019251
        ]
    },
    "fx_palis046": {
        "-90": [
            0.5700681854770441,
            0.5571624679604695
        ],
        "90": [
            0.6306837216512146,
            0.6227641257019251
        ]
    }
});

export const measuredWoodSetbacks = (ref, sign) => SETBACKS[ref]?.[sign * 90];

/** Two fixed-pitch legs or a closed square, on solid level ground with one measured stock per join. */
export function sharpWoodCourse(area, start, corner, end, shape, stock) {
    if (area.canvas || area.enclosed()) throw new Error('Wooden corners need a single outdoor area.');
    const pitch = stock.length_along_wall_m - .025, poses = [];
    let path;
    const offset = (p, yaw, length) => ({ x: p.x + dm.cos(yaw) * length, y: p.y + dm.sin(yaw) * length });
    const lo = stock.mesh_bounds_m[0], hi = stock.mesh_bounds_m[1];
    const level = area.floorAt(start.x, start.y);
    const check = (x, y) => {
        if (x < 0 || x > area.sizeX || y < 0 || y > area.sizeY) throw new Error('The fitted Wooden footprint crosses the area edge.');
        const { i, j } = area.sampleAt(x, y), z = area.floorAt(x, y);
        if (area.isChasm(i, j) || !Number.isFinite(z) || !Number.isFinite(level) || Math.abs(z - level) > .001)
            throw new Error('Measured Wooden corners require solid, level ground.');
    };
    const place = (p, bearing) => {
        if (poses.length >= 512) throw new Error('A Wooden palisade uses no more than 512 pickets.');
        for (const u of [lo[0], 0, hi[0]]) for (const v of [lo[1], 0, hi[1]]) {
            const a = offset(offset(p, bearing, u), bearing + Math.PI / 2, v);
            check(a.x, a.y);
        }
        poses.push({ ...p, bearing, blueprint: stock.resref });
    };
    if (shape === 'open-polyline') {
        const finitePoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
        if (!finitePoint(corner)) throw new Error('Choose the corner point between the two ends.');
        const lenBefore = dm.hypot(corner.x - start.x, corner.y - start.y),
            lenAfter = dm.hypot(end.x - corner.x, end.y - corner.y);
        if (Math.min(lenBefore, lenAfter) < .01) throw new Error('Choose two separate legs.');
        const before = dm.atan2(corner.y - start.y, corner.x - start.x),
            wanted = dm.atan2(end.y - corner.y, end.x - corner.x) - before,
            angle = dm.atan2(dm.sin(wanted), dm.cos(wanted));
        const sign = Math.sign(angle);
        if (Math.abs(Math.abs(angle) - Math.PI / 2) > Math.PI / 4)
            throw new Error('Move the last point round either side to make a right-angle corner.');
        const after = before + sign * Math.PI / 2;
        const [setBefore, setAfter] = measuredWoodSetbacks(stock.resref, sign);
        if (lenBefore < setBefore + pitch / 2 || lenAfter < setAfter + pitch / 2)
            throw new Error('Use room for at least two bays on each side of the corner.');
        const n = Math.max(1, Math.round((lenBefore - setBefore) / pitch)),
            m = Math.max(1, Math.round((lenAfter - setAfter) / pitch));
        const first = offset(corner, before, -(setBefore + n * pitch)), last = offset(corner, after, setAfter + m * pitch);
        for (let i = n; i >= 0; i--) place(offset(corner, before, -(setBefore + i * pitch)), before);
        place(corner, before + sign * Math.PI / 4);
        for (let i = 0; i <= m; i++) place(offset(corner, after, setAfter + i * pitch), after);
        path = [first, corner, last];
    } else if (shape === 'square') {
        const [setBefore, setAfter] = measuredWoodSetbacks(stock.resref, 1);
        const across = dm.hypot(end.x - start.x, end.y - start.y) * Math.SQRT2;
        const n = Math.max(3, Math.round((across - setBefore - setAfter) / pitch) + 1);
        const radius = (setBefore + setAfter + (n - 1) * pitch) / Math.SQRT2;
        const bearing = dm.atan2(end.y - start.y, end.x - start.x);
        const corners = Array.from({ length: 4 }, (_, i) => offset(start, bearing + i * Math.PI / 2, radius));
        const bearings = corners.map((p, i) => {
            const q = corners[(i + 1) % corners.length];
            return dm.atan2(q.y - p.y, q.x - p.x);
        });
        for (const [i, p] of corners.entries()) {
            place(p, bearings[i] - Math.PI / 4);
            for (let j = 0; j < n; j++) place(offset(p, bearings[i], setAfter + j * pitch), bearings[i]);
        }
        path = [...corners, corners[0]];
    } else throw new Error('Wooden stock supports the measured open right angle and square only.');
    return { label: 'Wooden palisade', poses, count: poses.length, unit: 'stakes', path };
}
