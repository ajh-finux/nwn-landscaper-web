// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Making a new area from one of its starts: a blank ground, or a starter landscape. The New area dialog (newarea.js) and the
// MCP server's new_area both make theirs here, so the same start gives the same area.

import { Area } from './area.js';
import { setInstalledSkies } from './atmosphere.js';
import { descentPlan, cutDescent } from './tools.js';
import { roofOk } from './roof.js';
import { TERRAIN_STARTERS, seedTerrain, starterSettings } from './starters.js';

// The descending cave: a switchback descent already laid, to show what it is and to change. How many floors depends on the size.
// `floor` is the halls' texture where the library has it (a team's own library may); otherwise the first of `stock` it has,
// from the engine's starter library (src/starter_textures.json), which every install builds from the game's files.
const DESCENT_STARTERS = {
    'descending-cave': {
        from: 'cave',
        floors: 5,
        drop: 5,
        ceiling: 5,
        floor: 'pebbles',
        stock: ['gravelPebbles', 'gravelGrey', 'dirtDark'],
        size: [12, 10],
    },
};

/**
 * The New area dialog's choices, a group of picture cards each: `value` (the form's `start`: a ground Area.create makes, or a
 * key of DESCENT_STARTERS or TERRAIN_STARTERS), its name, one line on what it makes, and whether the Start height applies (the
 * starters and the rock to dig out set their own). Each card's picture is css/start/<value>.webp, drawn from what it makes.
 */
export const START_GROUPS = [
    {
        title: 'Blank',
        starts: [
            { value: 'flat', name: 'Flat', text: 'Level ground at the start height', height: true },
            { value: 'hills', name: 'Gentle hills', text: 'Rolling ground to shape', height: true },
            { value: 'rough', name: 'Rough hills', text: 'Broken, steeper ground', height: true },
            { value: 'cave', name: 'Cave', text: 'Solid rock: dig the cave out of it' },
            { value: 'interior', name: 'Interior', text: 'Solid stone: cut the rooms out of it' },
        ],
    },
    {
        title: 'Starter landscapes',
        starts: [
            { value: 'canyon', name: 'Canyon', text: 'A sandy floor between stepped rock walls' },
            { value: 'snowy-pass', name: 'Snowy mountain pass', text: 'A path over a saddle, snow falling' },
            { value: 'dunes', name: 'Dune desert', text: 'Wind-piled dunes, all walkable' },
            { value: 'lake-valley', name: 'Valley with a lake', text: 'A meadow ringed by hills' },
            { value: 'descending-cave', name: 'Descending cave', text: 'Five floors down through rock' },
            { value: 'geomorphs', name: 'Generated cave', text: 'Joined from a set of geomorphs, from a seed' },
        ],
    },
];
/** The Start height when it doesn't apply (the field's own default). */
export const BASE_DEFAULT = 5;
export const startOf = value => START_GROUPS.flatMap(g => g.starts).find(s => s.value === value);

/** Whether start `start` is solid rock whose roof height can be chosen. */
export const hasRoof = start => start === 'cave' || start === 'interior';

/** The texture a starter's halls are painted with: its own when the library has it, else its first stock one the library
 *  has, else none (the halls keep the rock's texture), as the Room and Descent tools choose (strokes.js). An id the library
 *  doesn't have draws grey and fails the export. */
function starterFloor(starter, library) {
    return [starter.floor, ...starter.stock].find(id => library.byId.has(id));
}

/** Lays the descent of `starter` in `created`. Returns why it wouldn't fit (the area stays solid rock), or null. */
function seedDescent(created, starter, floor) {
    const floors = Math.min(starter.floors, Math.floor(Math.min(created.tiles, created.tilesY) / 2));
    const plan = descentPlan(created, { x: 0, y: 0 }, { x: created.sizeX, y: created.sizeY }, { floors, drop: starter.drop });
    if (plan.error) return `Too small for the sample descent (${plan.error}); started empty.`;
    cutDescent(created, plan, floor === undefined ? undefined : created.materialIndex(floor));
    created.clearance = starter.ceiling;
    return null;
}

/** The size in tiles (across, up) start `start` is made for, or undefined when it has none of its own. */
export const startSize = start => (DESCENT_STARTERS[start] ?? TERRAIN_STARTERS[start])?.size;

/** Whether start `start` is painted from the texture library, so needs it loaded. */
export const startPaints = start => startSize(start) !== undefined;

/**
 * Area `name` as start `start` makes it, not saved. `w`, `h`: its tiles; `base`: its Start height, where that applies;
 * `library`: the texture library (its `byId`), for a start that paints; `template`: the settings the project's new areas start
 * with; `skies`: the installed ones, for a landscape's look (the page keeps its own list: sky.js); `floor`: a solid cave's or
 * interior's floor height, in place of the usual one; `roof`: the metres from it to its roof. Returns
 * `{ area, problem }`: `problem` says what of the start didn't fit, or is null.
 */
export function makeArea({ name, start, w, h, base = BASE_DEFAULT, floor, roof, library, module, template, skies }) {
    if (skies) setInstalledSkies(skies);
    const descent = DESCENT_STARTERS[start],
        terrain = TERRAIN_STARTERS[start];
    const from = startOf(start)?.height ? Math.min(100, Math.max(0, base)) : (floor ?? BASE_DEFAULT);
    // (a generated cave starts as the rock a set's geomorphs are cut from: its floor at 0)
    const area =
        start === 'geomorphs'
            ? Area.create(name, w, 'cave', 0, h)
            : Area.create(name, w, descent?.from ?? (terrain ? 'flat' : start), from, h, hasRoof(start) && roofOk(roof) ? roof : undefined);
    let problem = null;
    if (descent) problem = seedDescent(area, descent, starterFloor(descent, library));
    else if (terrain) seedTerrain(area, terrain, from, library);
    area.module = module || name;
    area.origin = { kind: 'new' };
    // A new area starts with the project's template (the standard scripts and so on; the server's, or a plain one).
    area.settings = { ...structuredClone(template ?? {}), tag: name };
    if (terrain) area.settings = starterSettings(area.settings, terrain);
    delete area.settings._note;
    return { area, problem };
}
