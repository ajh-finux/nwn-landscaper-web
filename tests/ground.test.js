// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// How the game draws ground where textures meet (ground.js, atmosphere.ground): the tiles that mix textures as the export
// counts them, what the Sky & fog panel's Ground box says each way costs, and the export report's line.

import './importmap.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { mixedTiles, groundNote, blended, smallerDownload, downloadNote, BAKED_BYTES, MAP_BYTES } = await import('../js/ground.js');
const { groundLine, originalLines } = await import('../js/report.js');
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

test('baked unless the area says blended, and the choice survives saving', () => {
    const a = Area.create('aa', 3, 'flat', 5);
    assert.equal(a.atmosphere.ground, undefined);
    assert.equal(blended(a), false);
    a.atmosphere.ground = 'blended';
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(back.atmosphere.ground, 'blended');
    assert.equal(blended(back), true);
});

test('a tile mixes textures where the smoothed paint shows a second one, as the export counts it', () => {
    assert.deepEqual(mixedTiles(painted()), { mixed: 0, many: 0, imported: 0 });
    // Dirt across the border of tiles (1, 1) and (2, 1) (sample 32), well inside row 1: both mix, no other.
    assert.deepEqual(mixedTiles(painted(['dirt', 30, 34, 22, 26])), { mixed: 2, many: 0, imported: 0 });
    // Five textures in one tile's middle: more than one map's four.
    const five = painted(['dirt', 4, 5, 4, 12], ['sandFine', 7, 8, 4, 12], ['rock', 10, 11, 4, 12], ['snowFresh', 6, 9, 7, 8]);
    assert.deepEqual(mixedTiles(five), { mixed: 1, many: 1, imported: 0 });
    // An imported area's ground stays baked, whatever else is on its tile.
    assert.deepEqual(mixedTiles(painted(['@import:bay1', 54, 60, 21, 27])), { mixed: 0, many: 0, imported: 1 });
});

test("the Ground box gives each way's cost for the area", () => {
    assert.match(groundNote(painted()), /No tile here mixes textures/);
    const note = groundNote(painted(['dirt', 30, 34, 22, 26]));
    assert.match(note, /^2 tiles mix textures here\. Baked: a picture each, about 341 KB of the hak\./);
    assert.match(note, /Blended: about 32 KB,/);
    assert.match(
        note,
        /slower to draw where textures meet \(on a GTX 1050 or a laptop's Intel Iris Plus, about a tenth to a third fewer frames there\)/,
    );
    assert.ok(BAKED_BYTES > 10 * MAP_BYTES, 'a map is a tenth of a picture at most');
    assert.match(groundNote(painted(['@import:bay1', 54, 60, 21, 27])), /1 tile with an imported area's ground stays baked/);
});

test("the report says which ground the export used, from newer engines' report", () => {
    assert.equal(groundLine(undefined), null, 'an older engine says nothing of it');
    const text = g => groundLine(g).textContent;
    assert.equal(
        text({ drawn: 'baked', blended_tiles: 0, baked_tiles: 144, hak_bytes: 72.35 * 1024 * 1024 }),
        'Ground where textures meet: baked, a picture a tile (144 tiles). Hak: 72.3 MB (Sky & fog, Ground).',
    );
    assert.equal(
        text({ drawn: 'blended', blended_tiles: 74, baked_tiles: 1, hak_bytes: 34.2 * 1024 * 1024 }),
        'Ground where textures meet: blended by the game as it draws (74 tiles); 1 tile still baked (imported ground or a decal). Hak: 34.2 MB (Sky & fog, Ground).',
    );
    assert.equal(
        groundLine({ drawn: 'blended' }, true).textContent,
        'Ground where textures meet: blended by the game as it draws (Sky & fog, Ground).',
    );
    assert.equal(
        text({ drawn: 'baked', blended_tiles: 0, baked_tiles: 144, hak_bytes: 72.35 * 1024 * 1024, smaller_download: true }),
        'Ground where textures meet: baked, a picture a tile (144 tiles); its pictures encoded for a smaller download. Hak: 72.3 MB (Sky & fog, Ground and Download).',
    );
});

test('the download is the usual one unless the area asks for a smaller one, and the choice survives saving', () => {
    const a = Area.create('dd', 3, 'flat', 5);
    assert.equal(smallerDownload(a), false);
    assert.match(downloadNote(a), /^Players download about a tenth less of the hak .+; the hak stays the same size\./);
    assert.match(downloadNote(a), /The export takes about a sixth longer, and the ground is a little softer up close\.$/);
    a.atmosphere.download = 'smaller';
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.equal(back.atmosphere.download, 'smaller');
    assert.equal(smallerDownload(back), true);
    back.atmosphere.ground = 'blended';
    assert.match(downloadNote(back), /little to save/);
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
