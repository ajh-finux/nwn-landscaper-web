// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The areas laid out beside each other, at true size with their pictures, exits and names. Only what is in view is drawn: a large
// module has over 600 outdoor areas.

import { el } from '../dom.js';
import { modeOf } from './atlas.js';
import { curve, gathered, svg } from './lines.js';
import { sizeFor } from './pictures.js';
import { placed, snapped } from './place.js';

const LARGEST = 8; // pixels a metre
const SMALLEST = 0.015;

export class AreaMap {
    /** `page` as page.js makes it; `box` holds the areas, `lines` (an SVG) the ways over them. */
    constructor(page, box, lines) {
        Object.assign(this, { page, box, lines, x: 0, y: 0, k: 1, pos: {}, titles: [], tiles: new Map(), order: [], room: [0, 0] });
    }

    get aspect() {
        return this.box.clientWidth / this.box.clientHeight || 1.5;
    }

    /** Lays the areas out again, from the atlas. */
    build() {
        const { atlas, region } = this.page;
        const { pos, titles } = placed(atlas, region, this.aspect);
        for (const e of this.box.querySelectorAll('.area, .area-name, .shelf')) e.remove();
        this.pos = pos;
        this.tiles = new Map();
        const parts = document.createDocumentFragment();
        for (const r in pos) {
            const group = atlas.group(r);
            const kept = group && group.areas.indexOf(r) < group.kept;
            // (The list has every area too: tabbing through them here as well would take hundreds of presses.)
            const tile = el('button', { type: 'button', className: `area${kept ? '' : ' guess'}`, tabIndex: -1, hidden: true });
            tile.setAttribute('aria-label', atlas.name(r));
            tile.dataset.area = r;
            tile.onclick = () => this.page.moved || this.page.pick(r);
            const name = el('span', { className: 'area-name', hidden: true });
            this.tiles.set(r, { tile, name, size: null });
            parts.append(tile, name);
        }
        this.titles = titles.map(t => ({ ...t, e: el('span', { className: `shelf${t.big ? ' big' : ''}`, textContent: t.text }) }));
        parts.append(...this.titles.map(t => t.e));
        this.box.append(parts);
        // (The largest names first: a smaller area's gives way to them.)
        const ground = r => atlas.size(r)[0] * atlas.size(r)[1];
        this.order = Object.keys(pos).sort((a, b) => ground(b) - ground(a));
    }

    /** Page metres to pixels. */
    pixel([x, y]) {
        return [x * this.k + this.x, y * this.k + this.y];
    }

    /** The point `at` (metres from its south-west corner; its middle when there is none) of area `r`, in page metres. */
    spot(r, at) {
        const [w, h] = this.page.atlas.size(r);
        const [x, y] = at ?? [w / 2, h / 2];
        return [this.pos[r][0] + x, this.pos[r][1] + h - y];
    }

    /** The area an area is shown in: itself, or the one it is inside. Undefined when neither is on the map. */
    home(r) {
        return [r, this.page.atlas.inside[r]].find(a => a in this.pos);
    }

    inView(r) {
        const [x, y] = this.pixel(this.pos[r]);
        const [w, h] = this.page.atlas.size(r).map(n => n * this.k);
        return x < this.room[0] + 40 && y < this.room[1] + 40 && x + w > -40 && y + h > -40;
    }

    /** The size area `r`'s picture is wanted at now; null while it is out of view. */
    pictureSize(r) {
        if (!(r in this.pos) || !this.inView(r)) return null;
        return sizeFor(Math.max(...this.page.atlas.size(r)) * this.k * devicePixelRatio);
    }

    draw() {
        const { atlas, selected } = this.page;
        const taken = [];
        let seen = 0;
        // (Read once: asked for between two changes to the page, it is laid out again each time, over a second for 600 areas.)
        this.room = [this.box.clientWidth, this.box.clientHeight];
        const order = selected in this.pos ? [selected, ...this.order.filter(r => r !== selected)] : this.order;
        for (const r of order) {
            const { tile, name } = this.tiles.get(r);
            tile.hidden = !this.inView(r);
            if (tile.hidden) {
                name.hidden = true;
                continue;
            }
            seen++;
            const [x, y] = this.pixel(this.pos[r]);
            const [w, h] = atlas.size(r).map(n => n * this.k);
            Object.assign(tile.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
            tile.classList.toggle('on', r === selected);
            tile.classList.toggle('home', r !== selected && !!selected && atlas.inside[selected] === r);
            this.#picture(r);
            this.#name(r, name, [x, y, w, h], taken);
        }
        this.#shelves();
        this.#ways(seen > 60);
    }

    #picture(r) {
        const tile = this.tiles.get(r);
        const size = this.pictureSize(r);
        if (tile.size === size || tile.size === 'large') return;
        const url = this.page.pictures.get(r, size);
        if (!url) return;
        const img = el('img', { alt: '', decoding: 'async', src: url, draggable: false });
        tile.size = size;
        img.onload = () => tile.size === size && tile.tile.replaceChildren(img);
    }

