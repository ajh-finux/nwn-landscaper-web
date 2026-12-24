// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Bridges (Draw > Bridge): a deck from one bank to the other, `{ id, from: [x, y], to: [x, y], via?: [[x, y], ...], width, deck,
// style, rails, arches?, textures? }` in area metres; `via`, the points it bends through (bridgeline.js). The engine models them (its bridge.rs: planks on posts, a stone arch or a rope bridge, with rails, parapets
// or handrails), bakes them
// into the tiles they cross and has creatures walk the deck (NWNX WalkLayers where there is ground to walk under it); this
// file holds what the editor checks and asks the engine for. `deck` is the deck's height: its ends ramp to it from the
// ground at each end (the engine's Bridge::height_along). A kit's may be null: it slopes straight from bank to bank.

import { patchAge } from './area.js';
import { bendMin, bridgeLine } from './bridgeline.js';

/** A deck's width (m): 2 at least, room for one medium creature between the rails, and at most the engine's 10. A new one is 4,
 *  room for two to pass (scatter.md, Walkable tops). */
export const BRIDGE_WIDTH_MIN = 2;
export const BRIDGE_WIDTH_MAX = 10;
export const BRIDGE_WIDTH_DEFAULT = 4;
/** A bridge's length (m) at least, end to end. */
export const BRIDGE_LENGTH_MIN = 2;
/** At most this many bridges an area. */
export const BRIDGES_MAX = 64;
/** The styles the engine always builds; a server's kits (`kit:<id>`, `GET /api/bridge-kits`) come after them. */
export const BRIDGE_STYLES = ['planks', 'arch', 'rope'];

/** The most points a bridge may bend through (the engine's MAX_BENDS). */
export const BRIDGE_BENDS_MAX = 16;
/** The most arches a stone bridge may have, side by side on piers (the engine's MAX_ARCHES). */
export const BRIDGE_ARCHES_MAX = 8;
/** A rope bridge hangs from bank to bank: its deck height is not used. */
export const hangs = style => style === 'rope';
/** A kit's style: `kit:` and the kit's id. */
const KIT = /^kit:[A-Za-z0-9_.-]{1,64}$/;
/** Whether `style` is a style a bridge can have: one of BRIDGE_STYLES, or a kit's (one this server lacks builds as planks). */
export const bridgeStyle = style => BRIDGE_STYLES.includes(style) || (typeof style === 'string' && KIT.test(style));
/** Whether `style` is a kit's. */
export const isKit = style => String(style).startsWith('kit:');
/** The parts of a bridge of each style that take a texture of their own (`textures: { deck, wood, stone, rope }`, each a game's
 *  or hak's texture by name): `[part, label, the style's own, the words its picker first looks for]`, as the engine's bridge.rs
 *  builds them. A kit's pieces keep theirs. */
export const TEXTURE_PARTS = {
    planks: [
        ['deck', 'Deck', 'tin01_plank', ['plank', 'wood']],
        ['wood', 'Wood', 'tcm02_wood01', ['wood', 'plank']],
    ],
    arch: [
        ['deck', 'Paving', 'tcm02_cobble01', ['cobble', 'paving', 'floor', 'stone']],
        ['stone', 'Stone', 'trm02_wall01', ['wall', 'stone', 'brick']],
    ],
    rope: [
        ['deck', 'Slats', 'tin01_plank', ['plank', 'wood']],
        ['rope', 'Rope', 'plc_rope01', ['rope']],
        ['wood', 'Posts', 'tcm02_wood01', ['wood', 'log']],
    ],
};
/** The parts of style `style` that take a texture: none for a kit. */
export const textureParts = style => TEXTURE_PARTS[style] ?? [];
/** A texture's name as the game's are: up to 16 letters, digits and _, lower case. */
export const TEXTURE_NAME = /^[a-z0-9_]{1,16}$/;
const PARTS = ['deck', 'wood', 'stone', 'rope'];
/** The highest surfacemat.2da row a bridge's footsteps can be (heightmap.rs MAX_SURFACE). */
export const SURFACE_MAX = 255;

