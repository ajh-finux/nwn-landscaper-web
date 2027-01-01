// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// New ship and portal routes: who offers one, where it goes, what the player says, and the way back; and new captains and portals. The
// engine finds the ground, the names and the conversation for them; the page keeps them in the world file as one edit.

import { el } from '../dom.js';
import { movedOver } from './arrive.js';
import { modeOf, priceOf } from './atlas.js';
import { capital } from './scene.js';

const MOST_GOLD = 1000000;
const NAME = 60; // letters in a name
const LINE = 200; // letters in what a player says

/** The words for each way of travel. `goes`: what one does to somebody, `says`: what the player says to go to an area. */
export const TRAVEL = {
    ship: {
        one: 'captain',
        add: 'Add a ship captain…',
        goes: 'sail to',
        now: 'sails to',
        by: 'by ship',
        plain: 'A plain commoner',
        name: () => 'Ship Captain',
        says: to => `Take me to ${to}.`,
    },
    portal: {
        one: 'portal',
        add: 'Add a portal…',
        goes: 'lead to',
        now: 'leads to',
        by: 'by portal',
        plain: 'A plain magic portal',
        name: to => (to ? `Portal to ${to}` : 'Portal'),
        says: to => `Step through to ${to}.`,
    },
};

const soft = text => el('p', { className: 'soft' }, text);
const input = (value, most) => el('input', { type: 'text', value: value.slice(0, most), maxLength: most });

function status(role, className = '') {
    const p = el('p', { className });
    p.setAttribute('role', role);
    return p;
}

/** What is said of a route `c` offers besides where it goes: who else gets it, and what it costs. */
export function notesOf(c, nameOf) {
    if (c.can === 'move') {
        const now = c.offers[0]?.into;
        return [`It leads to ${now ? nameOf(now) : 'nowhere'} now. If its name or its text says so, that stays as it is.`];
    }
    const fee = priceOf(c);
    if (c.fresh || c.person) return [fee ? `It costs ${fee}.` : 'It is free.'];
    const shared = c.others.length
        ? `${c.others.join(' and ')} here ${c.others.length > 1 ? 'have' : 'has'} the same conversation, so this is offered there too.`
        : c.count > 1
          ? `There are ${c.count} of them here with one conversation, so all of them offer it.`
          : '';
    return [shared, `${fee ? `The price stays ${fee}` : 'It stays free'}, and the first thing said is not changed.`].filter(Boolean);
}

/** How the engine is told who offers a route. */
const named = c => (c.fresh ? { new: c.fresh } : c.person ? { person: c.person } : { kind: c.kind, n: c.n });

export class Routes {
    constructor(page, scene) {
        Object.assign(this, { page, scene, crews: new WeakMap() });
    }

    /** Who in area `r` can take a player somewhere, as the engine says; asked once for each state of the world. */
    crew(r) {
        const { atlas } = this.page;
        if (!this.crews.has(atlas)) this.crews.set(atlas, new Map());
        const all = this.crews.get(atlas);
        if (!all.has(r))
            all.set(
                r,
                this.scene.ask('GET', 'crew', { area: r }).then(a => a.crew),
            );
        return all.get(r);
    }

    /** Asks for the area `c` of area `a` should take players to, then for the spot there. */
    add(a, c) {
        const goes = c.mode === 'ship' ? TRAVEL.ship.goes : TRAVEL.portal.goes;
        this.page.askArea(`Click the area ${c.name} should ${goes}, on the map or in the list.`, b => {
            if (b === a) return this.page.tell('That is the same area. Choose another.');
            return this.#arrive(a, c, b);
        });
    }

