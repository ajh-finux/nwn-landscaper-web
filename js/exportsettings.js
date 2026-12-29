// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The area's export settings (the engine's export_settings.rs): what the export builds, apart from how the area looks. Saved
// with the area as `export`; an area saved before them kept its ground and download in `atmosphere`, which still count. And
// what each costs in the open area, as the Export dialog says it: estimates from what the editor knows, the measured numbers
// they rest on named.

import { mixedTiles, BAKED_BYTES } from './ground.js';
import { SHALLOW } from './area.js';
import { fallColumns } from './falls.js';
import { CEILING_RELIEF, reliefOf, texturesOf } from './ceiling.js';

/** Each setting's default: what an area exports with when it never chose (an import's edge: `original`, IMPORT_EDGE). */
export const DEFAULTS = Object.freeze({
    ground: 'blended',
    download: 'standard',
    edge: 'build',
    tiles: 'keep',
    picture: 512,
    trees: 'placeables',
    deep_water: 'blocked',
    deep_water_surface: 17,
    fall_sounds: true,
    ceiling: true,
    ceiling_relief: CEILING_RELIEF,
    ceiling_textures: Object.freeze([]),
});
/** An import's scenery past the edge when it never chose: the original tileset's own border, as the original area had. */
export const IMPORT_EDGE = 'original';
/** The ground picture sizes the dialog offers (pixels a side of a tile's picture). */
export const PICTURES = [256, 512, 1024];

const MB = 1024 * 1024;
/** A forest's objects within 25 m past its edge, drawn there as their own models: lsforest's edge was 75 MB of its 287 MB hak
 *  (measured 2026-11-29), 67 MB of it beside its ground, for its 1671. */
export const EDGE_OBJECT_BYTES = Math.round((67.2 * MB) / 1671);
/** The band's ground past the edge, a square metre of it, baked and blended: the grassland showcase's (lsplains, 640 m of edge,
 *  its band 42,000 m², nothing standing on it) was 7.9 MB of its 52.6 MB hak baked, and 3.3 MB blended (measured 2026-11-29). */
export const EDGE_GROUND_BYTES_PER_M2 = 197;
export const EDGE_BLENDED_BYTES_PER_M2 = 83;
/** How far the band reaches past the edge (the editor's 80 samples of 0.625 m), in metres. */
const BAND = 50;
/** The band's square metres round an area or piece `w` by `h` metres: its sides and its corners. */
const bandOf = (w, h) => 2 * (w + h) * BAND + 4 * BAND * BAND;
/** The original border's cost: the original tileset's edge table in the hak, a few KB (ttr01's 24 rows 1 KB, Layonara's wsf10's
 *  232 about 12 KB: Lake Dantuc's hak 2.0 MB with it, 25.9 MB with the edge scenery rebuilt; measured 2026-11-30). */
export const BORDER_BYTES = 12 * 1024;
/** An imported tile rebuilt as the Landscaper's own rather than kept: Lake Dantuc's 140 tiles took 56.8 MB rebuilt, 2.3 kept;
 *  about 53.3 with the engine's thinner walkmesh and ground (nwn-landscaper #190) (its rebuilt export 55.4 to 51.9 MB, measured 2026-11-30). */
export const REBUILT_TILE_BYTES = Math.round(((53.3 - 2.3) * MB) / 140);
/** How far past the edge an object is drawn as its own model; farther, as a card. */
const NEAR = 25;

/** The area's settings: its `export`, else what an older save kept in `atmosphere`, else the defaults. */
export function settingsOf(area) {
    const e = area.export ?? {},
        a = area.atmosphere ?? {};
    const pick = (key, values, old) => (values.includes(e[key]) ? e[key] : old && values.includes(a[key]) ? a[key] : DEFAULTS[key]);
    const imported = isImport(area);
    const edge = ['original', 'build', 'none'].includes(e.edge) && (imported || e.edge !== 'original') ? e.edge : null;
    const deep = pick('deep_water', ['blocked', 'walkable', 'swim', 'dive'], false);
    return {
        ground: pick('ground', ['baked', 'blended'], true),
        download: pick('download', ['standard', 'smaller'], true),
        edge: edge ?? (imported ? IMPORT_EDGE : DEFAULTS.edge),
        tiles: pick('tiles', ['keep', 'rebuild'], false),
        picture: PICTURES.includes(e.picture) ? e.picture : DEFAULTS.picture,
        trees: pick('trees', ['baked', 'placeables'], false),
        deep_water: deep,
        // (closed deep water never showed its row: it takes the project's when the builder opens it)
        deep_water_surface: surfaceRow(deep === 'blocked' ? null : e.deep_water_surface),
        fall_sounds: e.fall_sounds !== false,
        ceiling: e.ceiling !== false,
        ceiling_relief: reliefOf(e),
        ceiling_textures: texturesOf(e),
        // (the short swimmers' row and its depths only when set, so an area without them saves as before)
        ...shortOf(e),
    };
}

