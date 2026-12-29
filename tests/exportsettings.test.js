// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The export settings (exportsettings.js): read from an area, an older save's included, saved with it and a canvas, and what
// the Export dialog says under each.

import './importmap.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const S = await import('../js/exportsettings.js');
const { BAKED_BYTES, MAP_BYTES_RGB } = await import('../js/ground.js');
const { Area } = await import('../js/area.js');
const { CanvasArea } = await import('../js/canvas.js');

/** The defaults with the ground baked: what the costs of pictures are measured against. */
const BAKED = Object.freeze({ ...S.DEFAULTS, ground: 'baked' });

/** A flat 4 x 3 area with `paint` (texture, samples i0..i1, j0..j1) laid over its grass. */
function painted(...paint) {
    const a = Area.create('gg', 4, 'flat', 5, 3);
    for (const [id, i0, i1, j0, j1] of paint) {
        const m = a.materialIndex(id);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) a.materials[j * a.nx + i] = m;
    }
    return a;
}

const roundTrip = a => Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));

test('an area that never chose exports with the defaults, and saves no settings', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.deepEqual(S.settingsOf(a), {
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
        ceiling_relief: 2,
        ceiling_textures: [],
    });
    assert.equal('export' in a.toJSON(), false);
    assert.equal('lastExport' in a.toJSON(), false);
});

test('the settings are saved with the area and read back', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    const s = {
        ground: 'blended',
        download: 'smaller',
        edge: 'none',
        tiles: 'rebuild',
        picture: 1024,
        trees: 'placeables',
        deep_water: 'walkable',
        deep_water_surface: 24,
        fall_sounds: false,
        ceiling: false,
        ceiling_relief: 0,
        ceiling_textures: ['rockCave', 'rockSlate'],
    };
    S.saveSettings(a, s);
    a.lastExport = { hakBytes: 1234, seconds: 9.5, settings: { ...s } };
    const back = roundTrip(a);
    assert.deepEqual(S.settingsOf(back), s);
    assert.deepEqual(back.lastExport, a.lastExport);
    // Only the values the dialog offers count; anything else is the default.
    back.export = {
        ground: 'shiny',
        download: true,
        edge: 0,
        tiles: 'all',
        picture: 700,
        trees: true,
        deep_water: 'deep',
        deep_water_surface: 256,
        fall_sounds: 'no',
        ceiling: 'no',
        ceiling_relief: '3',
        ceiling_textures: 'rockCave',
    };
    assert.deepEqual(S.settingsOf(back), S.DEFAULTS);
});

test('an area saved before the dialog keeps its ground and download from atmosphere, until it chooses again', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    a.atmosphere.ground = 'blended';
    a.atmosphere.download = 'smaller';
    const old = roundTrip(a);
    assert.equal(old.export, null);
    assert.deepEqual(S.settingsOf(old), { ...S.DEFAULTS, ground: 'blended', download: 'smaller' });
    // (the newer settings were never in atmosphere)
    old.atmosphere.edge = 'none';
    assert.equal(S.settingsOf(old).edge, 'build');
    // Choosing writes every setting and drops the old fields: the light and fog stay.
    S.saveSettings(old, { ...S.settingsOf(old), ground: 'baked' });
    assert.equal(old.atmosphere.ground, undefined);
    assert.equal(old.atmosphere.download, undefined);
    assert.ok(old.atmosphere.sun);
    assert.deepEqual(old.export, { ...S.DEFAULTS, ground: 'baked', download: 'smaller' });
});

test("a canvas's header carries its settings only once it has some", () => {
    const c = new CanvasArea('rivl', 6, 4);
    assert.equal('export' in c.header(), false, 'a canvas saved before the dialog reads the same to publish');
    S.saveSettings(c, { ...S.DEFAULTS, edge: 'none' });
    assert.equal(c.header().export.edge, 'none');
});

