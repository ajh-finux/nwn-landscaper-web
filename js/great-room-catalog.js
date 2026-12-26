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
