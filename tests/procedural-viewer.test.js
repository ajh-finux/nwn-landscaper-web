// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// DOM-free checks for the procedural viewer interchange and map transforms.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createAuthoringLayers } from '../js/authoring-layers.js';
import {
    bindRouteDragEscape,
    conversionWarningNotice,
    elevationColour,
    elevationPixels,
    elevationRange,
    fitView,
    geometryPath,
    gridBounds,
    layerAlpha,
    niceInterval,
    regionalWarningNotice,
    routeAnchorSelection,
    screenToWorld,
    validateDocument,
    waterAlpha,
    waterPixels,
    worldToScreen,
    zoomView,
} from '../js/procedural-viewer.js';

const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/procedural-viewer.json', import.meta.url), 'utf8'));

test('accepts six layers, a rectangular grid, null rasters and an empty area without changing source', () => {
    const doc = fixture();
    doc.unknown = { keep: true };
    const before = JSON.stringify(doc);
    assert.equal(validateDocument(doc), doc);
    assert.equal(JSON.stringify(doc), before);
    assert.equal(doc.layers.length, 6);
    assert.equal(doc.layers.filter(layer => layer.role === 'seasonal' && layer.weight === 0).length, 4);
    assert.equal(doc.areas[0].features[0].properties.originalCurve.synthetic, true);
});

test('accepts an empty document and an absent non-elevation raster', () => {
    const doc = fixture();
    doc.areas[0].rasters[1].values = null;
    assert.equal(validateDocument(doc), doc);
    doc.areas = [];
    doc.layers = [];
    assert.equal(validateDocument(doc), doc);
});

test('rejects wrong versions, axes, dangling layers, malformed geometries and sample counts', () => {
    const cases = [
        [
            doc => {
                doc.version = 2;
            },
            /format or version/,
        ],
        [
            doc => {
                doc.axes.y = 'south';
            },
            /east\/north/,
        ],
        [
            doc => {
                doc.areas[0].features[0].layerId = 'missing';
            },
            /unknown layer/,
        ],
        [
            doc => {
                doc.areas[0].features[0].geometry.coordinates = [[1, 2]];
            },
            /geometry/,
        ],
        [
            doc => {
                doc.areas[0].features[2].geometry.coordinates = [1, null];
            },
            /geometry/,
        ],
        [
            doc => {
                doc.areas[0].elevation.values.pop();
            },
            /sample count/,
        ],
        [
            doc => {
                doc.areas[0].elevation.values[0] = null;
            },
            /finite numbers/,
        ],
        [
            doc => {
                doc.areas[0].elevation.spacing = 0;
            },
            /spacing/,
        ],
        [
            doc => {
                doc.layers[0].weight = 1.1;
            },
            /influence/,
        ],
        [
            doc => {
                doc.layers.push(doc.layers[0]);
            },
            /duplicate id/,
        ],
    ];
    for (const [mutate, expected] of cases) {
        const doc = fixture();
        mutate(doc);
        assert.throws(() => validateDocument(doc), expected);
    }
});

test('layer influence and opacity multiply without changing source, including a locked layer', () => {
    const doc = fixture();
    const layer = doc.layers[1];
    assert.ok(Math.abs(layerAlpha(layer) - 0.6) < 1e-12);
    assert.equal(layerAlpha({ ...layer, visible: false }), 0);
    assert.equal(layerAlpha(doc.layers[2]), 0);
    assert.equal(layerAlpha({ ...doc.layers[0], weight: 0.25 }), 0.25);
    assert.equal(layer.weight, 0.75);
});

test('south-first rectangular samples become north-first pixels with east unchanged', () => {
    const grid = fixture().areas[0].elevation;
    const range = elevationRange(grid.values);
    assert.deepEqual(range, { min: -8, max: 20 });
    const pixels = elevationPixels(grid);
    assert.equal(pixels.length, 24);
    const rgba = value => [...elevationColour(value, range), 255];
    assert.deepEqual([...pixels], [12, 16, 20, -8, -2, 0].flatMap(rgba));
    assert.deepEqual(gridBounds(grid), { west: -10, south: -10, east: 50, north: 30 });
});

