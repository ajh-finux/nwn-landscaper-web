// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import {
    convertRoute,
    handlePoint,
    moveRouteControl,
    nearestRouteControl,
    routeControls,
    routePath,
    sampleRoute,
    validateSpline,
} from '../procedural/route-spline.js';

const route = (
    coordinates = [
        [0, 0, 10],
        [10, 0, 20],
        [20, 10, 30],
    ],
) => ({
    id: 'r',
    kind: 'road',
    enabled: false,
    width: 4,
    layerId: 'roads',
    geometry: { type: 'LineString', coordinates },
    properties: { originalCurve: { keep: true } },
    provenance: { kind: 'reference' },
});

test('legacy line stays straight and unchanged until explicit conversion', () => {
    const r = route(),
        before = JSON.stringify(r);
    assert.equal(routePath(r), 'M0 0 L10 0 L20 -10');
    assert.equal(sampleRoute(r), r.geometry.coordinates);
    const spline = convertRoute(r);
    assert.match(routePath(spline), / C/);
    assert.equal(spline.id, r.id);
    assert.equal(spline.enabled, false);
    assert.deepEqual(spline.properties.originalCurve, r.properties.originalCurve);
    assert.deepEqual(routeControls(spline), r.geometry.coordinates);
    assert.equal(JSON.stringify(r), before);
    assert.deepEqual(sampleRoute(spline), spline.geometry.coordinates);
});

test('explicit offsets, physical Z, cross-boundary control edits and roundtrip', () => {
    const r = convertRoute(
        route([
            [0, 0, 10],
            [10, 0, 20],
        ]),
    );
    const moved = moveRouteControl(r, 0, [2, 8], 'outgoing');
    assert.deepEqual(moved.properties.spline.anchors[0].outgoing, { x: 2, y: 8 });
    const changed = moveRouteControl(moved, 0, [12, 1]);
    assert.deepEqual(changed.properties.spline.anchors[0], { x: 12, y: 1, z: 10, outgoing: { x: 2, y: 8 } });
    assert.deepEqual(handlePoint(changed.properties.spline.anchors, 0, 'outgoing'), [14, 9]);
    assert.equal(sampleRoute(changed)[0][2], 10);
    assert.equal(sampleRoute(changed).at(-1)[2], 20);
    const reloaded = JSON.parse(JSON.stringify(changed));
    assert.deepEqual(sampleRoute(reloaded), changed.geometry.coordinates);
    assert.equal(routePath(reloaded), routePath(changed));
    const transient = moveRouteControl(changed, 0, [13, 3], 'anchor', false);
    assert.equal(transient.geometry, changed.geometry);
    assert.notEqual(routePath(transient), routePath(changed));
});

test('cubic rendering and samples use identical explicit control geometry', () => {
    const r = route([
        [0, 0, 0],
        [8, 0, 8],
    ]);
    r.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { x: 0, y: 0, z: 0, outgoing: { x: 0, y: 8 } },
            { x: 8, y: 0, z: 8, incoming: { x: 0, y: 8 } },
        ],
    };
    assert.equal(routePath(r), 'M0 0 C0 -8 8 -8 8 0');
    const samples = sampleRoute(r);
    assert.ok(samples.some(p => p[0] === 4 && p[1] === 6 && p[2] === 4));
    assert.ok(samples.slice(1).every((p, i) => Math.hypot(p[0] - samples[i][0], p[1] - samples[i][1]) <= 4));
    assert.deepEqual(samples, sampleRoute(r));
});

test('reject invalid, coincident and oversized splines', () => {
    assert.throws(
        () =>
            validateSpline({
                type: 'cubic-bezier',
                anchors: [
                    { x: 0, y: 0 },
                    { x: 0, y: 0 },
                ],
            }),
        /Coincident/,
    );
    assert.throws(
        () =>
            validateSpline({
                type: 'cubic-bezier',
                anchors: [
                    { x: 0, y: 0 },
                    { x: NaN, y: 0 },
                ],
            }),
        /Invalid/,
    );
    assert.throws(() => validateSpline({ type: 'cubic-bezier', anchors: Array.from({ length: 257 }, (_, x) => ({ x, y: 0 })) }), /limit/);
    assert.throws(
        () =>
            convertRoute(
                route([
                    [0, 0],
                    [1000000, 0],
                ]),
            ),
        /sampling limit/,
    );
});

