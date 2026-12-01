// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountLayerPanel } from '../js/layer-panel.js';
import {
    createAuthoringLayers,
    validateAuthoringLayers,
    layerFor,
    applyLayerOperation,
    serializeAuthoringLayers,
    deserializeAuthoringLayers,
    projectProceduralLayers,
    layerOrderSnapshot,
} from '../js/authoring-layers.js';

const run = (state, op) => applyLayerOperation(state, op).state;
const add = (state, id, kind = 'vector') => run(state, { type: 'add', layer: { id, name: id, kind } });
const layer = (state, id) => state.layers.find(l => l.id === id);
const image = (id, sourceLayer) => ({
    id,
    layerId: 'references',
    source: { kind: 'underlay', name: 'saved area', ...(sourceLayer ? { layer: sourceLayer } : {}) },
    x: -3.25,
    y: 7.5,
    w: 40,
    h: 20,
    angle: Math.PI / 3,
    custom: { quality: 'review' },
});

test('legacy defaults are independent, unlocked and do not infer a painted road', () => {
    const state = createAuthoringLayers();
    assert.deepEqual(state.layers.map(l => l.id).sort(), ['base', 'objects', 'roads', 'water']);
    assert.equal(layer(state, 'water').name, 'Streams');
    assert.ok(state.layers.every(l => !l.locked && l.enabled && l.visible));
    assert.deepEqual(state.assignments, []);
    assert.deepEqual(state.images, []);
    assert.equal(layerFor(state, 'paintCurves', 'design', undefined, 'base').id, 'base');
    assert.equal(layerFor(state, 'objects', 3).id, 'objects');
    state.layers[0].name = 'Changed';
    assert.equal(layer(createAuthoringLayers(), 'base').name, 'Base terrain');
    assert.equal(Object.hasOwn(state, 'activeLayer'), false);
});

test('CRUD is immutable, undo and redo preserve an exact snapshot including future metadata', () => {
    let state = createAuthoringLayers();
    state.extensions.future = { value: [1, 2] };
    const ops = [
        { type: 'add', layer: { id: 'forest', name: 'Forest edge', kind: 'vector', properties: { future: { density: 0.4 } } } },
        {
            type: 'update',
            id: 'forest',
            patch: { name: 'Forest boundary', order: -2, visible: false, opacity: 0.45, enabled: false, properties: { height: 8 } },
        },
        { type: 'assign', collection: 'paintCurves', id: 'c1', layerId: 'forest' },
        { type: 'assign', collection: 'paintCurves', id: 'c1', layerId: null },
        { type: 'remove', id: 'forest' },
    ];
    for (const op of ops) {
        const before = JSON.stringify(state);
        const result = applyLayerOperation(state, op);
        assert.equal(JSON.stringify(state), before);
        const undone = applyLayerOperation(result.state, result.inverse);
        assert.deepEqual(undone.state, state);
        assert.deepEqual(run(undone.state, undone.inverse), result.state);
        state = result.state;
        if (op.type === 'update') assert.deepEqual(layer(state, 'forest').properties, { future: { density: 0.4 }, height: 8 });
    }
    assert.equal(layer(state, 'forest'), undefined);
    assert.deepEqual(state.extensions.future, { value: [1, 2] });
});

test('membership distinguishes numeric and string IDs and original area scopes', () => {
    let state = add(createAuthoringLayers(), 'forest');
    state = add(state, 'decor', 'objects');
    for (const assignment of [
        { collection: 'objects', id: 7, layerId: 'decor' },
        { collection: 'objects', id: '7', layerId: 'forest' },
        { collection: 'objects', id: 7, areaId: 'west', layerId: 'forest' },
        { collection: 'objects', id: 7, areaId: 'east', layerId: 'roads' },
    ])
        state = run(state, { type: 'assign', ...assignment });
    assert.equal(layerFor(state, 'objects', 7).id, 'decor');
    assert.equal(layerFor(state, 'objects', '7').id, 'forest');
    assert.equal(layerFor(state, 'objects', 7, 'west').id, 'forest');
    assert.equal(layerFor(state, 'objects', 7, 'east').id, 'roads');
    assert.equal(layerFor(state, 'objects', 7, 'unassigned').id, 'objects');
    assert.throws(() => run(state, { type: 'remove', id: 'forest' }), /occupied/);
    assert.throws(() => run(state, { type: 'remove', id: 'base' }), /Required/);
    assert.throws(() => run(state, { type: 'assign', collection: 'objects', id: 7, layerId: 'missing' }), /Unknown layer/);
    const duplicate = { ...state, assignments: [...state.assignments, state.assignments[0]] };
    assert.throws(() => validateAuthoringLayers(duplicate), /duplicate layer assignment/);
});

