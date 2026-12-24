// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area as the engine takes it to export or check its paths: one place for the page and the MCP server, so an AI's check and
// export hold all a person's do.

import { ambienceForExport } from './ambience.js';
import { CAVE_ROCK, toBase64 } from './area.js';
import { blendForSave } from './blend.js';
import { coverShown } from './cover.js';
import { bandSent } from './exportsettings.js';
import { thingsForExport } from './things.js';
import { fallsForExport } from './waterfalls.js';

/** Area `a` as landscaper serve takes it to export or check, with `extra` things (records as `a.things` holds) in the copy sent:
 *  `{ query, body }`. The query string has its name and simple settings (tiles, shadow, kind, roof, clearance, module, halo: its
 *  band's samples a side); the body is its heights (its band's, with one) (f32 a sample), each sample's palette index (u8), then
 *  JSON with its lists and objects (palette, water, chasm, lights, entrances, atmosphere, objects, things, settings, originals,
 *  ambience, drawn waterfalls, bridges, walls, the blend layer when any sample has a weight, and ground cover when any is painted). */
export function requestOf(a, extra = []) {
    // With a band, its grids (the area's in their middle): the engine's halo, drawn past the edge in the game. The chasm and the
    // water stay in the area's own samples; the engine moves them into the larger grid.
    // (An import's band left as it came stays out: bandSent.)
    const band = bandSent(a),
        cover = coverShown(a);
    band?.sync(a);
    const lists = new TextEncoder().encode(
        JSON.stringify({
            palette: a.palette,
            water: a.water,
            chasm: a.chasmRuns(),
            lights: a.lightsForExport(),
            entrances: a.entrances,
            atmosphere: a.atmosphere,
            objects: a.objects,
            things: thingsForExport([...a.things, ...extra]),
            settings: a.settings,
            originals: a.originals,
            // (kept in the export's header with the area's objects; none for an area without them, so its request is as before)
            groups: a.groups.length ? a.groups : undefined,
            // (design organisation only: a hidden layer's curves are exported as any; none for an area without them)
            layers: a.layers.length ? a.layers : undefined,
            ambience: ambienceForExport(a),
            falls: fallsForExport(a),
            // (Draw > Bridge, as saved; none for an area without them)
            bridges: a.bridges.length ? a.bridges : undefined,
            walls: a.walls.length ? a.walls : undefined,
            // (as saved, none when never chosen: the engine reads an older area's ground and download from its atmosphere)
            export: a.export ?? undefined,
            // (in the JSON, not after the paint: an engine from before the layer reads all that follows the paint as JSON)
            blend: blendForSave(band ? band.blend : a.blend) ?? undefined,
            // (the area's own samples; the engine thins it out past the edge)
            cover: cover ? toBase64(cover) : undefined,
        }),
    );
    const h = band ? band.heights : a.heights,
        paint = band ? band.materials : a.materials;
    const heights = new Uint8Array(h.buffer, h.byteOffset, h.byteLength);
    const body = new Uint8Array(heights.byteLength + paint.byteLength + lists.byteLength);
    body.set(heights);
    body.set(paint, heights.byteLength);
    body.set(lists, heights.byteLength + paint.byteLength);
    const query = new URLSearchParams({ name: a.name, tiles: a.tiles, tilesY: a.tilesY });
    if (a.shadow != null) query.set('shadow', a.shadow);
    if (band) query.set('halo', band.n);
    if (a.enclosed()) {
        query.set('kind', a.kind);
        query.set('roof', a.roof);
        if (a.rock !== CAVE_ROCK) query.set('rock', a.rock);
        if (a.clearance > 0) query.set('clearance', a.clearance);
    }
    query.set('module', a.module || a.name);
    return { query: query.toString(), body };
}
