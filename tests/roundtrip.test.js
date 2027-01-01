// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area back from the toolset (roundtrip.js): its note survives a save, shows until put away, and Keep mine puts the editor's
// side of a clash back, once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './importmap.js';

const { canvasNotes, keepMine, noteToShow, noteSummary, clashText, pieceSummary } = await import('../js/roundtrip.js');
const { Area } = await import('../js/area.js');
const { CanvasArea } = await import('../js/canvas.js');

const note = () => ({
    from: 'mine.mod:glade1',
    changes: ['area setting tag changed in the toolset', 'placeable T1 was moved in the toolset'],
    clashes: [
        { what: 'area setting tag', kind: 'settings', key: 'tag', editor: 'Mine', toolset: 'Theirs' },
        { what: 'placeable T1 was moved in the toolset', kind: 'thing', id: 1, editor: { id: 1, kind: 'placeable', x: 11, y: 10 } },
        { what: 'placeable T2 was changed in the toolset: it is the toolset’s now', kind: 'thing', id: 2, editor: { id: 2, x: 20, y: 20 } },
    ],
    released: [2],
    toolsetObjects: 3,
});

test('the note is kept through a save and read back', () => {
    const a = new Area('glade', 3, new Float32Array(25 * 25));
    assert.equal(noteToShow(a), false);
    a.roundTrip = note();
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(back.roundTrip, note());
    assert.equal(noteToShow(back), true);
    back.roundTrip.seen = true;
    assert.equal(noteToShow(back), false, 'put away');
    // (an area that never came back has no key at all)
    assert.equal('roundTrip' in new Area('plain', 3, new Float32Array(25 * 25)).toJSON(), false);
});

test('keep mine puts the editor’s value or thing back, once', () => {
    const a = { settings: { tag: 'Theirs', pvp: 0 }, things: [{ id: 1, kind: 'placeable', x: 15, y: 10 }], roundTrip: note() };
    assert.equal(keepMine(a, 0), true);
    assert.equal(a.settings.tag, 'Mine');
    assert.equal(a.settings.pvp, 0);
    assert.equal(keepMine(a, 1), true);
    assert.deepEqual(a.things, [{ id: 1, kind: 'placeable', x: 11, y: 10 }]);
    // A thing handed to the toolset comes back as the editor's: no longer handed over.
    assert.equal(keepMine(a, 2), true);
    assert.deepEqual(a.roundTrip.released, []);
    assert.equal(a.things.length, 2);
    assert.equal(keepMine(a, 0), false, 'undone already');
    assert.equal(keepMine(a, 9), false, 'no such clash');
});

test('the note says where the area came from and how much came with it', () => {
    assert.equal(
        noteSummary(note()),
        "Opened from mine.mod:glade1: 5 changes from the toolset came in; 3 of them where you had changed the same thing: the toolset's was used, and Keep mine puts yours back; 3 objects placed in the toolset stay in the module.",
    );
    assert.equal(noteSummary({ changes: ['x'] }), 'Opened from the module: 1 change from the toolset came in.');
});

test('a clash of plain values names both', () => {
    assert.equal(clashText(note().clashes[0]), `area setting tag: the toolset's "Theirs", yours "Mine"`);
    assert.equal(clashText(note().clashes[1]), 'placeable T1 was moved in the toolset');
});

test('keep mine puts the editor’s placeable or entrance back where the toolset moved it from', () => {
    const a = {
        objects: [{ id: 5, x: 14, y: 10, bearing: 0.5, model: 'plc_a08' }],
        entrances: [{ id: 1, x: 20, y: 30, dir: 0, door: { x: 22, y: 31, z: 2.5, bearing: 0 } }],
        roundTrip: {
            clashes: [
                {
                    what: 'placeable plc_a08 was moved in the toolset',
                    kind: 'object',
                    id: 5,
                    editor: { id: 5, x: 11, y: 10, bearing: 0, model: 'plc_a08' },
                },
                {
                    what: 'the door of entrance 1 was moved in the toolset',
                    kind: 'entrance',
                    id: 1,
                    editor: { id: 1, x: 20, y: 30, dir: 0 },
                },
            ],
        },
    };
    assert.equal(keepMine(a, 0), true);
    assert.deepEqual(a.objects, [{ id: 5, x: 11, y: 10, bearing: 0, model: 'plc_a08' }]);
    assert.equal(keepMine(a, 1), true);
    assert.deepEqual(a.entrances, [{ id: 1, x: 20, y: 30, dir: 0 }], 'the door where the entrance makes it again');
});

