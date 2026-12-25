// SPDX-License-Identifier: MIT
import { captureLayerAsset, MAX_LAYER_ASSET_BYTES } from './layer-interchange-assets.js';
import { validateBundle } from './layer-interchange.js';

export async function readLocalReference(file) {
    if (!file || !['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > MAX_LAYER_ASSET_BYTES)
        throw new Error('Choose a PNG or JPEG up to 1 MiB; no image is resized automatically.');
    // Local-only Response adapter: exactly the same bounded capture, digest, header and decode validation as portable export.
    const asset = await captureLayerAsset(new Response(file, {
        headers: { 'Content-Type': file.type, 'Content-Length': String(file.size) },
    }));
    const bitmap = await createImageBitmap(file);
    return { asset, bitmap, name: file.name.slice(0, 256) || 'Local reference' };
}

export function fitReference(bounds, width, height) {
    const scale = 0.9 * Math.min((bounds.east - bounds.west) / width, (bounds.north - bounds.south) / height);
    return { x: (bounds.west + bounds.east) / 2, y: (bounds.south + bounds.north) / 2, w: width * scale, h: height * scale, angle: 0 };
}

export function validReferencePlacement(p) {
    return [p.x, p.y, p.w, p.h, p.angle].every(Number.isFinite) && p.w > 0 && p.h > 0;
}

// Local image import is merely a one-image portable reference layer in the
// destination frame; the shared copy planner allocates final stable IDs.
export function localReferenceBundle(frame, state, source, placement, areaId) {
    if (!validReferencePlacement(placement)) throw new Error('Enter finite coordinates and positive image width and height.');
    const layer = {
        id: 'local-reference', name: source.name, kind: 'reference',
        order: Math.max(0, ...state.layers.map(l => l.order)) + 1,
        visible: true, locked: false, opacity: 1, enabled: true, properties: {
            localReference: {
                filename: source.name, sha256: source.asset.sha256,
                widthPx: source.bitmap.width, heightPx: source.bitmap.height,
                registration: 'designer-placement-unverified',
            },
        },
    };
    return validateBundle({
        format: 'finux-layer', version: 1, source: frame, layer, records: [], assignments: [], sourceAssignments: [],
        images: [{
            id: 'local-image', layerId: layer.id,
            ...(areaId === undefined ? {} : { areaId }),
            source: { kind: 'underlay', name: 'localimg' }, asset: source.asset, ...placement,
        }],
    });
}
