// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The placed objects drawn in batches: every copy of a model's mesh in one draw (and one more for the shadows), each copy with
// its own place. A busy area's 3,196 objects were 13,604 draws a frame as a mesh each. The objects' own meshes stay in the
// view's object group, on a layer the cameras don't draw, so picking, the selection box, the Select tool's outlines and the
// Show settings keep reading them as before.

import * as THREE from 'three';

/** The layer an object's own meshes are on: picked (the view's raycaster sees it), never drawn. */
export const PROXY_LAYER = 1;

// Copies are batched by cells this many metres across, so a close view still skips the batches out of sight.
const CELL = 128;

/** What decides object `root`'s batches besides its models: whether it shows, casts a shadow, and its cell. */
export function batchKey(root, casts) {
    return `${root.visible}:${casts}:${Math.floor(root.position.x / CELL)},${Math.floor(root.position.z / CELL)}`;
}

/** Whether `node` and its parents up to `root` are all shown. */
function shown(node, root) {
    for (let n = node; n; n = n.parent) {
        if (!n.visible) return false;
        if (n === root) return true;
    }
    return true;
}

export class ObjectBatches {
    constructor(scene) {
        this.group = new THREE.Group();
        this.group.name = 'objectBatches';
        scene.add(this.group);
        // object root → [[batch, index, mesh]]: where its meshes' copies are, to move them without building all again
        this.slots = new Map();
        this.moved = new Set();
        this.stale = true;
        this.seen = null;
    }

    /** Builds them all again on the next update (objects came, went, were shown or hidden). */
    rebuild() {
        this.stale = true;
    }

    /** Object `root` was placed again (`place`): its copies follow, or all are built again when it changed batches. */
    placed(root, key) {
        const was = this.slots.get(root);
        if (was && was.key === key) this.moved.add(root);
        else this.stale = true;
    }

    /** Brings the batches in line with `objects` (the view's object group); true when anything drawn changed. */
    update(objects) {
        const on = !!objects?.parent && objects.visible;
        const changed = this.group.visible !== on;
        this.group.visible = on;
        if (!objects) {
            if (this.group.children.length) this.clear();
            return changed;
        }
        // (a cheap look for what nothing reported: a different group, or objects added, taken away, shown or hidden)
        let shownCount = 0;
        for (const c of objects.children) if (c.visible) shownCount++;
        const seen = `${objects.uuid}:${objects.children.length}:${shownCount}`;
        if (seen !== this.seen) this.stale = true;
        this.seen = seen;
        if (this.stale) {
            this.build(objects);
            return true;
        }
        if (!this.moved.size) return changed;
        const touched = new Set();
        for (const root of this.moved) {
            const slots = this.slots.get(root);
            if (!slots) continue;
            root.updateMatrixWorld(true);
            for (const [batch, index, mesh] of slots.list) {
                batch.setMatrixAt(index, mesh.matrixWorld);
                touched.add(batch);
            }
        }
        this.moved.clear();
        for (const batch of touched) {
            batch.instanceMatrix.needsUpdate = true;
            batch.computeBoundingSphere();
        }
        return changed || touched.size > 0;
    }

    clear() {
        for (const b of this.group.children) b.dispose();
        this.group.clear();
        this.slots.clear();
    }

    build(objects) {
        this.stale = false;
        this.moved.clear();
        this.clear();
        objects.updateMatrixWorld(true);
        const buckets = new Map();
        for (const root of objects.children) {
            if (!root.visible || !root.userData.batchKey) continue;
            const list = [];
            this.slots.set(root, { key: root.userData.batchKey, list });
            root.traverse(m => {
                if (!m.isMesh || m.layers.mask !== 1 << PROXY_LAYER || !shown(m, root)) return;
                const materials = Array.isArray(m.material) ? m.material : [m.material];
                const key = `${root.userData.batchKey}|${m.geometry.uuid}|${materials.map(x => x.uuid).join(',')}|${m.castShadow}|${m.receiveShadow}`;
                if (!buckets.has(key)) buckets.set(key, { mesh: m, items: [] });
                const b = buckets.get(key);
                list.push([b, b.items.length, m]);
                b.items.push(m);
            });
        }
        for (const b of buckets.values()) {
            const { mesh, items } = b;
            const batch = new THREE.InstancedMesh(mesh.geometry, mesh.material, items.length);
            for (const [k, m] of items.entries()) batch.setMatrixAt(k, m.matrixWorld);
            batch.castShadow = mesh.castShadow;
            batch.receiveShadow = mesh.receiveShadow;
            batch.renderOrder = mesh.renderOrder;
            batch.customDepthMaterial = mesh.customDepthMaterial;
            batch.computeBoundingSphere();
            batch.matrixAutoUpdate = false;
            b.batch = batch;
            this.group.add(batch);
        }
        for (const { list } of this.slots.values()) for (const slot of list) slot[0] = slot[0].batch;
    }
}
