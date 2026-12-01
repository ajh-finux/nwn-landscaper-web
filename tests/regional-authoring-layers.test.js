// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteHistory, validateRegionEdits } from '../js/region-editor.js';
import { createAuthoringLayers, projectProceduralLayers } from '../js/authoring-layers.js';
import { imagePlacement, referenceImageURL, referenceImageDimensions } from '../js/regional-layer-images.js';
import { convertRoute, isTerrainRoute, routePath } from '../procedural/route-spline.js';
import { generateRegion } from '../procedural/generate.js';
import { regionalGenerationScope, regionalGenerationSubset } from '../js/procedural-viewer.js';

const H = 'a'.repeat(64),
    K = 'b'.repeat(64),
    N = 'c'.repeat(64);
const route = (id = 'road', kind = 'road', layerId = 'roads') => ({
    id,
    kind,
    layerId,
    enabled: true,
    width: 1,
    geometry: {
        type: 'LineString',
        coordinates: [
            [-3, 1, 20],
            [3, 1, 20],
        ],
    },
    properties: {},
    provenance: {},
});
function fixture(canonical = true) {
    const state = createAuthoringLayers();
    const layer = projectProceduralLayers(state);
    const area = (id, z) => ({
        id,
        name: id,
        width: 4,
        height: 2,
        source: { kind: 'test', path: id, sha256: N },
        elevation: { width: 5, height: 3, spacing: 1, origin: [0, 0], values: Array(15).fill(z) },
        features: [],
        rasters: [],
        extensions: {},
    });
    const entry = (id, gx, z, sha256) => ({
        areaId: id,
        name: id,
        resref: id,
        coord: [gx, 0],
        placement: { x: gx * 4, y: 0, z, rotation: 0 },
        width: 4,
        height: 2,
        availability: 'loaded',
        sha256,
    });
    return {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers: layer,
        areas: [area('opaque-west', 10), area('opaque-east', 25)],
        warnings: [],
        ...(canonical ? { authoringLayers: state } : {}),
        region: {
            id: 'region',
            name: 'Region',
            cellSize: [4, 2],
            sourceHashes: { 'opaque-west': H, 'opaque-east': K },
            areaIndex: [entry('opaque-west', -1, 5, H), entry('opaque-east', 0, 12, K)],
            routes: [route()],
        },
    };
}
const clone = v => JSON.parse(JSON.stringify(v));

test('legacy route fallback remains exact; unrelated Roads lock does not prevent new stream', () => {
    const doc = fixture(false),
        history = new RouteHistory(doc),
        original = clone(history.routes);
    assert.deepEqual(history.routes, original);
    assert.equal(history.dirty, false);
    history.layerOperation({ type: 'update', id: 'roads', patch: { locked: true } });
    assert.throws(() => history.move('road', 0, [-2, 1]), /Locked/);
    assert.throws(() => history.put({ ...history.get('road'), layerId: 'water' }), /Locked/);
    assert.throws(() => history.convert('road'), /Locked/);
    assert.throws(() => history.layerOperation({ type: 'restore', state: history.authoringLayers }), /reserved/);
    history.put(convertRoute(route('stream', 'river', 'water')));
    assert.equal(history.get('stream').layerId, 'water');
    assert.equal(history.authoringLayers.assignments.find(a => a.id === 'stream').layerId, 'water');
    assert.deepEqual(doc.region.routes, original);
});

test('generic route profile and identity survive assignment, exact undo/redo and import', () => {
    const doc = fixture(),
        history = new RouteHistory(doc);
    history.layerOperation({ type: 'add', layer: { id: 'forest', name: 'Forest edge', kind: 'vector' } });
    history.layerOperation({ type: 'add', layer: { id: 'cliffs', name: 'Escarpment', kind: 'vector' } });
    for (const kind of ['forest-edge', 'cliff', 'custom']) {
        const r = convertRoute({
            ...route(kind, kind, 'forest'),
            properties: { falloff: 2, height: 8, side: 'left', density: 0.7, blocking: true },
        });
        history.put(r);
        history.move(kind, 0, [-2, 1]);
        assert.equal(history.get(kind).kind, kind);
        assert.equal(isTerrainRoute(history.get(kind)), false);
        const before = clone(history.edits());
        const path = routePath(history.get(kind));
        history.layerOperation({ type: 'assign', collection: 'routes', id: kind, layerId: 'cliffs' });
        assert.equal(routePath(history.get(kind)), path);
        const moved = clone(history.edits());
        assert.equal(history.undo(), true);
        assert.deepEqual(history.edits(), before);
        assert.equal(history.redo(), true);
        assert.deepEqual(history.edits(), moved);
    }
    history.layerOperation({ type: 'update', id: 'cliffs', patch: { locked: true } });
    assert.throws(() => history.move('cliff', 0, [-1, 1], 'outgoing'), /Locked/);
    assert.throws(() => history.put({ ...history.get('cliff'), width: 9 }), /Locked/);
    assert.throws(() => history.layerOperation({ type: 'assign', collection: 'routes', id: 'road', layerId: 'cliffs' }), /Locked/);
    const saved = clone(history.edits()),
        other = new RouteHistory(doc);
    other.importEdits(saved);
    assert.deepEqual(other.edits(), saved);
    assert.equal(other.dirty, false);
    assert.throws(() => other.move('cliff', 0, [0, 1]), /Locked/);
    assert.throws(() => validateRegionEdits(doc, { ...saved, sourceHashes: { ...saved.sourceHashes, 'opaque-west': N } }), /hash/);
});

