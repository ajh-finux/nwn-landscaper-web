// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An imported area's own objects given a size and tilt in the Things tool: kept in `originals.edited` only where they differ from
// the original's own, drawn at them, one undo step each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area, setScale, setTilt, setRaise } = await import('../js/area.js');
const { applyCommand } = await import('../js/commands.js');
const { ThingsTool } = await import('../js/things.js');

const CHEST = { key: 'Placeable List:0:chest', kind: 'placeable', resref: 'plc_chest1', tag: 'chest', x: 5, y: 5, bearing: 0, scale: 2 };
const GOBLIN = { key: 'Creature List:0:gob', kind: 'creature', resref: 'nw_goblina', tag: 'gob', x: 9, y: 9, bearing: 0 };

function tool() {
    const a = Area.create('ol', 2, 'flat', 5);
    const t = Object.create(ThingsTool.prototype);
    Object.assign(t, { area: () => a, ctx: {}, originals: [CHEST, GOBLIN], toolset: [] });
    return { a, t };
}

/** Works on original `g`'s form as the panel does: `change` on its working copy, then the edit it keeps. */
function change(t, a, g, how) {
    const w = t.workingCopy(g);
    t.workOrig = { g, t: w };
    how(w);
    applyCommand(a, t.originalCommand());
}

test('an original’s size and tilt are kept where they differ from its own, drawn so, and undone in one step', () => {
    const { a, t } = tool();
    assert.equal(t.workingCopy(CHEST).scale, 2, 'its own size in the form');
    change(t, a, GOBLIN, w => setScale(w, 0.4));
    assert.deepEqual(a.originals.edited[GOBLIN.key], { scale: 0.4 });
    change(t, a, CHEST, w => setTilt(w, 0.3, -0.2));
    assert.deepEqual(a.originals.edited[CHEST.key], { pitch: 0.3, roll: -0.2 }, 'its own size is no change');
    const drawn = Object.fromEntries(t.ghosts().map(g => [g.key, g]));
    assert.equal(drawn[GOBLIN.key].scale, 0.4);
    assert.deepEqual([drawn[CHEST.key].scale, drawn[CHEST.key].pitch, drawn[CHEST.key].roll], [2, 0.3, -0.2]);
    // At 1, while its own is 2: that is a change, written as 1.
    change(t, a, CHEST, w => setScale(w, 1));
    assert.deepEqual(a.originals.edited[CHEST.key], { scale: 1, pitch: 0.3, roll: -0.2 });
    assert.equal(t.ghosts().find(g => g.key === CHEST.key).scale, undefined, 'drawn at its size 1');
    a.undo();
    assert.deepEqual(a.originals.edited[CHEST.key], { pitch: 0.3, roll: -0.2 });
    a.undo();
    assert.equal(a.originals.edited[CHEST.key], undefined);
    assert.equal(t.ghosts().find(g => g.key === CHEST.key).scale, 2, 'its own size again');
    a.redo();
    assert.deepEqual(a.originals.edited[CHEST.key], { pitch: 0.3, roll: -0.2 });
    // Its other properties keep its look: a new tag leaves the tilt the edit has.
    change(t, a, CHEST, w => {
        w.tag = 'big_chest';
    });
    assert.deepEqual(a.originals.edited[CHEST.key], { tag: 'big_chest', pitch: 0.3, roll: -0.2 });
    // Raised over its own height, moved or not; put back down, the edit says nothing of it.
    change(t, a, GOBLIN, w => setRaise(w, 1.5));
    assert.deepEqual(a.originals.edited[GOBLIN.key], { scale: 0.4, raise: 1.5 });
    assert.equal(t.workingCopy(GOBLIN).raise, 1.5, 'in the form');
    assert.equal(t.ghosts().find(g => g.key === GOBLIN.key).raise, 1.5, 'drawn so');
    change(t, a, GOBLIN, w => setRaise(w, 0));
    assert.deepEqual(a.originals.edited[GOBLIN.key], { scale: 0.4 });
    // Saved and opened again, as it was.
    const back = Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
    assert.deepEqual(back.originals.edited, a.originals.edited);
});
