// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './importmap.js';
import { createAuthoringLayers, applyLayerOperation, projectProceduralLayers } from '../js/authoring-layers.js';
import { assetBytes, verifyAsset } from '../js/layer-interchange-assets.js';
import {
    areaLayerFrame,
    regionLayerFrame,
    collectAreaLayer,
    collectRegionLayer,
    exportLayerBundle,
    validateBundle,
    readLayerBundle,
    planLayerCopy,
    prepareRegionalCopy,
    previewLayerCopy,
    assertSharedLayerSize,
} from '../js/layer-interchange.js';
import { RouteHistory } from '../js/region-editor.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { stateOf, prepareLayerEdit } = await import('../js/authoring-tools.js');
const { defaultDrawProfile } = await import('../js/draw-tools.js');

const copy = x => structuredClone(x);
const ids = () => {
    let n = 0;
    return () => 'copy-test-' + ++n;
};
const command = op => ({ type: 'properties', layerOperation: op });
const add = (state, id, kind = 'vector') => applyLayerOperation(state, { type: 'add', layer: { id, name: id, kind } }).state;
const area = name => new Area(name, 1);
const design = (id, featureKind = 'road') => ({
    id,
    version: id + '-v1',
    authoringOnly: true,
    featureKind,
    radius: 2,
    strength: 1,
    texture: 'grassMedium',
    runs: [],
    profile: defaultDrawProfile(featureKind),
    anchors: [
        { x: 1, y: 1, outgoing: { x: 1, y: 0 } },
        { x: 8, y: 8 },
    ],
});
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
async function fixtureAsset() {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return {
        format: 'finux-image-v1',
        mime: 'image/png',
        chunks: [png],
        sha256: Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join(''),
    };
}

test('whole area copy strips ownership, preserves metadata and commits one shared undoable edit', async () => {
    const a = area('source');
    a.authoringLayers = add(stateOf(a), 'design');
    a.authoringLayers = applyLayerOperation(a.authoringLayers, {
        type: 'update',
        id: 'design',
        patch: { visible: false, locked: true, opacity: 0.4, enabled: false, order: -2 },
    }).state;
    a.paintCurves = [
        {
            ...design('road1'),
            generation: { version: 1, kind: 'road' },
            runs: [[1, 2, 3]],
            properties: { sections: [{ curveId: 'road1', label: 'A' }, { curveId: 'stream1' }], future: { opaque: [1, 2] } },
            provenance: { sourceSha256: 'a'.repeat(64), license: 'CC0' },
        },
        design('stream1', 'stream'),
    ];
    a.authoringLayers.assignments.push(...a.paintCurves.map(r => ({ collection: 'paintCurves', id: r.id, layerId: 'design' })));
    const untouched = copy(a.authoringLayers);
    const bundle = await exportLayerBundle(collectAreaLayer(a, a.authoringLayers, 'design'), () => assert.fail('unexpected image fetch'));
    assert.equal(bundle.records[0].interchangeGeneratedIntent, true);
    assert.equal(bundle.records[0].generation, undefined);
    assert.deepEqual(bundle.records[0].runs, []);
    assert.equal(a.paintCurves[0].generation.kind, 'road');
    assert.deepEqual(a.authoringLayers, untouched);
    const b = area('target'),
        guest = new CanvasDocument(area('target')),
        doc = new CanvasDocument(b);
    const plan = planLayerCopy(bundle, areaLayerFrame(b), stateOf(b), b.paintCurves, ids());
    assert.equal(plan.op.layer.locked, true);
    assert.equal(plan.op.layer.visible, false);
    assert.equal(plan.op.layer.order, -2);
    assert.equal(plan.op.records[0].properties.sections[1].curveId, plan.op.records[1].id);
    assert.deepEqual(plan.op.records[0].provenance, a.paintCurves[0].provenance);
    assert.deepEqual(plan.op.records[0].properties.future, a.paintCurves[0].properties.future);
    assert.equal(
        previewLayerCopy(plan, () => false),
        false,
    );
    assert.equal(b.authoringLayers, null);
    const before = {
        heights: [...b.heights],
        materials: [...b.materials],
        blend: [...b.blend],
        objects: copy(b.objects),
        water: copy(b.water),
    };
    const receipt = doc.apply(command(plan.op));
    assert.equal(receipt.changed, true);
    guest.patch(receipt.patch);
    assert.deepEqual(guest.area.paintCurves, b.paintCurves);
    assert.deepEqual(guest.area.authoringLayers, b.authoringLayers);
    const after = copy(b.authoringLayers);
    assert.throws(() => doc.apply(command(plan.op)), /changed|conflict|exists/);
    guest.patch(doc.apply({ type: 'undo' }).patch);
    assert.equal(b.authoringLayers, null);
    assert.deepEqual(b.paintCurves, []);
    assert.deepEqual(guest.area.paintCurves, []);
    guest.patch(doc.apply({ type: 'redo' }).patch);
    assert.deepEqual(guest.area.authoringLayers, after);
    assert.deepEqual(Area.fromJSON(b.toJSON()).authoringLayers, after);
    assert.deepEqual(
        { heights: [...b.heights], materials: [...b.materials], blend: [...b.blend], objects: b.objects, water: b.water },
        before,
    );
});