test('constant negative elevation has a valid midpoint colour and extreme finite ranges stay finite', () => {
    const range = elevationRange([-7, -7]);
    assert.deepEqual(range, { min: -7, max: -7 });
    assert.deepEqual(elevationColour(-7, range), [190, 210, 155]);
    assert.deepEqual(elevationColour(0, { min: -Number.MAX_VALUE, max: Number.MAX_VALUE }), [190, 210, 155]);
    assert.equal(elevationRange([]), null);
});

test('a 513 by 513 raster has the correct byte length and orientation', () => {
    const width = 513;
    const height = 513;
    const values = Array.from({ length: width * height }, (_, i) => Math.floor(i / width) - 256);
    const grid = { width, height, spacing: 1, origin: [0, 0], values };
    const pixels = elevationPixels(grid);
    assert.equal(pixels.length, width * height * 4);
    assert.deepEqual([...pixels.slice(0, 4)], [174, 80, 62, 255]);
    assert.deepEqual([...pixels.slice(-4)], [38, 72, 137, 255]);
});

test('fit, north-up projection and cursor-anchored zoom share the same metre transform', () => {
    const view = fitView({ width: 40, height: 20 }, 464, 264);
    assert.deepEqual(view, { scale: 10, x: 32, y: 232 });
    assert.deepEqual(worldToScreen(view, 0, 20), [32, 32]);
    assert.deepEqual(worldToScreen(view, 40, 0), [432, 232]);
    const anchor = [132, 112];
    const world = screenToWorld(view, ...anchor);
    assert.deepEqual(worldToScreen(zoomView(view, ...anchor, 30), ...world), anchor);
    assert.ok(Number.isFinite(fitView({ width: 0, height: 0 }, 20, 20).scale));
    assert.equal(niceInterval(38), 20);
    assert.equal(niceInterval(0.07), 0.05);
});

test('linework preserves east coordinates, negates north and closes polygon holes', () => {
    assert.equal(
        geometryPath({
            type: 'LineString',
            coordinates: [
                [1, 2, 4],
                [3, 4],
            ],
        }),
        'M1 -2 L3 -4',
    );
    assert.equal(
        geometryPath({
            type: 'Polygon',
            coordinates: [
                [
                    [0, 0],
                    [10, 0],
                    [10, 10],
                    [0, 0],
                ],
                [
                    [2, 2],
                    [3, 2],
                    [3, 3],
                    [2, 2],
                ],
            ],
        }),
        'M0 0 L10 0 L10 -10 L0 0 Z M2 -2 L3 -2 L3 -3 L2 -2 Z',
    );
});

test('typed water shares the north-up elevation grid and keeps null dry cells transparent', () => {
    const area = fixture().areas[0];
    const water = area.rasters.find(raster => raster?.kind === 'water');
    assert.deepEqual(gridBounds(water), gridBounds(area.elevation));
    const wet = [20, 107, 175, 255];
    const dry = [0, 0, 0, 0];
    assert.deepEqual([...waterPixels(water)], [dry, wet, wet, dry, dry, wet].flat());
    assert.deepEqual([...waterPixels({ ...water, values: null })], Array(24).fill(0));
});

test('water alpha follows opacity, influence and visibility without mutating cached pixels', () => {
    const doc = fixture();
    const water = doc.areas[0].rasters.find(raster => raster?.kind === 'water');
    const layer = doc.layers.find(item => item.id === water.layerId);
    const pixels = waterPixels(water);
    const before = [...pixels];
    assert.ok(Math.abs(waterAlpha(layer) - 0.39) < 1e-12);
    assert.equal(waterAlpha({ ...layer, visible: false }), 0);
    assert.equal(waterAlpha({ ...layer, weight: 0 }), 0);
    assert.equal(waterAlpha({ ...layer, opacity: 0 }), 0);
    assert.equal(waterAlpha({ ...layer, opacity: 1, weight: 1 }), 0.65);
    assert.deepEqual([...pixels], before);
});

