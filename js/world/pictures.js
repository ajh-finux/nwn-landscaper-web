// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The areas' pictures, which the engine draws when they are first asked for (`GET /api/world/pictures`), many to a request: a
// large module has hundreds in view at once. One still being drawn is asked for again until it is there.

import { api } from '../api.js';

const MOST = 40; // a request
const AGAIN_MS = 1500;

/** The picture sizes, by how many pixels an area's longest side is shown at. */
export const sizeFor = pixels => (pixels <= 150 ? 'small' : pixels <= 640 ? 'medium' : 'large');

export class Pictures {
    /** Module `module`'s pictures. `wanted(area, size)` says whether one is still in view; `changed(left)` is called as they come, with how many
     *  of those in view are still being drawn. */
    constructor(module, wanted, changed) {
        Object.assign(this, { module, wanted, changed, here: new Map(), asked: new Map(), timer: 0, busy: false, closed: false });
    }

    /** The address of area `r`'s picture at `size`; null while it is being drawn, false when it can't be. Asks for it the first time. */
    get(r, size) {
        const key = `${size}/${r}`;
        const url = this.here.get(key);
        if (url !== undefined) return url;
        this.asked.set(key, { r, size });
        this.#soon(0);
        return null;
    }

    /** Lets go of every picture. */
    close() {
        this.closed = true;
        clearTimeout(this.timer);
        for (const url of this.here.values()) if (url) URL.revokeObjectURL(url);
    }

    #soon(ms) {
        if (this.timer || this.busy || this.closed) return;
        this.timer = setTimeout(() => {
            this.timer = 0;
            this.#fetch();
        }, ms);
    }

    async #fetch() {
        for (const [key, { r, size }] of this.asked) if (!this.wanted(r, size)) this.asked.delete(key);
        if (!this.asked.size) return this.changed(0);
        this.busy = true;
        const bySize = Map.groupBy(this.asked.values(), a => a.size);
        for (const [size, list] of bySize) {
            // (The first last: the engine draws what it was asked for last first, and the map asks for its largest first.)
            for (let n = Math.floor((list.length - 1) / MOST) * MOST; n >= 0 && !this.closed; n -= MOST) {
                const areas = list.slice(n, n + MOST).map(a => a.r);
                const res = await api(
                    `/api/world/pictures?module=${encodeURIComponent(this.module)}&size=${size}&areas=${areas.join(',')}`,
                );
                if (!res.ok || this.closed) continue;
                for (const [r, picture] of Object.entries(await res.json())) {
                    if (picture === null) continue;
                    this.here.set(`${size}/${r}`, picture && URL.createObjectURL(blobOf(picture)));
                    this.asked.delete(`${size}/${r}`);
                }
            }
        }
        this.busy = false;
        if (this.closed) return;
        this.changed(this.asked.size);
        if (this.asked.size) this.#soon(AGAIN_MS);
    }
}

const blobOf = base64 => new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: 'image/webp' });
