// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What the page says of the area or route chosen: its picture, where it leads, what is wrong with it, the way into the Landscaper,
// and while arranging what the world file says of it.

import { $, el } from '../dom.js';
import { api, failure, json } from '../api.js';
import { IN_APP } from '../desktop.js';
import { howOf, isFault, MODES, modeOf, priceOf } from './atlas.js';
import { exitName } from './arrive.js';
import { idFor, joined, keepGroup, putBack, takenOut } from './edits.js';
import { areaButton } from './list.js';
import { TRAVEL } from './routes.js';
import { capital } from './scene.js';
import { arrowOf } from './worldmap.js';

const FEW = 40; // rows before "Show all"
const SMALLEST_SIDE = 3; // tiles the Landscaper takes
const LARGEST_SIDE = 32;
const KIND = { surface: 'outdoors', interior: 'inside', underground: 'underground' };

const soft = text => el('p', { className: 'soft' }, text);
const button = (text, onclick, className = '') => el('button', { type: 'button', textContent: text, onclick, className });

/** `list`'s rows, the first FEW at once. */
function many(list, row) {
    const rows = list.slice(0, FEW).map(row);
    if (list.length > FEW) {
        const more = button(`Show all ${list.length}`, () => more.replaceWith(...list.slice(FEW).map(row)), 'mini');
        rows.push(more);
    }
    return rows;
}

/** A name the Landscaper takes for area `resref`'s copy (1 to 9 of a-z, 0-9 and _) that none of `taken` has. */
export function copyName(resref, taken) {
    const name = resref.replace(/[^a-z0-9_]/g, '').slice(0, 9) || 'area';
    for (let n = 2; ; n++) {
        const free = n === 2 ? name : name.slice(0, 9 - `${n - 1}`.length) + (n - 1);
        if (!taken.includes(free)) return free;
    }
}

export class Details {
    constructor(page) {
        this.page = page;
    }