test('locks protect source, destination, fallback and image mutation but allow display and unlocking', () => {
    let state = add(createAuthoringLayers(), 'forest');
    state = run(state, { type: 'assign', collection: 'paintCurves', id: 'c', layerId: 'forest' });
    state = run(state, { type: 'update', id: 'forest', patch: { locked: true } });
    assert.throws(() => run(state, { type: 'assign', collection: 'paintCurves', id: 'c', layerId: 'roads' }), /Locked/);
    assert.throws(() => run(state, { type: 'assign', collection: 'paintCurves', id: 'd', layerId: 'forest' }), /Locked/);
    assert.throws(() => run(state, { type: 'remove', id: 'forest' }), /Locked/);
    state = run(state, { type: 'update', id: 'forest', patch: { visible: false, opacity: 0.5, enabled: false } });
    assert.equal(layer(state, 'forest').locked, true);
    state = run(state, { type: 'update', id: 'forest', patch: { locked: false } });
    state = run(state, { type: 'update', id: 'base', patch: { locked: true } });
    assert.throws(
        () => run(state, { type: 'assign', collection: 'paintCurves', id: 'generic', fallbackId: 'base', layerId: 'forest' }),
        /Locked layer: base/,
    );
    state = add(state, 'references', 'reference');
    state = run(state, { type: 'putImage', image: image('one') });
    state = run(state, { type: 'update', id: 'references', patch: { locked: true } });
    assert.throws(() => run(state, { type: 'putImage', image: { ...image('one'), x: 10 } }), /Locked/);
    assert.throws(() => run(state, { type: 'removeImage', id: 'one' }), /Locked/);
});

test('multiple portable image transforms, seasonal weight and unknown properties round trip', () => {
    let state = add(createAuthoringLayers(), 'references', 'reference');
    state = run(state, {
        type: 'add',
        layer: { id: 'latewinter', name: 'Late winter', kind: 'seasonal', properties: { weight: 0.35, profile: 'snow' } },
    });
    state = run(state, { type: 'putImage', image: image('legacy') });
    state = run(state, { type: 'putImage', image: { ...image('second', 'second'), areaId: 'west' } });
    const before = JSON.stringify(state);
    const result = applyLayerOperation(state, {
        type: 'putImage',
        image: { ...image('second', 'second'), areaId: 'west', angle: -0.6, w: 80 },
    });
    assert.equal(JSON.stringify(state), before);
    assert.equal(result.state.images[0].source.layer, undefined);
    assert.deepEqual(result.state.images[1].source, { kind: 'underlay', name: 'saved area', layer: 'second' });
    assert.equal(result.state.images[1].angle, -0.6);
    assert.equal(result.state.images[1].w, 80);
    assert.equal(projectProceduralLayers(result.state).find(l => l.id === 'latewinter').weight, 0.35);
    assert.deepEqual(deserializeAuthoringLayers(serializeAuthoringLayers(result.state)), result.state);
    assert.deepEqual(run(result.state, result.inverse), state);
    assert.throws(() => run(state, { type: 'remove', id: 'references' }), /occupied/);
    assert.throws(() => run(state, { type: 'putImage', image: { ...image('bad'), w: 0 } }), /Invalid.*image/);
    assert.throws(() => run(state, { type: 'putImage', image: { ...image('bad'), angle: Infinity } }), /Non-finite/);
});

test('invalid version, missing defaults, bad names, dangling refs and unsafe JSON rejected', () => {
    const state = createAuthoringLayers();
    assert.throws(() => validateAuthoringLayers({ ...state, version: 2 }), /header/);
    assert.throws(() => createAuthoringLayers(null));
    assert.throws(() => validateAuthoringLayers({ ...state, activeLayerId: 'roads' }), /participant-local/);
    assert.throws(() => validateAuthoringLayers({ ...state, layers: state.layers.slice(1) }), /Missing default/);
    assert.throws(() => run(state, { type: 'add', layer: { id: 'bad id', name: 'x', kind: 'vector' } }), /Invalid/);
    assert.throws(
        () => validateAuthoringLayers({ ...state, assignments: [{ collection: 'routes', id: 'route', layerId: 'nope' }] }),
        /Invalid/,
    );
    assert.throws(() => run(state, { type: 'update', id: 'roads', patch: { id: 'changed' } }), /Invalid layer patch/);
    assert.throws(() => validateAuthoringLayers({ ...state, extensions: JSON.parse('{"__proto__":{"polluted":true}}') }), /Unsafe/);
    assert.throws(() => run(state, { type: 'add', layer: { id: 'roads', name: 'Duplicate', kind: 'vector' } }), /duplicate/);
});

