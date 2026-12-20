// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File, Hand over… (handover.js): who may, whom to, the question that names what moves, and the area leaving this page once the
// engine has moved it.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { engine, clearStorage, status } from './browser.js';
import { questions } from './stubs/ask.js';

const { Area } = await import('../js/area.js');
const save = await import('../js/save.js');
const { viewing } = await import('../js/api.js');
const { guest } = await import('../js/guest.js');
const { cantHandOver, handoverPeople, handoverQuestion, initHandover, recipient, showHandoverButton } = await import('../js/handover.js');

let open = null;
let me = { team: true, user: 'bob', admin: false };
const opened = [];
save.initSave({
    area: () => open,
    me: () => me,
    readOnly: () => false,
    open: async name => {
        opened.push(name);
        open = await save.loadArea(name, false);
    },
    blank: () => {
        open = Area.create('untitled', 3, 'flat');
    },
});
initHandover({ area: () => open, me: () => me, flushSave: save.flushSave, gone: save.gone });

const $ = id => document.getElementById(id);
const handovers = () => engine.log.filter(l => l.includes('/api/areas/handover'));

/** The engine's hand-over: a plan with `dry=1`, else the area leaves (`refuse`: a refusal instead, its body and status). */
function handoverRoute(refuse = null) {
    engine.routes.set('POST /api/areas/handover', u => {
        if (refuse) return refuse;
        const [area, to, from] = ['area', 'to', 'owner'].map(k => u.searchParams.get(k));
        const plan = {
            area,
            from,
            to,
            moved: [`areas/${area}.json`, `exports/${area}.import`, `nwn/hak/${area}.hak`],
            copied: ['scripts/my_enter.nss'],
            assignments: ['town'],
            dry: true,
        };
        if (u.searchParams.get('dry') === '1') return [plan];
        engine.areas.delete(area);
        return [{ ...plan, dry: false, aside: `deleted/${area}-1766200000` }];
    });
    engine.routes.set('GET /api/invites/people', () => [{ people: ['carol', 'dave'] }]);
}

async function made(name) {
    const a = Area.create(name, 3, 'flat');
    open = a;
    assert.equal(await save.saveNew(a, false), true);
    return a;
}

/** File, Hand over…, picking `to` and answering the question with `answer`. */
async function handOver(to, answer) {
    questions.answers = [answer];
    await $('btnHandover').onclick();
    $('handoverUser').value = to;
    await $('handoverGo').onclick();
}

beforeEach(async () => {
    engine.reset();
    clearStorage();
    await save.loadCopies();
    questions.asked = [];
    questions.answers = [];
    opened.length = 0;
    me = { team: true, user: 'bob', admin: false };
    viewing.user = null;
    guest.owner = null;
    guest.area = null;
    $('handoverError').hidden = true;
});
afterEach(() => save.flushSave());

test('only a team server, a single area, and the owner or an admin', () => {
    const a = Area.create('bay', 3, 'flat');
    assert.equal(cantHandOver(me, a), null);
    assert.match(cantHandOver({ team: false }, a), /team server/);
    assert.match(cantHandOver(me, null), /no area/);
    assert.match(cantHandOver(me, Object.assign(Area.create('cv', 3, 'flat'), { canvas: {} })), /canvas/);
    assert.match(cantHandOver({ ...me, viewing: 'carol' }, a), /read-only/);
    assert.equal(cantHandOver({ ...me, admin: true, viewing: 'carol' }, a), null, "an admin, from another's workspace");
    guest.owner = 'carol';
    guest.area = 'bay';
    assert.match(cantHandOver(me, a), /only carol or an admin/);
    me.team = false;
    showHandoverButton();
    assert.equal($('btnHandover').hidden, true);
});

test('the people to pick from leave out the owner, and an admin may take it on', () => {
    assert.deepEqual(handoverPeople(['dave', 'carol'], 'bob', 'bob'), ['carol', 'dave']);
    assert.deepEqual(handoverPeople(['bob', 'carol'], 'bob', 'alice'), ['alice', 'carol']);
    assert.deepEqual(recipient(' Carol ', 'bob'), { user: 'carol' });
    assert.match(recipient('', 'bob').error, /pick/);
    assert.match(recipient('bob', 'bob').error, /owns/);
    assert.match(recipient('a b', 'bob').error, /isn't a sign-in name/);
});

test('the question names what moves, what is copied and the assignment given', () => {
    const plan = { area: 'bay', from: 'bob', to: 'carol', moved: ['areas/bay.json'], copied: ['scripts/x.nss'], assignments: ['town'] };
    const q = handoverQuestion(plan, 'bob');
    assert.equal(q.title, 'Hand bay over to carol?');
    assert.equal(q.ok, 'Hand bay over');
    assert.match(q.text, /You keep a copy only among deleted areas/);
    assert.match(q.text, /Moves: areas\/bay.json\./);
    assert.match(q.text, /Copied, .*scripts\/x.nss/);
    assert.match(q.text, /carol is given the assignment of town/);
    assert.match(handoverQuestion(plan, 'alice').text, /bob keeps a copy/);
});

test('handing the area open over asks with the plan, moves it, drops its browser copy and opens another', async () => {
    handoverRoute();
    await made('aa');
    const a = await made('bay');
    a.atmosphere.preset = 'golden';
    save.saveSoon();
    await handOver('carol', true);
    assert.deepEqual(questions.asked, ['Hand bay over to carol?']);
    assert.deepEqual(handovers(), [
        'POST /api/areas/handover?area=bay&to=carol&owner=bob&dry=1',
        'POST /api/areas/handover?area=bay&to=carol&owner=bob',
    ]);
    // Its last change went first, so it goes along.
    const saves = engine.log.filter(l => l.startsWith('PUT /api/save?name=bay'));
    assert.ok(engine.log.indexOf(saves.at(-1)) < engine.log.indexOf(handovers()[0]), engine.log.join('\n'));
    assert.equal(save.browserCopy('bay'), null);
    assert.deepEqual(opened, ['aa']);
    assert.equal(open.name, 'aa');
    assert.match(status(), /Handed bay over to carol; your copy is in deleted\/bay-/);
    assert.equal(
        $('handoverPeople')
            .children.map(o => o.value)
            .join(),
        'carol,dave',
    );
});

test('a refusal is shown in the dialog, and a no to the question moves nothing', async () => {
    handoverRoute([{ error: 'dave is invited to bay: revoke the invite first', invited: ['dave'] }, 409]);
    await made('bay');
    await handOver('carol', true);
    assert.equal($('handoverError').hidden, false);
    assert.match($('handoverError').textContent, /revoke the invite/);
    assert.deepEqual(questions.asked, []);
    assert.equal(open.name, 'bay');

    handoverRoute();
    await handOver('carol', false);
    assert.deepEqual(questions.asked, ['Hand bay over to carol?']);
    assert.equal(handovers().filter(l => !l.endsWith('dry=1')).length, 0, 'only asked what would go');
    assert.equal(engine.areas.has('bay'), true);
    assert.equal(open.name, 'bay');
});

test("an admin viewing another's workspace hands its area over, naming the owner", async () => {
    handoverRoute();
    await made('bay');
    me = { team: true, user: 'alice', admin: true, viewing: 'bob' };
    viewing.user = 'bob';
    await handOver('alice', true);
    assert.deepEqual(handovers(), [
        'POST /api/areas/handover?area=bay&to=alice&owner=bob&dry=1',
        'POST /api/areas/handover?area=bay&to=alice&owner=bob',
    ]);
    assert.match(status(), /Handed bay over to alice; bob's copy is in deleted\/bay-/);
});
