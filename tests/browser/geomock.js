// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The engine's geomorph routes as its contract gives them (nwn-landscaper docs/DESIGN-geomorphs.md), answered in the page for an
// engine that hasn't them yet: sets kept in memory, sockets read with the editor's own reader (geomorph.js readSockets), and a
// generator that fills the slots by backtracking over every geomorph, turn and mirror whose sockets meet. Not the engine's
// generator (no plan, loops or dead ends): enough to drive the editor's side. mockGeomorphs(ed) installs it when the engine
// answers /api/geomorphs with no JSON.

const SIDES = ['n', 'e', 's', 'w'];

function turnSockets(sockets, turn, mirror) {
    let s = { n: [...sockets.n], e: [...sockets.e], s: [...sockets.s], w: [...sockets.w] };
    if (mirror) s = { n: [...s.n].reverse(), s: [...s.s].reverse(), e: s.w, w: s.e };
    for (let t = 0; t < (turn & 3); t++) s = { w: s.n, n: [...s.e].reverse(), e: s.s, s: [...s.w].reverse() };
    return s;
}

const effective = g =>
    Object.fromEntries(
        SIDES.map(side => [
            side,
            g.sockets[side].map((s, k) => (g.override?.[side]?.[k] === 'closed' ? null : (g.override?.[side]?.[k] ?? s))),
        ]),
    );
const meet = (a, b) => a.every((x, k) => (x === null) === (b[k] === null) && (!x || (x.level === b[k].level && x.width === b[k].width)));

function rng(seed) {
    let a = seed >>> 0 || 1;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A layout of set `set` from `st` (the generate route's body), or { error, connection }. */
export function generate(set, st) {
    const [w, h] = st.slots,
        rand = rng(st.seed),
        cands = [];
    for (const g of set.geomorphs)
        for (const mirror of g.no_mirror ? [false] : [false, true])
            for (let turn = 0; turn < 4; turn++)
                cands.push({ id: g.id, turn, mirror, s: turnSockets(effective(g), turn, mirror), weight: g.weight ?? 1 });
    const outer = (x, y, side) => {
        const at = e => e && e.side === side && e.index === (side === 'n' || side === 's' ? x : y);
        const edge = { n: y === h - 1, s: y === 0, e: x === w - 1, w: x === 0 }[side];
        return edge ? (at(st.entrance) || at(st.exit) ? 'open' : 'closed') : null;
    };
    const grid = new Map(),
        locked = new Map((st.locked ?? []).map(l => [`${l.x},${l.y}`, l]));
    const fitsAt = (x, y, c) => {
        for (const side of SIDES) {
            const o = outer(x, y, side);
            if (o === 'closed' && c.s[side].some(Boolean)) return false;
            if (o === 'open' && !c.s[side].some(Boolean)) return false;
        }
        const wn = grid.get(`${x - 1},${y}`),
            sn = grid.get(`${x},${y - 1}`),
            en = grid.get(`${x + 1},${y}`),
            nn = grid.get(`${x},${y + 1}`);
        return (!wn || meet(wn.s.e, c.s.w)) && (!sn || meet(sn.s.n, c.s.s)) && (!en || meet(en.s.w, c.s.e)) && (!nn || meet(nn.s.s, c.s.n));
    };
    for (const [k, l] of locked)
        grid.set(
            k,
            cands.find(c => c.id === l.id && c.turn === l.turn && c.mirror === !!l.mirror),
        );
    const order = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!locked.has(`${x},${y}`)) order.push([x, y]);
    let steps = 0;
    const fill = n => {
        if (n === order.length) return true;
        if (++steps > 200000) return false;
        const [x, y] = order[n];
        const pool = cands.map(c => ({ c, r: rand() ** (1 / c.weight) })).sort((a, b) => b.r - a.r);
        for (const { c } of pool) {
            if (!fitsAt(x, y, c)) continue;
            grid.set(`${x},${y}`, c);
            if (fill(n + 1)) return true;
            grid.delete(`${x},${y}`);
        }
        return false;
    };
    if (!fill(0)) return { error: 'the set has no geomorph that fits', connection: { a: order[0], b: null, side: 'n' } };
    const slots = [];
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const c = grid.get(`${x},${y}`);
            slots.push({ x, y, id: c.id, turn: c.turn, mirror: c.mirror, level: 0 });
        }
    return {
        layout: { set: set.name, size: set.size, seed: st.seed, settings: st, entrance: st.entrance, exit: st.exit, slots, links: [] },
    };
}

/** Answers the geomorph routes in editor `ed`'s page from memory, when its engine has none. Returns whether it did. */
export async function mockGeomorphs(ed) {
    const has = await ed.eval(async () => {
        // biome-ignore lint/plugin: the check's own question to the engine, from the page
        const r = await fetch('/api/geomorphs', { headers: { 'X-Landscaper': '1' } });
        return r.ok && (r.headers.get('Content-Type') ?? '').includes('json');
    });
    if (has) return false;
    const sets = new Map();
    const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await ed.page.route(/\/api\/geomorph/, async route => {
        const req = route.request(),
            url = new URL(req.url()),
            q = url.searchParams,
            path = url.pathname;
        if (path === '/api/geomorphs')
            return json(route, {
                sets: [...sets.values()].map(s => ({ name: s.name, size: s.size, kind: s.kind, count: s.geomorphs.length })),
            });
        const set = sets.get(q.get('set'));
        if (path === '/api/geomorph-set') return set ? json(route, set) : json(route, { error: 'no such set' }, 404);
        if (path === '/api/geomorph' && req.method() === 'GET') {
            const g = set?.geomorphs.find(x => x.id === q.get('id'));
            if (!g) return json(route, { error: 'no such geomorph' }, 404);
            const { ground, ...geomorph } = g;
            return json(route, { geomorph, ground });
        }
        if (path === '/api/geomorph-save') {
            const b = JSON.parse(req.postData()),
                name = q.get('set'),
                id = q.get('id');
            const s = sets.get(name) ?? {
                format: 1,
                name,
                size: b.size,
                kind: b.kind,
                roof: b.roof,
                clearance: b.clearance ?? null,
                geomorphs: [],
            };
            if (s.size !== b.size || s.kind !== b.kind)
                return json(route, { error: `${name} holds ${s.size}-tile ${s.kind} geomorphs` }, 400);
            const sockets = await ed.page.evaluate(
                async ({ ground, roof }) => {
                    const g = await import('/js/geomorph.js');
                    return g.readSockets(g.readGround(ground), roof, 0);
                },
                { ground: b.ground, roof: b.roof },
            );
            const g = {
                id,
                name: b.name,
                weight: b.weight ?? 1,
                no_mirror: !!b.no_mirror,
                base: 0,
                sockets,
                override: b.override ?? null,
                palette: b.palette,
                lists: b.lists,
                ground: b.ground,
            };
            s.geomorphs = [...s.geomorphs.filter(x => x.id !== id), g];
            sets.set(name, s);
            const { ground: _, ...geomorph } = g;
            return json(route, { geomorph });
        }
        if (path === '/api/geomorph-generate') {
            if (!set) return json(route, { error: 'no such set' }, 404);
            const r = generate(set, JSON.parse(req.postData()));
            return r.error ? json(route, r, 422) : json(route, r);
        }
        return json(route, { error: 'not in the mock' }, 404);
    });
    return true;
}
