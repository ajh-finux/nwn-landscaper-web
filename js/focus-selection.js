// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as THREE from 'three';
import { validCamera } from './participant-view.js';

// Rendered geometry, not projected screen outlines or document origins.
export function selectionBounds(view, identities) {
    const box = new THREE.Box3();
    const found = new Set();
    function add(node, id, matrix = node.matrixWorld) {
        if (!identities.has(id) || !node.geometry || node.isSprite) return;
        for (let n = node; n; n = n.parent) if (!n.visible) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        if (!materials.some(m => m && m.visible !== false && !(m.transparent && m.opacity === 0))) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const local = node.geometry.boundingBox;
        if (!local || local.isEmpty()) return;
        const world = local.clone().applyMatrix4(matrix);
        if (![...world.min.toArray(), ...world.max.toArray()].every(Number.isFinite)) return;
        box.union(world);
        found.add(id);
    }
    view.objectGroup?.updateWorldMatrix(true, true);
    for (const root of view.objectGroup?.children || []) {
        if (!root.userData.decal) root.traverse(node => add(node, `object:${root.userData.object?.id}`));
    }
    view.originalPreviewGroup?.updateWorldMatrix(true, true);
    for (const [key, entry] of view.originalPreviews || []) {
        entry.container.updateWorldMatrix(true, true);
        entry.container.traverse(node => add(node, `original:${key}`));
    }
    for (const root of [view.thingGroup, view.thingModelGroup]) {
        root?.updateWorldMatrix(true, true);
        root?.traverse(node => {
            const identity = id => (typeof id === 'string' ? `original:${id}` : `thing:${id}`);
            if (node.isInstancedMesh) {
                const instance = new THREE.Matrix4();
                for (const [i, id] of (node.userData.things || []).entries()) {
                    if (i >= node.count) break;
                    if (id == null || !identities.has(identity(id))) continue;
                    node.getMatrixAt(i, instance);
                    add(node, identity(id), new THREE.Matrix4().multiplyMatrices(node.matrixWorld, instance));
                }
            } else if (node.userData.thing != null) add(node, identity(node.userData.thing));
        });
    }
    return { box, found };
}

// A bounding sphere fits both viewport dimensions at any orbit angle.
// Refuse an impossible fit instead of silently clipping or corrupting the camera.
export function focusPose(view, box) {
    if (box.isEmpty()) return null;
    const { camera, controls } = view;
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const vertical = THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2;
    const halfAngle = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
    const distance = Math.max(controls.minDistance, (radius * 1.15) / Math.sin(halfAngle), radius + camera.near * 2);
    if (!Number.isFinite(distance) || distance > controls.maxDistance || distance + radius >= camera.far) return null;
    const direction = camera.position.clone().sub(controls.target);
    if (!direction.lengthSq()) direction.set(0, 1, 1);
    const pose = { target: center.toArray(), position: center.clone().add(direction.setLength(distance)).toArray() };
    return validCamera(pose) ? pose : null;
}

export function focusSelection(view, identities, beforeMove = () => {}) {
    const { box, found } = selectionBounds(view, identities);
    if (!found.size) return { count: 0, moved: false };
    const pose = focusPose(view, box);
    if (!pose) return { count: found.size, moved: false };
    beforeMove();
    // Flush residual orbit damping before installing the new pose.
    const damping = view.controls.enableDamping;
    try {
        view.controls.enableDamping = false;
        view.controls.update();
        view.controls.target.fromArray(pose.target);
        view.camera.position.fromArray(pose.position);
        view.controls.update();
    } finally {
        view.controls.enableDamping = damping;
    }
    return { count: found.size, moved: true };
}
