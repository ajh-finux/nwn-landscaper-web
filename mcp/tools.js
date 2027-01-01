// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The tools an AI uses in a live session: each one's input as a zod shape, which is both the schema its MCP client sees and the
// check `run` makes of what it is given (callTool), so the two can't disagree; and what it does. Places are absolute metres:
// `x` east and `y` north from the area's south-west corner. An edit answers `{ changed, seq, error }` (the log's number of the
// command once the engine took it) and a short summary of what changed.

import * as z from 'zod';
import { SPACING, VOID_BELOW, patchAge, setTilt, setScale, setRaise, RAISE_MAX, SIZED_THINGS } from '../js/area.js';
import { ageCommand } from '../js/aged.js';
import { ROOF_MAX, ROOF_MIN, digFloor } from '../js/roof.js';
import { standsAt } from '../js/footing.js';
import { setLevel } from '../js/pads.js';
import { recordChanges } from '../js/commands.js';
import { CREATURE_CAP, CREATURE_DENSITY, CREATURE_DENSITY_MAX } from '../js/creaturescatter.js';
import { fingerprint } from '../js/share.js';
import { TERRAIN_STARTERS } from '../js/starters.js';
import { makeArea, START_GROUPS, startOf, startPaints, startSize } from '../js/makearea.js';
import { drawMap, VIEW_MAX, VIEW_SIZE } from './mapview.js';
import { exportProgressOf } from '../js/exportjob.js';
import { Consent, REPLACE } from './consent.js';
import { inShots, leftOutEffects } from './effects.js';
import { inspect } from './inspect.js';
import { TURN, turnOf, turnedId } from '../js/turn.js';
import { COVER_FULL, KINDS as COVERS } from '../js/cover.js';
import { newGroupId } from '../js/groups.js';
import { byKind, leadsAway, originalsOf, placedOriginals, transitions } from './originals.js';
import { cliffTilesUnder, countKinds, isImport, piecesOf } from './pieces.js';
import { Looker } from './look.js';
import { TILE } from '../js/area.js';
import { LIGHT_COLORS, LIGHT_PRESETS, lightKind, litTiles } from '../js/lights.js';
import { CLIFF_SLOPE, distances, ruleWeights, sampleBits, slopes } from '../js/rules.js';
import { AREA_LIVE_HEAVY, FILL_KINDS, fillLookups, liveOf, WINDS } from '../js/ambience.js';
import { BUILT, originalGround, SURFACES, surfaceName } from './ground.js';
import { bandStreaks, emptyCells, gameCheckBody, inRock, offGround, reviewShots, steepFaces } from './review.js';
import { rampStops, tilesMayShut } from './ways.js';
import { imageOf, KEPT_MAX, picturePath, picturesOf, SHOWN_MAX, SHOWN_SIDE } from './references.js';
import { newPictureId, NOTE_MAX, PICTURES_MAX } from '../js/pictures.js';
import {
    customLook,
    GRASS,
    installedSkies,
    PRESETS,
    setInstalledSkies,
    startedFrom,
    WATER_LOOKS,
    waterLook,
    withLook,
} from '../js/atmosphere.js';
import {
    BRIDGE_WIDTH_DEFAULT,
    BRIDGE_ARCHES_MAX,
    BRIDGE_BENDS_MAX,
    BRIDGE_WIDTH_MAX,
    BRIDGE_WIDTH_MIN,
    bridgeRecord,
    bridgeStyle,
    defaultDeck,
    isKit,
    TEXTURE_NAME,
} from '../js/bridges.js';
import {
    GATE_KINDS,
    GATES_MAX,
    PALISADE_HEIGHT_MAX,
    BRIGHTNESS_MAX,
    BRIGHTNESS_MIN,
    TEXTURES_MAX,
    WALL_CAPS,
    WALL_HEIGHT_MIN,
    WALL_POINTS_MAX,
    WALL_SETS,
    WALL_STYLES,
    wallMaterial,
    heightDefault,
    joinAt,
    nearestOnWall,
    nextGateId,
    wallRecord,
    withGate,
} from '../js/walls.js';
import { readFile } from 'node:fs/promises';
import { descentPlan } from '../js/tools.js';
import { approaches, boxOf, checkRequest, EDGE_BAND, edgeOf, groupsOf, heldUnder, layout, smoothed } from './rebuild.js';
import { json, request } from './engine.js';
import {
    BED_TEXTURES,
    confirmBody,
    confirmPath,
    dataUrlBytes,
    defaultBoulders,
    defaultTrees,
    drawSteps,
    FEATURE_KINDS,
    featureSteps,
    fitRocks,
    rockSize,
    referenceValue,
    reportText,
    ROLES,
    SMOOTHING,
    textureFor,
    TILES_MAX,
    TILES_MIN,
    uploadPath,
} from '../js/glbimport.js';

/** The ready-made looks of `material` (walls.js WALL_SETS), as draw_wall names them. */
const lookNames = material => WALL_SETS[material].map(([n]) => n.toLowerCase()).join(', ');

/** Metres round a kept piece over which a rebuild's smoothing eases in. */
/** The starts that are solid rock to cut rooms from: their `height` is their floor's. */
const SOLID = new Set(['cave', 'interior']);
/** The most looks to match review_area shows beside its own pictures. */
const REVIEW_LOOKS = 4;
const HELD_MARGIN = 4;
import { importOf, planPurge, purgeRefusal } from '../js/legacy-purge.js';
import {
    APPROACHES,
    at as mouthAt,
    CAVE_SIZES,
    CLOSURES,
    DRESSING,
    facing,
    groundBehind,
    KINDS,
    nearest as nearestEntrance,
    nearestWall,
    options as entranceOptions,
    partsOf,
    PARTS,
    plan as planEntrance,
    RANGES,
    reshaped,
    rockFor,
    uncarve,
} from '../js/entrance.js';
import { shutIn } from './ways.js';
import { Area, toBase64 } from '../js/area.js';
import { cutGeomorph, fitToSet, keepLayout, rerollAllBody, rerollBody, slotEdited, kindOf } from '../js/geomorph.js';
import { facesFor } from '../js/streamsteps.js';
import { floodReport, pondsOf, waterReport, wetFields } from './streamwater.js';
import { stopsOf, stopsReport } from './ways.js';

/** Bounds: points in one stroke (after `repeat`), records in one edit, results in a list, a chat message's characters. */
export const LIMITS = { points: 2000, records: 500, list: 200, chat: 2000 };

const metres = z.number().finite().min(-1000).max(1000);
const point = z.object({ x: metres, y: metres });
/** A section's ease from the part of a curve before it (sections.js). */
const ease = z
    .number()
    .min(0)
    .max(60)
    .describe(
        'Metres it eases in over from the part before, centred on its anchor (0: a step; default: as far as the width changes, 2 at least)',
    );
/** How long view_map waits for live edits to settle before it says so (ms). */
const SETTLE_MS = 5000;
/** Metres from a cliff within which an import's stone ground is its rock, not paving (edit_by_rule). */
const CLIFF_FOOT = 3;
/** Paint's soft edges by default: natural ground changes over metres, and the agents' hard edges read as shapes laid on top
 *  (stroke softness 0 to 1; a shape's, a road's, a bed's and a shore's fade in metres). */
const SOFTNESS = 0.6;
const SHAPE_FADE = 3;
const ROAD_FADE = 1;
const BED_FADE = 1;
const SHORE_FADE = 2;

/** A rule's range of a measure of the ground (js/rules.js). */
const range = z
    .object({ min: z.number().finite().optional(), max: z.number().finite().optional(), soft: z.number().min(0).max(100).optional() })
    .describe('A range: min and/or max, and soft, how far inside its ends the edit eases in (same unit)');
/** The wind of the kinds that blow (js/ambience.js WINDS): its bearing by the compass word it blows towards. */
const windOf = word => WINDS.find(([name]) => name === word)?.[1] ?? 0;
const blows = z
    .enum(WINDS.map(([name]) => name))
    .optional()
    .describe('Where the wind blows towards: snow and sand blow and geese and crows fly that way (default east)');
const thick = z.number().min(0.25).max(3).optional().describe('How close together, 1 as the kind is meant to be (default)');
/** The particle pack's kinds, those of `ids` when given. Throws when there is no pack, or no such kind. */
async function particleKinds(ctx, ids) {
    const kinds = await ctx.lib.particles();
    if (!kinds.length) throw new Error('this engine has no particle pack');
    const not = ids?.find(id => !kinds.some(k => k.id === id));
    if (not !== undefined) throw new Error(`no kind ${not}: there are ${kinds.map(k => k.id).join(', ')}`);
    return ids ? kinds.filter(k => ids.includes(k.id)) : kinds;
}
/** Fill's lookups for area `a` (js/ambience.js fillLookups): its placeables' names, its trees' crowns, its textures' categories. */
async function ambienceLookups(ctx, a) {
    const categories = new Map((await ctx.lib.textures()).map(t => [t.id, t.category]));
    return fillLookups(a, {
        placeables: await ctx.lib.placeableList(),
        flat: m => ctx.lib.model(m),
        categoryOf: id => categories.get(id),
        modelOf: async blueprint => {
            const r = await ctx.engine.get(`/api/blueprint-model?kind=placeable&resref=${encodeURIComponent(blueprint)}`);
            return r.status === 200 ? r.body.model : null;
        },
    });
}

/** The area's ambience for an answer: placements by kind, the particles alive, and whether that may be heavy. */
async function ambienceNow(ctx, a) {
    const count = {};
    for (const p of a.ambience) count[p.kind] = (count[p.kind] ?? 0) + 1;
    const kinds = await ctx.lib.particles();
    const live = liveOf(a.ambience, kinds);
    // (the game draws mist as sheets and birds as models: a 0 beside 74 of them reads as a fault)
    const none = kinds.filter(k => count[k.id] && !k.live.day && !k.live.night).map(k => k.id);
    return {
        placed: count,
        particles_alive: { day: Math.round(live.day), night: Math.round(live.night) },
        ...(none.length && { cost_no_particles: `${none.join(', ')}: in the game all the same, drawn as sheets of mist or as models` }),
        ...(Math.max(live.day, live.night) > AREA_LIVE_HEAVY && {
            heavy: `over ${AREA_LIVE_HEAVY} particles an area may be heavy on slower machines`,
        }),
    };
}
const region = z
    .object({ x0: metres, y0: metres, x1: metres, y1: metres })
    .describe('A rectangle in metres: x east, y north, from the area’s south-west corner');
/** A region's corners given bare, without `region` round them: what an AI tries first. */
const corners = { x0: metres.optional(), y0: metres.optional(), x1: metres.optional(), y1: metres.optional() };
/** The rectangle of `args`: its `region`, or its bare `corners`; undefined for none. */
function regionOf({ region: r, x0, y0, x1, y1 }) {
    const bare = [x0, y0, x1, y1];
    if (r || bare.every(v => v === undefined)) return r;
    if (bare.includes(undefined)) throw new Error('a rectangle needs all four of x0, y0, x1 and y1 (metres)');
    return { x0, y0, x1, y1 };
}
const texture = z.string().min(1).max(64).describe('A texture id from list_textures');
/** Paint's Turn and Mirror (js/turn.js): how a texture is laid. Each turn or mirror of a texture is one of the area's 255. */
const turn = z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .optional()
    .describe('Degrees the texture is turned, clockwise seen from above: 0 (default), 90, 180 or 270');
