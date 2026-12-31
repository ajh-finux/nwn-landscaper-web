// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The world map: a pin for each spot areas are at, and the ships, portals and climbs between them. A pin is degrees on a planet, or
// kilometres on a flat world (atlas.js `flat`).

import { curve, gathered, svg } from './lines.js';

const WIDE = 1800; // units the map has across at zoom 1
const LARGEST = 12;
const SMALLEST = 0.2;
const AN_EMPTY_WORLD = 1000; // km a flat map with no pins shows across

export class WorldMap {
    /** `page` as page.js makes it; `lines` is the SVG the map is drawn in. */
    constructor(page, lines) {
        Object.assign(this, { page, lines, x: 0, y: 0, k: 1, spots: [], unit: 1, fitted: false, room: [0, 0] });
    }

    /** Gathers the pins again, from the atlas. */
    build() {
        const { atlas, within } = this.page;
        const at = new Map();
        for (const r in atlas.areas) {
            const pin = within(r) && atlas.pin(r);
            if (!pin) continue;
            const key = keyOf(pin);
            if (!at.has(key)) at.set(key, { key, pin, areas: [] });
            at.get(key).areas.push(r);
        }
        // (The scale it was opened at, else the first pin put down would move under the pointer.)
        if (atlas.flat && !this.fitted) {
            const far = [...at.values()].flatMap(s => [Math.abs(s.pin.x), Math.abs(s.pin.y)]);
            this.unit = WIDE / Math.max(...(far.length ? far.map(n => n * 2.4) : [AN_EMPTY_WORLD]), 1);
        }
        this.spots = [...at.values()].sort((a, b) => b.areas.length - a.areas.length);
        for (const s of this.spots) {
            s.xy = this.xy(s.pin);
            s.areas.sort((a, b) => !atlas.outdoor(a) - !atlas.outdoor(b) || atlas.byName(a, b));
        }
    }

    /** Where `pin` is on the map, in its units. */
    xy(pin) {
        return 'x' in pin ? [pin.x * this.unit, -pin.y * this.unit] : [(pin.lon + 180) * 5, (90 - pin.lat) * 5];
    }

    /** The pin at the map's (x, y), to what a pixel shows. */
    pinAt([x, y]) {
        const step = 10 ** Math.floor(Math.log10(1 / (this.page.atlas.flat ? this.unit : 5) / this.k));
        const round = n => Number((Math.round(n / step) * step).toPrecision(9));
        if (this.page.atlas.flat) return { x: round(x / this.unit), y: round(-y / this.unit) };
        const held = (n, most) => Math.max(-most, Math.min(most, round(n)));
        return { lat: held(90 - y / 5, 90), lon: held(x / 5 - 180, 180) };
    }

    pixel([x, y]) {
        return [x * this.k + this.x, y * this.k + this.y];
    }

    /** The map's (x, y) at a pixel of the view. */
    under(x, y) {
        return [(x - this.x) / this.k, (y - this.y) / this.k];
    }

    /** The spot area `r` is pinned at. */
    spotOf(r) {
        const pin = r && this.page.atlas.pin(r);
        return pin ? this.spots.find(s => s.key === keyOf(pin)) : undefined;
    }

    draw() {
        const { atlas, selected, trip, modes, arranging, within } = this.page;
        const { lines } = this;
        this.room = [lines.clientWidth, lines.clientHeight]; // (once: areamap.js draw())
        lines.textContent = '';
        this.#grid();
        const mine = this.spotOf(selected);
        const radius = s => Math.min(16, Math.max(5, Math.min(7, 3 + this.k * 1.4) * Math.sqrt(Math.min(9, 0.7 + s.areas.length * 0.3))));
        const at = new Map(this.spots.map(s => [s.key, s]));
        const shown = selected && atlas.shownPin(selected);
        const here = shown && keyOf(shown);
        const endOf = r => {
            const pin = atlas.shownPin(r);
            return pin && at.has(keyOf(pin)) ? keyOf(pin) : null;
        };
        const routes = gathered(atlas.ways, endOf, within).filter(q => modes[q.mode] || q.key === trip?.key);
        const lit = q => (trip ? q.key === trip.key : !!here && (q.a === here || q.b === here));
        const some = routes.some(lit);
        const port = new Map();
        for (const q of routes) if (q.mode !== 'foot') for (const e of [q.a, q.b]) if (port.get(e) !== 'ship') port.set(e, q.mode);
        // (Not while arranging: a curve under the pointer would be taken for the pin.)
        if (!arranging) {
            for (const q of routes.sort((a, b) => lit(a) - lit(b))) {
                const [a, b] = [at.get(q.a), at.get(q.b)];
                const on = lit(q);
                curve(lines, q, this.pixel(a.xy), this.pixel(b.xy), radius(a), radius(b), {
                    lit: on,
                    dim: some && !on,
                    onClick: () => this.page.moved || this.page.pickTrip(q),
                    title: `${atlas.name(a.areas[0])} ${arrowOf(q)} ${atlas.name(b.areas[0])}`,
                });
            }
        }
        for (const s of this.spots.filter(s => s !== mine).concat(mine ?? [])) this.#pin(s, radius(s), s === mine, port.get(s.key));
        this.#names(mine);
    }

