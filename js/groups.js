// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Saved groups: a selection kept under a name, such as a building with its doors and their waypoints, that the Select tool
// then takes, moves and turns as one. ajh-finux's persistent groups (Finux contributors), from his fork's persistent-groups.js,
// on this editor's edit commands.
//
// An area's `groups` is `[{ id, name, members }]`, each member an identity as the Select tool names one (`object:<id>`,
// `thing:<id>`, `original:<key>`). A member belongs to one group at most, and the first is what the group turns round. Groups
// are only what the builder made: never guessed from tags, ids or what stands near what. They hold no places of their own; the
// members' records do.
//
// Every change to them is the `group` command (commands.js), and every command ends with tidy(): a member no longer in the area
// (deleted here, or by someone else in a live session) leaves its group, and a group of fewer than two is no group. So every
// editor that applies the same commands holds the same groups, and undo brings back a group with the members it brings back.

import { minimumSavedGroupSize } from './persistent-groups.js';
import { readBarrierRun } from './barrier-run.js';

/** The most members a group holds (the Select tool's most). */
export const GROUP_MAX = 1024;
/** The longest group name. */
export const GROUP_NAME_MAX = 80;

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const SAVED_ID = /^[A-Za-z0-9_-]{1,80}$/;
const IDENTITY = /^(?:(?:object|thing):(?:0|[1-9]\d*)|original:.+)$/;

/** Whether `s` names a member: `object:<id>`, `thing:<id>` or `original:<key>`. */
export const isIdentity = s => typeof s === 'string' && s.length <= 300 && IDENTITY.test(s);

/** Name `name` as a group keeps it (trimmed, one line), or throws a line saying what it must be. */
export function groupName(name) {
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
    if (!n || n.length > GROUP_NAME_MAX) throw new Error(`A group's name is 1 to ${GROUP_NAME_MAX} characters.`);
    return n;
}

/** The groups in a save's `value` that can be read, in order; none for an area saved before groups. A record that isn't one,
 *  and a member another group already has, are left out (tidy() then drops a group left with fewer than two). */
export function readGroups(value) {
    if (!Array.isArray(value)) return [];
    const ids = new Set(),
        taken = new Set(),
        out = [];
    for (const g of value) {
        if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !SAVED_ID.test(g.id) || ids.has(g.id)) continue;
        // Existing Finux saves had wider ids and names than upstream's
        // Create dialog. Keep them without renaming a saved native group.
        const name = g.name;
        if (typeof name !== 'string' || !name.trim() || name.length > 120 || /[\r\n]/.test(name)) continue;
        if (!Array.isArray(g.members)) continue;
        const members = [...new Set(g.members.filter(isIdentity))].filter(m => !taken.has(m)).slice(0, GROUP_MAX);
        if (members.length < minimumSavedGroupSize(g.id)) continue;
        for (const m of members) taken.add(m);
        ids.add(g.id);
        const barrier = readBarrierRun(g.barrier);
        out.push({ id: g.id, name, members, ...(barrier ? { barrier } : {}) });
    }
    return out;
}

/** Whether member `identity` is in `area` now: its object or thing is there, or its original isn't taken out. */
function present(area, identity, objects, things) {
    if (identity.startsWith('object:')) return objects.has(Number(identity.slice(7)));
    if (identity.startsWith('thing:')) return things.has(Number(identity.slice(6)));
    return !area.originals.removed.includes(identity.slice(9));
}

/** A test of whether an identity is in `area` now (see present()). */
export function presence(area) {
    const objects = new Set(area.objects.map(o => o.id)),
        things = new Set(area.things.map(t => t.id));
    return identity => present(area, identity, objects, things);
}

/**
 * Brings `area.groups` to what the area holds: each member there, in one group only (the first that has it), and each group of
 * two or more. Run at the end of every command, so it gives every editor of a live session the same. Returns whether it
 * changed anything.
 */
export function tidy(area) {
    if (Array.isArray(area.groups) && !area.groups.length) return false;
    // (read as a save is: a `set` or someone's `revert` may have written anything there)
    const read = readGroups(area.groups);
    if (!Array.isArray(area.groups) || JSON.stringify(read) !== JSON.stringify(area.groups)) {
        area.groups = read;
        tidy(area);
        return true;
    }
    const there = presence(area),
        taken = new Set();
    let changed = false;
    const next = [];
    for (const g of area.groups) {
        // Finux saved/native groups keep their explicit missing references so
        // a later repair or Undo can restore them without silently changing ownership.
        const pinned = !!area.groupPolicy || !!g.barrier || !!area.authoringLayers || !!area.paintCurves?.length;
        const members = g.members.filter(m => (pinned || there(m)) && !taken.has(m));
        for (const m of members) taken.add(m);
        if (members.length < minimumSavedGroupSize(g.id)) {
            changed = true;
            continue;
        }
        if (members.length !== g.members.length) {
            changed = true;
            next.push({ ...g, members });
        } else next.push(g);
    }
    if (changed) area.groups = next;
    return changed;
}

