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

/** Directions spread evenly round a sphere (a Fibonacci spiral): a mesh's furthest point along each is on its convex hull. */
const DIRECTIONS = (() => {
    const n = 64,
        out = [];
    for (let i = 0; i < n; i++) {
        const z = 1 - (2 * i + 1) / n,
            r = Math.sqrt(1 - z * z),
            a = i * Math.PI * (3 - Math.sqrt(5));
        out.push([r * Math.cos(a), r * Math.sin(a), z]);
    }
    return out;
})();

/** Each position attribute's hull points, and the version they were found at. */
const hullCache = new WeakMap();

/** Points on `geometry`'s convex hull (its local frame), kept for it: the outline is their hull on screen, which hugs a tree's
 *  canopy where its box's 8 corners drew a hexagon twice as wide. */
export function hullPoints(geometry) {
    const pos = geometry.attributes.position;
    if (!pos?.count) return [];
    const version = pos.isInterleavedBufferAttribute ? pos.data.version : pos.version,
        cached = hullCache.get(pos);
    if (cached?.version === version && cached.count === pos.count) return cached.points;
    const best = DIRECTIONS.map(() => [-Infinity, -1]);
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i),
            y = pos.getY(i),
            z = pos.getZ(i);
        if (!Number.isFinite(x + y + z)) continue;
        for (let d = 0; d < DIRECTIONS.length; d++) {
            const [dx, dy, dz] = DIRECTIONS[d],
                s = x * dx + y * dy + z * dz;
            if (s > best[d][0]) best[d] = [s, i];
        }
    }
    const points = [...new Set(best.map(b => b[1]).filter(i => i >= 0))].map(i => [pos.getX(i), pos.getY(i), pos.getZ(i)]);
    hullCache.set(pos, { version, count: pos.count, points });
    return points;
}

/**
 * Points in the camera's frame (`[x, y, z]`, looking down -z) cut at its near plane `z = -near`: those in front, and where
 * the segments from them to those behind cross it. Their hull is what of the points' hull the camera sees; a point a hair in
 * front of the camera, projected alone, threw the outline across the screen.
 */
export function nearClipped(points, near) {
    const front = points.filter(p => p[2] <= -near),
        behind = points.filter(p => p[2] > -near);
    if (!front.length || !behind.length) return front;
    const out = front.slice();
    for (const a of front)
        for (const b of behind) {
            const t = (-near - a[2]) / (b[2] - a[2]);
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, -near]);
        }
    return out;
}

/**
 * Each drawn selectable's outline on screen (page pixels), as identity → points: the hull of its meshes' hull points, for those
 * on screen. `known`: the identities to look for. `move`: `{ dx, dy, angle, pivot }` draws them where a move would take them.
 */
export function projectedOutlines(view, known, move = null) {
    const rect = view.renderer.domElement.getBoundingClientRect(),
        camera = view.camera,
        points = new Map(),
        sizeY = view.area.sizeY,
        v = new THREE.Vector3();
    camera.updateMatrixWorld();
    const toCamera = camera.matrixWorldInverse,
        near = camera.isOrthographicCamera ? -Infinity : camera.near;
    const cos = Math.cos(move?.angle ?? 0),
        sin = Math.sin(move?.angle ?? 0);
    eachDrawn(view, (node, id, matrix) => {
        if (!known.has(id)) return;
        const local = hullPoints(node.geometry);
        if (!local.length) return;
        const seen = [];
        for (const c of local) {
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
            v.applyMatrix4(toCamera);
            if (Number.isFinite(v.x + v.y + v.z)) seen.push([v.x, v.y, v.z]);
        }
        const out = points.get(id) ?? [];
        for (const c of nearClipped(seen, near)) {
            v.set(...c).applyMatrix4(camera.projectionMatrix);
            if (Number.isFinite(v.x) && Number.isFinite(v.y) && v.z <= 1)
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
