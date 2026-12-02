// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { moveRouteControl, translateRoute, splineSegments, routePath, sampleRoute } from '../procedural/route-spline.js';
import {
    canonicalRoute,
    routeSections,
    sectionForSegment,
    sectionProperties,
    sectionRoute,
    setSectionProperties,
    joinRoutes,
    describeJoin,
    splitRouteAtAnchor,
    splitRouteAtPoint,
    addPropertyBreakAtAnchor,
    addPropertyBreakAtPoint,
    closestSplineLocation,
    assertTerrainSectionsSupported,
    validateRouteSections,
} from '../procedural/route-sections.js';

const route = (id, coordinates, width = 4, properties = {}, kind = 'road') => ({
    id,
    kind,
    layerId: 'roads',
    enabled: true,
    width,
    geometry: { type: 'LineString', coordinates },
    properties: { ...properties },
    provenance: { source: 'saved-' + id, owner: 'test' },
});
const curve = () => {
    const r = route('curve', [
        [0, 0],
        [10, 0],
    ]);
    r.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { id: 'curve-a', x: 0, y: 0, outgoing: { x: 0, y: 10 } },
            { id: 'curve-b', x: 10, y: 0, incoming: { x: 0, y: 10 } },
        ],
    };
    r.geometry.coordinates = sampleRoute(r);
    return r;
};

test('join preserves shape and source provenance for all four endpoint orientations', () => {
    for (const aEnd of ['start', 'end'])
        for (const bEnd of ['start', 'end']) {
            const a =
                aEnd === 'end'
                    ? route('A', [
                          [0, 0],
                          [10, 0],
                      ])
                    : route('A', [
                          [10, 0],
                          [0, 0],
                      ]);
            const b =
                bEnd === 'start'
                    ? route('B', [
                          [10, 0],
                          [20, 0],
                      ])
                    : route('B', [
                          [20, 0],
                          [10, 0],
                      ]);
            const result = joinRoutes(a, b, { aEnd, bEnd, gapMode: 'touch' });
            const joined = result.route;
            assert.deepEqual(
                joined.properties.spline.anchors.map(p => [p.x, p.y]),
                [
                    [0, 0],
                    [10, 0],
                    [20, 0],
                ],
            );
            assert.equal(joined.geometry.coordinates[0][0], 0);
            assert.equal(joined.geometry.coordinates.at(-1)[0], 20);
            assert.equal(joined.properties.topology.sources.length, 2);
            assert.deepEqual(
                joined.properties.topology.sources.map(s => s.routeId),
                ['A', 'B'],
            );
            assert.equal(joined.provenance.joinedSources.length, 2);
            assert.equal(joined.properties.sections.length, 1);
            assert.equal(
                JSON.stringify(a.geometry.coordinates),
                JSON.stringify(
                    aEnd === 'end'
                        ? [
                              [0, 0],
                              [10, 0],
                          ]
                        : [
                              [10, 0],
                              [0, 0],
                          ],
                ),
            );
        }
});

test('join keeps independently configured sections and a stable property break', () => {
    const a = route(
        'A',
        [
            [0, 0],
            [10, 0],
        ],
        4,
        { side: 'left' },
    );
    const b = route(
        'B',
        [
            [10, 0],
            [20, 0],
        ],
        7,
        { side: 'right' },
    );
    const joined = joinRoutes(a, b, { gapMode: 'touch' }).route;
    const sections = routeSections(joined);
    assert.equal(sections.length, 2);
    assert.equal(sections[0].properties.width, 4);
    assert.equal(sections[1].properties.width, 7);
    assert.equal(sections[0].endAnchorId, sections[1].startAnchorId);
    assert.equal(sectionForSegment(joined, 0).properties.width, 4);
    assert.equal(sectionForSegment(joined, 1).properties.width, 7);
    assert.equal(joined.properties.sections[1].startAnchorId, joined.properties.spline.anchors[1].id);
    assert.throws(
        () =>
            validateRouteSections({
                ...joined,
                properties: { ...joined.properties, sections: [{ ...sections[0], endAnchorId: sections[0].startAnchorId }, sections[1]] },
            }),
        /contiguous/,
    );
});