test('water accepts finite negative and zero elevations, but rejects malformed wet samples', () => {
    const doc = fixture();
    const water = doc.areas[0].rasters.find(raster => raster?.kind === 'water');
    assert.equal(validateDocument(doc), doc);
    for (const value of [NaN, Infinity, -Infinity, '2', false, {}, []]) {
        water.values[0] = value;
        assert.throws(() => validateDocument(doc), /water samples must be finite numbers or null/);
    }
    water.values[0] = null;
    water.values.pop();
    assert.throws(() => validateDocument(doc), /incorrect sample count/);
    water.values = null;
    assert.equal(validateDocument(doc), doc);
});

test('conversion notices count warnings and prioritise unrecovered painted road intent', () => {
    const warnings = ['Other source warning', 'Third warning', 'No recovered painted road intent'];
    const before = JSON.stringify(warnings);
    const notice = conversionWarningNotice(warnings);
    assert.ok(notice.startsWith('3 conversion warnings: No recovered painted road intent'));
    assert.ok(notice.includes('Other source warning'));
    assert.ok(!notice.includes('Third warning'));
    assert.ok(notice.includes('Area source and warnings'));
    assert.equal(JSON.stringify(warnings), before);
    assert.equal(conversionWarningNotice([]), '');
    assert.equal(conversionWarningNotice(undefined), '');
});

test('conversion notices handle structured warnings and bound long previews', () => {
    const warning = { code: 'painted_road_intent', message: 'Road intent unavailable' };
    const notice = conversionWarningNotice([warning, 'x'.repeat(1000)]);
    assert.ok(notice.startsWith('2 conversion warnings: Road intent unavailable'));
    assert.ok(notice.length < 350);
    assert.ok(conversionWarningNotice(['Only warning']).startsWith('1 conversion warning:'));
});

import {
    boundsFor,
    datumWarnings,
    intersects,
    localToRegion,
    physicalRange,
    placementBounds,
    regionToLocal,
    RouteHistory,
    seamReport,
    validateRegionEdits,
    readRegionEditsFile,
} from '../js/region-editor.js';

function regionFixture() {
    const doc = fixture();
    const source = doc.areas[0];
    doc.areas = ['opaque-north', 'legacy-99', 'east'].map((id, i) => ({
        ...structuredClone(source),
        id,
        name: id,
        elevation: { width: 3, height: 2, origin: [0, 0], spacing: 20, values: Array(6).fill([0, 15, -5][i]) },
    }));
    doc.region = {
        id: 'region-a',
        name: 'Three areas',
        cellSize: [40, 20],
        sourceHashes: Object.fromEntries(doc.areas.map((a, i) => [a.id, String(i + 1).repeat(64)])),
        areaIndex: doc.areas
            .map((a, i) => ({
                areaId: a.id,
                name: a.name,
                resref: a.id,
                coord: [i - 1, 2],
                placement: { x: (i - 1) * 40, y: 40, z: [5, 12, 12][i], rotation: 0 },
                width: 40,
                height: 20,
                availability: 'loaded',
                sha256: String(i + 1).repeat(64),
            }))
            .concat({
                areaId: 'future',
                name: 'Future',
                resref: 'future',
                coord: [-1, 3],
                placement: { x: -40, y: 60, z: null, rotation: 0 },
                width: 40,
                height: 20,
                availability: 'unconverted',
            }),
        routes: [
            {
                id: 'stable-road',
                kind: 'road',
                layerId: 'roads',
                enabled: true,
                width: 4,
                geometry: {
                    type: 'LineString',
                    coordinates: [
                        [-30, 45, 9],
                        [-1, 45, 10],
                        [30, 45],
                    ],
                },
                properties: { originalCurve: { kept: true } },
                provenance: { kind: 'synthetic' },
            },
        ],
    };
    return doc;
}

