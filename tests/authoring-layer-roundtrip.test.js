// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { createAuthoringLayers, applyLayerOperation, layerFor, projectProceduralLayers } from '../js/authoring-layers.js';
import { convertArea, validateDocument, canonicalLayersForDocument, initialLayers } from '../procedural/model.js';
import { composeRegion, validateRegion } from '../procedural/region.js';
import { packageRegion, packageSources, verifyDetail } from '../procedural/region-package.js';

const sha = v => createHash('sha256').update(v).digest('hex');
const apply = (state, op) => applyLayerOperation(state, op).state;
const heights = Buffer.alloc(17 * 17 * 4).toString('base64');
const grid = {
    format: 1,
    area_tiles: [1, 1],
    areas: [
        { resref: 'west', name: 'West', coord: [-2, 3], vertical_datum_m: 8 },
        { resref: 'east', name: 'East', coord: [-1, 3], vertical_datum_m: 8 },
    ],
};
function saved(name, roadLayer) {
    let state = createAuthoringLayers();
    for (const [id, kind] of [
        ['paths', 'vector'],
        ['forest', 'vector'],
        ['decor', 'objects'],
        ['references', 'reference'],
        ['latesummer', 'seasonal'],
    ]) {
        state = apply(state, {
            type: 'add',
            layer: { id, name: id, kind, properties: kind === 'seasonal' ? { weight: 0.3, profile: 'dry' } : { future: 'retained' } },
        });
    }
    for (const [collection, id, layerId] of [
        ['paintCurves', 'r', roadLayer],
        ['paintCurves', 's', 'water'],
        ['paintCurves', 'f', 'forest'],
        ['objects', 7, 'decor'],
        ['objects', '7', 'objects'],
        ['originals', 'native-1', 'decor'],
    ])
        state = apply(state, { type: 'assign', collection, id, layerId });
    state = apply(state, {
        type: 'putImage',
        image: {
            id: 'legacy',
            layerId: 'references',
            source: { kind: 'underlay', name },
            x: -1,
            y: 2,
            w: 12,
            h: 8,
            angle: 0.37,
        },
    });
    state = apply(state, {
        type: 'putImage',
        image: {
            id: 'second',
            layerId: 'references',
            source: { kind: 'underlay', name, layer: 'second' },
            x: 3,
            y: 5,
            w: 4,
            h: 6,
            angle: -0.2,
        },
    });
    state.extensions.future = { name };
    state.futureRoot = { rev: 2 };
    const curve = (id, featureKind, y) => ({
        id,
        featureKind,
        authoringOnly: true,
        radius: 1,
        anchors: [
            { x: 1, y, outgoing: { x: 1, y: 0.25 } },
            { x: 7, y: y + 1, incoming: { x: -1, y: 0.25 } },
        ],
    });
    return {
        name,
        tiles: 1,
        heights,
        objects: [
            { id: 7, x: 2, y: 3 },
            { id: '7', x: 4, y: 5 },
        ],
        paintCurves: [
            curve('r', 'road', 1),
            curve('s', 'stream', 3),
            curve('f', 'forest-edge', 5),
            {
                id: 'unclassified',
                authoringOnly: true,
                anchors: [
                    { x: 1, y: 7 },
                    { x: 3, y: 8 },
                ],
            },
            {
                id: 'legacy-road',
                radius: 2,
                anchors: [
                    { x: 2, y: 1 },
                    { x: 6, y: 2 },
                ],
            },
        ],
        authoringLayers: state,
        futureTerrainMeta: { original: 'retained' },
    };
}
function converted(resref, input) {
    const doc = convertArea(input, {
        path: input.name + '.json',
        sha256: sha(JSON.stringify(input)),
        originals: [{ key: 'native-1', kind: 'placeable', x: 6, y: 7 }],
    });
    return { resref, doc, sha256: sha(JSON.stringify(doc)) };
}
const feature = (doc, id) => doc.areas[0].features.find(f => f.provenance.originalId === id);
const sourcePair = () => [converted('west', saved('source west', 'paths')), converted('east', saved('source east', 'roads'))];