    draw() {
        const { selected, trip } = this.page;
        const box = $('details');
        box.replaceChildren(...(selected ? this.#area(selected) : trip ? this.#trip(trip) : this.#module()).filter(Boolean));
        box.scrollTop = 0;
    }

    /** Puts the chosen area's picture in once it is drawn. */
    picture() {
        const place = $('areaPicture');
        if (place && this.page.selected) place.replaceWith(this.#picture(this.page.selected));
    }

    #picture(r) {
        const url = this.page.pictures.get(r, 'medium');
        if (url) return el('img', { id: 'areaShot', src: url, alt: `${this.page.atlas.name(r)} from above` });
        const text = url === null ? 'Its picture is being drawn…' : "Its picture can't be drawn.";
        return el('p', { id: 'areaPicture', className: 'soft', textContent: text });
    }

    #module() {
        const { atlas, within } = this.page;
        const bad = text => el('p', { className: 'bad' }, text);
        const unpinned = atlas.pinned ? Object.keys(atlas.areas).filter(r => within(r) && !atlas.pin(r)) : [];
        return [
            el('h2', {}, 'Choose an area'),
            el('p', { className: 'soft' }, 'Click one on the map or in the list to see where it leads and to open it in the Landscaper.'),
            atlas.missingHaks.length &&
                bad(`Not found on this machine, so pictures may be short of something: ${atlas.missingHaks.join(', ')}.`),
            atlas.lost.length && bad(`In the module's list of areas, but with no files: ${atlas.lost.join(', ')}.`),
            atlas.gone.length && bad(`In the world file, but no longer in the module: ${atlas.gone.join(', ')}.`),
            unpinned.length && el('h3', {}, `Not on the world map (${unpinned.length})`),
            ...many(unpinned.sort(atlas.byName), r => areaButton(this.page, r)),
        ];
    }

    #trip(q) {
        const { atlas } = this.page;
        const names = (ways, end) => [...new Set(ways.map(w => atlas.name(w[end])))].join(', ');
        const one = q.there[0] ?? q.back[0];
        const [a, b] = q.there[0] ? [one.from, one.to] : [one.to, one.from];
        const both = q.there.length && q.back.length;
        const parts = [q.there, q.back]
            .filter(ways => ways.length)
            .flatMap(ways => [
                el('h3', {}, `From ${names(ways, 'from')} to ${names(ways, 'to')}`),
                ...ways.map(w =>
                    el(
                        'div',
                        { className: 'trip' },
                        el('b', {}, this.#who(w)),
                        el('span', { className: 'soft' }, priceOf(w) || (q.mode === 'foot' ? (w.note ?? '') : 'Free')),
                    ),
                ),
            ]);
        const areas = [...new Set([...q.there, ...q.back].flatMap(w => [w.from, w.to]))];
        return [
            el('h2', {}, `${atlas.name(a)} ${arrowOf(q)} ${atlas.name(b)}`),
            el('div', { className: 'soft' }, `${MODES[q.mode].by}, ${both ? 'both ways' : 'one way only'}`),
            ...parts,
            el('h3', {}, 'The areas'),
            ...areas.map(r => areaButton(this.page, r)),
        ];
    }

    #who = w => `${w.who || capital(howOf(w))}${w.count > 1 ? ` (${w.count} of them)` : ''}`;

    #area(r) {
        const { atlas, view, map, world } = this.page;
        const a = atlas.areas[r];
        const region = atlas.region(r);
        const about = [`${r}, ${a.tiles[0]} × ${a.tiles[1]} tiles`, KIND[a.kind], region && atlas.regionName(region)];
        if (r === atlas.start) about.push('the module starts here');
        const spot = world.spotOf(r);
        const inside = Object.keys(atlas.inside).filter(k => atlas.inside[k] === r);
        return [
            el('h2', {}, a.name),
            el('div', { className: 'soft' }, about.filter(Boolean).join(', ')),
            a.error && el('p', { className: 'bad' }, a.error),
            this.#picture(r),
            this.#enter(r),
            this.page.arranging && this.#editor(r),
            ...(view === 'world' && spot?.areas.length > 1
                ? [el('h3', {}, `At this spot (${spot.areas.length})`), ...many(spot.areas, k => areaButton(this.page, k))]
                : []),
            view === 'world' && !spot && el('p', { className: 'soft' }, this.#unpinned(r)),
            atlas.unplaced[r] && el('p', { className: 'soft' }, `Not placed beside other areas. ${atlas.unplaced[r]}`),
            ...(atlas.inside[r] && !(r in map.pos) ? [el('h3', {}, 'Belongs to'), areaButton(this.page, atlas.inside[r])] : []),
            ...this.#findings(r),
            ...this.#travel(r, view === 'world' && spot ? spot.areas : [r]),
            ...this.#ways('Leads to', 'to', w => !w.by && w.from === r && w.to && w.to !== r),
            this.#loose(r),
            ...this.#ways('Reached from', 'from', w => w.to === r && w.from !== r),
            ...(inside.length
                ? [el('h3', {}, `Inside (${inside.length})`), ...many(inside.sort(atlas.byName), k => areaButton(this.page, k))]
                : []),
        ];
    }

    #unpinned(r) {
        const near = this.page.atlas.beside(r);
        return `Not on the world map yet.${near ? ` Its ways are shown at ${this.page.atlas.name(near)}, which it leads to.` : ''}`;
    }

    /** Opening the area in the Landscaper, or importing it there first, under a name of the builder's choice. */
    #enter(r) {
        const { atlas } = this.page;
        const copy = atlas.copies[r];
        const box = el('div', { className: 'enter' });
        if (copy) {
            const open = el('a', {
                className: 'button main',
                id: 'openCopy',
                href: `./?${IN_APP ? 'app&' : ''}area=${encodeURIComponent(copy)}`,
                target: 'landscaper',
            });
            open.textContent = 'Open in the Landscaper';
            const behind = atlas.behind.has(r);
            if (behind) open.onclick = e => this.#bring(e, r, open.href);
            const brings = behind ? ' Opening it from here brings in the exits changed on the map.' : '';
            // (The Landscaper keeps the creatures and placeables it imported as they are.)
            const own = [...new Set(atlas.routes.filter(q => !q.stale && q.area === r).map(q => q.name))];
            const lacks = own.length ? ` The new routes of ${own.join(' and ')} don't show in it: they go into the module you make.` : '';
            box.append(open, el('p', { className: 'soft' }, `Your copy there is called ${copy}.${brings}${lacks}`));
            return box;
        }
        const { tiles } = atlas.areas[r];
        const small = Math.min(...tiles) < SMALLEST_SIDE;
        const go = button('Import into the Landscaper…', () => this.#import(r, box), 'main');
        go.id = 'importArea';
        go.disabled = small || Math.max(...tiles) > LARGEST_SIDE;
        const why = small ? `under ${SMALLEST_SIDE} tiles` : `over ${LARGEST_SIDE} tiles`;
        const text = go.disabled
            ? `The Landscaper doesn't take areas ${why} a side.`
            : 'Makes a copy to work on. The module itself is not changed.';
        box.append(go, el('p', { className: 'soft' }, text));
        return box;
    }