    /** The name in its area, or under one too small for it, unless it would lie over another. */
    #name(r, e, [x, y, w, h], taken) {
        const { atlas, selected } = this.page;
        const on = r === selected;
        e.hidden = w < 36 && !on;
        if (e.hidden) return;
        const whole = atlas.name(r);
        const under = w < 90 || h < 50;
        // (Short of room, what tells it apart from its neighbours: "Harbour" of "The Isles - Harbour".)
        e.textContent = on || whole.length * 7 + 14 < w ? whole : whole.split(/ - |: /).pop();
        const most = on ? 320 : under ? Math.max(w + 30, 60) : w - 8;
        const top = under ? y + h + 3 : y + 4;
        Object.assign(e.style, { left: `${x + (under ? 0 : 4)}px`, top: `${top}px`, maxWidth: `${most}px` });
        e.classList.toggle('on', on);
        const wide = Math.min(e.textContent.length * 7 + 14, most);
        const over = taken.some(t => x < t[2] && t[0] < x + wide && top < t[3] && t[1] < top + 20);
        if (over && !on) e.hidden = true;
        else taken.push([x, top, x + wide, top + 20]);
    }

    #shelves() {
        for (const t of this.titles) {
            const [x, y] = this.pixel([t.x, t.y]);
            const w = t.w * this.k;
            t.e.hidden = t.big ? w < 60 : w < 110 || this.k < 0.2;
            const up = t.big ? (this.k < 0.3 ? 28 : 52) : 23;
            Object.assign(t.e.style, { left: `${x}px`, top: `${y - up}px`, maxWidth: `${Math.max(w, t.big ? 90 : 0)}px` });
        }
    }

    /** The ways: a line between areas that don't touch, and a dot at each exit. With many areas in view, only the chosen one's lines. */
    #ways(crowded) {
        const { atlas, selected, exit, modes } = this.page;
        const { lines } = this;
        lines.textContent = '';
        const far = this.k < 0.16;
        const drawn = new Set();
        const here = r => r in this.pos && !this.tiles.get(r).tile.hidden;
        for (const w of atlas.ways) {
            if (w.by || !w.to || w.from === w.to || !(w.from in this.pos) || !(w.to in this.pos)) continue;
            const on = w.from === selected || w.to === selected;
            if (!on && !w.changed && (far || crowded || !here(w.from) || !here(w.to))) continue;
            const [a, b] = [this.pixel(this.spot(w.from, w.at)), this.pixel(this.spot(w.to, w.lands))];
            if (Math.hypot(a[0] - b[0], a[1] - b[1]) < Math.max(26, 30 * this.k)) continue;
            const key = [w.from, w.to].sort().join();
            if (drawn.has(key) && !on && !w.changed) continue;
            drawn.add(key);
            svg('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: `${on ? 'on' : ''}${w.changed ? ' changed' : ''}` }, lines);
        }
        for (const q of gathered(
            atlas.ways,
            r => (r in this.pos ? r : null),
            r => r === selected,
        )) {
            if (!modes[q.mode]) continue;
            const one = q.there[0] ?? { at: q.back[0].lands, lands: q.back[0].at };
            curve(lines, q, this.pixel(this.spot(q.a, one.at)), this.pixel(this.spot(q.b, one.lands)), 4, 4, { lit: true });
        }
        const r = this.k > 0.9 ? 6 : this.k > 0.45 ? 4.5 : 3.2;
        for (const w of atlas.ways) {
            if (!w.at || !here(w.from)) continue;
            const mine = w.from === selected;
            if (!mine && ((w.by && !modes[modeOf(w.kind)]) || (far && !w.broken && !w.changed && !w.route))) continue;
            const [cx, cy] = this.pixel(this.spot(w.from, w.at));
            const kind = w.changed || w.route ? 'changed' : w.broken ? 'bad' : w.by ? modeOf(w.kind) : w.to in this.pos ? '' : 'in';
            const at = exit?.area === w.from && `${exit.at}` === `${w.at}` ? ' at' : '';
            const dot = svg('circle', { cx, cy, r, class: `${kind}${at}` }, lines);
            const leads = w.to === w.from ? 'Leads to another spot in this area' : `${w.who ? `${w.who}, to` : 'To'} ${atlas.name(w.to)}`;
            svg('title', {}, dot, w.broken ? `Broken: leads to "${w.linked_to}"` : leads);
            dot.onclick = () => {
                if (this.page.moved) return;
                if (w.to && w.to !== w.from) this.page.pick(w.to, { go: true });
                else this.page.pick(w.from, { exit: { area: w.from, at: w.at } });
            };
        }
    }

    /** Shows every area. */
    fit() {
        const all = Object.keys(this.pos);
        if (!all.length) return;
        const { atlas } = this.page;
        const over = this.titles.some(t => t.big) ? 150 : 26;
        const west = Math.min(...all.map(r => this.pos[r][0]));
        const north = Math.min(...all.map(r => this.pos[r][1])) - over;
        const east = Math.max(...all.map(r => this.pos[r][0] + atlas.size(r)[0]));
        const south = Math.max(...all.map(r => this.pos[r][1] + atlas.size(r)[1]));
        const { clientWidth: w, clientHeight: h } = this.box;
        this.k = Math.max(SMALLEST, Math.min((w - 60) / (east - west), (h - 150) / (south - north), 4));
        this.x = w / 2 - ((west + east) / 2) * this.k;
        this.y = h / 2 - ((north + south) / 2) * this.k;
    }

    /** Brings area `r` into view, or its point `at` (metres). */
    show(r, at) {
        const { clientWidth: w, clientHeight: h } = this.box;
        const [x, y] = this.spot(r, at);
        const near = Math.min(1.2, 300 / Math.max(...this.page.atlas.size(r)));
        const [px, py] = this.pixel([x, y]);
        if (this.k < near * 0.35) this.k = near;
        else if (px > 40 && py > 60 && px < w - 40 && py < h - 60) return;
        this.x = w / 2 - x * this.k;
        this.y = h / 2 - y * this.k;
    }

    /** Zooms by `f` round the pixel (x, y). */
    zoom(f, x, y) {
        const k = Math.max(SMALLEST, Math.min(LARGEST, this.k * f));
        this.x = x - ((x - this.x) * k) / this.k;
        this.y = y - ((y - this.y) * k) / this.k;
        this.k = k;
    }

    /** Takes hold of area `r` to move it, with every area joined to it when `all`. */
    lift(r, all) {
        const group = all && this.page.atlas.group(r);
        const areas = group ? group.areas.filter(a => a in this.pos) : [r];
        for (const a of areas) this.tiles.get(a).tile.classList.add('lift');
        this.held = { areas, near: null, from: Object.fromEntries(areas.map(a => [a, this.pos[a]])) };
    }

    /** Moves what is held by (x, y) pixels from where it was; near another area their edges catch, so the two meet exactly. */
    carry(x, y) {
        const { areas, from } = this.held;
        const put = by => {
            for (const r of areas) this.pos[r] = [from[r][0] + x / this.k + by[0], from[r][1] + y / this.k + by[1]];
        };
        put([0, 0]);
        const { near, by } = snapped(this.page.atlas, this.pos, areas, Math.max(20, 16 / this.k));
        put(by);
        if (this.held.near !== near) this.#light(near);
    }

    /** Lets go: `{ areas, near, spots }`, each spot in metres east and north of `near`'s south-west corner. */
    release() {
        const { areas, near } = this.held;
        this.#light(null);
        for (const r of areas) this.tiles.get(r).tile.classList.remove('lift');
        this.held = null;
        return { areas, near, spots: near ? this.spots(areas, near) : null };
    }

    /** Where each of `areas` is now, in metres east and north of `near`'s south-west corner. */
    spots(areas, near) {
        const south = r => this.pos[r][1] + this.page.atlas.size(r)[1];
        return Object.fromEntries(areas.map(r => [r, [this.pos[r][0] - this.pos[near][0], south(near) - south(r)]]));
    }

    #light(near) {
        if (this.held.near) this.tiles.get(this.held.near).tile.classList.remove('near');
        if (near) this.tiles.get(near).tile.classList.add('near');
        this.held.near = near;
    }
}