test('gap joins require an explicit connector or snap and preview exact endpoints', () => {
    const a = route('A', [
        [0, 0],
        [10, 0],
    ]);
    const b = route('B', [
        [12, 0],
        [20, 0],
    ]);
    const preview = describeJoin(a, b, { aEnd: 'end', bEnd: 'start' });
    assert.equal(preview.xyGap, 2);
    assert.equal(preview.touching, false);
    assert.throws(() => joinRoutes(a, b), /do not touch/);
    const connector = joinRoutes(a, b, { gapMode: 'connector' }).route;
    assert.equal(connector.properties.spline.anchors.length, 4);
    assert.equal(connector.properties.spline.anchors[1].outgoing.x, 2 / 3);
    assert.equal(connector.properties.spline.anchors[2].incoming.x, -2 / 3);
    assert.equal(connector.properties.sections.length, 1);
    const snapped = joinRoutes(a, b, { gapMode: 'snap' }).route;
    assert.equal(snapped.properties.spline.anchors[1].x, 10);
    assert.equal(snapped.properties.spline.anchors[2].x, 20);
    assert.equal(b.geometry.coordinates[0][0], 12);
    assert.throws(
        () =>
            joinRoutes(
                route('C', [
                    [0, 0],
                    [10, 0],
                ]),
                route(
                    'D',
                    [
                        [10, 1],
                        [20, 1],
                    ],
                    4,
                    {},
                    'river',
                ),
            ),
        /same kind/,
    );
    assert.throws(
        () =>
            joinRoutes(
                route('E', [
                    [0, 0],
                    [10, 0],
                ]),
                {
                    ...route('F', [
                        [10, 0],
                        [20, 0],
                    ]),
                    enabled: false,
                },
            ),
        /enabled\/disabled state/,
    );
});

test('opposite direction reverses handle orientation and left/right properties', () => {
    const a = route(
        'A',
        [
            [10, 0],
            [0, 0],
        ],
        4,
        { side: 'left', leftWidth: 2, rightWidth: 5 },
    );
    a.properties.spline = {
        type: 'cubic-bezier',
        anchors: [
            { x: 10, y: 0, outgoing: { x: -2, y: 4 } },
            { x: 0, y: 0, incoming: { x: 2, y: -4 } },
        ],
    };
    const joined = joinRoutes(
        a,
        route('B', [
            [10, 0],
            [20, 0],
        ]),
        { aEnd: 'start', bEnd: 'start' },
    ).route;
    assert.equal(joined.properties.side, 'right');
    assert.equal(joined.properties.leftWidth, 5);
    assert.equal(joined.properties.rightWidth, 2);
    assert.deepEqual(joined.properties.spline.anchors[0].outgoing, { x: 2, y: -4 });
});

test('mid-cubic split uses exact de Casteljau handles and preserves the original curve', () => {
    const r = curve();
    const result = splitRouteAtPoint(r, [5, 7.5], 'curve-second');
    const left = splineSegments(result.first.properties.spline)[0];
    const right = splineSegments(result.second.properties.spline)[0];
    assert.deepEqual(left, [
        [0, 0],
        [0, 5],
        [2.5, 7.5],
        [5, 7.5],
    ]);
    assert.deepEqual(right, [
        [5, 7.5],
        [7.5, 7.5],
        [10, 5],
        [10, 0],
    ]);
    assert.equal(result.first.properties.spline.anchors.at(-1).id, result.second.properties.spline.anchors[0].id);
    assert.equal(result.first.id, 'curve');
    assert.equal(result.second.id, 'curve-second');
    assert.deepEqual(
        r.properties.spline.anchors.map(p => [p.x, p.y]),
        [
            [0, 0],
            [10, 0],
        ],
    );
    assert.equal(routePath(result.first).includes('C'), true);
});

test('split at existing anchor and section provenance are remapped to both route records', () => {
    const r = canonicalRoute(
        route(
            'long',
            [
                [0, 0],
                [10, 0],
                [20, 0],
            ],
            4,
        ),
    );
    const result = splitRouteAtAnchor(r, 1, 'long-second');
    assert.equal(result.first.properties.spline.anchors.at(-1).id, result.second.properties.spline.anchors[0].id);
    assert.equal(routeSections(result.first).at(-1).endAnchorId, result.anchorId);
    assert.equal(routeSections(result.second)[0].startAnchorId, result.anchorId);
    assert.equal(result.first.properties.topology.split.side, 'first');
    assert.equal(result.second.properties.topology.split.side, 'second');
});

test('property breaks are stable anchor references and move with their station', () => {
    const r = curve();
    const result = addPropertyBreakAtPoint(r, [5, 7.5]);
    assert.equal(result.created, true);
    const before = routeSections(result.route);
    assert.equal(before.length, 2);
    assert.equal(before[0].endAnchorId, result.anchorId);
    assert.equal(before[1].startAnchorId, result.anchorId);
    const moved = moveRouteControl(result.route, result.anchorIndex, [6, 8]);
    const after = routeSections(moved);
    assert.equal(after[0].endAnchorId, result.anchorId);
    assert.equal(after[1].startAnchorId, result.anchorId);
    assert.deepEqual(moved.properties.spline.anchors[result.anchorIndex].id, result.anchorId);
    assert.equal(addPropertyBreakAtAnchor(moved, result.anchorIndex).created, false);
    assert.equal(closestSplineLocation(moved, [6, 8]).distance < 1e-6, true);
});