test("the ground's and the picture size's costs follow the tiles that mix textures", () => {
    const a = painted(['dirt', 30, 34, 22, 26]);
    const f = S.factsOf(a);
    assert.deepEqual([f.tiles, f.mixed, f.many, f.imported], [12, 2, 0, 0]);
    const c = S.costs(f, BAKED);
    // Without the edge: the tiles' pictures and maps alone; with it, its ground pictures too, which blending shrinks as well.
    const alone = S.costs(f, { ...BAKED, edge: 'none' });
    assert.equal(alone.ground, 'About 341 KB here (blended: 24 KB). Fastest to draw.');
    assert.equal(c.ground, 'About 3.5 MB here (blended: 1.4 MB). Fastest to draw.');
    assert.equal(S.costs(f, { ...BAKED, ground: 'blended' }).ground, 'About 1.4 MB here (baked: 3.5 MB). Sharper, faster export.');
    // The pictures scale with their pixels.
    assert.equal(c.picture, 'About 341 KB of pictures here.');
    assert.equal(S.costs(f, { ...BAKED, picture: 256 }).picture, 'About 85 KB of pictures here; softer up close.');
    assert.equal(S.costs(f, { ...BAKED, picture: 1024 }).picture, 'About 1.3 MB of pictures here; sharper, slower export.');
    const at = px => S.parts(f, { ...BAKED, picture: px }).pictures;
    assert.equal(at(1024), 4 * at(512));
    assert.equal(at(512), 2 * BAKED_BYTES);
    // Blended: maps, no pictures, and nothing for a smaller download to shrink.
    const blended = { ...BAKED, ground: 'blended' };
    assert.deepEqual(S.parts(f, blended), { pictures: 0, maps: 2 * MAP_BYTES_RGB, edge: S.parts(f, blended).edge, rebuilt: 0 });
    assert.equal(S.costs(f, blended).download, null, 'nothing baked: hidden');
    assert.equal(S.costs(f, blended).picture, null);
    assert.equal(S.costs(f, BAKED).download, 'The baked ground pictures go as drawn, sharpest up close.');
    assert.equal(S.costs(f, { ...BAKED, download: 'smaller' }).download, 'Players download 7 to 10 % less; the export takes longer.');
    // No mixed tile: both ways the same, so hidden.
    assert.equal(S.costs(S.factsOf(painted()), BAKED).ground, null);
    // Imported ground rebuilt stays baked either way; kept, it is the original tileset's, nothing baked (a fresh import's
    // every tile until a path check counts them).
    const imp = S.factsOf(painted(['@import:bay1', 54, 60, 21, 27]));
    assert.equal(S.parts(imp, BAKED).pictures, 0);
    assert.equal(S.costs(imp, { ...BAKED, edge: 'none' }).picture, null);
    assert.equal(S.parts({ ...imp, kept: 0 }, BAKED).pictures, BAKED_BYTES, 'changed: rebuilt, so baked');
});

test("the edge costs its band and the objects on it, a cave's too; an area without one has none", () => {
    const a = Area.create('ee', 4, 'flat', 5, 3);
    a.objects.push({ id: 1, model: 'tree', x: -10, y: 5 }, { id: 2, model: 'tree', x: 70, y: 15 }, { id: 3, model: 'tree', x: 5, y: 5 });
    const f = S.factsOf(a);
    assert.deepEqual([f.near, f.far, f.edgeArea], [1, 1, 140 * 50 + 4 * 50 * 50]);
    assert.equal(S.parts(f, BAKED).edge, f.edgeArea * S.EDGE_GROUND_BYTES_PER_M2 + S.EDGE_OBJECT_BYTES);
    assert.equal(S.parts(f, { ...BAKED, edge: 'none' }).edge, 0);
    assert.match(S.costs(f, BAKED).edge, /^About [\d.]+ MB, 2 objects on the band\.$/);
    assert.equal(S.costs(f, { ...BAKED, edge: 'none' }).edge, 'Only fog past the edge.');
    assert.equal(S.costs({ ...f, canvas: true }, { ...BAKED, edge: 'none' }).edge, 'Only fog past the edge and past each cut.');
    assert.match(S.costs({ ...f, near: 0, far: 0 }, BAKED).edge, /^About [\d.]+ MB of ground past the edge\.$/);
    const cave = Area.create('cv', 4, 'flat', 5, 3);
    cave.kind = 'underground';
    cave.roof = 6;
    assert.equal(S.factsOf(cave).edgeArea, 140 * 50 + 4 * 50 * 50, 'a cave carries its floor on past its open edges');
    assert.match(S.costs(S.factsOf(cave), BAKED).edge, /^About /);
    cave.band = null;
    assert.equal(S.factsOf(cave).edgeArea, 0);
    assert.equal(S.costs(S.factsOf(cave), BAKED).edge, null, 'none: hidden');
});

