// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

const identifier = value => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export function matchKey(object, criterion) {
    if (criterion === 'type') return identifier(object.kind) || null;
    if (criterion !== 'model') return null;
    // Imported preview metadata names the actual model. Labels, blueprints and
    // @original preview handles can identify unrelated models or single copies.
    const model = identifier(object.preview?.model) || identifier(object.model);
    return model && !model.startsWith('@original:') ? model.replace(/\.mdl$/, '') : null;
}

/** All displayed object instances in this area, including those off screen.
 * Removed IDs are absent from CanvasDocument.objects(); hidden render groups,
 * invisible materials, decals and fallback text labels never supply membership. */
export function renderedObjectIds(view, objects) {
    const known = new Set(objects.map(o => o.identity)),
        ids = new Set();
    function visible(node) {
        if (!node.geometry || node.isSprite) return false;
        for (let n = node; n; n = n.parent) if (n.visible === false) return false;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        if (!materials.some(m => m && m.visible !== false && !(m.transparent && m.opacity === 0))) return false;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        return node.geometry.boundingBox && !node.geometry.boundingBox.isEmpty();
    }
    function add(node, identity) {
        if (known.has(identity) && visible(node)) ids.add(identity);
    }
    for (const root of view.objectGroup?.children || []) {
        if (!root.userData.decal) root.traverse(node => add(node, `object:${root.userData.object?.id}`));
    }
    for (const [key, entry] of view.originalPreviews || []) entry.container.traverse(node => add(node, `original:${key}`));
    for (const root of [view.thingGroup, view.thingModelGroup]) {
        root?.traverse(node => {
            if (node.isInstancedMesh) {
                for (const [i, id] of (node.userData.things || []).entries()) {
                    if (i >= node.count) break;
                    if (id != null) add(node, typeof id === 'string' ? `original:${id}` : `thing:${id}`);
                }
            } else if (node.userData.thing != null) {
                const id = node.userData.thing;
                add(node, typeof id === 'string' ? `original:${id}` : `thing:${id}`);
            }
        });
    }
    return ids;
}

export function matchingObjects(objects, seeds, displayed, criterion) {
    const keys = new Set(
        objects
            .filter(o => seeds.has(o.identity) && displayed.has(o.identity))
            .map(o => matchKey(o, criterion))
            .filter(Boolean),
    );
    return objects.filter(o => displayed.has(o.identity) && keys.has(matchKey(o, criterion)));
}
