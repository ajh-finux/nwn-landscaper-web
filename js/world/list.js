// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The list beside the maps: every area, the inside ones under the outdoor one they belong to, and the problems the module has.

import { $, el } from '../dom.js';
import { isFault } from './atlas.js';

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
        /** `areas` or `problems`. */
        this.tab = 'areas';
        $('find').oninput = () => page.atlas && this.draw();
        for (const tab of ['areas', 'problems']) {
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
        for (const tab of ['areas', 'problems']) $(`${tab}Tab`).setAttribute('aria-pressed', tab === this.tab);
        $('problemsTab').textContent = faults ? `Problems (${faults})` : 'Problems';
        box.replaceChildren(
            ...(this.tab === 'problems' ? this.#problems(findings, words) : words ? this.#found(areas, words) : this.#all(areas)),
        );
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
