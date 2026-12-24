// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The flames, smoke and glows a picture lacks of what stands in an area. The editor's view (look_around, review_area) draws the
// particles of the models it can (js/emitters.js); the engine's own picture (look_in_game) draws none. Some the game doesn't show
// either: an object's baked into the ground, and a flame that burns only in another state than its placeable's.

import { emitterOf, lookOf, runsIn, stateOf } from '../js/emitters.js';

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

/** For an answer: what gives off particles that its pictures don't show, among area `a`'s objects and things and an import's `own`, of
 *  those `seen` lets through. `drawn`: the pictures are the editor's view, which draws most of them. */
export async function leftOutEffects(lib, a, own, { seen = () => true, drawn = false } = {}) {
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
        const all = (model && (await lib.model(model).catch(() => null))?.effects) || [];
        const state =
            s.kind && all.length
                ? stateOf(s, await lib.blueprintState?.(s.kind, s.blueprint || s.resref || ''), a.originals?.edited?.[s.key])
                : 'default';
        const runs = all.filter(e => runsIn(e, state));
        const name = (effects, why) => {
            if (!effects.length) return;
            const key = `${s.of}:${why}`;
            if (!by.has(key))
                by.set(key, {
                    of: s.of,
                    what: [...new Set(effects.map(e => lookOf(e.texture)))].join(', '),
                    count: 0,
                    at: [],
                    ...(why && { [why]: true }),
                });
            const e = by.get(key);
            e.count++;
            if (e.at.length < PLACES) e.at.push([round(s.x), round(s.y)]);
        };
        if (s.baked) name(all, 'baked');
        else {
            name(drawn ? runs.filter(e => !emitterOf(e)) : runs, '');
            // (one that runs in no way it could be placed here is no news)
            const lit = all.filter(e => !runs.includes(e) && (e.states.includes('default') || e.states.includes('on')));
            name(lit, state === 'still' && lit.some(e => e.states.includes('default')) ? 'static' : 'unlit');
        }
    }
    const list = [...by.values()];
    if (!list.length) return {};
    const notes = [];
    if (list.some(e => !e.baked && !e.static && !e.unlit))
        notes.push(
            drawn
                ? 'The game shows particles of these that no picture here can.'
                : 'This picture draws no particles, so a torch looks unlit in it. The game does draw these, and look_around shows them.',
        );
    if (list.some(e => e.baked))
        notes.push(
            '`baked`: the game shows none for these: baking an object leaves its particles out. Place it again with `baked: false`, or as a placeable.',
        );
    if (list.some(e => e.static))
        notes.push('`static`: the game shows none for these: it animates no static placeable. Set its field `Static` to 0 and it burns.');
    if (list.some(e => e.unlit))
        notes.push(
            '`unlit`: the game shows none for these: they start unlit. Set their fields to { "AnimationState": 4, "Static": 0 } and they burn.',
        );
    return { effects_not_drawn: list, effects_note: notes.join(' ') };
}
