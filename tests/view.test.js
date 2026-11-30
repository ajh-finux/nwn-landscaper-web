// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './importmap.js';
const THREE = await import('three');
const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
const { View } = await import('../js/view.js');
const { seed } = await import('../js/softpaint.js');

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
    const previousDocument = globalThis.document;
    globalThis.document = {
        createElement(tag) {
            assert.equal(tag, 'canvas');
            return {
                getContext: () => ({
                    drawImage() {},
                    getImageData: () => ({ data: new Uint8ClampedArray(64 * 64 * 4).fill(128) }),
                }),
            };
        },
    };
    t.after(() => {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    });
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
    assert.ok(Math.abs(view.importLumas.get(3) - 128 / 255) < 1e-10);
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <common>\n#include <color_fragment>' };
    view.mesh.material.onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /if \(layer == 3\.0\) return ground1/);
    assert.match(shader.fragmentShader, /#define FINUX_SPLAT\(l\).*\(l\) == 3\.0 \? ground1.*TRIPLANAR\(l\)/);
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

test('setLayers writes the GPU layer table for ordinary, loaded and missing imported textures', () => {
    const view = Object.create(View.prototype);
    const table = new THREE.DataTexture(new Float32Array(256 * 2 * 4), 256, 2, THREE.RGBAFormat, THREE.FloatType);
    view.uniforms = { uLayers: { value: table } };
    view.library = {
        byId: new Map([
            ['grass', { edge: 'broken', metres: 8, repeats: 2 }],
            ['sand', { edge: 'soft', metres: 6, vary: true }],
            ['stone', { edge: 'crisp', metres: 3 }],
        ]),
    };
    const row = (r, k) => Array.from(table.image.data.subarray((r * 256 + k) * 4, (r * 256 + k + 1) * 4));
    function check(k, edge, luma, metres, vary) {
        const s = seed(view.area.palette[k]);
        assert.deepEqual(row(0, k), [edge, luma, s & 0xffff, s >>> 16]);
        assert.deepEqual(row(1, k), [metres, vary, 0, 0]);
    }

    // Ordinary startup: no import images at all.
    view.area = { palette: ['grass', 'sand', 'stone'] };
    view.importLayers = [];
    view.importLumas = new Map();
    let version = table.version;
    view.setLayers([0.25, 0.5, 0.75]);
    assert.equal(table.version, version + 1);
    check(0, 1, 0.25, 8, 3);
    check(1, 2, 0.5, 6, 1.5);
    check(2, 0, 0.75, 3, 0);

    // The successful imports need not be contiguous or at layer zero.
    // The failed picture uses the regular texture array's fallback.
    view.area.palette = ['grass', '@import:current', '@import:missing', 'sand', '@import:original', 'stone'];
    view.importLayers = [1, 4];
    view.importLumas = new Map([
        [1, 0.125],
        [4, 0.875],
    ]);
    version = table.version;
    view.setLayers([0.25, 0.5, 0.375, 0.5, 0.5, 0.75]);
    assert.equal(table.version, version + 1);
    assert.equal(view.uniforms.uLayers.value, table);
    check(0, 1, 0.25, 8, 3);
    check(1, 0, 0.125, 4, 0);
    check(2, 1, 0.375, 4, 1.5);
    check(3, 2, 0.5, 6, 1.5);
    check(4, 0, 0.875, 4, 0);
    check(5, 0, 0.75, 3, 0);

    // A new palette reuses the uniform but clears every obsolete texel.
    view.area.palette = ['stone'];
    view.importLayers = [];
    view.importLumas = new Map();
    version = table.version;
    view.setLayers();
    assert.equal(table.version, version + 1);
    check(0, 0, 0.5, 3, 0);
    for (let k = 1; k < 256; k++) {
        assert.deepEqual(row(0, k), [0, 0, 0, 0]);
        assert.deepEqual(row(1, k), [0, 0, 0, 0]);
    }
    table.dispose();
});

test('original thing models keep their material shader contract and night-visible wash', () => {
    const map = new THREE.Texture();
    const alphaMap = new THREE.Texture();
    const basic = new THREE.MeshBasicMaterial({
        color: 0x986432,
        map,
        alphaMap,
        transparent: true,
        opacity: 0.35,
        alphaTest: 0.3,
        depthWrite: false,
        side: THREE.DoubleSide,
    });
    const lambert = new THREE.MeshLambertMaterial({
        color: 0x648932,
        emissive: 0x010203,
        emissiveIntensity: 0.8,
        map,
        alphaTest: 0.3,
        side: THREE.DoubleSide,
    });
    const geometry = new THREE.BoxGeometry();
    const model = new THREE.Group();
    model.add(new THREE.Mesh(geometry, basic), new THREE.Mesh(geometry, lambert));

    const view = Object.assign(Object.create(View.prototype), {
        scene: new THREE.Scene(),
        area: {},
        models: {},
        thingModel: () => 'fixture',
        thingModelAt: () => model,
    });
    const p = new THREE.Vector3(2, 3, 4);
    const draw = () => {
        const { put, end } = view.beginThingModels();
        assert.equal(put({ bearing: 0.5 }, 'original', p, false, true), true);
        assert.equal(put({}, 'added', p, false, false), true);
        end();
    };
    draw();
    const ghost = view.thingCopies.get('o:original');
    const [washedBasic, washedLit] = ghost.children.map(m => m.material);
    assert.notEqual(washedBasic, basic);
    assert.notEqual(washedLit, lambert);
    assert.equal(washedBasic.isMeshBasicMaterial, true);
    assert.equal(washedLit.isMeshLambertMaterial, true);

    // Three's refreshUniformsCommon dereferences uniforms.emissive whenever
    // material.emissive is truthy. Basic has no such uniform, Lambert does.
    assert.equal(THREE.ShaderLib.basic.uniforms.emissive, undefined);
    assert.equal(washedBasic.emissive, undefined);
    assert.ok(THREE.ShaderLib.lambert.uniforms.emissive.value.isColor);
    assert.equal(washedLit.emissive.getHex(), 0x30353b);
    assert.equal(washedLit.emissiveIntensity, lambert.emissiveIntensity);
    for (const [washed, source] of [
        [washedBasic, basic],
        [washedLit, lambert],
    ]) {
        assert.equal(washed.color.getHex(), 0xb4bac2);
        for (const property of ['map', 'alphaMap', 'transparent', 'opacity', 'alphaTest', 'depthWrite', 'side', 'fog', 'toneMapped'])
            assert.equal(washed[property], source[property], property);
    }
    assert.equal(ghost.children[0].geometry, geometry);
    assert.deepEqual(ghost.position.toArray(), p.toArray());
    assert.equal(ghost.rotation.y, 0.5);
    assert.equal(basic.color.getHex(), 0x986432);
    assert.equal(basic.emissive, undefined);
    assert.equal(lambert.color.getHex(), 0x648932);
    assert.equal(lambert.emissive.getHex(), 0x010203);
    const added = view.thingCopies.get('t:added');
    assert.equal(added.children[0].material, basic);
    assert.equal(added.children[1].material, lambert);

    // Repeated draws reuse the washed materials without mutating the library.
    draw();
    assert.equal(view.thingCopies.get('o:original'), ghost);
    assert.equal(ghost.children[0].material, washedBasic);
    assert.equal(ghost.children[1].material, washedLit);
    for (const m of [basic, lambert, washedBasic, washedLit]) m.dispose();
    geometry.dispose();
    map.dispose();
    alphaMap.dispose();
});

test('legacy tile preview hides meshes and patches without changing objects or original placeables', async () => {
    const legacy = { id: 1, model: '@import:current:1816', x: 5, y: 5, z: 0, bearing: 0, scale: 1 };
    const added = { id: 2, model: 'new_rock', x: 8, y: 5, z: 0, bearing: 0, scale: 1 };
    const view = Object.create(View.prototype);
    view.scene = new THREE.Scene();
    view.originalPreviewGroup = new THREE.Group();
    view.area = { sizeY: 20, sizeX: 20, heightAt: () => 0, objects: [legacy, added], shadow: 0 };
    view.uniforms = { uShadowStrength: { value: 0 }, uObjectShadows: { value: false } };
    view.shadowSun = { castShadow: false };
    const before = JSON.stringify(view.area.objects);
    const model = new THREE.Group();
    model.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    model.userData.flat = { decal: { file: 'patch.png', rect: [-1, -1, 1, 1] } };
    const { promise, resolve } = Promise.withResolvers();
    view.models = { group: () => promise, picture: () => new THREE.Texture() };
    const loading = view.updateObjects();
    view.setLegacyTileDetails(false);
    resolve(model);
    await loading;
    const children = view.objectGroup.children;
    assert.equal(children.length, 4);
    for (const c of children) assert.equal(c.visible, c.userData.object === added);
    assert.equal(view.originalPreviewGroup.visible, true);
    assert.equal(view.uniforms.uObjectShadows.value, false);
    assert.equal(view.shadowSun.castShadow, false);
    view.aim = () => {};
    view.raycaster = {
        intersectObjects: candidates => {
            assert.ok(candidates.every(c => c.userData.object === added));
            return [{ object: candidates[0].children[0] }];
        },
    };
    assert.equal(view.pickObject(0, 0), added);
    view.setLegacyTileDetails(true);
    assert.ok(children.every(c => c.visible));
    view.select(legacy);
    assert.equal(view.selectionBox.visible, true);
    view.setLegacyTileDetails(false);
    assert.equal(view.selectionBox.visible, false);
    view.moveObject(legacy);
    assert.equal(view.selectionBox.visible, false);
    assert.ok(view.objectGroup.children.filter(c => c.userData.object === legacy).every(c => !c.visible));
    view.models.group = async () => model;
    const another = { ...legacy, id: 3 };
    view.area.objects.push(another);
    await view.addObject(another);
    assert.ok(view.objectGroup.children.filter(c => c.userData.object === another).every(c => !c.visible));
    assert.equal(JSON.stringify(view.area.objects.slice(0, 2)), before);
});

test('imported base preview affects only an imported layer zero and keeps other paint layers', () => {
    const view = Object.create(View.prototype);
    view.uniforms = { uShowImportedBase: { value: true } };
    const shaderFor = layers => {
        view.importLayers = layers;
        const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <common>\n#include <color_fragment>' };
        view.splatMaterial().onBeforeCompile(shader);
        return shader;
    };
    const shader = shaderFor([0, 4]);
    assert.match(shader.fragmentShader, /if \(layer == 0\.0 && !uShowImportedBase && !uOriginalGroundOnly\)/);
    assert.match(shader.fragmentShader, /if \(layer == 4\.0\) return ground1/);
    assert.equal(shader.uniforms.uShowImportedBase.value, true);
    view.setImportedBaseImage(false);
    assert.equal(shader.uniforms.uShowImportedBase.value, false);
    assert.doesNotMatch(shaderFor([4]).fragmentShader, /layer == 0\.0 && !uShowImportedBase/);
    assert.match(shaderFor([4]).fragmentShader, /return texture\(uTex, vec3\(uv, layer\)\)/);
});

test('original ground inspection changes only its own shader uniform', () => {
    const view = Object.create(View.prototype);
    view.uniforms = { uShowImportedBase: { value: true }, uOriginalGroundOnly: { value: false } };
    view.area = { palette: ['@import:base', 'grassMedium', '@import:paint'], materials: [0, 1, 2], objects: [] };
    view.camera = { position: { x: 1, y: 2, z: 3 } };
    view.showLegacyTileDetails = false;
    const before = JSON.stringify({ area: view.area, camera: view.camera });
    const shaderFor = layers => {
        view.importLayers = layers;
        const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <common>\n#include <color_fragment>' };
        view.splatMaterial().onBeforeCompile(shader);
        return shader;
    };
    const shader = shaderFor([0, 2]);
    assert.match(shader.fragmentShader, /if \(uOriginalGroundOnly\) layer = 0\.0/);
    assert.equal(shader.uniforms.uOriginalGroundOnly.value, false);
    view.setOriginalGroundOnly(true);
    assert.equal(shader.uniforms.uOriginalGroundOnly.value, true);
    assert.equal(view.showLegacyTileDetails, false);
    assert.equal(shader.uniforms.uShowImportedBase.value, true);
    assert.equal(JSON.stringify({ area: view.area, camera: view.camera }), before);
    assert.doesNotMatch(shaderFor([2]).fragmentShader, /if \(uOriginalGroundOnly\) layer = 0\.0/);
    // Original-only overrides a hidden base; the stored base toggle is unchanged.
    assert.match(shader.fragmentShader, /layer == 0\.0 && !uShowImportedBase && !uOriginalGroundOnly/);
    for (const base of [false, true]) {
        view.setImportedBaseImage(base);
        for (const original of [false, true]) {
            view.setOriginalGroundOnly(original);
            assert.equal(shader.uniforms.uShowImportedBase.value, base);
            assert.equal(shader.uniforms.uOriginalGroundOnly.value, original);
            assert.equal(view.showLegacyTileDetails, false);
        }
    }
    view.setOriginalGroundOnly(false);
    assert.equal(shader.uniforms.uOriginalGroundOnly.value, false);
});

test('camera preferences keep the pose and apply to keyboard and OrbitControls wheel zoom', async () => {
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const handlers = new Map();
    const root = { addEventListener() {}, removeEventListener() {} };
    const element = {
        style: {},
        ownerDocument: root,
        getRootNode: () => root,
        addEventListener: (name, handler) => handlers.set(name, handler),
        removeEventListener: name => handlers.delete(name),
    };
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 4000);
    camera.position.set(3, 4, 12);
    const controls = new OrbitControls(camera, element);
    const view = Object.assign(Object.create(View.prototype), { camera, controls, area: { sizeX: 320, sizeY: 320 } });
    const before = camera.position.toArray(),
        target = controls.target.toArray();
    view.setEditorCamera({ near: 2, far: 25, wheel: 2 });
    assert.deepEqual(camera.position.toArray(), before);
    assert.deepEqual(controls.target.toArray(), target);
    assert.equal(controls.zoomSpeed, 2);
    assert.equal(camera.near, 0.5);
    assert.equal(camera.far, 4000);
    view.zoomBy(0.001);
    assert.ok(Math.abs(controls.getDistance() - 2) < 1e-9);
    view.zoomBy(1000);
    assert.ok(Math.abs(controls.getDistance() - 25) < 1e-9);
    const wheel = deltaY => handlers.get('wheel')({ deltaY, deltaMode: 0, preventDefault() {}, ctrlKey: false });
    wheel(-10000);
    assert.ok(Math.abs(controls.getDistance() - 2) < 1e-9);
    wheel(10000);
    assert.ok(Math.abs(controls.getDistance() - 25) < 1e-9);
    controls.dispose();
});