test('region uses absolute manifest placement, not opaque names; fit/cull retain a shared transform', () => {
    const doc = regionFixture();
    assert.equal(validateDocument(doc), doc);
    const entries = doc.region.areaIndex;
    assert.deepEqual(boundsFor(entries), { west: -40, south: 40, east: 80, north: 80 });
    assert.deepEqual(boundsFor(entries.filter(e => e.availability === 'loaded')), { west: -40, south: 40, east: 80, north: 60 });
    const xy = localToRegion(entries[0].placement, [39, 2]);
    assert.deepEqual(xy, [-1, 42]);
    assert.deepEqual(regionToLocal(entries[0].placement, xy), [39, 2]);
    const view = { x: 300, y: 400, scale: 3 };
    const pixel = worldToScreen(view, ...xy);
    assert.deepEqual(screenToWorld(zoomView(view, ...pixel, 9), ...pixel), xy);
    assert.equal(intersects(placementBounds(entries[2]), { west: -40, south: 40, east: 39, north: 60 }), false);
    assert.equal(intersects(placementBounds(entries[0]), { west: 0, south: 40, east: 1, north: 60 }), true);
});

test('shared physical colour range and seam discrepancy use recorded datum; never smooth source', () => {
    const doc = regionFixture(),
        before = JSON.stringify(doc);
    assert.deepEqual(physicalRange(doc), { min: 5, max: 27 });
    assert.deepEqual(
        [...elevationPixels(doc.areas[0].elevation, physicalRange(doc), 5).slice(0, 4)],
        [...elevationColour(5, { min: 5, max: 27 }), 255],
    );
    assert.deepEqual(
        seamReport(doc).map(s => s.maxDifference),
        [22, 20],
    );
    assert.equal(JSON.stringify(doc), before);
    doc.region.areaIndex[0].placement.z = null;
    assert.deepEqual(physicalRange(doc), { min: 7, max: 27 });
    assert.equal(seamReport(doc)[0].maxDifference, null);
    assert.ok(datumWarnings(doc)[0].includes('unassigned'));
    doc.areas[1].source.FX_WORLD_Z0 = 5;
    assert.ok(datumWarnings(doc).some(w => w.includes('disagrees')));
});

test('region rejects unsupported rotation, missing datum, contradictory placement and malformed routes', () => {
    for (const mutate of [
        d => {
            d.region.areaIndex[0].placement.rotation = 90;
        },
        d => {
            delete d.region.areaIndex[0].placement.z;
        },
        d => {
            d.region.areaIndex[0].placement.x = 0;
        },
        d => {
            d.region.routes[0].geometry.coordinates[0] = [NaN, 3];
        },
        d => {
            d.region.routes[0].layerId = 'missing';
        },
        d => {
            d.region.routes.push(d.region.routes[0]);
        },
    ]) {
        const doc = regionFixture();
        mutate(doc);
        assert.throws(() => validateDocument(doc));
    }
});

test('cross-boundary node move retains identity and physical Z; undo/redo touch route records only', () => {
    const doc = regionFixture(),
        before = JSON.stringify(doc),
        history = new RouteHistory(doc);
    assert.equal(history.dirty, false);
    assert.equal(history.move('stable-road', 1, [44, 52]), true);
    const route = history.get('stable-road');
    assert.deepEqual(route.geometry.coordinates[1], [44, 52, 10]);
    assert.deepEqual(route.properties.originalCurve, { kept: true });
    assert.equal(history.undoStack.length, 1);
    assert.equal(history.undoStack[0].id, 'stable-road');
    assert.equal(history.dirty, true);
    assert.equal(history.undo(), true);
    assert.deepEqual(history.routes, doc.region.routes);
    assert.equal(history.redo(), true);
    assert.deepEqual(history.get('stable-road').geometry.coordinates[1], [44, 52, 10]);
    assert.equal(JSON.stringify(doc), before);
    const edits = history.edits();
    assert.equal(validateRegionEdits(doc, edits), edits);
    assert.equal(edits.routes[0].id, 'stable-road');
    assert.equal(Object.keys(edits.sourceHashes).length, 3);
    history.markExported();
    assert.equal(history.dirty, false);
    history.undo();
    assert.equal(history.dirty, true);
});

