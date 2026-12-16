// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Things tool's new creature: a creature look from the search places its stock base wearing the look, under its name.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { ThingsTool } = await import('../js/things.js');

const creature = { id: 'creature', kind: 'creature', blueprint: true, label: 'Creature' };
const make = blueprint =>
    ThingsTool.prototype.make.call({ area: () => ({ name: 'birds', nextThingId: 4 }), blueprint }, creature, { x: 3, y: 5 });

test('a creature look places its stock base wearing it, named after it', () => {
    const look = {
        resref: 'nw_raven',
        name: 'Seagull, flying',
        source: 'look',
        look: 291,
        thing: { name: 'Seagull, flying', fields: { Appearance_Type: 291 } },
    };
    const t = make(look);
    assert.equal(t.blueprint, 'nw_raven');
    assert.deepEqual(t.fields, { Appearance_Type: 291 });
    assert.equal(t.name, 'Seagull, flying');
    // (the search's own object stays as it was: a second one placed gets its own fields)
    t.fields.Appearance_Type = 1;
    assert.deepEqual(make(look).fields, { Appearance_Type: 291 });
});

test('a blueprint places as it was, with no look or name of its own', () => {
    const t = make({ resref: 'nw_raven', name: 'Raven', source: 'game' });
    assert.equal(t.blueprint, 'nw_raven');
    assert.equal(t.fields, undefined);
    assert.equal(t.name, undefined);
    assert.equal(t.label, 'Raven');
});
