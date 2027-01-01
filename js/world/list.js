// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The list beside the maps: every area, the inside ones under the outdoor one they belong to, the problems the module has, and the
// exits and routes changed here that it doesn't have yet.

import { $, el } from '../dom.js';
import { isFault } from './atlas.js';
import { exitName } from './arrive.js';
import { putBack, takenOut } from './edits.js';
import { TRAVEL } from './routes.js';

/** The kinds of finding, in the order they are listed. */
const KINDS = {
    unresolved: 'Leads nowhere',
    ambiguous: 'Could lead to more than one place',
    overlap: 'Lies over another area',
    case: 'Capitals differ',
    wrong_kind: 'Says door, is a waypoint, or the reverse',
    one_way: 'One way only',
    unreachable: 'No door or path leads there',
    unlisted: "Not in the module's own list",
};

const MOST_FOUND = 300;
const TABS = ['areas', 'problems', 'changes'];

/** A button for area `r`, which chooses it; `extra` is written small beside its name. */
export function areaButton(page, r, extra = page.atlas.twin(r)) {
    const b = el(
        'button',
        { type: 'button', className: 'row' },
        page.atlas.name(r),
        extra ? ' ' : null,
        extra ? el('small', {}, extra) : null,
    );
    b.dataset.area = r;
    b.classList.toggle('on', r === page.selected);
    b.onclick = e => {
        // (in a summary: not opening and closing it too)
        e.preventDefault();
        page.pick(r, { go: true });
    };
    return b;
}

export class List {
    constructor(page) {
        this.page = page;
        /** The parts left open. */
        this.open = new Set();
        /** `areas`, `problems` or `changes`. */
        this.tab = 'areas';
        $('find').oninput = () => page.atlas && this.draw();
        for (const tab of TABS) {
            $(`${tab}Tab`).onclick = () => {
                this.tab = tab;
                if (page.atlas) this.draw();
            };
        }
    }

    draw() {
        const { atlas, within } = this.page;
        const box = $('list');
        const top = box.scrollTop;
        const words = $('find').value.trim().toLowerCase();
        const areas = Object.keys(atlas.areas).filter(within);
        const findings = atlas.findings.filter(f => within(f.area));
        const faults = findings.filter(isFault).length;
        const waiting = atlas.changes.length + atlas.routes.length;
        if (!waiting && this.tab === 'changes') this.tab = 'areas';
        for (const tab of TABS) $(`${tab}Tab`).setAttribute('aria-pressed', tab === this.tab);
        $('problemsTab').textContent = faults ? `Problems (${faults})` : 'Problems';
        $('changesTab').hidden = !waiting;
        $('changesTab').textContent = `Changes (${waiting})`;
        const shown = {
            problems: () => this.#problems(findings, words),
            changes: () => this.#changes(words),
            areas: () => (words ? this.#found(areas, words) : this.#all(areas)),
        };
        box.replaceChildren(...shown[this.tab]());
        box.scrollTop = top;
    }

    /** Marks the chosen area's row, and brings it into view. */
    mark() {
        const box = $('list');
        for (const b of box.querySelectorAll('.row.on')) b.classList.remove('on');
        const { selected, atlas } = this.page;
        if (!selected) return;
        const find = () => box.querySelector(`[data-area="${CSS.escape(selected)}"]`);
        // (Its row is there once what it is inside of is open.)
        if (!find() && this.tab === 'areas' && atlas.inside[selected]) this.draw();
        const row = find();
        row?.classList.add('on');
        row?.scrollIntoView({ block: 'nearest' });
    }

    /** The areas whose name or resref has `words`, or with an exit whose tag, or the tag it leads to, does. */
    #found(areas, words) {
        const { atlas } = this.page;
        const tagged = new Set(
            atlas.ways.filter(w => `${w.tag ?? ''}\n${w.linked_to ?? ''}`.toLowerCase().includes(words)).map(w => w.from),
        );
        const found = areas
            .filter(r => atlas.name(r).toLowerCase().includes(words) || r.includes(words) || tagged.has(r))
            .sort(atlas.byName);
        const more = found.length - MOST_FOUND;
        return [
            el('h2', {}, `${found.length} of ${areas.length} areas`),
            ...found.slice(0, MOST_FOUND).map(r => areaButton(this.page, r)),
            ...(more > 0 ? [el('p', { className: 'soft' }, `And ${more} more: type more of the name.`)] : []),
        ];
    }