test('section properties survive JSON roundtrip and varying supported profiles pass generation preflight', () => {
    const r = route(
        'stream',
        [
            [0, 0],
            [10, 0],
        ],
        6,
        { depth: 2 },
        'river',
    );
    const br = addPropertyBreakAtPoint(r, [5, 0]);
    const sectionId = br.route.properties.sections[1].id;
    const changed = setSectionProperties(br.route, sectionId, { width: 8, depth: 4 });
    const reopened = JSON.parse(JSON.stringify(changed));
    assert.equal(sectionProperties(reopened, sectionId).width, 8);
    assert.equal(sectionProperties(reopened, sectionId).depth, 4);
    assert.equal(assertTerrainSectionsSupported(reopened), true);
    const unsupported = setSectionProperties(reopened, sectionId, { unknownTerrainEffect: 3 });
    assert.throws(() => assertTerrainSectionsSupported(unsupported), /unknownTerrainEffect/);
    assert.equal(sectionRoute(reopened, sectionId).width, 8);
    const uniform = setSectionProperties(changed, sectionId, { width: 6, depth: 2 });
    assert.equal(assertTerrainSectionsSupported(uniform), true);
});

test('connector with different section attributes inserts a property boundary at the far end', () => {
    const a = route(
        'A',
        [
            [0, 0],
            [10, 0],
        ],
        4,
    );
    const b = route(
        'B',
        [
            [12, 0],
            [20, 0],
        ],
        7,
    );
    const joined = joinRoutes(a, b, { gapMode: 'connector' }).route;
    assert.equal(joined.properties.sections.length, 2);
    assert.equal(joined.properties.sections[0].endAnchorId, joined.properties.spline.anchors[2].id);
    assert.equal(joined.properties.sections[1].startAnchorId, joined.properties.spline.anchors[2].id);
    assert.equal(joined.properties.sections[0].properties.width, 4);
    assert.equal(joined.properties.sections[1].properties.width, 7);
});

test('whole-route translation moves spline anchors and section breaks together without changing handles', () => {
    const original = curve();
    const broken = addPropertyBreakAtPoint(original, [5, 7.5]).route;
    const breakId = broken.properties.sections[1].startAnchorId;
    const moved = translateRoute(broken, 100, -25);
    assert.equal(moved.properties.spline.anchors[0].x, 100);
    assert.equal(moved.properties.spline.anchors[0].y, -25);
    assert.equal(moved.properties.spline.anchors[1].id, breakId);
    assert.equal(moved.properties.sections[1].startAnchorId, breakId);
    assert.deepEqual(moved.properties.spline.anchors[0].outgoing, broken.properties.spline.anchors[0].outgoing);
    assert.deepEqual(moved.geometry.coordinates[0], [100, -25]);
    const legacy = route('legacy', [
        [0, 0, 5],
        [10, 0, 6],
    ]);
    assert.deepEqual(translateRoute(legacy, 5, 7).geometry.coordinates, [
        [5, 7, 5],
        [15, 7, 6],
    ]);
    assert.deepEqual(legacy.geometry.coordinates, [
        [0, 0, 5],
        [10, 0, 6],
    ]);
});

test('reversing a sectioned route reverses section order, side semantics and anchor ranges', () => {
    const original = canonicalRoute(
        route(
            'sectioned',
            [
                [10, 0],
                [5, 0],
                [0, 0],
            ],
            4,
        ),
    );
    const [a, b, c] = original.properties.spline.anchors;
    original.properties.sections = [
        { id: 'left-part', startAnchorId: a.id, endAnchorId: b.id, properties: { width: 4, crown: 0.03, side: 'left' }, sources: [] },
        { id: 'right-part', startAnchorId: b.id, endAnchorId: c.id, properties: { width: 6, crown: 0.03, side: 'right' }, sources: [] },
    ];
    const joined = joinRoutes(
        original,
        route('next', [
            [10, 0],
            [20, 0],
        ]),
        { aEnd: 'start' },
    ).route;
    assert.deepEqual(
        joined.properties.sections.slice(0, 2).map(s => s.properties.width),
        [6, 4],
    );
    assert.deepEqual(
        joined.properties.sections.slice(0, 2).map(s => s.properties.side),
        ['left', 'right'],
    );
    assert.equal(joined.properties.sections[0].endAnchorId, joined.properties.sections[1].startAnchorId);
});

test('sampled export geometry respects the narrowest section width', () => {
    const r = curve();
    const coarse = sampleRoute(r);
    const anchors = r.properties.spline.anchors;
    r.properties.sections = [
        {
            id: 'narrow',
            startAnchorId: anchors[0].id,
            endAnchorId: anchors[1].id,
            properties: { width: 0.01 },
            sources: [],
        },
    ];
    assert.ok(sampleRoute(r).length > coarse.length);
});

