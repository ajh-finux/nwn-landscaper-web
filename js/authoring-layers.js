// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { assetBytes } from './layer-interchange-assets.js';

const token = v => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(v);
const name = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 256;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const unit = v => Number.isFinite(v) && v >= 0 && v <= 1;
const entityId = v => Number.isSafeInteger(v) || (typeof v === 'string' && v.length > 0 && v.length <= 1024);
const collections = new Set(['paintCurves', 'objects', 'things', 'originals', 'routes']);
const defaults = [
    ['base', 'Base terrain', 'terrain'],
    ['roads', 'Roads', 'vector'],
    ['water', 'Streams', 'vector'],
    ['objects', 'Objects', 'objects'],
];
const required = new Set(defaults.map(d => d[0]));
const copy = v => JSON.parse(JSON.stringify(v));
const key = a => JSON.stringify([a.collection, a.id, a.areaId ?? null]);
const imageKey = a => JSON.stringify([a.id, a.areaId ?? null]);
const scope = a => a.areaId === undefined || (typeof a.areaId === 'string' && entityId(a.areaId));

function check(ok, message) {
    if (!ok) throw new Error(message);
}
export function validateLayerJSON(v) {
    let count = 0,
        characters = 0;
    const seen = new Set();
    function walk(x, depth) {
        check(++count <= 2000000 && depth <= 32, 'Layer JSON exceeds limit');
        if (x === null || typeof x === 'boolean') return;
        if (typeof x === 'string') {
            characters += x.length;
            check(x.length <= 65536 && characters <= 32000000, 'Layer string exceeds limit');
            return;
        }
        if (typeof x === 'number') {
            check(Number.isFinite(x), 'Non-finite layer number');
            return;
        }
        check(
            x &&
                typeof x === 'object' &&
                !seen.has(x) &&
                (Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null),
            'Expected acyclic plain layer JSON',
        );
        seen.add(x);
        const keys = Object.keys(x);
        if (Array.isArray(x)) check(keys.length === x.length && keys.every((k, i) => k === String(i)), 'Expected dense JSON array');
        for (const k of keys) {
            characters += k.length;
            check(characters <= 32000000, 'Layer JSON text exceeds limit');
            check(k.length <= 1024 && !['__proto__', 'constructor', 'prototype'].includes(k), 'Unsafe layer key');
            walk(x[k], depth + 1);
        }
        seen.delete(x);
    }
    walk(v, 0);
}
function layer(id, label, kind, order) {
    return { id, name: label, kind, order, visible: true, locked: false, opacity: 1, enabled: true, properties: {} };
}
export function validateAuthoringLayers(state, { hasEntity } = {}) {
    validateLayerJSON(state);
    check(object(state) && state.version === 1 && object(state.extensions), 'Invalid authoring layer header');
    check(!Object.hasOwn(state, 'activeLayer') && !Object.hasOwn(state, 'activeLayerId'), 'Active layer is participant-local');
    check(
        Array.isArray(state.layers) &&
            state.layers.length <= 1024 &&
            Array.isArray(state.assignments) &&
            state.assignments.length <= 250000 &&
            Array.isArray(state.images) &&
            state.images.length <= 4096,
        'Invalid layer collections',
    );
    const ids = new Set();
    for (const l of state.layers) {
        check(
            object(l) &&
                token(l.id) &&
                !ids.has(l.id) &&
                name(l.name) &&
                token(l.kind) &&
                Number.isSafeInteger(l.order) &&
                typeof l.visible === 'boolean' &&
                typeof l.locked === 'boolean' &&
                typeof l.enabled === 'boolean' &&
                unit(l.opacity) &&
                object(l.properties) &&
                (l.properties.weight === undefined || unit(l.properties.weight)),
            'Invalid or duplicate authoring layer',
        );
        ids.add(l.id);
    }
    for (const id of required) check(ids.has(id), 'Missing default layer: ' + id);
    const assigned = new Set();
    for (const a of state.assignments) {
        check(
            object(a) && collections.has(a.collection) && entityId(a.id) && scope(a) && ids.has(a.layerId) && !assigned.has(key(a)),
            'Invalid or duplicate layer assignment',
        );
        if (hasEntity) check(hasEntity(a.collection, a.id, a.areaId) !== false, 'Assignment refers to a missing entity');
        assigned.add(key(a));
    }
    const images = new Set();
    for (const i of state.images) {
        check(
            object(i) &&
                token(i.id) &&
                scope(i) &&
                ids.has(i.layerId) &&
                !images.has(imageKey(i)) &&
                object(i.source) &&
                i.source.kind === 'underlay' &&
                name(i.source.name) &&
                (i.source.layer === undefined || token(i.source.layer)) &&
                [i.x, i.y, i.w, i.h, i.angle].every(Number.isFinite) &&
                i.w > 0 &&
                i.h > 0,
            'Invalid or duplicate layer image',
        );
        if (i.asset !== undefined) assetBytes(i.asset);
        images.add(imageKey(i));
    }
    return state;
}
export function createAuthoringLayers(value, { proceduralLayers = [] } = {}) {
    if (value !== undefined) validateAuthoringLayers(value);
    const state =
        value === undefined
            ? { version: 1, layers: defaults.map((d, i) => layer(...d, i)), assignments: [], images: [], extensions: {} }
            : copy(value);
    for (const l of proceduralLayers) {
        const existing = state.layers.find(x => x.id === l.id);
        if (existing && value != null) continue;
        const base = existing ?? layer(l.id, l.name, l.role === 'seasonal' ? 'seasonal' : 'vector', l.order);
        const { id, name: label, role, order, visible, locked, opacity, weight, enabled, ...extra } = l;
        const imported = {
            ...base,
            order,
            visible,
            opacity,
            enabled: enabled ?? true,
            properties: { ...base.properties, ...extra, weight, proceduralRole: role },
        };
        imported.name = label;
        imported.locked = locked;
        if (!existing) state.layers.push(imported);
        else Object.assign(existing, imported);
    }
    return validateAuthoringLayers(state);
}
export function serializeAuthoringLayers(state) {
    const text = JSON.stringify(validateAuthoringLayers(state));
    check(text.length <= 32000000, 'Oversized authoring layer JSON');
    return text;
}
export function deserializeAuthoringLayers(text) {
    check(typeof text === 'string' && text.length <= 32000000, 'Invalid or oversized authoring layer JSON');
    return createAuthoringLayers(JSON.parse(text));
}