/** What the engine's ramps rise a metre (heightmap.rs BRIDGE_RAMP). */
export const BRIDGE_RAMP = 0.35;
/** How near (m) a rope bridge comes to the ground under it where it hangs (heightmap.rs ROPE_CLEAR). */
const ROPE_CLEAR = 0.5;
/** The steps (m) along a bridge at which the editor gives the engine the ground under it. */
const PROFILE_STEP = 0.5;

const metres = v => Math.round(v * 1000) / 1000;
const finite = v => typeof v === 'number' && Number.isFinite(v);
const point = p => Array.isArray(p) && p.length === 2 && p.every(finite);

/** Bridge `b`'s length (m), along its middle line round its bends. */
export function bridgeLength(b) {
    return bridgeLine(b).length;
}

/** Throws when `b` isn't a bridge an area can hold, saying why. */
export function checkBridge(b) {
    if (!b || typeof b !== 'object') throw new Error('a bridge is { from, to, width, deck, style, rails }');
    if (!point(b.from) || !point(b.to)) throw new Error("a bridge's ends are [x, y] in metres");
    if (b.via !== undefined && !(Array.isArray(b.via) && b.via.length <= BRIDGE_BENDS_MAX && b.via.every(point)))
        throw new Error(`a bridge bends through up to ${BRIDGE_BENDS_MAX} points [x, y]`);
    if (bridgeLength(b) < BRIDGE_LENGTH_MIN)
        throw new Error(`a bridge is at least ${BRIDGE_LENGTH_MIN} m long: drag from one bank to the other`);
    if (!finite(b.width) || b.width < BRIDGE_WIDTH_MIN || b.width > BRIDGE_WIDTH_MAX)
        throw new Error(`a bridge is ${BRIDGE_WIDTH_MIN} to ${BRIDGE_WIDTH_MAX} m wide`);
    if (b.via?.length && bridgeLine(b).tightest() < bendMin(b.width))
        throw new Error(
            `a bend is too tight for a bridge ${b.width} m wide (its middle at least ${bendMin(b.width).toFixed(1)} m from the inside of each bend): move its bend points apart`,
        );
    if (!(b.deck === null && isKit(b.style)) && (!finite(b.deck) || Math.abs(b.deck) > 1000))
        throw new Error("a bridge's deck height is in metres");
    if (!bridgeStyle(b.style)) throw new Error(`a bridge's style is ${BRIDGE_STYLES.join(', ')} or kit:<id> of a kit`);
    if (typeof b.rails !== 'boolean') throw new Error('a bridge has rails or not');
    if (b.arches !== undefined && !(Number.isInteger(b.arches) && b.arches >= 1 && b.arches <= BRIDGE_ARCHES_MAX))
        throw new Error(`a stone bridge has 1 to ${BRIDGE_ARCHES_MAX} arches`);
    if (b.turn !== undefined && typeof b.turn !== 'boolean') throw new Error("a bridge's deck is turned or not");
    if (b.surface !== undefined && b.surface !== null && !(Number.isInteger(b.surface) && b.surface >= 0 && b.surface <= SURFACE_MAX))
        throw new Error(`a bridge's footsteps are a surfacemat.2da row, 0 to ${SURFACE_MAX}`);
    if (b.age !== undefined && !(b.age && typeof b.age === 'object' && !Array.isArray(b.age)))
        throw new Error("a bridge's age is { wear, moss, ivy, seed }");
    if (b.textures !== undefined) {
        if (!b.textures || typeof b.textures !== 'object' || Array.isArray(b.textures))
            throw new Error("a bridge's textures are { deck, wood, stone, rope }");
        for (const [part, name] of Object.entries(b.textures)) {
            if (!PARTS.includes(part)) throw new Error(`a bridge's textures are ${PARTS.join(', ')}, not ${part}`);
            // (empty: the style's own, left out of its record)
            if (typeof name !== 'string' || (name !== '' && !TEXTURE_NAME.test(name)))
                throw new Error(`a bridge's ${part} texture is a texture's name: up to 16 letters, digits and _`);
        }
    }
}

