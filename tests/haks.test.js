// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Area > Module haks… (haks.js): where it is offered, the list as typed, a module's list filling it, the haks not found, and
// what the engine keeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './browser.js';

const { namesOf, missingText, mayOffer, initHaks } = await import('../js/haks.js');
const $ = id => document.getElementById(id);

/** The test engine's /api/haks, keeping what is posted. */
function haksEngine(state) {
    engine.reset();
    const posted = [];
    engine.routes.set('GET /api/haks', () => [state]);
    engine.routes.set('POST /api/haks', (_u, opts) => {
        const { haks } = JSON.parse(opts.body);
        posted.push(haks);
        return [{ ...state, haks, missing: haks.filter(h => h.startsWith('gone')) }];
    });
    engine.routes.set('GET /api/haks/modules', () => [
        {
            modules: [
                { file: 'My Module.mod', from: 'modules' },
                { file: 'theirs.mod', from: 'upload' },
            ],
        },
    ]);
    engine.routes.set('GET /api/haks/module', u => [
        { file: u.searchParams.get('file'), haks: ['top_plc', 'My Cacti', 'gone_tex'], missing: ['gone_tex'] },
    ]);
    return posted;
}

const LOCAL = { team: false, game: true };
const OFFERED = { haks: ['a_plc'], missing: [], fixed: null, checkout: false, offered: true };

test('the list is one name a line, the highest first: .hak dropped, blanks and repeats left out, spaces kept', () => {
    assert.deepEqual(namesOf('top_plc\n My Cacti.HAK \n\nbottom,TOP_PLC\n'), ['top_plc', 'My Cacti', 'bottom']);
    assert.deepEqual(namesOf(''), []);
});

test('the haks not found are named', () => {
    assert.equal(missingText([]), '');
    assert.match(missingText(['gone']), /hak or the game's data\/hk.*from it: gone\.$/);
    assert.match(missingText(['a', 'b']), /from them: a, b\.$/);
});

test("offered on the builder's own engine with the game: not on a team server, in the browser's page or without the game", () => {
    assert.equal(mayOffer(LOCAL, true, false), true);
    assert.equal(mayOffer({ team: true, game: true }, true, false), false);
    assert.equal(mayOffer(LOCAL, true, true), false);
    assert.equal(mayOffer({ team: false, game: false }, true, false), false);
    assert.equal(mayOffer(LOCAL, false, false), false);
});

test('the item shows only where the engine says the haks can be set here', async () => {
    haksEngine({ ...OFFERED, offered: false });
    await initHaks(LOCAL);
    assert.equal($('btnHaks').hidden, true);
    engine.reset(); // (an older engine: no /api/haks)
    await initHaks(LOCAL);
    assert.equal($('btnHaks').hidden, true);
    haksEngine(OFFERED);
    await initHaks({ team: true, game: true });
    assert.equal($('btnHaks').hidden, true);
    await initHaks(LOCAL);
    assert.equal($('btnHaks').hidden, false);
});

test("a module's haks fill the list in its order, the missing ones named; Save keeps the list", async () => {
    const posted = haksEngine(OFFERED);
    let flushed = 0;
    await initHaks(LOCAL, { flushSave: async () => flushed++ });
    await $('btnHaks').onclick();
    assert.equal($('haksDialog').open, true);
    assert.equal($('haksList').value, 'a_plc');
    assert.equal($('haksFixed').hidden, true);
    await $('haksFromModule').onclick();
    assert.equal($('haksModules').hidden, false);
    const [mine, theirs] = $('haksModules').children;
    assert.deepEqual(
        [mine, theirs].map(b => b.children.map(k => k.textContent)),
        [
            ['My Module.mod', 'modules'],
            ['theirs.mod', 'uploaded'],
        ],
    );
    await mine.onclick();
    assert.equal($('haksList').value, 'top_plc\nMy Cacti\ngone_tex');
    assert.match($('haksStatus').textContent, /My Module\.mod's 3 haks, in its order/);
    assert.equal($('haksMissing').hidden, false);
    assert.match($('haksMissing').textContent, /gone_tex/);
    assert.ok(engine.log.includes('GET /api/haks/module?file=My%20Module.mod&from=modules'));
    // One missing: kept, and the editor reloads once the builder has read which.
    await $('haksSave').onclick();
    assert.deepEqual(posted, [['top_plc', 'My Cacti', 'gone_tex']]);
    assert.equal($('haksSave').textContent, 'Reload the editor');
    assert.equal($('haksCancel').hidden, true);
    assert.equal($('haksModules').hidden, true);
    assert.equal(flushed, 0);
});

test('a list set where the Landscaper started (LANDSCAPER_HAKS, --haks) is shown and not editable', async () => {
    haksEngine({ ...OFFERED, fixed: 'LANDSCAPER_HAKS' });
    await initHaks(LOCAL);
    await $('btnHaks').onclick();
    assert.equal($('haksFixed').hidden, false);
    assert.match($('haksFixed').textContent, /^LANDSCAPER_HAKS sets the haks/);
    assert.equal($('haksList').disabled, true);
    assert.equal($('haksSave').disabled, true);
    assert.equal($('haksFromModule').disabled, true);
});

test("the engine's refusal is said, and nothing reloads", async () => {
    haksEngine(OFFERED);
    engine.routes.set('POST /api/haks', () => [{ error: '"../x" isn\'t a hak\'s name' }, 400]);
    await initHaks(LOCAL);
    await $('btnHaks').onclick();
    $('haksList').value = '../x';
    await $('haksSave').onclick();
    assert.match($('haksStatus').textContent, /^Not saved: "\.\.\/x" isn't a hak's name/);
    assert.equal($('haksSave').textContent, 'Save');
});