test('reference image transforms are area-local, multiple image records roundtrip and lock atomically', () => {
    const doc = fixture(),
        history = new RouteHistory(doc);
    history.layerOperation({ type: 'add', layer: { id: 'refs', name: 'Reference images', kind: 'reference', opacity: 0.45 } });
    const record = {
        id: 'a',
        layerId: 'refs',
        areaId: 'opaque-west',
        source: { kind: 'underlay', name: 'saved1', layer: 'image1' },
        x: 3,
        y: 1,
        w: 5,
        h: 7,
        angle: 0.5,
    };
    history.layerOperation({ type: 'putImage', image: record });
    history.layerOperation({ type: 'putImage', image: { ...record, id: 'b', source: { kind: 'underlay', name: 'saved2' } } });
    assert.deepEqual(imagePlacement(record, doc.region), { ...record, x: -1 });
    assert.deepEqual(imagePlacement(record, doc.region, 'opaque-west'), record);
    assert.equal(imagePlacement(record, doc.region, 'opaque-east'), null);
    history.layerOperation({ type: 'putImage', image: { ...record, x: 2, angle: 0.7 } });
    assert.equal(history.undo(), true);
    assert.deepEqual(history.authoringLayers.images[0], record);
    history.layerOperation({ type: 'update', id: 'refs', patch: { locked: true } });
    assert.throws(() => history.layerOperation({ type: 'putImage', image: { ...record, x: 1 } }), /Locked/);
    assert.throws(() => history.layerOperation({ type: 'removeImage', id: 'a', areaId: 'opaque-west' }), /Locked/);
    const saved = clone(history.edits()),
        reopened = new RouteHistory(doc);
    reopened.importEdits(saved);
    assert.deepEqual(reopened.edits(), saved);
    assert.equal(reopened.authoringLayers.images.length, 2);
    assert.deepEqual(reopened.edits().sourceHashes, doc.region.sourceHashes);
});

test('canonical visibility and opacity never gate kernels; explicit enabled does', () => {
    const doc = fixture(),
        history = new RouteHistory(doc);
    history.layerOperation({ type: 'update', id: 'roads', patch: { visible: false, opacity: 0 } });
    const before = clone(doc);
    const hidden = generateRegion(doc, history.edits());
    assert.ok(hidden.report.affectedAreas.length > 0);
    assert.equal(hidden.document.authoringLayers.layers.find(l => l.id === 'roads').visible, false);
    history.layerOperation({ type: 'update', id: 'roads', patch: { enabled: false } });
    const disabled = generateRegion(doc, history.edits());
    assert.deepEqual(disabled.document.areas, doc.areas);
    assert.deepEqual(doc, before);
});

test('forest/cliff/custom and authoring-only road fail before terrain writes', () => {
    const doc = fixture(),
        history = new RouteHistory(doc);
    history.put({ ...history.get('road'), properties: { authoringOnly: true } });
    for (const kind of ['forest-edge', 'cliff', 'custom']) history.put(convertRoute(route(kind, kind)));
    const before = clone(doc),
        out = generateRegion(doc, history.edits());
    assert.deepEqual(out.document.areas, doc.areas);
    assert.equal(out.report.affectedAreas.length, 0);
    assert.equal(out.report.unsupportedFeatures.length, 4);
    assert.ok(out.report.unsupportedFeatures.every(f => f.reason.includes('Design-only')));
    assert.deepEqual(doc, before);
});