test('edits reject wrong base hash, mismatched region and invalid route; new edits clear redo', () => {
    const doc = regionFixture(),
        history = new RouteHistory(doc);
    const edits = history.edits();
    assert.throws(() => validateRegionEdits(doc, { ...edits, regionId: 'other' }));
    assert.throws(() => validateRegionEdits(doc, { ...edits, sourceHashes: { ...edits.sourceHashes, east: '0'.repeat(64) } }));
    assert.throws(() => validateRegionEdits(doc, { ...edits, routes: [{ ...edits.routes[0], width: 0 }] }));
    history.move('stable-road', 0, [1, 50]);
    history.undo();
    history.move('stable-road', 0, [3, 50]);
    assert.equal(history.redo(), false);
    const newRoute = { ...history.routes[0], id: 'new' };
    history.put(newRoute);
    assert.equal(history.routes.length, 2);
    history.undo();
    assert.equal(history.routes.length, 1);
    history.redo();
    assert.equal(history.routes.length, 2);
    delete doc.region.areaIndex[0].sha256;
    assert.equal(history.edits().sourceHashes['opaque-north'], '1'.repeat(64));
    delete doc.region.sourceHashes['opaque-north'];
    assert.throws(() => history.edits(), /sourceHashes/);
});

test('active route drag captures Escape outside the map and cancels before release', () => {
    let handler;
    let dragging = true;
    let cancelled = 0;
    const target = {
        addEventListener(type, listener, capture) {
            assert.equal(type, 'keydown');
            assert.equal(capture, true);
            handler = listener;
        },
    };
    bindRouteDragEscape(
        target,
        () => dragging,
        () => {
            dragging = false;
            cancelled++;
        },
    );
    const key = name => {
        const event = {
            key: name,
            prevented: false,
            stopped: false,
            preventDefault() {
                this.prevented = true;
            },
            stopPropagation() {
                this.stopped = true;
            },
        };
        handler(event);
        return event;
    };
    assert.equal(key('Enter').prevented, false);
    assert.equal(dragging, true);
    const escapeEvent = key('Escape');
    assert.equal(escapeEvent.prevented, true);
    assert.equal(escapeEvent.stopped, true);
    assert.equal(dragging, false);
    assert.equal(cancelled, 1);
    assert.equal(key('Escape').prevented, false);
    assert.equal(cancelled, 1);
});

test('disabled reference spline remains editable and preview opt-in is undoable and roundtrips', () => {
    const doc = regionFixture();
    doc.region.routes[0].enabled = false;
    const before = JSON.stringify(doc);
    const history = new RouteHistory(doc);
    assert.equal(history.convert('stable-road'), true);
    assert.equal(history.get('stable-road').enabled, false);
    history.move('stable-road', 1, [44, 52], 'outgoing');
    assert.deepEqual(history.get('stable-road').properties.spline.anchors[1].outgoing, { x: 45, y: 7 });
    history.put({ ...history.get('stable-road'), enabled: true });
    assert.equal(history.get('stable-road').enabled, true);
    history.undo();
    assert.equal(history.get('stable-road').enabled, false);
    history.redo();
    assert.equal(history.get('stable-road').enabled, true);
    const edits = JSON.parse(JSON.stringify(history.edits()));
    const reloaded = new RouteHistory(doc);
    reloaded.importEdits(edits);
    assert.deepEqual(reloaded.edits(), edits);
    assert.equal(reloaded.dirty, false);
    assert.equal(JSON.stringify(doc), before);
});

