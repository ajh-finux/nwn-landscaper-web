// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What Open's list says with no areas (openlist.js): nothing about exporting, as an area is saved once it is made.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyText, originText } from '../js/openlist.js';

const needsEngine = 'This needs the engine.';

test('without the engine, Open says it needs one', () => {
    assert.equal(emptyText({ up: false, team: true, needsEngine }), needsEngine);
});

test('each way the page runs says where a new area is kept, and none says to export first', () => {
    const texts = {
        personal: emptyText({ up: true, needsEngine }),
        team: emptyText({ up: true, team: true, needsEngine }),
        browser: emptyText({ up: true, web: true, needsEngine }),
        invitee: emptyText({ up: true, team: true, owner: 'alice', needsEngine }),
        viewing: emptyText({ up: true, team: true, viewing: 'bob', needsEngine }),
    };
    assert.equal(texts.personal, 'No areas yet. File, New area makes one, saved as you work.');
    assert.match(texts.team, /saved to your workspace as you work/);
    assert.match(texts.browser, /^No areas in this browser yet\..*this browser keeps it/);
    assert.match(texts.invitee, /^You have no areas of your own yet\. Back to mine, then File, New area/);
    assert.equal(texts.viewing, 'bob has no areas.');
    for (const t of Object.values(texts)) assert.doesNotMatch(t, /export/i);
});

test("each area's row says where it came from, as the engine recorded it, and nothing when it wasn't", () => {
    const said = [
        [{ kind: 'import', area: 'forest01', module: 'Layonara' }, 'imported from Layonara: forest01'],
        [{ kind: 'upload', file: 'mine.mod', area: 'cave01' }, 'imported from your file mine.mod: cave01'],
        [{ kind: 'new', from: null }, 'made new'],
        [{ kind: 'showcase', from: 'lsforest' }, 'copy of showcase area lsforest'],
        [{ kind: 'file', from: 'bay' }, 'opened from area file bay'],
        [{ kind: 'canvas', from: 'rivl' }, 'cut from canvas rivl'],
    ];
    for (const [origin, text] of said) assert.equal(originText(origin), text);
    for (const none of [null, undefined, {}, { kind: 'guess' }, 'new']) assert.equal(originText(none), '');
});
