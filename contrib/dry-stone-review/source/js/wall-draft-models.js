// SPDX-License-Identifier: MIT
import * as THREE from 'three';
import { blueprintModel } from './preview.js';

// Participant-local models only. They use the exact same pieces and poses as
// Apply but do not allocate IDs, add Things, or touch the map/undo history.
export async function buildWallDraftModels(cache, area, fitted, resolve = blueprintModel) {
    const parts = fitted.flatMap(f => f.pieces.map(p => ({...p, grade: f.grade})));
    const models = await Promise.all(parts.map(async p => {
        const name = await resolve(p.kind, p.ref);
        if (name !== p.ref) throw new Error('Could not load the exact wall feature model: ' + p.ref + '.');
        const source = await cache?.group(name);
        if (!source?.children.length) throw new Error('Could not render wall feature: ' + p.ref + '.');
        const copy = source.clone(true);
        copy.position.set(p.x, p.grade, area.sizeY - p.y);
        copy.rotation.set(0, p.bearing, 0);
        return copy;
    }));
    const group = new THREE.Group();
    group.name = 'Draft dry-stone wall features';
    group.add(...models);
    return group;
}
