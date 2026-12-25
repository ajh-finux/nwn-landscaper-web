// SPDX-License-Identifier: MIT
import { referenceImageDimensions } from './regional-layer-images.js';

// The native document and shared receipt both carry metadata. Keep embedded
// assets small enough to leave substantial room for the rest of the map.
export const MAX_LAYER_ASSET_BYTES = 1024 * 1024;
const CHUNK = 32768;
const mimeOK = mime => ['image/png', 'image/jpeg', 'image/webp'].includes(mime);
const check = (ok, message) => {
    if (!ok) throw new Error(message);
};

export function assetBytes(asset) {
    check(
        asset?.format === 'finux-image-v1' &&
            mimeOK(asset.mime) &&
            /^[a-f0-9]{64}$/.test(asset.sha256) &&
            Array.isArray(asset.chunks) &&
            asset.chunks.length > 0 &&
            asset.chunks.length <= Math.ceil(((MAX_LAYER_ASSET_BYTES * 4) / 3 + 4) / CHUNK),
        'Invalid embedded reference image',
    );
    let length = 0;
    for (const [i, chunk] of asset.chunks.entries()) {
        check(
            typeof chunk === 'string' &&
                chunk.length > 0 &&
                chunk.length <= CHUNK &&
                chunk.length % 4 === 0 &&
                /^[A-Za-z0-9+/]+={0,2}$/.test(chunk) &&
                (i === asset.chunks.length - 1 || (chunk.length === CHUNK && !chunk.endsWith('='))),
            'Invalid embedded image encoding',
        );
        length += chunk.length;
    }
    check(length <= Math.ceil(MAX_LAYER_ASSET_BYTES / 3) * 4, 'Embedded image exceeds 1 MiB');
    const binary = atob(asset.chunks.join(''));
    check(binary.length <= MAX_LAYER_ASSET_BYTES && btoa(binary) === asset.chunks.join(''), 'Invalid or oversized image data');
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    referenceImageDimensions(bytes, asset.mime);
    return bytes;
}

export function assetBlob(asset) {
    return new Blob([assetBytes(asset)], { type: asset.mime });
}

async function sha256(bytes) {
    check(globalThis.crypto?.subtle, 'SHA-256 requires a secure browser context');
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyAsset(asset, decode = false) {
    const bytes = assetBytes(asset);
    check((await sha256(bytes)) === asset.sha256, 'Reference image SHA-256 mismatch');
    if (decode) {
        const bitmap = await createImageBitmap(new Blob([bytes], { type: asset.mime }));
        try {
            check(
                bitmap.width > 0 && bitmap.height > 0 && bitmap.width * bitmap.height <= 4 * 1024 * 1024,
                'Reference image exceeds decoded pixel limit',
            );
        } finally {
            bitmap.close();
        }
    }
    return asset;
}

// Fetch only a caller-resolved, existing image. The bundle reader never
// resolves an imported source name, URL, or file path.
export async function captureLayerAsset(response) {
    check(response.ok, 'Reference image read failed: ' + response.status);
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim();
    check(mimeOK(mime), 'Portable images must be PNG, JPEG or WebP');
    check(Number(response.headers.get('content-length')) <= MAX_LAYER_ASSET_BYTES && response.body, 'Reference image exceeds 1 MiB');
    const reader = response.body.getReader();
    const parts = [];
    let length = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.byteLength;
            check(length <= MAX_LAYER_ASSET_BYTES, 'Reference image exceeds 1 MiB; resize it before export');
            parts.push(value);
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
        bytes.set(part, offset);
        offset += part.byteLength;
    }
    referenceImageDimensions(bytes, mime);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const encoded = btoa(binary);
    const chunks = [];
    for (let i = 0; i < encoded.length; i += CHUNK) chunks.push(encoded.slice(i, i + CHUNK));
    return verifyAsset({ format: 'finux-image-v1', mime, sha256: await sha256(bytes), chunks }, true);
}