    #pin(s, r, on, port) {
        const { atlas } = this.page;
        const [cx, cy] = this.pixel(s.xy);
        if (cx < -20 || cy < -20 || cx > this.room[0] + 20 || cy > this.room[1] + 20) return;
        const dot = svg('circle', { cx, cy, r, class: `pin ${on ? 'on' : (port ?? '')}` }, this.lines);
        dot.spot = s;
        const more = s.areas.length - 1;
        svg('title', {}, dot, `${atlas.name(s.areas[0])}${more ? ` and ${more} more` : ''}`);
        dot.onclick = () => this.page.moved || this.page.pick(s.areas[0]);
        dot.ondblclick = () => {
            this.page.setView('areas');
            this.page.pick(s.areas[0], { go: true });
        };
    }

    /** Lines every 10 degrees, or every round number of kilometres that leaves them 60 pixels apart or more, with one's length written. */
    #grid() {
        const [w, h] = this.room;
        const line = (a, b) => svg('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'grid' }, this.lines);
        if (!this.page.atlas.flat) {
            for (let i = -180; i <= 180; i += 10) {
                const pixel = (lat, lon) => this.pixel(this.xy({ lat, lon }));
                line(pixel(90, i), pixel(-90, i));
                if (Math.abs(i) <= 90) line(pixel(i, -180), pixel(i, 180));
            }
            return;
        }
        const a_km = this.unit * this.k;
        const ten = 10 ** Math.floor(Math.log10(60 / a_km));
        const km = [1, 2, 5, 10].map(n => n * ten).find(n => n * a_km >= 60);
        const step = km * a_km;
        for (let x = this.x % step; x < w; x += step) line([x, 0], [x, h]);
        for (let y = this.y % step; y < h; y += step) line([0, y], [w, y]);
        svg('text', { x: w - 12, y: h - 12, 'text-anchor': 'end' }, this.lines, `A square is ${km} km`);
    }

    /** Names where they cover no other: the chosen area's, the regions', then each pin's. */
    #names(mine) {
        const { atlas, region } = this.page;
        const [w, h] = this.room;
        const taken = [];
        const put = (xy, text, big) => {
            const long = text.length * (big ? 9.4 : 7.2);
            const [x, y] = this.pixel(xy);
            for (const [left, base] of big
                ? [[x - long / 2, y - 12]]
                : [
                      [x + 11, y + 4],
                      [x - long - 11, y + 4],
                  ]) {
                const box = [left - 4, base - (big ? 18 : 14), left + long, base + 5];
                const free = !taken.some(t => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3]);
                if (box[0] < 0 || box[1] < 0 || box[2] > w || box[3] > h || !free) continue;
                taken.push(box);
                svg('text', { x: left, y: base, class: big ? 'big' : '' }, this.lines, text);
                return;
            }
        };
        if (mine) put(mine.xy, atlas.name(this.page.selected));
        if (region === null) {
            const by = Map.groupBy(
                this.spots.filter(s => atlas.region(s.areas[0])),
                s => atlas.region(s.areas[0]),
            );
            for (const [id, spots] of by) {
                const xs = spots.map(s => s.xy[0]).sort((a, b) => a - b);
                put([xs[xs.length >> 1], Math.min(...spots.map(s => s.xy[1]))], atlas.regionName(id), true);
            }
        }
        if (this.k > 1.5 || region !== null || this.spots.length < 60)
            for (const s of this.spots) if (s !== mine) put(s.xy, atlas.name(s.areas[0]).split(/ - |: /)[0]);
    }

    /** Shows every pin. */
    fit() {
        const { clientWidth: w, clientHeight: h } = this.lines;
        const half = WIDE / 2;
        const all = this.spots.length
            ? this.spots.map(s => s.xy)
            : this.page.atlas.flat
              ? [
                    [-half, -half / 2],
                    [half, half / 2],
                ]
              : [
                    [0, 0],
                    [WIDE, half],
                ]; // prettier-ignore
        const [west, east] = [Math.min(...all.map(p => p[0])) - 60, Math.max(...all.map(p => p[0])) + 60];
        const [north, south] = [Math.min(...all.map(p => p[1])) - 60, Math.max(...all.map(p => p[1])) + 60];
        this.k = Math.max(SMALLEST, Math.min(w / (east - west), h / (south - north), 6));
        this.x = w / 2 - ((west + east) / 2) * this.k;
        this.y = h / 2 - ((north + south) / 2) * this.k;
        this.fitted = true;
    }

    /** Brings area `r`'s pin into view. */
    show(r) {
        const spot = this.spotOf(r);
        if (!spot) return;
        const { clientWidth: w, clientHeight: h } = this.lines;
        const [x, y] = this.pixel(spot.xy);
        if (x > 60 && y > 60 && x < w - 60 && y < h - 60) return;
        this.x += w / 2 - x;
        this.y += h / 2 - y;
    }

    /** Zooms by `f` round the pixel (x, y). */
    zoom(f, x, y) {
        const k = Math.max(SMALLEST, Math.min(LARGEST, this.k * f));
        this.x = x - ((x - this.x) * k) / this.k;
        this.y = y - ((y - this.y) * k) / this.k;
        this.k = k;
    }
}

const keyOf = pin => Object.values(pin).join();

/** Which way gathered ways go, as an arrow. */
export const arrowOf = q => (q.there.length && q.back.length ? '⇄' : q.there.length ? '→' : '←');
