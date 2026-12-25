// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { atlasDemo, demoPin, regionPin, syntheticRegion } from './synthetic-maps.js';

// XY projection of the pinned, unrotated synthetic footprints and routes. No height or datum interpretation.
function regionFrame({ region, layers }) {
    const areas = region.areaIndex.map(({ areaId, placement: { x, y }, width, height }) => ({
        id: areaId, kind: 'area', type: 'Polygon',
        points: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]],
    }));
    const bounds = [0, 0, Math.max(...areas.map(a => a.points[2][0])), Math.max(...areas.map(a => a.points[2][1]))];
    const frame = { id: region.id, title: 'Synthetic unequal areas', units: 'metres', bounds, pin: regionPin };
    const overlays = layers.map(({ id, name, visible, opacity }) => ({
        id, frame: frame.id, title: id === 'base' ? 'Area footprints' : name, type: 'vector', bounds,
        sha256: regionPin, visible, opacity,
        features: id === 'base' ? areas : region.routes.filter(r => r.enabled && r.layerId === id).map(r => ({
            id: r.id, kind: r.kind, width: r.width, type: r.geometry.type,
            points: r.geometry.coordinates.map(([x, y]) => [x, y]),
        })),
    }));
    return { frame, overlays };
}

export const atlasAdapter = {
    id: 'atlas',
    async open({ signal }) {
        const { mountAtlas } = await import('../atlas/atlas-layer-viewer.js');
        signal.throwIfAborted();
        const demo = await atlasDemo(signal);
        const source = await syntheticRegion(signal, 'Atlas');
        signal.throwIfAborted();
        const { frame, overlays } = regionFrame(source);
        const root = document.createElement('section');
        const viewer = mountAtlas(root, {
            format: demo.format,
            frames: [frame, ...demo.frames.map(f => ({ ...f, pin: demoPin }))],
            layers: [...overlays, ...demo.layers],
        });
        return { root, focusTarget: viewer.canvas, destroy: viewer.destroy };
    },
};