/** Whether any of `members` is in a group of `groups` other than the one of id `id`: a revert doesn't put such a group back. */
export function clashes(groups, id, members) {
    const mine = new Set(Array.isArray(members) ? members : []);
    return groups.some(g => g.id !== id && Array.isArray(g.members) && g.members.some(m => mine.has(m)));
}

/** The group member `identity` is in, or null. */
export const groupOf = (area, identity) => area?.groups?.find(g => g.members.includes(identity)) ?? null;

/** `ids` with every other member of their groups that is in the area, in order (a group's in its own order). */
export function withGroups(area, ids) {
    const out = new Set();
    for (const id of ids) {
        const g = groupOf(area, id);
        if (!g) out.add(id);
        else for (const m of g.members) out.add(m);
    }
    return [...out];
}

/** The group that `identities` are, whole and nothing else, or null. */
export function wholeGroup(area, identities) {
    const ids = [...identities];
    const g = ids.length ? groupOf(area, ids[0]) : null;
    if (!g) return null;
    const set = new Set(ids),
        there = presence(area),
        members = g.members.filter(there);
    return members.length === set.size && members.every(m => set.has(m)) ? g : null;
}

/** The groups `identities` take only part of, each `{ group, missing }`. */
export function partGroups(area, identities) {
    const set = new Set(identities),
        there = presence(area),
        out = [];
    for (const g of area?.groups ?? []) {
        const members = g.members.filter(there),
            n = members.filter(m => set.has(m)).length;
        if (n && n < members.length) out.push({ group: g, missing: members.length - n });
    }
    return out;
}

/** What a selection of `chosen` (selectables) turns round when it is one group, whole: its first member there. Else null. */
export function groupPivot(area, chosen) {
    const g = wholeGroup(
        area,
        chosen.map(s => s.identity),
    );
    if (!g) return null;
    const first = chosen.find(s => s.identity === g.members.find(m => chosen.some(c => c.identity === m)));
    return first ? { x: first.x, y: first.y } : null;
}

/** A new group's id: random, so two editors of a live session don't make the same one (the command still makes it unique). */
export function newGroupId() {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    return `g${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The next name to offer: "Group 1", "Group 2"... one no group has. */
export function nextGroupName(area) {
    const names = new Set((area?.groups ?? []).map(g => g.name));
    let n = 1;
    while (names.has(`Group ${n}`)) n++;
    return `Group ${n}`;
}

/** Refuses a `group` command that isn't one: its shape only, which every editor reads the same. */
export function checkGroupCommand(cmd) {
    // Existing Finux groups can carry wider ids. Native Select can manage
    // them using the original id without issuing such ids for new groups.
    const limit = cmd.action === 'create' ? 40 : 80;
    const pattern = cmd.action === 'create' ? ID : SAVED_ID;
    if (typeof cmd.id !== 'string' || !pattern.test(cmd.id)) throw new Error(`a group's id is 1 to ${limit} letters, digits, - or _`);
    if (cmd.action === 'create') {
        groupName(cmd.name);
        if (!Array.isArray(cmd.members) || cmd.members.length < 2 || cmd.members.length > GROUP_MAX)
            throw new Error(`a group has 2 to ${GROUP_MAX} members`);
        if (!cmd.members.every(isIdentity)) throw new Error('a member is an object:, thing: or original: identity');
        if (new Set(cmd.members).size !== cmd.members.length) throw new Error('a member is given twice');
    } else if (cmd.action === 'rename') groupName(cmd.name);
    else if (cmd.action !== 'ungroup') throw new Error(`no group action ${cmd.action}`);
}

/**
 * Applies a `group` command. It never refuses one that checkGroupCommand passed, as someone else's in a live session may find
 * the area changed: a create takes the members still there and in no other group (none when fewer than two are), with the
 * next free id when another group has its id; a rename or ungroup of a group no longer there does nothing. Returns `{ group }`:
 * the group made or changed, or null.
 */
export function applyGroupCommand(area, cmd) {
    area.groups ??= [];
    if (cmd.action === 'create') {
        const there = presence(area),
            members = cmd.members.filter(m => there(m) && !groupOf(area, m));
        if (members.length < 2) return { group: null };
        let id = cmd.id;
        for (let n = 2; area.groups.some(g => g.id === id); n++) id = `${cmd.id.slice(0, 36)}-${n}`;
        const g = { id, name: groupName(cmd.name), members };
        area.groups = [...area.groups, g];
        return { group: g };
    }
    const g = area.groups.find(x => x.id === cmd.id);
    if (!g) return { group: null };
    if (cmd.action === 'rename') {
        const name = groupName(cmd.name);
        area.groups = area.groups.map(x => (x === g ? { ...x, name } : x));
        return { group: { ...g, name } };
    }
    area.groups = area.groups.filter(x => x !== g);
    return { group: g };
}
