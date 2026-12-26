// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { sampleGreatRoom, partGeometry, deckLevels } from './architect-sample.js';
import { createTagResolver } from './tag-facets.js';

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

const roleLabel = (_, value) => value.replaceAll('-', ' ');
const resolve = createTagResolver(components, {
    name: 'Great Room',
    text: ({ part, shape, classKey }) =>
        [part.id, classKey, shape.label, part.metadata.floorRole, part.metadata.finishRole].join(' '),
    facets: [
        { facet: 'classKey', value: row => row.classKey, label: row => row.shape.label + ' v' + row.ref.version },
        { facet: 'floorRole', value: row => row.part.metadata.floorRole, label: roleLabel },
        { facet: 'finishRole', value: row => row.part.metadata.finishRole, label: roleLabel },
    ],
});

/**
 * @typedef {'classKey'|'floorRole'|'finishRole'} Facet
 * @typedef {`${Facet}:${string}`} TagId
 */

/** @param {{query?:string, selected?:Iterable<TagId>}} options */
export function resolveTags(options = {}) {
    return resolve(options);
}

export function queryComponents({ query = '', classKey = '', floorRole = '', finishRole = '' } = {}) {
    return resolve({ query }).rows.filter(({ part, classKey: key }) =>
        (!classKey || key === classKey) && (!floorRole || part.metadata.floorRole === floorRole) &&
        (!finishRole || part.metadata.finishRole === finishRole));
}