/** What years have done to bridge `b` as its record keeps it (area.js patchAge; none of an object's states), its seed its id's until it
 *  has one: undefined as new. */
function agedRecord(b) {
    const o = { id: b.id };
    patchAge(o, { ...b.age, state: '' });
    if (o.age && b.id == null && b.age.seed === undefined) delete o.age.seed;
    return o.age;
}

/** Bridge `b` as an area keeps it: its numbers to the millimetre, its fields alone (and its id, when it has one). */
export function bridgeRecord(b) {
    const age = b.age && agedRecord(b);
    return {
        ...(b.id != null && { id: b.id }),
        from: b.from.map(metres),
        to: b.to.map(metres),
        // (only when it bends: a record without it is straight, as before there were bends)
        ...(b.via?.length && { via: b.via.map(p => p.map(metres)) }),
        width: metres(b.width),
        deck: b.deck === null ? null : metres(b.deck),
        style: b.style,
        rails: b.rails,
        // (a stone bridge's, when more than one: a record without it is one arch, as before there were piers)
        ...(b.style === 'arch' && b.arches > 1 && { arches: b.arches }),
        // (only those it has, in one order, so the same bridge is always the same record and the same model to ask for)
        ...(PARTS.some(p => b.textures?.[p]) && {
            textures: Object.fromEntries(PARTS.filter(p => b.textures[p]).map(p => [p, b.textures[p]])),
        }),
        // (each only when set: a record without them lays its deck as the engine reads its texture, with its style's footsteps)
        ...(b.turn === true && !isKit(b.style) && { turn: true }),
        ...(Number.isInteger(b.surface) && { surface: b.surface }),
        ...(age && { age }),
    };
}

/** The deck's default height for ends `from` and `to`: level with the higher bank. */
export function defaultDeck(area, from, to) {
    return metres(Math.max(area.groundAt(from[0], from[1]), area.groundAt(to[0], to[1])));
}

/** Whether area point (x, y) is in a chasm (nothing stands there). */
function inChasm(area, x, y) {
    if (!area.chasm || area.beyond(x, y)) return false;
    const { i, j } = area.sampleAt(x, y);
    return area.isChasm(i, j);
}

/** The ground's height at area point (x, y), or with `water` the water's surface there where that is higher. */
function under(area, x, y, water) {
    const g = area.groundAt(x, y);
    if (!water || area.beyond(x, y)) return g;
    const { i, j } = area.sampleAt(x, y),
        l = area.surfaceLevel?.[j * area.nx + i];
    return Number.isFinite(l) ? Math.max(g, l) : g;
}

/** The ground's heights along bridge `b`'s middle, every PROFILE_STEP or so from end to end (null in a chasm): what the engine
 *  stands its posts and arch on when it models it for the view. A rope bridge's are the water's surface where that is higher
 *  between its ends, as the engine keeps the rope clear of it. */
export function groundProfile(area, b) {
    const len = bridgeLength(b),
        n = Math.max(1, Math.ceil(len / PROFILE_STEP));
    const out = [];
    const line = bridgeLine(b);
    for (let k = 0; k <= n; k++) {
        const [x, y] = line.at((len * k) / n);
        out.push(inChasm(area, x, y) ? null : Math.round(under(area, x, y, hangs(b.style) && k > 0 && k < n) * 100) / 100);
    }
    return out;
}

/** The engine's request for bridge `b`'s model over `area`'s ground as it is now (`GET /api/bridge`). A kit's pieces stand on
 *  nothing but its banks, so it is sent the ends alone: ground edited under its middle doesn't ask for the model again. */
export function bridgeQuery(area, b) {
    // (its footsteps don't change its model)
    const { id: _, surface: __, ...fields } = bridgeRecord(b);
    const all = groundProfile(area, b),
        ground = isKit(b.style) ? [all[0], all.at(-1)] : all;
    return `/api/bridge?b=${encodeURIComponent(JSON.stringify({ ...fields, ground }))}`;
}