test('recover saved open paint curve only when authoritative binding and full geometry match', () => {
    const hash = 'a'.repeat(64);
    const r = route(Array.from({ length: 16 }, (_, i) => [100 + (i * 9) / 15, 200]));
    r.provenance = { collection: 'paintCurves', areaId: 'a', sourceSha256: hash };
    r.properties.curve = {
        anchors: [
            { x: 0, y: 0, outgoing: { x: 3, y: 0 } },
            { x: 9, y: 0, incoming: { x: -3, y: 0 } },
        ],
    };
    const region = {
        sourceHashes: { a: hash },
        areaIndex: [{ areaId: 'a', availability: 'loaded', width: 20, height: 20, placement: { x: 100, y: 200 } }],
    };
    assert.equal(convertRoute(r, region).properties.spline.anchors.length, 2);
    r.geometry.coordinates[8][1] += 1;
    assert.equal(convertRoute(r, region).properties.spline.anchors.length, 16);
});

test('recover curved legacy samples using converter step count, not adaptive sample count', () => {
    const hash = 'b'.repeat(64);
    // Local cubic [1,1], [1,6], [11,6], [11,1]; converter uses 48 steps.
    const coordinates = Array.from({ length: 49 }, (_, i) => {
        const t = i / 48,
            u = 1 - t;
        return [100 + u ** 3 + 3 * u * u * t + 33 * u * t * t + 11 * t ** 3, 200 + u ** 3 + 18 * u * u * t + 18 * u * t * t + t ** 3];
    });
    const r = route(coordinates);
    r.provenance = { collection: 'paintCurves', areaId: 'a', sourceSha256: hash };
    r.properties.curve = {
        anchors: [
            { x: 1, y: 1, outgoing: { x: 0, y: 5 } },
            { x: 11, y: 1, incoming: { x: 0, y: 5 } },
        ],
    };
    const region = {
        sourceHashes: { a: hash },
        areaIndex: [{ areaId: 'a', availability: 'loaded', width: 20, height: 20, placement: { x: 100, y: 200 } }],
    };
    const recovered = convertRoute(r, region);
    assert.equal(recovered.properties.spline.anchors.length, 2);
    assert.equal(routePath(recovered), 'M101 -201 C101 -206 111 -206 111 -201');
    assert.notEqual(sampleRoute(recovered).length, coordinates.length);
    assert.equal(convertRoute(r, { ...region, sourceHashes: { a: 'c'.repeat(64) } }).properties.spline.anchors.length, 49);
    r.geometry.coordinates[24][1] += 0.25;
    assert.equal(convertRoute(r, region).properties.spline.anchors.length, 49);
});

test('overlapping screen-pixel controls choose nearest centre, not paint order', () => {
    const r = route([
        [0, 0],
        [10, 0],
        [20, 0],
    ]);
    r.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { x: 0, y: 0, outgoing: { x: 4, y: 0 } },
            { x: 10, y: 0, incoming: { x: -4, y: 0 }, outgoing: { x: 4, y: 0 } },
            { x: 20, y: 0, incoming: { x: -4, y: 0 } },
        ],
    };
    assert.deepEqual(nearestRouteControl(r, [10, 0], 0.2), { index: 1, key: 'anchor' });
    assert.deepEqual(nearestRouteControl(r, [14, 0], 0.2), { index: 1, key: 'outgoing' });
    assert.deepEqual(nearestRouteControl(r, [12, 0], 0.2), { index: 1, key: 'anchor' });
    assert.equal(nearestRouteControl(r, [10, 100], 1), null);
    assert.deepEqual(
        nearestRouteControl(
            route([
                [0, 0],
                [10, 0],
            ]),
            [0, 0],
            0.2,
        ),
        { index: 0, key: 'anchor' },
    );
});