    /** Asks where in area `a` a new captain or portal stands, and what it is like; it is made with its first route. */
    async station(a, mode) {
        const { page, scene } = this;
        const words = TRAVEL[mode];
        const read = Promise.all([scene.spots(a), scene.ask('GET', 'looks', { area: a, mode })]);
        const it = await scene.open(a, `Where in ${page.atlas.name(a)} does the ${words.one} stand?`, read);
        if (!it) return;
        const [spots, about] = it.read;
        let at = null;
        const said = status('status', 'soft');
        said.textContent = 'Click the ground in the picture.';
        const wrong = status('alert', 'bad');
        const go = el('button', { type: 'button', className: 'main', id: 'stationNext', textContent: 'Next: where to', disabled: true });
        scene.choose(it, spots, [], (_, p) => {
            at = p;
            go.disabled = false;
            said.textContent = `The ${words.one} goes here.`;
        });
        const name = input(mode === 'ship' ? words.name() : '', NAME);
        name.placeholder = mode === 'ship' ? '' : 'Portal to…';
        const gold = el('input', { type: 'number', min: 0, max: MOST_GOLD, step: 1, value: about.gold });
        const option = (value, textContent) => el('option', { value, textContent });
        const tickets = Object.entries(about.tickets);
        const item = el('select', {}, option('', 'No ticket'), ...tickets.map(([tag, text]) => option(tag, capital(text))));
        item.value = about.item;
        const looks = about.looks.map((o, i) => option(i, `${o.name}, ${page.atlas.name(o.area)}`));
        const like = el('select', {}, option('', words.plain), ...looks);
        if (about.looks[0]?.area === a) like.value = 0;
        it.side.replaceChildren(
            soft(`Click ground a player can walk up to. The new ${words.one} waits in the world file; the module is not changed.`),
            it.drawing,
            el('label', {}, 'Name', name),
            ...(mode === 'portal' ? [soft('Left empty, it is named after where it leads.')] : []),
            el('label', {}, 'Price in gold', gold),
            ...(tickets.length ? [el('label', {}, 'Ticket it takes', item)] : []),
            el('label', {}, 'Looks like', like),
            said,
            wrong,
            el('div', { className: 'two' }, go, it.cancel),
        );
        go.onclick = () => {
            const cost = gold.valueAsNumber;
            if (!Number.isInteger(cost) || cost < 0 || cost > MOST_GOLD) {
                wrong.textContent = 'The price has to be a whole number from 0 to 1,000,000.';
                return;
            }
            const own = name.value.trim();
            if (mode === 'ship' && !own) {
                wrong.textContent = 'Give the captain a name.';
                return;
            }
            const look = about.looks[like.value];
            const fresh = { at, name: own, gold: cost, item: item.value, like: look && { area: look.area, kind: look.kind, n: look.n } };
            scene.box.close();
            this.add(a, { fresh, mode, name: own || 'the new portal', can: 'add', cost, ticket: about.tickets[item.value] ?? '' });
        };
        name.focus();
    }

    /** Asks where in area `b` players of the route by `c` of area `a` arrive, what they say, and for the way back. */
    async #arrive(a, c, b) {
        const { page, scene } = this;
        const { atlas } = page;
        const read = Promise.all([scene.spots(b), this.crew(b)]);
        const shown = await scene.open(b, `Where in ${atlas.name(b)} do you arrive?`, read);
        if (!shown) return;
        const it = { ...shown, a, b, c };
        const [spots, there] = it.read;
        const { mode } = c;
        const words = TRAVEL[mode];
        const moves = c.can === 'move';
        // (Where ships or portals land already first, then the rest by tag.)
        const lands = s => (s.ports?.includes(mode) ? 2 : 0) + (s.ports ? 1 : 0);
        const ends = spots.filter(s => s.kind === 'waypoint').sort((p, q) => lands(q) - lands(p) || (p.tag < q.tag ? -1 : 1));
        const said = status('status');
        const wrong = status('alert', 'bad');
        const text = moves ? 'Lead it here' : 'Add the route';
        const go = el('button', { type: 'button', className: 'main', id: 'routeAdd', textContent: text, disabled: true });
        let land = null;
        const { set, byTag } = scene.choose(it, spots, ends, (s, p) => {
            land = s ? { kind: s.kind, n: s.n } : { at: p };
            wrong.textContent = '';
            go.disabled = false;
            const port = s?.ports ? (s.ports.includes('ship') ? ' Ships land there already.' : ' Players are brought there already.') : '';
            const shared = s && !s.own ? ' Something else has the same tag, so a new arrival point goes beside it.' : '';
            said.textContent = s ? `Arrive at waypoint “${s.tag || 'no tag'}”.${port}${shared}` : 'A new arrival point goes here.';
        });
        const says = input(words.says(atlas.name(b)), LINE);
        const [back, answer] = this.#back(it, there);
        it.side.replaceChildren(
            el('p', {}, `${capital(c.name)} in ${atlas.name(a)} will ${words.goes.split(' ')[0]} here.`),
            soft('Click a waypoint (blue) in the picture, or any ground to make a new arrival point.'),
            it.drawing,
            ...(byTag ? [el('label', {}, 'Or choose a waypoint by its tag', byTag)] : []),
            said,
            ...(moves ? [] : [el('label', {}, 'What the player says to go', says)]),
            ...notesOf(c, r => atlas.name(r)).map(soft),
            back,
            wrong,
            el('div', { className: 'two' }, go, it.cancel),
        );
        if (ends.length && lands(ends[0])) set(ends[0], ends[0].at);
        go.onclick = () => scene.run(it, go, 'Checking the ground…', wrong, () => this.#keep(it, land, moves ? '' : says.value, answer()));
        (byTag ?? says).focus();
    }

