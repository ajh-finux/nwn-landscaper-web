// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

function facet(label, values) {
    const select = el('select');
    select.setAttribute('aria-label', label);
    select.append(el('option', { value: '', textContent: 'All' }));
    for (const value of new Set(values.filter(Boolean)))
        select.append(el('option', { value, textContent: value }));
    select.value = '';
    return select;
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

function library({ components, queryComponents, resolveComponent }, selection, handoff) {
    const initial = selection === undefined ? components[0] : resolveComponent(selection);
    const search = el('input', { type: 'search', value: '', placeholder: 'Search class, role or component ID' });
    const classes = facet('Class', components.map(c => c.classKey));
    const floor = facet('Floor role', components.map(c => c.part.metadata.floorRole));
    const finish = facet('Finish role', components.map(c => c.part.metadata.finishRole));
    const picker = el('select');
    const count = el('p', { role: 'status' });
    const detail = el('div', { role: 'status' });
    const open = el('button', { type: 'button', textContent: 'Show in Architect' });
    let rows;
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
        rows = queryComponents({ query: search.value, classKey: classes.value, floorRole: floor.value, finishRole: finish.value });
        count.textContent = `${rows.length} of ${components.length} components`;
        picker.replaceChildren(...rows.map(({ part }) =>
            el('option', { value: part.id, textContent: part.id + ' · ' + part.metadata.floorRole })));
        picker.disabled = !rows.length;
        picker.value = rows.find(c => c.ref.id === previous)?.ref.id ?? rows[0]?.ref.id ?? '';
        inspect();
    }
    search.oninput = classes.onchange = floor.onchange = finish.onchange = filter;
    picker.onchange = inspect;
    open.onclick = () => {
        const row = rows.find(c => c.ref.id === picker.value);
        return row && handoff(row.ref);
    };
    filter();
    const root = el('section', {},
        el('p', { textContent: 'Synthetic Great Room · Read-only source data · No user tags or native inventory loaded.' }),
        el('label', {}, 'Search ', search), el('label', {}, 'Class ', classes),
        el('label', {}, 'Floor role ', floor), el('label', {}, 'Finish role ', finish),
        count, el('label', {}, 'Component ', picker), handoff && open, detail);
    return { root, focusTarget: search, destroy() {
        search.oninput = classes.onchange = floor.onchange = finish.onchange = picker.onchange = open.onclick = null;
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
