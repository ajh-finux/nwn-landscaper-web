// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The engine's geomorph routes (its docs/DESIGN-geomorphs.md): the sets in the workspace, a geomorph's ground and lists, saving
// one, and generating a layout. Each answer is the engine's JSON; a refusal throws with the engine's reason.

import { api, failure } from './api.js';
import { fitToSet } from './geomorph.js';

const q = o => new URLSearchParams(o).toString();

async function call(url, opts = {}) {
    const res = await api(url, opts);
    if (!res.ok) {
        const body = await res
            .clone()
            .json()
            .catch(() => ({}));
        const err = new Error(await failure(res));
        err.status = res.status;
        err.body = body;
        throw err;
    }
    return res.json();
}

const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The workspace's sets: [{ name, size, kind, count } | { name, damaged }]. */
export const listSets = async () => (await call('/api/geomorphs')).sets ?? [];

/** Set `set` (its set.json, each geomorph with a `preview` picture). */
export const getSet = set => call(`/api/geomorph-set?${q({ set })}`);

/** Geomorph `id` of set `set`, whole: the set's record of it with its ground, kind, roof and clearance (the set's), ready to
 *  stamp (geomorph.js). */
export async function getGeomorph(set, id, setInfo = null) {
    const [got, info] = await Promise.all([call(`/api/geomorph?${q({ set, id })}`), setInfo ?? getSet(set)]);
    return { ...got.geomorph, ground: got.ground, kind: info.kind, roof: info.roof, rock: info.rock, clearance: info.clearance ?? null };
}

/** Saves geomorph `gm` (geomorph.js cutGeomorph's, with `name` and any `override`, `cut`) as `id` of set `set`; the set is made on its
 *  first save. Returns the engine's record of it, with the sockets it read. */
export async function saveGeomorph(set, id, cut) {
    // (a set not made yet has nothing to fit)
    const gm = fitToSet(cut, await getSet(set).catch(() => cut));
    const body = {
        name: gm.name,
        size: (gm.ground.width - 1) / 16,
        ground: gm.ground,
        lists: gm.lists,
        palette: gm.palette,
        kind: gm.kind,
        roof: gm.roof,
        ...(gm.rock != null && { rock: gm.rock }),
        ...(gm.clearance != null && { clearance: gm.clearance }),
        ...(gm.override && { override: gm.override }),
        ...(gm.weight != null && { weight: gm.weight }),
        ...(gm.no_mirror != null && { no_mirror: gm.no_mirror }),
    };
    return (await call(`/api/geomorph-save?${q({ set, id })}`, post(body))).geomorph;
}

/** Takes geomorph `id` out of set `set`. */
export const deleteGeomorph = (set, id) => call(`/api/geomorph?${q({ set, id })}`, { method: 'DELETE' });

/** A layout of set `set` from `settings` ({ slots: [w, h], entrance, exit, loops, dead_ends, seed, levels, locked }). A layout
 *  the set can't fill throws with the engine's `connection` in `err.body`. */
export async function generate(set, settings) {
    return (await call(`/api/geomorph-generate?${q({ set })}`, post(settings))).layout;
}

/** The geomorphs layout `layout` uses, whole, by id (fetched once each). */
export async function geomorphsOf(layout) {
    const info = await getSet(layout.set),
        ids = [...new Set(layout.slots.map(s => s.id))],
        all = await Promise.all(ids.map(id => getGeomorph(layout.set, id, info)));
    return Object.fromEntries(ids.map((id, k) => [id, all[k]]));
}
