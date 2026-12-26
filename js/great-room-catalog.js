// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { sampleGreatRoom, partGeometry, deckLevels } from './architect-sample.js';

/**
 * @typedef {Readonly<{scope:'architect/great-room/v1', id:string, classId:string, version:number}>} ComponentRef
 * @typedef {{signal:AbortSignal, selection?:ComponentRef, handoff?:(ref:ComponentRef) => Promise<boolean>|false}} SampleRequest
 * The scope pins the sample and its ID order. A reference never supplies geometry or metadata.
 */
let serial = 0;
const parts = sampleGreatRoom(() => 'great-room-' + ++serial);
export const levels = Object.freeze(deckLevels(parts));
export const components = Object.freeze(parts.map(part => {
    const shape = partGeometry(part);
    if (!shape) throw new Error('Unsupported Architect component');
    const { id, classId, version } = part;
    /** @type {ComponentRef} */
    const ref = Object.freeze({ scope: 'architect/great-room/v1', id, classId, version });
    // Clone before freezing because descriptor field lists belong to the primitive registry.
    return freeze({ ref, classKey: classId + ' v' + version, part, shape: structuredClone(shape) });
}));

function freeze(value) {
    if (value && typeof value === 'object') {
        for (const child of Object.values(value)) freeze(child);
        Object.freeze(value);
    }
    return value;
}

/** @param {ComponentRef} ref */
export function resolveComponent(ref) {
    const row = components.find(c => c.ref.id === ref?.id);
    if (!row || Reflect.ownKeys(ref).length !== Object.keys(row.ref).length ||
        !Object.keys(row.ref).every(key => Object.getOwnPropertyDescriptor(ref, key)?.value === row.ref[key]))
        throw new Error('Unknown or stale Great Room component');
    return row;
}

// As in the public catalog, all query words must match. Only source facts are indexed.
export function queryComponents({ query = '', classKey = '', floorRole = '', finishRole = '' } = {}) {
    const words = query.slice(0, 1000).toLowerCase().split(/[\s_]+/).filter(Boolean);
    return components.filter(({ part, shape, classKey: key }) => {
        const { metadata, id } = part;
        const text = [id, key, shape.label, metadata.floorRole, metadata.finishRole].join(' ').toLowerCase();
        return (!classKey || key === classKey) && (!floorRole || metadata.floorRole === floorRole) &&
            (!finishRole || metadata.finishRole === finishRole) && words.every(word => text.includes(word));
    });
}

/**
 * @typedef {'classKey'|'floorRole'|'finishRole'} Facet
 * @typedef {`${Facet}:${string}`} TagId
 */

/** @type {Facet[]} */
const facets = ['classKey', 'floorRole', 'finishRole'];
const valueOfTag = (row, facet) => facet === 'classKey' ? row.classKey : row.part.metadata[facet];
const tags = facets.flatMap(facet => {
    const values = new Map();
    for (const row of components) {
        const value = valueOfTag(row, facet);
        const label = facet === 'classKey' ? row.shape.label + ' v' + row.ref.version : value.replaceAll('-', ' ');
        /** @type {TagId} */
        const id = `${facet}:${value}`;
        values.set(value, { id, facet, value, label });
    }
    return [...values.values()];
});

/**
 * Resolve only the pinned sample. Implied means shared by every nonempty result,
 * never an extra constraint. Within each facet, selected first, then most matches,
 * with stable sample order for ties.
 * @param {{query?:string, selected?:Iterable<TagId>}} options
 */
export function resolveTags({ query = '', selected = [] } = {}) {
    const explicit = new Set(selected);
    for (const id of explicit) {
        if (!tags.some(tag => tag.id === id)) throw new Error('Unknown Great Room tag');
    }
    const filters = facets.map(facet => ({
        facet,
        values: tags.filter(tag => tag.facet === facet && explicit.has(tag.id)).map(tag => tag.value),
    })).filter(filter => filter.values.length);
    const searched = queryComponents({ query });
    const matches = (row, except = null) => filters.every(({ facet, values }) =>
        facet === except || values.includes(valueOfTag(row, facet)));
    const rows = searched.filter(row => matches(row));
    const groups = facets.map(facet => {
        const candidates = searched.filter(row => matches(row, facet));
        const options = tags.filter(tag => tag.facet === facet).map(tag => {
            const hasTag = row => valueOfTag(row, facet) === tag.value;
            const active = explicit.has(tag.id);
            return { ...tag, count: candidates.filter(hasTag).length, active,
                implied: !active && rows.length > 0 && rows.every(hasTag) };
        });
        options.sort((a, b) => Number(b.active) - Number(a.active) || b.count - a.count);
        return { facet, options };
    });
    return { rows, groups };
}
