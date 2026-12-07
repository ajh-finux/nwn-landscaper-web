// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Drawing the same curves in different orders, for tests that the result doesn't depend on the order: `drawn` applies a list of
// commands to a fresh area, `orders` lists every order of a list, and `differ` says where two areas differ (heights, water and
// paint, by texture name). `orderFree` draws each order and returns those that differ from the first.

import './browser.js';

const { applyCommand } = await import('../js/commands.js');

/** Area `make()` with `cmds` applied in turn; a command may be a function of the area so far (to name a curve's id). */
export function drawn(make, cmds) {
    const a = make();
    for (const c of cmds) applyCommand(a, typeof c === 'function' ? c(a) : c);
    return a;
}

/** Every order of `list`. */
export function orders(list) {
    if (list.length < 2) return [list];
    return list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map(rest => [x, ...rest]));
}

const paint = (a, q) => [a.palette[a.materials[q]], a.blend[q] >> 8 ? `${a.palette[a.blend[q] & 255]} ${a.blend[q] >> 8}` : 0].join();
const same = (x, y) => x === y || (Number.isNaN(x) && Number.isNaN(y));

/** Where areas `a` and `b` (the same size) differ: `heights` (count), `most` (the largest height difference, m), `water` and
 *  `paint` (counts); null when they don't. */
export function differ(a, b) {
    let heights = 0,
        most = 0,
        water = 0,
        painted = 0;
    for (let q = 0; q < a.heights.length; q++) {
        const d = Math.abs(a.heights[q] - b.heights[q]);
        if (d) heights++;
        most = Math.max(most, d);
        if (!same(a.surfaceLevel[q], b.surfaceLevel[q])) water++;
        if (paint(a, q) !== paint(b, q)) painted++;
    }
    return heights || water || painted ? { heights, most: +most.toFixed(3), water, paint: painted } : null;
}

/** The orders of `list` (every one, or `which`: lists of indices into it) whose area differs from the first's, each with how. */
export function orderFree(make, list, which = orders(list.map((_, i) => i))) {
    const [first, ...rest] = which.map(o => ({
        order: o,
        area: drawn(
            make,
            o.map(i => list[i]),
        ),
    }));
    return rest.flatMap(o => {
        const d = differ(first.area, o.area);
        return d ? [{ order: o.order, ...d }] : [];
    });
}
