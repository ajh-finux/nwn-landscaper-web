// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where a door can hang: a doorway in an imported area's tiles (the engine lists them: /api/import-doors), or the wall of an
// interior's room. The Things tool shows the one under the pointer and hangs the door in it.

/** Half a door's width and its height, metres, as a doorway is shown. */
const HALF = 1.1,
    TALL = 3;
/** How near the pointer or a door dragged is to a doorway or a wall it goes to, metres. */
const NEAR = 1.2,
    WALL_REACH = 0.8;
/** How near a doorway another door hangs in it, metres. */
const TAKEN = 0.6,
    IN_IT = 0.05;

/** Doorway `d` (`{ x, y, bearing, z? }`) as the view shows it: `{ ends, z, height }`. */
export const frame = d => ({
    ends: [-HALF, HALF].map(s => [d.x + Math.cos(d.bearing) * s, d.y + Math.sin(d.bearing) * s]),
    z: d.z,
    height: TALL,
});

/** The doorways of `list` with no door of `doors` (`{ x, y }`) in them. */
export const free = (list, doors) => list.filter(d => !doors.some(t => Math.hypot(t.x - d.x, t.y - d.y) < TAKEN));

/** The doorway of `list` door `t` hangs in, or null: at its place to the centimetre, as the engine reads it (doorways.rs). */
export const doorwayOf = (list, t) => list.find(d => Math.abs(d.x - t.x) <= IN_IT && Math.abs(d.y - t.y) <= IN_IT) ?? null;

/** The doorway of `list` nearest area point `p`, within reach of it, or null. */
export function doorwayAt(list, p) {
    let best = null,
        near = NEAR;
    for (const d of list) {
        const far = Math.hypot(d.x - p.x, d.y - p.y);
        if (far <= near) [best, near] = [d, far];
    }
    return best;
}

/** The doorway of `list` whose opening is under the pointer at page pixels (`x`, `y`), or null: the smallest on the page where
 *  several are (the ground seen through an opening is far behind it). `screenAt(x, y, z)` is the view's. */
export function doorwayUnder(list, x, y, screenAt) {
    let best = null,
        least = Infinity;
    for (const d of list) {
        const [a, b] = frame(d).ends,
            at = [
                [a, 0],
                [b, 0],
                [b, TALL],
                [a, TALL],
            ].map(([q, up]) => screenAt(q[0], q[1], d.z + up));
        if (at.some(q => !q)) continue;
        let inside = false,
            area = 0;
        at.forEach((q, k) => {
            const r = at[(k + 3) % 4];
            area += r.x * q.y - q.x * r.y;
            if (q.y > y !== r.y > y && x < ((r.x - q.x) * (y - q.y)) / (r.y - q.y) + q.x) inside = !inside;
        });
        if (inside && Math.abs(area) < least) [best, least] = [d, Math.abs(area)];
    }
    return best;
}

/** Where a door at `p` hangs in the wall of interior `area`: `{ x, y, z, bearing }` on the wall's line and along it, the way round
 *  nearer `facing`; null with no wall within reach, or none as wide as a door. */
export function roomWallAt(area, p, facing = 0) {
    if (area.kind !== 'interior') return null;
    const on = (x, y, k) => {
        if (x < 0 || y < 0 || x > area.sizeX || y > area.sizeY) return null;
        const at = [x, y],
            foot = area.wallFoot(x, y);
        return Math.abs(foot[k] - at[k]) > 1e-6 && Math.abs(foot[1 - k] - at[1 - k]) <= 1e-6 ? foot[k] : null;
    };
    for (let by = 0; by <= WALL_REACH + 1e-9; by += 0.1)
        for (const [k, side] of [
            [0, by],
            [0, -by],
            [1, by],
            [1, -by],
        ]) {
            const q = [p.x, p.y];
            q[k] += side;
            const line = on(q[0], q[1], k);
            if (line === null) continue;
            const wide = [-1, 1].every(s => {
                const r = [...q];
                r[1 - k] += s;
                const l = on(r[0], r[1], k);
                return l !== null && Math.abs(l - line) < 1e-6;
            });
            if (!wide) continue;
            const at = [p.x, p.y];
            at[k] = line;
            const along = k === 0 ? Math.PI / 2 : 0,
                bearing = Math.cos(facing - along) < -1e-6 ? along + Math.PI : along;
            return { x: at[0], y: at[1], z: area.floorAt(at[0], at[1]), bearing };
        }
    return null;
}
