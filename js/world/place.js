// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where each area goes on the page: a block for each region, in it the groups of areas that lie beside each other, then the areas
// whose exits don't say where they lie. Page metres: x east, y down. No drawing here.

/** Metres between things that don't lie beside each other. */
const GAP = 60;

/** Boxes `{ w, h }` in rows, at the width that shows them largest in a window `aspect` times as wide as high: `{ at, w, h }`. */
export function rows(boxes, gapX, gapY, aspect, least = 0) {
    let best = null;
    const about = Math.sqrt(boxes.reduce((n, b) => n + (b.w + gapX) * (b.h + gapY), 0) * aspect);
    const widest = Math.max(least, ...boxes.map(b => b.w));
    for (let f = 0.7; f < 2.2; f += 0.1) {
        const room = Math.max(widest, about * f);
        const at = [];
        let [x, y, high, wide] = [0, 0, 0, 0];
        for (const b of boxes) {
            if (x && x + b.w > room) {
                x = 0;
                y += high + gapY;
                high = 0;
            }
            at.push([x, y]);
            x += b.w + gapX;
            wide = Math.max(wide, x - gapX);
            high = Math.max(high, b.h);
        }
        const h = y + high;
        const scale = Math.min(aspect / wide, 1 / h);
        if (!best || scale > best.scale) best = { scale, at, w: wide, h };
    }
    return best ?? { at: [], w: 0, h: 0 };
}

/** One region's groups and loose areas: `{ pos, titles, w, h }`. */
function block(atlas, groups, loose, aspect) {
    const out = { pos: {}, titles: [] };
    const boxes = groups
        .map(({ group, areas }) => {
            const west = Math.min(...areas.map(r => atlas.at[r][0]));
            const north = Math.max(...areas.map(r => atlas.at[r][1] + atlas.size(r)[1]));
            const east = Math.max(...areas.map(r => atlas.at[r][0] + atlas.size(r)[0]));
            const south = Math.min(...areas.map(r => atlas.at[r][1]));
            return { group, areas, west, north, w: east - west, h: north - south };
        })
        .sort((a, b) => b.h - a.h || b.w - a.w);
    const one = rows(boxes, GAP * 2, GAP * 1.6, aspect);
    boxes.forEach((b, i) => {
        const [x, y] = one.at[i];
        if (groups.length > 1 || loose.length || b.group.place) out.titles.push({ x, y, w: b.w, text: atlas.groupName(b.group) });
        for (const r of b.areas) out.pos[r] = [x + atlas.at[r][0] - b.west, y + b.north - atlas.at[r][1] - atlas.size(r)[1]];
    });
    Object.assign(out, { w: one.w, h: one.h });
    if (loose.length) {
        const areas = loose.sort((a, b) => atlas.size(b)[1] - atlas.size(a)[1] || atlas.byName(a, b));
        const own = boxes.length ? Math.max(aspect, one.w / Math.max(300, one.h * 0.5)) : aspect;
        const two = rows(
            areas.map(r => ({ w: atlas.size(r)[0], h: atlas.size(r)[1] })),
            GAP,
            GAP,
            own,
            boxes.length ? one.w * 0.8 : 0,
        );
        const top = boxes.length ? one.h + GAP * 2.4 : 0;
        const text = boxes.length ? "Not placed: their exits don't say where they lie" : "These areas' exits don't say how they lie";
        out.titles.push({ x: 0, y: top, w: two.w, text });
        areas.forEach((r, i) => {
            out.pos[r] = [two.at[i][0], top + two.at[i][1]];
        });
        out.w = Math.max(one.w, two.w);
        out.h = top + two.h;
    }
    return out;
}

/**
 * Every area the page draws, of region `region` when it is given (else null): `{ pos, titles }`. `pos` has each one's north-west
 * corner, `titles` what is written over a block (`big`), a group or the loose areas, at its north-west corner.
 */
export function placed(atlas, region, aspect) {
    const blocks = new Map();
    const of = id => blocks.get(id) ?? blocks.set(id, { groups: [], loose: [] }).get(id);
    const shown = r => region === null || atlas.region(r) === region;
    for (const group of atlas.groups) {
        const areas = group.areas.filter(shown);
        if (!areas.length) continue;
        // (A group across a border goes with most of its areas.)
        const count = new Map();
        for (const r of areas) count.set(atlas.region(r), (count.get(atlas.region(r)) ?? 0) + 1);
        of([...count].sort((a, b) => b[1] - a[1])[0][0]).groups.push({ group, areas });
    }
    for (const r in atlas.unplaced) if (shown(r)) of(atlas.region(r)).loose.push(r);
    const many = blocks.size > 1;
    const all = [...blocks]
        .map(([id, b]) => ({ id, ...block(atlas, b.groups, b.loose, many ? 1.25 : aspect) }))
        .sort((a, b) => (a.id === '') - (b.id === '') || b.h - a.h);
    const rowed = rows(all, 320, 340, aspect);
    const pos = {};
    const titles = [];
    all.forEach((b, i) => {
        const [x, y] = rowed.at[i];
        for (const r in b.pos) pos[r] = [b.pos[r][0] + x, b.pos[r][1] + y];
        if (many) titles.push({ x, y, w: b.w, big: true, text: atlas.regionName(b.id) });
        for (const t of b.titles) titles.push({ ...t, x: t.x + x, y: t.y + y });
    });
    return { pos, titles };
}

/**
 * How far to move `moved` areas so that they meet the nearest other area edge to edge: `{ near, by }`, or `{ near: null, by }` with
 * none within `reach` metres. `pos` has every area's north-west corner with the moved ones where they are held.
 */
export function snapped(atlas, pos, moved, reach) {
    let best = null;
    for (const r of moved) {
        const [x, y] = pos[r];
        const [w, h] = atlas.size(r);
        for (const o in pos) {
            if (moved.includes(o)) continue;
            const [X, Y] = pos[o];
            const [W, H] = atlas.size(o);
            // (how far apart they are; below 0, how far they overlap)
            const apart = Math.max(X - x - w, x - X - W, Y - y - h, y - Y - H);
            if (apart < reach && (!best || Math.abs(apart) < Math.abs(best.apart))) best = { apart, r, o };
        }
    }
    if (!best) return { near: null, by: [0, 0] };
    const by = [0, 1].map(i => {
        const [a, long, b, other] = [pos[best.r][i], atlas.size(best.r)[i], pos[best.o][i], atlas.size(best.o)[i]];
        const edges = [b - long, b + other, b, b + other - long].map(e => e - a).filter(d => Math.abs(d) < reach);
        edges.sort((p, q) => Math.abs(p) - Math.abs(q));
        // (No edge near: whole tiles.)
        return edges[0] ?? Math.round((a - b) / 10) * 10 + b - a;
    });
    return { near: best.o, by };
}
