// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const THREE = await import('three');
const { selectionBounds, focusPose, focusSelection } = await import('../js/focus-selection.js');
const { ParticipantView } = await import('../js/participant-view.js');
const { Keybindings } = await import('../js/keybindings.js');

function fixture() {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 4000);
    camera.position.set(0, 20, 30);
    const controls = {
        target: new THREE.Vector3(),
        minDistance: 5,
        maxDistance: 1000,
        enableDamping: true,
        update() {
            camera.lookAt(this.target);
            camera.updateMatrixWorld();
        },
    };
    controls.update();
    return {
        camera,
        controls,
        objectGroup: new THREE.Group(),
        originalPreviewGroup: new THREE.Group(),
        originalPreviews: new Map(),
        thingGroup: new THREE.Group(),
    };
}
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());

test('world bounds include transformed models, originals and only selected Thing instances', () => {
    const v = fixture();
    const building = mesh();
    building.userData.object = { id: 1 };
    building.position.set(10, 0, 0);
    building.scale.set(2, 1, 1);
    v.objectGroup.position.x = 5;
    v.objectGroup.add(building);
    const original = mesh();
    original.position.set(30, 0, 0);
    v.originalPreviewGroup.add(original);
    v.originalPreviews.set('door:7', { container: original });
    const markers = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial(), 2);
    markers.userData.things = [8, 9];
    markers.setMatrixAt(0, new THREE.Matrix4().makeTranslation(50, 0, 0));
    markers.setMatrixAt(1, new THREE.Matrix4().makeTranslation(900, 0, 0));
    v.thingGroup.add(markers);
    const ids = new Set(['object:1', 'original:door:7', 'thing:8', 'object:missing']);
    const { box, found } = selectionBounds(v, ids);
    assert.deepEqual(box.min.toArray(), [13, -1, -1]);
    assert.deepEqual(box.max.toArray(), [51, 1, 1]);
    assert.deepEqual([...found], ['object:1', 'original:door:7', 'thing:8']);
    v.originalPreviewGroup.visible = false;
    building.material.visible = false;
    assert.deepEqual([...selectionBounds(v, ids).found], ['thing:8']);
    markers.count = 0;
    assert(selectionBounds(v, ids).box.isEmpty());
});

test('perspective fit keeps all corners inside narrow and wide viewports, including off-screen groups', () => {
    for (const aspect of [0.5, 1, 3]) {
        const v = fixture();
        v.camera.aspect = aspect;
        v.camera.updateProjectionMatrix();
        const box = new THREE.Box3(new THREE.Vector3(100, 0, 20), new THREE.Vector3(160, 30, 80));
        const pose = focusPose(v, box);
        assert(pose);
        v.controls.target.fromArray(pose.target);
        v.camera.position.fromArray(pose.position);
        v.controls.update();
        for (const x of [100, 160])
            for (const y of [0, 30])
                for (const z of [20, 80]) {
                    const p = new THREE.Vector3(x, y, z).project(v.camera);
                    assert(Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1);
                }
    }
});

test('empty and impossible fits leave camera alone; point fit respects minimum distance', () => {
    const v = fixture();
    assert.equal(focusPose(v, new THREE.Box3()), null);
    const point = new THREE.Vector3(1, 2, 3);
    const pose = focusPose(v, new THREE.Box3(point, point));
    assert(Math.abs(new THREE.Vector3().fromArray(pose.position).distanceTo(point) - 5) < 1e-8);
    const large = new THREE.Box3(new THREE.Vector3(-1000, -1000, -1000), new THREE.Vector3(1000, 1000, 1000));
    assert.equal(focusPose(v, large), null);
    const before = v.camera.position.toArray();
    assert.deepEqual(
        focusSelection(v, new Set(), () => assert.fail('empty focus')),
        { count: 0, moved: false },
    );
    assert.deepEqual(v.camera.position.toArray(), before);
});

test('manual focus exits Follow and does not change an independent participant camera', () => {
    const v = fixture(),
        other = fixture(),
        participant = new ParticipantView('self', 'map');
    const remote = { position: other.camera.position.toArray(), target: other.controls.target.toArray() };
    participant.remember('other', remote);
    participant.follow('other');
    const object = mesh();
    object.userData.object = { id: 1 };
    object.position.x = 80;
    v.objectGroup.add(object);
    assert.deepEqual(
        focusSelection(v, new Set(['object:1']), () => participant.localInput()),
        { count: 1, moved: true },
    );
    assert.equal(participant.target, null);
    assert.deepEqual(v.controls.target.toArray(), [80, 0, 0]);
    assert.deepEqual(other.camera.position.toArray(), remote.position);
    assert.deepEqual(other.controls.target.toArray(), remote.target);
    assert.equal(v.controls.enableDamping, true);
});

test('focus binding is contextual, configurable and text-safe; F still frames the area', () => {
    const b = new Keybindings();
    const e = { key: 'F', shiftKey: true, target: { closest: () => null } };
    assert.equal(b.match(e, 'object-selection', true).id, 'selection.focus');
    assert.equal(b.match(e, 'editor', true), null);
    assert.equal(b.match({ key: 'f' }, 'editor', true).id, 'frame');
    assert.equal(b.match({ ...e, target: { closest: () => ({}) } }, 'object-selection'), null);
    assert.equal(b.match({ ...e, isComposing: true }, 'object-selection'), null);
    b.apply({ 'selection.focus': ['Ctrl+j'] });
    assert.equal(b.match({ key: 'j', ctrlKey: true }, 'object-selection').id, 'selection.focus');
});