test('embedded bytes are validated, remapped, persisted and undone without an external asset fetch', async () => {
    const a = area('source'),
        asset = await fixtureAsset();
    assert.equal((await verifyAsset(asset)).sha256, asset.sha256);
    assert.equal(assetBytes(asset)[0], 137);
    await assert.rejects(() => verifyAsset({ ...asset, sha256: '0'.repeat(64) }), /SHA-256 mismatch/);
    assert.throws(() => assetBytes({ ...asset, chunks: ['../../'] }), /encoding/);
    a.authoringLayers = add(stateOf(a), 'refs', 'reference');
    a.authoringLayers.images.push({
        id: 'scan',
        layerId: 'refs',
        source: { kind: 'underlay', name: 'source', layer: 'old', license: 'CC0' },
        asset,
        x: 2,
        y: 3,
        w: 4,
        h: 5,
        angle: 0.2,
    });
    const bundle = validateBundle(collectAreaLayer(a, a.authoringLayers, 'refs'));
    const b = area('target'),
        doc = new CanvasDocument(b);
    const plan = planLayerCopy(bundle, areaLayerFrame(b), stateOf(b), [], ids());
    const image = plan.op.images[0];
    assert.equal(image.source.name, 'target');
    assert.equal(image.source.layer, image.id);
    assert.equal(image.interchangeOrigin.source.license, 'CC0');
    assert.deepEqual(image.asset, asset);
    assertSharedLayerSize(plan.op);
    doc.apply(command(plan.op));
    assert.deepEqual(Area.fromJSON(b.toJSON()).authoringLayers.images[0].asset, asset);
    assert.throws(
        () => doc.apply(command({ type: 'putImage', image: { ...image, asset: { ...asset, sha256: '0'.repeat(64) } } })),
        /immutable/,
    );
    doc.apply({ type: 'undo' });
    assert.equal(b.authoringLayers, null);
    doc.apply({ type: 'redo' });
    assert.deepEqual(b.authoringLayers.images[0], image);
});

test('copy refuses unsupported content, stale target, malformed geometry, unsafe metadata and oversized files', async () => {
    const a = area('source');
    a.authoringLayers = add(stateOf(a), 'design');
    a.paintCurves = [design('r')];
    a.authoringLayers.assignments.push({ collection: 'paintCurves', id: 'r', layerId: 'design' });
    assert.throws(() => collectAreaLayer(a, a.authoringLayers, 'base'), /vector and reference/);
    const bundle = await exportLayerBundle(collectAreaLayer(a, a.authoringLayers, 'design'), () => {});
    const b = area('target');
    const plan = planLayerCopy(bundle, areaLayerFrame(b), stateOf(b), [], ids());
    const doc = new CanvasDocument(b);
    assert.throws(() => prepareLayerEdit({ area: b, readOnly: true }, command(plan.op)), /writable/);
    assert.throws(() => planLayerCopy(bundle, { ...areaLayerFrame(b), width: 20 }, stateOf(b), [], ids()), /frame differs/);
    const malformed = copy(plan.op);
    malformed.records[0].anchors[0].x = -1;
    assert.throws(() => doc.apply(command(malformed)), /outside/);
    const unsafe = copy(bundle);
    unsafe.layer.properties = JSON.parse('{"__proto__":{"bad":1}}');
    assert.throws(() => validateBundle(unsafe), /Unsafe/);
    await assert.rejects(() => readLayerBundle({ size: 3 * 1024 * 1024, text: () => assert.fail('read oversized file') }), /2 MiB/);
    assert.equal(b.authoringLayers, null);
    assert.equal(b.undoStack.length, 0);
    b.paintCurves.push(design('existing'));
    assert.throws(() => doc.apply(command(plan.op)), /versions changed/);
    a.authoringLayers.assignments.push({ collection: 'objects', id: 7, layerId: 'design' });
    assert.throws(() => collectAreaLayer(a, a.authoringLayers, 'design'), /objects/);
});