test('a door deleted in the toolset is listed to bring back, not counted as changed on both sides', () => {
    const rt = {
        clashes: [{ what: 'the door of entrance 1 was deleted in the toolset', kind: 'entrance', id: 1, both: false, editor: { id: 1 } }],
    };
    assert.equal(noteSummary(rt), 'Opened from the module: 1 change from the toolset came in.');
    const a = { entrances: [{ id: 1, door: false }], roundTrip: rt };
    assert.equal(keepMine(a, 0), true);
    assert.deepEqual(a.entrances, [{ id: 1 }], 'its door is made again');
});

test('keep mine puts an original’s size back as the editor had it, or its edit away when it had none', () => {
    const k = 'Creature List:0:gob';
    const a = {
        originals: { removed: [], moved: {}, edited: { [k]: { scale: 2, tag: 'big' }, other: { scale: 1 } } },
        roundTrip: {
            clashes: [
                { what: 'original creature gob was resized in the toolset', kind: 'original', key: k, editor: { scale: 0.3, tag: 'big' } },
                { what: 'original creature x was resized in the toolset', kind: 'original', key: 'other', editor: null },
            ],
        },
    };
    assert.equal(keepMine(a, 0), true);
    assert.deepEqual(a.originals.edited[k], { scale: 0.3, tag: 'big' });
    assert.equal(keepMine(a, 1), true);
    assert.equal(a.originals.edited.other, undefined);
    assert.equal(keepMine(a, 0), false, 'undone already');
});

test('a canvas keeps a note a piece through a save, and one without any saves as before', () => {
    const c = new CanvasArea('rivl', 6, 3, 0);
    assert.equal('roundTrips' in c.header(), false);
    c.roundTrips = [
        { ...note(), piece: 2, name: 'vale', left: ['a crossing'] },
        { ...note(), piece: 1, name: 'ford', seen: true },
    ];
    const back = CanvasArea.fromHeader({ header: JSON.parse(JSON.stringify(c.header())), version: 'v', blocks: {} }, {});
    assert.deepEqual(back.roundTrips, c.roundTrips);
    assert.deepEqual(
        canvasNotes(back).map(n => n.name),
        ['vale'],
    );
    assert.equal(canvasNotes(back, true).length, 2);
    assert.match(pieceSummary(back.roundTrips[0]), /^vale, from mine\.mod:glade1: 5 changes from the toolset came in/);
    assert.match(pieceSummary({ ...back.roundTrips[0], undone: true }), /^vale: put back/);
});

test('a door the toolset placed moves with its entrance when an area becomes a canvas and the canvas grows', () => {
    const a = Area.create('glade', 4, 'hills');
    const at = { width: 4, depth: 4, floor: 0, dir: 0 };
    a.entrances = [
        { id: 1, x: 20, y: 20, ...at, door: { x: 22, y: 21, z: 1, bearing: 0 } },
        { id: 2, x: 10, y: 10, ...at, door: false },
    ];
    const c = CanvasArea.fromArea(a, 'rivl', 5);
    assert.deepEqual(c.entrances[0].door, { x: 72, y: 71, z: 1, bearing: 0 });
    assert.equal(c.entrances[1].door, false);
    c.roundTrips = [{ piece: 1, name: 'glade' }];
    const { canvas } = c.resized({ west: 1, south: 2, east: 0, north: 0 });
    assert.deepEqual([canvas.entrances[0].x, canvas.entrances[0].door.x, canvas.entrances[0].door.y], [80, 82, 91]);
    assert.equal('roundTrips' in canvas.header(), false);
});