test("an import's untouched tiles: kept add nothing, rebuilt about Lake Dantuc's measure each", () => {
    const plain = S.factsOf(painted());
    assert.equal(plain.import, false);
    assert.equal(S.costs(plain, BAKED).tiles, null, 'only an import has the choice');
    const a = painted(['@import:bay1', 54, 60, 21, 27]);
    assert.equal(S.isImport(a), true);
    assert.equal(S.costs(S.factsOf(a), BAKED).tiles, 'Untouched tiles add nothing; Check paths counts them.');
    assert.equal(S.costs(S.factsOf(a), { ...BAKED, tiles: 'rebuild' }).tiles, 'About 373 KB more each untouched tile; longer export.');
    S.rememberKept(a, { original: { tileset: 'wsf10', kept: 10, rebuilt: 2 } });
    const f = S.factsOf(a, S.keptOf(a));
    assert.equal(f.kept, 10);
    // Rebuilt, a kept tile (one with imported ground) costs Lake Dantuc's measure, its picture included.
    const rebuild = S.parts(f, { ...BAKED, tiles: 'rebuild' }),
        keep = S.parts(f, BAKED);
    assert.equal(rebuild.pictures + rebuild.rebuilt - keep.pictures - keep.rebuilt, f.imported * S.REBUILT_TILE_BYTES);
    assert.equal(S.costs(f, BAKED).tiles, "10 untouched tiles stay the original's, nothing in the hak.");
    assert.equal(S.costs(f, { ...BAKED, tiles: 'rebuild' }).tiles, 'About 3.6 MB more for 10 untouched tiles; longer export.');
    assert.equal(S.costs({ ...f, kept: 0 }, BAKED).tiles, null, 'none untouched: hidden');
});

test("the whole hak's estimate starts from the last export's, and the last export's line", () => {
    const f = S.factsOf(painted(['dirt', 30, 34, 22, 26]));
    assert.equal(S.costs(f, BAKED).hak, null, 'no export yet: nothing to start from');
    const last = { hakBytes: 10_000_000, seconds: 75, settings: { ...BAKED } };
    assert.equal(S.costs(f, BAKED, last).hak, 10_000_000);
    const blended = S.costs(f, { ...BAKED, ground: 'blended' }, last).hak;
    const edge = f.edgeArea * (S.EDGE_GROUND_BYTES_PER_M2 - S.EDGE_BLENDED_BYTES_PER_M2);
    assert.equal(blended, 10_000_000 - 2 * BAKED_BYTES + 2 * MAP_BYTES_RGB - edge);
    assert.equal(S.lastLine(null), '');
    assert.equal(S.lastLine(last), 'Last export: hak 9.5 MB, took 1 min 15 s.');
    // From a report: the engine's time, else the one measured here; a canvas's pieces summed.
    assert.deepEqual(S.lastFrom({ ground: { hak_bytes: 500 }, seconds: 12.3 }, BAKED, 20), {
        hakBytes: 500,
        seconds: 12.3,
        settings: BAKED,
    });
    const canvas = { pieces: [{ report: { ground: { hak_bytes: 100 } } }, { report: { ground: { hak_bytes: 50 } } }, {}] };
    assert.deepEqual(S.lastFrom(canvas, BAKED, 31), { hakBytes: 150, seconds: 31, settings: BAKED });
    assert.equal(S.size(2048), '2 KB');
    assert.equal(S.duration(42.4), '42 s');
    assert.equal(S.duration(180), '3 min');
});

