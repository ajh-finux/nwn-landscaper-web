// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';
import { regionPin, syntheticRegion } from './synthetic-maps.js';

// From the public procedural/region.js and js/procedural-viewer.js. Only the pinned,
// unrotated region is accepted. North and east edges belong to the next footprint.
function bounds(entry) {
    const { x, y } = entry.placement;
    return { west: x, south: y, east: x + entry.width, north: y + entry.height };
}

export function regionBounds(doc, { loadedOnly = false } = {}) {
    const entries = doc.region.areaIndex.filter(a => !loadedOnly || a.availability === 'loaded');
    if (!entries.length) throw new Error('No matching region areas');
    return entries.reduce((b, a) => {
        const r = bounds(a);
        return {
            west: Math.min(b.west, r.west),
            south: Math.min(b.south, r.south),
            east: Math.max(b.east, r.east),
            north: Math.max(b.north, r.north),
        };
    }, bounds(entries[0]));
}

/** Map east/north metres into viewport CSS pixels with north at the top. */
export function worldToScreen(view, x, y) {
    return [view.x + x * view.scale, view.y - y * view.scale];
}

/** Map viewport CSS pixels to east/north metres. */
export function screenToWorld(view, x, y) {
    return [(x - view.x) / view.scale, (view.y - y) / view.scale];
}

/** Fit the declared area extent, centred in a viewport measured in CSS pixels. */
export function fitView(area, width, height) {
    const scale = Math.min(Math.max(1, width - 64) / Math.max(1, area.width), Math.max(1, height - 64) / Math.max(1, area.height));
    return { scale, x: (width - area.width * scale) / 2, y: (height + area.height * scale) / 2 };
}

/** Compute the finite elevation range without spreading a large array onto the stack. */
export function elevationRange(values) {
    if (!values.length) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const value of values) {
        min = Math.min(min, value);
        max = Math.max(max, value);
    }
    return { min, max };
}

export function regionAreaAt(doc, x, y) {
    return doc.region.areaIndex.find(entry => {
        const b = bounds(entry);
        return x >= b.west && x < b.east && y >= b.south && y < b.north;
    });
}

function svg(name, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
}

function selector(doc) {
    const { id, areaIndex } = doc.region;
    const b = regionBounds(doc);
    const fit = fitView({ width: b.east - b.west, height: b.north - b.south }, 704, 384);
    const view = { ...fit, x: fit.x - b.west * fit.scale, y: fit.y + b.south * fit.scale };
    const map = svg('svg', { viewBox: '0 0 704 384', width: '100%', role: 'img', 'aria-label': 'Area footprints, north up' });
    const pick = el('select');
    pick.setAttribute('aria-label', 'Synthetic area');
    const profile = el('p');
    profile.setAttribute('role', 'status');
    const shapes = new Map();
    for (const entry of areaIndex) {
        const { areaId, width, height } = entry;
        pick.append(el('option', { value: areaId, textContent: entry.name }));
        const { west, north } = bounds(entry);
        const [x, y] = worldToScreen(view, west, north);
        const w = width * view.scale, h = height * view.scale;
        const shape = svg('rect', { x, y, width: w, height: h, stroke: '#b9ced4', 'stroke-width': 2 });
        const label = svg('text', { x: x + w / 2, y: y + h / 2, fill: 'white', 'text-anchor': 'middle', 'font-size': 22 });
        label.textContent = areaId;
        shapes.set(areaId, shape);
        map.append(shape, label);
    }

    function select(entry) {
        pick.value = entry?.areaId ?? '';
        for (const [key, shape] of shapes) shape.setAttribute('fill', key === pick.value ? '#14685f' : '#334556');
        if (!entry) {
            profile.textContent = 'Outside indexed areas. Select a footprint or choose an area.';
            return;
        }
        const { areaId, width, height, placement } = entry;
        const area = doc.areas.find(a => a.id === areaId);
        const range = elevationRange(area.elevation.values);
        profile.textContent = `${areaId} · ${width} × ${height} m · southwest (${placement.x}, ${placement.y}) m · ` +
            `local elevation ${range.min}–${range.max} m · Z offset ${placement.z} m`;
    }
    pick.onchange = () => select(areaIndex.find(e => e.areaId === pick.value));
    map.onclick = event => {
        const matrix = map.getScreenCTM();
        if (!matrix) return;
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
        select(regionAreaAt(doc, ...screenToWorld(view, point.x, point.y)));
    };
    select(areaIndex[0]);
    const root = el('section', {},
        el('p', { textContent: 'Synthetic region only · Read-only · Writes deferred. No link to the open Landscaper area.' }),
        el('strong', { textContent: `${id} · v${doc.version} · SHA-256 ${regionPin.slice(0, 12)} · `, title: regionPin }),
        pick, profile, map);
    return { root, focusTarget: pick, destroy() { pick.onchange = map.onclick = null; } };
}

export const gisAdapter = {
    id: 'worldview',
    async open({ signal }) {
        const doc = await syntheticRegion(signal, 'GIS');
        signal.throwIfAborted();
        return selector(doc);
    },
};
