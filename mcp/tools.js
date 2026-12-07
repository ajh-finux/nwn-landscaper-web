// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The tools an AI uses in a live session: each one's input as a zod shape, which is both the schema its MCP client sees and the
// check `run` makes of what it is given (callTool), so the two can't disagree; and what it does. Places are absolute metres:
// `x` east and `y` north from the area's south-west corner. An edit answers `{ changed, seq, error }` (the log's number of the
// command once the engine took it) and a short summary of what changed.

import * as z from 'zod';
import { SPACING } from '../js/area.js';
import { pointsOnBase } from '../js/footing.js';
import { recordChanges } from '../js/commands.js';
import { fingerprint } from '../js/share.js';
import { TERRAIN_STARTERS } from '../js/starters.js';
import { drawMap, VIEW_MAX, VIEW_SIZE } from './mapview.js';
import { inspect } from './inspect.js';
import { TURN, turnOf, turnedId } from '../js/turn.js';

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
const region = z
    .object({ x0: metres, y0: metres, x1: metres, y1: metres })
    .describe('A rectangle in metres: x east, y north, from the area’s south-west corner');
const texture = z.string().min(1).max(64).describe('A texture id from list_textures');
/** Paint's Turn and Mirror (js/turn.js): how a texture is laid. Each turn or mirror of a texture is one of the area's 255. */
const turn = z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .optional()
    .describe('Degrees the texture is turned, clockwise seen from above: 0 (default), 90, 180 or 270');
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
const ids = z.array(z.number().int().min(0)).min(1).max(LIMITS.records);
const AREA_NAME = /^[a-z0-9_]{1,9}$/;

/** The answer of a tool: its JSON as text, and an error when it failed. */
const answer = (v, images = []) => ({
    content: [
        { type: 'text', text: JSON.stringify(v, null, 1) },
        ...images.map(png => ({ type: 'image', data: png, mimeType: 'image/png' })),
    ],
    ...(v?.error ? { isError: true } : {}),
});

/** The area joined, or throws. */
function areaOf(ctx) {
    const a = ctx.p.area;
    if (!a) throw new Error('not in a live session: join_area first');
    return a;
}

/** Throws unless every point is on the area (or within `band` metres of it: the scenery past its edge). */
function onArea(a, pts, band = 0) {
    for (const p of pts)
        if (p.x < -band || p.y < -band || p.x > a.sizeX + band || p.y > a.sizeY + band)
            throw new Error(`(${p.x}, ${p.y}) is off the area: it is ${a.sizeX} m east by ${a.sizeY} m north`);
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
    if (out.plan?.eased) v.note = 'eased to stay walkable';
    if (out.plan?.error) v.error ??= out.plan.error;
    if (out.kept) v.kept = `${out.kept} part(s) others changed since stay as they left them`;
    return v;
}

/** Runs edit `cmd` and answers as edits do. */
async function editing(ctx, cmd) {
    const a = areaOf(ctx);
    return answer(edited(a, await ctx.p.edit(cmd)));
}