test('an import keeps its original border unless its edge scenery is rebuilt, which sends its band and rebuilds its edge tiles', () => {
    const a = painted(['@import:bay1', 0, 64, 0, 48]);
    assert.ok(a.band, 'a surface area has a band');
    assert.equal(S.settingsOf(a).edge, 'original', "an import's default");
    assert.equal(S.bandSent(a), null, 'its band as it came stays out');
    const f = S.factsOf(a);
    assert.equal(f.bandLeft, true);
    assert.equal(f.edgeTiles, 4 + 4 + 3 + 3 - 4);
    const s = S.settingsOf(a);
    assert.equal(S.parts(f, s).edge, S.BORDER_BYTES, 'the original edge table alone');
    assert.equal(S.parts(f, { ...s, edge: 'none' }).edge, 0);
    const rebuilt = S.parts(f, { ...s, edge: 'build' }).edge;
    assert.equal(rebuilt, f.edgeArea * S.EDGE_BLENDED_BYTES_PER_M2 + f.edgeTiles * S.REBUILT_TILE_BYTES, 'its band and its edge tiles');
    assert.equal(S.costs(f, s).edge, "About 12 KB: the original tileset's own border.");
    assert.match(S.costs(f, { ...s, edge: 'build' }).edge, /^About [\d.]+ MB; rebuilds the 10 tiles along the edge\.$/);
    // Rebuilt: the band goes.
    S.saveSettings(a, { ...s, edge: 'build' });
    assert.equal(S.bandSent(a), a.band);
    // A shaped band goes either way, and the note says the border can't be kept.
    S.saveSettings(a, s);
    a.objects.push({ id: 9, model: 'tree', x: -5, y: 5 });
    assert.equal(S.bandSent(a), a.band);
    assert.match(S.costs(S.factsOf(a), s).edge, /^The band was reshaped, so it is built: about .+\.$/);
    // Not an import: no original border to keep.
    const plain = painted();
    plain.export = { edge: 'original' };
    assert.equal(S.settingsOf(plain).edge, 'build');
});

test('trees are placeables unless the area chose baked; the choice shows once something stands in the area', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(S.settingsOf(a).trees, 'placeables');
    assert.equal(S.costs(S.factsOf(a), S.settingsOf(a)).trees, null, 'nothing standing: hidden');
    a.objects.push({ id: 1, model: 'tree', x: 5, y: 5 });
    assert.equal(S.costs(S.factsOf(a), S.settingsOf(a)).trees, 'Smaller hak; the densest forests draw a little slower.');
    a.export = { trees: 'baked' };
    assert.equal(S.settingsOf(a).trees, 'baked');
    assert.equal(S.costs(S.factsOf(a), S.settingsOf(a)).trees, 'Trees baked into every tile they stand over: a bigger hak.');
});

test("the project's row for walked deep water is offered where the area's deep water was closed, an open one's kept", () => {
    const a = Area.create('aa', 3, 'flat', 5);
    a.export = { deep_water: 'blocked', deep_water_surface: 17 };
    S.setProjectSurface(24);
    try {
        assert.equal(S.settingsOf(a).deep_water_surface, 24);
        assert.equal(S.settingsOf({}).deep_water_surface, 24);
        a.export = { deep_water: 'swim', deep_water_surface: 17 };
        assert.equal(S.settingsOf(a).deep_water_surface, 17);
        a.export = { deep_water: 'swim' };
        assert.equal(S.settingsOf(a).deep_water_surface, 24);
        assert.deepEqual([30, 256, null].map(S.surfaceRow), [30, 24, 24]);
        S.setProjectSurface('24');
        assert.equal(S.surfaceRow(), 17);
    } finally {
        S.setProjectSurface(null);
    }
    assert.equal(S.settingsOf(a).deep_water_surface, 17);
});