test('untouched legacy converter keeps the original eight layer defaults; canonical adoption is explicit', () => {
    const legacy = convertArea({ name: 'legacy', tiles: 1, heights }, { path: 'legacy.json', sha256: sha('legacy') });
    assert.equal(legacy.authoringLayers, undefined);
    assert.deepEqual(legacy.layers, initialLayers());
    const state = canonicalLayersForDocument(legacy);
    assert.equal(state.layers.length, 8);
    assert.equal(state.layers.find(l => l.id === 'water').name, 'Streams');
    assert.equal(state.layers.find(l => l.id === 'base').locked, false);
    assert.deepEqual(
        projectProceduralLayers(state)
            .filter(l => l.role === 'seasonal')
            .map(l => l.weight),
        [0, 0, 0, 0],
    );
    assert.deepEqual(
        legacy.areas[0].rasters.map(r => r.layerId),
        ['base'],
    );
    assert.ok(legacy.warnings.some(w => w.includes('intent is not inferred')));
});

test('converter preserves exact source IDs, typed memberships, flags, metadata and seasons', () => {
    const input = saved('source west', 'paths');
    const before = JSON.stringify(input);
    const { doc } = converted('west', input);
    assert.equal(JSON.stringify(input), before);
    assert.equal(validateDocument(doc), doc);
    assert.deepEqual(doc.layers, projectProceduralLayers(doc.authoringLayers));
    assert.equal(doc.layers.filter(l => l.role === 'seasonal').length, 5);
    assert.equal(doc.layers.find(l => l.id === 'latesummer').weight, 0.3);
    assert.equal(feature(doc, 7).layerId, 'decor');
    assert.equal(feature(doc, '7').layerId, 'objects');
    assert.notEqual(feature(doc, 7).id, feature(doc, '7').id);
    assert.equal(feature(doc, 'native-1').layerId, 'decor');
    assert.equal(feature(doc, 'r').layerId, 'paths');
    assert.equal(feature(doc, 's').kind, 'river');
    assert.equal(feature(doc, 's').layerId, 'water');
    assert.equal(feature(doc, 'f').kind, 'forest-edge');
    assert.equal(feature(doc, 'f').layerId, 'forest');
    assert.equal(feature(doc, 'f').properties.authoringOnly, true);
    assert.deepEqual(feature(doc, 'f').properties.curve, input.paintCurves[2]);
    assert.equal(feature(doc, 'unclassified').kind, 'design-curve');
    assert.equal(feature(doc, 'unclassified').layerId, 'base');
    assert.equal(feature(doc, 'legacy-road').kind, 'road');
    assert.equal(feature(doc, 'legacy-road').layerId, 'roads');
    assert.deepEqual(doc.authoringLayers.images, input.authoringLayers.images);
    assert.deepEqual(doc.authoringLayers.extensions, input.authoringLayers.extensions);
    assert.deepEqual(doc.authoringLayers.futureRoot, input.authoringLayers.futureRoot);
    assert.deepEqual(doc.areas[0].extensions.sourceMetadata, { futureTerrainMeta: { original: 'retained' } });
    const mismatch = JSON.parse(JSON.stringify(doc));
    mismatch.layers.find(l => l.id === 'roads').visible = false;
    assert.throws(() => validateDocument(mismatch), /projection disagree/);
});