    /** Offers a way back, by one of `there` (area `b`'s own) or a new one: its elements, and a function for the engine's `back`. */
    #back({ a, b, c }, there) {
        const { atlas } = this.page;
        const words = TRAVEL[c.mode];
        const to = atlas.name(a);
        if (atlas.ways.some(w => w.by && w.from === b && w.to === a && modeOf(w.kind) === c.mode)) {
            return [soft(`There is a way back to ${to} ${words.by} already.`), () => null];
        }
        const can = there.filter(o => o.mode === c.mode && o.can === 'add');
        const tick = el('input', { type: 'checkbox', id: 'routeBack', checked: !!c.fresh && !can.length });
        const who = el(
            'select',
            {},
            ...can.map((o, i) => el('option', { value: i, textContent: o.name })),
            el('option', { value: '', textContent: `A new ${words.one} there` }),
        );
        const name = input(words.name(to), NAME);
        const says = input(words.says(to), LINE);
        const called = el('label', {}, 'Name', name);
        const more = el('div', {}, el('label', {}, 'By', who), called, el('label', {}, 'What the player says to come back', says));
        const show = () => {
            more.hidden = !tick.checked;
            called.hidden = who.value !== '';
        };
        tick.onchange = who.onchange = show;
        show();
        const box = el('div', {}, el('label', { className: 'tick' }, tick, el('span', {}, 'Make a way back too')), more);
        const answer = () => {
            if (!tick.checked) return null;
            return { ...(who.value === '' ? { new: { name: name.value } } : named(can[who.value])), says: says.value };
        };
        return [box, answer];
    }

    /** Works the route out and keeps it. */
    async #keep({ a, b, c, turn }, land, says, back) {
        const { page, scene } = this;
        const { atlas } = page;
        const words = TRAVEL[c.mode];
        const by = named(c);
        if (c.fresh) by.new = { ...c.fresh, name: c.fresh.name || words.name(atlas.name(b)).slice(0, NAME) };
        const { routes, people } = await scene.ask('POST', 'route', {}, { area: a, into: b, mode: c.mode, by, land, says, back });
        if (page.atlas !== atlas || scene.turn !== turn) return;
        scene.box.close();
        const had = new Set(atlas.routes.map(q => q.id));
        if (!(await page.edit({ routes, people }, a))) return;
        page.modes[c.mode] = true;
        const made = page.atlas.routes.find(q => q.area === a && q.into === b && !had.has(q.id));
        page.pick(a);
        // (A portal put back to where the module has it is no route any more.)
        const over = movedOver(land.at, made?.lands);
        const name = capital(made?.name ?? c.name);
        page.tell(`${name} now ${words.now} ${page.atlas.name(b)}.${over} The module itself is as it was.`);
    }
}
