// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The area's export settings (the engine's export_settings.rs): what the export builds, apart from how the area looks. Saved
// with the area as `export`; an area saved before them kept its ground and download in `atmosphere`, which still count. And
// what each costs in the open area, as the Export dialog says it: estimates from what the editor knows, the measured numbers
// they rest on named.

import { mixedTiles, BAKED_BYTES } from './ground.js';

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
    return {
        ground: pick('ground', ['baked', 'blended'], true),
        download: pick('download', ['standard', 'smaller'], true),
        edge: edge ?? (imported ? IMPORT_EDGE : DEFAULTS.edge),
        tiles: pick('tiles', ['keep', 'rebuild'], false),
        picture: PICTURES.includes(e.picture) ? e.picture : DEFAULTS.picture,
        trees: pick('trees', ['baked', 'placeables'], false),
        deep_water: pick('deep_water', ['blocked', 'walkable', 'swim'], false),
        deep_water_surface: surfaceRow(e.deep_water_surface),
    };
}

/** A surfacemat.2da row walked deep water may take: a whole number from 0 to 255, else deep water's own (17). */
export const surfaceRow = v => (Number.isInteger(v) && v >= 0 && v <= 255 ? v : DEFAULTS.deep_water_surface);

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
        far = 0;
    for (const o of area.objects) {
        const out = Math.max(-o.x, o.x - area.sizeX, -o.y, o.y - area.sizeY);
        if (out > NEAR) far++;
        else if (out > 0) near++;
    }
    return {
        tiles: area.tiles * area.tilesY,
        mixed,
        many,
        imported,
        mapBytes,
        near,
        far,
        // (a canvas's pieces each have a band: past its outer edge and past the cuts between them; its 10 m tiles)
        edgeArea: area.enclosed()
            ? 0
            : !area.canvas && !area.band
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
 * What each setting costs for an area of facts `f` with settings `s`, in words: `ground`, `download`, `edge`, `tiles` (null
 * when it isn't an import) and `picture`; and `hak`, the whole hak's estimate when `last` (the last export: `hakBytes` with
 * the `settings` it was made with) gives a size to start from.
 */
export function costs(f, s, last = null) {
    const p = parts(f, s);
    const out = {};
    // Ground where textures meet.
    const baking = bakedImported(f, s);
    const keptBaked = baking
        ? ` ${plural(baking, 'rebuilt tile')} with imported ground stay${baking === 1 ? 's' : ''} baked either way.`
        : '';
    if (f.mixed === 0) out.ground = `No tile here mixes textures, so both ways export the same.${keptBaked}`;
    else {
        const baked = parts(f, { ...s, ground: 'baked' }),
            blend = parts(f, { ...s, ground: 'blended' });
        // (the edge's ground pictures too, when it is built: blended, they shrink as well)
        const edged = s.edge === 'build' && f.edgeArea > 0;
        const where = edged ? ' here and past the edge' : '';
        out.ground =
            `${plural(f.mixed, 'tile')} here mix${f.mixed === 1 ? 'es' : ''} textures. Baked: about ` +
            `${size(baked.pictures + (edged ? baked.edge : 0))} of pictures${where}. Blended: about ` +
            `${size(blend.pictures + blend.maps + (edged ? blend.edge : 0))}, a faster export, sharper up close, and about a tenth to a ` +
            "third fewer frames where textures meet (measured on a GTX 1050 and an Intel Iris Plus; the grassland showcase's hak went " +
            `from 52.6 to 26.6 MB).${keptBaked}`;
    }
    // Smaller download.
    out.download =
        // (baked ground past the edge is pictures too: a kept import's only ones)
        p.pictures === 0 && (s.ground === 'blended' || p.edge === 0)
            ? 'Nothing here is baked into a picture, so there is nothing to make smaller.'
            : `Players download about 7 to 10 % less of the hak; the hak stays the same size. The export takes about 13 to 16 % longer, ` +
              'and the ground is a little softer up close (measured on the grassland and canyon showcases).';
    // Scenery past the edge.
    if (f.bandLeft) {
        const rebuilt = parts(f, { ...s, edge: 'build' }).edge;
        out.edge =
            `Original border: the game draws the original tileset's own hills and trees past the edge, as in the original area, for ` +
            `about ${size(BORDER_BYTES)}; the tiles along the edge stay the original's. Rebuilt: about ${size(rebuilt)}, the ` +
            `${plural(Math.min(f.edgeTiles, untouched(f)), 'tile')} along the edge rebuilt to draw the Landscaper's scenery past them ` +
            '(Lake Dantuc: 25.9 MB against 2.0 MB). None: nothing past the edge but the fog colour. A tile along the edge you change ' +
            "gets the Landscaper's scenery past it either way.";
    } else if (!f.edgeArea) out.edge = 'A cave or an interior has no scenery past its edge, so both ways export the same.';
    else {
        const edge = parts(f, { ...s, edge: 'build' }).edge;
        const objects = f.near + f.far ? ` with ${plural(f.near + f.far, 'object')} on the band (${f.near} within 25 m)` : '';
        out.edge =
            `Built: about ${size(edge)} of the hak${objects}. None: the game shows nothing past the edge but the fog colour. ` +
            `In the forest showcase it is about a quarter of the hak.${f.canvas ? ' None also leaves out the neighbouring pieces past each cut.' : ''}` +
            (f.import ? " The band was shaped, so the original border can't be kept: the tiles along the edge draw it." : '');
    }
    // Imported tiles.
    if (!f.import) out.tiles = null;
    else {
        const many = f.kept == null ? null : f.kept;
        out.tiles =
            many == null
                ? 'Untouched tiles add nothing to the hak; rebuilt, each adds about ' +
                  `${size(REBUILT_TILE_BYTES)}. Check paths counts the untouched tiles (Lake Dantuc: 2.3 MB kept, about 53 MB rebuilt).`
                : many === 0
                  ? 'No tile is untouched, so both ways export the same.'
                  : `${plural(many, 'untouched tile')}: kept, nothing in the hak; rebuilt, about ${size(many * REBUILT_TILE_BYTES)} more and a longer export ` +
                    '(Lake Dantuc: 2.3 MB kept, about 53 MB rebuilt).';
    }
    // Ground picture size.
    const at = px => parts(f, { ...s, picture: px }).pictures;
    out.picture =
        at(512) === 0
            ? 'Nothing here is baked into a picture, so the size changes nothing.'
            : `Pictures here: about ${size(at(256))} at 256 px, ${size(at(512))} at 512 px, ${size(at(1024))} at 1024 px. ` +
              '256 is softer up close; 1024 is sharper. On the grassland showcase the export took about two thirds as long at 256 px ' +
              'and about twice as long at 1024 px.';
    // Trees as placeables (the engine's rule: an object over 4 m tall inside the area; measured 2026-11-30 on the showcases).
    out.trees =
        'On: each tree (an object over 4 m tall) is a placeable the game draws from its own model, about 2.4 KB of module, ' +
        'instead of a copy in every tile it stands over. Its shadow, footprint and shade under other crowns stay. With blended ground the ' +
        "vale showcase's hak went from 53 to 29 MB and the forest's from 268 to 188 MB. Unlike a baked crown, a placeable tree isn't cut " +
        'away between the camera and the player. On a GTX 1050 the vale and grassland drew as fast as baked, the dense forest about ' +
        '16% slower (80 to 67 frames a second). Trees past the edge stay baked.';
    // Deep water: walked for a module's swimming scripts, its surface kept (surfacemat.2da row 17).
    // (swim depth: the engine's heightmap::SWIM_DEPTH)
    out.deep_water =
        'Walkable and swim depth keep the deep-water surface, so swimming scripts can tell it, but the walkmesh, path nodes and path ' +
        'check treat it as ground. Walkable: creatures walk the bed, however deep. Swim depth: the walkmesh lies 0.9 m under the ' +
        "surface, or on the bed where that is higher, so a swim animation keeps the swimmer's head out. Its faces take surface row " +
        `${surfaceRow(s.deep_water_surface)} (17 is deep water; a module that uses 17 for chasms or lava gives it a row of its own); ` +
        'at swim depth only where it is 0.8 m or more under, the slope up to the shore wading. ' +
        `The module must set that row's Walk to 1 in its own surfacemat.2da; otherwise creatures won't enter it though the path nodes ` +
        'say they can.';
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
