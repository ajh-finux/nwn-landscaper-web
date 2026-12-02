// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

export function referenceImageURL(source, origin) {
    if (!origin || !/^https?:\/\//.test(origin)) throw new Error('Reference image asset base unresolved; use a same-origin staging engine');
    if (
        source?.kind !== 'underlay' ||
        !/^[a-z0-9_]{1,9}$/.test(source.name) ||
        (source.layer !== undefined && !/^[A-Za-z0-9_.:-]{1,128}$/.test(source.layer))
    )
        throw new Error('Invalid scoped underlay source');
    const url = new URL('/api/underlay', origin);
    if (url.origin !== origin) throw new Error('Invalid same-origin asset base');
    url.searchParams.set('name', source.name);
    if (source.layer !== undefined) url.searchParams.set('layer', source.layer);
    return url.href;
}

// x/y are image centre; rotation is anticlockwise in north-up world metres.
export function imagePlacement(image, region, localAreaId = null) {
    if (localAreaId !== null) return image.areaId === localAreaId ? { ...image } : null;
    if (image.areaId === undefined) return { ...image };
    const entry = region.areaIndex.find(e => e.areaId === image.areaId);
    if (!entry) throw new Error('Unknown reference image area: ' + image.areaId);
    const projected = { ...image, x: image.x + entry.placement.x, y: image.y + entry.placement.y };
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) throw new Error('Reference image placement overflow');
    return projected;
}

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_PIXELS = 4 * 1024 * 1024;
export const MAX_REFERENCE_IMAGES = 8;
export const MAX_VISIBLE_RECORDS = 128;

// Validate dimensions before browser decode. Reject unrecognised/truncated
// headers rather than allowing an unbounded decompression allocation.
export function referenceImageDimensions(bytes, mime) {
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = bytes.length;
    const tag = (at, value) => at + value.length <= n && [...value].every((c, i) => bytes[at + i] === c.charCodeAt(0));
    let w = 0,
        h = 0;
    if (mime === 'image/png' && n >= 24 && bytes[0] === 137 && tag(1, 'PNG') && tag(12, 'IHDR')) {
        w = d.getUint32(16);
        h = d.getUint32(20);
    } else if (mime === 'image/gif' && n >= 10 && (tag(0, 'GIF87a') || tag(0, 'GIF89a'))) {
        w = d.getUint16(6, true);
        h = d.getUint16(8, true);
    } else if (mime === 'image/bmp' && n >= 26 && tag(0, 'BM')) {
        const size = d.getUint32(14, true);
        if (size === 12) {
            w = d.getUint16(18, true);
            h = d.getUint16(20, true);
        } else if (size >= 40 && size <= n - 14) {
            w = d.getInt32(18, true);
            h = Math.abs(d.getInt32(22, true));
        }
    } else if (mime === 'image/webp' && n >= 30 && tag(0, 'RIFF') && tag(8, 'WEBP')) {
        if (tag(12, 'VP8X') && d.getUint32(16, true) >= 10) {
            w = 1 + bytes[24] + 256 * bytes[25] + 65536 * bytes[26];
            h = 1 + bytes[27] + 256 * bytes[28] + 65536 * bytes[29];
        } else if (tag(12, 'VP8L') && bytes[20] === 47) {
            const bits = d.getUint32(21, true);
            w = (bits & 0x3fff) + 1;
            h = ((bits >>> 14) & 0x3fff) + 1;
        } else if (tag(12, 'VP8 ') && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
            w = d.getUint16(26, true) & 0x3fff;
            h = d.getUint16(28, true) & 0x3fff;
        }
    } else if (mime === 'image/jpeg' && n >= 4 && bytes[0] === 255 && bytes[1] === 216) {
        let at = 2;
        while (at < n && bytes[at] === 255) {
            while (at < n && bytes[at] === 255) at++;
            const marker = bytes[at++];
            if (marker === 217 || marker === 218 || marker === 0 || at >= n) break;
            if (marker === 1 || (marker >= 208 && marker <= 215)) continue;
            if (at + 2 > n) break;
            const size = d.getUint16(at);
            if (size < 2 || at + size > n) break;
            if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && size >= 8) {
                h = d.getUint16(at + 3);
                w = d.getUint16(at + 5);
                break;
            }
            at += size;
        }
    }
    if (!(w > 0 && h > 0 && w * h <= MAX_PIXELS)) throw new Error('Invalid image dimensions or exceeds 4M decoded pixels');
    return { width: w, height: h };
}

async function loadBitmap(url, signal, embedded) {
    if (embedded) {
        const bitmap = await createImageBitmap(embedded);
        if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_PIXELS) {
            bitmap.close();
            throw new Error('Image exceeds 4M decoded pixels');
        }
        return bitmap;
    }
    // Same-origin engine GET, with its required CSRF/header convention.
    // biome-ignore lint/plugin: standalone regional viewer deliberately uses bounded streaming fetch
    const response = await fetch(url, { headers: { 'X-Landscaper': '1' }, credentials: 'same-origin', redirect: 'error', signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(mime)) throw new Error('Unsupported image type');
    if (Number(response.headers.get('content-length')) > MAX_BYTES || !response.body) throw new Error('Image size limit');
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_BYTES) throw new Error('Image exceeds 16 MiB');
            chunks.push(value);
        }
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
    const encoded = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
        encoded.set(chunk, offset);
        offset += chunk.byteLength;
    }
    referenceImageDimensions(encoded, mime);
    const bitmap = await createImageBitmap(new Blob([encoded], { type: mime }));
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_PIXELS) {
        bitmap.close();
        throw new Error('Image exceeds 4M decoded pixels');
    }
    return bitmap;
}

// Only the bounded visible set may be resident. Pending work is cancelled on
// navigation/close; failed entries stay failed until explicit retry or eviction.
export class RegionalImageCache {
    constructor(onChange) {
        this.onChange = onChange;
        this.entries = new Map();
    }
    retain(urls, embedded = new Map()) {
        const keep = new Set([...urls].slice(0, MAX_REFERENCE_IMAGES));
        for (const [url, entry] of this.entries) {
            if (keep.has(url)) continue;
            entry.controller.abort();
            entry.bitmap?.close();
            this.entries.delete(url);
        }
        for (const url of keep) {
            if (this.entries.has(url)) continue;
            const entry = { controller: new AbortController(), bitmap: null, error: null };
            this.entries.set(url, entry);
            loadBitmap(url, entry.controller.signal, embedded.get(url))
                .then(bitmap => {
                    if (this.entries.get(url) !== entry) {
                        bitmap.close();
                        return;
                    }
                    entry.bitmap = bitmap;
                    this.onChange();
                })
                .catch(error => {
                    if (this.entries.get(url) !== entry) return;
                    entry.error = error.message;
                    this.onChange();
                });
        }
    }
    clear() {
        this.retain([]);
    }
}
