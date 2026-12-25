// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

function svg(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
}

// Adapt the public component tray to primitive records. IDs are local to this fixed sample.
// A plan projects X and Z. The roof shows its footprint, and a dashed wall is above the door.
function inspector({ sampleGreatRoom, partGeometry, deckLevels }) {
    let serial = 0;
    const parts = sampleGreatRoom(() => 'great-room-' + ++serial);
    const levels = deckLevels(parts);
    const roof = parts.find(p => p.metadata.floorRole === 'upper-roof');
    const floor = el('select');
    const picker = el('select');
    floor.setAttribute('aria-label', 'Building level');
    picker.setAttribute('aria-label', 'Inspect assembly component');
    for (const [index, y] of [...levels, roof.pose[1]].entries()) {
        const label = ['Ground', 'Upper', 'Roof'][index];
        floor.append(el('option', { value: String(y), textContent: `${label} · ${y} m` }));
    }
    const plan = svg('svg', { viewBox: '-6 -7 12 14', width: '100%', height: 300, role: 'img',
        'aria-label': 'Great Room footprint, X right and Z down. Gold marks the selected piece.' });
    const summary = el('p');
    const identity = el('strong');
    const dimensions = el('p');
    const ports = el('p');
    const visible = new Map();

    function inspect() {
        const selected = visible.get(picker.value);
        if (!selected) return;
        for (const item of visible.values()) item.rect.setAttribute('fill', item === selected ? '#e5b455' : item.fill);
        const { part, shape } = selected;
        const { width, depth, height } = part.geometry;
        identity.textContent = `${part.classId} v${part.version} · ${part.id}`;
        dimensions.textContent = `Width × depth × height · ${width} × ${depth} × ${height} m. Base (X, Y, Z) · (${part.pose.join(', ')}) m.`;
        ports.textContent = 'Snap ports · ' + shape.ports.map(port => port.id).join(' / ');
    }

    function showFloor() {
        visible.clear();
        picker.replaceChildren();
        plan.replaceChildren();
        const y = Number(floor.value);
        const ceiling = levels.find(level => level > y) ?? roof.pose[1];
        let area = 0;
        for (const part of parts) {
            const { floorRole, floorY, layoutDeck } = part.metadata;
            const base = part.pose[1];
            const onLevel = floorRole === 'wall' ? base >= y && base < ceiling : (floorY ?? base) === y;
            if (!onLevel) continue;
            const shape = partGeometry(part);
            if (!shape) throw new Error('Unsupported Architect component');
            const { center, half } = shape;
            const [w, , d] = half;
            const fill = layoutDeck ? '#346d72' : '#899baa';
            if (layoutDeck) area += 4 * w * d;
            const rect = svg('rect', {
                x: center[0] - w, y: center[2] - d, width: 2 * w, height: 2 * d,
                stroke: '#18212b', 'stroke-width': 0.04, 'data-part': part.id,
            });
            if (base > y) rect.setAttribute('stroke-dasharray', '0.12 0.08');
            visible.set(part.id, { part, shape, fill, rect });
            plan.append(rect);
            picker.append(el('option', { value: part.id, textContent: `${floorRole} · ${part.id}` }));
        }
        summary.textContent = y === roof.pose[1] ? 'Roof footprint' :
            `${area} m² of deck · ${y === 0 ? 'Dashed lintel above the doorway' : 'Openings for the great room and stairs'}`;
        picker.value = visible.keys().next().value;
        inspect();
    }

    floor.onchange = showFloor;
    picker.onchange = inspect;
    plan.onclick = event => {
        const id = event.target.getAttribute('data-part');
        if (!visible.has(id)) return;
        picker.value = id;
        inspect();
    };
    floor.value = String(levels[0]);
    showFloor();
    const root = el('section', {},
        el('p', { textContent: 'Synthetic Great Room · Read-only · No link to the open Landscaper area.' }),
        floor, summary, plan, el('label', {}, 'Inspect piece ', picker),
        el('div', { role: 'status' }, identity, dimensions, ports));
    return { root, focusTarget: floor, destroy() { floor.onchange = picker.onchange = plan.onclick = null; } };
}

export const architectAdapter = {
    id: 'architect',
    async open({ signal }) {
        const sample = await import('./architect-sample.js');
        signal.throwIfAborted();
        return inspector(sample);
    },
};
