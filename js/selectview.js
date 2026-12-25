// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's reading of the 3D view: each selectable's outline on screen (from what is drawn of it, so a hidden one can't
// be taken), which are drawn at all, and the camera brought round a selection. ajh-finux's (Finux contributors), from his fork's
// select-objects.js, select-match.js and focus-selection.js; fitted to this view's objects, things and their models.

import * as THREE from 'three';
import { hull, overlaps } from './selection.js';

/** The identity a thing's marker or model picks as (View.setThings): an original's key (a string), else a thing's id. */
const thingIdentity = id => (typeof id === 'string' ? `original:${id}` : `thing:${id}`);

function shows(node) {
    if (!node.geometry || node.isSprite) return false;
    for (let n = node; n; n = n.parent) if (n.visible === false) return false;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    return materials.some(m => m && m.visible !== false && !(m.transparent && m.opacity === 0));
}

/** Calls `add(node, identity, matrix)` for every drawn mesh of a selectable in `view`, with its world matrix (a batch's copy's). */
function eachDrawn(view, add) {
    view.objectGroup?.updateMatrixWorld(true);
    for (const root of view.objectGroup?.children ?? []) {
        if (root.userData.decal || !root.userData.object) continue;
        const id = `object:${root.userData.object.id}`;
        root.traverse(node => {
            if (shows(node)) add(node, id, node.matrixWorld);
        });
    }
    for (const group of [view.thingGroup, view.thingModelGroup]) {
        if (!group) continue;
        group.updateMatrixWorld(true);
        group.traverse(node => {
            if (!shows(node)) return;
            if (node.isInstancedMesh) {
                const instance = new THREE.Matrix4();
                for (const [i, id] of (node.userData.things ?? []).entries()) {
                    if (id == null || i >= node.count) continue;
                    node.getMatrixAt(i, instance);
                    add(node, thingIdentity(id), new THREE.Matrix4().multiplyMatrices(node.matrixWorld, instance));
                }
            } else if (node.userData.thing != null) add(node, thingIdentity(node.userData.thing), node.matrixWorld);
        });
    }
}

const corners = box => {
    const out = [];
    for (const x of [box.min.x, box.max.x])
        for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) out.push([x, y, z]);
    return out;
};

/**
 * Each drawn selectable's outline on screen (page pixels), as identity → points: the hull of its meshes' boxes, for those on
 * screen. `known`: the identities to look for. `move`: `{ dx, dy, angle, pivot }` draws them where a move would take them.
 */
export function projectedOutlines(view, known, move = null) {
    const rect = view.renderer.domElement.getBoundingClientRect(),
        points = new Map(),
        sizeY = view.area.sizeY,
        v = new THREE.Vector3();
    view.camera.updateMatrixWorld();
    const cos = Math.cos(move?.angle ?? 0),
        sin = Math.sin(move?.angle ?? 0);
    eachDrawn(view, (node, id, matrix) => {
        if (!known.has(id)) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const box = node.geometry.boundingBox;
        if (!box || box.isEmpty()) return;
        const out = points.get(id) ?? [];
        for (const c of corners(box)) {
            v.set(...c).applyMatrix4(matrix);
            if (move) {
                // (area metres: east is x, north is sizeY - z)
                let x = v.x,
                    y = sizeY - v.z;
                if (move.angle) {
                    const px = x - move.pivot.x,
                        py = y - move.pivot.y;
                    x = move.pivot.x + cos * px - sin * py;
                    y = move.pivot.y + sin * px + cos * py;
                }
                v.x = x + move.dx;
                v.z = sizeY - (y + move.dy);
            }
            v.project(view.camera);
            if (Number.isFinite(v.x) && Number.isFinite(v.y) && v.z >= -1 && v.z <= 1)
                out.push({ x: rect.left + ((1 + v.x) * rect.width) / 2, y: rect.top + ((1 - v.y) * rect.height) / 2 });
        }
        points.set(id, out);
    });
    const screen = [
        { x: rect.left, y: rect.top },
        { x: rect.right, y: rect.top },
        { x: rect.right, y: rect.bottom },
        { x: rect.left, y: rect.bottom },
    ];
    const out = new Map();
    for (const [id, ps] of points) {
        const h = hull(ps);
        if (h.length >= 3 && overlaps(h, screen)) out.set(id, h);
    }
    return out;
}

/** The identities of the selectables drawn in `view`, on screen or not: what Select same model and type look through. */
export function drawnIdentities(view) {
    const ids = new Set();
    eachDrawn(view, (node, id) => {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        if (node.geometry.boundingBox && !node.geometry.boundingBox.isEmpty()) ids.add(id);
    });
    return ids;
}

/** The world box round what is drawn of `identities`, and which of them are drawn. */
export function selectionBounds(view, identities) {
    const box = new THREE.Box3(),
        found = new Set();
    eachDrawn(view, (node, id, matrix) => {
        if (!identities.has(id)) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const local = node.geometry.boundingBox;
        if (!local || local.isEmpty()) return;
        const world = local.clone().applyMatrix4(matrix);
        if (![...world.min.toArray(), ...world.max.toArray()].every(Number.isFinite)) return;
        box.union(world);
        found.add(id);
    });
    return { box, found };
}

/** Where the camera goes to show all of `box` (a sphere round it fits either way the view is turned), keeping the way it looks;
 *  null when it can't within the camera's limits. */
export function focusPose(view, box) {
    if (box.isEmpty()) return null;
    const { camera, controls } = view;
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    const vertical = THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2;
    const half = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
    const distance = Math.max(controls.minDistance, (radius * 1.15) / Math.sin(half), radius + camera.near * 2);
    if (!Number.isFinite(distance) || distance > controls.maxDistance || distance + radius >= camera.far) return null;
    const direction = camera.position.clone().sub(controls.target);
    if (!direction.lengthSq()) direction.set(0, 1, 1);
    return { target: center, position: center.clone().add(direction.setLength(distance)) };
}

/** Brings the camera round what is drawn of `identities`: `{ count, moved }`. */
export function focusSelection(view, identities) {
    const { box, found } = selectionBounds(view, identities);
    if (!found.size) return { count: 0, moved: false };
    const pose = focusPose(view, box);
    if (!pose) return { count: found.size, moved: false };
    // (no glide left over from a turn of the view)
    const damping = view.controls.enableDamping;
    try {
        view.controls.enableDamping = false;
        view.controls.update();
        view.controls.target.copy(pose.target);
        view.camera.position.copy(pose.position);
        view.controls.update();
        // (turns and zooms keep going round it until the view is moved: view.js anchorTarget)
        view.targetHeld = true;
    } finally {
        view.controls.enableDamping = damping;
    }
    return { count: found.size, moved: true };
}

/** Brings the camera round `size` metres of the area at `x`, `y` (metres east and north), `z` high: for what isn't drawn (a kind
 *  the Show menu hides). Whether it could. */
export function focusAt(view, x, y, z, size = 8) {
    const c = new THREE.Vector3(x, z, view.area.sizeY - y),
        h = new THREE.Vector3(size / 2, size / 2, size / 2);
    const pose = focusPose(view, new THREE.Box3(c.clone().sub(h), c.clone().add(h)));
    if (!pose) return false;
    const damping = view.controls.enableDamping;
    try {
        view.controls.enableDamping = false;
        view.controls.update();
        view.controls.target.copy(pose.target);
        view.camera.position.copy(pose.position);
        view.controls.update();
        // (turns and zooms keep going round it until the view is moved: view.js anchorTarget)
        view.targetHeld = true;
    } finally {
        view.controls.enableDamping = damping;
    }
    return true;
}
