// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './importmap.js';
const THREE = await import('three');
const { View } = await import('../js/view.js');

test('the moved ring stays in the camera frustum on both sides of the zoom cutoff', () => {
    const view = {
        cursor: new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()),
        area: { sizeY: 320, heightAt: () => 5 },
    };
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 4000);
    camera.up.set(0, 0, -1);
    const frustum = new THREE.Frustum();
    function visibleAt(distance) {
        camera.position.set(145, 5.15 + distance, 300);
        camera.lookAt(145, 5.15, 300);
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        return frustum.intersectsObject(view.cursor);
    }

    View.prototype.setCursor.call(view, { x: 100, y: 20 }, 2);
    assert.equal(visibleAt(150), true);
    View.prototype.setCursor.call(view, { x: 145, y: 20 }, 2);
    assert.equal(visibleAt(100), true);
    assert.equal(visibleAt(90), true);
    assert.equal(visibleAt(10), true);
    assert.equal(view.cursor.geometry.boundingSphere.center.x, 145);
    View.prototype.setCursor.call(view, null);
    assert.equal(view.cursor.visible, false);
});
