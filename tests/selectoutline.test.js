// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's outline of an object on screen (selectview.js projectedOutlines) hugs what is drawn of it: a tree's round
// canopy got the hull of its box's corners, a hexagon twice as wide, and with the camera close a long sliver across the screen
// from a corner a hair in front of it. A click picks by the same outline.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const THREE = await import('three');
const { projectedOutlines, nearClipped, hullPoints } = await import('../js/selectview.js');
const { hull, hitsOf } = await import('../js/selection.js');

const RECT = { left: 100, top: 50, width: 1600, height: 1000, right: 1700, bottom: 1050 };

/** A view holding one placed object (id 1): a canopy (a sphere 5 m round, 10 m up) on a trunk, at area point (40, 40). */
function treeView() {
    const objectGroup = new THREE.Group(),
        root = new THREE.Group();
    root.userData.object = { id: 1 };
    root.position.set(40, 0, 40);
    const leaves = new THREE.Mesh(new THREE.SphereGeometry(5, 32, 16), new THREE.MeshBasicMaterial());
    leaves.position.y = 10;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 8, 12), new THREE.MeshBasicMaterial());
    trunk.position.y = 4;
    root.add(leaves, trunk);
    objectGroup.add(root);
    const camera = new THREE.PerspectiveCamera(50, RECT.width / RECT.height, 0.5, 4000);
    return { objectGroup, camera, area: { sizeY: 80 }, renderer: { domElement: { getBoundingClientRect: () => RECT } } };
}

function look(view, from, at = [40, 9, 40]) {
    view.camera.position.set(...from);
    view.camera.lookAt(...at);
    view.camera.updateMatrixWorld();
}

const area = ps => Math.abs(ps.reduce((s, p, i) => s + p.x * ps[(i + 1) % ps.length].y - ps[(i + 1) % ps.length].x * p.y, 0)) / 2;

/** What the object's every vertex in front of the camera covers on screen: the outline it should have. */
function truth(view) {
    const c = view.camera,
        ps = [];
    view.objectGroup.updateMatrixWorld(true);
    view.objectGroup.traverse(m => {
        if (!m.isMesh) return;
        const pos = m.geometry.attributes.position,
            seen = [];
        for (let i = 0; i < pos.count; i++) {
            const v = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).applyMatrix4(c.matrixWorldInverse);
            seen.push(v.toArray());
        }
        for (const p of nearClipped(seen, c.near)) {
            const v = new THREE.Vector3(...p).applyMatrix4(c.projectionMatrix);
            ps.push({ x: RECT.left + ((1 + v.x) * RECT.width) / 2, y: RECT.top + ((1 - v.y) * RECT.height) / 2 });
        }
    });
    return hull(ps);
}

for (const [what, from] of [
    ['from the side', [40 + 18, 14, 40 + 18]],
    ['from above', [40.01, 45, 40]],
    ['low and the other way', [40 - 25, 3, 40 + 6]],
]) {
    test(`the outline of a tree hugs its canopy ${what}`, () => {
        const view = treeView();
        look(view, from);
        const outline = projectedOutlines(view, new Set(['object:1'])).get('object:1'),
            want = truth(view);
        assert.ok(outline, 'an outline');
        const ratio = area(outline) / area(want);
        assert.ok(ratio > 0.93 && ratio <= 1.0001, `the outline covers what is drawn (${ratio.toFixed(3)} of it)`);
    });
}

test('with the camera in a tree its outline is cut at the near plane, not thrown across the screen', () => {
    const view = treeView();
    // (inside the canopy's box, 3 m outside the sphere, looking across it)
    look(view, [40 + 4.6, 14.6, 40 + 4.6], [30, 8, 30]);
    const outline = projectedOutlines(view, new Set(['object:1'])).get('object:1'),
        want = truth(view);
    assert.ok(outline, 'an outline');
    const far = Math.max(...want.map(p => Math.max(Math.abs(p.x - 900), Math.abs(p.y - 550))));
    for (const p of outline)
        assert.ok(Math.max(Math.abs(p.x - 900), Math.abs(p.y - 550)) <= far + 1, `(${p.x}, ${p.y}) within what is drawn`);
});

test('a click beside the canopy, inside its box, picks nothing; one on it picks the tree', () => {
    const view = treeView();
    look(view, [40 + 18, 14, 40 + 18]);
    const outlines = projectedOutlines(view, new Set(['object:1']));
    const at = (x, y, z) => {
        const v = new THREE.Vector3(x, y, z).project(view.camera);
        return { x: RECT.left + ((1 + v.x) * RECT.width) / 2, y: RECT.top + ((1 - v.y) * RECT.height) / 2 };
    };
    assert.deepEqual(hitsOf(outlines, 'box', [at(40, 10, 40)]), ['object:1']);
    // (the canopy's box's top corner on the far side, left: the box's hull took it, the sphere is 2 m off)
    assert.deepEqual(hitsOf(outlines, 'box', [at(40 - 4.6, 14.6, 40 + 4.6)]), []);
});

test('nearClipped keeps the points in front and adds where the hull crosses the near plane', () => {
    assert.deepEqual(
        nearClipped(
            [
                [0, 0, -2],
                [1, 1, -3],
            ],
            1,
        ),
        [
            [0, 0, -2],
            [1, 1, -3],
        ],
    );
    assert.deepEqual(nearClipped([[0, 0, 0.5]], 1), []);
    assert.deepEqual(
        nearClipped(
            [
                [0, 0, -3],
                [4, 2, 1],
            ],
            1,
        ),
        [
            [0, 0, -3],
            [2, 1, -1],
        ],
    );
});

test('hull points are found once a geometry and again when its vertices change', () => {
    const g = new THREE.BoxGeometry(2, 2, 2),
        first = hullPoints(g);
    assert.equal(hullPoints(g), first);
    for (const p of first)
        assert.ok(
            p.every(c => Math.abs(c) === 1),
            'only corners',
        );
    g.translate(5, 0, 0);
    assert.ok(hullPoints(g).every(p => p[0] === 4 || p[0] === 6));
});