test('framing keeps its pose and both wheel and keyboard zoom clamp at one metre', async () => {
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 4000);
    const handlers = new Map();
    const root = { addEventListener() {}, removeEventListener() {} };
    const canvas = {
        style: {},
        addEventListener: (type, fn) => handlers.set(type, fn),
        removeEventListener: type => handlers.delete(type),
        getRootNode: () => root,
        ownerDocument: root,
    };
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.05;
    const view = Object.assign(Object.create(View.prototype), { area: { sizeX: 80, sizeY: 40, heightAt: () => 5 }, camera, controls });
    View.prototype.frame.call(view);
    const near = (a, b) => assert(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`);
    const vectorNear = (a, b) => near(a.distanceTo(b), 0);
    const target = new THREE.Vector3(40, 5, 20);
    vectorNear(controls.target, target);
    vectorNear(camera.position, new THREE.Vector3(40, 81, 112));
    assert.equal(controls.minDistance, 1);
    assert.equal(controls.maxDistance, 340);
    assert.equal(camera.near, 0.5);
    assert.equal(camera.far, 4000);
    const direction = camera.position.clone().sub(target).normalize();
    const verify = distance => {
        near(camera.position.distanceTo(controls.target), distance);
        vectorNear(controls.target, target);
        vectorNear(camera.position.clone().sub(target).normalize(), direction);
    };
    const wheel = deltaY => {
        let prevented = false;
        handlers.get('wheel')({
            deltaY,
            deltaMode: 0,
            clientX: 0,
            clientY: 0,
            preventDefault() {
                prevented = true;
            },
        });
        assert(prevented);
    };
    for (let i = 0; i < 100; i++) wheel(-100);
    verify(1);
    for (let i = 0; i < 200; i++) wheel(100);
    verify(340);
    View.prototype.zoomBy.call(view, 0.0001);
    verify(1);
    View.prototype.zoomBy.call(view, 0.5);
    verify(1);
    View.prototype.zoomBy.call(view, 10000);
    verify(340);
    controls.dispose();
});

test('fill preview uses private terrain samples and texture, and clears superseded loads', async t => {
    const pending = new Map();
    t.mock.method(THREE.TextureLoader.prototype, 'loadAsync', url => {
        const request = Promise.withResolvers();
        pending.set(url, request);
        return request.promise;
    });
    const view = Object.create(View.prototype);
    view.area = { nx: 3, ny: 3, materials: new Uint8Array(9), palette: ['grassMedium'] };
    view.library = { byId: new Map([['stone', { render: 'stone.png' }]]) };
    view.uniforms = {
        uFillPreview: { value: false },
        uFillReady: { value: false },
        uFillMask: { value: null },
        uFillMap: { value: null },
        uFillImportSize: { value: new THREE.Vector2() },
    };
    view.importLayers = [0];
    const before = JSON.stringify(view.area);
    view.setCurveFillPreview(new Set([0, 4, 8]), 'stone');
    const u = view.uniforms;
    assert.equal(u.uFillPreview.value, true);
    assert.deepEqual(Array.from(u.uFillMask.value.image.data), [255, 0, 0, 0, 255, 0, 0, 0, 255]);
    const mask = u.uFillMask.value;
    view.setCurveFillPreview(new Set([1]), 'stone');
    assert.equal(u.uFillMask.value, mask);
    assert.deepEqual(Array.from(mask.image.data), [0, 255, 0, 0, 0, 0, 0, 0, 0]);
    const stone = new THREE.Texture({ width: 128, height: 128 });
    t.mock.method(stone, 'dispose');
    pending.get('textures/stone.png').resolve(stone);
    await pending.get('textures/stone.png').promise;
    assert.equal(u.uFillMap.value, stone);
    assert.equal(u.uFillReady.value, true);
    assert.equal(stone.flipY, false);
    assert.equal(stone.wrapS, THREE.RepeatWrapping);
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '#include <common>\n#include <color_fragment>' };
    view.splatMaterial().onBeforeCompile(shader);
    assert.match(shader.fragmentShader, /texelFetch\(uFillMask, cell, 0\)/);
    assert.match(shader.fragmentShader, /texture2D\(uFillMap, coord\)/);
    assert.match(shader.fragmentShader, /!uFillPreview \|\| uOriginalGroundOnly/);
    view.setCurveFillPreview(new Set([4]), '@import:lot');
    assert.equal(stone.dispose.mock.callCount(), 1);
    const imported = new THREE.Texture({ width: 256, height: 128 });
    pending.get('/api/import/lot').resolve(imported);
    await pending.get('/api/import/lot').promise;
    assert.equal(imported.flipY, true);
    assert.equal(imported.wrapS, THREE.ClampToEdgeWrapping);
    assert.deepEqual(u.uFillImportSize.value.toArray(), [20, 10]);
    view.setCurveFillPreview(new Set([8]), 'stone');
    const late = new THREE.Texture();
    t.mock.method(late, 'dispose');
    view.clearCurveFillPreview();
    pending.get('textures/stone.png').resolve(late);
    await pending.get('textures/stone.png').promise;
    assert.equal(late.dispose.mock.callCount(), 1);
    assert.equal(u.uFillPreview.value, false);
    assert.equal(u.uFillMap.value, null);
    assert.equal(u.uFillMask.value, null);
    assert.equal(JSON.stringify(view.area), before);
});