    /** Brings copy of area `r` up to the exits changed on the map, then opens it at `url`. */
    async #bring(e, r, url) {
        e.preventDefault();
        const { page } = this;
        const { atlas } = page;
        // (Opened within the click: a browser stops one that comes later. The app shows the editor's window itself.)
        const editor = IN_APP ? window : window.open('', 'landscaper');
        const res = await api(`/api/world/open?${new URLSearchParams({ module: atlas.module, area: r })}`, { method: 'POST' });
        if (!res.ok) {
            if (editor?.location.href === 'about:blank') editor.close();
            return page.tell(`Not opened: ${await failure(res)}`);
        }
        const { lost, others } = await json(res);
        if (editor) editor.location.href = url;
        else page.tell('Your browser stopped the new tab. Open it again: the changes are in your copy now.');
        if (page.atlas !== atlas) return;
        atlas.behind.delete(r);
        if (page.selected === r) this.draw();
        if (lost.length) page.tell(`Your copy no longer has ${lost.map(t => `“${t}”`).join(', ')}, so that was not changed in it.`);
        else if (editor && others.length) {
            page.tell(
                `Your copy has the changed exits. Their other side is in ${others.map(o => atlas.name(o)).join(', ')}: a copy of that needs them too.`,
            );
        }
    }

    async #import(r, box) {
        const { atlas } = this.page;
        const list = await json(await api('/api/areas'));
        if (!box.isConnected) return;
        const taken = (Array.isArray(list) ? list : (list.areas ?? [])).map(a => a.name);
        const name = el('input', { type: 'text', id: 'importName', value: copyName(r, taken), maxLength: 9, spellcheck: false });
        const go = el('button', { type: 'submit', className: 'main', id: 'importGo' }, 'Import');
        const said = el('p', {
            className: 'soft',
            textContent: 'Up to 9 lower case letters, digits or _: every file it makes starts with it.',
        });
        said.setAttribute('role', 'status');
        const form = el('form', {}, el('label', {}, 'Name of your copy', name), go, said);
        form.onsubmit = async e => {
            e.preventDefault();
            for (const field of [name, go]) field.disabled = true;
            said.className = 'soft';
            said.textContent = 'Importing: up to half a minute…';
            const query = new URLSearchParams({ module: atlas.module, area: r, name: name.value.trim() });
            const res = await api(`/api/import?${query}`, { method: 'POST' });
            if (res.ok) {
                // (The answer's own name: an area cut from a canvas goes back into that.)
                const made = await json(res);
                this.page.atlas.copies[r] = made.name ?? name.value.trim();
                const comes = q => !q.stale && q.into === r && q.new;
                if (atlas.changes.some(c => !c.stale && (c.area === r || c.into === r)) || atlas.routes.some(comes)) atlas.behind.add(r);
                if (this.page.atlas === atlas && this.page.selected === r) this.draw();
                return;
            }
            for (const field of [name, go]) field.disabled = false;
            said.className = 'bad';
            said.textContent = await failure(res);
            name.focus();
        };
        box.replaceChildren(form);
        name.select();
    }

    #findings(r) {
        const { atlas, arranging } = this.page;
        const list = atlas.findings.filter(f => f.area === r);
        if (!list.length) return [];
        const row = f => {
            const p = el('p', { className: isFault(f) ? 'bad' : 'soft' }, `${f.text}${f.meant ? ' Marked as meant.' : ''} `);
            if (arranging) {
                const mark = { kind: f.kind, area: r, ...(f.tag && { tag: f.tag }), ...(f.to && { to: f.to }) };
                const edit = f.meant ? { drop: { meant: [mark] } } : { add: { meant: [mark] } };
                p.append(button(f.meant ? 'Not meant after all' : 'This is meant', () => this.page.edit(edit, r), 'mini'));
            }
            const way = atlas.ways.find(w => w.broken && w.from === r && `${w.at}` === `${f.at}` && (w.tag ?? '') === (f.tag ?? ''));
            if (way) p.append(this.#change(way, 'Lead it elsewhere…'));
            return p;
        };
        return [el('h3', {}, 'Worth fixing or checking'), ...many(list, row)];
    }

    /** The ways only scripts make from `from` (area `r`, or every area at its spot of the world map), and what can be added to them. */
    #travel(r, from) {
        const blocks = new Map();
        const trips = this.#trips(r, from, blocks);
        const more = el('div', {});
        const add = Object.keys(TRAVEL).map(mode => button(TRAVEL[mode].add, () => this.page.routes.station(r, mode), 'mini'));
        const { atlas } = this.page;
        this.page.routes
            .crew(r)
            .then(crew => {
                if (this.page.atlas === atlas && this.page.selected === r) this.#crew(r, crew, blocks, more);
            })
            .catch(e => more.append(el('p', { className: 'bad' }, e.message)));
        return [...trips, more, el('div', { className: 'two' }, ...add)];
    }

    /** Gives each of `crew` in area `r` a button for one more route, or says why it can have none. `blocks`: what the map says of them. */
    #crew(r, crew, blocks, more) {
        for (const c of crew) {
            let block = blocks.get(`${r}\n${c.mode}\n${c.name}`);
            if (!block) {
                block = el('div', { className: 'trip' }, el('b', {}, c.name), soft('It leads nowhere the map knows.'));
                more.append(block);
            }
            if (!c.can) {
                block.append(soft(c.why));
                continue;
            }
            const text = c.can === 'move' ? 'Change where it leads…' : 'Add a destination…';
            const add = button(text, () => this.page.routes.add(r, c), 'mini');
            add.setAttribute('aria-label', `${text.slice(0, -1)}: ${c.name}`);
            block.append(add);
        }
    }

    /** Who takes a player where from `from`, by what only scripts make; each one's part goes into `blocks` by area, mode and name. */
    #trips(r, from, blocks) {
        const { atlas, arranging } = this.page;
        const ways = atlas.ways.filter(w => w.by && from.includes(w.from) && w.to !== w.from);
        return Object.keys(MODES).flatMap(mode => {
            const own = ways.filter(w => modeOf(w.kind) === mode);
            if (!own.length) return [];
            const who = Map.groupBy(own, w => `${w.from}\n${this.#who(w)}`);
            const offers = [...who.values()].map(list => {
                const from = list[0].from === r ? '' : `in ${atlas.name(list[0].from)}`;
                const rows = list
                    .sort((a, b) => atlas.byName(a.to, b.to))
                    .map(w => {
                        const back =
                            mode === 'foot' || atlas.ways.some(x => x.by && x.from === w.to && x.to === w.from && modeOf(x.kind) === mode);
                        const b = areaButton(this.page, w.to, [priceOf(w), back ? '' : 'none back'].filter(Boolean).join(', '));
                        if (w.note) b.title = w.note;
                        if (w.route) {
                            const out = button('Take out', () => this.page.edit(takenOut(atlas, w.route), r), 'mini');
                            out.setAttribute('aria-label', `Take out the route to ${atlas.name(w.to)}`);
                            return el('div', { className: 'with' }, b, el('span', { className: 'changed' }, out));
                        }
                        // (One of the module's own captains or portals isn't in the world file.)
                        if (!arranging || w.by !== 'world') return b;
                        const drop = button('Remove', () => this.page.edit({ drop: { ways: [w] } }, r), 'mini');
                        drop.setAttribute('aria-label', `Remove the way to ${atlas.name(w.to)}`);
                        return el('div', { className: 'with' }, b, drop);
                    });
                const block = el(
                    'div',
                    { className: 'trip' },
                    el('b', {}, this.#who(list[0])),
                    el('span', { className: 'soft' }, from),
                    ...rows,
                );
                blocks.set(`${list[0].from}\n${mode}\n${list[0].who}`, block);
                return block;
            });
            return [el('h3', {}, MODES[mode].by), ...offers];
        });
    }

    #ways(title, end, mine) {
        const { atlas } = this.page;
        const by = Map.groupBy(atlas.ways.filter(mine), w => w[end]);
        if (!by.size) return [];
        const how = w => (w.by ? howOf(w) : w.kind === 'door' ? 'by a door' : 'on foot');
        const row = r => {
            const ways = by.get(r);
            const text = [...new Set(ways.map(how))].join(' and ');
            const b = areaButton(this.page, r, `${text}${ways.length > 1 ? `, ${ways.length} ways` : ''}`);
            b.title = ways.map(w => w.note || w.tag || '').join('\n');
            if (end === 'from') return b;
            if (ways.length === 1) return el('div', { className: 'with' }, b, this.#change(ways[0]));
            const each = ways.map(w => el('div', { className: 'each soft' }, `${exitName(w)} `, this.#change(w)));
            return el('div', {}, b, ...each);
        };
        return [el('h3', {}, title), ...many([...by.keys()].sort(atlas.byName), row)];
    }

    /** The buttons to lead exit `w` elsewhere, and to put it back when it has been. */
    #change(w, text = 'Change…') {
        const { page } = this;
        const lead = button(text, () => page.lead(w.from, w), 'mini');
        lead.setAttribute('aria-label', `Change where ${exitName(w)} leads`);
        const change = page.atlas.changeOf(w);
        if (!change) return lead;
        const back = button('Put back', () => page.edit(putBack(page.atlas, change), w.from), 'mini');
        back.setAttribute('aria-label', `Put back where ${exitName(w)} leads`);
        return el('span', { className: 'changed' }, lead, back);
    }

    /** Doors and transitions that lead nowhere yet, read when they are asked for. */
    #loose(r) {
        const { page } = this;
        const box = el('div', {});
        const ask = button(
            'Lead a door that goes nowhere…',
            async () => {
                ask.disabled = true;
                let list;
                try {
                    list = await page.arrive.loose(r);
                } catch (e) {
                    return box.replaceChildren(el('p', { className: 'bad' }, e.message));
                }
                // (One led somewhere on the map is among the ways.)
                const led = s => page.atlas.ways.some(w => !w.by && w.from === r && w.kind === s.kind && w.n === s.n);
                const rows = list
                    .filter(s => !led(s))
                    .map(s => {
                        const at = `${Math.round(s.at[0])}, ${Math.round(s.at[1])}`;
                        const b = el(
                            'button',
                            { type: 'button', className: 'row' },
                            `${exitName(s)} `,
                            el('small', {}, [s.name, `at ${at}`].filter(Boolean).join(', ')),
                        );
                        b.onclick = () => page.lead(r, s);
                        return b;
                    });
                const none = el('p', { className: 'soft' }, 'Every door and transition here leads somewhere.');
                box.replaceChildren(el('h3', {}, 'Leads nowhere yet'), ...(rows.length ? many(rows, b => b) : [none]));
            },
            'mini',
        );
        box.append(ask);
        return box;
    }

    /** What the world file says of area `r`, to change. */
    #editor(r) {
        const { page } = this;
        const { atlas } = page;
        const { regions, places } = atlas.world;
        const said = atlas.said(r);
        const group = atlas.group(r);
        const name = atlas.name(r);
        const box = el('div', { className: 'editor' });
        const field = (label, value, set, offers = []) => {
            const input = el('input', { type: 'text', value });
            if (offers.length) {
                const list = el('datalist', { id: `offers${box.childElementCount}` }, ...offers.map(o => el('option', { value: o })));
                input.setAttribute('list', list.id);
                box.append(list);
            }
            input.onchange = () => set(input.value.trim());
            box.append(el('label', {}, label, input));
        };
        const action = (text, act) => box.append(button(text, act));
        const own = atlas.region(r);
        field(
            'Region',
            own ? atlas.regionName(own) : '',
            text => {
                if (!text) return page.edit({ areas: { [r]: { region: null } } }, r);
                const id = Object.keys(regions).find(k => atlas.regionName(k).toLowerCase() === text.toLowerCase());
                const made = id ?? idFor(text, regions);
                return page.edit({ regions: id ? {} : { [made]: { name: text } }, areas: { [r]: { region: made } } }, r);
            },
            Object.keys(regions).map(k => atlas.regionName(k)),
        );
        if (group) {
            const label = group.place ? 'Name of this place' : 'Name these areas as one place';
            field(label, places[group.place]?.name ?? '', text => {
                if (!text) return this.draw();
                return page.edit(group.place ? { places: { [group.place]: { name: text } } } : keepGroup(atlas, group, text).edit, r);
            });
        }
        if (atlas.outdoor(r)) {
            action('Put it beside another area…', () =>
                page.askArea(`Click the area ${name} lies beside, on the map or in the list.`, o => {
                    const near = atlas.inside[o] ?? o;
                    if (near === r || !atlas.outdoor(near)) return page.tell('Choose another outdoor area.');
                    // (On its east side, the south edges level: arrow keys and dragging move it from there.)
                    return page.edit(joined(atlas, [r], near, { [r]: [atlas.size(near)[0], 0] }), r);
                }),
            );
        }
        if (said.place) action('Let its exits decide where it lies', () => page.edit({ areas: { [r]: { place: null, at: null } } }, r));
        if (atlas.areas[r].kind === 'interior') {
            action(atlas.inside[r] ? 'Belongs to another area…' : 'Say what it belongs to…', () =>
                page.askArea(`Click the area ${name} belongs to, on the map or in the list.`, o => {
                    const home = atlas.outdoor(o) ? o : atlas.inside[o];
                    if (!home || home === r) return page.tell('Choose an outdoor area.');
                    return page.edit({ areas: { [r]: { inside: home, place: null, at: null } } }, r);
                }),
            );
        }
        action('Add a way scripts make…', () =>
            page.askArea(`Click where a ship, portal or script takes a player from ${name}.`, o =>
                o === r ? page.tell('Choose another area.') : this.#newWay(box, r, o),
            ),
        );
        action(atlas.ownPin(r) ? 'Move its pin…' : 'Put it on the world map…', () => {
            page.setView('world');
            page.askSpot(`Click where ${name} is in the world.`, pin => page.edit({ areas: { [r]: { pin } } }, r));
        });
        if (said.pin) action('Take it off the world map', () => page.edit({ areas: { [r]: { pin: null } } }, r));
        return box;
    }

    /** Asks what takes a player from `r` to `o`, in the editor. */
    #newWay(box, r, o) {
        const kinds = [
            ['ship', 'Ship'],
            ['portal', 'Portal'],
            ['climb', 'Climb, swim or jump'],
            ['passage', 'Ladder, hole or tunnel'],
            ['hidden', 'Hidden passage'],
            ['script', 'Another script'],
        ];
        const kind = el('select', {}, ...kinds.map(([value, text]) => el('option', { value, textContent: text })));
        const who = el('input', { type: 'text' });
        const form = el(
            'form',
            {},
            el('label', {}, `What takes a player to ${this.page.atlas.name(o)}?`, kind),
            el('label', {}, 'Who or what, if it has a name', who),
            el('p', { className: 'soft' }, "This marks it on the map. It doesn't make the ship or portal in the module."),
            el('button', { type: 'submit', className: 'main' }, 'Add it'),
        );
        form.onsubmit = e => {
            e.preventDefault();
            const called = who.value.trim();
            this.page.edit({ add: { ways: [{ from: r, to: o, kind: kind.value, ...(called && { who: called }) }] } }, r);
        };
        box.append(form);
        kind.focus();
    }
}
