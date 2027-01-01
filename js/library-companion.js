// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

const names = { classKey: 'Class', floorRole: 'Floor role', finishRole: 'Finish role' };

function tagGroup(facet, toggle) {
    const name = names[facet];
    const root = el('div', { className: 'library-tags', role: 'group' });
    root.setAttribute('aria-label', name);
    const heading = el('strong', { textContent: name });
    const buttons = new Map();

    function render(options) {
        const focused = document.activeElement;
        const ordered = options.map(({ id, label, active, implied, count }) => {
            if (!buttons.has(id)) {
                const button = el('button', { type: 'button', id: 'library-' + encodeURIComponent(id), value: id });
                button.onclick = () => toggle(id);
                buttons.set(id, button);
            }
            const button = buttons.get(id);
            const state = active ? 'Selected' : implied ? 'Implied' : '';
            const fit = count ? String(count) : '0 · No fit';
            button.textContent = [label, fit, state].filter(Boolean).join(' · ');
            button.setAttribute('aria-label', name + ' ' + label);
            button.setAttribute('aria-description', [fit, state].filter(Boolean).join(' · '));
            button.setAttribute('aria-pressed', String(active));
            button.dataset.fit = String(count > 0);
            return button;
        });
        if (ordered.some((button, i) => root.children[i + 1] !== button)) {
            root.replaceChildren(heading, ...ordered);
            if (ordered.includes(focused)) focused.focus();
        }
    }
    return { root, render, destroy() {
        for (const button of buttons.values()) button.onclick = null;
    } };
}

function footprint({ center, half, label, ports }) {
    const plan = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    plan.setAttribute('viewBox', '-6 -7 12 14');
    plan.setAttribute('width', '100%');
    plan.setAttribute('height', '165');
    plan.setAttribute('role', 'img');
    plan.setAttribute('aria-label', label + ' footprint and snap points, X right and Z down');
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', center[0] - half[0]);
    rect.setAttribute('y', center[2] - half[2]);
    rect.setAttribute('width', 2 * half[0]);
    rect.setAttribute('height', 2 * half[2]);
    rect.setAttribute('fill', '#e5b455');
    plan.append(rect);
    for (const { point } of ports) {
        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        dot.setAttribute('cx', point[0]);
        dot.setAttribute('cy', point[2]);
        dot.setAttribute('r', '0.14');
        dot.setAttribute('fill', '#18212b');
        dot.setAttribute('stroke', '#fff');
        dot.setAttribute('stroke-width', '0.05');
        plan.append(dot);
    }
    return plan;
}

function library({ components, resolveTags, resolveComponent }, selection, handoff) {
    const initial = selection === undefined ? components[0] : resolveComponent(selection);
    const search = el('input', { type: 'search', value: '', placeholder: 'Search class, role or component ID' });
    const selected = new Set();
    const clear = el('button', { type: 'button', textContent: 'Clear search and tags' });
    const clouds = new Map();
    const picker = el('select');
    const count = el('p', { role: 'status' });
    const detail = el('div', { role: 'status' });
    const open = el('button', { type: 'button', textContent: 'Show in Architect' });
    clear.dataset.suiteMenuControl='library-clear';
    open.dataset.suiteMenuControl='library-architect';
    let rows;
    function toggle(id) {
        if (!selected.delete(id)) selected.add(id);
        filter();
    }
    function inspect() {
        const row = rows.find(c => c.ref.id === picker.value);
        detail.replaceChildren();
        open.disabled = !row;
        if (!row) return;
        const { part, shape, classKey } = row;
        const dimensions = shape.fields.map(field => part.geometry[field]);
        const { floorRole, finishRole } = part.metadata;
        detail.append(
            el('strong', { textContent: shape.label + ' · ' + classKey + ' · ' + part.id }),
            el('p', { textContent: `Source roles · Floor ${floorRole} · Finish ${finishRole}` }),
            el('p', { textContent: shape.fields.join(' × ') + ' · ' + dimensions.join(' × ') + ' m' }),
            el('p', { textContent: 'Base (X, Y, Z) · ' + part.pose.join(', ') + ' m' }),
            footprint(shape),
            el('small', { textContent: 'Plan · X right, Z down · Dots mark projected snap points.' }),
            el('details', {}, el('summary', { textContent: 'Snap ports · ' + shape.ports.map(p => p.id).join(' / ') }),
                ...shape.ports.map(p => el('p', { textContent: p.id + ' · (' + p.point.join(', ') + ') m' }))),
        );
    }
    function filter() {
        const previous = rows ? picker.value : initial.ref.id;
        const result = resolveTags({ query: search.value, selected });
        rows = result.rows;
        for (const { facet, options } of result.groups) {
            if (!clouds.has(facet)) clouds.set(facet, tagGroup(facet, toggle));
            clouds.get(facet).render(options);
        }
        count.textContent = `${rows.length} of ${components.length} components`;
        if (!rows.length) {
            count.textContent += selected.size
                ? ' · Conflict. Remove a selected tag or change the search.'
                : ' · No search matches.';
            count.textContent += ' No implications available.';
        }
        picker.replaceChildren(...rows.map(({ part }) =>
            el('option', { value: part.id, textContent: part.id + ' · ' + part.metadata.floorRole })));
        picker.disabled = !rows.length;
        picker.value = rows.find(c => c.ref.id === previous)?.ref.id ?? rows[0]?.ref.id ?? '';
        inspect();
    }
    search.oninput = filter;
    clear.onclick = () => {
        selected.clear();
        search.value = '';
        filter();
        search.focus();
    };
    picker.onchange = inspect;
    open.onclick = () => {
        const row = rows.find(c => c.ref.id === picker.value);
        return row && handoff(row.ref);
    };
    filter();
    const root = el('section', {},
        el('p', { textContent: 'Synthetic Great Room · Read-only source data · No user tags or native inventory loaded.' }),
        el('div', {}, el('label', {}, 'Search ', search), clear,
            el('p', { textContent: 'Match any choice within a group and all selected groups. ' +
                'Counts exclude this group and keep search and other groups. Implied tags occur on every match in this sample.' })),
        ...[...clouds.values()].map(group => group.root),
        count, el('label', {}, 'Component ', picker), handoff && open, detail);
    return { root, focusTarget: search, destroy() {
        for (const group of clouds.values()) group.destroy();
        search.oninput = clear.onclick = picker.onchange = open.onclick = null;
    } };
}

export const libraryAdapter = {
    id: 'placeables',
    /** @param {import('./great-room-catalog.js').SampleRequest} request */
    async open({ signal, selection, handoff }) {
        const catalog = await import('./great-room-catalog.js');
        signal.throwIfAborted();
        return library(catalog, selection, handoff);
    },
};
