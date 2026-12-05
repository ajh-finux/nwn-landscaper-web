// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The brush ring (view.js setCursor) stays drawn wherever the pointer goes (plenarius/nwn-landscaper#247): three.js culls a
// line by its geometry's bounding sphere, which it works out once and never again by itself.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { View } = await import('../js/view.js');
const THREE = await import('three');

/** A camera looking straight down on area point (x, y) of an 80 m area, close enough to see 20 m or so round it. */
function cameraOver(x, y) {
    const c = new THREE.PerspectiveCamera(50, 1.6, 0.1, 1000);
    c.position.set(x, 30, 80 - y);
    c.lookAt(x, 0, 80 - y);
    c.updateMatrixWorld();
    return c;
}

/** Whether three.js would draw `obj` for camera `c`: the renderer's frustum test, run as it runs it. */
function drawn(obj, c) {
    const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
    obj.updateMatrixWorld();
    return obj.visible && (!obj.frustumCulled || f.intersectsObject(obj));
}

test('the brush ring is drawn where the pointer is after it was drawn far from there', () => {
    const view = {
        area: { sizeY: 80, heightAt: () => 5 },
        cursor: new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()),
    };
    View.prototype.setCursor.call(view, { x: 12, y: 12 }, 3);
    assert.ok(drawn(view.cursor, cameraOver(12, 12)), 'drawn at its first place');
    // The renderer works the sphere out the first time it draws the ring (WebGLRenderer, projectObject).
    view.cursor.geometry.boundingSphere ?? view.cursor.geometry.computeBoundingSphere();
    View.prototype.setCursor.call(view, { x: 68, y: 68 }, 3);
    assert.ok(drawn(view.cursor, cameraOver(68, 68)), 'drawn at its second place, 79 m away');
    // A bigger brush: its sphere grows with it.
    View.prototype.setCursor.call(view, { x: 68, y: 68 }, 30);
    assert.ok(view.cursor.geometry.boundingSphere.radius >= 30, 'the sphere covers a 30 m brush');
    View.prototype.setCursor.call(view, null);
    assert.equal(view.cursor.visible, false, 'hidden off the ground');
});
