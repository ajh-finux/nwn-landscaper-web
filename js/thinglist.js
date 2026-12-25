// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's list of everything placed in the area (selection.js selectables): grouped by kind with counts, filtered by
// name, tag or resref. A row selects what it names and brings the camera round it; what is selected in the view is lit in the
// list. Only the rows in sight are made, so an area of thousands of placeables scrolls as fast as one of ten.

import { THING_COLOURS, css } from './thingcolours.js';

/** The list's groups, in order: `kind` is the Show menu's tick that hides and shows every row of the group, and only those (none:
 *  the Select tool always shows them). Each group is one tick's whole scope, so a tick never leaves rows of its group shown:
 *  triggers and transitions share one, and placeables put down with Place are Place and Scatter's, which the tool always shows. */
export const LIST_GROUPS = [
    { id: 'creature', label: 'Creatures', kind: 'creature' },
    { id: 'placeable', label: 'Placeables', kind: 'placeable' },
    { id: 'door', label: 'Doors', kind: 'door' },
    { id: 'trigger', label: 'Triggers and transitions', kind: 'trigger' },
    { id: 'encounter', label: 'Encounters', kind: 'encounter' },
    { id: 'waypoint', label: 'Waypoints', kind: 'waypoint' },
    { id: 'sound', label: 'Sounds', kind: 'sound' },
    { id: 'store', label: 'Stores', kind: 'store' },
    { id: 'item', label: 'Items', kind: 'item' },
    { id: 'scenery', label: 'Place and Scatter', kind: null },
];
const GROUP = new Map(LIST_GROUPS.map(g => [g.id, g]));
/** A row's height in pixels: fixed, so the rows in sight follow from the scroll alone. */
export const ROW_HEIGHT = 26;

const text = v => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Which group selectable `s` goes in. */
export function groupOf(s) {
    if (s.kind === 'object') return 'scenery';
    return GROUP.has(s.type) ? s.type : 'placeable';
}

/** Each of `all` (selectables) as the list shows it: `{ identity, group, name, tag, resref, x, y, find }` (`find`: what the filter
 *  looks in, lower case). Sorted by group, then name. */
export function listEntries(all) {
    const order = new Map(LIST_GROUPS.map((g, k) => [g.id, k]));
    const out = all.map(s => {
        const r = s.record,
            resref = text(s.kind === 'object' ? r.model : r.blueprint || r.resref || r.model),
            tag = s.kind === 'object' ? '' : text(r.tag),
            name = (s.kind === 'object' ? '' : text(r.name) || text(r.label)) || tag || resref || s.type,
            group = groupOf(s);
        // (what the group's name doesn't say: a transition among the triggers, a real placeable among Place's scenery)
        const note =
            s.type === 'trigger' && r.fields?.Type === 1 ? 'transition' : s.kind === 'object' && r.baked === false ? 'placeable' : '';
        return {
            identity: s.identity,
            group,
            name,
            tag,
            resref,
            note,
            x: s.x,
            y: s.y,
            find: `${name}\u0000${tag}\u0000${resref}\u0000${note}`.toLowerCase(),
        };
    });
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    return out.sort(
        (a, b) => order.get(a.group) - order.get(b.group) || collator.compare(a.name, b.name) || (a.identity < b.identity ? -1 : 1),
    );
}

/**
 * The rows the list shows of `entries` (listEntries): a header for each group with any, `{ header: group, count, total }`, then
 * its entries `{ entry }` unless the group is in `collapsed`. `filter` keeps the entries whose name, tag or resref holds it (any
 * case), and the groups with any of those.
 */
export function listRows(entries, { filter = '', collapsed = new Set() } = {}) {
    const f = filter.trim().toLowerCase(),
        rows = [];
    let k = 0;
    while (k < entries.length) {
        const group = entries[k].group;
        let end = k;
        while (end < entries.length && entries[end].group === group) end++;
        const kept = f ? entries.slice(k, end).filter(e => e.find.includes(f)) : entries.slice(k, end);
        if (kept.length) {
            rows.push({ header: group, count: kept.length, total: end - k });
            if (!collapsed.has(group)) for (const entry of kept) rows.push({ entry });
        }
        k = end;
    }
    return rows;
}

