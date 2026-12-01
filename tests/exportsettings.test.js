// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The export settings (exportsettings.js): read from an area, an older save's included, saved with it and a canvas, and what
// the Export dialog says each costs.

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
    assert.match(alone.ground, /^2 tiles here mix textures\. Baked: about 341 KB of pictures\. Blended: about 24 KB,/);
    assert.match(
        c.ground,
        /^2 tiles here mix textures\. Baked: about 3\.5 MB of pictures here and past the edge\. Blended: about 1\.4 MB,/,
    );
    assert.match(c.ground, /a tenth to a third fewer frames where textures meet \(measured on a GTX 1050 and an Intel Iris Plus/);
    // The pictures scale with their pixels.
    assert.match(c.picture, /^Pictures here: about 85 KB at 256 px, 341 KB at 512 px, 1\.3 MB at 1024 px\./);
    const at = px => S.parts(f, { ...BAKED, picture: px }).pictures;
    assert.equal(at(1024), 4 * at(512));
    assert.equal(at(512), 2 * BAKED_BYTES);
    // Blended: maps, no pictures, and nothing for a smaller download to shrink.
    const blended = { ...BAKED, ground: 'blended' };
    assert.deepEqual(S.parts(f, blended), { pictures: 0, maps: 2 * MAP_BYTES_RGB, edge: S.parts(f, blended).edge, rebuilt: 0 });
    assert.match(S.costs(f, blended).download, /nothing to make smaller/);
    assert.match(S.costs(f, BAKED).download, /about 7 to 10 % less .+ about 13 to 16 % longer/);
    // No mixed tile: both ways the same.
    assert.match(S.costs(S.factsOf(painted()), BAKED).ground, /^No tile here mixes textures/);
    // Imported ground rebuilt stays baked either way; kept, it is the original tileset's, nothing baked (a fresh import's
    // every tile until a path check counts them).
    const imp = S.factsOf(painted(['@import:bay1', 54, 60, 21, 27]));
    assert.match(S.costs(imp, { ...blended, tiles: 'rebuild' }).ground, /1 rebuilt tile with imported ground stays baked either way/);
    assert.doesNotMatch(S.costs(imp, blended).ground, /imported ground/);
    assert.equal(S.parts(imp, BAKED).pictures, 0);
    assert.match(S.costs(imp, BAKED).picture, /Nothing here is baked/);
    assert.equal(S.parts({ ...imp, kept: 0 }, BAKED).pictures, BAKED_BYTES, 'changed: rebuilt, so baked');
});

test('the edge costs its band and the objects on it; a cave has none', () => {
    const a = Area.create('ee', 4, 'flat', 5, 3);
    a.objects.push({ id: 1, model: 'tree', x: -10, y: 5 }, { id: 2, model: 'tree', x: 70, y: 15 }, { id: 3, model: 'tree', x: 5, y: 5 });
    const f = S.factsOf(a);
    assert.deepEqual([f.near, f.far, f.edgeArea], [1, 1, 140 * 50 + 4 * 50 * 50]);
    assert.equal(S.parts(f, BAKED).edge, f.edgeArea * S.EDGE_GROUND_BYTES_PER_M2 + S.EDGE_OBJECT_BYTES);
    assert.equal(S.parts(f, { ...BAKED, edge: 'none' }).edge, 0);
    assert.match(S.costs(f, BAKED).edge, /^Built: about .+ with 2 objects on the band \(1 within 25 m\)\. None:/);
    assert.match(S.costs(f, BAKED).edge, /about a quarter of the hak/);
    const cave = Area.create('cv', 4, 'flat', 5, 3);
    cave.kind = 'underground';
    cave.roof = 6;
    assert.equal(S.factsOf(cave).edgeArea, 0);
    assert.match(S.costs(S.factsOf(cave), BAKED).edge, /has no scenery past its edge/);
});

test("an import's untouched tiles: kept add nothing, rebuilt about Lake Dantuc's measure each", () => {
    const plain = S.factsOf(painted());
    assert.equal(plain.import, false);
    assert.equal(S.costs(plain, BAKED).tiles, null, 'only an import has the choice');
    const a = painted(['@import:bay1', 54, 60, 21, 27]);
    assert.equal(S.isImport(a), true);
    assert.match(
        S.costs(S.factsOf(a), BAKED).tiles,
        /Check paths counts the untouched tiles \(Lake Dantuc: 2\.3 MB kept, about 53 MB rebuilt\)/,
    );
    S.rememberKept(a, { original: { tileset: 'wsf10', kept: 10, rebuilt: 2 } });
    const f = S.factsOf(a, S.keptOf(a));
    assert.equal(f.kept, 10);
    // Rebuilt, a kept tile (one with imported ground) costs Lake Dantuc's measure, its picture included.
    const rebuild = S.parts(f, { ...BAKED, tiles: 'rebuild' }),
        keep = S.parts(f, BAKED);
    assert.equal(rebuild.pictures + rebuild.rebuilt - keep.pictures - keep.rebuilt, f.imported * S.REBUILT_TILE_BYTES);
    assert.match(S.costs(f, BAKED).tiles, /^10 untouched tiles: kept, nothing in the hak; rebuilt, about 3\.6 MB more/);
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
    assert.match(S.costs(f, s).edge, /^Original border: .+ about 12 KB.+ Rebuilt: about .+ MB, the 10 tiles along the edge .+ None:/);
    // Rebuilt: the band goes.
    S.saveSettings(a, { ...s, edge: 'build' });
    assert.equal(S.bandSent(a), a.band);
    // A shaped band goes either way, and the note says the border can't be kept.
    S.saveSettings(a, s);
    a.objects.push({ id: 9, model: 'tree', x: -5, y: 5 });
    assert.equal(S.bandSent(a), a.band);
    assert.match(S.costs(S.factsOf(a), s).edge, /^Built: .+the original border can't be kept/);
    // Not an import: no original border to keep.
    const plain = painted();
    plain.export = { edge: 'original' };
    assert.equal(S.settingsOf(plain).edge, 'build');
});

test('trees are placeables unless the area chose baked, and the note gives the measured cost', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(S.settingsOf(a).trees, 'placeables');
    a.export = { trees: 'baked' };
    assert.equal(S.settingsOf(a).trees, 'baked');
    assert.match(S.costs(S.factsOf(a), S.settingsOf(a)).trees, /over 4 m tall.*from 53 to 29 MB.*16% slower/);
});

test('deep water is closed unless the area chose walkable, and the note says what the module must do', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(S.settingsOf(a).deep_water, 'blocked');
    a.export = { deep_water: 'walkable' };
    assert.equal(S.settingsOf(a).deep_water, 'walkable');
    a.export = { deep_water: 'swim' };
    assert.equal(S.settingsOf(a).deep_water, 'swim');
    // The surface row: a whole number from 0 to 255, else deep water's own; the note names it.
    assert.equal(S.settingsOf(a).deep_water_surface, 17);
    assert.deepEqual([24, 0, 255, 256, -1, 2.5, '24'].map(S.surfaceRow), [24, 0, 255, 17, 17, 17, 17]);
    a.export = { deep_water: 'swim', deep_water_surface: 24 };
    assert.match(S.costs(S.factsOf(a), S.settingsOf(a)).deep_water, /surface row 24 .*set that row's Walk to 1/);
    assert.match(S.costs(S.factsOf(a), S.settingsOf(a)).deep_water, /0\.9 m under the surface.*surfacemat\.2da.*won't enter/);
});