// Source membership uses original IDs, not feature IDs or array positions.
export function scopeAuthoringLayers(input, sourceAreaId, areaId) {
    const state = createAuthoringLayers(input);
    check(typeof areaId === 'string' && entityId(areaId), 'Invalid regional area ID');
    const scoped = record => {
        check(record.areaId === undefined || record.areaId === sourceAreaId || record.areaId === areaId, 'Conflicting source area scope');
        return { ...record, areaId };
    };
    const { version, layers, assignments, images, extensions, ...extra } = state;
    return validateAuthoringLayers({
        version,
        layers,
        assignments: assignments.map(scoped),
        images: images.map(scoped),
        extensions: { sourceAreas: { [areaId]: { extensions, ...(Object.keys(extra).length ? { extra } : {}) } } },
    });
}
export function layerFor(state, collection, id, areaId, fallbackId) {
    const a = state.assignments.find(a => key(a) === key({ collection, id, areaId }));
    const fallback =
        fallbackId ??
        (collection === 'paintCurves' || collection === 'routes'
            ? 'roads'
            : ['objects', 'things', 'originals'].includes(collection)
              ? 'objects'
              : 'base');
    return state.layers.find(l => l.id === (a?.layerId ?? fallback));
}
// Use the same stable ordering for the panel, projection and reorder precondition.
export function orderedLayers(state) {
    return [...state.layers].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function layerOrderSnapshot(state) {
    return orderedLayers(state).map(({ id, order }) => ({ id, order }));
}

export function projectProceduralLayers(state) {
    return orderedLayers(state).map(l => ({
        id: l.id,
        name: l.name,
        role: l.id === 'base' ? 'base' : l.kind === 'seasonal' || l.properties.proceduralRole === 'seasonal' ? 'seasonal' : 'overlay',
        order: l.order,
        visible: l.visible,
        locked: l.locked,
        opacity: l.opacity,
        weight: l.properties.weight ?? (l.kind === 'seasonal' ? 0 : 1),
        enabled: l.enabled,
    }));
}
export function applyLayerOperation(input, op, context = {}) {
    validateAuthoringLayers(input);
    validateLayerJSON(op);
    check(object(op), 'Invalid layer operation');
    const state = copy(input);
    const get = id => {
        const l = state.layers.find(l => l.id === id);
        check(l, 'Unknown layer: ' + id);
        return l;
    };
    const writable = id => check(!get(id).locked, 'Locked layer: ' + id);
    switch (op.type) {
        case 'restore':
            return { state: copy(validateAuthoringLayers(op.state, context)), inverse: { type: 'restore', state: copy(input) } };
        case 'add':
            state.layers.push({
                ...layer(op.layer.id, op.layer.name, op.layer.kind, Math.max(-1, ...state.layers.map(l => l.order)) + 1),
                ...copy(op.layer),
            });
            break;
        case 'update': {
            check(
                object(op.patch) &&
                    Object.keys(op.patch).every(k =>
                        ['name', 'kind', 'order', 'visible', 'locked', 'opacity', 'enabled', 'properties'].includes(k),
                    ),
                'Invalid layer patch',
            );
            const target = get(op.id);
            if (target.locked)
                check(
                    Object.keys(op.patch).every(k => ['visible', 'locked', 'opacity', 'enabled'].includes(k)),
                    'Locked layer definition',
                );
            const patch = copy(op.patch);
            if (Object.hasOwn(patch, 'properties')) {
                check(object(patch.properties), 'Invalid layer properties patch');
                patch.properties = { ...target.properties, ...patch.properties };
            }
            Object.assign(target, patch);
            break;
        }
        case 'reorder': {
            // A move is an ID-based insertion into an exact observed order, not
            // a set of independently committed integer updates.
            writable(op.id);
            const ordered = orderedLayers(state);
            check(
                Array.isArray(op.expected) &&
                    op.expected.length === ordered.length &&
                    op.expected.every((e, i) => object(e) && e.id === ordered[i].id && e.order === ordered[i].order),
                'Layer order changed; retry the move',
            );
            check(op.beforeId === null || ordered.some(l => l.id === op.beforeId), 'Unknown layer insertion target');
            if (op.beforeId === op.id) break;
            const moved = ordered.filter(l => l.id !== op.id);
            const index = op.beforeId === null ? moved.length : moved.findIndex(l => l.id === op.beforeId);
            moved.splice(index, 0, get(op.id));
            if (moved.every((l, i) => l.id === ordered[i].id)) break;
            // Dense integers eliminate legacy ties and avoid overflow. Only
            // order changes; even shifted locked definitions retain their locks.
            for (const [i, l] of moved.entries()) l.order = i;
            break;
        }
        case 'importLayerCopy': {
            // Only append a complete, fresh layer and its fresh memberships.
            // Entity-bearing consumers must validate the records and frame
            // before invoking this operation inside their normal history.
            check(JSON.stringify(op.expectedOrder) === JSON.stringify(layerOrderSnapshot(state)), 'Layer order changed; preview again');
            const l = op.layer;
            check(
                object(l) && ['vector', 'reference'].includes(l.kind) && !state.layers.some(x => x.id === l.id),
                'Unsupported or conflicting copied layer',
            );
            check(Array.isArray(op.assignments) && Array.isArray(op.images) && Array.isArray(op.records), 'Invalid layer copy records');
            const collection = op.target?.kind === 'area' ? 'paintCurves' : op.target?.kind === 'region' ? 'routes' : null;
            check(
                collection && op.records.length === op.assignments.length && op.records.length <= 128 && op.images.length <= 32,
                'Invalid layer copy scope or count',
            );
            check(l.kind === 'vector' || op.records.length === 0, 'Reference layers cannot contain splines');
            const recordIds = new Set(op.records.map(r => r?.id));
            const copiedIds = [l.id, ...op.records.map(r => r?.id), ...op.images.map(i => i?.id)];
            const occupiedIds = new Set([
                ...state.layers.map(x => x.id),
                ...state.assignments.map(a => a.id),
                ...state.images.map(i => i.id),
            ]);
            check(
                copiedIds.every(id => token(id) && !occupiedIds.has(id)) && new Set(copiedIds).size === copiedIds.length,
                'Duplicate or conflicting copied identity',
            );
            check(recordIds.size === op.records.length, 'Duplicate copied entity ID');
            const oldIds = new Set(state.assignments.filter(a => a.collection === collection).map(a => a.id));
            const seenIds = new Set();
            for (const a of op.assignments) {
                check(
                    a.collection === collection &&
                        a.areaId === undefined &&
                        a.layerId === l.id &&
                        recordIds.has(a.id) &&
                        !oldIds.has(a.id) &&
                        !seenIds.has(a.id),
                    'Invalid or conflicting copied membership',
                );
                seenIds.add(a.id);
            }
            const imageIds = new Set(state.images.map(i => i.id));
            for (const i of op.images) {
                check(i.layerId === l.id && !imageIds.has(i.id) && i.asset !== undefined, 'Invalid or conflicting portable image');
                imageIds.add(i.id);
            }
            state.layers.push(copy(l));
            state.assignments.push(...copy(op.assignments));
            state.images.push(...copy(op.images));
            break;
        }
        case 'remove':
            writable(op.id);
            check(
                !required.has(op.id) && !state.assignments.some(a => a.layerId === op.id) && !state.images.some(i => i.layerId === op.id),
                'Required or occupied layer',
            );
            check(!context.isOccupied?.(op.id), 'Layer contains external or unloaded content');
            state.layers = state.layers.filter(l => l.id !== op.id);
            break;
        case 'assign': {
            check(collections.has(op.collection) && entityId(op.id) && scope(op), 'Invalid assignment identity');
            const previous = layerFor(state, op.collection, op.id, op.areaId, op.fallbackId);
            check(previous, 'Unknown previous membership');
            writable(previous.id);
            if (op.layerId === null) {
                const fallback = layerFor({ ...state, assignments: [] }, op.collection, op.id, op.areaId, op.fallbackId);
                check(fallback, 'Unknown fallback membership');
                writable(fallback.id);
            } else writable(op.layerId);
            const i = state.assignments.findIndex(a => key(a) === key(op));
            if (op.layerId === null) {
                if (i >= 0) state.assignments.splice(i, 1);
            } else {
                const { type, fallbackId, ...a } = op;
                if (i >= 0) state.assignments[i] = { ...state.assignments[i], ...copy(a) };
                else state.assignments.push(copy(a));
            }
            break;
        }
        case 'putImage': {
            const image = copy(op.image);
            writable(image.layerId);
            const i = state.images.findIndex(a => imageKey(a) === imageKey(image));
            if (i >= 0) {
                const old = state.images[i];
                writable(old.layerId);
                check(
                    JSON.stringify(image.asset ?? old.asset) === JSON.stringify(old.asset),
                    'Embedded image bytes are immutable; import a new layer copy',
                );
                check(!old.asset || JSON.stringify(image.source) === JSON.stringify(old.source), 'Embedded image source is immutable');
                state.images[i] = { ...old, ...image, source: { ...old.source, ...image.source } };
                // Omitting the optional layer parameter deliberately selects
                // the legacy source rather than retaining the previous image ID.
                if (!Object.hasOwn(image.source, 'layer')) delete state.images[i].source.layer;
            } else {
                check(image.asset === undefined, 'Embedded images must be added by whole-layer copy');
                state.images.push(image);
            }
            break;
        }
        case 'removeImage': {
            const i = state.images.findIndex(a => imageKey(a) === imageKey(op));
            check(i >= 0, 'Unknown image');
            writable(state.images[i].layerId);
            state.images.splice(i, 1);
            break;
        }
        default:
            throw new Error('Unknown layer operation: ' + op.type);
    }
    return { state: validateAuthoringLayers(state, context), inverse: { type: 'restore', state: copy(input) } };
}

// Merge already area-scoped canonical records. Equal definitions are shared;
// conflicting definitions fail explicitly rather than silently choosing one.
export function mergeAuthoringLayers(states) {
    const result = { version: 1, layers: [], assignments: [], images: [], extensions: {} };
    const byId = new Map();
    const equal = (a, b) =>
        a === b ||
        (a &&
            b &&
            typeof a === 'object' &&
            typeof b === 'object' &&
            Array.isArray(a) === Array.isArray(b) &&
            Object.keys(a).length === Object.keys(b).length &&
            Object.keys(a).every(k => Object.hasOwn(b, k) && equal(a[k], b[k])));
    for (const state of states) {
        validateAuthoringLayers(state);
        for (const l of state.layers) {
            check(!byId.has(l.id) || equal(byId.get(l.id), l), 'Conflicting authoring layer ID: ' + l.id);
            if (!byId.has(l.id)) {
                byId.set(l.id, l);
                result.layers.push(copy(l));
            }
        }
        for (const a of state.assignments) result.assignments.push(copy(a));
        for (const image of state.images) result.images.push(copy(image));
        for (const [k, v] of Object.entries(state.extensions)) {
            if (k === 'sourceAreas' && object(v)) {
                result.extensions.sourceAreas ??= {};
                const areas = result.extensions.sourceAreas;
                for (const [areaId, source] of Object.entries(v)) {
                    check(!Object.hasOwn(areas, areaId) || equal(areas[areaId], source), 'Conflicting layer source area: ' + areaId);
                    Object.defineProperty(areas, areaId, { value: copy(source), enumerable: true, writable: true, configurable: true });
                }
            } else {
                check(!Object.hasOwn(result.extensions, k) || equal(result.extensions[k], v), 'Conflicting layer extension: ' + k);
                result.extensions[k] = copy(v);
            }
        }
    }
    return validateAuthoringLayers(result);
}
