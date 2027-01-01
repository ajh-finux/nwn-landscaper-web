// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The dialog that shows one area large, to click a spot in it: where an exit or a route arrives, or where a new captain or portal
// stands. What is asked beside the picture is its caller's.

import { api, failure } from '../api.js';
import { $, el } from '../dom.js';
import { svg } from './lines.js';

const CLOSE = 11; // pixels from a door or waypoint that still choose it
const ROOM = 340; // pixels beside the picture
const MOST = 14; // pixels a metre

export const capital = s => s[0].toUpperCase() + s.slice(1);

/** `text` as a sentence: an error's text has no capital and no full stop. */
export const sentence = text => capital(`${text}.`.replace('..', '.'));

const called = s => `${capital(s.kind)} “${s.tag || 'no tag'}”${s.name ? `, ${s.name}` : ''}`;

export class Scene {
    constructor(page) {
        this.page = page;
        this.box = $('arrive');
        /** The area shown; null while the dialog is closed. */
        this.area = null;
        /** What it was opened for: another once it is opened again. */
        this.turn = null;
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

    /** The doors, waypoints and transitions of area `r`. */
    async spots(r) {
        return (await this.ask('GET', 'spots', { area: r })).spots;
    }

    /** The engine's answer about the module open; an error says what went wrong. */
    async ask(method, what, query = {}, body = null) {
        const asked = new URLSearchParams({ module: this.page.atlas.module, ...query });
        const res = await api(`/api/world/${what}?${asked}`, { method, ...(body && { body: JSON.stringify(body) }) });
        if (!res.ok) throw new Error(sentence(await failure(res)));
        return res.json();
    }

    /**
     * Shows area `r` under `title` and waits for `read` (a promise). What it answers, with the scene: `{ read, area, k, high, ground,
     * lines, side, cancel, drawing, turn }`; null when the dialog was closed since or `read` failed.
     */
    async open(r, title, read) {
        const turn = {};
        this.turn = turn;
        this.area = r;
        const [wide, high] = this.page.atlas.size(r);
        const across = innerWidth > 900 ? innerWidth * 0.94 - ROOM - 60 : innerWidth * 0.9 - 40;
        const k = Math.min(across / wide, (innerHeight * 0.8) / high, MOST);
        const ground = el('div', { className: 'ground' });
        Object.assign(ground.style, { width: `${wide * k}px`, height: `${high * k}px` });
        const lines = svg('svg', { viewBox: `0 0 ${wide * k} ${high * k}` }, ground);
        const cancel = el('button', { type: 'button', textContent: 'Cancel', onclick: () => this.box.close() });
        const drawing = el('p', { className: 'soft drawing' });
        const side = el('div', { className: 'choice' }, el('p', { className: 'soft' }, 'Reading its doors…'), cancel, drawing);
        this.box.replaceChildren(el('h2', { id: 'arriveTitle' }, title), el('div', { className: 'both' }, ground, side));
        if (!this.box.open) this.box.showModal();
        this.picture();
        try {
            const answer = await read;
            return this.turn === turn ? { read: answer, area: r, k, high, ground, lines, side, cancel, drawing, turn } : null;
        } catch (err) {
            if (this.turn === turn) side.replaceChildren(el('p', { className: 'bad' }, err.message), cancel);
            return null;
        }
    }

    /**
     * Draws `spots` in scene `it`, those of `ends` to choose from, and calls `chosen(spot, at)` for each click, with no spot for ground.
     * Answers `{ set, byTag }`: `set(spot, at)` chooses one, and `byTag` is a list of `ends` (null when there are none).
     */
    choose(it, spots, ends, chosen) {
        const { k, high, ground, lines } = it;
        const pixel = ([x, y]) => [x * k, (high - y) * k];
        for (const s of spots) {
            if (!(s.shape?.length > 2)) continue;
            const shape = svg('polygon', { points: s.shape.map(p => pixel(p).join()).join(' ') }, lines);
            svg('title', {}, shape, `Transition “${s.tag}”`);
        }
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
        const set = (s, p) => {
            for (const [end, dot] of dots) dot.classList.toggle('on', end === s);
            const [cx, cy] = pixel(p);
            for (const [name, value] of Object.entries({ cx, cy, visibility: 'visible' })) mark.setAttribute(name, value);
            byTag.value = s ? ends.indexOf(s) : '';
            chosen(s, p);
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
        return { set, byTag: ends.length ? byTag : null };
    }

    /** Runs `act` for button `go` of scene `it`, which says `doing` meanwhile; what goes wrong is said in `wrong`. */
    async run(it, go, doing, wrong, act) {
        const text = go.textContent;
        go.disabled = true;
        go.textContent = doing;
        wrong.textContent = '';
        try {
            await act();
        } catch (err) {
            wrong.textContent = err.message;
        }
        if (this.turn !== it.turn) return;
        go.disabled = false;
        go.textContent = text;
    }
}
