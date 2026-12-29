// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// How the game draws ground where textures meet (ground.js): the tiles that mix textures as the export counts them, and the
// export report's lines on the ground and the other export settings.

import './importmap.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { mixedTiles, mapBytes, BAKED_BYTES, MAP_BYTES, MAP_BYTES_RGB } = await import('../js/ground.js');
const { groundLine, originalLines, settingsLine } = await import('../js/report.js');
const { Area } = await import('../js/area.js');

/** A flat 4 x 3 area with `paint` (texture, samples i0..i1, j0..j1) laid over its grass. */
function painted(...paint) {
    const a = Area.create('gg', 4, 'flat', 5, 3);
    for (const [id, i0, i1, j0, j1] of paint) {
        const m = a.materialIndex(id);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) a.materials[j * a.nx + i] = m;
    }
    return a;
}

test('a tile mixes textures where the smoothed paint shows a second one, as the export counts it', () => {
    assert.deepEqual(mixedTiles(painted()), { mixed: 0, many: 0, imported: 0, mapBytes: 0 });
    // Dirt across the border of tiles (1, 1) and (2, 1) (sample 32), well inside row 1: both mix, no other.
    assert.deepEqual(mixedTiles(painted(['dirt', 30, 34, 22, 26])), { mixed: 2, many: 0, imported: 0, mapBytes: 2 * MAP_BYTES_RGB });
    // Five textures in one tile's middle: more than one map's four.
    const five = painted(['dirt', 4, 5, 4, 12], ['sandFine', 7, 8, 4, 12], ['rock', 10, 11, 4, 12], ['snowFresh', 6, 9, 7, 8]);
    assert.deepEqual(mixedTiles(five), { mixed: 1, many: 1, imported: 0, mapBytes: MAP_BYTES + MAP_BYTES_RGB });
    // An imported area's ground stays baked, whatever else is on its tile.
    assert.deepEqual(mixedTiles(painted(['@import:bay1', 54, 60, 21, 27])), { mixed: 0, many: 0, imported: 1, mapBytes: 0 });
});

test("the report says which ground the export used, from newer engines' report", () => {
    assert.equal(groundLine(undefined), null, 'an older engine says nothing of it');
    const text = g => groundLine(g).textContent;
    assert.equal(
        text({ drawn: 'baked', blended_tiles: 0, baked_tiles: 144, hak_bytes: 72.35 * 1024 * 1024 }),
        'Ground where textures meet: baked, a picture a tile (144 tiles). Hak: 72.3 MB (Export settings).',
    );
    assert.equal(
        text({ drawn: 'blended', blended_tiles: 74, baked_tiles: 1, hak_bytes: 34.2 * 1024 * 1024 }),
        'Ground where textures meet: blended by the game as it draws (74 tiles); 1 tile still baked (imported ground or a decal). Hak: 34.2 MB (Export settings).',
    );
    assert.equal(
        groundLine({ drawn: 'blended' }, true).textContent,
        'Ground where textures meet: blended by the game as it draws (Export settings).',
    );
    assert.equal(
        text({ drawn: 'baked', blended_tiles: 0, baked_tiles: 144, hak_bytes: 72.35 * 1024 * 1024, smaller_download: true }),
        'Ground where textures meet: baked, a picture a tile (144 tiles); its pictures encoded for a smaller download. Hak: 72.3 MB (Export settings).',
    );
});

test('the report names the export settings other than the defaults, and the switches over them', () => {
    assert.equal(settingsLine(undefined), null, 'an older engine says nothing of them');
    const plain = {
        ground: 'baked',
        download: 'standard',
        edge: 'built',
        tiles: 'keep',
        picture: 512,
        deep_water: 'blocked',
        switches: [],
    };
    assert.equal(settingsLine(plain), null, 'the defaults: nothing more to say');
    assert.equal(
        settingsLine({ ...plain, edge: 'none', tiles: 'rebuild', picture: 1024 }).textContent,
        'Export settings: no scenery past the edge, every imported tile rebuilt, ground pictures 1024 px.',
    );
    assert.equal(settingsLine({ ...plain, deep_water: 'walkable' }).textContent, 'Export settings: deep water walkable.');
    assert.equal(settingsLine({ ...plain, deep_water: 'swim' }).textContent, 'Export settings: deep water walked at swim depth.');
    assert.equal(settingsLine({ ...plain, deep_water: 'dive' }).textContent, 'Export settings: deep water on a diving floor.');
    assert.equal(
        settingsLine({ ...plain, deep_water: 'swim', deep_water_surface: 24 }).textContent,
        'Export settings: deep water walked at swim depth (surface row 24).',
    );
    assert.equal(settingsLine({ ...plain, deep_water_surface: 17 }), null);
    assert.equal(
        settingsLine({ ...plain, deep_water: 'swim', deep_water_surface: 24, deep_water_short_surface: 25 }).textContent,
        "Export settings: deep water walked at swim depth (surface row 24, short swimmers' row 25).",
    );
    assert.equal(settingsLine({ ...plain, fall_sounds: false }).textContent, 'Export settings: waterfalls silent.');
    assert.equal(
        settingsLine({ ...plain, switches: ['LS_BAKE'] }).textContent,
        "Debugging switches set: LS_BAKE, over the area's choices.",
    );
    assert.ok(BAKED_BYTES > 10 * MAP_BYTES, 'a map is a tenth of a picture at most');
    // A map of three textures or fewer is 24-bit (the shader reads no channel past the tile's textures).
    assert.deepEqual([2, 3, 4, 5, 8].map(mapBytes), [MAP_BYTES_RGB, MAP_BYTES_RGB, MAP_BYTES, MAP_BYTES + MAP_BYTES_RGB, 2 * MAP_BYTES]);
});

test("the report says how many of an import's original tiles stay its tileset's own", () => {
    assert.deepEqual(originalLines(undefined), [], 'not an import, or an older engine: nothing');
    const text = (o, check) => originalLines(o, check).map(p => p.textContent);
    assert.deepEqual(text({ tileset: 'wsf10', kept: 137, rebuilt: 3, notes: [] }), [
        "Original tiles: 137 tiles stay wsf10's own (as before, nothing in the hak); 3 rebuilt where you changed them.",
    ]);
    assert.deepEqual(text({ tileset: 'ttr01', kept: 1, rebuilt: 63, notes: [] }, true), [
        "Original tiles: 1 tile would stay ttr01's own (as before, nothing in the hak); 63 rebuilt where you changed them.",
    ]);
    const why = 'every tile rebuilt: this import is from an older Landscaper (import the area again to keep its tiles)';
    assert.deepEqual(text({ tileset: '', kept: 0, rebuilt: 64, notes: [why] }), ['Original tiles: all 64 tiles rebuilt.', why]);
});