test('join remaps colliding section identities while retaining both source records', () => {
    const a = canonicalRoute(
        route('same-a', [
            [0, 0],
            [10, 0],
        ]),
    );
    const b = canonicalRoute(
        route('same-b', [
            [10, 0],
            [20, 0],
        ]),
    );
    a.properties.sections = [
        {
            id: 'duplicate-section',
            startAnchorId: a.properties.spline.anchors[0].id,
            endAnchorId: a.properties.spline.anchors[1].id,
            properties: { width: 4 },
            sources: [{ routeId: a.id }],
        },
    ];
    b.properties.sections = [
        {
            id: 'duplicate-section',
            startAnchorId: b.properties.spline.anchors[0].id,
            endAnchorId: b.properties.spline.anchors[1].id,
            properties: { width: 6 },
            sources: [{ routeId: b.id }],
        },
    ];
    const joined = joinRoutes(a, b).route;
    assert.equal(new Set(joined.properties.sections.map(s => s.id)).size, 2);
    assert.deepEqual(
        joined.properties.sections.map(s => s.sources[0].routeId),
        [a.id, b.id],
    );
});

test('all four rejoin orientations preserve existing sections and opaque source metadata', () => {
    const a = route(
        'source-a',
        [
            [0, 0],
            [10, 0],
        ],
        4,
        { side: 'left', leftWidth: 2, rightWidth: 3 },
    );
    const b = route(
        'source-b',
        [
            [10, 0],
            [20, 0],
        ],
        7,
        { side: 'right' },
    );
    const first = joinRoutes(a, b).route;
    const opaque = { leftBankLabel: 'historic', nested: { side: 'left', rightReference: 'unchanged' } };
    first.properties.leftoverNotes = opaque;
    first.provenance.rightSource = opaque;
    first.properties.spline.anchors[1].leftAnchorMetadata = opaque;
    first.properties.sections[0].properties.leftWidth = 2;
    first.properties.sections[0].properties.rightWidth = 3;
    first.properties.sections[0].properties.rightArchive = opaque;
    first.properties.sections[0].sources[0].leftEvidence = opaque;
    const original = JSON.parse(JSON.stringify(first));
    for (const aEnd of ['start', 'end'])
        for (const bEnd of ['start', 'end']) {
            const x = aEnd === 'start' ? 0 : 20;
            const points = bEnd === 'start' ? [x, x + 10, x + 20] : [x - 20, x - 10, x];
            const other = joinRoutes(
                route(
                    'other-a',
                    [
                        [points[0], 0],
                        [points[1], 0],
                    ],
                    8,
                ),
                route(
                    'other-b',
                    [
                        [points[1], 0],
                        [points[2], 0],
                    ],
                    9,
                ),
            ).route;
            const beforeOther = JSON.parse(JSON.stringify(other));
            const options = { aEnd, bEnd };
            const preview = describeJoin(first, other, options);
            const firstWidths = aEnd === 'start' ? [7, 4] : [4, 7];
            const otherWidths = bEnd === 'end' ? [9, 8] : [8, 9];
            const oriented = routeSections(preview.a);
            assert.deepEqual(
                oriented.map(s => s.properties.width),
                firstWidths,
            );
            assert.deepEqual(
                routeSections(preview.b).map(s => s.properties.width),
                otherWidths,
            );
            assert.equal(preview.a.width, firstWidths[0]);
            assert.equal(preview.b.width, otherWidths[0]);
            assert.deepEqual(preview.a.properties.leftoverNotes, opaque);
            assert.deepEqual(preview.a.provenance, original.provenance);
            assert.deepEqual(preview.a.properties.topology, original.properties.topology);
            assert.deepEqual(preview.a.properties.spline.anchors[1].leftAnchorMetadata, opaque);
            const sourceSection = oriented.find(s => s.id === original.properties.sections[0].id);
            assert.deepEqual(sourceSection.sources, original.properties.sections[0].sources);
            assert.deepEqual(sourceSection.properties.rightArchive, opaque);
            assert.equal(sourceSection.properties.leftWidth, aEnd === 'start' ? 3 : 2);
            assert.equal(sourceSection.properties.rightWidth, aEnd === 'start' ? 2 : 3);
            assert.equal(sourceSection.properties.side, aEnd === 'start' ? 'right' : 'left');
            const joined = joinRoutes(first, other, options).route;
            assert.deepEqual(
                routeSections(joined).map(s => s.properties.width),
                [...firstWidths, ...otherWidths],
            );
            assert.deepEqual(first, original);
            assert.deepEqual(other, beforeOther);
        }
});