test('composition keeps original source IDs, distinct memberships, local images and exact global design controls', () => {
    const sources = sourcePair();
    const before = JSON.stringify(sources);
    const doc = composeRegion(grid, sources);
    assert.equal(JSON.stringify(sources), before);
    assert.equal(validateRegion(doc), doc);
    assert.deepEqual(doc.region.sourceHashes, { east: sources[1].sha256, west: sources[0].sha256 });
    const state = doc.authoringLayers;
    assert.equal(layerFor(state, 'paintCurves', 'r', 'west').id, 'paths');
    assert.equal(layerFor(state, 'paintCurves', 'r', 'east').id, 'roads');
    assert.equal(layerFor(state, 'objects', 7, 'west').id, 'decor');
    assert.equal(layerFor(state, 'objects', '7', 'west').id, 'objects');
    const f = doc.region.routes.find(r => r.kind === 'forest-edge' && r.provenance.areaId === 'west');
    assert.equal(f.enabled, false);
    assert.equal(f.properties.authoringOnly, true);
    assert.equal(f.provenance.originalId, 'f');
    assert.equal(f.provenance.sourceSha256, sources[0].sha256);
    assert.deepEqual(f.properties.spline, {
        type: 'cubic-bezier',
        anchors: [
            { x: -19, y: 35, outgoing: { x: 1, y: 0.25 } },
            { x: -13, y: 36, incoming: { x: -1, y: 0.25 } },
        ],
    });
    assert.deepEqual(f.geometry.coordinates[0], [-19, 35]);
    assert.deepEqual(f.geometry.coordinates.at(-1), [-13, 36]);
    assert.equal(layerFor(state, 'routes', f.id).id, 'forest');
    assert.ok(doc.region.routes.filter(r => r.properties.authoringOnly).every(r => r.enabled === false));
    assert.ok(doc.region.routes.filter(r => r.provenance.originalId === 'legacy-road').every(r => r.enabled === true));
    assert.ok(doc.region.routes.some(r => r.kind === 'design-curve' && r.properties.displayWidthDefault));
    assert.equal(state.images.length, 4);
    const image = state.images.find(i => i.areaId === 'west' && i.id === 'legacy');
    assert.deepEqual([image.x, image.y, image.w, image.h, image.angle], [-1, 2, 12, 8, 0.37]);
    assert.equal(image.source.layer, undefined);
    assert.deepEqual(state.extensions.sourceAreas.west, {
        extensions: { future: { name: 'source west' } },
        extra: { futureRoot: { rev: 2 } },
    });
    assert.deepEqual(doc, composeRegion(grid, [...sources].reverse()));
});

test('canonical conversion, composition, both packaging modes and verified details round trip', () => {
    const sources = sourcePair();
    const original = composeRegion(grid, sources);
    const before = JSON.stringify(original);
    const monolithicDetails = new Map(),
        incrementalDetails = new Map();
    const mono = packageRegion(original, { maxSide: 5, onDetail: d => monolithicDetails.set(d.areaId, d.bytes) });
    const reads = [];
    const incremental = packageSources(
        grid,
        sources.map(s => ({ resref: s.resref })),
        {
            maxSide: 5,
            readSource: b => {
                reads.push(b.resref);
                return sources.find(s => s.resref === b.resref);
            },
            onDetail: d => incrementalDetails.set(d.areaId, d.bytes),
        },
    );
    assert.equal(JSON.stringify(original), before);
    assert.deepEqual(reads, ['east', 'west', 'east', 'west']);
    for (const output of [mono, incremental]) {
        assert.deepEqual(output.overview.authoringLayers, original.authoringLayers);
        assert.deepEqual(output.overview.layers, original.layers);
        assert.deepEqual(output.overview.region.routes, original.region.routes);
        assert.deepEqual(output.overview.region.sourceHashes, original.region.sourceHashes);
        assert.equal(validateRegion(output.overview), output.overview);
    }
    for (const [output, details] of [
        [mono, monolithicDetails],
        [incremental, incrementalDetails],
    ]) {
        const detail = verifyDetail(details.get('west'), output.overview, 'west');
        assert.deepEqual(detail.areas, [original.areas.find(a => a.id === 'west')]);
        assert.deepEqual(detail.authoringLayers.layers, original.authoringLayers.layers);
        assert.equal(detail.authoringLayers.images.length, 2);
        assert.ok(detail.authoringLayers.images.every(i => i.areaId === 'west'));
        assert.equal(layerFor(detail.authoringLayers, 'paintCurves', 'r', 'west').id, 'paths');
        assert.equal(layerFor(detail.authoringLayers, 'paintCurves', 'r', 'east').id, 'roads');
        assert.equal(detail.authoringLayers.extensions.sourceAreas.east, undefined);
        assert.equal(detail.authoringLayers.images.find(i => i.id === 'second').source.layer, 'second');
        const corrupt = Buffer.from(details.get('west'));
        corrupt[0] ^= 1;
        assert.throws(() => verifyDetail(corrupt, output.overview, 'west'), /SHA-256 mismatch/);
    }
});