test('bounded edits file import validates source before replacing dirty authoring state', async () => {
    const doc = regionFixture();
    const history = new RouteHistory(doc);
    history.convert('stable-road');
    history.move('stable-road', 1, [44, 52], 'outgoing');
    const saved = history.edits();
    const file = value => {
        const content = JSON.stringify(value);
        return { size: Buffer.byteLength(content), text: async () => content };
    };
    history.move('stable-road', 1, [8, 52]);
    const before = JSON.stringify(history.edits());
    const undoCount = history.undoStack.length;
    const wrongHash = { ...saved, sourceHashes: { ...saved.sourceHashes, east: '0'.repeat(64) } };
    await assert.rejects(readRegionEditsFile(doc, file(wrongHash)), /source hash mismatch/);
    await assert.rejects(readRegionEditsFile(doc, file({ ...saved, regionId: 'wrong' })), /region or version mismatch/);
    await assert.rejects(
        readRegionEditsFile(doc, {
            size: 64 * 1024 * 1024 + 1,
            text: async () => {
                throw new Error('Oversize file must not be read');
            },
        }),
        /64 MiB/,
    );
    await assert.rejects(readRegionEditsFile(doc, { size: 1, text: async () => '{' }), SyntaxError);
    assert.equal(JSON.stringify(history.edits()), before);
    assert.equal(history.undoStack.length, undoCount);
    assert.equal(history.dirty, true);
    history.importEdits(await readRegionEditsFile(doc, file(saved)));
    assert.deepEqual(history.edits(), saved);
    assert.equal(history.dirty, false);
    assert.equal(history.undoStack.length, 0);
});

test('regional warning banner remains compact with 169 areas and hundreds of seam diagnostics', () => {
    const seams = [];
    for (let y = 0; y < 13; y++) {
        for (let x = 0; x < 13; x++) {
            const id = 'area-' + (y * 13 + x);
            if (x < 12) seams.push({ areas: [id, 'area-' + (y * 13 + x + 1)], status: 'compared', maxAbsDeltaM: 0 });
            if (y < 12) seams.push({ areas: [id, 'area-' + ((y + 1) * 13 + x)], status: 'compared', maxAbsDeltaM: 0.0000001 });
        }
    }
    for (const [i, delta] of [2, 22, 0.01, 12, 8, 0.012].entries()) {
        seams[i] = { areas: ['seam-' + i, 'other-' + i], status: 'compared', maxAbsDeltaM: delta };
    }
    seams[6].status = 'unassigned';
    seams[7].status = 'gap';
    const warnings = Array.from({ length: 235 }, (_, i) => 'Converter warning ' + i + ' ' + 'x'.repeat(200));
    warnings.push('No recovered painted road intent');
    warnings.push('Recovered reference road courses are historical and preview off. ' + 'x'.repeat(300));
    const datums = Array.from({ length: 39 }, (_, i) => 'Unassigned datum ' + i);
    const before = JSON.stringify({ warnings, datums, seams });
    const notice = regionalWarningNotice(warnings, datums, seams);
    assert.ok(notice.length <= 400);
    assert.ok(!notice.includes('\n'));
    assert.ok(notice.startsWith('237 conversion warnings (reference/recovery): Recovered reference road courses'));
    assert.ok(notice.includes('39 datum warnings'));
    assert.ok(notice.includes('5 >0.01 m: seam-1/other-1 22 m; seam-3/other-3 12 m; seam-4/other-4 8 m'));
    assert.ok(notice.includes('+2 more mismatches'));
    assert.ok(notice.includes('305 ≤0.01 m'));
    assert.ok(notice.includes('2 not comparable'));
    assert.ok(notice.includes('Area source and warnings'));
    assert.ok(!notice.includes('Converter warning 0'));
    assert.ok(!notice.includes('seam-0/other-0'));
    assert.equal(JSON.stringify({ warnings, datums, seams }), before);
});

