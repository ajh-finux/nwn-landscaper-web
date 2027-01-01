// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Go to linked area: a door, a transition or a cave entrance that leads to a door or waypoint in another of the builder's areas
// opens that area. Only an exact tag match counts (never a name or a size), several matches are all offered, and the area
// opened must be the one offered (its `created` identity), not another made under its name since.

/** What a door or transition with `fields` (its LinkedTo and LinkedToFlags: 1 a door, 2 a waypoint, else nowhere) leads to:
 *  [{ area, module, created }], one per area other than `here` (the area open) whose door or waypoint has that tag exactly,
 *  from `links` (the engine's /api/links?all=1 rows: { tag, area, kind, module, created }), by name. */
export function linkedAreas(fields, links, here) {
    const kind = { 1: 'door', 2: 'waypoint' }[fields?.LinkedToFlags];
    return areasWith(typeof fields?.LinkedTo === 'string' ? fields.LinkedTo : '', kind, links, here);
}

/** The areas a cave entrance whose door leads to door tag `link` leads to, as linkedAreas gives them. */
export const entranceAreas = (link, links, here) => areasWith(link ?? '', 'door', links, here);

function areasWith(tag, kind, links, here) {
    if (!tag || !kind) return [];
    const by = new Map();
    for (const l of links ?? [])
        if (l.tag === tag && l.kind === kind && l.area !== here && !by.has(l.area))
            by.set(l.area, { area: l.area, module: l.module, created: l.created ?? null });
    return [...by.values()].sort((a, b) => (a.area < b.area ? -1 : a.area > b.area ? 1 : 0));
}

/** The area of one's own a page's address names (`?area=<name>`, from the World page), and the query `search` without it; null when it
 *  names none, or something no area is called. */
export function namedArea(search) {
    const params = new URLSearchParams(search);
    const name = params.get('area') ?? '';
    if (!/^[a-z0-9_]{1,9}$/.test(name)) return null;
    params.delete('area');
    return { name, rest: params.size ? `?${params}` : '' };
}

/** Why going to another area now would lose something, or null when it may go: `owner`, whose area this page edits by invite
 *  (only that area); `live`, the live session the area open is in ({ status, pending }), whose edits not yet back from the
 *  engine would be dropped on leaving; `stroke`, a stroke under way; `unsaved`, the area open has a save not yet answered;
 *  `saveFailed`, its last save failed (it is kept in this browser until a save goes through). */
export function goRefusal({ owner = null, live = null, stroke = false, unsaved = false, saveFailed = false }) {
    if (owner) return `You edit ${owner}'s area by invite: Back to mine first.`;
    if (stroke) return 'Finish the stroke first.';
    if (live && (live.status !== 'live' || live.pending > 0))
        return 'Your last live edits have not reached the session yet: wait for the connection, then go.';
    if (unsaved) return 'The area is still saving: try again in a moment.';
    if (saveFailed) return 'Your last changes are only in this browser, as the last save failed: go once it has saved.';
    return null;
}

/** Whether the area that opened (`opened`, an Area) is `target` (a linkedAreas entry): the same name and the same `created`. */
export const isTarget = (opened, target) => opened.name === target.area && (opened.created ?? null) === (target.created ?? null);

/** Go to linked area: a button for each of `targets` (linkedAreas), which `goTo` opens; with several, a line
 *  saying so. Empty when there are none. */
export function goToButtons(targets, goTo) {
    const box = document.createElement('div');
    box.className = 'goto-linked';
    box.hidden = !targets.length;
    for (const target of targets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'goto';
        b.textContent = `Go to linked area: ${target.area}`;
        b.title = `Open ${target.area} (module ${target.module}); this area's changes are saved first`;
        b.onclick = () => goTo?.(target);
        box.appendChild(b);
    }
    if (targets.length > 1)
        box.appendChild(
            Object.assign(document.createElement('p'), { className: 'note', textContent: 'Several of your areas have that tag.' }),
        );
    return box;
}