/** The bed depths (m) between which walked deep water takes the short swimmers' row: the engine's SHORT_SWIM_DEPTHS. */
export const SHORT_SWIM_DEPTHS = Object.freeze([0.6, 1.2]);
const isDepths = d => Array.isArray(d) && d.length === 2 && d.every(Number.isFinite) && d[0] >= 0 && d[0] < d[1] && d[1] <= 100;

/** Export settings `e`'s short swimmers' row (else the project's) and its depths, as keys to spread; none when neither is set. */
function shortOf(e) {
    const row = isRow(e.deep_water_short_surface) ? e.deep_water_short_surface : projectShortRow;
    const out = row == null ? {} : { deep_water_short_surface: row };
    if (isDepths(e.short_swim_depths)) out.short_swim_depths = [...e.short_swim_depths];
    return out;
}

const isRow = v => Number.isInteger(v) && v >= 0 && v <= 255;
/** The project's row for walked deep water (the engine's `LANDSCAPER_DEEP_WATER_SURFACE`, from /api/me), else null. */
let projectRow = null;
/** Takes the project's row for walked deep water from /api/me's `deep_water_surface` (null or no row: deep water's own). */
export function setProjectSurface(v) {
    projectRow = isRow(v) ? v : null;
}
/** The project's row for the short swimmers' band (the engine's `LANDSCAPER_DEEP_WATER_SHORT_SURFACE`), else null: none. */
let projectShortRow = null;
/** Takes it from /api/me's `deep_water_short_surface`. */
export function setProjectShortSurface(v) {
    projectShortRow = isRow(v) ? v : null;
}

/** A surfacemat.2da row walked deep water may take: a whole number from 0 to 255, else the project's, else deep water's own (17). */
export const surfaceRow = v => (isRow(v) ? v : (projectRow ?? DEFAULTS.deep_water_surface));

/** The engine's heightmap::SWIM_DEPTH, less the slack within which a face still takes walked deep water's row (tile.rs). */
const SWUM = 0.9 - 0.1;

/**
 * How deep water must be for export settings `s` to write it on their walked-deep-water row, when the game doesn't walk that row
 * (`walked`: the game's walkable surfacemat.2da rows, null when unknown): creatures can't enter it, though the path nodes say
 * they can. Null when nothing is lost so: deep water closed, the row walked, or the rows not known.
 */
export function unwalkedDepth(s, walked) {
    if (s.deep_water === 'blocked' || !walked) return null;
    const deepWalked = walked.has(surfaceRow(s.deep_water_surface));
    // (with a short swimmers' row, the bed's depth chooses the row: from its band's top, or from its bottom for the deep row)
    if (isRow(s.deep_water_short_surface)) {
        const [from, to] = isDepths(s.short_swim_depths) ? s.short_swim_depths : SHORT_SWIM_DEPTHS;
        return !walked.has(s.deep_water_short_surface) ? from : deepWalked ? null : to;
    }
    if (deepWalked) return null;
    return s.deep_water === 'walkable' ? SHALLOW : SWUM;
}

/** Saves settings `s` with `area`: every key written, so a canvas's settings win over a piece's older atmosphere. */
export function saveSettings(area, s) {
    area.export = { ...settingsOf({}), ...s };
    if (area.atmosphere) {
        delete area.atmosphere.ground;
        delete area.atmosphere.download;
    }
}

/** Whether `area` is an imported area's (its ground or objects come from one: the engine's keep.rs looks the same way). */
export const isImport = area =>
    (area.palette ?? []).some(id => id.startsWith('@import:')) || (area.objects ?? []).some(o => String(o.model).startsWith('@import:'));