test('deep water is closed unless the area chose walkable, and the note says what the module must do', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(S.settingsOf(a).deep_water, 'blocked');
    a.export = { deep_water: 'walkable' };
    assert.equal(S.settingsOf(a).deep_water, 'walkable');
    a.export = { deep_water: 'swim' };
    assert.equal(S.settingsOf(a).deep_water, 'swim');
    a.export = { deep_water: 'dive' };
    assert.equal(S.settingsOf(a).deep_water, 'dive');
    // The surface row: a whole number from 0 to 255, else deep water's own; the note names it.
    assert.equal(S.settingsOf(a).deep_water_surface, 17);
    assert.deepEqual([24, 0, 255, 256, -1, 2.5, '24'].map(S.surfaceRow), [24, 0, 255, 17, 17, 17, 17]);
    a.export = { deep_water: 'swim', deep_water_surface: 24 };
    // No water deeper than wading: hidden.
    assert.equal(S.factsOf(a).deep, false);
    assert.equal(S.costs(S.factsOf(a), S.settingsOf(a)).deep_water, null);
    assert.equal(S.costs(S.factsOf(a), S.settingsOf(a)).deep_water_module, null);
    a.waterLevel[0] = a.heights[0] + 2;
    const f = S.factsOf(a);
    assert.equal(f.deep, true);
    const c = S.costs(f, S.settingsOf(a));
    assert.equal(c.deep_water, 'Creatures swim 0.9 m under the surface, or on the bed.');
    assert.equal(c.deep_water_module, 'The module must set Walk = 1 on surfacemat.2da row 24.');
    assert.equal(S.costs(f, { ...S.DEFAULTS, deep_water: 'walkable' }).deep_water, 'Creatures walk the lake bed.');
    assert.match(S.costs(f, { ...S.DEFAULTS, deep_water: 'dive' }).deep_water, /smooth floor/);
    const closed = S.costs(f, S.DEFAULTS);
    assert.equal(closed.deep_water, 'Creatures stay out of water deeper than they wade.');
    assert.equal(closed.deep_water_module, null, 'closed: nothing for the module to do');
});

test("deep water walked on a row the game doesn't walk is the depth Walkability shows red; else none", () => {
    const walked = new Set([1, 3, 6, 24]);
    const s = v => ({ ...S.DEFAULTS, ...v });
    assert.equal(S.unwalkedDepth(s({ deep_water: 'swim', deep_water_surface: 17 }), walked), 0.9 - 0.1, 'swum: from swim depth');
    assert.equal(S.unwalkedDepth(s({ deep_water: 'dive', deep_water_surface: 17 }), walked), 0.9 - 0.1, 'dived in: from swim depth');
    assert.equal(S.unwalkedDepth(s({ deep_water: 'walkable', deep_water_surface: 17 }), walked), 0.5, 'walked: past wading');
    assert.equal(S.unwalkedDepth(s({ deep_water: 'swim', deep_water_surface: 24 }), walked), null, 'a row the game walks');
    assert.equal(S.unwalkedDepth(s({ deep_water: 'blocked' }), walked), null, 'closed: kept out on purpose');
    assert.equal(S.unwalkedDepth(s({ deep_water: 'swim', deep_water_surface: 17 }), null), null, 'the rows not known');
});

test("the path check's Use row sets walked deep water's surface row as one undo step, and the dialog's own choice is none", async () => {
    const { applyCommand } = await import('../js/commands.js');
    const a = Area.create('uw', 4, 'flat', 5);
    S.saveSettings(a, { ...S.settingsOf(a), deep_water: 'swim', deep_water_surface: 17 });
    a.settle(null);
    applyCommand(a, { type: 'stroke', tool: 'raise', radius: 4, strength: 0.6, points: [[10, 10]] });
    applyCommand(a, { type: 'set', changes: [{ path: ['export'], value: { ...S.settingsOf(a), deep_water_surface: 24 } }] });
    assert.equal(S.settingsOf(a).deep_water_surface, 24);
    a.undo();
    assert.equal(S.settingsOf(a).deep_water_surface, 17, 'undo takes the row back');
    assert.equal(S.settingsOf(a).deep_water, 'swim');
    a.undo();
    assert.equal(S.settingsOf(a).deep_water_surface, 17, "the stroke's undo leaves the dialog's choice");
    a.redo();
    a.redo();
    assert.equal(S.settingsOf(a).deep_water_surface, 24);
});