/** Area point (x, y) in bridge `b`'s frame: metres along its middle line from `from`, and across it (left positive). */
export function bridgeFrame(b, x, y) {
    const line = bridgeLine(b);
    return { ...line.frame(x, y), len: line.length };
}

/** The bridge of `list` whose deck covers area point `p` (a metre round it), the last drawn first; null when none. */
export function bridgeAt(list, p) {
    for (let k = list.length - 1; k >= 0; k--) {
        const b = list[k],
            f = bridgeFrame(b, p.x, p.y);
        if (f.along >= -1 && f.along <= f.len + 1 && Math.abs(f.across) <= b.width / 2 + 1) return b;
    }
    return null;
}

/** The ground at bridge `b`'s two ends: the banks its ramps start from (the engine's Bridge::z). */
export function bankHeights(area, b) {
    const banks = [area.groundAt(b.from[0], b.from[1]), area.groundAt(b.to[0], b.to[1])];
    if (hangs(b.style)) banks.rope = ropeHang(b, banks, groundProfile(area, b));
    return banks;
}

/** How rope bridge `b` hangs over `profile` (groundProfile's), as the engine fits it (heightmap.rs fit_rope): `hang`, the
 *  banks' edges as fractions of its length (the last steps from each end whose ground is within ROPE_CLEAR of the straight
 *  line, its ends when none is farther below), and `sag` at the middle between them, a twelfth of that span at most, less where
 *  its ends would be steeper than a ramp or the ground below comes near. */
export function ropeHang(b, [a, z], profile) {
    const len = bridgeLength(b),
        n = Math.max(1, Math.ceil(len / 0.5)),
        last = profile.length - 1;
    // What is under step k, against the straight line: chord - ground, null for nothing (as the engine's preview reads the
    // profile: a chasm half a step either side is nothing).
    const below = k => {
        const u = k / n,
            at = Math.min(u * last, last),
            i = Math.floor(at),
            t = at - i,
            [g0, g1] = [profile[i], profile[Math.min(i + 1, last)]];
        const g = g0 != null && g1 != null ? g0 + (g1 - g0) * t : g0 != null && t < 0.5 ? g0 : g1 != null && t >= 0.5 ? g1 : null;
        return g == null ? null : a + (z - a) * u - g;
    };
    const drops = k => {
        const d = below(k);
        return d == null || d > ROPE_CLEAR;
    };
    let k0 = 0,
        k1 = n;
    for (let k = 1; k < n; k++)
        if (drops(k)) {
            k0 = k - 1;
            break;
        }
    for (let k = n - 1; k > 0; k--)
        if (drops(k)) {
            k1 = k + 1;
            break;
        }
    const span = (len * (k1 - k0)) / n;
    let sag = Math.min(span / 12, Math.max(((BRIDGE_RAMP - Math.abs(z - a) / Math.max(len, 1e-6)) * span) / 4, 0));
    for (let k = k0 + 1; k < k1; k++) {
        const v = (k - k0) / (k1 - k0),
            d = below(k);
        if (d != null) sag = Math.min(sag, Math.max(d - ROPE_CLEAR, 0.25) / (4 * v * (1 - v)));
    }
    return { sag, hang: [k0 / n, k1 / n] };
}

/** The deck's height `s` metres along bridge `b` from `from`, its banks at heights `banks`, as the engine builds it
 *  (heightmap.rs Bridge::height_along): planks and arches ramp from each bank at BRIDGE_RAMP to `deck` and are level between,
 *  or slope straight from bank to bank when the ramps can't reach it or there is no deck; a kit is level at its deck, else
 *  straight. A style this editor doesn't know slopes straight. */
