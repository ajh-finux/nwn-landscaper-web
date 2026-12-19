// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Things tool's markers for objects placed in the toolset since the last export: drawn with the originals, never
// picked, moved or offered a menu, only named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { ThingsTool } = await import('../js/things.js');

function tool() {
    // (all ghosts() reads of the area)
    const a = { originals: { removed: [], moved: {}, edited: {} } };
    const said = [];
    const t = Object.create(ThingsTool.prototype);
    Object.assign(t, {
        area: () => a,
        ctx: { say: m => said.push(m) },
        originals: [{ key: 'door:7', kind: 'door', resref: 'door_a', x: 5, y: 5, bearing: 0 }],
        toolset: [
            { key: 'toolset:creature:0', kind: 'creature', name: 'Jungle cat', resref: 'cat', x: 9, y: 9, bearing: 0, toolset: true },
        ],
    });
    return { t, said };
}

test('toolset objects are drawn with the originals', () => {
    const { t } = tool();
    assert.deepEqual(
        t.markers().map(m => m.key),
        ['door:7', 'toolset:creature:0'],
    );
    t.toolset = [];
    assert.deepEqual(
        t.markers().map(m => m.key),
        ['door:7'],
    );
});

test('a toolset object is only named: no pick, no menu', () => {
    const { t, said } = tool();
    assert.equal(t.toolsetHit('door:7'), false, 'an original is not one');
    assert.equal(t.toolsetHit(3), false, "a thing's id is not one");
    assert.deepEqual(t.menuFor('toolset:creature:0'), []);
    t.pick('toolset:creature:0');
    assert.equal(t.selectedKey, undefined, 'nothing selected');
    assert.equal(said.length, 2);
    assert.match(said[0], /Jungle cat \(creature placed in the toolset\): edit it in the toolset/);
});
