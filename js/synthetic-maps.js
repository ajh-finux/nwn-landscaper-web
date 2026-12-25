// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { api } from './api.js';

// Whole public files from the review archive. The layer's declared digest and synthetic area
// hashes are source metadata, never proof of the identity of the received document.
export const demoPin = '4a74595b31e152bdf6cb946e427e7a131ff21e9f861946b7f492014570338152';
export const regionPin = 'd8507c06602c6529d7fa0c5645583bca807ab1569e41d7f253f8f1cc2146a64f';

async function fixture(path, pin, signal, tool) {
    const response = await api(path, { signal, redirect: 'error', cache: 'no-store' });
    if (!response.ok) throw new Error(`Synthetic ${tool} map unavailable`);
    const bytes = await response.arrayBuffer();
    signal.throwIfAborted();
    if (!globalThis.crypto?.subtle) throw new Error(`${tool} needs a secure context to verify its maps`);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== pin) throw new Error(`${tool} map identity mismatch`);
    return JSON.parse(new TextDecoder().decode(bytes));
}

export const atlasDemo = signal => fixture('atlas/viewer-manifest.json', demoPin, signal, 'Atlas');
export const syntheticRegion = (signal, tool) => fixture('demo/region.json', regionPin, signal, tool);