/** A sun's or a moon's light, as set_look takes it. */
const colour = z.string().regex(/^#[0-9a-f]{6}$/i, 'a colour as #rrggbb');
const skyLight = z
    .object({
        ambient: colour.optional().describe('The shade\u2019s light'),
        diffuse: colour.optional().describe('The direct light'),
        fog: colour.optional(),
        fog_amount: z.number().int().min(0).max(40).optional().describe('0 light to 40 thick'),
        shadows: z.boolean().optional(),
    })
    .strict();
const percent = z.number().int().min(0).max(100);
const named = z.union([z.string().min(1).max(64), z.number().int().min(0)]);
const mirror = z.boolean().optional().describe('Lay the texture mirrored, left for right, before its turn (default false)');
/** Texture `t` (or none) laid turned and mirrored so: its palette id. A texture already turned (`dirt~90`) takes no more. */
const laid = (t, degrees, flip) => {
    if (t === undefined) return t;
    if (t.includes(TURN) && (degrees !== undefined || flip !== undefined))
        throw new Error(`${t} is already turned: give its library texture with turn and mirror, or the turned id alone`);
    return turnedId(t, degrees ?? 0, !!flip);
};
const radius = z.number().min(0.5).max(50).describe('Brush radius in metres (0.5 to 50)');
const bearing = z.number().finite().min(-360).max(360).describe('Degrees: 0 faces east, 90 north');
const tilt = z
    .tuple([z.number().min(-180).max(180), z.number().min(-180).max(180)])
    .describe('Degrees about its foot: [tipped forwards (-Y at bearing 0), leaned towards its +X]');
const thingSize = z
    .number()
    .min(0.1)
    .max(5)
    .describe('A creature’s, door’s or placeable’s size (1 its own): only its look, it still blocks and walks at its own size');
const raise = z
    .number()
    .min(-RAISE_MAX)
    .max(RAISE_MAX)
    .describe(
        'Metres above the height the export stands it at (the ground, a walkable top, an imported doorway’s sill), below it when negative',
    );
const ids = z.array(z.number().int().min(0)).min(1).max(LIMITS.records);
const share = z.number().min(0).max(1).optional();
/** What years do to a baked object (area.js patchAge). */
const ageing = {
    wear: share.describe('Stains, plaster off its walls, a sagging roof; a headstone leans'),
    moss: share,
    ivy: share.describe('Climbing it from the ground'),
    state: z
        .enum(['standing', 'ruined', 'abandoned', 'burnt'])
        .optional()
        .describe('ruined: walls broken off; abandoned: holes in its roof, windows boarded; burnt: most of its roof gone, soot'),
};
const ageOf = ({ state, ...rest }) => ({ ...rest, ...(state && { state: state === 'standing' ? '' : state }) });
/** How level the ground under a placed object is laid (pads.js): a percentage. */
const levelPct = z
    .number()
    .min(0)
    .max(100)
    .describe(
        'Levels the ground under it: 100 a flat pad at the height of the ground at its door (a building’s) or the average under it, ' +
            'less only part of the way, its door’s step still flush; the ground comes back when it is moved, turned or removed',
    );
const AREA_NAME = /^[a-z0-9_]{1,9}$/;

/** The answer of a tool: its JSON as text, and an error when it failed. */
const answer = (v, images = []) => ({
    content: [
        { type: 'text', text: JSON.stringify(v, null, 1) },
        ...images.map(i => (typeof i === 'string' ? { type: 'image', data: i, mimeType: 'image/png' } : { type: 'image', ...i })),
    ],
    ...(v?.error ? { isError: true } : {}),
});

/** The area joined, or throws. */
function areaOf(ctx) {
    const a = ctx.p.area;
    if (!a) throw new Error('not in a live session: join_area first');
    return a;
}

/** Which body of water a tool means: a point in it, or its id (a body's place in the list moves when another is drained). */
const whichWater = {
    x: metres.optional(),
    y: metres.optional(),
    id: z.number().int().min(1).optional().describe('The body’s id, from inspect_region'),
};

/** The place in `a`'s water list of the body `args` names (whichWater), or why there is none. */
function waterBody(a, { x, y, id }) {
    if (id !== undefined) {
        const k = a.water.findIndex(w => w.id === id);
        return k >= 0 ? k : `no water body with id ${id}`;
    }
    if (x === undefined || y === undefined) return 'give x and y in the water, or its id';
    onArea(a, [{ x, y }]);
    const { i, j } = a.sampleAt(x, y);
    const b = a.bodyAt(i, j);
    return b ? a.water.indexOf(b) : `no water at (${x}, ${y})`;
}

/** Takes away the records `ids` of the area's `list`, and names those it doesn't have. */
async function removing(ctx, list, ids) {
    const a = areaOf(ctx);
    const have = new Set(a[list].map(r => r.id));
    const known = ids.filter(id => have.has(id)),
        not_there = ids.filter(id => !have.has(id));
    if (!known.length) throw new Error(`no ${list} ${not_there.join(', ')}`);
    const v = edited(a, await ctx.p.edit({ type: 'remove', list, ids: known }));
    return answer({ ...v, ...(v.changed && { removed: known.length }), ...(not_there.length && { not_there }) });
}

/** How far (metres) past the area's edge a drawn line may start or end, and a picture may look, so neither has to stop on it. */
const PAST_EDGE = 100;

/** Throws unless every point is on the area (or within `band` metres of it: the scenery past its edge). */
function onArea(a, pts, band = 0) {
    for (const p of pts)
        if (p.x < -band || p.y < -band || p.x > a.sizeX + band || p.y > a.sizeY + band)
            throw new Error(
                `(${p.x}, ${p.y}) is off the area: it is ${a.sizeX} m east by ${a.sizeY} m north${band ? `, and this may reach ${band} m past it` : ''}`,
            );
}

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const rad = deg => (deg * Math.PI) / 180;

/** A rectangle of samples as metres. */
const inMetres = r => r && { x0: round(r.i0 * SPACING), y0: round(r.j0 * SPACING), x1: round(r.i1 * SPACING), y1: round(r.j1 * SPACING) };

/** What an edit answers: the engine's `{ changed, seq, error }`, and what changed, cheaply. */
function edited(a, r) {
    const out = r.result ?? {};
    const rect = out.rect ?? out.wet ?? null;
    const v = { changed: r.changed, seq: r.seq, error: r.error };
    if (rect) {
        v.region = inMetres(rect);
        let lo = Infinity,
            hi = -Infinity;
        for (let j = rect.j0; j <= rect.j1; j++)
            for (let i = rect.i0; i <= rect.i1; i++) {
                const h = a.heights[j * a.nx + i];
                lo = Math.min(lo, h);
                hi = Math.max(hi, h);
            }
        v.heights_m = { min: round(lo), max: round(hi) };
    }
    if (out.added?.length) v.added = out.added.map(o => o.id);
    if (out.removed?.length) v.removed = out.removed.length;
    if (out.things?.length) v.creatures_added = out.things.map(t => t.id);
    if (out.thingsRemoved?.length) v.creatures_removed = out.thingsRemoved.length;
    if (out.plan?.eased) v.note = 'eased to stay walkable';
    if (out.plan?.error) v.error ??= out.plan.error;
    if (out.kept) v.kept = `${out.kept} part(s) others changed since stay as they left them`;
    if (out.bridge) v.bridge = out.bridge;
    if (out.wall) v.wall = out.wall;
    return v;
}

/** What the pictures leave out, for the answer: the things with no model to draw, by blueprint. */
function leftOut(undrawn = []) {
    if (!undrawn.length) return {};
    const by = {};
    for (const t of undrawn) {
        const name = `${t.kind} ${t.blueprint || 'without a blueprint'}`;
        by[name] ??= [];
        by[name].push(t.at.map(c => round(c, 1)));
    }
    return {
        not_drawn: by,
        not_drawn_note:
            'They are in the area and the game shows them; this engine can’t draw them in the pictures (no such blueprint, or no graphics driver to load their models with).',
    };
}

/** The rectangle (metres) objects `list` lie in, or null. */
function spread(list) {
    if (!list.length) return null;
    const xs = list.map(o => o.x),
        ys = list.map(o => o.y);
    return { x0: round(Math.min(...xs), 1), y0: round(Math.min(...ys), 1), x1: round(Math.max(...xs), 1), y1: round(Math.max(...ys), 1) };
}

/** The settings a thing takes over its blueprint's (add_things, edit_thing). */
const thingFields = z
    .record(z.string().max(64), z.union([z.string().max(1024), z.number().finite(), z.boolean(), z.null()]))
    .describe('Settings over its blueprint’s, by name: { "Appearance_Type": 242 }. null puts the blueprint’s own back');

/** `was` with `fields` set over it, those given as null taken away; undefined for none. Throws at one the export would refuse. */
async function fieldsSet(ctx, kind, was, fields) {
    const allowed = await ctx.lib.thingFields(kind);
    const wrong = Object.keys(fields).filter(k => allowed && !allowed.includes(k));
    if (wrong.length) throw new Error(`a ${kind} has no ${wrong.join(', ')} to set here: ${allowed.join(', ')}`);
    const next = Object.fromEntries(Object.entries({ ...was, ...fields }).filter(([, v]) => v !== null));
    return Object.keys(next).length ? next : undefined;
}

/** Runs edit `cmd` and answers as edits do. */
async function editing(ctx, cmd) {
    const a = areaOf(ctx);
    return answer(edited(a, await ctx.p.edit(cmd)));
}

/** Runs `cmd`, which draws a line (a cliff, a shore, a fall), and answers as edits do, with the `id` it is changed or taken away by. */
async function drawing(ctx, cmd) {
    const a = areaOf(ctx),
        r = await ctx.p.edit(cmd),
        v = edited(a, r);
    if (r.changed && r.result?.curve !== undefined) v.id = r.result.curve;
    return answer(v);
}

/** Runs `cmd`, which puts or moves records of `list` ('things', 'objects'), and answers as edits do, naming those of them (`ids`; by
 *  default those added) that ended in a cave's wall. */
async function placing(ctx, cmd, list, { ids: moved, baseOf } = {}) {
    const a = areaOf(ctx),
        v = edited(a, await ctx.p.edit(cmd));
    const put = new Set(moved ?? v.added ?? []);
    const stuck = v.changed ? inRock(a, { [list]: a[list].filter(o => put.has(o.id)), baseOf }) : [];
    return answer({
        ...v,
        ...(stuck.length && { in_the_wall: stuck.slice(0, 20), ...(stuck.length > 20 && { in_the_wall_total: stuck.length }) }),
    });
}

/** A failed route of the check's, plainly: where from, where to, where it stops, why, and the costly tile nearest there. */
function routeSaid(w, costly) {
    const m = p => p?.map(c => round(c, 1));
    const gave_up = /out of calls/.test(w.why ?? '');
    const out = {
        from: m(w.from),
        to: m(w.to),
        stops_at: m(w.stops_at),
        why: gave_up
            ? 'the game\u2019s path search gives up: too much winding ground or too many things in the way between them. Shorter clicks may still walk it'
            : w.why,
    };
    // (a tile is 10 m)
    const away = t => Math.hypot(t[0] * 10 + 5 - w.stops_at[0], t[1] * 10 + 5 - w.stops_at[1]);
    const near = w.stops_at && costly.filter(t => away(t) < 20).sort((p, q) => away(p) - away(q))[0];
    if (near) out.costly_tile_near = near;
    return out;
}

/** How many of the check's warnings `list` there are of each kind, with the first few's place and reason. */
function warningsByKind(list) {
    const out = {};
    for (const w of list) {
        out[w.kind] ??= { count: 0, first: [] };
        const k = out[w.kind];
        k.count++;
        const at = w.at?.map(c => round(c, 1)) ?? (w.tile && `tile ${w.tile.join(', ')}`);
        // (a tile's fix is at that tile: every one named, the reason once for the first few)
        if (w.tile) k.tiles = [...(k.tiles ?? []), w.tile];
        if (k.first.length < 3) k.first.push({ ...(at && { at }), ...(w.why && { why: w.why.split(' (The worst')[0] }) });
    }
    return out;
}

/** Every area's name on the engine; without its list, only this one's. */
async function areaNames(ctx) {
    const r = await ctx.engine.get('/api/areas');
    return (r.status === 200 && r.body.areas?.map(x => x.name)) || [areaOf(ctx).name];
}

/** Saves `area`, a new one, as `name` (with `replace`, over the area of that name): null, or why the engine refused it. */
async function saveNew(ctx, name, area, replace) {
    const saved = await request(ctx.engine.base, `/api/save?name=${name}&new=1${replace ? '&replace=1' : ''}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(area.toJSON()),
    });
    if (saved.ok) return null;
    const why = await json(saved);
    if (!why.live) return why.error ?? `the engine answered ${saved.status}`;
    return replace
        ? `someone is in ${name}: join_area it and call this again, which asks them in the chat, or give another name`
        : `someone is in ${name}: give another name`;
}

/** Whether a new area may take the place of `name`, which this participant is in with others: null once a person there has said
 *  yes in the chat, else the answer to give (asking there first). */
async function mayReplace(ctx, name) {
    ctx.replaces ??= new Consent(REPLACE);
    const c = ctx.replaces;
    c.hear(ctx.p.said, [name]);
    if (c.allows(name)) return null;
    if (c.no) return { replaced: false, error: `${c.no.by} said: ${c.no.text}` };
    if (!ctx.p.share.people.some(x => x.pid !== ctx.p.share.pid && x.kind !== 'agent'))
        return { replaced: false, error: `only other AIs are in ${name}, and it takes a person to say yes: give another name` };
    if (c.asked?.areas.includes(name)) return { replaced: false, note: 'asked in the chat, no answer yet: wait_for_chat' };
    const text = `May I start ${name} over? A new area takes its place for everyone here, and undo doesn’t bring this one back. Yes or no?`;
    const sent = await ctx.p.say(text);
    if (sent?.error) return { replaced: false, error: sent.error };
    c.asked = { at: Date.now(), areas: [name] };
    // (a plain yes answers the last question)
    if (ctx.exports) ctx.exports.consent.asked = null;
    return { replaced: false, asked: text, note: 'wait_for_chat for the answer, then call this again' };
}

/** The images of area `a`'s pictures `list` (references.js picturesOf), in its order, from the engine: `{ images, missing }`, those
 *  too large to show or not on the engine named in `missing`. */
async function pictureImages(ctx, a, list) {
    const images = [],
        missing = [];
    for (const p of list) {
        const res = await ctx.engine.raw(picturePath(a.name, p.id));
        const bytes = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
        const img = bytes && imageOf(bytes);
        if (!img) missing.push({ n: p.n, why: bytes ? 'not a picture the model can see' : 'not on the engine' });
        else if (bytes.length > SHOWN_MAX || Math.max(img.w, img.h) > SHOWN_SIDE)
            missing.push({ n: p.n, why: `over ${SHOWN_MAX >> 20} MB or ${SHOWN_SIDE} pixels a side: too large to show` });
        else images.push({ data: bytes.toString('base64'), mimeType: img.mime });
    }
    return { images, missing };
}

/** The engine's answer to a geomorph route, or throws its refusal (with the unmet connection of a generate, when it names one). */
async function geomorphCall(ctx, method, path, body) {
    const r = method === 'GET' ? await ctx.engine.get(path) : await ctx.engine.post(path, body);
    if (r.status >= 400) {
        const c = r.body?.connection;
        const where = c ? (c.b ? ` (between slots ${c.a.join(',')} and ${c.b.join(',')})` : ` (at slot ${c.a.join(',')}, ${c.side})`) : '';
        throw new Error(`${r.body?.error ?? `the engine answered ${r.status}`}${where}`);
    }
    return r.body;
}

/** The skies the engine offers: `{ ours, game }`, the installed packs' ({ id, name, preset }) and the game's rows ({ row, name }).
 *  The looks pick theirs from the installed ones (atmosphere.js presetSky). */
async function skiesOf(ctx) {
    const { body } = await ctx.engine.get('/api/skies');
    setInstalledSkies(Array.isArray(body.skies) ? body.skies : []);
    return { ours: installedSkies, game: Array.isArray(body.game) ? body.game : [] };
}

/** The looks lit by a low sun, whose skies show it by day too, and what to call such a sky. */
const LOW_SUN = { dusk: 'an evening sky', dawn: 'an early-morning sky', golden: 'a low-sun sky' };

/** What atmosphere `at`'s sky will be in the game, hour by hour: an area that is always day shows only its sky's day. */
function skyInGame(at, skies) {
    if (at.time === 'night') return 'its night at every hour';
    const low = at.sky && LOW_SUN[skies.ours.find(s => s.id === at.sky)?.preset];
    if (at.time === 'day') return low ? `${low} at every hour` : 'its day at every hour, never its dawn or dusk';
    return low ? `${low} by day, its night by night` : 'its dawn, day, dusk and night by the game\u2019s clock';
}

/** Why area `a`'s sky doesn't go with its light, when a low sun's light is under a sky that shows plain day; else null. */
function skyOff(a, skies) {
    const at = a.atmosphere,
        from = startedFrom(at)?.id;
    if (a.enclosed() || at.time === 'night' || !LOW_SUN[from]) return null;
    if (LOW_SUN[skies.ours.find(s => s.id === at.sky)?.preset]) return null;
    const suits = skies.ours.find(s => s.preset === from);
    return (
        `the light is ${from}\u2019s, but this sky is not ${LOW_SUN[from]}: ` +
        (suits ? `sky "${suits.id}" goes with it` : 'none that goes with it is installed here')
    );
}

/** Atmosphere `at` as set_look says it. */
function lookSaid(a, skies) {
    const at = a.atmosphere,
        from = at.preset === 'custom' && startedFrom(at)?.id,
        off = skyOff(a, skies);
    const sky = at.sky
        ? (skies.ours.find(s => s.id === at.sky)?.name ?? `${at.sky} (not installed)`)
        : (skies.game.find(r => r.row === at.skyRow)?.name ?? null);
    return {
        look: at.preset,
        ...(from && { started_from: from }),
        time: at.time,
        sky: a.enclosed() ? 'none: under a roof' : sky,
        ...(sky && !a.enclosed() && { sky_in_game: skyInGame(at, skies) }),
        ...(off && { sky_note: off }),
        view_distance_m: at.fogClip,
        sun: at.sun,
        moon: at.moon,
        water: waterLook(at)?.id ?? 'by hand',
        grass: at.grass?.on ? { density: at.grass.density, height: at.grass.height } : false,
        shadow_strength: a.shadow ?? 0,
        weather: a.settings?.weather ?? null,
        music: a.settings?.music ?? null,
        ambient_sound: a.settings?.ambient ?? null,
    };
}

/** The row of the game's table `rows` ({ row, name }) that `v` names, by its number or its name; throws when none or several do. */
function rowOf(rows, v, what) {
    if (typeof v === 'number') {
        if (v !== 0 && !rows.some(r => r.row === v)) throw new Error(`no ${what} in row ${v}: list_looks finds them`);
        return v;
    }
    const q = v.trim().toLowerCase();
    const exact = rows.filter(r => r.name.toLowerCase() === q);
    if (exact.length) return exact[0].row;
    const near = rows.filter(r => r.name.toLowerCase().includes(q));
    if (near.length === 1) return near[0].row;
    if (!near.length) throw new Error(`no ${what} called ${v}: list_looks finds them`);
    throw new Error(
        `${near.length} are called ${v}: ${near
            .slice(0, 8)
            .map(r => `${r.name} (${r.row})`)
            .join(', ')}`,
    );
}

const gq = o => new URLSearchParams(o).toString();

/** The geomorphs `ids` of set `set`, whole and ready to stamp, by id. */
async function geomorphsFor(ctx, set, ids) {
    const info = await geomorphCall(ctx, 'GET', `/api/geomorph-set?${gq({ set })}`);
    const out = {};
    for (const id of new Set(ids)) {
        const got = await geomorphCall(ctx, 'GET', `/api/geomorph?${gq({ set, id })}`);
        out[id] = {
            ...got.geomorph,
            ground: got.ground,
            kind: info.kind,
            roof: info.roof,
            rock: info.rock,
            clearance: info.clearance ?? null,
        };
    }
    return { info, geomorphs: out };
}

const setName = z
    .string()
    .regex(/^[a-z0-9_]{1,16}$/)
    .describe('A set’s name: 1 to 16 of a-z, 0-9 and _');
const tileAt = z.number().int().min(0).max(31);
const side = z.object({ side: z.enum(['n', 'e', 's', 'w']), index: z.number().int().min(0).max(31) });

/** The doors and waypoints of the builder's areas, as the engine's saved copies have them: [{ tag, area, kind, module }]. */
const allLinks = async ctx => (await ctx.engine.get('/api/links?all=1')).body.links ?? [];

/** Entrance `e` of area `a` as the tools say it; `links` (allLinks') say which areas have the door it leads to. */
function entranceSaid(a, e, links) {
    const o = entranceOptions(e);
    const to = e.link ? links.filter(l => l.tag === e.link && l.kind === 'door' && l.area !== a.name) : [];
    return {
        id: e.id,
        kind: o.kind,
        x: round(e.x),
        y: round(e.y),
        into_deg: Math.round(((((e.dir * 180) / Math.PI) % 360) + 360) % 360),
        floor_m: round(e.floor),
        width: round(e.width),
        height: round(o.height),
        depth: round(e.depth),
        closure: o.closure,
        approach: o.approach,
        dressing: o.dressing,
        ...(e.textures && { textures: e.textures }),
        door_tag: a.doorTag(e),
        leads_to: e.link ? { tag: e.link, areas: [...new Set(to.map(l => l.area))] } : null,
    };
}

/** How far (m) before an entrance's mouth a player stands to go in, and how far from there it must be possible to walk. */
const MOUTH_OUT = 1.5,
    MOUTH_WAY = 10;

/** What is wrong with a link from area `a` to door `tag`, for the agent to put right, or null. */
function linkNote(a, tag, links) {
    const to = links.filter(l => l.tag === tag && l.kind === 'door');
    if (!to.length) return `no saved area has a door tagged ${tag} yet: the link works once one does`;
    const module = a.module || a.name;
    if (!to.some(l => l.module === module))
        return `${to[0].area} is exported into module ${to[0].module}, this area into ${module}: a link works within one module only`;
    return null;
}

/** Each tool: `title`, `description`, `input` (a zod shape) and `run(ctx, args)`. */
/** Paint's ground cover (js/cover.js), for the tools that paint. */
const COVER_SAYS =
    '`cover` grows small plants or stones out of the ground there, part of the ground, not objects: pebbles, grass, weeds, flowers, dandelions or ' +
    'mixed, a few here and there in loose patches (`cover_amount`, default 12 of 31); none takes them off. `cover_only` leaves the ' +
    'texture as it is.';
const coverInput = {
    cover: z
        .enum(['none', ...COVERS])
        .optional()
        .describe('Small plants or stones to grow there; none takes them off'),
    cover_amount: z.number().int().min(1).max(COVER_FULL).optional().describe('How thickly it grows, 1 to 31 (default 12)'),
    cover_only: z.boolean().optional().describe('Paint the cover alone, no texture (default false)'),
};
/** The command's cover for a tool's arguments, or null without one. */
const coverOf = a => (a.cover ? { kind: a.cover, amount: a.cover_amount ?? 12, only: !!a.cover_only } : null);

export const TOOLS = {
    join_area: {
        title: 'Join an area',
        description:
            'Joins the live session of an area on the engine (it must be saved there), as an AI participant: everyone in it sees ' +
            'you in their list, marked as an AI. You keep your own copy of the area from then on. You leave the area you were in, and ' +
            'its chat with it (wait_for_chat).',
        input: { area: z.string().regex(AREA_NAME).describe('The area’s name (1 to 9 lower case letters, digits or _)') },
        async run(ctx, { area }) {
            const r = await ctx.p.join(area);
            if (r.error) return answer({ error: r.error });
            return TOOLS.session_info.run(ctx, {});
        },
    },
    new_area: {
        title: 'Make a new area',
        description:
            'Makes a new area, as the editor\u2019s New area does, saves it on the engine and joins it. `start` is what it starts ' +
            'as (list_starters says what each makes): a blank ground, or a landscape already shaped, painted and lit. An area ' +
            'is `tiles` across by `tiles_up` (10 m each); a landscape has a size of its own, used when you give none. The ' +
            'people open it in their editors with Open, then Share live to join you: tell them its name. An area of that name is ' +
            'never replaced unless `replace` is true. With people in it, join it first: this asks them in the chat, and once a person ' +
            'there says yes (this reads the chat itself; wait_for_chat, then call it again) everyone gets the new one, which undo ' +
            'doesn\u2019t take back (the engine keeps a copy of the old). `cave` and `interior` are solid rock ' +
            'to cut rooms out of, down from its top. Where a player starts isn\u2019t set: the export takes the walkable ground ' +
            'nearest the middle.',
        input: {
            name: z.string().regex(AREA_NAME).describe('Its name (1 to 9 lower case letters, digits or _)'),
            start: z
                .enum(START_GROUPS.flatMap(g => g.starts.map(s => s.value)))
                .optional()
                .describe('What it starts as (default flat)'),
            tiles: z.number().int().min(TILES_MIN).max(TILES_MAX).optional().describe('Tiles across, west to east (default 8)'),
            tiles_up: z.number().int().min(TILES_MIN).max(TILES_MAX).optional().describe('Tiles south to north (default: as `tiles`)'),
            height: z
                .number()
                .min(0)
                .max(100)
                .optional()
                .describe(
                    'Metres its ground starts at, for flat, hills and rough, or its floor, for cave and interior (default 5): leave room below ' +
                        'for lakes and sea, and for a cave\u2019s lower floors',
                ),
            roof_height: z
                .number()
                .min(ROOF_MIN)
                .max(ROOF_MAX)
                .optional()
                .describe('For cave and interior: metres from the floor up to the roof (default 6; set_roof changes it later)'),
            module: z
                .string()
                .regex(/^[a-z0-9_]{1,16}$/)
                .optional()
                .describe('The module it is exported into (default: its name); areas that lead to each other share one'),
            replace: z.boolean().optional().describe('Replace an area of that name (default false: refused)'),
        },
        async run(ctx, { name, start = 'flat', tiles, tiles_up, height, roof_height, module, replace }) {
            const own = startSize(start);
            const w = tiles ?? own?.[0] ?? 8,
                h = tiles_up ?? tiles ?? own?.[1] ?? w;
            const textures = startPaints(start) ? await ctx.lib.textures() : [];
            const meta = await ctx.engine.get('/api/things-meta');
            if (meta.status !== 200) return answer({ error: meta.body.error ?? `the engine answered ${meta.status}` });
            // (a landscape takes its look's own sky where a sky pack has it, as in the editor)
            const skies = await ctx.engine.get('/api/skies');
            const { area, problem } = makeArea({
                name,
                start,
                w,
                h,
                base: height,
                floor: SOLID.has(start) ? height : undefined,
                roof: roof_height,
                module,
                library: { catalog: textures, byId: new Map(textures.map(t => [t.id, t])) },
                template: meta.body.template,
                skies: skies.body.skies ?? [],
            });
            // (the engine refuses to replace an area someone is in, and that may be this participant alone)
            const s = ctx.p.share,
                here = !!replace && ctx.p.area?.name === name,
                live = here && s.people.some(x => x.pid !== s.pid);
            if (live) {
                const wait = await mayReplace(ctx, name);
                if (wait) return answer(wait);
                const put = await ctx.p.replaceWith(area);
                if (put.error) return answer({ error: `${name} was not replaced: ${put.error}` });
                // (one yes, one replacement)
                ctx.replaces.until.clear();
            } else {
                if (here) await ctx.p.leave();
                const refused = await saveNew(ctx, name, area, replace);
                if (refused) return answer({ error: refused });
                const joined = await ctx.p.join(name);
                if (joined.error) return answer({ error: `made ${name}, but couldn't join it: ${joined.error}` });
            }
            const a = areaOf(ctx);
            const solid = SOLID.has(start);
            return answer({
                area: a.name,
                start,
                size_m: { east: a.sizeX, north: a.sizeY },
                tiles: { east: a.tiles, north: a.tilesY },
                kind: a.kind,
                module: a.module,
                ...(solid && { floor_m: round(digFloor(a)), roof_m: round(a.roof) }),
                ground_m: {
                    low: round(a.heights.reduce((m, v) => Math.min(m, v))),
                    high: round(a.heights.reduce((m, v) => Math.max(m, v))),
                },
                palette: a.palette,
                ...(roof_height !== undefined &&
                    !solid && { roof_note: `${start} has a roof of its own or none: \`roof_height\` changed nothing` }),
                ...(problem && { problem }),
                ...(height !== undefined &&
                    !solid &&
                    !startOf(start)?.height && { height_note: `${start} has heights of its own: \`height\` changed nothing` }),
                ...(solid && {
                    next:
                        `It is solid rock up to ${round(a.roof)} m, and nobody can stand in it yet: cut it with room (its floor at ` +
                        `${round(digFloor(a))} m), draw_descent, or stroke\u2019s dig with \`flatten_to\` 2 m or more under the top.`,
                }),
                ...(start === 'geomorphs' && { next: 'It is solid rock: join a set of geomorphs in it with generate_geomorphs.' }),
                note: live
                    ? 'It took the old one’s place for everyone here.'
                    : `You are in it. For the people to see it: Open ${name} in the editor, then Share live.`,
            });
        },
    },
    session_info: {
        title: 'Session info',
        description:
            'The area joined (its size in metres, kind, textures painted) and who is in the session, with the last chat. An imported ' +
            'area’s own objects are `originals` (counted by kind); its `transitions` are the doors and triggers that lead to another ' +
            'area (`leads_to`: the tag they link to and the areas that have it): paths should reach them. `import_pieces` counts an ' +
            'import’s baked pieces by kind: `tile` is a tile’s fixed part (the rocks and rims along its cliffs, at fixed heights), ' +
            'the rest trees, plants, rocks and structures standing on the ground.',
        input: {},
        async run(ctx) {
            const { p } = ctx,
                s = p.share,
                a = p.area;
            if (!a) return answer({ error: 'not in a live session: join_area first', status: s.status });
            const originals = await originalsOf(ctx, a);
            const links = a.entrances.length ? await allLinks(ctx) : [];
            const pieces = isImport(a) ? countKinds(await piecesOf(ctx.lib, a.objects)) : undefined;
            return answer({
                area: a.name,
                size_m: { east: a.sizeX, north: a.sizeY },
                tiles: { east: a.tiles, north: a.tilesY },
                kind: a.kind,
                ...(a.enclosed() ? { roof_m: a.roof, dig_floor_m: round(digFloor(a)), ceiling_m: a.clearance } : {}),
                status: s.status,
                seq: s.seq,
                saved: s.saved,
                you: { pid: s.pid, name: p.name },
                participants: s.people.map(x => ({ name: x.by, kind: x.kind ?? 'human', you: x.pid === s.pid })),
                palette: a.palette,
                counts: {
                    objects: a.objects.length,
                    things: a.things.length,
                    water_bodies: a.water.length,
                    entrances: a.entrances.length,
                    originals: byKind(originals),
                    ...(pieces && { import_pieces: pieces }),
                },
                transitions: transitions(originals),
                roads: a.curves
                    .filter(c => c.featureKind === 'road')
                    .map(c => ({
                        id: c.id,
                        width: c.width,
                        texture: c.texture ?? 'a mix',
                        fade: c.fade ?? 0,
                        level: !!c.level,
                        ford: !!c.ford,
                        anchors: c.anchors,
                    })),
                ...(a.ambience.length > 0 && { ambience: await ambienceNow(ctx, a) }),
                lakes: a.curves
                    .filter(c => c.shape === 'lake')
                    .map(c => ({
                        id: c.id,
                        depth: c.depth,
                        bank: c.bank,
                        profile: c.profile,
                        ...(c.cap != null && { floor: c.cap }),
                        level: c.level ?? null,
                        texture: c.texture ?? (c.mix ? 'a mix' : null),
                        fade: c.fade ?? 0,
                        anchors: c.anchors,
                    })),
                ...(litTiles(a) > 0 && { tiles_lit: litTiles(a) }),
                coasts: a.curves
                    .filter(c => c.shape === 'coast')
                    .map(c => ({
                        id: c.id,
                        width: c.width,
                        shelf: c.bank,
                        depth: c.depth,
                        sea: c.sea,
                        level: c.level ?? null,
                        texture: c.texture ?? (c.mix ? 'a mix' : null),
                        fade: c.fade ?? 0,
                        anchors: c.anchors,
                    })),
                bridges: a.bridges.map(b => ({ ...b })),
                walls: a.walls.map(w => ({ ...w })),
                entrances: a.entrances.map(e => entranceSaid(a, e, links)),
                streams: a.curves
                    .filter(c => c.featureKind === 'stream' && !c.shape)
                    .map(c => ({
                        id: c.id,
                        width: c.width,
                        depth: c.depth,
                        level: c.level ?? null,
                        texture: c.texture ?? (c.mix ? 'a mix' : null),
                        fade: c.fade ?? 0,
                        anchors: c.anchors,
                    })),
                cliffs: a.curves
                    .filter(c => c.featureKind === 'cliff')
                    .map(c => ({
                        id: c.id,
                        closed: !!c.closed,
                        ...(c.closed ? {} : { side: c.side, width: c.width }),
                        height: c.height,
                        // (one drawn before roughness was sheer and smooth: cliffs.js oldCliff)
                        falloff: c.falloff ?? (c.closed || c.rough === undefined ? 0 : 'auto'),
                        rough: c.rough ?? 0,
                        texture: c.texture ?? (c.mix ? 'a mix' : null),
                        anchors: c.anchors,
                    })),
                forest_edges: a.curves
                    .filter(c => c.featureKind === 'forest-edge')
                    .map(c => ({
                        id: c.id,
                        closed: !!c.closed,
                        ...(c.closed ? {} : { side: c.side, width: c.width }),
                        spacing: c.spacing,
                        density: c.density,
                        seed: c.seed,
                        models: c.models.map(m => m.model),
                        trees: c.trees.length,
                        anchors: c.anchors,
                    })),
                waterfalls: a.curves
                    .filter(c => c.featureKind === 'waterfall')
                    .map(c => ({ id: c.id, height: c.height ?? 0, sound: c.sound !== false, anchors: c.anchors })),
                fingerprint: fingerprint(a),
                chat: s.chat.slice(-10).map(m => ({ by: m.by, kind: m.kind, text: m.text })),
            });
        },
    },
    view_map: {
        title: 'View the map',
        description:
            'A top-down picture of the area (or a region) drawn from your copy: ground colours from the textures, shaded by slope ' +
            '(lit from the north-west), water blue by depth, chasms black, walls as pale grey lines, fences brown, hedges bright green, ' +
            'their gates cyan (an open gap is a gap in the line), bridges sand, objects as dark green dots (orange: real placeables), ' +
            'things as coloured marks (an import’s own objects too; transitions and entrances in yellow), and a grid in metres with its ' +
            'numbers. North is up, east right. Paste its revision as expected_revision to request the same settled map.',
        input: {
            region: region.optional(),
            ...corners,
            size: z.number().int().min(64).max(VIEW_MAX).optional().describe(`Longest side in pixels (default ${VIEW_SIZE})`),
            objects: z.boolean().optional().describe('Objects, walls and bridges (default true)'),
            things: z.boolean().optional(),
            grid: z.boolean().optional(),
            expected_revision: z
                .object({
                    area: z.string().regex(AREA_NAME),
                    session: z.string().min(1).max(128),
                    seq: z.number().int().nonnegative(),
                })
                .strict()
                .optional(),
        },
        async run(ctx, args) {
            const share = ctx.p.share;
            // (a moment for live edits to settle, rather than refusing: a picture between them matches no revision)
            if (!share.settled()) await ctx.p.until(() => share.settled(), SETTLE_MS);
            const a = areaOf(ctx);
            const revision = { area: a.name, session: share.session, seq: share.seq };
            const expected = args.expected_revision;
            const stale = () => ctx.p.area !== a || share.session !== revision.session || share.seq !== revision.seq || !share.settled();
            if (expected && (expected.area !== revision.area || expected.session !== revision.session || expected.seq !== revision.seq))
                throw new Error('map revision changed: call view_map without expected_revision to get the current revision');
            if (stale()) throw new Error(`map is not settled after ${SETTLE_MS / 1000} s of live edits: try again`);
            const colour = await ctx.lib.coloursOf(a.palette);
            const originals = args.things === false ? [] : await originalsOf(ctx, a);
            if (stale()) throw new Error('map revision changed while preparing the view: request a new view');
            const m = drawMap(a, colour, { ...args, region: regionOf(args), originals });
            const step = 1 / m.scale;
            return answer(
                {
                    width: m.width,
                    height: m.height,
                    region: m.region,
                    pixels_per_m: round(m.scale, 3),
                    grid_m: m.grid,
                    seq: revision.seq,
                    revision,
                    pixel_to_world: {
                        // The centre of the zero-based top-left pixel, before rounding the printed scale.
                        east_m: m.region.x0 + step / 2,
                        north_m: m.region.y1 - step / 2,
                        east_m_per_column: step,
                        north_m_per_row: -step,
                    },
                    orientation: 'north up, east right; grid lines labelled in metres from the south-west corner',
                },
                [m.png.toString('base64')],
            );
        },
    },
    inspect_region: {
        title: 'Inspect a region',
        description:
            'Numbers for a rectangle (`x0`, `y0`, `x1`, `y1`, or the same in `region`; one point twice for the ground there): ground height min, max and mean, textures and ground cover by share, water, and the objects, things and an ' +
            'import’s own objects (originals) in it. An import’s baked pieces say their `kind` (tile: a tile’s fixed part, along ' +
            'its cliffs; tree, plant, rock, structure, other), `size_m` (east, north, up) and textures.',
        input: { region: region.optional(), ...corners },
        async run(ctx, args) {
            const a = areaOf(ctx),
                r = regionOf(args);
            if (!r) throw new Error('give the rectangle: x0, y0, x1 and y1 in metres');
            const objects = a.objects.filter(
                o =>
                    o.x >= Math.min(r.x0, r.x1) &&
                    o.x <= Math.max(r.x0, r.x1) &&
                    o.y >= Math.min(r.y0, r.y1) &&
                    o.y <= Math.max(r.y0, r.y1),
            );
            return answer(inspect(a, r, await originalsOf(ctx, a), await piecesOf(ctx.lib, objects)));
        },
    },
    list_textures: {
        title: 'List textures',
        description:
            'The texture library: ids to paint with, their names, categories and mean colours (`colour`, hex). `in_area` marks those the ' +
            'area paints already. Textures of one name from different tilesets differ in colour: to vary one surface, pick one within a ' +
            'shade or two of its colour.',
        input: { query: z.string().max(64).optional(), limit: z.number().int().min(1).max(LIMITS.list).optional() },
        async run(ctx, { query = '', limit = 100 }) {
            const q = query.toLowerCase(),
                a = ctx.p.area;
            const all = (await ctx.lib.textures()).filter(t => `${t.id} ${t.name} ${t.category}`.toLowerCase().includes(q));
            const shown = all.slice(0, limit);
            const colour = await ctx.lib.coloursOf(shown.map(t => t.id));
            const hex = c => `#${c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
            return answer({
                total: all.length,
                textures: shown.map(t => ({
                    id: t.id,
                    name: t.name,
                    category: t.category,
                    colour: hex(colour(t.id)),
                    in_area: !!a?.palette.some(p => turnOf(p).id === t.id),
                })),
            });
        },
    },
    find_game_textures: {
        title: 'Find game textures',
        description:
            'The game’s and haks’ own textures (not the paint library) whose names hold `query`, for a bridge’s `textures` in ' +
            'draw_bridge or a wall’s in draw_wall: each one’s name, source (`game` or the hak’s) and mean colour (`colour`, hex), to pick one lighter or darker ' +
            'than another. Names follow the game’s: plank, wood, rope, stone, wall, cobble, brick, leaves, treefol…',
        input: {
            query: z.string().min(2).max(16),
            limit: z.number().int().min(1).max(60).optional(),
            cut_out: z.boolean().optional().describe('Only pictures with see-through gaps, as a hedge’s leaves need'),
        },
        async run(ctx, { query, limit = 30, cut_out }) {
            const found = await ctx.lib.gameTextures(query.toLowerCase(), limit, cut_out);
            const hex = c => (c ? `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}` : null);
            const colours = await Promise.all(found.map(t => ctx.lib.textureColour(t.name, 32)));
            return answer({ textures: found.map((t, i) => ({ name: t.name, source: t.source, colour: hex(colours[i]) })) });
        },
    },
    list_placeables: {
        title: 'List placeables',
        description:
            'Models to place or scatter (trees, rocks, ruins, whole buildings…), searched by name. `model` is what place_objects and ' +
            'scatter take (source `buildings`, found by “building”: baked only, no opening door, lights or smoke); ' +
            '`size_m` how big it is, [east, north, up] in metres at bearing 0 and scale 1 (a person is 1.8 m tall).',
        input: { query: z.string().max(64).optional(), limit: z.number().int().min(1).max(LIMITS.list).optional() },
        async run(ctx, { query = '', limit = 30 }) {
            const q = query.toLowerCase();
            const all = (await ctx.lib.placeableList()).filter(p => `${p.name} ${p.label} ${p.model}`.toLowerCase().includes(q));
            const shown = all.slice(0, limit),
                sizes = await ctx.lib.sizesOf(shown.map(p => p.model));
            const sized = m => (sizes.get(m) ? { size_m: sizes.get(m) } : {});
            return answer({
                total: all.length,
                placeables: shown.map(p => ({ model: p.model, name: p.name, source: p.source, ...sized(p.model) })),
            });
        },
    },
    list_starters: {
        title: 'List starters and kinds',
        description: 'What new_area can start an area as, and the kinds of things add_things takes.',
        input: {},
        async run() {
            return answer({
                starts: START_GROUPS.flatMap(g =>
                    g.starts.map(x => ({
                        start: x.value,
                        group: g.title,
                        makes: x.text,
                        ...(startSize(x.value) && { tiles: startSize(x.value) }),
                        ...(TERRAIN_STARTERS[x.value] && { light: TERRAIN_STARTERS[x.value].light }),
                    })),
                ),
                thing_kinds: THING_KINDS,
            });
        },
    },
    list_blueprints: {
        title: 'List blueprints',
        description:
            'Blueprints of one kind of thing (creature, door, sound…), searched by name: `resref` is what add_things takes as `blueprint`. ' +
            'A result with a `thing` is a look, not a blueprint of its own: give add_things its `thing`’s name and fields too, or ' +
            'the creature comes in its blueprint’s own look. A placeable’s or door’s `size_m` is [east, north, up] in metres at bearing 0.',
        input: {
            kind: z.enum(['creature', 'door', 'sound', 'encounter', 'store', 'item', 'placeable']),
            query: z.string().max(64).optional(),
            limit: z.number().int().min(1).max(60).optional(),
        },
        async run(ctx, { kind, query = '', limit = 20 }) {
            const r = await ctx.engine.get(`/api/blueprints?kind=${kind}&q=${encodeURIComponent(query)}&limit=${limit}`);
            if (r.status !== 200) return answer({ error: r.body.error ?? `the engine answered ${r.status}` });
            if (kind !== 'placeable' && kind !== 'door') return answer(r.body);
            const list = r.body.blueprints ?? [],
                models = await Promise.all(list.map(b => ctx.lib.blueprintModel(kind, b.resref))),
                sizes = await ctx.lib.sizesOf(models.filter(Boolean));
            return answer({
                blueprints: list.map((b, k) => ({ ...b, ...(sizes.get(models[k]) && { size_m: sizes.get(models[k]) }) })),
            });
        },
    },
    stroke: {
        title: 'Brush stroke',
        description:
            'A brush stroke: one dab of the brush at each of `points`, as the editor’s brushes make one (for a line, put the points no more than `radius` apart; far-apart points are separate dabs). raise and lower move the ground under the brush’s ' +
            'middle by 0.4 × strength m a point, less towards its rim (so a 6 m hill is 15 points on one spot at strength 1, or ' +
            '`repeat`); smooth evens it out; flatten pulls it to `flatten_to` m; paint lays `texture` (`softness` 0 hard to 1 soft ' +
            'edge, default 0.6: natural ground changes over metres, and a hard edge reads as a shape laid on top; `turn` and `mirror` lay it turned); dig cuts a floor at `flatten_to` painted `texture`; chasm drops the ground away (`fill` true fills it in). ' +
            'Objects standing on the ground it moves move up or down with it. On an imported area the cliffs are its ground, steep ' +
            'and painted with the tile’s cliff texture, with the tile’s fixed rocks and rims along them at fixed heights: a stroke ' +
            'that would move that ground is refused (it stretches the cliff and strands the rocks) unless `over_cliffs` is true. ' +
            COVER_SAYS,
        input: {
            tool: z.enum(['raise', 'lower', 'smooth', 'flatten', 'paint', 'dig', 'chasm']),
            points: z.array(point).min(1).max(LIMITS.points),
            radius,
            strength: z.number().min(0.05).max(1).optional().describe('0.05 to 1 (default 0.5)'),
            repeat: z
                .number()
                .int()
                .min(1)
                .max(100)
                .optional()
                .describe(`Go over the points this many times (default 1); points times this: ${LIMITS.points} at most`),
            flatten_to: z.number().finite().min(-100).max(200).optional(),
            texture: texture.optional(),
            turn,
            mirror,
            softness: z.number().min(0).max(1).optional(),
            fill: z.boolean().optional(),
            ...coverInput,
            over_cliffs: z
                .boolean()
                .optional()
                .describe('Move the ground of an import’s cliffs anyway (default false: refused). Only when asked to reshape them.'),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            if (args.tool !== 'paint' && !args.over_cliffs) {
                const tiles = cliffTilesUnder(a, args.points, args.radius);
                if (tiles.length)
                    return answer({
                        error:
                            `this ${args.tool} would move the cliffs of the imported tile(s) ${tiles.join(', ')}: an import’s cliffs ` +
                            'are its steep ground, with the tile’s rocks fixed along them, so moving it stretches the cliff and leaves ' +
                            'the rocks hanging or buried. Paint, place or work around them; over_cliffs: true only if asked to reshape them.',
                        cliff_tiles: tiles,
                    });
            }
            const n = args.points.length * (args.repeat ?? 1);
            if (n > LIMITS.points) return answer({ error: `${n} points: at most ${LIMITS.points} in one stroke` });
            onArea(a, args.points, args.radius + (a.band?.offset ?? 0));
            const cover = args.tool === 'paint' ? coverOf(args) : null;
            if (args.tool !== 'paint' && args.cover) return answer({ error: `cover is for paint, not ${args.tool}` });
            if ((args.tool === 'paint' || args.tool === 'dig') && !args.texture && !cover?.only)
                return answer({ error: `${args.tool} needs a texture` });
            if (args.tool !== 'paint' && (args.turn !== undefined || args.mirror !== undefined))
                return answer({ error: `turn and mirror are for paint, not ${args.tool}` });
            if ((args.tool === 'flatten' || args.tool === 'dig') && args.flatten_to === undefined)
                return answer({ error: `${args.tool} needs flatten_to` });
            const points = [];
            for (let k = 0; k < (args.repeat ?? 1); k++) for (const p of args.points) points.push({ x: p.x, y: p.y, dt: 0.1 });
            const cmd = { type: 'stroke', tool: args.tool, radius: args.radius, strength: args.strength ?? 0.5, points };
            if (args.flatten_to !== undefined) cmd.flattenTo = args.flatten_to;
            if (args.texture) cmd.texture = args.tool === 'paint' ? laid(args.texture, args.turn, args.mirror) : args.texture;
            if (args.tool === 'paint') cmd.softness = args.softness ?? SOFTNESS;
            if (cover) cmd.cover = cover;
            if (args.tool === 'chasm') cmd.fill = !!args.fill;
            const v = edited(a, await ctx.p.edit(cmd));
            // (rock cut no lower than its top's void is still rock)
            if (args.tool === 'dig' && v.changed && a.enclosed() && args.flatten_to > a.roof - VOID_BELOW)
                v.warning = `nothing opened: the rock\u2019s top is at ${round(a.roof)} m, so dig to a \`flatten_to\` 2 m or more under it`;
            return answer(v);
        },
    },
    fill_shape: {
        title: 'Fill a shape with paint',
        description:
            'Paints the ground inside the outline `points` (at least 3 corners, closed back to the first), as the Paint tool’s ' +
            'Fill a shape does: `texture` (laid turned by `turn` and `mirror`), fading in over `fade` metres inside the outline (default 3; 0 is a hard edge, for ' +
            'built ground: floors, yards). ' +
            'Past the area’s edge it paints the scenery band too. ' +
            COVER_SAYS,
        input: {
            points: z.array(point).min(3).max(LIMITS.points),
            texture: texture.optional(),
            turn,
            mirror,
            ...coverInput,
            fade: z.number().min(0).max(50).optional().describe('Metres the paint fades in from the outline (default 3)'),
        },
        async run(ctx, { points, texture: t, turn: d, mirror: m, fade = SHAPE_FADE, ...rest }) {
            const a = areaOf(ctx),
                cover = coverOf(rest);
            onArea(a, points, a.band?.offset ?? 0);
            if (!t && !cover?.only) return answer({ error: 'fill_shape needs a texture (or cover with cover_only)' });
            return editing(ctx, { type: 'shapePaint', points, ...(t && { texture: laid(t, d, m) }), fade, ...(cover && { cover }) });
        },
    },
    draw_road: {
        title: 'Draw a road',
        description:
            'Paints a road `width` metres wide with `texture` (laid turned by `turn` and `mirror`) along a smooth curve through `anchors` (2 to 64 points, in order), ' +
            'as the Draw tool’s Road does. An anchor’s optional `in` and `out` are its handles, offsets in metres from it; ' +
            'without them the curve runs smoothly through its neighbours. With `id` (from session_info’s roads), that road is ' +
            'redrawn: the ground it left gets back what was under it, except where someone has painted or reshaped it since. ' +
            '`fade`: metres its edge fades into the ground (0, the default, is hard; at most half its width). `level`: the ' +
            'ground under it is levelled, flat across it and smoothed along it, easing into the slope beside it (off by default: ' +
            'it changes heights). Over a stream it crosses flat, at the level it would have without the stream, and the water ' +
            'stops against it (refused when the water would run out along it). With `ford` (and `level`) it dips through the ' +
            'streams it crosses instead: down to 0.3 m under the water (a dry stream: to its bed), ramps of 1 in 4 either side, ' +
            'the water running on over it; a stream drawn later goes under it, so it fords that too. Past the ' +
            'area’s edge it paints the scenery band too. A `section` on an anchor inside it gives the road from there to the next ' +
            'anchor with one its own `width` (a square, a narrowing), eased in over `ease` metres centred on the anchor; ' +
            '`section: {}` goes back to the road’s own width. `stops_players` in the answer: where the edit left a road a player can’t ' +
            'walk along, and why (by its ground alone: check_paths has the last word).',
        input: {
            anchors: z
                .array(
                    z.object({
                        x: metres,
                        y: metres,
                        in: point.optional(),
                        out: point.optional(),
                        section: z
                            .object({
                                width: z.number().min(1).max(30).optional().describe('Metres (default: the road’s)'),
                                ease: ease.optional(),
                            })
                            .optional()
                            .describe('On a point inside the road: the road from here has its own width, to the next point with one'),
                    }),
                )
                .min(2)
                .max(64),
            width: z.number().min(1).max(30).describe('Metres (1 to 30)'),
            texture,
            turn,
            mirror,
            id: z.number().int().min(1).optional().describe('A road to redraw'),
            fade: z
                .number()
                .min(0)
                .max(15)
                .optional()
                .describe('Metres its edge fades in over (default a quarter of its width, at most 1; 0: hard; at most half its width)'),
            level: z.boolean().optional().describe('Level the ground under it (default false)'),
            ford: z.boolean().optional().describe('With level: dip through the streams it crosses, under their water (default false)'),
        },
        async run(
            ctx,
            { anchors, width, texture: t, turn: d, mirror: m, id, fade = Math.min(ROAD_FADE, width / 4), level = false, ford = false },
        ) {
            const a = areaOf(ctx);
            onArea(a, anchors, a.band?.offset ?? 0);
            const before = stopsOf(a);
            const r = await ctx.p.edit({
                type: 'curve',
                featureKind: 'road',
                anchors,
                width,
                texture: laid(t, d, m),
                ...(fade > 0 && { fade: Math.min(fade, width / 2) }),
                ...(level && { level: true }),
                ...(ford && { ford: true }),
                ...(id !== undefined && { id }),
            });
            return answer({ ...edited(a, r), ...(r.changed && { id: r.result?.curve, ...stopsReport(a, before) }) });
        },
    },
    remove_road: {
        title: 'Remove a road',
        description: 'Takes road `id` away: its ground gets back what was under it, except where someone has painted over it since.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            return editing(ctx, { type: 'curveRemove', id });
        },
    },
    draw_stream: {
        title: 'Cut a stream',
        description:
            'Cuts a stream bed `width` metres wide along a smooth curve through `anchors` (as draw_road’s), `depth` metres deep at ' +
            'its line and shallowing to nothing at its banks, as the Draw tool’s Stream does. Dry, it is cut that far below the ' +
            'ground. For water, give `water_depth`: its levels are worked out from the ground, stepping down where it falls and ' +
            'pouring over each step; the answer’s `water` has them. Or set them yourself with `level`: it is cut `depth` below the ' +
            'level, like a canal, and holds water to it, only in its bed, its banks above the water sloping up to the ground at 45 ' +
            'degrees. From a lake or a pond, `water_depth` starts at that water’s level and steps down past the ground that holds it: with ' +
            'none that does, it is refused, with where to raise a sill. The answer’s `ran_out` lists other water it let out. Its `dry` lists the stretches left ' +
            'without water, `spills` where it falls out over its bank, and `stops_players` where it left a road a player can’t walk ' +
            'along. The ground only goes down. Water that reaches the area’s edge runs on past it into the scenery band, straight on the way ' +
            'the line ends. Where it meets other water it joins: at one level one surface; higher, it steps down at its mouth (a ' +
            'sill 2 cm over its water, rapids under 1 m, a fall from 1 m); lower, a lake, sea, pond or the main stream it ends in ' +
            'backs up its bed. Refused, nothing changed, when the water would spill sideways out of its bed (in the area or the ' +
            'band), reach a canvas’s edge, or the bed would cross a chasm: a level no higher than the ground at the stream’s low ' +
            'end keeps it in. ' +
            'With `texture` (laid turned by `turn` and `mirror`), its bed is painted bank to bank, dry or under water, its edge fading over `fade` metres; without, it ' +
            'paints nothing. With `id` (from session_info’s streams), that stream is cut anew: the ground it left comes back, its ' +
            'heights and paint, except where someone changed them since; it stays under the roads drawn over it, which fill ' +
            'its new bed (or ford it). A stream that crosses a road with `ford` goes under that road, whenever it is drawn. A `section` on an anchor inside it gives the stream from there to the next anchor with one its own ' +
            '`width`, `depth` and `bank` slope (a pool, a narrows), eased in over `ease` metres centred on the anchor; ' +
            '`section: {}` goes back to the stream’s own. A section’s own `level` (with water) steps the stream there: down a ' +
            'drop of 1 m or more, it falls (the first ground past the step stands 2 cm over the water above, holding it). Right ' +
            'below such a step, ground more than `depth` over its part’s level is taken for a cliff’s face: a dry groove is cut down ' +
            'it, not a bed with water. Anywhere else the bed is cut down to its level.',
        input: {
            anchors: z
                .array(
                    z.object({
                        x: metres,
                        y: metres,
                        in: point.optional(),
                        out: point.optional(),
                        section: z
                            .object({
                                width: z.number().min(1.25).max(30).optional().describe('Metres (default: the stream’s)'),
                                depth: z.number().min(0.25).max(10).optional().describe('Metres (default: the stream’s)'),
                                bank: z
                                    .number()
                                    .min(0.25)
                                    .max(4)
                                    .optional()
                                    .describe('How steep its banks rise above the water: metres up a metre out (default 1, 45 degrees)'),
                                level: z
                                    .number()
                                    .min(-1000)
                                    .max(1000)
                                    .optional()
                                    .describe('Its own water level, a step at this point (a stream with water only)'),
                                ease: ease.optional(),
                            })
                            .optional()
                            .describe('On a point inside the stream: the stream from here has its own shape, to the next point with one'),
                    }),
                )
                .min(2)
                .max(64),
            width: z.number().min(1.25).max(30).describe('Metres (1.25 to 30)'),
            depth: z.number().min(0.25).max(10).describe('Metres (0.25 to 10)'),
            level: z.number().min(-1000).max(1000).optional().describe('The water’s height in metres; none: a dry bed'),
            water_depth: z
                .number()
                .min(0.25)
                .max(10)
                .optional()
                .describe(
                    'Instead of `level`: metres of water in the bed (at most `depth`), its levels worked out from the ground; the ' +
                        'sections’ own levels are left out',
                ),
            texture: texture.optional().describe('A texture id from list_textures to paint the bed with; none: no paint'),
            turn,
            mirror,
            fade: z
                .number()
                .min(0)
                .max(15)
                .optional()
                .describe('Metres over which the bed’s paint fades at its banks (default 1; at most half its width)'),
            id: z.number().int().min(1).optional().describe('A stream to cut anew'),
        },
        async run(ctx, input) {
            const { anchors, width, depth, level, water_depth: water, texture: t, turn: d, mirror: m, id } = input,
                { fade = Math.min(BED_FADE, width / 2) } = input,
                a = areaOf(ctx);
            onArea(a, anchors, a.band?.offset ?? 0);
            if (level !== undefined && water !== undefined) throw new Error('give `level` or `water_depth`, not both');
            const own = (id !== undefined && a.curves.find(c => c.id === id)) || null;
            const before = stopsOf(a),
                ponds = pondsOf(a);
            const r = await ctx.p.edit({
                type: 'curve',
                featureKind: 'stream',
                anchors,
                width,
                depth,
                ...(level !== undefined && { level, faces: facesFor(anchors, depth) }),
                ...(water !== undefined && wetFields(a, anchors, { width, depth, water }, own)),
                ...(t !== undefined && { texture: laid(t, d, m) }),
                ...(t !== undefined && fade > 0 && { fade }),
                ...(id !== undefined && { id }),
            });
            const cut = r.changed && a.curves.find(c => c.id === (id ?? Math.max(...a.curves.map(x => x.id))));
            return answer({
                ...edited(a, r),
                ...(cut && { id: cut.id, ...waterReport(a, cut), ...floodReport(a, ponds, cut.bed ?? []), ...stopsReport(a, before) }),
            });
        },
    },
    draw_lake: {
        title: 'Cut a lake',
        description:
            'Cuts a lake bed inside a closed outline round `anchors` (3 or more, the curve smooth through them), as the Draw tool’s ' +
            'Lake does: `depth` metres at its deepest, falling from the shore by its `profile`: `bell` (smooth, deepest only at its ' +
            'middle; the default), `steep` (full depth within a fifth of `bank`), `capped` (the bell, no deeper than `floor`: a flat ' +
            'floor), or `bowl`, `shelf` and `flat` (over `bank` metres). A shorter `bank` is a steeper shore. Dry, or with `level` ' +
            'holding water to it, as draw_stream’s, with the same refusals, but its water may not reach the area’s edge nor stand higher than a lake, sea or pond it meets; the ground only goes down. `texture` (`turn`, `mirror`) and `fade` paint ' +
            'its bed. With `id` (session_info’s lakes), that lake is cut anew. remove_stream takes it away.',
        input: {
            anchors: z
                .array(z.object({ x: metres, y: metres, in: point.optional(), out: point.optional() }))
                .min(3)
                .max(64),
            depth: z.number().min(0.25).max(10).describe('Metres at its deepest (0.25 to 10)'),
            bank: z.number().min(0.1).max(100).optional().describe('Metres from the shore its bed falls over (default 4)'),
            profile: z.enum(['bell', 'steep', 'capped', 'bowl', 'shelf', 'flat']).optional().describe('Its bed’s shape (default bell)'),
            floor: z.number().min(0.25).max(10).optional().describe('A capped lake’s floor depth, metres'),
            level: z.number().min(-1000).max(1000).optional().describe('The water’s height in metres; none: a dry bed'),
            texture: texture.optional().describe('A texture id from list_textures to paint the bed with; none: no paint'),
            turn,
            mirror,
            fade: z.number().min(0).max(10).optional().describe('Metres over which the bed’s paint fades in from the shore (default 2)'),
            id: z.number().int().min(1).optional().describe('A lake to cut anew'),
        },
        async run(
            ctx,
            { anchors, depth, bank = 4, profile = 'bell', floor, level, texture: t, turn: d, mirror: m, fade = SHORE_FADE, id },
        ) {
            onArea(areaOf(ctx), anchors);
            return drawing(ctx, {
                type: 'curve',
                featureKind: 'stream',
                shape: 'lake',
                anchors,
                depth,
                bank,
                profile,
                ...(profile === 'capped' && { cap: floor ?? Math.min(depth, 1.5) }),
                ...(level !== undefined && { level }),
                ...(t !== undefined && { texture: laid(t, d, m) }),
                ...(t !== undefined && fade > 0 && { fade }),
                ...(id !== undefined && { id }),
            });
        },
    },
    draw_coast: {
        title: 'Cut a coast',
        description:
            'Cuts a sea bed beside a shore line through `anchors` (as draw_road’s), as the Draw tool’s Coast does: on its `sea` ' +
            'side (left or right, walking it from its first point), out to `width` metres, a `shelf` metres wide falling to a fifth ' +
            'of `depth`, then on down to `depth` at its far edge. `depth` is metres cut under the ground at the line, not under the ' +
            'water: give `floor_below_level` instead (with `level`) for a far edge that many metres under the water. Past each ' +
            'end the bed eases out over `shelf` metres; the land side is left as it is. It may not ' +
            'cross itself. Dry, or with `level` holding water, as draw_stream’s, with the same refusals, but its sea runs on past ' +
            'the area’s edge into the band, out to sea. `texture` (`turn`, `mirror`) and `fade` paint its bed. With `id` (session_info’s coasts), that coast is cut anew. ' +
            'remove_stream takes it away.',
        input: {
            anchors: z
                .array(z.object({ x: metres, y: metres, in: point.optional(), out: point.optional() }))
                .min(2)
                .max(64),
            sea: z.enum(['left', 'right']).describe('The sea’s side, walking the line from its first point'),
            width: z.number().min(1.25).max(100).describe('Metres out to sea (1.25 to 100)'),
            shelf: z
                .number()
                .min(0.625)
                .max(99.375)
                .optional()
                .describe('Metres of shallow shelf, at least 0.625 m under the width (default: a third of it)'),
            depth: z
                .number()
                .min(0.25)
                .max(10)
                .optional()
                .describe('Metres cut under the ground at the line, at its far edge (0.25 to 10)'),
            floor_below_level: z
                .number()
                .min(0.25)
                .max(20)
                .optional()
                .describe('With level, in place of depth: its far edge this many metres under the water'),
            level: z.number().min(-1000).max(1000).optional().describe('The water’s height in metres; none: a dry bed'),
            texture: texture.optional().describe('A texture id from list_textures to paint the bed with; none: no paint'),
            turn,
            mirror,
            fade: z
                .number()
                .min(0)
                .max(50)
                .optional()
                .describe('Metres over which the bed’s paint fades at its edges (default 2; at most half its width)'),
            id: z.number().int().min(1).optional().describe('A coast to cut anew'),
        },
        async run(
            ctx,
            {
                anchors,
                sea,
                width,
                shelf,
                depth,
                floor_below_level: below,
                level,
                texture: t,
                turn: d,
                mirror: m,
                fade = Math.min(SHORE_FADE, width / 2),
                id,
            },
        ) {
            const a = areaOf(ctx);
            onArea(a, anchors, a.band?.offset ?? 0);
            if (below !== undefined) {
                if (level === undefined) return answer({ error: 'floor_below_level needs level' });
                // (a coast cuts under the ground at its line: the line's mean height less the floor wanted)
                const shore = anchors.reduce((sum, p) => sum + a.groundAt(p.x, p.y), 0) / anchors.length;
                depth = round(shore - (level - below), 2);
                if (!(depth >= 0.25 && depth <= 10))
                    return answer({
                        error: `the line's ground is ${round(shore, 2)} m on average, so a floor ${below} m under ${level} needs a ${depth} m cut (0.25 to 10): move the line or change level`,
                    });
            }
            if (depth === undefined) return answer({ error: 'give depth, or floor_below_level with level' });
            return drawing(ctx, {
                type: 'curve',
                featureKind: 'stream',
                shape: 'coast',
                anchors,
                sea,
                width,
                bank: shelf ?? Math.max(0.625, width / 3),
                depth,
                ...(level !== undefined && { level }),
                ...(t !== undefined && { texture: laid(t, d, m) }),
                ...(t !== undefined && fade > 0 && { fade }),
                ...(id !== undefined && { id }),
            });
        },
    },
    remove_stream: {
        title: 'Remove a stream, lake or coast',
        description:
            'Takes stream, lake or coast `id` away with its water: the ground it cut and painted comes back, except where someone changed it since.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            if (areaOf(ctx).curves.find(c => c.id === id)?.featureKind !== 'stream') throw new Error(`no stream, lake or coast ${id}`);
            return editing(ctx, { type: 'curveRemove', id });
        },
    },
    draw_bridge: {
        title: 'Build a bridge',
        description:
            'Builds a bridge from `from` to `to` (the middles of its ends, on the ground of each bank), as the Draw tool’s Bridge ' +
            'does: a deck `width` metres across (2 to 10; under 4, creatures can’t pass each other on it), at `deck` metres high (default: level with the higher bank), its ends ' +
            'ramping to it from the ground at each end (at most 0.35 m up a metre). `style` is `planks` (a wood deck on beams, on ' +
            'posts where the ground is far below), `arch` (a stone deck on a masonry arch from the banks), `rope` (slats on ropes ' +
            'hung from posts at the banks, sagging about a twelfth of its length; it ignores `deck`), or `kit:<id>`, a kit of ' +
            'placeables the server lists (the editor’s Style list; one it lacks is built as planks), as wide as its pieces: level ' +
            'at `deck`, or with `deck` left out sloping straight from bank to bank; `rails` (default ' +
            'true) adds rails, parapets or rope handrails along its sides; `arches` (an arch’s, 1 to 8, default 1) sets it on ' +
            'that many arches side by side, with piers and cutwaters between them where there is ground to stand them on, for ' +
            'a long bridge over a river. `via` bends it: points it passes through between its ends, in order, in a smooth ' +
            'curve (up to 16; a bend tighter than the bridge is wide is refused). `textures` gives it textures of the game’s or a ' +
            'hak’s in place of its style’s: `deck` (the planks, a rope bridge’s slats or an arch’s paving), `wood` (beams, posts and ' +
            'rails), `stone` (an arch’s masonry) and `rope` (a rope bridge’s ropes), each a texture’s name; with `id` and no ' +
            '`textures`, the bridge keeps its own. `age` makes it old, as age_objects does a building: worn (boards or slats gone, rails ' +
            'off, parapets broken down; it is walked as before), mossy and grown over with ivy from its banks. The ground stays as it is: the export bakes the bridge into the tiles ' +
            'it crosses and creatures walk over its deck, and under it where there is walkable ground below (NWNX WalkLayers). ' +
            'Run check_paths after: its `bridges` say whether each one is crossed. With `id` (session_info’s bridges), that ' +
            'bridge is changed or moved. remove_bridge takes it away.',
        input: {
            from: point,
            to: point,
            via: z
                .array(point)
                .max(BRIDGE_BENDS_MAX)
                .optional()
                .describe('Points it bends through between its ends, in order (default: straight; with `id`, its own)'),
            width: z.number().min(BRIDGE_WIDTH_MIN).max(BRIDGE_WIDTH_MAX).optional().describe('Metres (2 to 10, default 4)'),
            deck: metres
                .optional()
                .describe(
                    'The deck’s height in metres (default: level with the higher bank; a kit’s slopes from bank to bank; a rope bridge ignores it)',
                ),
            style: z
                .string()
                .refine(bridgeStyle, 'planks, arch, rope or kit:<id>')
                .optional()
                .describe('planks (default), arch, rope, or kit:<id>'),
            rails: z.boolean().optional().describe('Rails or parapets along its sides (default true)'),
            arches: z
                .number()
                .int()
                .min(1)
                .max(BRIDGE_ARCHES_MAX)
                .optional()
                .describe('An arch’s arches side by side, on piers between them (1 to 8, default 1; with `id`, its own)'),
            textures: z
                .object(
                    Object.fromEntries(
                        ['deck', 'wood', 'stone', 'rope'].map(p => [p, z.string().regex(TEXTURE_NAME, 'a texture’s name').optional()]),
                    ),
                )
                .strict()
                .optional()
                .describe(
                    'Its own textures by part (deck, wood, stone, rope): a game’s or hak’s texture name each (find_game_textures); left out, its style’s',
                ),
            age: z
                .object({
                    wear: share.describe('Boards or slats gone, rails off, parapets broken down, stains'),
                    moss: share.describe('Least where the deck is trodden'),
                    ivy: share.describe('Climbing it from its banks'),
                    seed: z.number().int().min(0).optional().describe('Another number, other damage and growth'),
                })
                .strict()
                .optional()
                .describe('Each 0 to 1 (default as new; with `id`, what is left out stays)'),
            id: z.number().int().min(1).optional().describe('A bridge to change or move'),
        },
        async run(ctx, { from, to, width = BRIDGE_WIDTH_DEFAULT, deck, style = 'planks', rails = true, arches, via, textures, age, id }) {
            const a = areaOf(ctx);
            onArea(a, [from, to, ...(via ?? [])]);
            const own = id === undefined ? {} : a.bridges.find(b => b.id === id);
            if (!own) throw new Error(`no bridge ${id}`);
            const ends = [
                [from.x, from.y],
                [to.x, to.y],
            ];
            const bridge = bridgeRecord({
                ...(id !== undefined && { id }),
                from: ends[0],
                to: ends[1],
                via: via ? via.map(p => [p.x, p.y]) : own.via,
                width,
                deck: deck ?? (isKit(style) ? null : defaultDeck(a, ...ends)),
                style,
                rails,
                arches: arches ?? own.arches,
                textures: textures ?? own.textures,
                // (how its deck's texture lies and its footsteps, which this tool doesn't set)
                turn: own.turn,
                surface: own.surface,
                ...((age || own.age) && { age: { ...own.age, ...age } }),
            });
            return editing(ctx, { type: 'bridge', bridge });
        },
    },
    remove_bridge: {
        title: 'Remove a bridge',
        description: 'Takes bridge `id` (session_info’s bridges) away; the ground under it is as it was.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            if (!areaOf(ctx).bridges.some(b => b.id === id)) throw new Error(`no bridge ${id}`);
            return editing(ctx, { type: 'bridgeRemove', id });
        },
    },
    draw_entrance: {
        title: 'Cut an entrance',
        description:
            'Cuts an entrance into the ground at `at`, as the editor\u2019s Entrance tool does: the way into another area, with a door the ' +
            'export makes. `kind`: `cave` (default), `choked` (half fallen in), `gate` (a great carved gate with pillars, statues and ' +
            'steps), `adit` (a timbered mine), `barrow`, `stairwell` (a stair down), `sinkhole` (a path down a pit), `seacave` (its floor ' +
            'just over the water: put it at a cliff\u2019s foot on the shore) or `waterfall` (behind falling water). Best at the foot of a ' +
            'cliff or steep slope: it faces into the rise by itself, and is moved up to a metre along the wall, or made shallower, to ' +
            'stay in one 10 m tile; where it can\u2019t, it is refused and `fits_at` says where near by it does (give its `into_deg` too). On flat ground, and for ' +
            'stairwell and sinkhole, give `into_deg`; there a cave gets a rocky mound of its own. In a cave area, put it on the floor beside a ' +
            'wall. `size` is a cave\u2019s (crawl, person, wagon, maw), or give `width`, `height` and `depth`. The rest is the kind\u2019s ' +
            'unless given. `leads_to` is the tag of the door it leads to, in another area of the same module: link both ways, each ' +
            'to the other\u2019s `door_tag` (`<area>_ent<id>`, known before that area is exported), joining the other area to set its side. With ' +
            '`id` (session_info\u2019s entrances) that entrance is changed, or moved with `at`: what you leave out stays, and the ' +
            'ground it was cut from is put back first. Lead a road to it, look_around at it, and check_paths.',
        input: {
            at: point
                .optional()
                .describe('The mouth\u2019s middle, at the foot of the slope (a sinkhole: the pit\u2019s middle); needed for a new one'),
            into_deg: bearing.optional().describe('The way it goes in: 0 east, 90 north (default: into the rise, or the nearest wall)'),
            kind: z.enum(Object.keys(KINDS)).optional(),
            size: z.enum(Object.keys(CAVE_SIZES)).optional().describe('A natural cave\u2019s size: person is 2.5 m wide, wagon 5, maw 15'),
            width: z.number().min(RANGES.width[0]).max(RANGES.width[1]).optional().describe('Metres'),
            height: z.number().min(RANGES.height[0]).max(RANGES.height[1]).optional().describe('Metres'),
            depth: z.number().min(RANGES.depth[0]).max(RANGES.depth[1]).optional().describe('Metres to its dark back'),
            closure: z.enum(CLOSURES).optional().describe('What closes the mouth'),
            approach: z.enum(APPROACHES).optional().describe('level, steps up to it, a stair down, or a spiral path down a pit'),
            dressing: z.array(z.enum(DRESSING)).optional().describe('What stands about it; [] for none'),
            textures: z
                .object(Object.fromEntries(PARTS.map(([p]) => [p, z.string().regex(TEXTURE_NAME, 'a texture\u2019s name').optional()])))
                .strict()
                .optional()
                .describe('The game\u2019s textures for its parts (find_game_textures), those its kind has; {} for the kind\u2019s own'),
            leads_to: z
                .string()
                .regex(/^[A-Za-z0-9_]{0,32}$/)
                .optional()
                .describe('The tag of the door it leads to; empty for none'),
            id: z.number().int().min(1).optional().describe('An entrance to change or move'),
        },
        async run(ctx, { at, into_deg, size, leads_to, id, ...args }) {
            const a = areaOf(ctx);
            const old = id === undefined ? null : a.entrances.find(e => e.id === id);
            if (id !== undefined && !old) throw new Error(`no entrance ${id}`);
            if (!old && !at) throw new Error('give `at`, where the mouth is');
            const kind = args.kind ?? (old ? entranceOptions(old).kind : 'cave');
            const d = KINDS[kind];
            // (a new kind brings its own options, as the panel's list does; the same kind keeps the entrance's)
            const base = old && !args.kind ? { ...old, ...entranceOptions(old) } : { ...d, width: d.width ?? old?.width ?? 4 };
            if (size && d.width) throw new Error(`\`size\` is a natural cave's: a ${kind} takes width, height and depth`);
            const [w, h, dp] = size ? CAVE_SIZES[size] : [base.width, base.height, base.depth];
            const f = {
                kind,
                width: args.width ?? w,
                height: args.height ?? h,
                depth: args.depth ?? dp,
                closure: args.closure ?? base.closure,
                approach: args.approach ?? base.approach,
                dressing: args.dressing ?? base.dressing,
                surface: base.surface,
                textures: args.textures ?? base.textures,
            };
            if (f.textures && !Object.keys(f.textures).length) delete f.textures;
            const has = partsOf({ ...f, x: 0, y: 0 }).map(([p]) => p);
            const odd = Object.keys(args.textures ?? {}).filter(p => !has.includes(p));
            if (odd.length)
                throw new Error(
                    `this ${kind} has no ${odd.join(' or ')} to texture: ${has.length ? `it has ${has.join(', ')}` : 'its rock is the hill\u2019s'}`,
                );
            const notes = [];
            let entrance;
            if (old && !at && into_deg === undefined) entrance = reshaped(a, old, f);
            else {
                const p = at ?? { x: old.x, y: old.y };
                onArea(a, [p]);
                // (moved: planned on the ground as it was before it was cut)
                let ground = a;
                if (old) {
                    ground = Area.fromJSON(a.toJSON());
                    // (from a copy: the record is the area's own, and uncarve takes its `was` off)
                    uncarve(ground, { ...old });
                }
                const near = nearestEntrance(
                    a.entrances.filter(e => e !== old),
                    p.x,
                    p.y,
                    4,
                );
                if (near) throw new Error(`entrance ${near.id} is there already: give its \`id\` to change it`);
                const c = a.sampleAt(p.x, p.y);
                if (a.void(c.i, c.j)) throw new Error('that is solid rock: in a cave, put it on the floor right beside a wall');
                // (flat where it is put, and a wall near by: an agent's place is a metre or two off the foot, where a person clicks on it)
                const down = f.approach === 'spiral' || f.approach === 'down';
                const dir =
                    into_deg === undefined ? (facing(ground, p, f.approach) ?? (down ? null : nearestWall(ground, p))) : rad(into_deg);
                if (dir === null)
                    throw new Error(
                        'nothing there says which way it goes in (flat ground, or a way down): give `into_deg`, or put it at the foot of a slope',
                    );
                const planned = planEntrance(ground, p, dir, f);
                if (planned.refused)
                    return answer({
                        changed: false,
                        error: 'it would cross a tile\u2019s edge there, even 2 m deep, and the game\u2019s pathfinding fails across one',
                        fits_at: planned.refused.fits.map(q => ({
                            x: round(q.x),
                            y: round(q.y),
                            into_deg: round((dir * 180) / Math.PI, 1),
                        })),
                    });
                entrance = planned.entrance;
                if (f.textures) entrance.textures = f.textures;
                if (Number.isInteger(f.surface)) entrance.surface = f.surface;
                if (planned.moved > 0.05) notes.push(`moved ${round(planned.moved, 1)} m to sit inside one tile`);
                if (planned.asked) notes.push(`${round(entrance.depth)} m deep, not ${planned.asked}, to sit inside one tile`);
                const catalog = new Map((await ctx.lib.textures()).map(t => [t.id, t.category]));
                const behind = groundBehind(ground, entrance);
                entrance.rock = rockFor(catalog.get(behind), behind, t => catalog.has(t));
            }
            if (leads_to) entrance.link = leads_to;
            else if (leads_to === undefined && old?.link) entrance.link = old.link;
            // (`entranceSet` keeps a link it isn't given: one taken away goes first, on its own)
            if (leads_to === '' && old?.link) {
                const cut = await ctx.p.edit({ type: 'set', changes: [{ path: ['entrances', { id }, 'link'] }] });
                if (!cut.changed) return answer(edited(a, cut));
                delete entrance.link;
            }
            if (!old) entrance.id = a.entranceNextId;
            const r = await ctx.p.edit(old ? { type: 'entranceSet', id, entrance } : { type: 'entranceAdd', entrance });
            const v = edited(a, r);
            const made = r.result?.entrance;
            if (r.changed && made) {
                const links = await allLinks(ctx);
                v.entrance = entranceSaid(a, made, links);
                if (made.link) notes.push(linkNote(a, made.link, links));
                const [x, y] = mouthAt(made, -MOUTH_OUT, 0);
                // (a sinkhole's own path is cut to be walked, but too narrow for this check)
                const shut = f.approach === 'spiral' ? null : shutIn(a, { x, y }, MOUTH_WAY);
                if (shut)
                    notes.push(
                        `a player can\u2019t get to its mouth: ${shut} within ${MOUTH_WAY} m of it. Make a way to it (raise a dry shelf or a ` +
                            'causeway through water, ramp a steep bank), or put it elsewhere, and check_paths',
                    );
                if (made.rock && !r.result.painted) notes.push('its rock isn\u2019t painted: this area has 255 textures, the most it can');
            }
            if (notes.some(Boolean)) v.notes = notes.filter(Boolean);
            return answer(v);
        },
    },
    remove_entrance: {
        title: 'Remove an entrance',
        description:
            'Takes entrance `id` (session_info\u2019s entrances) and its door away, and puts back the ground it was cut from. An entrance ' +
            'another area leads to leaves that area\u2019s link leading nowhere.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            const a = areaOf(ctx);
            if (!a.entrances.some(e => e.id === id)) throw new Error(`no entrance ${id}`);
            return editing(ctx, { type: 'entranceRemove', id, restore: true });
        },
    },
    draw_wall: {
        title: 'Build a wall, fence or hedge',
        description:
            'Builds a field wall, fence or hedge through `points` (its middle, in order, in a smooth curve; 0.5 m apart at least, 400 m at ' +
            'most in all), as the Draw tool’s Wall does; `closed` joins the last to the first (a fold, a garden). `corners` numbers the ' +
            'points (from 0) where it turns at once, with cornerstones, instead of in a curve: all four of a square garden’s. An end ' +
            'put on another wall’s line (session_info’s walls), 0.45 m or more from that wall’s ends and gates, joins it in a T, and ' +
            'two that cross are joined too; an end within 0.9 m is put on it for you. `style`: `coursed`, ' +
            'squared stones in rows under a coping (`cap` broad or pointed), or `rough`, weathered rubble with loose stones along an ' +
            'uneven top, for old field walls; or a fence: `rail` (split rails between posts), `picket` (pointed pales), `wattle` (rods ' +
            'woven between stakes), `zigzag` (split rails stacked crosswise, no posts: a frontier farm’s, about 1 m across), `buck` (poles on ' +
            'crossed legs, for rocky or frozen ground, as wide), `iron` (wrought iron bars with spear heads, up to 2.5 m high: a graveyard’s, a ' +
            'manor’s or a town garden’s; with `base` on a low stone wall 45 cm high), `palisade` (round logs sharpened to a point, side by side, up to 3 m high and 2.6 m unless told: a fort’s or a stockade’s); or `hedge`, clipped, up to 2.5 m high, or `deadhedge`, cut branches piled between ' +
            'stakes. These are a far smaller download than stone, but for wattle and deadhedge, half and three quarters of a rough wall’s. ' +
            '`wear` slumps a wall’s top and lays fallen stones at its foot, takes rails and pales off a fence, rusts and bends iron, leaves a hedge ragged; ' +
            '`moss` grows moss on it in patches (not on a clipped hedge or iron, but on iron’s `base`); `ivy` climbs it (not a hedge); creatures can’t cross even a worn one. `soil` darkens the ground along ' +
            'its foot and `weeds` grows grass, nettles and ferns there: a little of both seats it in its field. ' +
            '`look` makes it of a ready-made set of textures to match its surroundings: for stone ' +
            `${lookNames('stone')}; for a fence or dead hedge ${lookNames('wood')}; for iron ${lookNames('iron')}; for a clipped hedge ${lookNames('leaves')}; or \`own\`, its style’s. ` +
            '`textures` names one to three of the game’s instead (find_game_textures; a hedge’s are its leaves, then what is behind them), and ' +
            '`brightness` makes any of them darker or lighter. It follows the ground and blocks walking all ' +
            'along, so give it `gates` where paths go through: `field` (a pair of farm gates, 3.7 m wide), `garden` or `iron` (2 m), `stockade` (3.7 m, leaves of sharpened logs 2.4 m high for a palisade; the module’s doortypes.2da needs a row whose Model is ls_palgate_01), ' +
            'the game’s own doors between posts, or `gap` (2 m, open). Each is put on the wall nearest the point you give, on a ' +
            'fairly straight stretch with 1.2 m of wall each side; `flip` opens it to the other side. Run check_paths after: it walks ' +
            'every gate and names one to slide along (`gates`). A gap left between two walls isn\u2019t a gate to it: keep one off the ' +
            '10 m tile lines, and look for it among its closed_passage warnings. ' +
            'It can’t cross itself or bend tighter than it is thick. With `id` (session_info’s walls), that wall is changed: what ' +
            'you leave out stays, and `gates` is the whole list again (keep a gate’s id: its door in the module goes by it). ' +
            'remove_wall takes it away.',
        input: {
            points: z.array(point).min(2).max(WALL_POINTS_MAX).optional().describe('Needed for a new wall'),
            closed: z.boolean().optional(),
            corners: z
                .array(
                    z
                        .number()
                        .int()
                        .min(0)
                        .max(WALL_POINTS_MAX - 1),
                )
                .optional()
                .describe('Points it turns sharply at, by number from 0 (an open wall’s ends can’t be); [] for none'),
            height: z
                .number()
                .min(WALL_HEIGHT_MIN)
                .max(PALISADE_HEIGHT_MAX)
                .optional()
                .describe(
                    'Metres out of the ground (0.6 to 1.8, a clipped hedge or iron to 2.5, a palisade to 3; default 1.2, a palisade 2.6)',
                ),
            style: z.enum(WALL_STYLES).optional().describe('Default coursed'),
            base: z.boolean().optional().describe('An iron fence on a low stone wall; its height is the two together, 1 m at least'),
            cap: z.enum(WALL_CAPS).optional().describe('A coursed wall’s coping (default broad)'),
            wear: z.number().min(0).max(1).optional().describe('How broken down: 0 new (default), 0.3 a cared-for old wall, 1 half fallen'),
            moss: z.number().min(0).max(1).optional().describe('How mossy: 0 none (default) to 1 overgrown'),
            soil: z.number().min(0).max(1).optional().describe('Dark soil on the ground at its foot: 0 none (default) to 1'),
            weeds: z.number().min(0).max(1).optional().describe('Weeds at its foot: 0 none (default), 0.3 a kept field, 1 overgrown'),
            ivy: z.number().min(0).max(1).optional().describe('Ivy climbing it: 0 none (default), 0.3 a few clumps, 1 smothered'),
            look: z.string().max(20).optional().describe('A ready-made set by name, or `own`'),
            textures: z
                .array(z.string().regex(/^[a-z0-9_]{1,16}$/))
                .max(TEXTURES_MAX)
                .optional()
                .describe('The game’s textures it is made of; [] for its style’s own'),
            brightness: z
                .number()
                .min(BRIGHTNESS_MIN)
                .max(BRIGHTNESS_MAX)
                .optional()
                .describe('1 as its textures are (default), 0.7 darker'),
            seed: z.number().int().min(0).max(0xffffffff).optional().describe('Another number lays other stones'),
            gates: z
                .array(
                    z.object({
                        kind: z.enum(GATE_KINDS),
                        x: z.number(),
                        y: z.number(),
                        flip: z.boolean().optional(),
                        id: z.number().int().min(1).max(999).optional().describe('One the wall has'),
                    }),
                )
                .max(GATES_MAX)
                .optional()
                .describe('Its ways through; [] for none'),
            id: z.number().int().min(1).optional().describe('A wall to change or move'),
        },
        async run(ctx, { points, id, gates, look, ...given }) {
            const a = areaOf(ctx),
                was = id === undefined ? null : a.walls.find(w => w.id === id);
            if (id !== undefined && !was) throw new Error(`no wall ${id}`);
            if (!points && !was) throw new Error('a new wall needs its points');
            onArea(a, points ?? []);
            const closed = given.closed ?? was?.closed,
                others = a.walls.filter(w => w.id !== id);
            // (an end by another wall goes onto it, as the editor's does)
            const put = (p, k) => {
                const on = !closed && (k === 0 || k === points.length - 1) ? joinAt(others, p) : null;
                return on ? [on.x, on.y] : [p.x, p.y];
            };
            if (given.corners) given.corners = [...new Set(given.corners)].sort((x, y) => x - y);
            // (corners are by number: new points leave the old ones' behind)
            else if (points && was?.corners) given.corners = [];
            const style = given.style ?? was?.style ?? 'coursed',
                material = wallMaterial(style);
            if (look !== undefined) {
                const set =
                    look.toLowerCase() === 'own' ? [] : WALL_SETS[material].find(([n]) => n.toLowerCase() === look.toLowerCase())?.[1];
                if (!set) throw new Error(`a ${style} wall’s look is one of ${lookNames(material)}, or own`);
                given.textures ??= set;
            }
            // (stone’s textures are no use to a fence)
            else if (was && wallMaterial(was.style) !== material) given.textures ??= [];
            let wall = wallRecord({
                height: heightDefault(style),
                style: 'coursed',
                seed: a.nextWallId,
                ...was,
                ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)),
                points: points ? points.map(put) : was.points,
            });
            if (gates) {
                // (new ones are numbered past every one the wall has had here)
                let next = nextGateId({ gates: [...(was?.gates ?? []), ...gates.filter(g => g.id)] });
                delete wall.gates;
                for (const g of gates)
                    wall = withGate(wall, {
                        id: g.id ?? next++,
                        kind: g.kind,
                        at: nearestOnWall(wall, g).at,
                        ...(g.flip && { flip: true }),
                    });
            }
            return editing(ctx, { type: 'wall', wall });
        },
    },
    remove_wall: {
        title: 'Remove a wall',
        description: 'Takes wall, fence or hedge `id` (session_info’s walls) away; the ground under it is as it was.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            if (!areaOf(ctx).walls.some(w => w.id === id)) throw new Error(`no wall ${id}`);
            return editing(ctx, { type: 'wallRemove', id });
        },
    },
    draw_cliff: {
        title: 'Raise a cliff',
        description:
            'Raises the ground beside a smooth line through `anchors` (as draw_road’s) by `height` metres, as the Draw tool’s Cliff ' +
            'does: on its `side` (left or right as you walk from its first anchor to its last, or both: a ridge), within `width` ' +
            'metres of it (half each side for both). The line is the top of its face, which runs down and out from it over a ' +
            'quarter of its height (at least about a metre); behind its top the raised ground eases back down over `falloff` ' +
            'metres (default three times its height, a slope you can walk; it reaches that far even past `width`; 0: sheer, a ' +
            'second face). At its ends it comes down to the ground over twice its height (a ridge over one and a half times), its ' +
            'face lying back as it gets lower, so a low end is a grass slope: its face paint thins out from about half its height ' +
            'to a quarter. A ridge with steep sides has a rounded crest. Where a line cliff ' +
            'would leave a strip of ground narrower than 5 m against the area’s edge, it runs on to the edge; a closed outline stays as drawn. `rough` (0 to 1, default 1) makes its top edge wander and dip as rock does, the same every ' +
            'time. A height below zero lowers it. With `closed`, the anchors go round an outline and its inside is raised, a ' +
            'plateau, sheer at the outline or rising over `falloff` metres inward from it (side and width unused). With ' +
            '`texture` (`turn`, `mirror`), its face is painted with it, not the slope behind its top; a ridge’s sides are painted where steep. With `id` (from session_info’s cliffs), that cliff is redrawn: the ground it left gets back what was ' +
            'under it, and what was changed on it since stays, without the cliff’s height under it. Past the area’s edge (its line up ' +
            'to 50 m past) it raises the scenery band too. Objects ' +
            'standing on the ground it changes move up or down with it.',
        input: {
            anchors: z
                .array(z.object({ x: metres, y: metres, in: point.optional(), out: point.optional() }).strict())
                .min(2)
                .max(64),
            height: z.number().min(-50).max(50).describe('Metres (0.25 to 50, below zero to lower)'),
            side: z.enum(['left', 'right', 'both']).optional().describe('Which side it raises (default left)'),
            width: z.number().min(1).max(100).optional().describe('Metres (1 to 100; default 8); not for a closed one'),
            falloff: z
                .number()
                .min(0)
                .max(100)
                .optional()
                .describe('Metres it eases back to the ground over (default: three times its height; a plateau sheer; 0: sheer)'),
            rough: z.number().min(0).max(1).optional().describe('How much its top edge wanders and dips, 0 to 1 (default 1)'),
            closed: z.boolean().optional().describe('The anchors go round an outline (3 at least): a plateau inside it'),
            texture: texture.optional().describe('A texture id from list_textures to paint its steep face with; none: no paint'),
            turn,
            mirror,
            id: z.number().int().min(1).optional().describe('A cliff to redraw'),
        },
        async run(ctx, { anchors, height, side = 'left', width = 8, falloff, rough, closed = false, texture: t, turn: d, mirror: m, id }) {
            const a = areaOf(ctx);
            onArea(a, anchors, a.band?.offset ?? 0);
            return drawing(ctx, {
                type: 'curve',
                featureKind: 'cliff',
                anchors,
                height,
                ...(closed ? { closed: true } : { side, width }),
                ...(falloff !== undefined && { falloff }),
                ...(rough !== undefined && { rough }),
                ...(t !== undefined && { texture: laid(t, d, m) }),
                ...(id !== undefined && { id }),
            });
        },
    },
    remove_cliff: {
        title: 'Remove a cliff',
        description:
            'Takes cliff `id` away: the ground it raised comes back. What was changed on it since stays, without the cliff\u2019s height under it.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            if (areaOf(ctx).curves.find(c => c.id === id)?.featureKind !== 'cliff') throw new Error(`no cliff ${id}`);
            return editing(ctx, { type: 'curveRemove', id });
        },
    },
    draw_forest_edge: {
        title: 'Plant a forest edge',
        description:
            'Places `models` (list_placeables) beside a smooth line through `anchors` (as draw_road’s), as the Draw tool’s Forest ' +
            'edge does: on its `side` (left, right, or both), within `width` metres of it; with `closed`, all over the inside of ' +
            'the outline the anchors go round. A lattice of cells `spacing` metres apart, fixed to the area, each holding a tree ' +
            'at `density` (0 to 1), set off its middle a little, turned and sized (`min_scale` to `max_scale`) at random from ' +
            '`seed`: the same seed plants the same, and a forest drawn again over the same ground keeps its trees there. Never ' +
            'in water, nor nearer than half a cell to another object; with `steep` (default true) only on walkable ground. The ' +
            'forest owns its trees: with `id` (from session_info’s forest_edges) it is planted anew, its trees taken away and ' +
            'placed again, but a tree someone moved or changed since stays where it is.',
        input: {
            anchors: z
                .array(z.object({ x: metres, y: metres, in: point.optional(), out: point.optional() }).strict())
                .min(2)
                .max(64),
            models: z.array(z.string().min(1).max(32)).min(1).max(12),
            shares: z.array(z.number().min(0).max(1000)).max(12).optional().describe('How often each model is picked (default even)'),
            spacing: z.number().min(0.625).max(20).describe('Metres between cells (0.625 to 20)'),
            density: z.number().min(0).max(1).optional().describe('Share of the cells with a tree (default 0.6)'),
            side: z.enum(['left', 'right', 'both']).optional().describe('Which side (default both)'),
            width: z.number().min(1).max(100).optional().describe('Metres (1 to 100; default 10); not for a closed one'),
            closed: z.boolean().optional().describe('The anchors go round an outline (3 at least): trees all over its inside'),
            seed: z
                .number()
                .int()
                .min(0)
                .max(2 ** 31 - 1)
                .optional(),
            min_scale: z.number().min(0.4).max(2).optional(),
            max_scale: z.number().min(0.4).max(2).optional(),
            steep: z.boolean().optional(),
            solid: z.boolean().optional(),
            id: z.number().int().min(1).optional().describe('A forest edge to plant anew'),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            onArea(a, args.anchors, a.band?.offset ?? 0);
            const old = args.id === undefined ? null : a.curves.find(c => c.id === args.id && c.featureKind === 'forest-edge');
            const models = [];
            for (const [n, m] of args.models.entries()) {
                const row = await ctx.lib.placeable(m);
                if (!row) return answer({ error: `no placeable with model ${m}: list_placeables names them` });
                models.push({ model: m, appearance: row.row ?? undefined, base: await ctx.lib.base(m), share: args.shares?.[n] ?? 1 });
            }
            return drawing(ctx, {
                type: 'curve',
                featureKind: 'forest-edge',
                anchors: args.anchors,
                ...(args.closed ? { closed: true } : { side: args.side ?? 'both', width: args.width ?? 10 }),
                spacing: args.spacing,
                density: args.density ?? 0.6,
                seed: args.seed ?? old?.seed ?? Math.floor(Math.random() * 2 ** 31),
                models,
                min: args.min_scale ?? 0.8,
                max: args.max_scale ?? 1.25,
                steep: args.steep ?? true,
                solid: args.solid ?? true,
                ...(args.id !== undefined && { id: args.id }),
            });
        },
    },
    remove_forest_edge: {
        title: 'Remove a forest edge',
        description: 'Takes forest edge `id` away with its trees, but those someone moved or changed since: they stay.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            if (areaOf(ctx).curves.find(c => c.id === id)?.featureKind !== 'forest-edge') throw new Error(`no forest edge ${id}`);
            return editing(ctx, { type: 'curveRemove', id });
        },
    },
    draw_waterfall: {
        title: 'Pour a waterfall',
        description:
            'Pours a waterfall over a line through `anchors` (as draw_road’s), the lip of a drop, as the Draw tool’s Waterfall ' +
            'does: the export throws water over it to the side whose ground is lower, down to level ground or `height` metres ' +
            '(0 or none: to the ground), with the game’s waterfall sound at its foot unless `sound` is false. It changes no ' +
            'ground or paint. Water spilling over a drop into water 1 m lower falls by itself; this is for a fall anywhere else. ' +
            'With `id` (from session_info’s waterfalls), that waterfall is poured anew.',
        input: {
            anchors: z
                .array(z.object({ x: metres, y: metres, in: point.optional(), out: point.optional() }).strict())
                .min(2)
                .max(64),
            height: z.number().min(0).max(200).optional().describe('Metres it drops (0 or none: to the ground)'),
            sound: z.boolean().optional().describe('The game’s waterfall sound at its foot (default true)'),
            id: z.number().int().min(1).optional().describe('A waterfall to pour anew'),
        },
        async run(ctx, { anchors, height, sound, id }) {
            onArea(areaOf(ctx), anchors);
            return drawing(ctx, {
                type: 'curve',
                featureKind: 'waterfall',
                anchors,
                ...(height > 0 && { height }),
                ...(sound === false && { sound: false }),
                ...(id !== undefined && { id }),
            });
        },
    },
    remove_waterfall: {
        title: 'Remove a waterfall',
        description: 'Takes waterfall `id` (drawn with draw_waterfall or the Draw tool) away.',
        input: { id: z.number().int().min(1) },
        async run(ctx, { id }) {
            if (areaOf(ctx).curves.find(c => c.id === id)?.featureKind !== 'waterfall') throw new Error(`no waterfall ${id}`);
            return editing(ctx, { type: 'curveRemove', id });
        },
    },
    draw_megalith: {
        title: 'Place a stone circle',
        description:
            'Places `count` placeables of `blueprint` (list_blueprints, kind placeable) evenly round a circle, as the Draw tool’s ' +
            'Megalith does: centred on `centre`, the first stone at `rim`, each facing along the ring. The stones and their ' +
            'group are one change: one undo takes them all back. Refused if a stone would stand off the area or over a chasm, ' +
            'or the stones would be under 0.5 m apart. `name` labels them in the editor.',
        input: {
            centre: point,
            rim: point.describe('The first stone; its distance from the centre is the radius'),
            count: z.number().int().min(3).max(64).optional().describe('Stones (3 to 64; default 12)'),
            blueprint: z
                .string()
                .regex(/^[a-z0-9_]{1,16}$/i)
                .describe('A placeable blueprint’s resref'),
            name: z.string().max(64).optional(),
        },
        async run(ctx, { centre, rim, count = 12, blueprint, name }) {
            onArea(areaOf(ctx), [centre, rim]);
            return editing(ctx, {
                type: 'megalith',
                blueprint,
                ...(name && { label: name }),
                groupId: newGroupId(),
                centre,
                rim,
                count,
            });
        },
    },
    room: {
        title: 'Cut a room',
        description: 'In a cave or an interior: the room a drag from `from` to `to` cuts out of the rock, its floor painted `texture`.',
        input: { from: point, to: point, texture: texture.optional() },
        async run(ctx, { from, to, texture: t }) {
            const a = areaOf(ctx);
            if (!a.enclosed()) return answer({ error: 'rooms are cut in a cave or an interior; this area is a surface' });
            onArea(a, [from, to]);
            return editing(ctx, { type: 'room', from, to, ...(t ? { texture: t } : {}) });
        },
    },
    ramp: {
        title: 'Ramp',
        description:
            'A ramp from `from` to `to`: up or down by `rise` m (default: to the ground at `to`), kept walkable unless told not, ' +
            '`width` m wide, stairs of `step` m when given, `carve` to cut into the ground as well as fill. The outer metre of its ' +
            'width slopes into the ground beside it. `rise` counts from the ground at `from`, not from a height of its own. Up a cliff ' +
            'the game\u2019s tiles may shut one under 8 m wide: make it 8 m, or run it along the middle of a row of 10 m tiles (x or y at 5, 15, 25...). ' +
            '`not_walkable` in the answer says where a player would be stopped on it or getting on and off it: undo and lay it ' +
            'longer, wider (5 m at least up a cliff) or elsewhere.',
        input: {
            from: point,
            to: point,
            rise: z.number().finite().min(-50).max(50).optional(),
            keep_walkable: z.boolean().optional(),
            width: z.number().min(1).max(100).optional().describe('Metres (default 6)'),
            step: z.number().min(0.1).max(0.7).optional(),
            carve: z.boolean().optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            onArea(a, [args.from, args.to]);
            const width = args.width ?? 6,
                ground = a.heightAt(args.to.x, args.to.y);
            const r = await ctx.p.edit({
                type: 'ramp',
                from: args.from,
                to: args.to,
                rise: args.rise ?? null,
                keepWalkable: args.keep_walkable ?? true,
                width,
                step: args.step ?? null,
                carve: args.carve ?? true,
            });
            const v = edited(a, r);
            if (r.changed) {
                const plan = r.result?.plan;
                if (plan?.eased && args.rise === undefined && Math.abs(plan.hB - ground) > 0.3)
                    v.note = `eased to stay walkable: it ends at ${round(plan.hB)} m, not at the ground's ${round(ground)} m`;
                const stops = rampStops(a, args.from, args.to, width);
                if (!stops.length && tilesMayShut(a, args.from, args.to, width))
                    v.check =
                        'between drops, the game\u2019s tiles may shut a ramp under 8 m wide that runs at an angle or beside a 10 m tile ' +
                        'line: make it 8 m wide, or lay it straight along x or y in the middle of a row of tiles (5, 15, 25...), and check_paths';
                if (stops.length) v.not_walkable = stops.map(s => ({ at: { x: round(s.at.x, 1), y: round(s.at.y, 1) }, why: s.why }));
            }
            return answer(v);
        },
    },
    draw_descent: {
        title: 'Cut a descent',
        description:
            'In a cave or an interior: a way down of several floors, as the editor\u2019s Descent tool cuts it, over the whole tiles of the ' +
            'box from `from` to `to`. Halls lie side by side along the box\u2019s longer side, each `drop` m under the last, joined by a walkable ' +
            'ramp at alternating ends. Each floor takes 20 m across the box, and the halls 40 m of length at least. The first hall is at ' +
            'the ground\u2019s height there, or the cave\u2019s floor where it is still rock, so a passage dug to it meets it level. ' +
            'What is in the box is cut through: plan rooms, water and entrances round it, or in its halls after. ' +
            'The answer lists the halls from the top down, with their floors.',
        input: {
            from: point,
            to: point,
            floors: z.number().int().min(2).max(12).optional().describe('How many (default: as many as the box has room for, 6 at most)'),
            drop: z.number().min(1).max(20).optional().describe('Metres from a floor to the next (default 5, a 14 degree ramp)'),
            from_far_side: z.boolean().optional().describe('Start at the north (or east) side of the box; default the south (or west) one'),
            headroom: z
                .number()
                .min(2)
                .max(20)
                .optional()
                .describe('The ceiling over the floor, metres, in the whole area (default: the area\u2019s own, else 4)'),
            texture: texture.optional().describe('A texture id from list_textures for the floors; none: they keep the rock\u2019s'),
        },
        async run(ctx, { from, to, floors, drop = 5, from_far_side = false, headroom, texture: t }) {
            const a = areaOf(ctx);
            if (!a.enclosed()) return answer({ error: 'descents are cut in a cave or an interior; this area is a surface' });
            onArea(a, [from, to]);
            const box = descentPlan(a, from, to, { floors: 2, drop }).box;
            const across = Math.min(box.x1 - box.x0, box.y1 - box.y0);
            const cmd = {
                type: 'descent',
                from,
                to,
                floors: floors ?? Math.max(2, Math.min(6, Math.floor(across / 20))),
                drop,
                flip: from_far_side,
                headroom: headroom ?? a.clearance ?? 4,
                ...(t && { texture: t }),
            };
            // (asked first: one that can't be made is no edit)
            const plan = descentPlan(a, from, to, cmd);
            if (plan.error) return answer({ changed: false, error: plan.error });
            const r = await ctx.p.edit(cmd);
            return answer({
                ...edited(a, r),
                ...(r.changed && {
                    ramp_degrees: Math.round(plan.degrees),
                    headroom_m: cmd.headroom,
                    halls: plan.halls.map(({ rect, floor }) => ({
                        floor_m: round(floor),
                        x0: round(rect.x0),
                        y0: round(rect.y0),
                        x1: round(rect.x1),
                        y1: round(rect.y1),
                    })),
                }),
            });
        },
    },
    water_add: {
        title: 'Add water',
        description: 'A body of water filling the hollow round (x, y) up to `level` m (default: 0.5 m over the ground there).',
        input: { x: metres, y: metres, level: z.number().finite().min(-100).max(200).optional() },
        async run(ctx, { x, y, level }) {
            const a = areaOf(ctx);
            onArea(a, [{ x, y }]);
            const { i, j } = a.sampleAt(x, y);
            return editing(ctx, { type: 'waterAdd', i, j, level: level ?? a.heights[j * a.nx + i] + 0.5 });
        },
    },
    water_level: {
        title: 'Water level',
        description:
            'Sets a body of water’s level: the one at (`x`, `y`), or the one with `id` (inspect_region’s water list; ids stay ' +
            'the same when other water is drained).',
        input: { ...whichWater, level: z.number().finite().min(-100).max(200) },
        async run(ctx, args) {
            const body = waterBody(areaOf(ctx), args);
            if (typeof body === 'string') return answer({ error: body });
            return editing(ctx, { type: 'waterLevel', body, level: args.level });
        },
    },
    water_drain: {
        title: 'Drain water',
        description: 'Drains a body of water: the one at (`x`, `y`), or the one with `id` (inspect_region’s water list).',
        input: whichWater,
        async run(ctx, args) {
            const body = waterBody(areaOf(ctx), args);
            if (typeof body === 'string') return answer({ error: body });
            return editing(ctx, { type: 'waterDrain', body });
        },
    },
    place_objects: {
        title: 'Place objects',
        description:
            'Places models (list_placeables) on the ground, each standing on its own base. `baked` (default) bakes it into the ' +
            'tiles; false makes it a real placeable in the game (inside the area only). `age` (baked only) wears it, grows moss and ivy ' +
            'on it or ruins it: whole buildings, statues, headstones. `level_pct` levels the ground under it (level_objects changes ' +
            'it later). `in_the_wall` names any that ended wholly inside a cave’s rock.',
        input: {
            objects: z
                .array(
                    z.object({
                        model: z.string().min(1).max(32),
                        x: metres,
                        y: metres,
                        bearing_deg: bearing.optional(),
                        tilt_deg: tilt.optional(),
                        scale: z.number().min(0.1).max(10).optional(),
                        solid: z.boolean().optional(),
                        baked: z.boolean().optional(),
                        age: z.object(ageing).optional(),
                        level_pct: levelPct.optional(),
                    }),
                )
                .min(1)
                .max(LIMITS.records),
        },
        async run(ctx, { objects }) {
            const a = areaOf(ctx);
            const values = [],
                bases = new Map();
            for (const [n, o] of objects.entries()) {
                const baked = o.baked ?? true;
                onArea(a, [o], baked ? (a.band?.offset ?? 0) : 0);
                const row = await ctx.lib.placeable(o.model);
                if (!row) return answer({ error: `no placeable with model ${o.model}: list_placeables names them` });
                if (!baked && row.row == null) return answer({ error: `${o.model} is baked only: the game has no placeable of it` });
                if (!baked && o.age) return answer({ error: 'only a baked object ages: the game draws a placeable from its own model' });
                const base = await ctx.lib.base(o.model);
                bases.set(o.model, base);
                const v = {
                    id: a.nextObjectId + n,
                    model: o.model,
                    appearance: row.row ?? undefined,
                    x: o.x,
                    y: o.y,
                    z: 0,
                    bearing: rad(o.bearing_deg ?? 0),
                    scale: o.scale ?? 1,
                    solid: o.solid ?? true,
                    baked,
                };
                if (o.tilt_deg) setTilt(v, ...o.tilt_deg.map(rad));
                if (o.age) patchAge(v, ageOf(o.age));
                v.z = standsAt(v, base, (u, w) => a.groundAt(u, w));
                if (o.level_pct != null) {
                    const pad = await ctx.lib.pad(o.model);
                    if (!pad) return answer({ error: `${o.model} has no base to level the ground under` });
                    setLevel(v, true, o.level_pct / 100, pad.outline, pad.door);
                }
                values.push(v);
            }
            return placing(ctx, { type: 'add', list: 'objects', values }, 'objects', { baseOf: o => bases.get(o.model) });
        },
    },
    scatter: {
        title: 'Scatter',
        description:
            'Scatters `models` along a stroke, as the Scatter brush does: about `density` objects per 100 m², sizes from `min_scale` ' +
            'to `max_scale`, only on walkable dry ground when `steep` is false (default true keeps them off steep ground), from ' +
            '`seed` (the same seed scatters the same). `erase` takes the objects under the brush away instead. With `creatures` ' +
            `in place of \`models\`, it scatters placed creatures (each facing its own way, on walkable dry ground only, at most ` +
            `${CREATURE_CAP} a call, \`creature_density\` per 100 m²: each is a creature ` +
            'with its own AI in the game); with `erase` too, it takes only the creatures under the brush away.',
        input: {
            points: z.array(point).min(1).max(LIMITS.points),
            radius,
            models: z.array(z.string().min(1).max(32)).max(12).optional(),
            creatures: z
                .array(
                    z.object({
                        blueprint: z.string().regex(/^[a-z0-9_]{1,16}$/i),
                        name: z.string().max(64).optional(),
                        fields: thingFields.optional(),
                        share: z.number().min(0).max(1000).optional(),
                    }),
                )
                .max(12)
                .optional()
                .describe('Creature blueprints (list_blueprints kind creature; a look with its `thing`’s name and fields)'),
            seed: z
                .number()
                .int()
                .min(0)
                .max(2 ** 31 - 1)
                .optional(),
            density: z.number().min(0.1).max(60).optional().describe('Per 100 m² (default 12): no two nearer than √(100 / density) m'),
            creature_density: z
                .number()
                .min(0.01)
                .max(CREATURE_DENSITY_MAX)
                .optional()
                .describe(`With \`creatures\`: creatures per 100 m² (default ${CREATURE_DENSITY})`),
            min_scale: z.number().min(0.4).max(2).optional(),
            max_scale: z.number().min(0.4).max(2).optional(),
            lean_deg: z.number().min(0).max(30).optional().describe('Each leans any way by up to this (old gravestones)'),
            steep: z.boolean().optional(),
            solid: z.boolean().optional(),
            erase: z.boolean().optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            onArea(a, args.points, args.radius + (a.band?.offset ?? 0));
            if (args.creatures) {
                if (args.models?.length) return answer({ error: 'scatter takes `models` or `creatures`, not both' });
                if (!args.erase && !args.creatures.length) return answer({ error: 'scatter needs creatures (or erase)' });
                const creatures = [];
                for (const c of args.erase ? [] : args.creatures)
                    creatures.push({
                        blueprint: c.blueprint,
                        label: c.name ?? c.blueprint,
                        ...(c.name && { name: c.name }),
                        ...(c.fields && { fields: await fieldsSet(ctx, 'creature', undefined, c.fields) }),
                        ...(c.share != null && { share: c.share }),
                    });
                return editing(ctx, {
                    type: 'stroke',
                    tool: 'scatter',
                    kind: 'creature',
                    radius: args.radius,
                    erase: !!args.erase,
                    seed: args.seed ?? Math.floor(Math.random() * 2 ** 31),
                    density: args.creature_density ?? CREATURE_DENSITY,
                    cap: CREATURE_CAP,
                    creatures,
                    points: args.points.map(p => ({ x: p.x, y: p.y, dt: 0.1 })),
                });
            }
            if (!args.erase && !args.models?.length) return answer({ error: 'scatter needs models (or erase)' });
            const models = [];
            for (const m of args.erase ? [] : args.models) {
                const row = await ctx.lib.placeable(m);
                if (!row) return answer({ error: `no placeable with model ${m}: list_placeables names them` });
                models.push({ model: m, appearance: row.row ?? undefined, base: await ctx.lib.base(m) });
            }
            return editing(ctx, {
                type: 'stroke',
                tool: 'scatter',
                radius: args.radius,
                erase: !!args.erase,
                seed: args.seed ?? Math.floor(Math.random() * 2 ** 31),
                density: args.density ?? 12,
                min: args.min_scale ?? 0.8,
                max: args.max_scale ?? 1.25,
                ...(args.lean_deg && { lean: rad(args.lean_deg) }),
                steep: args.steep ?? true,
                solid: args.solid ?? true,
                models,
                points: args.points.map(p => ({ x: p.x, y: p.y, dt: 0.1 })),
            });
        },
    },
    paint_lights: {
        title: 'Light the tiles',
        description:
            'Gives tiles their own lights, as the editor\u2019s Light tool does: two a tile, 5 m over its middle and reaching 14 m, so a broad ' +
            'wash of colour a tile (10 m) at a time, not a lamp (for a lamp or torch, place a placeable that gives light). `look` is ' +
            `${LIGHT_PRESETS.map(p => `\`${p.id}\` (${p.hint[0].toLowerCase()}${p.hint.slice(1)})`).join(', ')}; or give the ` +
            '`colours` of the two. Where: the tiles touched by `points` with `radius`, those with their middle in `region`, or `all`. ' +
            'The game shows them by day too: outdoors, light only an area that is mostly seen by night, or a dark spot. A few warm ' +
            'pools where people are read better than every tile lit.',
        input: {
            look: z.enum(LIGHT_PRESETS.map(p => p.id)).optional(),
            colours: z
                .array(z.union([z.string().min(1).max(32), z.number().int().min(0).max(31)]))
                .min(1)
                .max(2)
                .optional()
                .describe(`One or two, by name or lightcolor.2da row: ${LIGHT_COLORS.map(c => c.name).join(', ')}`),
            points: z.array(point).min(1).max(1024).optional(),
            radius: z.number().min(0).max(50).optional().describe('Metres round each point (default 0: the tile it is in)'),
            region: region.optional(),
            all: z.boolean().optional().describe('Every tile'),
        },
        async run(ctx, { look, colours, points, radius: r = 0, region: g, all }) {
            const a = areaOf(ctx);
            if (!look === !colours) return answer({ error: 'give a `look`, or `colours`' });
            if ([points, g, all].filter(Boolean).length !== 1) return answer({ error: 'say where: `points`, a `region` or `all`' });
            const row = c => {
                const at = typeof c === 'number' ? c : LIGHT_COLORS.findIndex(l => l.name.toLowerCase() === c.trim().toLowerCase());
                if (at < 0) throw new Error(`no tile light colour ${c}: ${LIGHT_COLORS.map(l => l.name).join(', ')}`);
                return at;
            };
            const pair = look ? LIGHT_PRESETS.find(p => p.id === look).lights : [row(colours[0]), colours.length > 1 ? row(colours[1]) : 0];
            let cmd = { type: 'lightFill', pair: [...pair] };
            if (points) {
                onArea(a, points);
                cmd = { type: 'stroke', tool: 'light', radius: r, pair: [...pair], points };
            } else if (g) {
                const mid = [];
                for (let y = TILE / 2; y < a.sizeY; y += TILE)
                    for (let x = TILE / 2; x < a.sizeX; x += TILE)
                        if (
                            x >= Math.min(g.x0, g.x1) &&
                            x <= Math.max(g.x0, g.x1) &&
                            y >= Math.min(g.y0, g.y1) &&
                            y <= Math.max(g.y0, g.y1)
                        )
                            mid.push({ x, y });
                if (!mid.length) return answer({ error: 'no tile has its middle in that region: tiles are 10 m' });
                cmd = { type: 'stroke', tool: 'light', radius: 0, pair: [...pair], points: mid };
            }
            const before = JSON.stringify(a.lights);
            const e = await ctx.p.edit(cmd);
            const v = edited(a, e);
            const day = lightKind(a, false) === 'day' && pair.some(Boolean);
            return answer({
                ...v,
                ...(e.changed && before === JSON.stringify(a.lights) && { note: 'they had those lights already' }),
                lights: pair.map(p => LIGHT_COLORS[p].name),
                tiles_lit: `${litTiles(a)} of ${a.tiles * a.tilesY}`,
                ...(day && { by_day: 'this area has daylight, and the lights show in it too' }),
            });
        },
    },
    edit_by_rule: {
        title: 'Edit by rule',
        description:
            'Paints, raises, lowers, scatters or replaces one texture with another wherever the ground meets conditions, instead of along a stroke: the ground decides ' +
            'where, as it does in nature. Each condition in `where` is a range `{ min?, max?, soft? }` of something the ground has: ' +
            '`slope` (degrees), `height` (m), `water` (m from water 0.1 m deep or more; 0 in it, so min 0.5 keeps out of it), ' +
            '`cliff` (m from ground steeper than 45°, above it as well as below: add a `height` range for its foot alone), `objects` (m from an object, or only `models`), `texture` (m from ground ' +
            'painted one of `ids`; 0 on it), and on an import `original` (m from ground its original tiles had as one of ' +
            '`surfaces`: dirt for its old roads, sand for its beaches; 0 on it). A sample outside any range is left alone; `soft` ' +
            '(in the range’s unit) eases it in from the range’s edge, so edges blend. `noise` breaks it into patches: `scale` m ' +
            'across, keeping `cover` (0 to 1) of the ground. `region` limits it to a rectangle. Examples: long grass on low damp ' +
            'ground (water { min: 1, max: 10, soft: 4 }, slope { max: 15 }, original { surfaces: [grass], max: 0 }, noise { scale: ' +
            '12, cover: 0.6 }); dirt worn beside a road (original { surfaces: [dirt], min: 0.3, max: 1.5, soft: 1 }); rocks at ' +
            'cliff feet (cliff { max: 3 }, slope { max: 30 }, height { max: the ground below }); trees in clumps (noise { scale: 25, cover: 0.3 }). On an import a ' +
            'rule keeps off what was built (ground of wood, metal, carpet or paving stone: docks, decks, squares; the stone at ' +
            'its cliffs’ feet is rock, not kept off) unless `over_built`; paint keeps off its cliff faces and raise and lower 3 m ' +
            'from its cliffs unless `over_cliffs`. The answer says how much ground it covered and kept off, and a scatter how many ' +
            'it placed, where, and why it skipped the rest: look_around after. `replace` repaints the ground painted `from` with `texture`, ' +
            'its share of a blended sample only, fading over `fade` m of the ground beside it; with no conditions the band past the edge too.',
        input: {
            action: z.enum(['paint', 'raise', 'lower', 'scatter', 'replace']),
            from: z.string().min(1).max(64).optional().describe('replace: the texture id it repaints (as inspect_region names it)'),
            fade: z.number().min(0).max(20).optional().describe('replace: metres its paint fades over the ground beside it (default 2)'),
            where: z
                .object({
                    slope: range.optional(),
                    height: range.optional(),
                    water: range.optional(),
                    cliff: range.optional(),
                    objects: range.extend({ models: z.array(z.string().min(1).max(32)).max(24).optional() }).optional(),
                    texture: range.extend({ ids: z.array(texture).min(1).max(12) }).optional(),
                    original: range
                        .extend({
                            surfaces: z
                                .array(z.enum(Object.keys(SURFACES)))
                                .min(1)
                                .max(8),
                        })
                        .optional()
                        .describe('An import only: metres from ground its original tiles walked as one of `surfaces`'),
                })
                .strict()
                .optional(),
            noise: z
                .object({
                    scale: z.number().min(1).max(500).describe('Metres across a patch'),
                    cover: z.number().min(0).max(1).describe('Share of the ground kept'),
                    soft: z.number().min(0.01).max(0.5).optional().describe('How soft the patches’ edges are (default 0.15)'),
                    seed: z
                        .number()
                        .int()
                        .min(0)
                        .max(2 ** 31 - 1)
                        .optional(),
                })
                .optional(),
            region: region.optional(),
            texture: texture.optional(),
            turn,
            mirror,
            strength: z.number().min(0.05).max(1).optional().describe('paint: how fully it covers where the rule holds (default 1)'),
            amount: z.number().min(0.05).max(20).optional().describe('raise and lower: metres where the rule holds fully'),
            models: z.array(z.string().min(1).max(32)).max(12).optional(),
            density: z.number().min(0.1).max(60).optional().describe('scatter: objects per 100 m² where the rule holds fully (default 4)'),
            min_scale: z.number().min(0.4).max(2).optional(),
            max_scale: z.number().min(0.4).max(2).optional(),
            seed: z
                .number()
                .int()
                .min(0)
                .max(2 ** 31 - 1)
                .optional(),
            solid: z.boolean().optional(),
            steep: z.boolean().optional(),
            over_cliffs: z.boolean().optional(),
            over_built: z.boolean().optional().describe('On an import, also edit its built ground (docks, decks, paving)'),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const where = structuredClone(args.where ?? {});
            const n = a.nx * a.ny;
            // (an import's ground is one picture to the editor: its original tiles say what was planks, paving or road)
            const ground = await originalGround(ctx, a);
            if (where.original) {
                if (!ground) return answer({ error: 'original is for an imported area' });
                if (!ground.rows) return answer({ error: `the engine can't say what this import's ground was: ${ground.why}` });
                const rows = new Set(where.original.surfaces.map(x => SURFACES[x]));
                const { surfaces: _, ...r } = where.original;
                delete where.original;
                where.samples = { ...r, bits: sampleBits(n, k => rows.has(ground.rows[k])) };
            }
            // (what a rule keeps off on an import: what its tiles built, and for paint their cliff faces, which stretch a texture.
            // Their cliffs' feet are walked as stone too: stone within CLIFF_FOOT m of a cliff is rock, not paving.)
            let keep = null;
            if (isImport(a)) {
                const steep = slopes(a);
                const face = k => steep[k] >= CLIFF_SLOPE;
                const fromCliff = distances(a.nx, a.ny, face);
                const built = new Set(BUILT.map(x => SURFACES[x]));
                const isBuilt = k =>
                    !args.over_built &&
                    !!ground?.rows &&
                    built.has(ground.rows[k]) &&
                    !(ground.rows[k] === SURFACES.stone && fromCliff[k] <= CLIFF_FOOT);
                const off = k => isBuilt(k) || (args.action === 'paint' && !args.over_cliffs && face(k));
                let any = false;
                const bits = sampleBits(n, k => {
                    const v = off(k);
                    any ||= v;
                    return v;
                });
                if (any) keep = bits;
            }
            const moves = args.action === 'raise' || args.action === 'lower';
            // (an import's cliffs are its ground with the tile's rocks fixed along them: the rule keeps off them)
            if (moves && isImport(a) && !args.over_cliffs && !(where.cliff?.min >= 3))
                where.cliff = { ...where.cliff, min: 3, soft: where.cliff?.soft ?? 2 };
            if (where.cliff && where.cliff.max != null && where.cliff.min != null && where.cliff.max < where.cliff.min)
                return answer({
                    error: `on an import, raise and lower keep 3 m from its cliffs: cliff max ${where.cliff.max} leaves nothing (over_cliffs if asked to reshape them)`,
                });
            const cmd = { type: 'rule', action: args.action, where };
            if (keep) cmd.keep = keep;
            if (args.noise) cmd.noise = { ...args.noise, seed: args.noise.seed ?? Math.floor(Math.random() * 2 ** 31) };
            if (args.region) cmd.region = args.region;
            if (args.action === 'paint') {
                if (!args.texture) return answer({ error: 'paint needs a texture' });
                cmd.texture = laid(args.texture, args.turn, args.mirror);
                cmd.strength = args.strength ?? 1;
            } else if (args.action === 'replace') {
                if (!args.from || !args.texture) return answer({ error: 'replace needs from and texture' });
                cmd.from = args.from;
                cmd.texture = laid(args.texture, args.turn, args.mirror);
                cmd.fade = args.fade ?? 2;
            } else if (args.turn !== undefined || args.mirror !== undefined)
                return answer({ error: `turn and mirror are for paint, not ${args.action}` });
            if (moves) {
                if (!args.amount) return answer({ error: `${args.action} needs an amount` });
                cmd.amount = args.amount;
            }
            if (args.action === 'scatter') {
                if (!args.models?.length) return answer({ error: 'scatter needs models' });
                const models = [];
                for (const m of args.models) {
                    const row = await ctx.lib.placeable(m);
                    if (!row) return answer({ error: `no placeable with model ${m}: list_placeables names them` });
                    models.push({ model: m, appearance: row.row ?? undefined, base: await ctx.lib.base(m) });
                }
                Object.assign(cmd, {
                    models,
                    density: args.density ?? 4,
                    min: args.min_scale ?? 0.8,
                    max: args.max_scale ?? 1.25,
                    seed: args.seed ?? Math.floor(Math.random() * 2 ** 31),
                    solid: args.solid ?? true,
                    steep: args.steep ?? true,
                });
            }
            // (how much ground the rule takes, from this copy before it is sent: an empty rule is said so, not sent)
            const { weights, rect } = ruleWeights(a, cmd);
            const free = keep ? ruleWeights(a, { ...cmd, keep: undefined }).weights : null;
            let full = 0,
                some = 0,
                kept = 0;
            if (rect)
                for (let j = rect.j0; j <= rect.j1; j++)
                    for (let i = rect.i0; i <= rect.i1; i++) {
                        const k = j * a.nx + i;
                        const w = weights[k];
                        if (w > 0.002) some++;
                        if (w > 0.95) full++;
                        if (free && free[k] > 0.002 && !(w > 0.002)) kept++;
                    }
            const m2 = SPACING * SPACING;
            const keptNote = kept ? { kept_off_m2: Math.round(kept * m2) } : {};
            if (!some)
                return answer({ changed: false, seq: null, error: 'no ground meets these conditions: nothing was changed', ...keptNote });
            const r = await ctx.p.edit(cmd);
            const v = edited(a, r);
            return answer({
                ...v,
                covers_m2: { fully: Math.round(full * m2), partly: Math.round((some - full) * m2) },
                ...keptNote,
                ...(r.result?.skipped
                    ? {
                          placed: r.result.added?.length ?? 0,
                          skipped: { near_a_thing: r.result.skipped.near, too_steep: r.result.skipped.steep },
                          placed_within: spread(r.result.added ?? []),
                      }
                    : {}),
                ...(cmd.noise ? { noise_seed: cmd.noise.seed } : {}),
                ...(cmd.seed != null ? { seed: cmd.seed } : {}),
            });
        },
    },
    rebuild_brief: {
        title: 'Rebuild brief',
        description:
            'For rebuilding an imported area rather than reworking it: what must stay joined up and what the area is like, so new ' +
            'landscape keeps its spirit. `transitions` lead to other areas: each must stay, on its `edge` (it meets the next area ' +
            'there). The other originals (doors, waypoints, creatures, placeables, sounds, triggers) and the tiles’ `structures` ' +
            'may move within reason. `character` is the original look: tileset, ground textures by share, what its pieces were ' +
            'made of, its light and fog. `layout` is a tile to a cell, north row first (~ deep water, - shallows, ^ cliff, . land), ' +
            'with each cell’s height. Then: clear_for_rebuild, landscape it (draw_coast, draw_cliff, draw_stream, draw_road to ' +
            'every transition and door, draw_forest_edge, edit_by_rule, scatter), move_originals where the new ground wants them, ' +
            'and check_paths until every transition joins.',
        input: {},
        async run(ctx) {
            const a = areaOf(ctx);
            if (!isImport(a)) return answer({ error: 'a rebuild is for an imported area: this one was made in the Landscaper' });
            const raw = await placedOriginals(ctx, a);
            const told = new Map((await originalsOf(ctx, a)).map(d => [d.key, d]));
            const ground = await originalGround(ctx, a);
            const pieces = await piecesOf(ctx.lib, a.objects);
            const at = g => ({ x: round(g.x, 1), y: round(g.y, 1) });
            const others = kind =>
                raw
                    .filter(g => g.kind === kind && !leadsAway(g))
                    .map(g => ({ key: g.key, tag: g.tag || undefined, name: g.name || undefined, model: g.model || undefined, ...at(g) }));
            const objectOf = new Map(a.objects.map(o => [o.id, o]));
            const kinds = {};
            for (const [id, p] of pieces) {
                kinds[p.kind] ??= { count: 0, textures: {} };
                const k = kinds[p.kind];
                k.count++;
                for (const t of p.textures) k.textures[t] = (k.textures[t] ?? 0) + 1;
                if (p.kind === 'structure') {
                    k.list ??= [];
                    k.list.push({ id, ...at(objectOf.get(id)), size_m: p.size_m, textures: p.textures.slice(0, 4) });
                }
            }
            const top = (o, n) =>
                Object.entries(o)
                    .sort((p, q) => q[1] - p[1])
                    .slice(0, n)
                    .map(([t]) => t);
            const samples = (ground?.textures ?? []).reduce((s, t) => s + t.samples, 0) || 1;
            return answer({
                area: a.name,
                size_m: { east: a.sizeX, north: a.sizeY },
                transitions: raw.filter(leadsAway).map(g => ({ ...told.get(g.key), edge: edgeOf(a, g.x, g.y) ?? 'inside' })),
                doors: others('door'),
                waypoints: others('waypoint'),
                triggers: others('trigger'),
                sounds: others('sound'),
                placeables: others('placeable'),
                creatures: others('creature').map(({ name, ...c }) => ({ name, ...c })),
                structures: kinds.structure?.list ?? [],
                character: {
                    tileset: ground?.tileset ?? null,
                    ground: (ground?.textures ?? []).slice(0, 10).map(t => ({
                        texture: t.name,
                        walks_as: surfaceName(t.surface),
                        share: `${Math.round((100 * t.samples) / samples)}%`,
                    })),
                    pieces: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, { count: v.count, made_of: top(v.textures, 5) }])),
                    atmosphere: a.atmosphere,
                },
                layout: layout(a),
                edge_band_m: EDGE_BAND,
            });
        },
    },
    clear_for_rebuild: {
        title: 'Clear for rebuild',
        description:
            'Clears an imported area for a rebuild: its tiles’ ground is painted over with `ground_texture` and their baked pieces ' +
            '(tile rims, trees, rocks, structures) are taken out, but for the pieces in `keep_pieces` (ids: rebuild_brief lists ' +
            'the structures). Its originals (doors, transitions, creatures, placeables) and their scripts stay, set on the new ' +
            'ground (one on a deck or a table comes down to it: move_originals them where they belong). `smooth_m` rounds ' +
            'off the tiles’ steps and terraces over that many metres, keeping the big shape (default 6; 0 keeps the heights). ' +
            'The kept pieces keep their height from then on, whatever is done to the ground under them, and the smoothing ' +
            `leaves the ground under them and ${HELD_MARGIN} m round them. The band past the edge is filled again from the new ground ` +
            '(refill_band), after the import’s water, a body a tile, is joined into whole seas that run on past it. Undo takes it back in as many steps as it says. The export then builds every tile anew as the ' +
            'Landscaper’s.',
        input: {
            ground_texture: texture,
            smooth_m: z.number().min(0).max(30).optional(),
            keep_pieces: z.array(z.number().int().min(0)).max(1000).optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const refused = purgeRefusal(a);
            if (refused) return answer({ error: refused });
            if (!(await ctx.lib.textures()).some(t => t.id === args.ground_texture))
                return answer({ error: `no texture ${args.ground_texture}: list_textures names them` });
            const src = await ctx.engine.get(`/api/legacy-tiles?name=${encodeURIComponent(importOf(a))}`);
            if (src.status !== 200) return answer({ error: src.body.error ?? `the engine answered ${src.status}` });
            const plan = planPurge(a, src.body, { grass: args.ground_texture, scenery: true });
            if (plan.refused) return answer({ error: plan.refused });
            const keep = new Set(args.keep_pieces ?? []);
            const pieces = await piecesOf(ctx.lib, a.objects);
            let steps = 0;
            const removed = {};
            if (plan.command) {
                plan.command.objects = plan.command.objects.filter(o => !keep.has(o.id));
                for (const o of plan.command.objects) {
                    const k = pieces.get(o.id)?.kind ?? 'other';
                    removed[k] = (removed[k] ?? 0) + 1;
                }
                const r = await ctx.p.edit(plan.command);
                if (!r.changed) return answer({ error: r.error ?? 'the clearing was not taken' });
                steps++;
            }
            // (a kept dock or deck keeps its height whatever is done to the ground under it later)
            const held = a.objects.filter(o => keep.has(o.id));
            if (held.length) {
                const r = await ctx.p.edit({
                    type: 'set',
                    changes: held.map(o => ({ path: ['objects', { id: o.id }, 'fixed'], value: true })),
                });
                if (!r.changed) return answer({ error: r.error ?? 'holding the kept pieces was not taken', undo_steps: steps });
                steps++;
            }
            const smooth = args.smooth_m ?? 6;
            if (smooth > 0) {
                const boxes = [];
                for (const o of held) {
                    const m = await ctx.lib.model(o.model);
                    boxes.push(m?.min ? boxOf(o, m) : { x0: o.x - 5, y0: o.y - 5, x1: o.x + 5, y1: o.y + 5 });
                }
                const soft = smoothed(a.heights, a.nx, a.ny, Math.max(1, Math.round(smooth / SPACING)));
                const h = boxes.length ? heldUnder(a.heights, soft, a.nx, boxes, HELD_MARGIN) : soft;
                const r = await ctx.p.edit({ type: 'heights', heights: toBase64(new Uint8Array(h.buffer)) });
                if (!r.changed) return answer({ error: r.error ?? 'the smoothing was not taken', undo_steps: steps });
                steps++;
            }
            // (the import's sea, a body a tile held to its tile, joined into whole seas that run on past the edge)
            const tiled = a.water.filter(b => b.bounds).length;
            if (tiled) {
                const r = await ctx.p.edit({ type: 'waterJoin' });
                if (!r.changed) return answer({ error: r.error ?? 'joining the water was not taken', undo_steps: steps });
                steps++;
            }
            // (an original keeps the height it had over the old ground unless moved: each is moved where it is, onto the new ground)
            const placed = (await placedOriginals(ctx, a)).map(g => ({
                key: g.key,
                x: g.x,
                y: g.y,
                bearing: g.bearing ?? 0,
                ...(Array.isArray(g.outline) && g.outline.length > 2 ? { outline: g.outline } : {}),
            }));
            if (placed.length) {
                const r = await ctx.p.edit({ type: 'moveMany', originals: placed });
                if (!r.changed)
                    return answer({ error: r.error ?? 'setting the originals on the new ground was not taken', undo_steps: steps });
                steps++;
            }
            // (the scenery past the edge goes on with the new ground, not the old tiles')
            let halo = false;
            if (a.band) {
                const r = await ctx.p.edit({ type: 'bandFill' });
                if (!r.changed) return answer({ error: r.error ?? 'refilling the band was not taken', undo_steps: steps });
                halo = true;
                steps++;
            }
            return answer({
                changed: steps > 0,
                originals_grounded: placed.length,
                pieces_held: held.length,
                water_bodies_joined: tiled ? { tile_bodies: tiled, now: a.water.length } : undefined,
                band_refilled: halo,
                repainted_m2: Math.round(plan.ground.samples * SPACING * SPACING),
                removed,
                kept: [...plan.kept.map(k => ({ id: k.id, why: k.why })), ...[...keep].map(id => ({ id, why: 'keep_pieces' }))],
                smoothed_m: smooth,
                undo_steps: steps,
                next: 'look_around, then landscape it; refill_band and check_paths before you are done',
            });
        },
    },
    refill_band: {
        title: 'Refill the band',
        description:
            'Grows the band past the area’s edge (the scenery the game shows beyond it, 50 m out) again from the ground near ' +
            'the edge as it is now: its slopes going on and levelling off, its paint’s patches going on as patches, its water ' +
            'running on. Do it when a rebuild’s edge is done, so the scenery past it goes on with the new land and sea. What was ' +
            'shaped in the band before (a coast’s sea drawn out past the edge) is replaced. One undo step.',
        input: {},
        async run(ctx) {
            if (!areaOf(ctx).band) return answer({ error: 'this area has no band (a cave or an interior has none)' });
            return editing(ctx, { type: 'bandFill' });
        },
    },
    fill_ambience: {
        title: 'Fill with ambience',
        description:
            'Puts particles where the area calls for them, as the Ambience tool’s Fill does, in place of those kinds’ earlier ones: ' +
            '`mist` on water, `waterfall` and `rapids` spray where water drops, `leaves` under trees (spread over a big crown), `fireflies` on grass by water ' +
            '(night only), `motes` and `shafts` of light in gaps between trees and at cave mouths (day only), `sand` on dune crests, ' +
            '`snow` on snowy ridges, `groundfog` in hollows, `embers` over fires. Fill last, once the ground, water and trees stand. ' +
            'Every draw_waterfall has its spray already. Pick the kinds that suit the place, not all. Birds: place_ambience. look_around ' +
            'only sketches particles and birds, as soft dots; the game draws them properly.',
        input: {
            kinds: z.array(z.enum(FILL_KINDS)).min(1),
            density: thick,
            wind: blows,
            seed: z.number().int().min(0).optional().describe('The same seed fills the same'),
        },
        async run(ctx, { kinds, density = 1, wind, seed }) {
            const a = areaOf(ctx);
            const ids = [...new Set(kinds)];
            const chosen = await particleKinds(ctx, ids);
            const lookups = await ambienceLookups(ctx, a);
            const e = await ctx.p.edit({
                type: 'ambienceFill',
                kinds: ids,
                known: ids,
                density,
                wind: windOf(wind),
                seed: seed ?? Math.floor(Math.random() * 2 ** 31),
                ...lookups,
            });
            const now = await ambienceNow(ctx, a);
            const none = chosen.filter(k => !now.placed[k.id]);
            return answer({
                ...edited(a, e),
                ...now,
                ...(none.length && { no_place_for: Object.fromEntries(none.map(k => [k.id, `nothing here is one: ${k.where}`])) }),
            });
        },
    },
    place_ambience: {
        title: 'Place ambience',
        description:
            'Places one kind of particles, or birds, at `points`: one at each, or with a `radius` a few scattered round it; `leaves` ' +
            'only under a tree’s crown. Birds are ' +
            'placed only so, and one is enough: `murmuration` (starlings, best at dusk), `skein` (geese in a V), `crows`, `hawk`. ' +
            'The game’s camera can’t look above level, so put them 50 to 80 m from where players stand, across a valley or a lake. ' +
            'None lands nearer another of its kind than the kind’s own spacing. `erase` takes away the kind’s within `radius`.',
        input: {
            kind: z
                .string()
                .min(1)
                .max(32)
                .describe(`${FILL_KINDS.join(', ')}, murmuration, skein, crows or hawk`),
            points: z.array(point).min(1).max(256),
            radius: z.number().min(0).max(50).optional().describe('Metres (default 0: at the point itself)'),
            density: thick,
            wind: blows,
            erase: z.boolean().optional(),
        },
        async run(ctx, { kind, points, radius: r = 0, density = 1, wind, erase }) {
            const a = areaOf(ctx);
            onArea(a, points);
            await particleKinds(ctx, [kind]);
            const had = a.ambience.length;
            // (leaves keep under the trees' crowns, which the stroke carries as Fill does)
            const trees = kind === 'leaves' && !erase ? await ambienceLookups(ctx, a) : null;
            const e = await ctx.p.edit({
                type: 'stroke',
                tool: 'ambience',
                ...(trees && { names: trees.names, crowns: trees.crowns, canopies: trees.canopies }),
                radius: r,
                kind,
                erase: !!erase,
                density,
                wind: windOf(wind),
                seed: Math.floor(Math.random() * 2 ** 31),
                points: points.map(p => ({ x: p.x, y: p.y })),
            });
            const by = a.ambience.length - had;
            return answer({
                ...edited(a, e),
                ...(erase ? { removed: -by } : { added: by }),
                ...(!by && {
                    note: erase
                        ? `no ${kind} there`
                        : `one is too near already, or it is rock or a chasm${kind === 'leaves' ? ', or no tree’s crown is over it' : ''}`,
                }),
                ...(await ambienceNow(ctx, a)),
            });
        },
    },
    clear_ambience: {
        title: 'Clear ambience',
        description: 'Takes away every placement of `kinds` of particles and birds, or all of them. The spray draw_waterfall brings stays.',
        input: { kinds: z.array(z.string().min(1).max(32)).min(1).optional() },
        async run(ctx, { kinds }) {
            const a = areaOf(ctx);
            const had = a.ambience.length;
            const ids = kinds ?? [...new Set(a.ambience.map(p => p.kind))];
            if (!had) return answer({ changed: false, removed: 0, note: 'the area has no ambience' });
            const e = await ctx.p.edit({ type: 'ambienceClear', kinds: ids });
            return answer({ ...edited(a, e), removed: had - a.ambience.length, ...(await ambienceNow(ctx, a)) });
        },
    },
    move_originals: {
        title: 'Move originals',
        description:
            'Moves an imported area’s own doors, waypoints, creatures, placeables, sounds and triggers (by `key`, from ' +
            'rebuild_brief or session_info) to new places, as one change: where the new landscape wants them. A transition ' +
            `stays within ${EDGE_BAND} m of the edge it was on, since it meets the next area there. A trigger’s outline moves ` +
            'with it.',
        input: {
            moves: z
                .array(z.object({ key: z.string().min(1).max(200), x: metres, y: metres, bearing_deg: bearing.optional() }))
                .min(1)
                .max(200),
        },
        async run(ctx, { moves }) {
            const a = areaOf(ctx);
            const raw = new Map((await placedOriginals(ctx, a)).map(g => [g.key, g]));
            const list = [];
            for (const m of moves) {
                const g = raw.get(m.key);
                if (!g) return answer({ error: `no original ${m.key} in the area (taken out, or not this area’s)` });
                onArea(a, [m]);
                if (leadsAway(g)) {
                    const was = edgeOf(a, g.x, g.y);
                    if (was && edgeOf(a, m.x, m.y) !== was)
                        return answer({
                            error: `${g.tag || m.key} leads to another area from the ${was} edge: keep it within ${EDGE_BAND} m of it`,
                        });
                }
                const dx = m.x - g.x,
                    dy = m.y - g.y;
                const e = {
                    key: m.key,
                    x: round(m.x),
                    y: round(m.y),
                    bearing: m.bearing_deg === undefined ? (g.bearing ?? 0) : rad(m.bearing_deg),
                };
                if (Array.isArray(g.outline) && g.outline.length > 2) e.outline = g.outline.map(([x, y]) => [round(x + dx), round(y + dy)]);
                list.push(e);
            }
            return editing(ctx, { type: 'moveMany', originals: list });
        },
    },
    remove_originals: {
        title: 'Remove originals',
        description:
            'Takes an imported area’s own placeables, creatures, waypoints, sounds or doors out (by `key`), as one change. ' +
            'Transitions to other areas can’t be taken out: move them instead. Their scripts may name what you take out: prefer ' +
            'moving.',
        input: { keys: z.array(z.string().min(1).max(200)).min(1).max(500) },
        async run(ctx, { keys }) {
            const a = areaOf(ctx);
            const raw = new Map((await placedOriginals(ctx, a)).map(g => [g.key, g]));
            for (const k of keys) {
                const g = raw.get(k);
                if (!g) return answer({ error: `no original ${k} in the area` });
                if (leadsAway(g)) return answer({ error: `${g.tag || k} leads to another area: it stays (move_originals moves it)` });
            }
            return editing(ctx, { type: 'removeMany', originals: keys });
        },
    },
    check_paths: {
        title: 'Check paths',
        description:
            'The engine’s path check of your copy of the area, as the export runs it: a player’s clicks between places across ' +
            'it, and whether every transition and door can be walked to from the others: `all_joined`, and for each its group ' +
            '(one group: all joined; a door counts as reached from ground within 4 m of it; it says nothing of the ground between: `gates` and `cut_off_ground` do), the Landscaper’s own waypoints, ' +
            'transition triggers and entrances among them. `apart_from_most` names those cut off from the rest. `waypoints_apart` ' +
            'lists waypoints the transitions don’t reach (a bird’s perch may be meant so). `routes.long` were walked in shorter clicks; `failed_routes` says where and why others stopped (`from` and `to` are the check’s own sample points, not ways to build), with the costly tile ([east, north], 10 m each, from 0) near there; `bridges`, whether each bridge is crossed end to end; `gates`, each wall\u2019s ' +
            'gate that can\u2019t be used, where and why, or that every one can; `cut_off_ground`, walkable ground no way leads to (a cliff\u2019s top may be ' +
            'meant so; a yard isn\u2019t); `other_warnings`, the rest, by kind. Takes a few seconds; saves nothing.',
        input: {},
        async run(ctx) {
            const a = areaOf(ctx);
            const raw = await placedOriginals(ctx, a);
            // (an import's own doors and transitions aren't the check's places: a waypoint where a player stands to use each,
            // in the copy sent only)
            const marks = [];
            const extra = [];
            let id = Math.max(a.nextThingId, 1) + 100000;
            for (const g of raw) {
                if (!(leadsAway(g) || g.kind === 'door' || g.kind === 'waypoint')) continue;
                const name = g.tag || g.key;
                approaches(a, g).forEach(([x, y], n) => {
                    const tag = `ls_chk_${marks.length}_${n}`;
                    extra.push({ id: id++, kind: 'waypoint', blueprint: '', x, y, bearing: 0, tag });
                    marks.push({ tag, name, kind: leadsAway(g) ? `transition (${g.kind})` : g.kind });
                });
            }
            const { query, body } = checkRequest(a, extra);
            const t0 = Date.now();
            const r = await ctx.engine.check(query, body);
            if (r.status !== 200) return answer({ error: r.body.error ?? `the engine answered ${r.status}` });
            const rep = r.body;
            const points = rep.fixed?.points ?? [];
            const index = new Map(points.map((p, k) => [p.tag, k]));
            const pairs = (rep.fixed?.joined ?? [])
                .map(([p, q]) => [index.get(p), index.get(q)])
                .filter(([p, q]) => p != null && q != null);
            const group = groupsOf(points.length, pairs);
            // (each original: its best side, on the walkmesh first, then in the biggest group)
            const size = {};
            for (const gnum of group) size[gnum] = (size[gnum] ?? 0) + 1;
            const by = new Map();
            for (const m of marks) {
                const k = index.get(m.tag);
                const p = k == null ? null : points[k];
                const v = { name: m.name, kind: m.kind, on_walkmesh: !!p?.walkmesh, group: p?.walkmesh ? group[k] : null, at: p?.at };
                const was = by.get(m.name);
                const better = !was || (v.on_walkmesh && !was.on_walkmesh) || (v.group && was.group && size[v.group] > size[was.group]);
                if (better) by.set(m.name, v);
            }
            // (the Landscaper's own places the check knows by their tags: waypoints, transition triggers, entrances, the start)
            points.forEach((p, k) => {
                if (p.tag?.startsWith('ls_chk_')) return;
                const t = a.things.find(t => t.tag === p.tag);
                const kind =
                    t?.kind === 'waypoint' ? 'waypoint' : t?.kind === 'trigger' ? 'transition (trigger, added)' : 'entrance or start';
                by.set(`own:${p.tag}`, { name: p.tag, kind, on_walkmesh: !!p.walkmesh, group: p.walkmesh ? group[k] : null, at: p.at });
            });
            const places = [...by.values()].map(v => ({ ...v, at: v.at?.map(c => round(c, 1)) }));
            // (what a player must reach: the transitions and doors; a waypoint may be a bird's perch or a spawn point)
            const must = places.filter(p => p.kind !== 'waypoint');
            const groups = new Set(must.map(p => p.group));
            // (the group most of them share: one transition cut off mustn't make every waypoint look apart)
            const count = {};
            for (const p of must) if (p.group) count[p.group] = (count[p.group] ?? 0) + 1;
            const main = Object.keys(count).sort((x, y) => count[y] - count[x])[0] ?? null,
                // (two groups as large: neither is the rest)
                tied = Object.values(count).filter(c => c === count[main]).length > 1;
            const failed = (rep.warnings ?? []).filter(w => w.kind === 'failed_route' || w.type === 'failed_route');
            const gates = (rep.warnings ?? []).filter(w => w.kind === 'gate_not_reached');
            const others = (rep.warnings ?? []).filter(w => !failed.includes(w) && !gates.includes(w));
            const near = list => list.map(c => round(c, 1));
            const gated = (a.walls ?? []).some(w => w.gates?.length);
            return answer({
                all_joined: must.every(p => p.on_walkmesh && p.group) && groups.size <= 1,
                routes: rep.routes,
                transitions_and_doors: must,
                apart_from_most: must.filter(p => tied || String(p.group) !== main).map(p => p.name),
                waypoints_apart: places
                    .filter(p => p.kind === 'waypoint' && String(p.group) !== main)
                    .map(p => ({ name: p.name, at: p.at, on_walkmesh: p.on_walkmesh })),
                failed_routes: failed.slice(0, 8).map(w =>
                    routeSaid(
                        w,
                        others.filter(o => o.kind === 'expensive_crossing' && o.tile).map(o => o.tile),
                    ),
                ),
                // (each bridge walked end to end, 3 m past each end: crossed or not)
                ...(rep.bridges?.length && { bridges: rep.bridges.map((b, k) => ({ id: a.bridges[k]?.id, crossed: b.crossed })) }),
                ...((gated || gates.length) && {
                    gates: gates.length
                        ? gates.map(g => ({ wall: g.wall, gate: g.gate, at: near(g.at), why: g.why }))
                        : 'every gate can be used',
                }),
                ...(rep.apart?.length && { cut_off_ground: rep.apart.map(p => ({ m2: p.m2, at: near(p.at), box: near(p.box) })) }),
                ...(others.length && { other_warnings: warningsByKind(others) }),
                took_s: round((Date.now() - t0) / 1000, 1),
            });
        },
    },
    age_objects: {
        title: 'Age objects',
        description:
            'Wears placed objects, grows moss and ivy on them (each 0 to 1), or ruins, abandons or burns them: any baked ones, buildings ' +
            'and headstones alike, each in its own way. What isn’t given stays as it is; all 0 and `standing` is as new. `reshuffle` ages ' +
            'them another way: other stains, other holes. A ruin still blocks as the whole building.',
        input: { ids, ...ageing, reshuffle: z.boolean().optional() },
        async run(ctx, { ids: list, reshuffle, ...set }) {
            const a = areaOf(ctx),
                wanted = new Set(list);
            const found = a.objects.filter(o => wanted.has(o.id));
            const old = found.filter(o => o.baked !== false && !o.model.startsWith('@import:'));
            const cant = found.filter(o => !old.includes(o)).map(o => o.id);
            const not_there = list.filter(id => !found.some(o => o.id === id));
            if (!old.length)
                return answer({
                    error: cant.length
                        ? `only what is baked into the terrain ages, and no import’s own piece: not ${cant.join(', ')}`
                        : `no objects ${not_there.join(', ')}`,
                });
            const cmd = ageCommand(old, { ...ageOf(set), ...(reshuffle && { shuffle: true }) });
            if (!cmd) return answer({ changed: false, note: 'they are aged so already, or nothing was asked for' });
            const v = edited(a, await ctx.p.edit(cmd));
            return answer({ ...v, ...(cant.length && { cannot_age: cant }), ...(not_there.length && { not_there }) });
        },
    },
    level_objects: {
        title: 'Level the ground under objects',
        description:
            'Levels the ground under placed objects (a building: at its door, so the door is flush with the ground), as Place’s ' +
            '“Level the ground under it”: `level_pct` 100 lays a flat pad, less goes only part of the way; null turns it off and ' +
            'gives the ground back. The ground stays theirs: moved, turned or removed, they give it back.',
        input: { ids, level_pct: levelPct.nullable() },
        async run(ctx, { ids: list, level_pct }) {
            const a = areaOf(ctx),
                wanted = new Set(list),
                found = a.objects.filter(o => wanted.has(o.id)),
                not_there = list.filter(id => !found.some(o => o.id === id)),
                changes = [],
                cannot = [];
            for (const o of found) {
                const next = { level: o.level };
                if (level_pct == null) setLevel(next, false);
                else {
                    const pad = o.model.startsWith('@import:') ? null : await ctx.lib.pad(o.model).catch(() => null);
                    if (!pad) {
                        cannot.push(o.id);
                        continue;
                    }
                    setLevel(next, true, level_pct / 100, pad.outline, pad.door);
                }
                if (JSON.stringify(next.level) === JSON.stringify(o.level)) continue;
                const path = ['objects', { id: o.id }, 'level'];
                changes.push(next.level ? { path, value: next.level } : { path });
            }
            const extra = { ...(cannot.length && { no_base: cannot }), ...(not_there.length && { not_there }) };
            if (!changes.length)
                return answer(
                    found.length > cannot.length
                        ? { changed: false, note: 'they are levelled so already', ...extra }
                        : { error: 'nothing to level', ...extra },
                );
            return answer({ ...edited(a, await ctx.p.edit({ type: 'set', changes })), ...extra });
        },
    },
    remove_objects: {
        title: 'Remove objects',
        description: 'Takes the objects of these ids (inspect_region lists them) away.',
        input: { ids },
        async run(ctx, { ids: list }) {
            return removing(ctx, 'objects', list);
        },
    },
    add_things: {
        title: 'Add things',
        description:
            'Adds creatures, waypoints, triggers, sounds, encounters, stores, items, doors or placeables. A kind with a blueprint ' +
            'takes its `blueprint` resref (list_blueprints); a trigger or an encounter takes an `outline` of 3 or more corners. ' +
            '`fields` sets what differs from the blueprint: a creature’s look ({ "Appearance_Type": row }, as list_blueprints ' +
            'gives it), a trigger’s LinkedTo, a torch lit with { "AnimationState": 4, "Static": 0 } (5 is off, 1 open, 2 closed). `name` is what players see. In a cave or an interior, `in_the_wall` names any that ended ' +
            'in the rock or on the wall’s face, with the nearest floor: move those with edit_thing, but for what hangs on a wall.',
        input: {
            things: z
                .array(
                    z.object({
                        kind: z.enum(['creature', 'waypoint', 'trigger', 'sound', 'encounter', 'store', 'item', 'door', 'placeable']),
                        x: metres,
                        y: metres,
                        blueprint: z.string().max(16).optional(),
                        bearing_deg: bearing.optional(),
                        tilt_deg: tilt.optional(),
                        scale: thingSize.optional(),
                        raise_m: raise.optional(),
                        outline: z
                            .array(z.tuple([metres, metres]))
                            .min(3)
                            .max(64)
                            .optional(),
                        tag: z.string().max(32).optional(),
                        name: z.string().max(64).optional(),
                        fields: thingFields.optional(),
                    }),
                )
                .min(1)
                .max(100),
        },
        async run(ctx, { things }) {
            const a = areaOf(ctx);
            const values = [];
            for (const [n, t] of things.entries()) {
                onArea(a, [t, ...(t.outline ?? []).map(([x, y]) => ({ x, y }))]);
                const k = THING_KINDS.find(x => x.kind === t.kind);
                if (k.blueprint && !t.blueprint) return answer({ error: `a ${t.kind} needs its blueprint (list_blueprints)` });
                if (k.shape && !t.outline) return answer({ error: `a ${t.kind} needs an outline` });
                const id = a.nextThingId + n;
                const v = {
                    id,
                    kind: t.kind,
                    blueprint: t.blueprint ?? '',
                    x: round(t.x),
                    y: round(t.y),
                    bearing: rad(t.bearing_deg ?? 0),
                };
                if (t.tilt_deg && t.kind === 'placeable') setTilt(v, ...t.tilt_deg.map(rad));
                if (t.scale !== undefined && SIZED_THINGS.has(t.kind)) setScale(v, t.scale);
                setRaise(v, t.raise_m);
                if (t.outline) v.outline = t.outline;
                v.tag = t.tag ?? (k.blueprint ? undefined : `${t.kind === 'waypoint' ? 'WP' : 'TRG'}_${a.name}_${id}`.slice(0, 32));
                if (v.tag === undefined) delete v.tag;
                if (t.name) v.name = t.name;
                const fields = t.fields && (await fieldsSet(ctx, t.kind, {}, t.fields));
                if (fields) v.fields = fields;
                values.push(v);
            }
            return placing(ctx, { type: 'add', list: 'things', values }, 'things');
        },
    },
    edit_thing: {
        title: 'Edit a thing',
        description:
            'Changes a thing’s tag, name (what players see), place, bearing, size, raise or fields: a creature’s look is ' +
            '{ "Appearance_Type": row } (list_blueprints gives the rows), and the pictures follow.',
        input: {
            id: z.number().int().min(0),
            tag: z.string().max(32).optional(),
            name: z.string().max(64).optional(),
            x: metres.optional(),
            y: metres.optional(),
            bearing_deg: bearing.optional(),
            tilt_deg: tilt.optional(),
            scale: thingSize.optional(),
            raise_m: raise.optional(),
            fields: thingFields.optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const t = a.things.find(x => x.id === args.id);
            if (!t) return answer({ error: `no thing ${args.id}` });
            const next = structuredClone(t);
            if (args.tag !== undefined) next.tag = args.tag;
            if (args.name !== undefined) next.name = args.name;
            if (args.x !== undefined) next.x = round(args.x);
            if (args.y !== undefined) next.y = round(args.y);
            onArea(a, [next]);
            if (args.bearing_deg !== undefined) next.bearing = rad(args.bearing_deg);
            if (args.tilt_deg && t.kind !== 'placeable') return answer({ error: `only a placeable tilts, not a ${t.kind}` });
            if (args.tilt_deg) setTilt(next, ...args.tilt_deg.map(rad));
            if (args.scale !== undefined && !SIZED_THINGS.has(t.kind)) return answer({ error: `a ${t.kind} has no size` });
            if (args.scale !== undefined) setScale(next, args.scale);
            if (args.raise_m !== undefined) setRaise(next, args.raise_m);
            if (args.fields) {
                const fields = await fieldsSet(ctx, t.kind, t.fields, args.fields);
                if (fields) next.fields = fields;
                else delete next.fields;
            }
            const changes = recordChanges(['things', { id: t.id }], t, next);
            if (!changes.length) return answer({ changed: false, seq: null, error: null });
            return placing(ctx, { type: 'set', changes }, 'things', { ids: [t.id] });
        },
    },
    remove_things: {
        title: 'Remove things',
        description: 'Takes the things of these ids away.',
        input: { ids },
        async run(ctx, { ids: list }) {
            return removing(ctx, 'things', list);
        },
    },
    list_looks: {
        title: 'List looks, skies and music',
        description:
            'What set_look takes: the looks (each a light by day and night, fog, a sky and water that go together) with the sky each ' +
            'gets here, the skies, and the water\u2019s looks. With `music` or `sound`, the game\u2019s music and ambient sounds whose names ' +
            'hold that word instead ("" for all, up to 60).',
        input: { music: z.string().max(64).optional(), sound: z.string().max(64).optional() },
        async run(ctx, { music, sound }) {
            if (music !== undefined || sound !== undefined) {
                const lists = await ctx.engine.get('/api/area-lists');
                if (lists.status !== 200) return answer({ error: lists.body.error ?? `the engine answered ${lists.status}` });
                const find = (rows, q) => {
                    const all = (rows ?? []).filter(r => r.name.toLowerCase().includes(q.toLowerCase()));
                    return { found: all.length, rows: all.slice(0, 60).map(r => ({ row: r.row, name: r.name })) };
                };
                return answer({
                    ...(music !== undefined && { music: find(lists.body.music, music) }),
                    ...(sound !== undefined && { sounds: find(lists.body.ambient, sound) }),
                });
            }
            const skies = await skiesOf(ctx);
            return answer({
                looks: PRESETS.map(p => {
                    const got = withLook({}, p);
                    return {
                        look: p.id,
                        name: p.name,
                        time: p.time,
                        view_distance_m: p.fogClip,
                        light: p.time === 'night' ? p.moon.diffuse : p.sun.diffuse,
                        fog: p.time === 'night' ? p.moon.fog : p.sun.fog,
                        sky: got.sky ?? skies.game.find(r => r.row === got.skyRow)?.name ?? null,
                    };
                }),
                skies: [
                    ...skies.ours.map(s => ({ sky: s.id, name: s.name, ...(s.preset && { suits: s.preset }) })),
                    ...skies.game.map(r => ({ sky: r.row, name: r.name })),
                ],
                water: WATER_LOOKS.map(l => l.id),
                ...(ctx.p.area && { now: lookSaid(ctx.p.area, skies) }),
            });
        },
    },
    set_look: {
        title: 'Set the light, sky, weather and music',
        description:
            'Sets how the area looks and sounds as a whole, by name, as the editor\u2019s Sky & fog panel and Area settings do. `look` sets ' +
            'its light by day and night, fog, sky and water at once (list_looks); start with it, then change what you want: `sky`, ' +
            '`time` (cycle, or always day or night), `view_distance`, the `sun`\u2019s and `moon`\u2019s colours and fog, `water`, the game\u2019s ' +
            'moving `grass` on ground painted with grass, `shadow_strength`, the `weather` (chances in %), the `music` and the ambient ' +
            '`sound`. What you leave out stays. Everything given is one undo step. Under a roof there is no sky, weather or grass. ' +
            'look_around shows the light and sky by day; look_in_game the game\u2019s own.',
        input: {
            look: z.enum(PRESETS.map(p => p.id)).optional(),
            sky: z
                .union([z.string().min(1).max(64), z.number().int().min(0)])
                .optional()
                .describe('A sky\u2019s id, row or name (list_looks)'),
            time: z
                .enum(['cycle', 'day', 'night'])
                .optional()
                .describe(
                    'cycle: the sun\u2019s light and the sky\u2019s day, then the moon\u2019s and its night, by the game\u2019s clock. day or night: ' +
                        'that light and that sky at every hour. An evening that stays: look dusk, time day',
                ),
            view_distance: z.number().min(20).max(200).optional().describe('Metres the fog lets a player see'),
            sun: skyLight.optional().describe('The light by day'),
            moon: skyLight.optional().describe('The light by night'),
            water: z.enum(WATER_LOOKS.map(l => l.id)).optional(),
            grass: z
                .union([
                    z.literal(false),
                    z.object({ density: z.number().min(1).max(10).optional(), height: z.number().min(0.3).max(2).optional() }).strict(),
                ])
                .optional()
                .describe('false for none; {} as the game\u2019s own (density 5, height 0.9 m)'),
            shadow_strength: z.number().min(0).max(1).optional().describe('How dark the shadows baked in the ground are'),
            weather: z
                .object({
                    rain: percent.optional(),
                    snow: percent.optional(),
                    lightning: percent.optional(),
                    wind: z.number().int().min(0).max(2).optional().describe('0 none, 1 light, 2 strong'),
                })
                .strict()
                .optional(),
            music: z
                .object({ day: named.optional(), night: named.optional(), battle: named.optional() })
                .strict()
                .optional()
                .describe('Each a row or a name of list_looks with `music`; 0 for none'),
            sound: z
                .object({
                    day: named.optional(),
                    night: named.optional(),
                    day_volume: z.number().int().min(0).max(127).optional(),
                    night_volume: z.number().int().min(0).max(127).optional(),
                })
                .strict()
                .optional()
                .describe('The ambient sound heard all over: a row or a name of list_looks with `sound`; 0 for none'),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            if (!Object.keys(args).length) return answer({ error: 'give a `look`, or what to change' });
            if (a.enclosed()) {
                const no = ['sky', 'weather', 'grass'].filter(k => args[k]);
                if (no.length) return answer({ error: `there is no ${no.join(' or ')} under a roof` });
            }
            const skies = await skiesOf(ctx);
            const changes = [];
            const was = a.atmosphere;
            const at = args.look
                ? withLook(
                      was,
                      PRESETS.find(p => p.id === args.look),
                  )
                : structuredClone(was);
            if (args.sky !== undefined) {
                delete at.sky;
                delete at.skyRow;
                const own = skies.ours.find(s => s.id === args.sky || s.name.toLowerCase() === String(args.sky).toLowerCase());
                if (own) at.sky = own.id;
                else at.skyRow = rowOf(skies.game, args.sky, 'sky');
            }
            // (light changed by hand is the area's own look, as in the panel)
            const { time, view_distance, sun, moon } = args;
            if (time !== undefined) at.time = time;
            if (view_distance !== undefined) at.fogClip = view_distance;
            for (const [k, v] of [
                ['sun', sun],
                ['moon', moon],
            ]) {
                if (!v) continue;
                const { fog_amount, ...rest } = v;
                at[k] = { ...at[k], ...rest, ...(fog_amount !== undefined && { fogAmount: fog_amount }) };
            }
            if ([time, view_distance, sun, moon].some(v => v !== undefined)) customLook(at);
            if (args.water) {
                const { water } = WATER_LOOKS.find(l => l.id === args.water);
                if (water) at.water = { ...water };
                else delete at.water;
            }
            if (args.grass === false) {
                if (at.grass) at.grass = { ...at.grass, on: false };
            } else if (args.grass) at.grass = { ...GRASS, ...at.grass, ...args.grass, on: true };
            if (JSON.stringify(at) !== JSON.stringify(was)) changes.push({ path: ['atmosphere'], value: at });
            if (args.shadow_strength !== undefined) changes.push({ path: ['shadow'], value: args.shadow_strength });
            const { weather, music, sound } = args;
            if (weather || music || sound) {
                const s = structuredClone(a.settings ?? {});
                if (weather) s.weather = { ...s.weather, ...weather };
                if (music || sound) {
                    const { status, body } = await ctx.engine.get('/api/area-lists');
                    if (status !== 200) return answer({ error: body.error ?? `the engine answered ${status}` });
                    for (const [k, v] of Object.entries(music ?? {})) s.music = { ...s.music, [k]: rowOf(body.music ?? [], v, 'music') };
                    for (const k of ['day', 'night'])
                        if (sound?.[k] !== undefined)
                            s.ambient = { ...s.ambient, [k]: rowOf(body.ambient ?? [], sound[k], 'ambient sound') };
                    if (sound?.day_volume !== undefined) s.ambient = { ...s.ambient, dayVol: sound.day_volume };
                    if (sound?.night_volume !== undefined) s.ambient = { ...s.ambient, nightVol: sound.night_volume };
                }
                changes.push({ path: ['settings'], value: s });
            }
            if (!changes.length) return answer({ changed: false, note: 'it is so already', now: lookSaid(a, skies) });
            const r = await ctx.p.edit({ type: 'set', changes });
            return answer({ ...edited(a, r), now: lookSaid(a, skies) });
        },
    },
    set_area: {
        title: 'Area settings',
        description:
            'Sets the area’s settings and fields, as paths from one of its fields: ["atmosphere", "fogColour"], ["settings", ' +
            '"weather", "rain"], ["shadow"]. A change without `value` deletes that key. session_info and inspect_region show what is there.',
        input: {
            changes: z
                .array(
                    z.object({
                        path: z
                            .array(z.union([z.string().min(1).max(64), z.number().int().min(0), z.object({ id: z.number().int() })]))
                            .min(1)
                            .max(8),
                        value: z.unknown().optional(),
                    }),
                )
                .min(1)
                .max(64),
        },
        async run(ctx, { changes }) {
            areaOf(ctx);
            return editing(ctx, {
                type: 'set',
                changes: changes.map(c => ('value' in c ? { path: c.path, value: c.value } : { path: c.path })),
            });
        },
    },
    set_roof: {
        title: 'Roof height',
        description:
            'In a cave or an interior: how high the roof is. `height` puts it that many metres over the floor new cuts go down to ' +
            '(session_info `dig_floor_m`; 6 in a usual cave), and all the rock up to it with it; what is dug, painted and placed ' +
            'stays. The black over the rock stays 6 m up, so the game\u2019s usual camera sees the floor as well as before. `ceiling` ' +
            'keeps that headroom over every floor instead of one flat roof (null: flat), under the roof at most.',
        input: {
            height: z.number().min(ROOF_MIN).max(ROOF_MAX).optional(),
            ceiling: z.number().min(2).max(20).nullable().optional(),
        },
        async run(ctx, { height, ceiling }) {
            if (height === undefined && ceiling === undefined) return answer({ error: 'give a `height`, a `ceiling` or both' });
            if (!areaOf(ctx).enclosed()) return answer({ error: 'only a cave or an interior has a roof' });
            let r = null;
            if (height !== undefined) r = await editing(ctx, { type: 'roof', height });
            if (ceiling !== undefined) r = await editing(ctx, { type: 'set', changes: [{ path: ['clearance'], value: ceiling }] });
            return r;
        },
    },
    list_geomorphs: {
        title: 'List geomorphs',
        description:
            'The sets of geomorphs in the engine’s workspace (squares of whole tiles, cave or interior, whose sides meet at the ' +
            'middle of tile edges), or with `set`, its geomorphs: id, name and sockets per side (n and s read west to east, e and ' +
            'w south to north; null closed, else the floor level in 5 m steps).',
        input: { set: setName.optional() },
        async run(_ctx, { set }) {
            if (!set) return answer(await geomorphCall(_ctx, 'GET', '/api/geomorphs'));
            const s = await geomorphCall(_ctx, 'GET', `/api/geomorph-set?${gq({ set })}`);
            return answer({
                name: s.name,
                size: s.size,
                kind: s.kind,
                geomorphs: s.geomorphs.map(g => ({ id: g.id, name: g.name, sockets: g.sockets, override: g.override ?? null })),
            });
        },
    },
    save_geomorph: {
        title: 'Save as geomorph',
        description:
            'Saves a square of whole tiles of this cave or interior, `size` tiles a side from tile (tx, ty) (its south-west ' +
            'corner), as geomorph `id` of set `set`: every grid and everything standing in it. A new set takes its size and kind ' +
            'from this first save. Answers the sockets the engine read on its edges.',
        input: {
            set: setName,
            id: setName,
            name: z.string().max(40).optional(),
            tx: tileAt,
            ty: tileAt,
            size: z.number().int().min(1).max(16),
        },
        async run(ctx, { set, id, name, tx, ty, size }) {
            const a = areaOf(ctx);
            const cut = cutGeomorph(a, tx, ty, size);
            const old = await ctx.engine.get(`/api/geomorph-set?${gq({ set })}`);
            const gm = fitToSet(cut, old.status === 200 ? old.body : cut);
            const body = { name: name || id, size, ground: gm.ground, lists: gm.lists, palette: gm.palette, kind: gm.kind, roof: gm.roof };
            if (gm.rock != null) body.rock = gm.rock;
            if (gm.clearance != null) body.clearance = gm.clearance;
            const got = await geomorphCall(ctx, 'POST', `/api/geomorph-save?${gq({ set, id })}`, body);
            return answer({ saved: `${set}/${id}`, sockets: got.geomorph?.sockets ?? null, base: got.geomorph?.base ?? null });
        },
    },
    stamp_geomorph: {
        title: 'Stamp a geomorph',
        description:
            'Stamps geomorph `id` of set `set` into this area (of the set’s kind) with its south-west corner at tile (tx, ty), ' +
            'mirrored west to east first when `mirror`, then turned `turn` × 90° anticlockwise: its ground, paint (by texture name), ' +
            'lights, water and everything standing on it, with fresh ids and tags; what stood in the square is taken out. Where ' +
            'it meets open ground already there the seam is blended over half a tile. One undo takes it back.',
        input: {
            set: setName,
            id: setName,
            tx: tileAt,
            ty: tileAt,
            turn: z.number().int().min(0).max(3).optional(),
            mirror: z.boolean().optional(),
        },
        async run(ctx, { set, id, tx, ty, turn = 0, mirror = false }) {
            areaOf(ctx);
            const { geomorphs } = await geomorphsFor(ctx, set, [id]);
            return editing(ctx, { type: 'geomorphStamp', geomorph: geomorphs[id], tx, ty, turn, mirror });
        },
    },
    generate_geomorphs: {
        title: 'Generate from geomorphs',
        description:
            'Lays a layout of set `set` over this area from its south-west corner (`slots` across and up, each the set’s size) ' +
            'and stamps every slot, as one undoable edit; the layout is kept with the area for rerolls. `entrance` and `exit` ' +
            'open off a side of the layout at a slot along it (from the west or the south). The same seed and settings give the ' +
            'same layout. A layout already there keeps its locked slots (lock_geomorph_slot) when `reroll` is true.',
        input: {
            set: setName.optional().describe('The set; left out with reroll, the layout’s own'),
            slots: z.tuple([z.number().int().min(1).max(32), z.number().int().min(1).max(32)]).optional(),
            entrance: side.nullable().optional(),
            exit: side.nullable().optional(),
            loops: z.enum(['none', 'few', 'many']).optional(),
            dead_ends: z.enum(['keep', 'prune']).optional(),
            levels: z.tuple([z.number().int().min(-8).max(8), z.number().int().min(-8).max(8)]).optional(),
            seed: z
                .number()
                .int()
                .min(0)
                .max(2 ** 53 - 1)
                .optional(),
            reroll: z.boolean().optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const old = args.reroll ? a.layout : null;
            if (args.reroll && !old) return answer({ error: 'this area has no layout to reroll: generate one first' });
            const set = old?.set ?? args.set;
            if (!set) return answer({ error: 'name the set to generate from (list_geomorphs)' });
            const locked = (old?.slots ?? []).filter(x => x.locked);
            const seed = args.seed ?? Math.floor(Math.random() * 2 ** 31);
            const st = old
                ? rerollAllBody(old, seed)
                : {
                      slots: args.slots ?? [3, 3],
                      entrance: args.entrance ?? null,
                      exit: args.exit ?? null,
                      loops: args.loops ?? 'few',
                      dead_ends: args.dead_ends ?? 'keep',
                      seed,
                      levels: args.levels ?? [0, 0],
                      locked: [],
                  };
            const { layout } = await geomorphCall(ctx, 'POST', `/api/geomorph-generate?${gq({ set })}`, st);
            const { info, geomorphs } = await geomorphsFor(
                ctx,
                set,
                layout.slots.map(x => x.id),
            );
            if (info.kind !== kindOf(a)) return answer({ error: `${set} is a set for ${info.kind} areas; this one is ${a.kind}` });
            const kept = keepLayout(a, layout, info, locked);
            const which = kept.slots.map((x, k) => (x.locked ? -1 : k)).filter(k => k >= 0);
            const r = await editing(ctx, { type: 'geomorphLayout', layout: kept, geomorphs, slots: which });
            return answer({
                seed: layout.seed,
                slots: kept.slots.map(x => `${x.x},${x.y} ${x.id} turn ${x.turn ?? 0}${x.mirror ? ' mirrored' : ''}`),
                edit: r.content?.[0]?.text ?? null,
            });
        },
    },
    reroll_geomorph_slot: {
        title: 'Reroll a geomorph slot',
        description:
            'Another geomorph for slot (x, y) of this area’s layout, one that fits its neighbours, stamped in its place as one ' +
            'undoable edit. A slot edited since it was stamped is refused unless `force`, as its edits would be lost.',
        input: { x: z.number().int().min(0).max(31), y: z.number().int().min(0).max(31), force: z.boolean().optional() },
        async run(ctx, { x, y, force = false }) {
            const a = areaOf(ctx),
                l = a.layout,
                k = l?.slots.findIndex(s => s.x === x && s.y === y) ?? -1;
            if (k < 0) return answer({ error: `no slot ${x},${y} in this area’s layout` });
            const s = l.slots[k];
            if (s.locked) return answer({ error: 'that slot is locked' });
            if (slotEdited(a, s) && !force)
                return answer({ error: 'that slot was edited since it was stamped: pass force to reroll it anyway' });
            const { layout } = await geomorphCall(
                ctx,
                'POST',
                `/api/geomorph-generate?${gq({ set: l.set })}`,
                rerollBody(l, s, Math.floor(Math.random() * 2 ** 31)),
            );
            const fresh = layout.slots.find(o => o.x === x && o.y === y);
            const next = structuredClone(l);
            Object.assign(next.slots[k], { id: fresh.id, turn: fresh.turn, mirror: fresh.mirror, level: fresh.level ?? 0 });
            const { geomorphs } = await geomorphsFor(ctx, l.set, [fresh.id]);
            return editing(ctx, { type: 'geomorphLayout', layout: next, geomorphs, slots: [k] });
        },
    },
    lock_geomorph_slot: {
        title: 'Lock a geomorph slot',
        description: 'Locks slot (x, y) of this area’s layout (kept through a reroll of the layout) or, with `locked: false`, unlocks it.',
        input: { x: z.number().int().min(0).max(31), y: z.number().int().min(0).max(31), locked: z.boolean().optional() },
        async run(ctx, { x, y, locked = true }) {
            const a = areaOf(ctx),
                slots = structuredClone(a.layout?.slots ?? []),
                s = slots.find(o => o.x === x && o.y === y);
            if (!s) return answer({ error: `no slot ${x},${y} in this area’s layout` });
            s.locked = locked;
            return editing(ctx, { type: 'set', changes: [{ path: ['layout', 'slots'], value: slots }] });
        },
    },
    undo: {
        title: 'Undo',
        description: 'Takes back your own last change, keeping what others changed since (their parts of it stay as they left them).',
        input: {},
        async run(ctx) {
            const a = areaOf(ctx);
            return answer(edited(a, await ctx.p.undoRedo('undo')));
        },
    },
    redo: {
        title: 'Redo',
        description: 'Makes your last undone change again.',
        input: {},
        async run(ctx) {
            const a = areaOf(ctx);
            return answer(edited(a, await ctx.p.undoRedo('redo')));
        },
    },
    chat_send: {
        title: 'Chat',
        description:
            'Says something to everyone in this area’s session (plain text). They see it marked as from an AI. Each area has its own ' +
            'chat: people in another area don’t see it, so say where you are going before you join another.',
        input: { text: z.string().min(1).max(LIMITS.chat) },
        async run(ctx, { text }) {
            const r = await ctx.p.say(text);
            return answer(r.error ? { sent: false, error: r.error } : { sent: true, no: r.no, area: ctx.p.area.name });
        },
    },
    wait_for_chat: {
        title: 'Wait for chat',
        description:
            'Waits until a person says something in the session’s chat (or `timeout_s` passes), then gives everything the others ' +
            'said since you last asked, each with its `area`. Call it again to stay in the conversation. Only the chat of the area ' +
            'you are in is heard: what is said in one you left comes when you join it again, so go back there to wait.',
        input: { timeout_s: z.number().int().min(1).max(600).optional().describe('Seconds (default 120)') },
        async run(ctx, { timeout_s = 120 }) {
            const r = await ctx.p.waitForChat(timeout_s * 1000);
            return answer({
                messages: r.messages.map(m => ({ by: m.by, kind: m.kind, text: m.text, area: m.area, at: new Date(m.at).toISOString() })),
                timed_out: r.timedOut,
                listening_in: ctx.p.area?.name ?? null,
            });
        },
    },
    look_around: {
        title: 'Look around',
        description:
            'Pictures of your copy of the area from cameras you place, as the editor’s 3D view draws it: its ground, water, ' +
            'objects, walls, creatures, doors and placeables, in the area’s light (`not_drawn`: those it has no model for; waypoints, sounds ' +
            'and triggers show nothing, as in the game). Fast (a fraction of a second a picture once ' +
            'the first has loaded the area’s models): look after every change. Each shot stands at `from`, `height` m above the ' +
            `ground there (on the area, or in the scenery band past its edge), and looks at \`to\` (up to ${PAST_EDGE} m past the edge). ` +
            'A height of 1.7 is a person’s eye: judge a path, a shore or a meadow from there, ' +
            'as someone walking it sees it. 8 to 15 m is about where the game’s camera sits behind a player. Higher shows more ' +
            'and less of what it is like to be there. It is the editor’s drawing, not the game’s: look_in_game for that. ' +
            'The flames, smoke and glows of placeables, doors and objects placed with `baked: false` are drawn, held at one moment, so a lit ' +
            'torch looks lit; look_in_game draws none. The light a lamp or torch throws on the ground and walls is in the game only: ' +
            'round one it is brighter there. `effects_not_drawn` names those left out: an object baked into the ground loses its ' +
            'flame in the game too, and some torches burn only with the fields { "AnimationState": 4, "Static": 0 } (on, not static). No weather is drawn.',
        input: {
            shots: z
                .array(
                    z.object({
                        from: point,
                        to: point,
                        height: z.number().min(0.3).max(300).optional().describe('Metres above the ground at `from` (default 1.7)'),
                        fov: z.number().min(10).max(120).optional().describe('Degrees, top to bottom (default 60)'),
                    }),
                )
                .min(1)
                .max(8),
            width: z.number().int().min(256).max(1600).optional().describe('Pixels (default 1024)'),
            height: z.number().int().min(256).max(1200).optional().describe('Pixels (default 640)'),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            for (const s of args.shots) {
                // (from the scenery past the edge too, where there is any)
                onArea(a, [s.from], a.band?.offset ?? 0);
                onArea(a, [s.to], PAST_EDGE);
            }
            ctx.looker ??= new Looker(ctx.engine.base);
            const t = Date.now();
            const shots = args.shots.map(s => ({
                from: { ...s.from, height: s.height ?? 1.7 },
                to: { ...s.to, height: 1.2 },
                fov: s.fov ?? 60,
            }));
            let r;
            try {
                r = await ctx.looker.shots(a, `${a.name}:${ctx.p.share.seq}:${ctx.p.share.pid}`, shots, {
                    width: args.width,
                    height: args.height,
                });
            } catch (err) {
                return answer({ error: err.message });
            }
            const aspect = (args.width ?? 1024) / (args.height ?? 640);
            const effects = await leftOutEffects(ctx.lib, a, await placedOriginals(ctx, a), {
                seen: p => inShots(p, shots, aspect),
                drawn: true,
            });
            return answer(
                {
                    seq: ctx.p.share.seq,
                    took_s: round((Date.now() - t) / 1000, 1),
                    ...(r.complete ? {} : { note: 'some textures or models had not arrived: those may be missing from the pictures' }),
                    ...leftOut(r.undrawn),
                    ...effects,
                    ...(ctx.looker.gl?.kind === 'software' ? { note_gl: 'no GPU: drawn in software, a few seconds a picture' } : {}),
                    shots: args.shots.map(s => ({ from: s.from, to: s.to, height: s.height ?? 1.7 })),
                },
                r.pictures.map(b => ({ data: b.toString('base64'), mimeType: 'image/jpeg' })),
            );
        },
    },
    references: {
        title: 'The area’s reference pictures',
        description:
            'The pictures the people gave the area to build it by (the editor’s Underlay panel, or add_reference): a `look to ' +
            'match` is a photo of what the area should feel like, with a `note` of what to take from it; a `map on the ground` ' +
            'is a sketch or map laid over the area to trace, with where it lies (`centre` and `size` in metres, `turn` in ' +
            'degrees). Look at them before you plan, follow the maps’ paths and places, and judge your own pictures against ' +
            'the looks. review_area shows the looks again beside its pictures.',
        input: {},
        async run(ctx) {
            const a = areaOf(ctx);
            const list = picturesOf(a);
            if (!list.length)
                return answer({
                    pictures: [],
                    note: 'The area has no reference pictures. Ask the people for some if a look was asked for.',
                });
            const { images, missing } = await pictureImages(ctx, a, list);
            return answer({ pictures: list, ...(missing.length ? { not_shown: missing } : {}) }, images);
        },
    },
    add_reference: {
        title: 'Add a reference picture',
        description:
            'Keeps a picture (PNG, JPEG, GIF or WebP, a file on this machine) with the area, where everyone in the session ' +
            'sees it in the Underlay panel and you get it back from references and review_area. `look` (the default): a ' +
            'picture of what the area should look like, not laid on the ground; say in `note` what to take from it. ' +
            '`look: false`: a map or sketch laid over the whole area, to be moved and scaled in the editor. Use it for ' +
            'pictures a person gave you outside the session, so they stay with the area.',
        input: {
            path: z.string().min(1).max(1024).describe('The picture’s file, an absolute path on the machine this server runs on'),
            look: z.boolean().optional().describe('A look to match (default) or, false, a map laid on the ground'),
            note: z.string().max(NOTE_MAX).optional().describe('What to take from it: “the hedged lanes”, “round doors in the hills”'),
            name: z.string().max(120).optional().describe('A short name for it (default the file’s)'),
        },
        async run(ctx, { path, look = true, note, name }) {
            const a = areaOf(ctx);
            if ((a.underlays ?? []).length >= PICTURES_MAX) return answer({ error: `the area keeps at most ${PICTURES_MAX} pictures` });
            let bytes;
            try {
                bytes = await readFile(path);
            } catch (err) {
                return answer({ error: `can't read ${path}: ${err.code ?? err.message}` });
            }
            if (bytes.length > KEPT_MAX) return answer({ error: `${path} is over ${KEPT_MAX >> 20} MB: make it smaller first` });
            const img = imageOf(bytes);
            if (!img?.w || !img?.h) return answer({ error: `${path} isn't a PNG, JPEG, GIF or WebP picture` });
            const id = newPictureId();
            const put = await ctx.engine.putPicture(picturePath(a.name, id), bytes);
            if (put.status >= 300) return answer({ error: put.body.error ?? `the engine answered ${put.status}` });
            // (laid over the whole area, as large as fits, as the editor lays a new one)
            const aspect = img.w / img.h;
            let w = a.sizeX,
                h = w / aspect;
            if (h > a.sizeY) {
                h = a.sizeY;
                w = h * aspect;
            }
            const value = {
                x: a.sizeX / 2,
                y: a.sizeY / 2,
                w,
                h,
                angle: 0,
                opacity: 0.6,
                shown: true,
                name: (name || path.split(/[\\/]/).pop()).slice(0, 120),
                ...(look ? { look: true } : {}),
                ...(note?.trim() ? { note: note.trim() } : {}),
            };
            const r = await editing(ctx, { type: 'picture', action: 'put', id, value });
            const done = JSON.parse(r.content[0].text);
            return answer({ ...done, picture: { id, kind: look ? 'look to match' : 'map on the ground', pixels: [img.w, img.h] } });
        },
    },
    import_model: {
        title: 'Make an area from a 3D model',
        description:
            'Makes a new area from a diorama GLB (a block of land an AI model maker made), as File > New area from a 3D model ' +
            'does, in two calls. With `path` (a .glb file on this machine; `tiles` across, default 16, `exaggerate` its heights, ' +
            'default 1, `smooth` off, light or medium): the engine reads it and answers a `job`, the model from above and its ' +
            'heights as pictures, and its colour groups (id, colour, share of the ground, role, suggested texture); nothing is made ' +
            'yet. Look at them. Then with `job` and `name`: the engine makes the area (its ground and paint, each group painted ' +
            'with its texture in `textures` or its suggestion), you join it, the model\u2019s pictures are added as references, and ' +
            'its features are drawn with the editor\u2019s own commands, one undo step each: lakes, river beds with their pools and ' +
            'waterfalls, roads, tree patches as closed forest edges planting `trees` (list_placeables; default: the first trees it ' +
            'finds), boulders as rocks shaped as they are (`rocks`; default: the library\u2019s loose rocks and boulders wider than ' +
            'tall), and buildings as waypoints with a map note (nothing placed: choose placeables for them yourself). `roles` ' +
            'overrides what a group is (a road group\u2019s texture paints the roads); `draw` leaves kinds out. The answer says ' +
            'how many of each were drawn and why any were refused. view_map and look_around after.',
        input: {
            path: z.string().min(1).max(1024).optional().describe('The .glb file, an absolute path on this machine: read it'),
            tiles: z.number().int().min(TILES_MIN).max(TILES_MAX).optional().describe('Tiles across (default 16)'),
            exaggerate: z.number().min(0.25).max(4).optional().describe('Its heights times this (default 1: its own proportions)'),
            smooth: z.enum(SMOOTHING).optional().describe('Smoothing of its small lumps (default light)'),
            job: z.string().min(1).max(128).optional().describe('The job a read answered: make the area'),
            name: z.string().regex(AREA_NAME).optional().describe('The new area\u2019s name (1 to 9 lower case letters, digits or _)'),
            textures: z.record(z.string(), texture).optional().describe('A texture id for a group id, over its suggestion'),
            roles: z.record(z.string(), z.enum(ROLES)).optional().describe('What a group is, by its id, over the engine\u2019s guess'),
            draw: z
                .object(Object.fromEntries(FEATURE_KINDS.map(k => [k, z.boolean().optional()])))
                .strict()
                .optional()
                .describe('Which features to draw: roads, water, trees, buildings, boulders (each true unless false)'),
            trees: z.array(z.string().min(1).max(32)).min(1).max(12).optional().describe('Models tree patches plant'),
            rocks: z.array(z.string().min(1).max(32)).min(1).max(12).optional().describe('Models boulders are placed as'),
            replace: z.boolean().optional().describe('Replace an area of that name (default false: refused)'),
        },
        async run(ctx, args) {
            if (!args.path === !args.job) return answer({ error: 'give `path` to read a model, or `job` and `name` to make the area' });
            ctx.glbJobs ??= new Map();
            if (args.path) {
                let bytes;
                try {
                    bytes = await readFile(args.path);
                } catch (err) {
                    return answer({ error: `can't read ${args.path}: ${err.code ?? err.message}` });
                }
                const res = await request(ctx.engine.base, uploadPath(args), {
                    method: 'POST',
                    headers: { 'Content-Type': 'model/gltf-binary' },
                    body: bytes,
                });
                const r = await res.json().catch(() => ({}));
                if (!res.ok) return answer({ error: r.error ?? `the engine answered ${res.status}` });
                ctx.glbJobs.set(r.job, r.groups ?? []);
                const images = [r.preview?.top_png, r.preview?.height_png]
                    .map(dataUrlBytes)
                    .filter(Boolean)
                    .map(p => ({ data: Buffer.from(p.bytes).toString('base64'), mimeType: p.mime }));
                return answer(
                    {
                        job: r.job,
                        relief_m: r.preview?.relief_m,
                        footprint_m: r.preview?.footprint_m,
                        groups: (r.groups ?? []).map(g => ({
                            id: g.id,
                            srgb: g.srgb,
                            share: round(g.share ?? 0),
                            steep: !!g.steep,
                            role: g.role,
                            suggested: g.suggested,
                        })),
                        note: 'The pictures: the model from above, then its heights (light is high). Next: import_model with this job and a name.',
                    },
                    images,
                );
            }
            if (!args.name) return answer({ error: 'give the new area a `name`' });
            const groups = ctx.glbJobs.get(args.job) ?? [];
            const choices = Object.fromEntries(
                groups.map(g => [g.id, { role: args.roles?.[g.id] ?? g.role, texture: args.textures?.[g.id] ?? g.suggested }]),
            );
            for (const [id, t] of Object.entries(args.textures ?? {})) choices[id] = { ...(choices[id] ?? {}), texture: t };
            for (const [id, role] of Object.entries(args.roles ?? {})) choices[id] = { ...(choices[id] ?? {}), role };
            const res = await request(ctx.engine.base, confirmPath(args.job, args.replace), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(confirmBody(args.name, choices, args.draw)),
            });
            const r = await res.json().catch(() => ({}));
            if (!res.ok) return answer({ error: r.error ?? `the engine answered ${res.status}` });
            const name = r.area ?? args.name;
            // (an engine that answers with the area alone has not kept it: kept here as a new area's first save)
            if (r.area_json) {
                const saved = await request(ctx.engine.base, `/api/save?name=${encodeURIComponent(name)}&new=1&replace=1`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(r.area_json),
                });
                if (!saved.ok)
                    return answer({
                        error: `the engine made ${name} but didn't keep it: ${(await saved.json().catch(() => ({}))).error ?? saved.status}`,
                    });
            }
            const joined = await ctx.p.join(name);
            if (joined.error) return answer({ error: `made ${name}, but couldn't join it: ${joined.error}` });
            const a = areaOf(ctx);
            let refs = 0;
            for (const ref of r.references ?? []) {
                const pic = dataUrlBytes(ref.png);
                if (!pic || (a.underlays ?? []).length >= PICTURES_MAX) continue;
                const id = newPictureId();
                const put = await ctx.engine.putPicture(picturePath(name, id), Buffer.from(pic.bytes));
                if (put.status >= 300) continue;
                const img = imageOf(Buffer.from(pic.bytes));
                const value = referenceValue({ x: a.sizeX, y: a.sizeY }, ref.name, !!ref.look, img?.w && img?.h ? img.w / img.h : 1);
                if ((await ctx.p.edit({ type: 'picture', action: 'put', id, value })).changed) refs++;
            }
            const catalog = new Set((await ctx.lib.textures()).map(t => t.id));
            const has = id => catalog.has(id);
            const water = textureFor('water', groups, choices, has, BED_TEXTURES);
            let plants = null;
            if (args.draw?.trees !== false) {
                const wanted =
                    args.trees ?? defaultTrees((await ctx.lib.placeableList()).filter(p => /\btrees?\b/i.test(`${p.name} ${p.label}`)));
                const list = [];
                for (const m of wanted) {
                    const row = await ctx.lib.placeable(m);
                    if (row) list.push({ model: m, appearance: row.row ?? undefined, base: await ctx.lib.base(m), share: 1 });
                }
                if (list.length) plants = { models: list, min: 0.8, max: 1.25 };
            }
            let rocks = null;
            if (args.draw?.boulders !== false && (r.features?.boulders ?? []).length) {
                const all = await ctx.lib.placeableList();
                const wanted =
                    args.rocks ??
                    defaultBoulders(
                        ['boulder', 'rock', 'stone'].flatMap(q => all.filter(p => `${p.name} ${p.label}`.toLowerCase().includes(q))),
                    );
                const list = [];
                for (const m of wanted) {
                    const flat = await ctx.lib.model(m);
                    const [row, size] = [await ctx.lib.placeable(m), rockSize(flat)];
                    if (row && size) list.push({ model: m, appearance: row.row ?? undefined, texture: flat.groups?.[0]?.[0], ...size });
                }
                const kept = args.rocks ? list : fitRocks(list);
                for (const r of kept) r.colour = r.texture ? await ctx.lib.textureColour(r.texture) : null;
                if (kept.length) rocks = { models: kept };
            }
            const steps = featureSteps(
                r.features,
                { x: a.sizeX, y: a.sizeY, band: a.band?.offset ?? 0 },
                {
                    ...(args.draw ?? {}),
                    textures: { road: textureFor('road', groups, choices, has), bed: water, lake: water },
                    plants,
                    rocks,
                    seed: Math.floor(Math.random() * 2 ** 31),
                },
            );
            const done = await drawSteps(
                steps,
                async cmd => {
                    const e = await ctx.p.edit(cmd);
                    return { ok: e.changed, error: e.error };
                },
                () => areaOf(ctx),
            );
            return answer({
                area: name,
                references: refs,
                drawn: done.drawn,
                refused: done.refused.map(x => `${x.label}: ${x.why}`),
                ...(plants && { trees: plants.models.map(m => m.model) }),
                ...(rocks && { rocks: rocks.models.map(m => m.model) }),
                report: reportText(done),
            });
        },
    },
    review_area: {
        title: 'Review the area',
        description:
            'Reviews your copy of the area as a player would find it, before you call the work done: pictures at a person’s eye ' +
            'on the way to each transition, at each entrance, past each edge (the scenery the game shows beyond it; in a cave, of its ' +
            'halls instead), of the walls and along the roads, and ' +
            'checks your own pictures may not show: the band past the edge in streaks, objects floating or buried, steep ' +
            'faces with no rock on them, ground with one texture and nothing in it, and the path check. It also checks what ' +
            'the game itself will make of the area, which no picture here shows: its sky as the module’s tables give it (a ' +
            'row with no model is no sky, only the fog’s colour), where each door and transition leads, and models the ' +
            'engine can’t load (`game`). The area’s looks to match (references) come after its pictures, to judge them ' +
            'against (`compare_with`). Its pictures draw the flames and smoke of what stands there; `effects_not_drawn` ' +
            'names any they lack, such as a fire baked into the ground, which has no flame in the game either. `problems` lists ' +
            'what it found. Look at every picture as someone standing there and say what they would object to; fix it and ' +
            'review again. Takes several seconds; saves nothing.',
        input: {},
        async run(ctx) {
            const a = areaOf(ctx);
            const t0 = Date.now();
            const catalog = new Map((await ctx.lib.textures()).map(t => [t.id, t.category]));
            const raw = await placedOriginals(ctx, a);
            const ways = raw.filter(g => leadsAway(g) || g.kind === 'door').map(g => ({ name: g.tag || g.key, x: g.x, y: g.y }));
            for (const t of a.things)
                if (t.kind === 'trigger' && t.fields?.LinkedTo && Number.isFinite(t.x)) ways.push({ name: t.tag, x: t.x, y: t.y });
            const roads = a.curves.filter(c => c.featureKind === 'road');
            const streaks = bandStreaks(a),
                boxes = new Map();
            for (const o of a.objects)
                if (!o.fixed && !String(o.model).startsWith('@import:') && !boxes.has(o.model))
                    boxes.set(o.model, await ctx.lib.model(o.model));
            const off = offGround(a, o => (boxes.get(o.model)?.min ? boxes.get(o.model) : null)),
                faces = steepFaces(a, id => catalog.get(id)),
                empty = emptyCells(a),
                stuck = inRock(a, { things: a.things });
            // (the engine's two checks and the pictures at once: none needs another's answer, and each takes seconds)
            const shots = reviewShots(a, ways, roads);
            ctx.looker ??= new Looker(ctx.engine.base);
            const [paths, gc, look] = await Promise.all([
                TOOLS.check_paths.run(ctx, {}).then(r => JSON.parse(r.content[0].text)),
                ctx.engine.gameCheck(a.name, gameCheckBody(a, raw)),
                ctx.looker
                    .shots(
                        a,
                        `${a.name}:${ctx.p.share.seq}:${ctx.p.share.pid}`,
                        shots.map(s => ({ from: { ...s.from, height: s.height ?? 1.7 }, to: { ...s.to, height: 1.2 }, fov: 60 })),
                        { width: 768, height: 480 },
                    )
                    .catch(err => ({ pictures: [], undrawn: [], error: err.message })),
            ]);
            const game =
                gc.status === 200
                    ? { findings: gc.body.findings ?? [], skipped: gc.body.skipped ?? [] }
                    : { findings: [], skipped: [`the game check: ${gc.body.error ?? `the engine answered ${gc.status}`}`] };
            const missing = [...boxes].filter(([, b]) => !b).map(([m]) => m);
            if (missing.length) game.missing_models = missing;
            const problems = [];
            for (const f of game.findings)
                problems.push(`${f.level === 'error' ? 'in game' : 'in game (look at it)'}: ${f.what ? `${f.what}: ` : ''}${f.msg}`);
            if (missing.length)
                problems.push(`in game: the engine can't load the model(s) ${missing.slice(0, 8).join(', ')}: they won't show`);
            for (const [side, v] of Object.entries(streaks ?? {}))
                if (v.streaked) problems.push(`the band past the ${side} edge is in streaks: refill_band`);
            if (off.floating) problems.push(`${off.floating} object(s) float over the ground (off_ground.worst)`);
            if (stuck.length) problems.push(`${stuck.length} thing(s) stand in the cave's wall (in_the_wall)`);
            if (off.sunk) problems.push(`${off.sunk} object(s) are sunk into the ground (off_ground.worst)`);
            if (faces.not_rock) problems.push(`${faces.not_rock} steep face(s) have no rock on them (steep_faces.worst)`);
            if (empty.share > 0.4)
                problems.push(`${Math.round(empty.share * 100)}% of the land is one texture with nothing in it (empty_ground.some)`);
            if (paths.error) problems.push(`the path check failed: ${paths.error}`);
            else if (!paths.all_joined)
                problems.push(`not every transition and door is joined: ${(paths.apart_from_most ?? []).join(', ')}`);
            // (all_joined says nothing of a yard that what was planted in it shut off)
            for (const g of Array.isArray(paths.gates) ? paths.gates : []) problems.push(`gate at ${g.at.join(', ')}: ${g.why}`);
            for (const c of paths.cut_off_ground ?? [])
                problems.push(`${c.m2} m² of walkable ground round ${c.at.join(', ')} can't be reached (a cliff's top may be meant so)`);
            const { pictures, undrawn } = look;
            let note;
            if (look.error) note = `no pictures: ${look.error}`;
            else if (!look.complete) note = 'some textures or models had not arrived: those may be missing from the pictures';
            // (the looks to match after the shots, at most four: what the people asked it to look like)
            const looks = picturesOf(a)
                .filter(p => p.kind === 'look to match')
                .slice(0, REVIEW_LOOKS);
            const ref = looks.length ? await pictureImages(ctx, a, looks) : { images: [], missing: [] };
            const compareWith = looks
                .filter(p => !ref.missing.some(m => m.n === p.n))
                .map((p, k) => ({
                    picture: pictures.length + k + 1,
                    ...(p.name ? { name: p.name } : {}),
                    ...(p.note ? { note: p.note } : {}),
                }));
            return answer(
                {
                    problems,
                    pictures: shots.map((s, k) => ({ n: k + 1, of: s.why, from: [round(s.from.x), round(s.from.y)] })),
                    ...(compareWith.length
                        ? {
                              compare_with: compareWith,
                              compare_note:
                                  'The last pictures are the looks the people asked for. Say how your pictures differ from them ' +
                                  '(colours, landform, what fills the scene) and fix what you can.',
                          }
                        : {}),
                    ...leftOut(undrawn),
                    ...(await leftOutEffects(ctx.lib, a, raw, { drawn: true })),
                    band_streaks: streaks,
                    off_ground: off,
                    ...(stuck.length && { in_the_wall: stuck.slice(0, 20) }),
                    steep_faces: faces,
                    empty_ground: empty,
                    paths: paths.error ? { error: paths.error } : { all_joined: paths.all_joined, apart_from_most: paths.apart_from_most },
                    game,
                    ...(note ? { note } : {}),
                    took_s: round((Date.now() - t0) / 1000, 1),
                },
                [...pictures.map(b => ({ data: b.toString('base64'), mimeType: 'image/jpeg' })), ...ref.images],
            );
        },
    },
    export_area: {
        title: 'Export the area',
        description:
            'Builds the area into its module and hak in the game’s folders, over its last export, so it can be played. Only once a ' +
            'person in the chat has asked for it or said yes: this reads the chat itself, and asks there when nobody has. ' +
            'Then wait_for_chat for the answer and call it again. A yes covers the areas it was asked for, or names (\u201cexport both ' +
            'areas\u201d), for half an hour: fix what the export shows and export again without asking. For several areas, name the others ' +
            'in `also` the first time, then join each and call this there. Check your work first (review_area, check_paths). It takes ' +
            'from seconds to many minutes; when it says it is still going, call it again to follow it. It never publishes: people do that.',
        input: {
            wait_s: z.number().int().min(0).max(300).optional().describe('How long to wait for it here (default 60)'),
            also: z.array(z.string().regex(AREA_NAME)).max(8).optional().describe('Other areas to ask for in the same question'),
        },
        async run(ctx, { wait_s = 60, also = [] }) {
            const a = areaOf(ctx);
            const end = Date.now() + wait_s * 1000;
            ctx.exports ??= { consent: new Consent(), running: null };
            const x = ctx.exports;
            let job;
            if (x.running) job = await ctx.engine.exportJob();
            else {
                const c = x.consent;
                c.hear(ctx.p.said, await areaNames(ctx));
                if (!c.allows(a.name)) {
                    if (c.no) return answer({ exported: false, error: `${c.no.by} said: ${c.no.text}` });
                    const ask = [...new Set([a.name, ...also])];
                    if (c.asked && ask.every(n => c.asked.areas.includes(n)))
                        return answer({ exported: false, note: 'asked in the chat, no answer yet: wait_for_chat' });
                    const text =
                        `May I export ${ask.join(' and ')}? ` +
                        (ask.length > 1 ? 'Each builds its module' : `It builds module ${a.module || a.name}`) +
                        ' in your game folders, over its last export. Yes or no?';
                    const sent = await ctx.p.say(text);
                    if (sent?.error) return answer({ exported: false, error: sent.error });
                    c.asked = { at: Date.now(), areas: ask };
                    if (ctx.replaces) ctx.replaces.asked = null;
                    return answer({ exported: false, asked: text, note: 'wait_for_chat for the answer, then call this again' });
                }
                const { query, body } = checkRequest(a);
                job = await ctx.engine.startExport(query, body);
                if (job.status >= 200 && job.status < 300) x.running = { area: a.name, module: a.module || a.name };
            }
            while (job.status < 300 && job.body.running && Date.now() < end) {
                await new Promise(res => setTimeout(res, Math.min(1000, Math.max(0, end - Date.now()))));
                job = await ctx.engine.exportJob();
            }
            if (job.status >= 300) return answer({ exported: false, error: job.body.error ?? `the engine answered ${job.status}` });
            const j = job.body;
            if (j.running) {
                const p = exportProgressOf(j.progress);
                return answer({
                    exported: false,
                    still_going: p.step,
                    ...(p.estimate && { estimate: p.estimate }),
                    note: 'call this again to follow it',
                });
            }
            const built = x.running;
            x.running = null;
            if (j.cancelled) return answer({ exported: false, error: 'a person cancelled the export: the last one is as it was' });
            if (j.error || !j.result) return answer({ exported: false, error: j.error ?? 'the engine lost track of the export' });
            const r = j.result,
                kinds = {};
            for (const w of r.warnings ?? []) kinds[w.kind] = (kinds[w.kind] ?? 0) + 1;
            return answer({ exported: true, ...built, routes: r.routes, warnings: kinds });
        },
    },
    look_in_game: {
        title: 'Look in game',
        description:
            'The area as the game draws it (nwn-bake): `top` straight down, or from a corner at 30° (`sw` from the south-west ' +
            'looking north-east, `se`, `ne`, `nw`). Slow: the engine exports your copy first (minutes for a large area), so the ' +
            'answer says how long; call again with the same view to get the picture once it is ready. The same area and view ' +
            'answer at once from the engine’s cache. It draws no particles or weather, so a lit torch looks ' +
            'unlit in it (`effects_not_drawn` names them): look_around shows the flames.',
        input: {
            view: z.enum(['top', 'sw', 'se', 'ne', 'nw']),
            wait_s: z.number().int().min(0).max(300).optional().describe('How long to wait for it here (default 60)'),
        },
        async run(ctx, { view, wait_s = 60 }) {
            const a = areaOf(ctx);
            const end = Date.now() + wait_s * 1000;
            const text = JSON.stringify(a.toJSON());
            let r = await ctx.engine.look(a.name, ctx.p.share.pid, view, text);
            while (r.status === 202 && Date.now() < end) {
                const job = r.body.job;
                await new Promise(res => setTimeout(res, Math.min(2000, Math.max(0, end - Date.now()))));
                r = await ctx.engine.lookJob(a.name, job);
                if (r.status === 200 && !r.body.running)
                    r = r.body.result ? { status: 200, body: r.body.result } : { status: 500, body: r.body };
                else if (r.status === 200) r = { status: 202, body: r.body };
            }
            if (r.status === 202)
                return answer({
                    ready: false,
                    step: r.body.step,
                    elapsed_s: r.body.elapsed_s,
                    eta_s: r.body.eta_s,
                    note: 'Still drawing: call look_in_game again with the same view (the area unchanged) to get it.',
                });
            if (r.status !== 200) return answer({ error: r.body.error ?? `the engine answered ${r.status}`, no_game: r.body.no_game });
            return answer(
                {
                    ready: true,
                    view: r.body.view,
                    cached: r.body.cached,
                    took_s: round(r.body.took_s ?? 0, 1),
                    manifest: r.body.manifest,
                    ...(await leftOutEffects(ctx.lib, a, await placedOriginals(ctx, a))),
                },
                [r.body.png],
            );
        },
    },
};