test('regional warning banner also summarizes computed seams and handles empty diagnostics', () => {
    assert.equal(regionalWarningNotice([], [], []), '');
    const seams = [
        { areas: ['north', 'south'], maxDifference: 0 },
        { areas: ['east', 'west'], maxDifference: 0.01 },
        { areas: ['a', 'b'], maxDifference: 0.02 },
        { areas: ['c', 'd'], maxDifference: null },
    ];
    const notice = regionalWarningNotice(['No recovered painted road intent'], [], seams);
    assert.ok(notice.includes('No recovered painted road intent'));
    assert.ok(notice.includes('1 >0.01 m: a/b 0.02 m'));
    assert.ok(notice.includes('2 ≤0.01 m'));
    assert.ok(notice.includes('1 not comparable'));
});

test('regional route join and split are atomic, undoable and retain section provenance', () => {
    const doc = regionFixture();
    const first = doc.region.routes[0];
    first.enabled = false;
    const second = {
        id: 'stable-road-extension',
        kind: 'road',
        layerId: first.layerId,
        enabled: false,
        width: 6,
        geometry: {
            type: 'LineString',
            coordinates: [
                [30, 45],
                [40, 45],
            ],
        },
        properties: { material: 'gravel' },
        provenance: { source: 'second-source' },
    };
    doc.region.routes.push(second);
    const history = new RouteHistory(doc);
    const before = JSON.stringify(history.edits());
    assert.equal(history.join(first.id, second.id, { gapMode: 'touch' }), true);
    assert.equal(history.routes.length, 1);
    const joined = history.get(first.id);
    assert.equal(joined.properties.sections.length, 2);
    assert.deepEqual(
        joined.properties.sections.map(s => s.properties.width),
        [4, 6],
    );
    assert.deepEqual(
        joined.properties.topology.sources.map(s => s.routeId),
        [first.id, second.id],
    );
    assert.equal(joined.enabled, false);
    const breakResult = history.propertyBreak(first.id, { anchorIndex: 1 });
    const markerId = breakResult.anchorId;
    assert.equal(history.get(first.id).properties.sections[1].startAnchorId, markerId);
    history.translate(first.id, 12, -8);
    assert.equal(history.get(first.id).properties.sections[1].startAnchorId, markerId);
    assert.equal(history.get(first.id).properties.spline.anchors[1].x, 11);
    assert.equal(history.undo(), true);
    assert.equal(history.get(first.id).properties.spline.anchors[1].x, -1);
    assert.equal(history.redo(), true);
    assert.equal(history.undo(), true);
    assert.equal(history.get(first.id).properties.spline.anchors[1].x, -1);
    assert.equal(history.undo(), true);
    assert.equal(history.undo(), true);
    assert.equal(history.routes.length, 2);
    assert.equal(JSON.stringify(history.edits()), before);
    assert.equal(history.redo(), true);
    const split = history.split(first.id, { anchorIndex: 2 }, 'stable-road-extension-split');
    assert.equal(history.routes.length, 2);
    assert.equal(split.first.properties.spline.anchors.at(-1).id, split.second.properties.spline.anchors[0].id);
    assert.equal(history.undo(), true);
    assert.equal(history.routes.length, 1);
    assert.equal(history.redo(), true);
    assert.equal(history.routes.length, 2);
    const edits = JSON.parse(JSON.stringify(history.edits()));
    const restored = new RouteHistory(doc);
    restored.importEdits(edits);
    assert.deepEqual(restored.edits(), edits);
    assert.equal(restored.routes.length, 2);
});

