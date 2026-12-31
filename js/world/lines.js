// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The lines and curves over both maps: the ways between areas.

import { modeOf } from './atlas.js';

const NS = 'http://www.w3.org/2000/svg';

/** A new SVG element in `to`, with attributes `set` and, when given, `text`. */
export function svg(tag, set, to, text) {
    const e = document.createElementNS(NS, tag);
    for (const k in set) e.setAttribute(k, set[k]);
    if (text != null) e.textContent = text;
    to.append(e);
    return e;
}

/**
 * The world file's ways of one kind between the same two spots, gathered: `{ key, mode, a, b, there, back }`, with the ways from a
 * to b in `there` and the others in `back`. `endOf(area)` is the spot an area is at (null: none); `shown(area)` whether to count it.
 */
export function gathered(ways, endOf, shown) {
    const all = new Map();
    for (const w of ways) {
        if (!w.by || w.from === w.to || !(shown(w.from) || shown(w.to))) continue;
        const [from, to] = [endOf(w.from), endOf(w.to)];
        if (!from || !to || from === to) continue;
        const [a, b] = from < to ? [from, to] : [to, from];
        const mode = modeOf(w.kind);
        const key = `${mode}|${a}|${b}`;
        if (!all.has(key)) all.set(key, { key, mode, a, b, there: [], back: [] });
        all.get(key)[from === a ? 'there' : 'back'].push(w);
    }
    return [...all.values()];
}

/** Draws gathered ways `q` as a curve in `to` from `a` to `b` (pixels), clear of the dots there (`ra`, `rb` wide), with an arrow
 *  at each end somebody can arrive at. `lit`: chosen; `dim`: something else is; `onClick`, `title`: for a curve one can choose. */
export function curve(to, q, a, b, ra, rb, { lit = false, dim = false, onClick = null, title = '' } = {}) {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const long = Math.hypot(dx, dy);
    if (long < ra + rb + 6) return;
    // (Always bent to the same side, so a way there and back is one curve; portals more, clear of a ship's.)
    const side = dx > 0 || (dx === 0 && dy > 0) ? 1 : -1;
    const bend = Math.min(long * 0.16, 90) + (q.mode === 'portal' ? 9 : 0);
    const mid = [(a[0] + b[0]) / 2 + ((side * dy) / long) * bend, (a[1] + b[1]) / 2 - ((side * dx) / long) * bend];
    const head = lit ? 10 : 7;
    const tip = (p, r) => {
        const l = Math.hypot(mid[0] - p[0], mid[1] - p[1]) || 1;
        return [p[0] + ((mid[0] - p[0]) / l) * r, p[1] + ((mid[1] - p[1]) / l) * r];
    };
    const [there, back] = [q.there.length > 0, q.back.length > 0];
    const d = `M${tip(a, ra + (back ? head : 1))}Q${mid} ${tip(b, rb + (there ? head : 1))}`;
    if (onClick) {
        const hit = svg('path', { d, class: 'hit' }, to);
        svg('title', {}, hit, title);
        hit.onclick = onClick;
    }
    const wide = lit ? 3.4 : 1.8;
    const kind = `${q.mode}${dim ? ' dim' : ''}`;
    // (One the module doesn't have yet has an edge in the colour of what is changed.)
    const waits = [...q.there, ...q.back].some(w => w.route) ? ' waits' : '';
    svg('path', { d, class: `route case${waits}${dim ? ' dim' : ''}`, 'stroke-width': wide + (waits ? 3.4 : 2.2) }, to);
    svg('path', { d, class: `route ${kind}`, 'stroke-width': wide }, to);
    for (const [end, r, arrives] of [
        [b, rb, there],
        [a, ra, back],
    ]) {
        if (!arrives) continue;
        const [p, base] = [tip(end, r + 1), tip(end, r + 1 + head)];
        const [ux, uy] = [((p[0] - base[0]) / head) * head * 0.5, ((p[1] - base[1]) / head) * head * 0.5];
        svg('path', { d: `M${p}L${base[0] - uy},${base[1] + ux}L${base[0] + uy},${base[1] - ux}Z`, class: `head ${kind}` }, to);
    }
}