test("the short swimmers' row is the area's when set, else the project's, else none; an area without one saves as before", () => {
    const a = Area.create('sw', 3, 'flat', 5);
    a.export = { deep_water: 'swim', deep_water_surface: 24 };
    assert.equal('deep_water_short_surface' in S.settingsOf(a), false);
    S.saveSettings(a, S.settingsOf(a));
    assert.equal('deep_water_short_surface' in a.export || 'short_swim_depths' in a.export, false, 'nothing new saved');
    a.export = { deep_water: 'swim', deep_water_surface: 24, deep_water_short_surface: 25 };
    assert.equal(S.settingsOf(a).deep_water_short_surface, 25);
    for (const bad of [256, -1, 2.5, '25', null]) {
        a.export = { deep_water: 'swim', deep_water_short_surface: bad };
        assert.equal('deep_water_short_surface' in S.settingsOf(a), false, String(bad));
    }
    // Its depths are kept when the area has them, so saving from the dialog doesn't lose them.
    a.export = { deep_water: 'swim', deep_water_short_surface: 25, short_swim_depths: [0.5, 1.5] };
    assert.deepEqual(S.settingsOf(a).short_swim_depths, [0.5, 1.5]);
    a.export = { deep_water: 'swim', deep_water_short_surface: 25, short_swim_depths: [1.5, 0.5] };
    assert.equal('short_swim_depths' in S.settingsOf(a), false);
    S.setProjectShortSurface(25);
    try {
        assert.equal(S.settingsOf({}).deep_water_short_surface, 25);
        assert.equal(S.settingsOf({ export: { deep_water_short_surface: 30 } }).deep_water_short_surface, 30);
    } finally {
        S.setProjectShortSurface(null);
    }
    assert.equal('deep_water_short_surface' in S.settingsOf({}), false);
    // The note names both rows the module must walk.
    a.export = { deep_water: 'swim', deep_water_surface: 24, deep_water_short_surface: 25 };
    a.waterLevel[0] = a.heights[0] + 2;
    assert.equal(
        S.costs(S.factsOf(a), S.settingsOf(a)).deep_water_module,
        "The module must set Walk = 1 on surfacemat.2da rows 24 and 25 (short swimmers').",
    );
});

test("with a short swimmers' row, Walkability shows red from its band's top, or from the deep row's depth", () => {
    const s = v => ({ ...S.DEFAULTS, deep_water: 'swim', ...v });
    assert.equal(S.unwalkedDepth(s({ deep_water_surface: 24, deep_water_short_surface: 25 }), new Set([6, 24])), 0.6, 'the band unwalked');
    assert.equal(
        S.unwalkedDepth(s({ deep_water_surface: 24, deep_water_short_surface: 25 }), new Set([6, 25])),
        1.2,
        'the deep row unwalked',
    );
    assert.equal(S.unwalkedDepth(s({ deep_water_surface: 24, deep_water_short_surface: 25 }), new Set([6, 24, 25])), null, 'both walked');
    assert.equal(
        S.unwalkedDepth(s({ deep_water_surface: 24, deep_water_short_surface: 25, short_swim_depths: [0.5, 1.5] }), new Set([6, 24])),
        0.5,
        "the area's depths",
    );
});

test("a cave's ceiling note says its relief and textures, and shows only for a cave with a roof", () => {
    const f = {
        cave: true,
        edgeArea: 0,
        deep: false,
        falls: false,
        inside: 0,
        mixed: 0,
        imported: 0,
        import: false,
        tiles: 9,
        mapBytes: 0,
    };
    const s = { ...S.DEFAULTS };
    assert.match(S.costs(f, s).ceiling, /up to 2 m deep, in the walls' rock and rocks like it/);
    assert.match(S.costs(f, { ...s, ceiling_relief: 0, ceiling_textures: ['rockCave'] }).ceiling, /^Flat under the roof, in rockCave/);
    assert.match(S.costs(f, { ...s, ceiling: false }).ceiling, /^None/);
    assert.equal(S.costs({ ...f, cave: false }, s).ceiling, null);
});
