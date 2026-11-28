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

test('named ground pictures keep their palette index, world UVs and lifetime across palette changes', async t => {
    const pending = new Map();
    t.mock.method(THREE.TextureLoader.prototype, 'loadAsync', url => {
        const { promise, resolve, reject } = Promise.withResolvers();
        pending.set(url, { resolve, reject });
        return promise;
    });
    const view = Object.create(View.prototype);
    view.uniforms = { uGround: { value: [] }, uGroundSize: { value: [] } };
    view.mesh = { material: view.splatMaterial() };
    const palette = ['@import:current', 'stone', '@import:missing', '@import:original'];
    const pendingLoad = view.syncImports(palette);
    assert.deepEqual([...pending.keys()], ['/api/import/current', '/api/import/missing', '/api/import/original']);
    const pic = () => {
        const texture = new THREE.Texture({ width: 256, height: 128 });
        t.mock.method(texture, 'dispose');
        return texture;
    };
    const current = pic();
    const original = pic();
    pending.get('/api/import/current').resolve(current);
    pending.get('/api/import/missing').reject(new Error('missing picture'));
    pending.get('/api/import/original').resolve(original);
    await pendingLoad;
    assert.deepEqual(view.importLayers, [0, 3]);
    assert.deepEqual(view.uniforms.uGround.value, [current, original]);
    assert.deepEqual(view.uniforms.uGroundSize.value[1].toArray(), [20, 10]);
    assert.equal(original.colorSpace, THREE.SRGBColorSpace);
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <common>\n#include <color_fragment>' };
    view.mesh.material.onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /if \(layer == 3\.0\) return ground1/);
    assert.match(shader.fragmentShader, /folded \/ uGroundSize\[1\]/);
    assert.match(shader.fragmentShader, /return texture\(uTex, vec3\(uv, layer\)\)/);
    pending.clear();
    await view.syncImports([...palette, 'dirt']);
    assert.equal(pending.size, 0);
    const superseded = view.syncImports(['@import:slow']);
    await view.syncImports(['stone']);
    assert.deepEqual(view.uniforms.uGround.value, []);
    assert.equal(original.dispose.mock.callCount(), 1);
    assert.equal(current.dispose.mock.callCount(), 1);
    const slow = pic();
    pending.get('/api/import/slow').resolve(slow);
    await superseded;
    assert.equal(slow.dispose.mock.callCount(), 1);
    assert.deepEqual(view.importLayers, []);
});
