// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Leading an exit elsewhere: the area it should lead to in a dialog, to choose where one arrives there, and whether the exit there
// leads back. The engine finds the ground for it and works out both sides; the page keeps them in the world file as one edit.

import { api, failure } from '../api.js';
import { $, el } from '../dom.js';
import { svg } from './lines.js';

const CLOSE = 11; // pixels from a door or waypoint that still choose it
const BESIDE = 15; // metres from where one arrives to the exit that leads back
const ROOM = 340; // pixels beside the picture
const MOST = 14; // pixels a metre
const MOVED = 1; // metres an arrival point goes before it is told

const capital = s => s[0].toUpperCase() + s.slice(1);

/** An exit in words, inside a sentence. */
export const exitName = e => `the ${e.kind === 'door' ? 'door' : 'transition'} “${e.tag || 'no tag'}”`;

/** How far `p` is from exit `e`, in metres: from a transition's outline, or 0 inside it. */
export function awayFrom(e, p) {
    const shape = e.shape ?? [];
    if (shape.length < 3) return Math.hypot(e.at[0] - p[0], e.at[1] - p[1]);
    let inside = false;
    let least = Number.POSITIVE_INFINITY;
    shape.forEach((a, i) => {
        const b = shape[(i + 1) % shape.length];
        if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
        const long = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        const t = long && Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / long));
        least = Math.min(least, Math.hypot(a[0] + t * (b[0] - a[0]) - p[0], a[1] + t * (b[1] - a[1]) - p[1]));
    });
    return inside ? 0 : least;
}

/** The exit of `spots` that belongs to an arrival at `p`: the door `at` itself, else the closest exit; not `but`. Null when none is. */
export function wayBack(spots, at, p, but) {
    if (at?.kind === 'door') return at;
    const near = spots
        .filter(s => s.kind !== 'waypoint' && s !== but && (s.kind === 'trigger' || s.to))
        .map(s => [awayFrom(s, p), s])
        .filter(([away]) => away < BESIDE)
        .sort((a, b) => a[0] - b[0]);
    return near[0]?.[1] ?? null;
}

export class Arrive {
    constructor(page) {
        this.page = page;
        this.box = $('arrive');
        /** The area shown; null while the dialog is closed. */
        this.area = null;
        this.box.onclose = () => {
            this.area = null;
            this.turn = null;
            this.box.replaceChildren();
        };
    }

    /** Puts the area's picture in once it is drawn. */
    picture() {
        const place = this.area && this.box.querySelector('.ground');
        if (!place || place.querySelector('img')) return;
        const url = this.page.pictures.get(this.area, 'large');
        if (url) place.prepend(el('img', { src: url, alt: '', draggable: false }));
        this.box.querySelector('.drawing').textContent = url === null ? 'Its picture is being drawn…' : '';
    }