/** Whether `area` is an import whose band nobody shaped, with nothing standing on it: the band as the import left it. */
const bandAsImported = area => !!area.band && isImport(area) && !area.band.shaped(area) && !area.objects.some(o => area.beyond(o.x, o.y));

/** The band an export of `area` sends, the engine's halo (null: none). An import's band as it came stays out, unless its edge
 *  scenery is rebuilt (`edge: 'build'`): the import recorded its edge tiles without one, and the scenery past the edge rebuilds
 *  every one of them. */
export function bandSent(area) {
    return bandAsImported(area) && settingsOf(area).edge !== 'build' ? null : area.band;
}

/** `bytes` as a size to read: "380 KB", "4.2 MB", "56 MB". */
export function size(bytes) {
    if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
}

/** `seconds` as a time to read: "45 s", "3 min 10 s". */
export function duration(seconds) {
    const s = Math.round(seconds);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

/**
 * What the editor knows of `area` that the costs depend on: its tiles, those that mix textures (and of more than four, and
 * those holding imported ground), its objects past the edge within 25 m and farther, its edge's length in metres when it has
 * a band, whether it is an import, and (from the last path check or export) how many of its tiles were kept.
 */
export function factsOf(area, kept = null) {
    const { mixed, many, imported, mapBytes } = mixedTiles(area);
    let near = 0,
        far = 0,
        inside = 0;
    for (const o of area.objects) {
        const out = Math.max(-o.x, o.x - area.sizeX, -o.y, o.y - area.sizeY);
        if (out > NEAR) far++;
        else if (out > 0) near++;
        else inside++;
    }
    return {
        tiles: area.tiles * area.tilesY,
        mixed,
        many,
        imported,
        mapBytes,
        near,
        far,
        inside,
        deep: deepWater(area),
        // (whether any water falls: the export's sounds go at their feet)
        falls: fallColumns(area).length > 0,
        // (a cave with a roof: the export builds its ceiling)
        cave: !!area.enclosed?.() && Number.isFinite(area.roof),
        // (a canvas's pieces each have a band: past its outer edge and past the cuts between them; its 10 m tiles)
        edgeArea:
            !area.canvas && !area.band
                ? 0
                : area.canvas?.pieces?.length
                  ? area.canvas.pieces.reduce((n, p) => n + bandOf(10 * p.w, 10 * p.h), 0)
                  : bandOf(area.sizeX, area.sizeY),
        canvas: !!area.canvas,
        import: isImport(area),
        // (an import whose band nobody shaped: its edge tiles kept, the original border past them, unless the scenery is rebuilt)
        bandLeft: !area.enclosed() && !area.canvas && bandAsImported(area),
        // (its tiles along the edge, which rebuilding the edge scenery of such an import rebuilds)
        edgeTiles: area.tiles > 1 && area.tilesY > 1 ? 2 * (area.tiles + area.tilesY) - 4 : area.tiles * area.tilesY,
        kept,
    };
}

/** Whether `area` has water deeper than creatures wade (null: it can't tell). */
function deepWater(area) {
    const { heights, waterLevel } = area;
    if (!heights || !waterLevel) return null;
    for (let k = 0; k < heights.length; k++) if (waterLevel[k] - heights[k] > SHALLOW) return true;
    return false;
}

/** An import's tiles with imported ground that settings `s` bake: the rebuilt ones. Kept tiles stay the original tileset's,
 *  with nothing in the hak; before a path check has counted them, every one is taken as kept, as a fresh import's are. */
export function bakedImported(f, s) {
    return s.tiles === 'rebuild' ? f.imported : Math.max(0, f.imported - untouched(f));
}
// (a kept tile is one with imported ground)
const untouched = f => Math.min(f.kept ?? f.imported, f.imported);

/** The hak's parts settings `s` change, in bytes, for an area of facts `f`: its baked pictures, blend maps, edge and rebuilt
 *  imported tiles (their models and walkmeshes; their pictures are in `pictures`). */
export function parts(f, s) {
    const scale = (s.picture / 512) ** 2;
    const bakedTiles = (s.ground === 'blended' ? 0 : f.mixed) + bakedImported(f, s);
    return {
        pictures: bakedTiles * BAKED_BYTES * scale,
        maps: s.ground === 'blended' ? f.mapBytes : 0,
        edge:
            s.edge === 'none' || !f.edgeArea
                ? 0
                : f.bandLeft && s.edge !== 'build'
                  ? BORDER_BYTES
                  : f.edgeArea * (s.ground === 'blended' ? EDGE_BLENDED_BYTES_PER_M2 : EDGE_GROUND_BYTES_PER_M2) +
                    f.near * EDGE_OBJECT_BYTES +
                    edgeRebuilt(f, s),
        rebuilt: f.import && s.tiles === 'rebuild' ? untouched(f) * (REBUILT_TILE_BYTES - BAKED_BYTES) : 0,
    };
}

/** The tiles along an untouched import's edge that rebuilding its edge scenery rebuilds (kept otherwise), in bytes: their pictures
 *  are in `pictures` only when every tile is rebuilt anyway. */
const edgeRebuilt = (f, s) =>
    f.bandLeft && s.edge === 'build' && s.tiles !== 'rebuild' ? Math.min(f.edgeTiles, untouched(f)) * REBUILT_TILE_BYTES : 0;

const total = p => p.pictures + p.maps + p.edge + p.rebuilt;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The Export dialog's line under each setting for an area of facts `f` with settings `s`: what the chosen way does and its
 * size here, in a few words (the handbook's export page has the rest). A setting that makes no difference here is null, and
 * the dialog hides it: `ground`, `download`, `edge`, `tiles`, `picture`, `trees` and `deep_water`; `deep_water_module`, what
 * the module must do, only when deep water is walked. `hak` is the whole hak's estimate when `last` (the last export:
 * `hakBytes` with the `settings` it was made with) gives a size to start from.
 */
export function costs(f, s, last = null) {
    const p = parts(f, s);
    const out = {};
    // Ground where textures meet (the edge's ground pictures too, when it is built: blended, they shrink as well).
    if (f.mixed === 0) out.ground = null;
    else {
        const edged = s.edge === 'build' && f.edgeArea > 0;
        const at = ground => {
            const q = parts(f, { ...s, ground });
            return size(q.pictures + q.maps + (edged ? q.edge : 0));
        };
        out.ground =
            s.ground === 'blended'
                ? `About ${at('blended')} here (baked: ${at('baked')}). Sharper, faster export.`
                : `About ${at('baked')} here (blended: ${at('blended')}). Fastest to draw.`;
    }
    // Smaller download (baked ground past the edge is pictures too: a kept import's only ones).
    const baked = p.pictures > 0 || (s.ground !== 'blended' && p.edge > 0);
    out.download = !baked
        ? null
        : s.download === 'smaller'
          ? 'Players download 7 to 10 % less; the export takes longer.'
          : 'The baked ground pictures go as drawn, sharpest up close.';
    // Scenery past the edge.
    const rebuild = Math.min(f.edgeTiles, untouched(f));
    const built = () => size(parts(f, { ...s, edge: 'build' }).edge);
    if (!f.edgeArea) out.edge = null;
    else if (s.edge === 'none') out.edge = f.canvas ? 'Only fog past the edge and past each cut.' : 'Only fog past the edge.';
    else if (f.bandLeft)
        out.edge =
            s.edge === 'original'
                ? `About ${size(BORDER_BYTES)}: the original tileset's own border.`
                : `About ${built()}; rebuilds the ${plural(rebuild, 'tile')} along the edge.`;
    else if (s.edge === 'original') out.edge = `The band was reshaped, so it is built: about ${built()}.`;
    else {
        const n = f.near + f.far;
        out.edge = n ? `About ${built()}, ${plural(n, 'object')} on the band.` : `About ${built()} of ground past the edge.`;
    }
    // Imported tiles.
    if (!f.import || f.kept === 0) out.tiles = null;
    else if (f.kept == null)
        out.tiles =
            s.tiles === 'rebuild'
                ? `About ${size(REBUILT_TILE_BYTES)} more each untouched tile; longer export.`
                : 'Untouched tiles add nothing; Check paths counts them.';
    else
        out.tiles =
            s.tiles === 'rebuild'
                ? `About ${size(f.kept * REBUILT_TILE_BYTES)} more for ${plural(f.kept, 'untouched tile')}; longer export.`
                : `${plural(f.kept, 'untouched tile')} stay the original's, nothing in the hak.`;
    // Ground picture size.
    const pictures = parts(f, s).pictures;
    out.picture =
        parts(f, { ...s, picture: 512 }).pictures === 0
            ? null
            : `About ${size(pictures)} of pictures here${s.picture < 512 ? '; softer up close' : s.picture > 512 ? '; sharper, slower export' : ''}.`;
    // Trees as placeables (the engine's rule: an object over 4 m tall inside the area).
    out.trees =
        f.inside === 0
            ? null
            : s.trees === 'baked'
              ? 'Trees baked into every tile they stand over: a bigger hak.'
              : 'Smaller hak; the densest forests draw a little slower.';
    // Deep water (the engine's heightmap::SWIM_DEPTH); walked, the module's surfacemat.2da must walk its row.
    out.deep_water =
        f.deep === false
            ? null
            : ({
                  blocked: 'Creatures stay out of water deeper than they wade.',
                  walkable: 'Creatures walk the lake bed.',
                  dive: 'For scripted diving: a smooth floor from swim depth by the shore to full depth 24 m out.',
              }[s.deep_water] ?? 'Creatures swim 0.9 m under the surface, or on the bed.');
    out.deep_water_module =
        out.deep_water == null || s.deep_water === 'blocked'
            ? null
            : isRow(s.deep_water_short_surface) && s.deep_water_short_surface !== surfaceRow(s.deep_water_surface)
              ? `The module must set Walk = 1 on surfacemat.2da rows ${surfaceRow(s.deep_water_surface)} and ${s.deep_water_short_surface} (short swimmers').`
              : `The module must set Walk = 1 on surfacemat.2da row ${surfaceRow(s.deep_water_surface)}.`;
    // Waterfall sounds (the engine's falls.rs sounds): the game's own, so nothing in the hak.
    out.fall_sounds = !f.falls
        ? null
        : s.fall_sounds
          ? "The game's waterfall sound at each fall's foot; a sound you place near one stands for it."
          : 'Falls are silent unless you place a sound.';
    // A cave's ceiling (the engine's ceiling.rs): rock overhead from inside, invisible from above.
    out.ceiling = !f.cave
        ? null
        : !s.ceiling
          ? 'None: a camera lowered into the cave sees black overhead.'
          : `${s.ceiling_relief > 0 ? `Domes and hollows up to ${s.ceiling_relief} m deep` : 'Flat under the roof'}, in ${
                s.ceiling_textures.length ? s.ceiling_textures.join(', ') : "the walls' rock and rocks like it"
            }; unseen from above.`;
    // The whole hak, from the last export's.
    out.hak = null;
    if (last?.hakBytes > 0 && last.settings) {
        const was = parts(f, { ...DEFAULTS, ...last.settings });
        out.hak = Math.max(0, last.hakBytes - total(was) + total(p));
    }
    return out;
}

/** How many tiles each import kept at its last path check or export (the engine's report's `original`), by area. */
const keptBy = new WeakMap();

/** Notes from report `r` of `area` how many of its tiles stayed the original tileset's own. */
export function rememberKept(area, r) {
    if (area && Number.isInteger(r?.original?.kept)) keptBy.set(area, r.original.kept);
}

/** `area`'s kept tiles as last counted, or null. */
export const keptOf = area => keptBy.get(area) ?? null;

/** The dialog's line on the last export (`last`: `hakBytes`, `seconds`), or '' before any. */
export function lastLine(last) {
    if (!last) return '';
    const parts = [];
    if (last.hakBytes > 0) parts.push(`hak ${size(last.hakBytes)}`);
    if (last.seconds > 0) parts.push(`took ${duration(last.seconds)}`);
    return parts.length ? `Last export: ${parts.join(', ')}.` : '';
}

/** The last export's record from its report `r` (an area's, or a canvas's with its pieces' reports) and the settings `s` it
 *  was made with; `seconds` measured here when the report has none. */
export function lastFrom(r, s, seconds) {
    const reports = r.pieces ? r.pieces.map(p => p.report ?? {}) : [r];
    const hakBytes = reports.reduce((n, x) => n + (x.ground?.hak_bytes ?? 0), 0);
    const engineSeconds = r.pieces ? 0 : (r.seconds ?? 0);
    return { hakBytes, seconds: engineSeconds || seconds, settings: { ...s } };
}