    #all(areas) {
        const { atlas, selected } = this.page;
        const inside = Map.groupBy(Object.keys(atlas.inside), r => atlas.inside[r]);
        const rows = areas
            .filter(r => atlas.outdoor(r))
            .sort(atlas.byName)
            .map(r => {
                const kids = inside.get(r)?.sort(atlas.byName);
                if (!kids) return areaButton(this.page, r);
                const summary = areaButton(this.page, r, `${kids.length} inside`);
                return this.#part(r, summary, kids, k => areaButton(this.page, k), kids.includes(selected));
            });
        const lost = atlas.adrift.filter(r => areas.includes(r)).sort(atlas.byName);
        return [
            el('h2', {}, 'Outdoors, with what is inside'),
            ...rows,
            ...(lost.length
                ? [el('h2', {}, 'Inside, with no way out to an outdoor area'), ...lost.map(r => areaButton(this.page, r))]
                : []),
        ];
    }

    #problems(findings, words) {
        const { atlas, exit } = this.page;
        const some = findings.filter(f => `${f.text}\n${atlas.name(f.area)}\n${f.area}\n${f.tag ?? ''}`.toLowerCase().includes(words));
        const line = f => {
            const b = el('button', { type: 'button', className: 'row' }, atlas.name(f.area), el('br'), el('small', {}, f.text));
            b.classList.toggle('bad', isFault(f));
            b.classList.toggle('on', f === exit);
            b.onclick = () => this.page.pick(f.area, { go: true, exit: f });
            return b;
        };
        const piles = (id, list) =>
            Object.entries(KINDS).flatMap(([kind, title]) => {
                const of = list.filter(f => f.kind === kind);
                return of.length ? [this.#part(`${id} ${kind}`, `${title} (${of.length})`, of, line, !!words || of.length < 6)] : [];
            });
        const faults = some.filter(isFault);
        const notes = some.filter(f => !isFault(f) && !f.meant);
        const meant = some.filter(f => f.meant);
        return [
            el('h2', {}, faults.length ? 'Broken' : 'Nothing broken'),
            ...(faults.length > 12 ? piles('fault', faults) : faults.map(line)),
            ...(notes.length ? [el('h2', {}, 'Worth a look, often meant'), ...piles('note', notes)] : []),
            ...(meant.length ? [el('h2', {}, 'Marked as meant'), this.#part('meant', `All (${meant.length})`, meant, line, false)] : []),
        ];
    }

    /** The exits led elsewhere and the new routes, each with a way to put it back. */
    #changes(words) {
        const { atlas } = this.page;
        const some = (list, name) =>
            list
                .filter(c => [c.area, atlas.name(c.area), c.into, atlas.name(c.into), c[name]].join('\n').toLowerCase().includes(words))
                .sort((a, b) => atlas.byName(a.area, b.area));
        const [exits, routes] = [some(atlas.changes, 'tag'), some(atlas.routes, 'name')];
        const soft = text => el('p', { className: 'soft' }, text);
        return [
            soft('The module itself is as it was.'),
            ...(exits.length
                ? [
                      el('h2', {}, 'Exits led elsewhere'),
                      soft('Your copies in the Landscaper get these when you open them from here.'),
                      ...exits.map(c => this.#exit(c)),
                  ]
                : []),
            ...(routes.length ? [el('h2', {}, 'New ship and portal routes'), ...routes.map(q => this.#route(q))] : []),
        ];
    }

    #route(q) {
        const { page } = this;
        const { atlas } = page;
        const was = q.was ? `before: ${atlas.name(q.was)}` : q.says && `“${q.says}”`;
        const b = el(
            'button',
            { type: 'button', className: 'row', disabled: !(q.area in atlas.areas) },
            `${atlas.name(q.area)} → ${atlas.name(q.into)}`,
            el('br'),
            el('small', {}, `${q.name}, ${TRAVEL[q.mode].by}, ${q.stale ? `does nothing: ${q.stale}` : was}`),
        );
        b.classList.toggle('bad', !!q.stale);
        b.onclick = () => page.pick(q.area, { go: true, exit: { area: q.area, at: q.at } });
        const drop = el('button', { type: 'button', className: 'mini', textContent: 'Take out' });
        drop.setAttribute('aria-label', `Take out the route by ${q.name} to ${atlas.name(q.into)}`);
        drop.onclick = () => page.edit(takenOut(atlas, q.id), page.selected);
        return el('div', { className: 'with' }, b, drop);
    }

    #exit(c) {
        const { page } = this;
        const { atlas } = page;
        const before = c => {
            if (c.had.length) return `before: ${c.had.map(r => atlas.name(r)).join(' or ')}`;
            return c.was ? `before: “${c.was}”, which is nowhere` : 'before: nowhere';
        };
        const from = c.area in atlas.areas;
        const b = el(
            'button',
            { type: 'button', className: 'row', disabled: !from },
            `${atlas.name(c.area)} → ${atlas.name(c.into)}`,
            el('br'),
            el('small', {}, `${exitName(c)}, ${c.stale ? `does nothing: ${c.stale}` : before(c)}`),
        );
        b.classList.toggle('bad', !!c.stale);
        b.onclick = () => page.pick(c.area, { go: true, exit: { area: c.area, at: c.at } });
        const drop = el('button', { type: 'button', className: 'mini', textContent: 'Put back' });
        drop.setAttribute('aria-label', `Put back ${exitName(c)} in ${atlas.name(c.area)}`);
        drop.onclick = () => page.edit(putBack(atlas, c), page.selected);
        return el('div', { className: 'with' }, b, drop);
    }

    /** `things` under a `summary` that opens and closes; their rows (`row(thing)`) are made once it is opened. */
    #part(id, summary, things, row, open) {
        const part = el('details', {}, el('summary', {}, summary));
        const fill = () => part.childElementCount < 2 && part.append(...things.map(row));
        part.open = open || this.open.has(id);
        if (part.open) fill();
        part.ontoggle = () => {
            if (part.open) this.open.add(id);
            else this.open.delete(id);
            if (part.open) fill();
        };
        return part;
    }
}