test('route topology operations refuse locked or incompatible layers without changing state', () => {
    const doc = regionFixture();
    const a = doc.region.routes[0];
    doc.region.routes.push({
        id: 'other-kind',
        kind: 'river',
        layerId: 'roads',
        enabled: true,
        width: 4,
        geometry: {
            type: 'LineString',
            coordinates: [
                [30, 45],
                [40, 45],
            ],
        },
        properties: { depth: 1 },
        provenance: {},
    });
    const history = new RouteHistory(doc);
    const before = JSON.stringify(history.snapshot());
    assert.throws(() => history.join(a.id, 'other-kind', { gapMode: 'touch' }), /same kind/);
    const layerDoc = regionFixture();
    const otherLayer = { ...layerDoc.region.routes[0], id: 'other-layer', layerId: 'water' };
    layerDoc.region.routes.push(otherLayer);
    layerDoc.authoringLayers = createAuthoringLayers(undefined, { proceduralLayers: layerDoc.layers });
    layerDoc.authoringLayers.assignments.push({ collection: 'routes', id: otherLayer.id, layerId: otherLayer.layerId });
    const differentLayerHistory = new RouteHistory(layerDoc);
    assert.equal(differentLayerHistory.layer(differentLayerHistory.get(otherLayer.id)).id, 'water');
    const differentLayerBefore = JSON.stringify(differentLayerHistory.snapshot());
    assert.throws(() => differentLayerHistory.join(a.id, 'other-layer', { gapMode: 'touch' }), /same unlocked layer/);
    assert.equal(JSON.stringify(differentLayerHistory.snapshot()), differentLayerBefore);
    assert.equal(JSON.stringify(history.snapshot()), before);
    const layer = history.authoringLayers.layers.find(l => l.id === 'roads');
    layer.locked = true;
    const locked = JSON.stringify(history.snapshot());
    assert.throws(() => history.split(a.id, { anchorIndex: 1 }, 'locked-split'), /Locked/);
    assert.throws(() => history.propertyBreak(a.id, { anchorIndex: 1 }), /Locked/);
    assert.equal(JSON.stringify(history.snapshot()), locked);
});

test('fresh regional route controls handle no selection with empty or populated routes', () => {
    for (const empty of [true, false]) {
        const doc = regionFixture();
        if (empty) doc.region.routes = [];
        const history = new RouteHistory(doc);
        const before = JSON.stringify(history.snapshot());
        // mountViewer/loadDocument clears both selections before refreshRoutes.
        const route = history.get(null);
        assert.deepEqual(routeAnchorSelection(route, null), { selected: false, canSplit: false });
        assert.deepEqual(routeAnchorSelection(null, null, true), { selected: false, canSplit: false });
        assert.deepEqual(routeAnchorSelection(undefined, undefined), { selected: false, canSplit: false });
        assert.equal(JSON.stringify(history.snapshot()), before);
        assert.equal(history.undoStack.length, 0);
    }
});

test('split control requires the selected route and an unlocked interior anchor', () => {
    const history = new RouteHistory(regionFixture());
    const route = history.get('stable-road');
    const control = { id: route.id, key: 'anchor', index: 1 };
    assert.deepEqual(routeAnchorSelection(route, control), { selected: true, canSplit: true });
    assert.deepEqual(routeAnchorSelection(route, control, true), { selected: true, canSplit: false });
    assert.deepEqual(routeAnchorSelection(route, null), { selected: false, canSplit: false });
    assert.deepEqual(routeAnchorSelection(null, control), { selected: false, canSplit: false });
    assert.deepEqual(routeAnchorSelection(route, { ...control, id: 'stale' }), { selected: false, canSplit: false });
    assert.deepEqual(routeAnchorSelection(route, { ...control, key: 'incoming' }), { selected: false, canSplit: false });
    for (const index of [0, 2, -1, 3, NaN, 1.5])
        assert.deepEqual(routeAnchorSelection(route, { ...control, index }), { selected: true, canSplit: false });
});