test('conflicting canonical definitions reject composition rather than silently dropping one', () => {
    const sources = sourcePair();
    const d = sources[1].doc;
    d.authoringLayers = apply(d.authoringLayers, { type: 'update', id: 'forest', patch: { opacity: 0.2 } });
    d.layers = projectProceduralLayers(d.authoringLayers);
    sources[1].sha256 = sha(JSON.stringify(d));
    assert.throws(() => composeRegion(grid, sources), /Conflicting authoring layer ID/);
});

test('mixed legacy and canonical sources retain legacy entity membership and streamed metadata', () => {
    const west = converted('west', saved('source west', 'paths'));
    const east = converted('east', {
        name: 'source east',
        tiles: 1,
        heights,
        things: [{ id: 2, kind: 'waypoint', x: 2, y: 3 }],
        paintCurves: [
            {
                id: 'old',
                radius: 1,
                anchors: [
                    { x: 1, y: 1 },
                    { x: 4, y: 4 },
                ],
            },
        ],
    });
    assert.equal(east.doc.authoringLayers, undefined);
    const sources = [west, east];
    const doc = composeRegion(grid, sources);
    assert.equal(layerFor(doc.authoringLayers, 'things', 2, 'east').id, 'objects');
    assert.equal(layerFor(doc.authoringLayers, 'paintCurves', 'old', 'east').id, 'roads');
    const out = packageSources(
        grid,
        sources.map(s => ({ resref: s.resref })),
        {
            maxSide: 5,
            readSource: b => sources.find(s => s.resref === b.resref),
        },
    );
    assert.deepEqual(out.overview.authoringLayers, doc.authoringLayers);
    assert.deepEqual(out.overview.region.sourceHashes, doc.region.sourceHashes);
});

test('explicit design controls keep their real shape; invalid controls are not silently repaired or generated', () => {
    const input = saved('source west', 'paths');
    input.paintCurves.push(
        {
            id: 'overhang',
            featureKind: 'cliff',
            authoringOnly: true,
            anchors: [
                { x: 1, y: 1, outgoing: { x: 2, y: -5 } },
                { x: 7, y: 1, incoming: { x: -2, y: -5 } },
            ],
        },
        {
            id: 'coincident',
            featureKind: 'custom-edge',
            authoringOnly: true,
            anchors: [
                { x: 2, y: 2 },
                { x: 2, y: 2 },
            ],
        },
    );
    const doc = composeRegion(grid, [converted('west', input)]);
    const overhang = doc.region.routes.find(r => r.provenance.originalId === 'overhang');
    assert.equal(overhang.kind, 'cliff');
    assert.ok(overhang.geometry.coordinates.some(p => p[1] < 30));
    assert.deepEqual(overhang.properties.spline.anchors[0], { x: -19, y: 31, outgoing: { x: 2, y: -5 } });
    const invalid = doc.region.routes.find(r => r.provenance.originalId === 'coincident');
    assert.equal(invalid.enabled, false);
    assert.equal(invalid.properties.spline, undefined);
    assert.ok(doc.warnings.some(w => w.includes('retained without editable spline')));
});