/** The first and last row (one past it) to make for a list scrolled to `top` pixels and `height` high, with `spare` rows either
 *  side so a quick scroll doesn't show a gap. */
export function rowWindow(count, top, height, spare = 8) {
    const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - spare);
    return [first, Math.min(count, Math.ceil((top + height) / ROW_HEIGHT) + spare)];
}

/**
 * The list in the page. `ctx`: `panel` (its section), `box` (the scrolled box), `search` (the filter box), `count` (its line),
 * `area()`, `readOnly()`, `shown(kind)` and `setShown(kind, on)` (the Show menu), `choose(ids, at)` (selects `ids`, a list of
 * identities, and brings the camera round `at`, the entry clicked), `menu(identity, x, y)` (its right-click menu at x, y)
 * and `remove(identity)`.
 */
export function initThingList(ctx) {
    const { box, search } = ctx;
    const sizer = document.createElement('div');
    sizer.className = 'thing-list-sizer';
    box.replaceChildren(sizer);
    let entries = [],
        rows = [],
        members = new Set(),
        collapsed = new Set(),
        anchor = null,
        drawnFor = null,
        scheduled = false;

    function rebuild() {
        rows = listRows(entries, { filter: search.value, collapsed });
        sizer.style.height = `${rows.length * ROW_HEIGHT}px`;
        const shown = rows.reduce((n, r) => n + (r.header ? r.count : 0), 0);
        ctx.count.textContent = search.value.trim() ? `${shown} of ${entries.length} match.` : `${entries.length} in the area.`;
        drawnFor = null;
        draw();
    }

    /** The rows in sight, made again when the scroll, the rows or the selection changed. */
    function draw() {
        const [first, last] = rowWindow(rows.length, box.scrollTop, box.clientHeight || 600);
        const key = `${first}:${last}`;
        if (drawnFor === key) return;
        drawnFor = key;
        const ro = ctx.readOnly(),
            made = [];
        for (let k = first; k < last; k++) made.push(rowElement(rows[k], k, ro));
        sizer.replaceChildren(...made);
    }

    function rowElement(row, k, ro) {
        const r = document.createElement('div');
        r.style.top = `${k * ROW_HEIGHT}px`;
        if (row.header) {
            const g = GROUP.get(row.header);
            r.className = 'thing-list-head';
            r.setAttribute('role', 'button');
            r.setAttribute('aria-expanded', String(!collapsed.has(g.id)));
            r.tabIndex = 0;
            r.dataset.group = g.id;
            r.title = `${collapsed.has(g.id) ? 'Unfold' : 'Fold'} the list's ${g.label.toLowerCase()}${
                g.kind
                    ? ''
                    : ". The Select tool always shows them on the map; out of it, the Show menu's Scenery tick hides them all. Placeables put down with Place are here, marked placeable"
            }`;
            const chevron = document.createElement('span');
            chevron.className = 'chevron';
            const label = document.createElement('span');
            label.className = 'name';
            label.textContent = g.label;
            const n = document.createElement('span');
            n.className = 'n';
            n.textContent = row.count === row.total ? String(row.total) : `${row.count} of ${row.total}`;
            r.append(chevron, dot(g.id), label, n);
            if (g.kind) {
                const eye = document.createElement('input');
                eye.type = 'checkbox';
                eye.checked = ctx.shown(g.kind);
                eye.title = `Shows or hides all ${row.total} ${g.label.toLowerCase()} here on the map, out of the Things tool (the Show menu's ${g.label} tick)`;
                eye.setAttribute('aria-label', eye.title);
                eye.dataset.kind = g.kind;
                r.append(eye);
            }
            return r;
        }
        const e = row.entry;
        r.className = `thing-list-row${members.has(e.identity) ? ' selected' : ''}`;
        r.dataset.identity = e.identity;
        r.title = `${e.name}${e.tag ? `\nTag: ${e.tag}` : ''}${e.resref ? `\nResref: ${e.resref}` : ''}\nAt ${e.x.toFixed(1)} m east, ${e.y.toFixed(1)} m north`;
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = e.name;
        const more = document.createElement('span');
        more.className = 'more';
        // (scenery has no tag, and its name is its model: where it stands tells one tree from another)
        more.textContent = [
            e.note,
            [e.tag && e.tag !== e.name ? e.tag : '', e.resref && e.resref !== e.name ? e.resref : ''].filter(Boolean).join(' · ') ||
                `${Math.round(e.x)}, ${Math.round(e.y)}`,
        ]
            .filter(Boolean)
            .join(' · ');
        r.append(name, more);
        if (!ro) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'del';
            del.textContent = '×';
            del.title = 'Delete it (Ctrl+Z puts it back)';
            del.setAttribute('aria-label', `Delete ${e.name}`);
            r.append(del);
        }
        return r;
    }

    function dot(group) {
        const d = document.createElement('span');
        d.className = 'dot';
        const kind = GROUP.get(group).kind;
        d.style.background = kind ? css(THING_COLOURS[kind] ?? 0xffffff) : '#6f9a5a';
        return d;
    }

    function soon() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            draw();
        });
    }

    /** The entries shown in the list, in its order. */
    const listed = () => rows.filter(r => r.entry).map(r => r.entry);

    function click(ev) {
        const head = ev.target.closest('.thing-list-head');
        if (head) {
            if (ev.target.matches('input[type="checkbox"]')) {
                ctx.setShown(ev.target.dataset.kind, ev.target.checked);
                drawnFor = null;
                draw();
                return;
            }
            const g = head.dataset.group;
            collapsed[collapsed.has(g) ? 'delete' : 'add'](g);
            rebuild();
            return;
        }
        const row = ev.target.closest('.thing-list-row');
        if (!row) return;
        const id = row.dataset.identity,
            e = entries.find(x => x.identity === id);
        if (!e) return;
        if (ev.target.closest('.del')) {
            if (!ctx.readOnly()) ctx.remove(id);
            return;
        }
        let ids;
        if (ev.shiftKey && anchor) {
            const all = listed(),
                a = all.findIndex(x => x.identity === anchor),
                b = all.findIndex(x => x.identity === id);
            ids = a < 0 || b < 0 ? [id] : all.slice(Math.min(a, b), Math.max(a, b) + 1).map(x => x.identity);
            ids = [...new Set([...members, ...ids])];
        } else if (ev.ctrlKey || ev.metaKey) {
            const next = new Set(members);
            next[next.has(id) ? 'delete' : 'add'](id);
            ids = [...next];
            anchor = id;
        } else {
            ids = [id];
            anchor = id;
        }
        ctx.choose(ids, e);
    }
    box.addEventListener('click', click);
    box.addEventListener('contextmenu', ev => {
        const row = ev.target.closest('.thing-list-row');
        if (!row?.dataset.identity || !entries.some(x => x.identity === row.dataset.identity)) return;
        ev.preventDefault();
        anchor = row.dataset.identity;
        ctx.menu?.(row.dataset.identity, ev.clientX, ev.clientY);
    });
    box.addEventListener('keydown', ev => {
        if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('.thing-list-head')) {
            ev.preventDefault();
            ev.target.click();
        }
    });
    box.addEventListener('scroll', soon, { passive: true });
    let timer = null;
    search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
            box.scrollTop = 0;
            rebuild();
        }, 120);
    });
    new ResizeObserver(() => {
        drawnFor = null;
        soon();
    }).observe(box);

    return {
        /** The area's selectables changed (`all`): the list is made again. */
        setEntries(all) {
            entries = listEntries(all);
            rebuild();
        },
        /** The selection is `next` (a set of identities): its rows are lit, and with `reveal` the first is scrolled into sight. */
        setSelection(next, reveal) {
            const before = members;
            members = new Set(next);
            if (before.size === members.size && [...members].every(id => before.has(id))) return;
            if (reveal && members.size) {
                const at = rows.findIndex(r => r.entry && members.has(r.entry.identity));
                const top = at * ROW_HEIGHT;
                if (at >= 0 && (top < box.scrollTop || top + ROW_HEIGHT > box.scrollTop + box.clientHeight))
                    box.scrollTop = Math.max(0, top - box.clientHeight / 3);
            }
            drawnFor = null;
            draw();
        },
        /** The Show menu changed: the groups' ticks are drawn again. */
        redraw() {
            drawnFor = null;
            draw();
        },
        get rows() {
            return rows;
        },
    };
}
