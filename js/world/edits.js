// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Changes to the world file, each made on a copy of it: what the page keeps for undo is the file before each. An edit is
// `{ places, areas, regions, add, drop, exits, routes, people }`: under each of the first three, an entry's keys to set, null to take one out; `add`
// and `drop` hold `ways` and `meant` to add and to take out; `exits`, `routes` and `people` are each the whole list. Keys this page doesn't
// know are kept (the engine's docs/DESIGN-world.md).

/** The world file of a module that has none yet. */
const NEW = { format: 'nwn-world', version: 1 };

/** A way or a finding in one spelling, whatever the order of its keys: the engine names a way of its own `by` and always a `kind`. */
const spelled = o => {
    const rest = { ...o };
    delete rest.by;
    if ('from' in rest) rest.kind ??= 'script';
    return JSON.stringify(Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)));
};

/** The world file `file` (null: none yet) with `edit` made in it, as a new object. */
export function edited(file, edit) {
    const out = structuredClone(file ?? NEW);
    for (const kind of ['regions', 'places', 'areas']) {
        for (const [id, set] of Object.entries(edit[kind] ?? {})) {
            out[kind] ??= {};
            const entry = { ...out[kind][id], ...set };
            for (const k in entry) if (entry[k] === null) delete entry[k];
            if (Object.keys(entry).length) out[kind][id] = entry;
            else delete out[kind][id];
        }
    }
    for (const [kind, list] of Object.entries(edit.drop ?? {})) {
        const gone = new Set(list.map(spelled));
        out[kind] = (out[kind] ?? []).filter(o => !gone.has(spelled(o)));
    }
    for (const [kind, list] of Object.entries(edit.add ?? {})) out[kind] = [...(out[kind] ?? []), ...list];
    for (const kind of ['exits', 'routes', 'people']) {
        if (edit[kind]) out[kind] = edit[kind];
        if (!out[kind]?.length) delete out[kind];
    }
    // (A place nothing is in and that has no spot of its own says nothing.)
    const used = new Set(Object.values(out.areas ?? {}).map(a => a.place));
    for (const id in out.places) if (!used.has(id) && !out.places[id].pin) delete out.places[id];
    return out;
}

/** The edit that puts the exit of `change` back to where the module leads it. */
export function putBack(atlas, change) {
    const { area, kind, n, tag } = change;
    const exits = atlas.world.exits.filter(c => !(c.area === area && c.kind === kind && c.n === n && c.tag === tag));
    return { exits };
}

/** The edit that takes out the route `id`, and its captain or portal when that was new and offers no other. */
export function takenOut(atlas, id) {
    const routes = atlas.world.routes.filter(q => q.id !== id);
    return { routes, people: atlas.world.people.filter(p => routes.some(q => q.person === p.id)) };
}

/** An id made from `name` that `taken` (an object) hasn't got: what the engine takes, lower case letters, digits and hyphens. */
export function idFor(name, taken) {
    const id =
        name
            .toLowerCase()
            .normalize('NFD')
            .replace(/[^a-z0-9]+/g, '-')
            .slice(0, 30)
            .replace(/^-|-$/g, '') || 'place';
    let free = id;
    for (let n = 2; free in taken; n++) free = `${id}-${n}`;
    return free;
}

/** Writes group `g`'s spots down as a place, called `name` when it is given: `{ id, edit }`. What is put beside one of its areas
 *  then has a place to be in, and spots only worked out can't move under it. */
export function keepGroup(atlas, g, name) {
    const called = name || atlas.name(g.areas[0]);
    const id = g.place ?? idFor(called, atlas.world.places);
    const edit = { places: {}, areas: {} };
    if (!g.place || name) edit.places[id] = { name: called };
    for (const r of g.areas) edit.areas[r] = { place: id, at: atlas.at[r] };
    return { id, edit };
}

const both = (a, b) => ({ places: { ...a.places, ...b.places }, areas: { ...a.areas, ...b.areas } });

/**
 * The edit for `moved` areas put down beside area `near`, at `spots` (each one's south-west corner in metres from `near`'s, east
 * and north). They join its place, or start one with it when it has none. The areas left where they were keep their spots.
 */
export function joined(atlas, moved, near, spots) {
    const group = atlas.group(near);
    const from = group ? atlas.at[near] : [0, 0];
    const kept = keepGroup(atlas, group ?? { areas: [near] }).edit;
    const place = group?.place ?? Object.keys(kept.places)[0];
    if (!group) kept.areas[near].at = [0, 0];
    for (const r of moved) kept.areas[r] = { place, at: [0, 1].map(i => Math.round(from[i] + spots[r][i])), inside: null };
    return both(stayed(atlas, moved, group), kept);
}

/** The edit for `moved` areas taken out of the group they are in, to a place of their own. Null when nothing would change: they are
 *  all of it, or in none. */
export function parted(atlas, moved) {
    const group = atlas.group(moved[0]);
    if (!group || group.areas.length === moved.length) return null;
    const left = stayed(atlas, moved, null);
    const id = idFor(atlas.name(moved[0]), { ...atlas.world.places, ...left.places });
    const corner = atlas.at[moved[0]];
    const own = { places: { [id]: { name: atlas.name(moved[0]) } }, areas: {} };
    for (const r of moved) own.areas[r] = { place: id, at: [0, 1].map(i => Math.round(atlas.at[r][i] - corner[i])) };
    return both(left, own);
}

/** The edit that keeps the areas of `moved`'s group that don't go with it, unless they go to the same group (`to`). */
function stayed(atlas, moved, to) {
    const own = atlas.group(moved[0]);
    if (!own || own === to || own.areas.length === moved.length) return {};
    const { edit } = keepGroup(atlas, own);
    for (const r of moved) delete edit.areas[r];
    return edit;
}