export function deckAlong(b, s, banks) {
    const len = bridgeLength(b),
        [a, z] = banks,
        d = finite(b.deck) ? b.deck : null,
        k = BRIDGE_RAMP;
    s = Math.min(Math.max(s, 0), len);
    const straight = a + ((z - a) * s) / Math.max(len, 1e-6);
    if (isKit(b.style)) return d ?? straight;
    if (hangs(b.style)) {
        // Without the ground below (bankHeights fits it), the most it can be, from end to end.
        const { sag, hang } = banks.rope ?? {
                sag: Math.min(len / 12, Math.max(((k - Math.abs(z - a) / Math.max(len, 1e-6)) * len) / 4, 0)),
                hang: [0, 1],
            },
            v = (s / Math.max(len, 1e-6) - hang[0]) / Math.max(hang[1] - hang[0], 1e-6);
        return v >= 0 && v <= 1 ? straight - sag * 4 * v * (1 - v) : straight;
    }
    if (d === null || !BRIDGE_STYLES.includes(b.style)) return straight;
    if (d >= a && d >= z) return Math.min(d, a + k * s, z + k * (len - s));
    if (d <= a && d <= z) return Math.max(d, a - k * s, z - k * (len - s));
    if ((Math.abs(d - a) + Math.abs(d - z)) / k <= len) {
        const ramp = (e, fromEnd) => Math.sign(e - d) * Math.max(Math.abs(e - d) - k * fromEnd, 0);
        return d + ramp(a, s) + ramp(z, len - s);
    }
    return straight;
}

/** Bridge `b`'s deck outline in 3D, closed: along each side every `step` m or so at the deck's height there (deckAlong), so its
 *  ramps show, and across each end. */
export function deckOutline(b, banks, step = 1) {
    const line = bridgeLine(b),
        len = line.length,
        n = Math.max(1, Math.ceil(len / step));
    const side = t =>
        Array.from({ length: n + 1 }, (_, i) => {
            const s = (len * i) / n,
                [x, y] = line.at(s, t);
            return { x, y, z: deckAlong(b, s, banks) };
        });
    const right = side(-b.width / 2),
        left = side(b.width / 2).reverse();
    return [...right, ...left, right[0]];
}

/** Under this height (m) an object is small, ground cover a person sees over (the engine's plants.rs LARGE_FROM). */
export const SMALL_BELOW = 1.5;
/** A small object whose top comes this near (m) a deck over it goes: no one walks there, and plants show through its sides. */
const SMALL_ROOM = 2.5;
/** How far (m) under a deck's top its underside may reach (beams, an arch's slab): a large object above it is in the deck. */
const DECK_DEPTH = 0.5;
/** How far (m) past a deck's sides and ends a small object goes too, so leaves beside it don't lean through its edge. */
const SMALL_BESIDE = 0.5;
/** An object raised off the ground whose foot is this near (m) the deck or above stands on it, and stays. */
const ON_DECK = 0.25;

/** The ids of `area`'s objects bridge `b` takes away when laid or moved: small ones (plants, scattered stones) under or
 *  beside its deck where its deck is low over them, and large ones only where they reach into the deck; none stood on it.
 *  `sizeOf(o)`: object
 *  `o`'s `{ bottom, top, reach }`: its height over its origin and how far its foot reaches across (m, scaled), or null when not known (then left). */
export function clearedBy(area, b, sizeOf) {
    const line = bridgeLine(b),
        len = line.length,
        banks = bankHeights(area, b),
        out = [];
    for (const o of area.objects) {
        // (never an imported tile's piece, a walked-on top or one kept at its height: ground and floors, not things on them)
        if (o.walkTop || o.fixed || String(o.model).startsWith('@import:')) continue;
        const size = sizeOf(o);
        if (!size) continue;
        const small = size.top - size.bottom < SMALL_BELOW,
            beside = small ? SMALL_BESIDE : Math.max(size.reach, 0),
            { along, across } = line.frame(o.x, o.y);
        if (along < -beside || along > len + beside || Math.abs(across) > b.width / 2 + beside) continue;
        const deck = deckAlong(b, along, banks);
        // (raised off the ground onto the deck: one where the deck lies on the ground is the ground's)
        if (o.z + size.bottom >= deck - ON_DECK && o.z > area.groundAt(o.x, o.y) + ON_DECK) continue;
        if (o.z + size.top > deck - (small ? SMALL_ROOM : DECK_DEPTH)) out.push(o.id);
    }
    return out;
}