test('streamed eligibility adapter keeps hidden enabled route and excludes generic routes; subset preserves canonical fields', () => {
    const doc = fixture(),
        history = new RouteHistory(doc);
    history.layerOperation({ type: 'update', id: 'roads', patch: { visible: false } });
    history.put(convertRoute(route('cliff', 'cliff')));
    const edits = history.edits();
    assert.throws(() => regionalGenerationScope(doc, edits, 'cliff'), /design-only/);
    const scope = regionalGenerationScope(doc, edits, 'road');
    assert.deepEqual(scope.ids, ['opaque-west', 'opaque-east']);
    const subset = regionalGenerationSubset(doc, edits, scope, doc.areas);
    assert.deepEqual(subset.region.routes, [history.get('road')]);
    assert.equal(subset.authoringLayers.layers.find(l => l.id === 'roads').visible, false);
    assert.equal(
        subset.authoringLayers.assignments.some(a => a.id === 'cliff'),
        false,
    );
    assert.deepEqual(subset.region.sourceHashes, doc.region.sourceHashes);
    assert.deepEqual(doc.region.routes, [route()]);
    assert.ok(generateRegion(subset).report.affectedAreas.length > 0);
});

test('scoped image URL requires explicit same-origin asset base', () => {
    const source = { kind: 'underlay', name: 'saved1', layer: 'image1' };
    assert.equal(referenceImageURL(source, 'https://staging.example'), 'https://staging.example/api/underlay?name=saved1&layer=image1');
    assert.equal(
        referenceImageURL({ kind: 'underlay', name: 'saved2' }, 'https://staging.example'),
        'https://staging.example/api/underlay?name=saved2',
    );
    assert.throws(() => referenceImageURL({ kind: 'underlay', name: '../bad' }, 'https://staging.example'), /Invalid/);
    assert.throws(() => referenceImageURL(source, null), /unresolved/);
    assert.throws(() => referenceImageURL(source, 'https://staging.example/path'), /same-origin/);
});

test('regional edits cannot discard original scoped assignments or remove occupied source layer', () => {
    const doc = fixture();
    doc.authoringLayers.assignments.push({ collection: 'objects', id: 1, areaId: 'opaque-west', layerId: 'objects' });
    const history = new RouteHistory(doc),
        saved = history.edits();
    assert.throws(
        () => history.importEdits({ ...saved, authoringLayers: { ...saved.authoringLayers, assignments: [] } }),
        /Original source assignments/,
    );
    assert.throws(() => history.layerOperation({ type: 'remove', id: 'objects' }), /Source or occupied/);
    assert.deepEqual(history.edits(), saved);
});

test('reference image headers reject oversized or malformed dimensions before decode', () => {
    const png = new Uint8Array(24);
    png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    png.set([73, 72, 68, 82], 12);
    const d = new DataView(png.buffer);
    d.setUint32(16, 1000);
    d.setUint32(20, 2000);
    assert.deepEqual(referenceImageDimensions(png, 'image/png'), { width: 1000, height: 2000 });
    d.setUint32(16, 10000);
    assert.throws(() => referenceImageDimensions(png, 'image/png'), /4M/);
    assert.throws(() => referenceImageDimensions(png.slice(0, 20), 'image/png'), /Invalid/);
    const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 64, 0, 32, 0]);
    assert.deepEqual(referenceImageDimensions(gif, 'image/gif'), { width: 64, height: 32 });
    const jpeg = new Uint8Array([255, 216, 255, 192, 0, 8, 8, 0, 32, 0, 64, 1]);
    assert.deepEqual(referenceImageDimensions(jpeg, 'image/jpeg'), { width: 64, height: 32 });
});

test('regional reorder is one history entry and survives edits export/import', () => {
    const doc = fixture(),
        history = new RouteHistory(doc);
    history.layerOperation({ type: 'add', layer: { id: 'ref', name: 'References', kind: 'reference' } });
    history.layerOperation({
        type: 'putImage',
        image: {
            id: 'i',
            layerId: 'ref',
            areaId: 'opaque-west',
            source: { kind: 'underlay', name: 'test' },
            x: 1,
            y: 1,
            w: 2,
            h: 2,
            angle: 0,
        },
    });
    const before = clone(history.edits());
    const expected = projectProceduralLayers(history.authoringLayers).map(({ id, order }) => ({ id, order }));
    const op = { type: 'reorder', id: 'ref', beforeId: 'roads', expected };
    assert.equal(history.layerOperation(op), true);
    const after = clone(history.edits());
    assert.deepEqual(after.routes, before.routes);
    assert.deepEqual(after.authoringLayers.images, before.authoringLayers.images);
    assert.deepEqual(after.authoringLayers.assignments, before.authoringLayers.assignments);
    assert.throws(() => history.layerOperation(op), /order changed/);
    assert.equal(history.undo(), true);
    assert.deepEqual(history.edits(), before);
    assert.equal(history.redo(), true);
    assert.deepEqual(history.edits(), after);
    const reopened = new RouteHistory(doc);
    reopened.importEdits(after);
    assert.deepEqual(reopened.edits(), after);
});