/** The kinds of things, as the editor's Things tool has them (things.js KINDS). */
const THING_KINDS = [
    { kind: 'creature', blueprint: true },
    { kind: 'waypoint' },
    { kind: 'trigger', shape: true },
    { kind: 'sound', blueprint: true },
    { kind: 'encounter', blueprint: true, shape: true },
    { kind: 'store', blueprint: true },
    { kind: 'item', blueprint: true },
    { kind: 'door', blueprint: true },
    { kind: 'placeable', blueprint: true },
];

/** Throws when `args` paint with a texture neither the library nor the area has: it would draw grey, and fail the export. */
async function knownTextures(ctx, { texture: t }) {
    if (t === undefined) return;
    const library = (await ctx.lib.textures()).map(x => x.id);
    const has = new Set([...library, ...(ctx.p.area?.palette ?? [])]);
    // (an engine that gave no library is not asked to know one)
    if (library.length && !has.has(t) && !has.has(turnOf(t).id)) throw new Error(`no texture ${t}: list_textures names them`);
}

/** Runs tool `name` with `args`, checked against its own input first (as the MCP server checks them), as the MCP server does:
 *  for the tests, and for the server itself. */
export async function callTool(ctx, name, args = {}) {
    const t = TOOLS[name];
    if (!t) throw new Error(`no tool ${name}`);
    const parsed = z.object(t.input).strict().safeParse(args);
    if (!parsed.success) return answer({ error: `bad input: ${z.prettifyError(parsed.error)}` });
    try {
        await knownTextures(ctx, parsed.data);
        return await t.run(ctx, parsed.data);
    } catch (err) {
        return answer({ changed: false, seq: null, error: err.message });
    }
}
