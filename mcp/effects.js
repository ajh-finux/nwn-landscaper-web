// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames, smoke and glows of what stands in an area: particles of the models, which no picture here has. An AI that sees a
// torch without its flame should know whether the game shows one.

/** What a particle texture looks like, by its name; the game's own first. */
const LOOKS = [
    [/flame|fire|lava|cndl/, 'flame'],
    [/smoke/, 'smoke'],
    [/fog|mist|cloud/, 'mist'],
    [/splash|ripple|rain|water|bubble/, 'water'],
    [/spark/, 'sparks'],
    [/flare|shaft|star|glow|ring|dot/, 'light'],
];
const lookOf = texture => LOOKS.find(([is]) => is.test(texture))?.[1] ?? 'particles';

/** How far a shot shows a flame worth naming (m), and the places named of each kind of thing. */
const SEEN = 60;
const PLACES = 5;

const round = v => Math.round(v * 10) / 10;

/** Whether `p` is in front of one of `shots` ({ from, to, fov }, `aspect` wide): seen from above, walls and hills not counted. */
export function inShots(p, shots, aspect) {
    return shots.some(({ from, to, fov = 60 }) => {
        const [dx, dy, px, py] = [to.x - from.x, to.y - from.y, p.x - from.x, p.y - from.y];
        const far = Math.hypot(px, py);
        if (far > SEEN) return false;
        const half = Math.atan(Math.tan((fov * Math.PI) / 360) * aspect);
        return far < 1 || (px * dx + py * dy) / (far * Math.hypot(dx, dy) || 1) >= Math.cos(half);
    });
}

/** For an answer: what gives off particles among area `a`'s objects and things and an import's `own`, of those `seen` lets through. */
export async function leftOutEffects(lib, a, own, seen = () => true) {
    const standing = [
        ...a.objects
            .filter(o => !String(o.model).startsWith('@'))
            .map(o => ({ of: `object ${o.model}`, model: o.model, x: o.x, y: o.y, baked: o.baked !== false })),
        ...[...a.things, ...own]
            .filter(t => (t.kind === 'placeable' || t.kind === 'door') && Number.isFinite(t.x))
            .map(t => ({ of: `${t.kind} ${t.blueprint || t.resref || t.model}`, kind: t.kind, ...t })),
    ].filter(seen);
    const by = new Map();
    for (const s of standing) {
        const model = s.model || (s.kind && (await lib.blueprintModel(s.kind, s.blueprint || s.resref || '')));
        const effects = (model && (await lib.model(model).catch(() => null))?.effects) || [];
        if (!effects.length) continue;
        const key = `${s.of}:${!!s.baked}`;
        if (!by.has(key))
            by.set(key, {
                of: s.of,
                what: [...new Set(effects.map(e => lookOf(e.texture)))].join(', '),
                count: 0,
                at: [],
                ...(s.baked && { baked: true }),
            });
        const e = by.get(key);
        e.count++;
        if (e.at.length < PLACES) e.at.push([round(s.x), round(s.y)]);
    }
    const list = [...by.values()];
    if (!list.length) return {};
    const notes = ['No picture here draws particles, so a torch looks unlit in them. The game does draw these.'];
    if (list.some(e => e.baked))
        notes.push('`baked`: not these: baking an object leaves its particles out. Place it again with `baked: false`, or as a placeable.');
    return { effects_not_drawn: list, effects_note: notes.join(' ') };
}