    async #spots(r) {
        const query = new URLSearchParams({ module: this.page.atlas.module, area: r });
        const res = await api(`/api/world/spots?${query}`);
        if (!res.ok) throw new Error(await failure(res));
        return (await res.json()).spots;
    }

    /** The exits of area `r` that lead nowhere yet: doors and transitions with no destination. */
    async loose(r) {
        return (await this.#spots(r)).filter(s => s.kind !== 'waypoint' && !s.to);
    }

    /** Asks where in area `b` exit `e` (`{ kind, n, tag, at }`) of area `a` should arrive, and leads it there. */
    async open(a, e, b) {
        const { atlas } = this.page;
        const turn = {};
        this.turn = turn;
        this.area = b;
        const [wide, high] = atlas.size(b);
        const across = innerWidth > 900 ? innerWidth * 0.94 - ROOM - 60 : innerWidth * 0.9 - 40;
        const k = Math.min(across / wide, (innerHeight * 0.8) / high, MOST);
        const ground = el('div', { className: 'ground' });
        Object.assign(ground.style, { width: `${wide * k}px`, height: `${high * k}px` });
        const lines = svg('svg', { viewBox: `0 0 ${wide * k} ${high * k}` }, ground);
        const cancel = el('button', { type: 'button', textContent: 'Cancel', onclick: () => this.box.close() });
        const side = el('div', { className: 'choice' }, el('p', { className: 'soft' }, 'Reading its doors…'), cancel);
        this.box.replaceChildren(
            el('h2', { id: 'arriveTitle' }, `Where in ${atlas.name(b)} do you arrive?`),
            el('div', { className: 'both' }, ground, side),
        );
        side.append(el('p', { className: 'soft drawing' }));
        if (!this.box.open) this.box.showModal();
        this.picture();
        let here;
        let there;
        try {
            [here, there] = await Promise.all([this.#spots(a), this.#spots(b)]);
        } catch (err) {
            if (this.turn === turn) side.replaceChildren(el('p', { className: 'bad' }, err.message), cancel);
            return;
        }
        if (this.turn !== turn) return;
        const same = s => a === b && s.kind === e.kind && s.n === e.n;
        const src = here.find(s => s.kind === e.kind && s.n === e.n);
        const it = { a, b, e, src, there, own: there.find(same), k, high, ground, lines, side, cancel, turn };
        this.#choose(it);
    }

    /** The doors and waypoints to choose from, on the picture and by tag, and what comes of the choice. */
    #choose(it) {
        const { atlas } = this.page;
        const { a, e, src, there, own, k, high, ground, lines, side, cancel } = it;
        const pixel = ([x, y]) => [x * k, (high - y) * k];
        for (const s of there) {
            if (!(s.shape?.length > 2)) continue;
            const shape = svg('polygon', { points: s.shape.map(p => pixel(p).join()).join(' ') }, lines);
            svg('title', {}, shape, `Transition “${s.tag}”`);
        }
        const called = s => `${capital(s.kind)} “${s.tag || 'no tag'}”${s.name ? `, ${s.name}` : ''}`;
        const ends = there
            .filter(s => s.kind !== 'trigger' && s !== own)
            .sort((p, q) => (q.kind === 'door') - (p.kind === 'door') || (p.tag < q.tag ? -1 : 1));
        const dots = new Map();
        // (The doors last, so they lie on top.)
        for (const s of [...ends].reverse()) {
            const [cx, cy] = pixel(s.at);
            const dot = svg('circle', { cx, cy, r: s.kind === 'door' ? 6 : 4.5, class: s.kind }, lines);
            svg('title', {}, dot, called(s));
            dots.set(s, dot);
        }
        const mark = svg('circle', { r: 11, class: 'here', visibility: 'hidden' }, lines);
        const byTag = el(
            'select',
            {},
            el('option', { value: '', textContent: 'Choose…' }),
            ...ends.map((s, i) => el('option', { value: i, textContent: called(s) })),
        );
        const said = el('p', {});
        said.setAttribute('role', 'status');
        const back = el('div', {});
        const wrong = el('p', { className: 'bad' });
        wrong.setAttribute('role', 'alert');
        const go = el('button', { type: 'button', className: 'main', id: 'leadHere', textContent: 'Lead it here', disabled: true });
        const drawing = side.querySelector('.drawing');
        side.replaceChildren(
            el('p', {}, `${capital(exitName(e))} in ${atlas.name(a)} will lead here.`),
            el(
                'p',
                { className: 'soft' },
                'Click a door (green) or a waypoint (blue) in the picture, or any ground to make a new arrival point.',
            ),
            drawing,
            ...(ends.length ? [el('label', {}, 'Or choose a door or waypoint by its tag', byTag)] : []),
            ...(src?.script
                ? [
                      el(
                          'p',
                          { className: 'bad' },
                          `A script of its own runs here (${src.script}). It may send the player elsewhere, whatever is set.`,
                      ),
                  ]
                : []),
            said,
            back,
            wrong,
            el('div', { className: 'two' }, go, cancel),
        );
        let land = null;
        let ret = null;
        const set = (s, p) => {
            land = s ? { kind: s.kind, n: s.n } : { at: p };
            for (const [end, dot] of dots) dot.classList.toggle('on', end === s);
            const [cx, cy] = pixel(p);
            for (const [name, value] of Object.entries({ cx, cy, visibility: 'visible' })) mark.setAttribute(name, value);
            byTag.value = s ? ends.indexOf(s) : '';
            wrong.textContent = '';
            go.disabled = false;
            const shared = s && !s.own ? ' Something else has the same tag, so a new arrival point goes beside it.' : '';
            said.textContent = s ? `Arrive at ${s.kind} “${s.tag || 'no tag'}”.${shared}` : 'A new arrival point goes here.';
            ret = this.#back(it, wayBack(there, s, p, own), back);
        };
        byTag.onchange = () => byTag.value !== '' && set(ends[byTag.value], ends[byTag.value].at);
        ground.onclick = ev => {
            const box = ground.getBoundingClientRect();
            const [x, y] = [ev.clientX - box.left, ev.clientY - box.top];
            const near = ends
                .map(s => [Math.hypot(pixel(s.at)[0] - x, pixel(s.at)[1] - y), s])
                .filter(([away]) => away < CLOSE)
                .sort((p, q) => p[0] - q[0])[0]?.[1];
            const metres = [x / k, high - y / k].map(n => Math.round(n * 100) / 100);
            set(near ?? null, near?.at ?? metres);
        };
        go.onclick = async () => {
            go.disabled = true;
            go.textContent = 'Checking the ground…';
            wrong.textContent = '';
            const why = await this.#lead(it, land, ret?.());
            if (this.turn !== it.turn) return;
            go.disabled = false;
            go.textContent = 'Lead it here';
            if (why) wrong.textContent = why;
        };
        byTag.focus();
    }

    /** Offers in `box` to lead exit `r` of the other area back; a function that answers the exit when that is wanted. */
    #back({ a, b }, r, box) {
        const { atlas } = this.page;
        const soft = text => box.replaceChildren(el('p', { className: 'soft' }, text));
        if (!r) {
            soft('No exit is near that spot, so nothing there leads back.');
            return null;
        }
        const now = atlas.ways.find(w => !w.by && w.from === b && w.kind === r.kind && w.n === r.n);
        if (now?.to === a) {
            soft(`${capital(exitName(r))} there already leads back to ${atlas.name(a)}.`);
            return null;
        }
        const tick = el('input', { type: 'checkbox', id: 'leadBack', checked: !now?.to });
        const leads = now?.to ? `It leads to ${atlas.name(now.to)} now.` : 'It leads nowhere now.';
        const script = r.script ? ` It runs a script of its own (${r.script}), which may decide otherwise.` : '';
        box.replaceChildren(
            el('label', { className: 'tick' }, tick, el('span', {}, `Make ${exitName(r)} there lead back. ${leads}${script}`)),
        );
        return () => (tick.checked ? { kind: r.kind, n: r.n } : null);
    }

    /** Leads the exit to `land`, with exit `back` there leading back; what went wrong, in words. */
    async #lead({ a, b, e, turn }, land, back) {
        const { page } = this;
        const { atlas } = page;
        const ask = { area: a, kind: e.kind, n: e.n, into: b, land, back: back ?? null };
        const res = await api(`/api/world/lead?module=${encodeURIComponent(atlas.module)}`, { method: 'POST', body: JSON.stringify(ask) });
        if (!res.ok) return capital(`${await failure(res)}.`.replace('..', '.'));
        const { exits } = await res.json();
        if (page.atlas !== atlas || this.turn !== turn) return '';
        this.box.close();
        if (!(await page.edit({ exits }, a))) return '';
        page.pick(a, { exit: { area: a, at: e.at } });
        const made = page.atlas.changes.find(c => c.area === a && c.kind === e.kind && c.into === b && `${c.at}` === `${e.at}`);
        const off = land.at && made ? Math.hypot(made.lands[0] - land.at[0], made.lands[1] - land.at[1]) : 0;
        const over = off > MOVED ? ` The arrival point went ${Math.round(off)} m over, to clear ground.` : '';
        page.tell(`${capital(exitName(e))} now leads to ${page.atlas.name(b)}.${over} The module itself is as it was.`);
        return '';
    }
}
