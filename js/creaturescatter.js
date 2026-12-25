// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Scatter's Creatures mode as a stroke's points apply it (commands.js scatterAt): placed creatures (Things of kind `creature`)
// strewn under the brush, or Shift's erase of them. Plain area logic, nothing from the page, so a stroke replays the same.

import * as dm from './dmath.js';

/** Creatures per 100 m² at most, and by default. Each is a game object with its own AI, perception and pathing every heartbeat,
 *  so a field of them costs the server what scenery never does: one per 100 m² is a creature every 10 m. */
export const CREATURE_DENSITY_MAX = 1;
export const CREATURE_DENSITY = 0.2;
/** The most creatures one stroke places: a herd, not a crowd, however long the drag. */
export const CREATURE_CAP = 20;
/** Metres round a creature that must be walkable dry ground, and that it keeps from other things. */
const FOOT = 0.75;
/** Metres a creature keeps from an object that blocks walking, at the object's scale. */
const CLEAR = 1.5;

/** Whether a creature can stand at (x, y): inside the area (things can't stand on the band), on walkable dry ground (not steep,
 *  rock, chasm or water: Area.firmAt) there and round it. */
export function creatureFits(area, x, y) {
    if (x < FOOT || y < FOOT || x > area.sizeX - FOOT || y > area.sizeY - FOOT) return false;
    for (const [dx, dy] of [
        [0, 0],
        [FOOT, 0],
        [-FOOT, 0],
        [0, FOOT],
        [0, -FOOT],
    ])
        if (!area.firmAt(x + dx, y + dy)) return false;
    return true;
}

/** Stroke `cmd`'s point `p` in Creatures mode: a few tries at a random point in the brush, each a new creature of the mix
 *  (`cmd.creatures`: [{ blueprint, label?, name?, fields?, share? }], picked by `pick`, commands.js pickWeighted) with a random
 *  facing, kept when it fits, no creature is nearer than the density's spacing and the stroke has placed fewer than its cap
 *  (`state.placed` counts them). Shift's `erase`: the creatures under the brush go, but those in `keep`. Adds to `out.things` and
 *  `out.thingsRemoved`. */
export function creaturesAt(area, cmd, p, radius, rand, out, state, pick, keep) {
    if (cmd.erase) {
        const gone = new Set(
            area.things.filter(t => t.kind === 'creature' && !keep?.has(t.id) && dm.hypot(t.x - p.x, t.y - p.y) <= radius),
        );
        if (gone.size) {
            area.things = area.things.filter(t => !gone.has(t));
            out.thingsRemoved.push(...gone);
        }
        return;
    }
    const mix = Array.isArray(cmd.creatures) ? cmd.creatures.filter(c => /^[a-z0-9_]{1,16}$/i.test(c?.blueprint ?? '')) : [];
    if (!mix.length) return;
    const cap = Math.min(Number.isInteger(cmd.cap) ? cmd.cap : CREATURE_CAP, CREATURE_CAP),
        density = Math.min(Math.max(+cmd.density || CREATURE_DENSITY, 0.01), CREATURE_DENSITY_MAX),
        spacing = Math.sqrt(100 / density);
    state.placed ??= 0;
    for (let k = 0; k < 4 && state.placed < cap; k++) {
        const a = rand() * Math.PI * 2,
            d = radius * Math.sqrt(rand());
        const x = Math.round((p.x + dm.cos(a) * d) * 1000) / 1000,
            y = Math.round((p.y + dm.sin(a) * d) * 1000) / 1000;
        if (!creatureFits(area, x, y)) continue;
        if (area.things.some(t => dm.hypot(t.x - x, t.y - y) < (t.kind === 'creature' ? spacing : FOOT))) continue;
        if (area.objects.some(o => o.solid !== false && dm.hypot(o.x - x, o.y - y) < CLEAR * (o.scale ?? 1))) continue;
        const c = pick(mix, rand());
        const t = {
            id: area.nextThingId++,
            kind: 'creature',
            blueprint: c.blueprint,
            x,
            y,
            bearing: Math.round(rand() * Math.PI * 2000) / 1000,
            ...(c.label && { label: c.label }),
            ...(c.name && { name: c.name }),
            ...(c.fields && { fields: structuredClone(c.fields) }),
        };
        area.things.push(t);
        out.things.push(t);
        state.placed++;
    }
}