/** Each tool: `title`, `description`, `input` (a zod shape) and `run(ctx, args)`. */
export const TOOLS = {
    join_area: {
        title: 'Join an area',
        description:
            'Joins the live session of an area on the engine (it must be saved there), as an AI participant: everyone in it sees ' +
            'you in their list, marked as an AI. You keep your own copy of the area from then on.',
        input: { area: z.string().regex(AREA_NAME).describe('The area’s name (1 to 9 lower case letters, digits or _)') },
        async run(ctx, { area }) {
            const r = await ctx.p.join(area);
            if (r.error) return answer({ error: r.error });
            return TOOLS.session_info.run(ctx, {});
        },
    },
    session_info: {
        title: 'Session info',
        description: 'The area joined (its size in metres, kind, textures painted) and who is in the session, with the last chat.',
        input: {},
        async run(ctx) {
            const { p } = ctx,
                s = p.share,
                a = p.area;
            if (!a) return answer({ error: 'not in a live session: join_area first', status: s.status });
            return answer({
                area: a.name,
                size_m: { east: a.sizeX, north: a.sizeY },
                tiles: { east: a.tiles, north: a.tilesY },
                kind: a.kind,
                ...(a.enclosed() ? { roof_m: a.roof } : {}),
                status: s.status,
                seq: s.seq,
                saved: s.saved,
                you: { pid: s.pid, name: p.name },
                participants: s.people.map(x => ({ name: x.by, kind: x.kind ?? 'human', you: x.pid === s.pid })),
                palette: a.palette,
                counts: { objects: a.objects.length, things: a.things.length, water_bodies: a.water.length, entrances: a.entrances.length },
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
            '(lit from the north-west), water blue by depth, chasms black, objects as dark green dots (orange: real placeables), ' +
            'things as coloured marks, and a grid in metres with its numbers. North is up, east right. Fast: call it often.',
        input: {
            region: region.optional(),
            size: z.number().int().min(64).max(VIEW_MAX).optional().describe(`Longest side in pixels (default ${VIEW_SIZE})`),
            objects: z.boolean().optional(),
            things: z.boolean().optional(),
            grid: z.boolean().optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const colour = await ctx.lib.coloursOf(a.palette);
            const m = drawMap(a, colour, args);
            return answer(
                {
                    width: m.width,
                    height: m.height,
                    region: m.region,
                    pixels_per_m: round(m.scale, 3),
                    grid_m: m.grid,
                    seq: ctx.p.share.seq,
                    orientation: 'north up, east right; grid lines labelled in metres from the south-west corner',
                },
                [m.png.toString('base64')],
            );
        },
    },
    inspect_region: {
        title: 'Inspect a region',
        description: 'Numbers for a rectangle: ground height min, max and mean, textures by share, water, objects and things in it.',
        input: { region },
        async run(ctx, { region: r }) {
            return answer(inspect(areaOf(ctx), r));
        },
    },
    list_textures: {
        title: 'List textures',
        description: 'The texture library: ids to paint with, their names and categories. `in_area` marks those the area paints already.',
        input: { query: z.string().max(64).optional(), limit: z.number().int().min(1).max(LIMITS.list).optional() },
        async run(ctx, { query = '', limit = 100 }) {
            const q = query.toLowerCase(),
                a = ctx.p.area;
            const all = (await ctx.lib.textures()).filter(t => `${t.id} ${t.name} ${t.category}`.toLowerCase().includes(q));
            return answer({
                total: all.length,
                textures: all.slice(0, limit).map(t => ({
                    id: t.id,
                    name: t.name,
                    category: t.category,
                    in_area: !!a?.palette.some(p => turnOf(p).id === t.id),
                })),
            });
        },
    },
    list_placeables: {
        title: 'List placeables',
        description: 'Models to place or scatter (trees, rocks, ruins…), searched by name. `model` is what place_objects and scatter take.',
        input: { query: z.string().max(64).optional(), limit: z.number().int().min(1).max(LIMITS.list).optional() },
        async run(ctx, { query = '', limit = 30 }) {
            const q = query.toLowerCase();
            const all = (await ctx.lib.placeableList()).filter(p => `${p.name} ${p.label} ${p.model}`.toLowerCase().includes(q));
            return answer({
                total: all.length,
                placeables: all.slice(0, limit).map(p => ({ model: p.model, name: p.name, source: p.source })),
            });
        },
    },
    list_starters: {
        title: 'List starters and kinds',
        description: 'The sample landscapes a new area can start from in the editor (New area), and the kinds of things add_things takes.',
        input: {},
        async run() {
            return answer({
                starters: Object.entries(TERRAIN_STARTERS).map(([id, s]) => ({ id, tiles: s.size, light: s.light })),
                plain_starts: ['flat', 'rolling', 'rough', 'cave', 'interior'],
                thing_kinds: THING_KINDS,
                note: 'A starter makes a new area in the editor; in a live session shape the joined one with the edit tools.',
            });
        },
    },
    list_blueprints: {
        title: 'List blueprints',
        description: 'Blueprints of one kind of thing (creature, door, sound…), searched by name: `resref` is what add_things takes.',
        input: {
            kind: z.enum(['creature', 'door', 'sound', 'encounter', 'store', 'item', 'placeable']),
            query: z.string().max(64).optional(),
            limit: z.number().int().min(1).max(60).optional(),
        },
        async run(ctx, { kind, query = '', limit = 20 }) {
            const r = await ctx.engine.get(`/api/blueprints?kind=${kind}&q=${encodeURIComponent(query)}&limit=${limit}`);
            if (r.status !== 200) return answer({ error: r.body.error ?? `the engine answered ${r.status}` });
            return answer(r.body);
        },
    },
    stroke: {
        title: 'Brush stroke',
        description:
            'A brush stroke along `points`, as the editor’s brushes make one. raise and lower move the ground under the brush’s ' +
            'middle by 0.4 × strength m a point, less towards its rim (so a 6 m hill is 15 points on one spot at strength 1, or ' +
            '`repeat`); smooth evens it out; flatten pulls it to `flatten_to` m; paint lays `texture` (`softness` 0 hard to 1 soft ' +
            'edge; `turn` and `mirror` lay it turned); dig cuts a floor at `flatten_to` painted `texture`; chasm drops the ground away (`fill` true fills it in). ' +
            'Objects standing on the ground it moves move up or down with it.',
        input: {
            tool: z.enum(['raise', 'lower', 'smooth', 'flatten', 'paint', 'dig', 'chasm']),
            points: z.array(point).min(1).max(LIMITS.points),
            radius,
            strength: z.number().min(0.05).max(1).optional().describe('0.05 to 1 (default 0.5)'),
            repeat: z.number().int().min(1).max(100).optional().describe('Go over the points this many times (default 1)'),
            flatten_to: z.number().finite().min(-100).max(200).optional(),
            texture: texture.optional(),
            turn,
            mirror,
            softness: z.number().min(0).max(1).optional(),
            fill: z.boolean().optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const n = args.points.length * (args.repeat ?? 1);
            if (n > LIMITS.points) return answer({ error: `${n} points: at most ${LIMITS.points} in one stroke` });
            onArea(a, args.points, args.radius + (a.band?.offset ?? 0));
            if ((args.tool === 'paint' || args.tool === 'dig') && !args.texture) return answer({ error: `${args.tool} needs a texture` });
            if (args.tool !== 'paint' && (args.turn !== undefined || args.mirror !== undefined))
                return answer({ error: `turn and mirror are for paint, not ${args.tool}` });
            if ((args.tool === 'flatten' || args.tool === 'dig') && args.flatten_to === undefined)
                return answer({ error: `${args.tool} needs flatten_to` });
            const points = [];
            for (let k = 0; k < (args.repeat ?? 1); k++) for (const p of args.points) points.push({ x: p.x, y: p.y, dt: 0.1 });
            const cmd = { type: 'stroke', tool: args.tool, radius: args.radius, strength: args.strength ?? 0.5, points };
            if (args.flatten_to !== undefined) cmd.flattenTo = args.flatten_to;
            if (args.texture) cmd.texture = args.tool === 'paint' ? laid(args.texture, args.turn, args.mirror) : args.texture;
            if (args.tool === 'paint') cmd.softness = args.softness ?? 0;
            if (args.tool === 'chasm') cmd.fill = !!args.fill;
            return editing(ctx, cmd);
        },
    },
    fill_shape: {
        title: 'Fill a shape with paint',
        description:
            'Paints the ground inside the outline `points` (at least 3 corners, closed back to the first), as the Paint tool’s ' +
            'Fill a shape does: `texture` (laid turned by `turn` and `mirror`), fading in over `fade` metres inside the outline (0, ' +
            'the default, is a hard edge). ' +
            'Past the area’s edge it paints the scenery band too.',
        input: {
            points: z.array(point).min(3).max(LIMITS.points),
            texture,
            turn,
            mirror,
            fade: z.number().min(0).max(50).optional().describe('Metres the paint fades in from the outline (default 0)'),
        },
        async run(ctx, { points, texture: t, turn: d, mirror: m, fade = 0 }) {
            const a = areaOf(ctx);
            onArea(a, points, a.band?.offset ?? 0);
            return editing(ctx, { type: 'shapePaint', points, texture: laid(t, d, m), fade });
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
            '`section: {}` goes back to the road’s own width.',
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
            fade: z.number().min(0).max(15).optional().describe('Metres its edge fades in over (default 0: hard; at most half its width)'),
            level: z.boolean().optional().describe('Level the ground under it (default false)'),
            ford: z.boolean().optional().describe('With level: dip through the streams it crosses, under their water (default false)'),
        },
        async run(ctx, { anchors, width, texture: t, turn: d, mirror: m, id, fade = 0, level = false, ford = false }) {
            const a = areaOf(ctx);
            onArea(a, anchors, a.band?.offset ?? 0);
            return editing(ctx, {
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
            'ground; with `level`, it is cut that far below the level, like a canal, and holds water to it, only in its bed, its ' +
            'banks above the water sloping up to the ground at 45 degrees. The ' +
            'ground only goes down. Water that reaches the area’s edge runs on past it into the scenery band, straight on the way ' +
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
            'drop of 1 m or more, it falls (the first ground past the step stands 2 cm over the water above, holding it).',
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
            texture: texture.optional().describe('A texture id from list_textures to paint the bed with; none: no paint'),
            turn,
            mirror,
            fade: z
                .number()
                .min(0)
                .max(15)
                .optional()
                .describe('Metres over which the bed’s paint fades at its banks (at most half its width)'),
            id: z.number().int().min(1).optional().describe('A stream to cut anew'),
        },
        async run(ctx, { anchors, width, depth, level, texture: t, turn: d, mirror: m, fade, id }) {
            onArea(areaOf(ctx), anchors);
            return editing(ctx, {
                type: 'curve',
                featureKind: 'stream',
                anchors,
                width,
                depth,
                ...(level !== undefined && { level }),
                ...(t !== undefined && { texture: laid(t, d, m) }),
                ...(t !== undefined && fade > 0 && { fade }),
                ...(id !== undefined && { id }),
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
            fade: z.number().min(0).max(10).optional().describe('Metres over which the bed’s paint fades in from the shore'),
            id: z.number().int().min(1).optional().describe('A lake to cut anew'),
        },
        async run(ctx, { anchors, depth, bank = 4, profile = 'bell', floor, level, texture: t, turn: d, mirror: m, fade, id }) {
            onArea(areaOf(ctx), anchors);
            return editing(ctx, {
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
            'of `depth`, then on down to `depth` at its far edge. Its ends are square; the land side is left as it is. It may not ' +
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
            depth: z.number().min(0.25).max(10).describe('Metres at its far edge (0.25 to 10)'),
            level: z.number().min(-1000).max(1000).optional().describe('The water’s height in metres; none: a dry bed'),
            texture: texture.optional().describe('A texture id from list_textures to paint the bed with; none: no paint'),
            turn,
            mirror,
            fade: z
                .number()
                .min(0)
                .max(50)
                .optional()
                .describe('Metres over which the bed’s paint fades at its edges (at most half its width)'),
            id: z.number().int().min(1).optional().describe('A coast to cut anew'),
        },
        async run(ctx, { anchors, sea, width, shelf, depth, level, texture: t, turn: d, mirror: m, fade, id }) {
            onArea(areaOf(ctx), anchors);
            return editing(ctx, {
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
            'under it, except where someone changed it since. Past the area’s edge it raises the scenery band too. Objects ' +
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
            return editing(ctx, {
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
        description: 'Takes cliff `id` away: the ground it raised comes back, except where someone changed it since.',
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
                models.push({ model: m, appearance: row.row, base: await ctx.lib.base(m), share: args.shares?.[n] ?? 1 });
            }
            return editing(ctx, {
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
            return editing(ctx, {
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
            '`width` m wide, stairs of `step` m when given, `carve` to cut into the ground as well as fill.',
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
            onArea(areaOf(ctx), [args.from, args.to]);
            return editing(ctx, {
                type: 'ramp',
                from: args.from,
                to: args.to,
                rise: args.rise ?? null,
                keepWalkable: args.keep_walkable ?? true,
                width: args.width ?? 6,
                step: args.step ?? null,
                carve: args.carve ?? true,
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
        description: 'Sets body `body`’s level (its number in inspect_region’s water list).',
        input: { body: z.number().int().min(0), level: z.number().finite().min(-100).max(200) },
        async run(ctx, { body, level }) {
            if (!areaOf(ctx).water[body]) return answer({ error: `no water body ${body}` });
            return editing(ctx, { type: 'waterLevel', body, level });
        },
    },
    water_drain: {
        title: 'Drain water',
        description: 'Drains body `body`.',
        input: { body: z.number().int().min(0) },
        async run(ctx, { body }) {
            if (!areaOf(ctx).water[body]) return answer({ error: `no water body ${body}` });
            return editing(ctx, { type: 'waterDrain', body });
        },
    },
    place_objects: {
        title: 'Place objects',
        description:
            'Places models (list_placeables) on the ground, each standing on its own base. `baked` (default) bakes it into the ' +
            'tiles; false makes it a real placeable in the game (inside the area only).',
        input: {
            objects: z
                .array(
                    z.object({
                        model: z.string().min(1).max(32),
                        x: metres,
                        y: metres,
                        bearing_deg: bearing.optional(),
                        scale: z.number().min(0.1).max(10).optional(),
                        solid: z.boolean().optional(),
                        baked: z.boolean().optional(),
                    }),
                )
                .min(1)
                .max(LIMITS.records),
        },
        async run(ctx, { objects }) {
            const a = areaOf(ctx);
            const values = [];
            for (const [n, o] of objects.entries()) {
                const baked = o.baked ?? true;
                onArea(a, [o], baked ? (a.band?.offset ?? 0) : 0);
                const row = await ctx.lib.placeable(o.model);
                if (!row) return answer({ error: `no placeable with model ${o.model}: list_placeables names them` });
                const base = await ctx.lib.base(o.model);
                const v = {
                    id: a.nextObjectId + n,
                    model: o.model,
                    appearance: row.row,
                    x: o.x,
                    y: o.y,
                    z: 0,
                    bearing: rad(o.bearing_deg ?? 0),
                    scale: o.scale ?? 1,
                    solid: o.solid ?? true,
                    baked,
                };
                v.z = Math.min(...pointsOnBase(v, base).map(([u, w]) => a.groundAt(u, w)));
                values.push(v);
            }
            return editing(ctx, { type: 'add', list: 'objects', values });
        },
    },
    scatter: {
        title: 'Scatter',
        description:
            'Scatters `models` along a stroke, as the Scatter brush does: about `density` objects per 100 m², sizes from `min_scale` ' +
            'to `max_scale`, only on walkable dry ground when `steep` is false (default true keeps them off steep ground), from ' +
            '`seed` (the same seed scatters the same). `erase` takes the objects under the brush away instead.',
        input: {
            points: z.array(point).min(1).max(LIMITS.points),
            radius,
            models: z.array(z.string().min(1).max(32)).max(12).optional(),
            seed: z
                .number()
                .int()
                .min(0)
                .max(2 ** 31 - 1)
                .optional(),
            density: z.number().min(1).max(60).optional(),
            min_scale: z.number().min(0.4).max(2).optional(),
            max_scale: z.number().min(0.4).max(2).optional(),
            steep: z.boolean().optional(),
            solid: z.boolean().optional(),
            erase: z.boolean().optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            onArea(a, args.points, args.radius + (a.band?.offset ?? 0));
            if (!args.erase && !args.models?.length) return answer({ error: 'scatter needs models (or erase)' });
            const models = [];
            for (const m of args.erase ? [] : args.models) {
                const row = await ctx.lib.placeable(m);
                if (!row) return answer({ error: `no placeable with model ${m}: list_placeables names them` });
                models.push({ model: m, appearance: row.row, base: await ctx.lib.base(m) });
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
                steep: args.steep ?? true,
                solid: args.solid ?? true,
                models,
                points: args.points.map(p => ({ x: p.x, y: p.y, dt: 0.1 })),
            });
        },
    },
    remove_objects: {
        title: 'Remove objects',
        description: 'Takes the objects of these ids (inspect_region lists them) away.',
        input: { ids },
        async run(ctx, { ids: list }) {
            return editing(ctx, { type: 'remove', list: 'objects', ids: list });
        },
    },
    add_things: {
        title: 'Add things',
        description:
            'Adds creatures, waypoints, triggers, sounds, encounters, stores, items, doors or placeables. A kind with a blueprint ' +
            'takes its `blueprint` resref (list_blueprints); a trigger or an encounter takes an `outline` of 3 or more corners.',
        input: {
            things: z
                .array(
                    z.object({
                        kind: z.enum(['creature', 'waypoint', 'trigger', 'sound', 'encounter', 'store', 'item', 'door', 'placeable']),
                        x: metres,
                        y: metres,
                        blueprint: z.string().max(16).optional(),
                        bearing_deg: bearing.optional(),
                        outline: z
                            .array(z.tuple([metres, metres]))
                            .min(3)
                            .max(64)
                            .optional(),
                        tag: z.string().max(32).optional(),
                        name: z.string().max(64).optional(),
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
                if (t.outline) v.outline = t.outline;
                v.tag = t.tag ?? (k.blueprint ? undefined : `${t.kind === 'waypoint' ? 'WP' : 'TRG'}_${a.name}_${id}`.slice(0, 32));
                if (v.tag === undefined) delete v.tag;
                if (t.name) v.label = t.name;
                values.push(v);
            }
            return editing(ctx, { type: 'add', list: 'things', values });
        },
    },
    edit_thing: {
        title: 'Edit a thing',
        description: 'Changes a thing’s tag, name, place, bearing or fields (as its blueprint names them).',
        input: {
            id: z.number().int().min(0),
            tag: z.string().max(32).optional(),
            name: z.string().max(64).optional(),
            x: metres.optional(),
            y: metres.optional(),
            bearing_deg: bearing.optional(),
            fields: z.record(z.string().max(64), z.union([z.string().max(1024), z.number().finite(), z.boolean(), z.null()])).optional(),
        },
        async run(ctx, args) {
            const a = areaOf(ctx);
            const t = a.things.find(x => x.id === args.id);
            if (!t) return answer({ error: `no thing ${args.id}` });
            const next = structuredClone(t);
            if (args.tag !== undefined) next.tag = args.tag;
            if (args.name !== undefined) next.label = args.name;
            if (args.x !== undefined) next.x = round(args.x);
            if (args.y !== undefined) next.y = round(args.y);
            onArea(a, [next]);
            if (args.bearing_deg !== undefined) next.bearing = rad(args.bearing_deg);
            if (args.fields) next.fields = { ...(next.fields ?? {}), ...args.fields };
            const changes = recordChanges(['things', { id: t.id }], t, next);
            if (!changes.length) return answer({ changed: false, seq: null, error: null });
            return editing(ctx, { type: 'set', changes });
        },
    },
    remove_things: {
        title: 'Remove things',
        description: 'Takes the things of these ids away.',
        input: { ids },
        async run(ctx, { ids: list }) {
            return editing(ctx, { type: 'remove', list: 'things', ids: list });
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
        description: 'Says something to everyone in the session (plain text). They see it marked as from an AI.',
        input: { text: z.string().min(1).max(LIMITS.chat) },
        async run(ctx, { text }) {
            const r = await ctx.p.say(text);
            return answer(r.error ? { sent: false, error: r.error } : { sent: true, no: r.no });
        },
    },
    wait_for_chat: {
        title: 'Wait for chat',
        description:
            'Waits until a person says something in the session’s chat (or `timeout_s` passes), then gives everything the others ' +
            'said since you last asked. Call it again to stay in the conversation.',
        input: { timeout_s: z.number().int().min(1).max(600).optional().describe('Seconds (default 120)') },
        async run(ctx, { timeout_s = 120 }) {
            const r = await ctx.p.waitForChat(timeout_s * 1000);
            return answer({
                messages: r.messages.map(m => ({ by: m.by, kind: m.kind, text: m.text, at: new Date(m.at).toISOString() })),
                timed_out: r.timedOut,
            });
        },
    },
    look_in_game: {
        title: 'Look in game',
        description:
            'The area as the game draws it (nwn-bake): `top` straight down, or from a corner at 30° (`sw` from the south-west ' +
            'looking north-east, `se`, `ne`, `nw`). Slow: the engine exports your copy first (minutes for a large area), so the ' +
            'answer says how long; call again with the same view to get the picture once it is ready. The same area and view ' +
            'answer at once from the engine’s cache.',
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
                { ready: true, view: r.body.view, cached: r.body.cached, took_s: round(r.body.took_s ?? 0, 1), manifest: r.body.manifest },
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

/** Runs tool `name` with `args`, checked against its own input first (as the MCP server checks them), as the MCP server does:
 *  for the tests, and for the server itself. */
export async function callTool(ctx, name, args = {}) {
    const t = TOOLS[name];
    if (!t) throw new Error(`no tool ${name}`);
    const parsed = z.object(t.input).strict().safeParse(args);
    if (!parsed.success) return answer({ error: `bad input: ${z.prettifyError(parsed.error)}` });
    try {
        return await t.run(ctx, parsed.data);
    } catch (err) {
        return answer({ changed: false, seq: null, error: err.message });
    }
}