function regionFixture() {
    const state = createAuthoringLayers();
    const hash = 'a'.repeat(64);
    return {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers: projectProceduralLayers(state),
        authoringLayers: state,
        warnings: [],
        areas: [
            {
                id: 'area',
                name: 'area',
                width: 10,
                height: 10,
                source: { kind: 'test', path: 'area', sha256: hash },
                features: [],
                rasters: [],
                extensions: {},
            },
        ],
        region: {
            id: 'region',
            name: 'Region',
            cellSize: [10, 10],
            sourceHashes: { area: hash },
            areaIndex: [
                {
                    areaId: 'area',
                    name: 'area',
                    resref: 'area',
                    coord: [0, 0],
                    placement: { x: 0, y: 0, z: 0, rotation: 0 },
                    width: 10,
                    height: 10,
                    availability: 'loaded',
                    sha256: hash,
                },
            ],
            routes: [],
        },
    };
}

test('regional route copies retain source hash, geometry and opaque sections in one history entry', async () => {
    const doc = regionFixture(),
        history = new RouteHistory(doc);
    history.layerOperation({ type: 'add', layer: { id: 'roads-new', name: 'New roads', kind: 'vector' } });
    history.put({
        id: 'route:area:road%3A1',
        layerId: 'roads-new',
        kind: 'road',
        enabled: true,
        width: 2,
        geometry: {
            type: 'LineString',
            coordinates: [
                [1, 1],
                [8, 8],
            ],
        },
        properties: {
            sections: [
                {
                    id: 'section-1',
                    startAnchorId: 'anchor-1',
                    endAnchorId: 'anchor-2',
                    properties: { width: 2 },
                    routeId: 'route:area:road%3A1',
                    note: 'keep',
                    reference: { routeIds: ['route:area:road%3A1'], opaque: { label: 'survey', values: [1, 2] } },
                },
            ],
            spline: {
                type: 'cubic-bezier',
                anchors: [
                    { id: 'anchor-1', x: 1, y: 1 },
                    { id: 'anchor-2', x: 8, y: 8 },
                ],
            },
        },
        provenance: { sourceSha256: 'a'.repeat(64) },
    });
    const bundle = await exportLayerBundle(collectRegionLayer(history, 'roads-new'), () => {});
    const before = copy(history.edits()),
        steps = history.undoStack.length;
    const plan = planLayerCopy(bundle, regionLayerFrame(doc), history.authoringLayers, history.routes, ids());
    assert.ok(plan.conflicts.includes('route:area:road%3A1'));
    const copiedRoute = plan.op.records[0],
        originalSection = history.routes[0].properties.sections[0],
        copiedSection = copiedRoute.properties.sections[0];
    assert.equal(copiedSection.routeId, copiedRoute.id);
    assert.deepEqual(copiedSection.reference.routeIds, [copiedRoute.id]);
    assert.deepEqual(copiedSection, {
        ...originalSection,
        routeId: copiedRoute.id,
        reference: { ...originalSection.reference, routeIds: [copiedRoute.id] },
    });
    assert.deepEqual(copiedRoute.properties.spline.anchors, history.routes[0].properties.spline.anchors);
    const next = prepareRegionalCopy(history, plan.op);
    assert.equal(history.commit(next.routes, next.state, plan.op.layer.id), true);
    assert.equal(history.undoStack.length, steps + 1);
    assert.equal(history.routes.length, 2);
    assert.deepEqual(history.routes[1].geometry, history.routes[0].geometry);
    assert.deepEqual(history.routes[1].provenance, history.routes[0].provenance);
    const after = copy(history.edits());
    assert.equal(history.undo(), true);
    assert.deepEqual(history.edits(), before);
    assert.equal(history.redo(), true);
    assert.deepEqual(history.edits(), after);
    const reopened = new RouteHistory(doc);
    reopened.importEdits(after);
    assert.deepEqual(reopened.edits(), after);
    const changed = regionLayerFrame(doc);
    changed.hashes.area = 'b'.repeat(64);
    assert.throws(() => planLayerCopy(bundle, changed, history.authoringLayers, history.routes, ids()), /frame differs/);
    doc.region.streaming = {};
    assert.throws(() => collectRegionLayer(history, 'roads'), /unloaded content/);
});