test('authoritative entity and external occupancy context rejects invalid edits without guessing lazy content', () => {
    const state = add(createAuthoringLayers(), 'extra');
    const op = { type: 'assign', collection: 'objects', id: 4, layerId: 'extra' };
    assert.throws(() => applyLayerOperation(state, op, { hasEntity: () => false }), /missing entity/);
    const assigned = applyLayerOperation(state, op, { hasEntity: (collection, id) => collection === 'objects' && id === 4 }).state;
    assert.equal(layerFor(assigned, 'objects', 4).id, 'extra');
    assert.equal(validateAuthoringLayers(assigned, { hasEntity: () => undefined }), assigned);
    assert.throws(
        () => applyLayerOperation(state, { type: 'remove', id: 'extra' }, { isOccupied: id => id === 'extra' }),
        /external or unloaded/,
    );
    assert.ok(state.layers.some(l => l.id === 'extra'));
});

test('common panel creates reference and seasonal layers through callbacks without mutating state', () => {
    // Small DOM double exercising event/callback behavior, not browser layout.
    class Element {
        constructor(tag, doc) {
            this.tagName = tag;
            this.ownerDocument = doc;
            this.children = [];
            this.events = {};
            this.attributes = {};
        }
        append(child) {
            this.children.push(child);
            child.parent = this;
        }
        replaceChildren() {
            this.children = [];
        }
        addEventListener(name, callback) {
            this.events[name] = callback;
        }
        setAttribute(name, value) {
            this.attributes[name] = value;
        }
        remove() {
            this.parent.children = this.parent.children.filter(c => c !== this);
        }
    }
    let nextId = 0;
    const doc = { defaultView: { crypto: { randomUUID: () => 'test-' + ++nextId } }, createElement: tag => new Element(tag, doc) };
    const container = doc.createElement('div');
    let state = createAuthoringLayers();
    const before = JSON.stringify(state);
    const initial = state;
    const operations = [],
        active = [];
    const panel = mountLayerPanel(container, {
        getState: () => state,
        getActive: () => 'base',
        onOperation: op => {
            operations.push(op);
            state = run(state, op);
        },
        onActive: id => active.push(id),
    });
    const all = el => [el, ...el.children.flatMap(all)];
    const by = (name, value) => all(container).find(el => el.attributes[name] === value);
    for (const kind of ['reference', 'seasonal', 'vector']) {
        const selector = by('aria-label', 'New layer kind');
        assert.ok(selector.children.some(option => option.value === kind));
        selector.value = kind;
        by('aria-label', 'New layer name').value = kind + ' name';
        all(container)
            .find(el => el.tagName === 'button' && el.textContent === 'Add')
            .events.click();
        assert.equal(operations.at(-1).layer.kind, kind);
        assert.equal(operations.at(-1).layer.name, kind + ' name');
    }
    assert.equal(new Set(operations.map(op => op.layer.id)).size, 3);
    const created = applyLayerOperation(initial, operations[0]);
    assert.equal(created.state.layers.find(l => l.id === operations[0].layer.id).kind, 'reference');
    assert.deepEqual(applyLayerOperation(created.state, created.inverse).state, initial);
    all(container)
        .find(el => el.tagName === 'button' && el.textContent === 'Roads')
        .events.click();
    assert.deepEqual(active, ['roads']);
    assert.equal(JSON.stringify(initial), before);
    panel.destroy();
    assert.equal(container.children.length, 0);
});

test('atomic reorder resolves colliding orders, preserves content and rejects stale or locked moves', () => {
    let state = add(createAuthoringLayers(), 'references', 'reference');
    state = run(state, { type: 'putImage', image: image('one') });
    state = run(state, { type: 'assign', collection: 'objects', id: 7, layerId: 'roads' });
    state = run(state, { type: 'update', id: 'roads', patch: { order: 2, locked: true } });
    const expected = layerOrderSnapshot(state);
    const op = { type: 'reorder', id: 'references', beforeId: 'roads', expected };
    const result = applyLayerOperation(state, op);
    assert.deepEqual(
        layerOrderSnapshot(result.state).map(l => l.id),
        ['base', 'references', 'roads', 'water', 'objects'],
    );
    assert.equal(new Set(result.state.layers.map(l => l.order)).size, state.layers.length);
    assert.deepEqual(result.state.images, state.images);
    assert.deepEqual(result.state.assignments, state.assignments);
    for (const { id, order: _order, ...rest } of state.layers) {
        const { order: _newOrder, ...after } = layer(result.state, id);
        assert.deepEqual(after, { id, ...rest });
    }
    assert.deepEqual(run(result.state, result.inverse), state);
    assert.deepEqual(deserializeAuthoringLayers(serializeAuthoringLayers(result.state)), result.state);
    assert.throws(() => run(result.state, op), /order changed/);
    assert.throws(() => run(state, { ...op, id: 'roads' }), /Locked/);
    assert.throws(() => run(state, { ...op, beforeId: 'missing' }), /insertion target/);
    assert.throws(() => run(state, { ...op, expected: expected.slice(1) }), /order changed/);
    assert.deepEqual(run(state, { ...op, beforeId: null }), state);
    assert.deepEqual(run(state, { ...op, beforeId: 'references' }), state);
});
