// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { readBarrierRun } from './barrier-run.js';

// Groups are editor metadata, never inferred from location, tag, model or name.
// Member order is stable: the first member supplies the rotation pivot.
export const stableIdentity = id => typeof id === 'string' && /^(?:(?:object|thing):(?:0|[1-9]\d*)|original:.+)$/.test(id);
export const groupFor = (area, identity) => (area.groups ?? []).find(g => g.members.includes(identity));
export const groupPose = o =>
    Object.fromEntries(['x', 'y', 'z', 'bearing', 'zOffset'].filter(k => Number.isFinite(o[k])).map(k => [k, o[k]]));
export const groupIdsFor = (area, identity) => groupFor(area, identity)?.members ?? [identity];
export const minimumSavedGroupSize = id => id.startsWith('dry-stone-fitting-') ? 1 : 2;
export function readGroups(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error('Invalid saved groups');
    const ids = new Set(),
        members = new Set();
    return value.map(g => {
        if (
            !g ||
            typeof g.id !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,80}$/.test(g.id) ||
            ids.has(g.id) ||
            typeof g.name !== 'string' ||
            !g.name.trim() ||
            g.name.length > 120 ||
            !Array.isArray(g.members) ||
            g.members.length < minimumSavedGroupSize(g.id) ||
            g.members.length > 1024
        )
            throw new Error('Invalid saved group record');
        ids.add(g.id);
        for (const id of g.members) {
            if (!stableIdentity(id) || members.has(id)) throw new Error('Invalid or duplicate saved group member');
            members.add(id);
        }
        const barrier = readBarrierRun(g.barrier);
        return { id: g.id, name: g.name, members: [...g.members], ...(barrier ? { barrier } : {}) };
    });
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function resolveGroupMembers(doc, members) {
    if (!Array.isArray(members) || members.length < 2 || members.length > 1024) throw new Error('A saved group needs 2–1024 members');
    const all = new Map(),
        seen = new Set();
    for (const o of doc.objects()) {
        if (all.has(o.identity)) throw new Error('Ambiguous stable identity in this area');
        all.set(o.identity, o);
    }
    return Array.from(members, m => {
        if (!stableIdentity(m?.identity) || seen.has(m.identity)) throw new Error('Invalid or duplicate group member');
        seen.add(m.identity);
        const o = all.get(m.identity),
            p = m.expected;
        if (!o) throw new Error('Group member is missing');
        if (
            !p ||
            typeof p !== 'object' ||
            Array.isArray(p) ||
            !Number.isFinite(o.x) ||
            !Number.isFinite(o.y) ||
            ['x', 'y', 'z', 'bearing', 'zOffset'].some(k => (Number.isFinite(o[k]) ? p[k] !== o[k] : Object.hasOwn(p, k)))
        )
            throw new Error('Group member pose changed; inspect and retry');
        return o;
    });
}

export function preparePersistentGroup(doc, c) {
    const a = doc.area,
        groups = a.groups ?? [];
    if (typeof c.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(c.id)) throw new Error('Invalid group ID');
    const g = groups.find(x => x.id === c.id);
    const name = () => {
        if (typeof c.name !== 'string' || !c.name.trim() || c.name.trim().length > 120)
            throw new Error('Group name needs 1–120 characters');
        return c.name.trim();
    };
    if (c.action === 'create') {
        if (g) throw new Error('Group ID already exists');
        const members = resolveGroupMembers(doc, c.members).map(o => o.identity),
            label = name();
        if (members.some(id => groupFor(a, id))) throw new Error('A member already belongs to a saved group');
        return () => {
            a.groupPolicy = 'finux-guarded';
            a.groups = [...groups, { id: c.id, name: label, members }];
        };
    }
    if (!g) throw new Error('Saved group no longer exists');
    if (!Array.isArray(c.expectedMembers) || !same(g.members, c.expectedMembers))
        throw new Error('Group membership changed; inspect and retry');
    if (c.action === 'rename') {
        const label = name();
        if (label === g.name) return Object.assign(() => {}, { noop: true });
        return () => {
            a.groups = groups.map(x => (x === g ? { ...x, name: label } : x));
        };
    }
    if (c.action === 'ungroup')
        return () => {
            a.groups = groups.filter(x => x !== g);
        };
    throw new Error('Unsupported group action');
}

// Reject partial transient selections and direct single-member edits. A missing
// member remains explicit until Undo/restore or deliberate Ungroup; never silently
// replace it with a nearby object.
export function requireWholeGroups(area, identities) {
    const selected = new Set(identities);
    for (const g of area.groups ?? []) {
        if (g.members.some(id => selected.has(id)) && !g.members.every(id => selected.has(id)))
            throw new Error('Select the entire saved group before moving it');
    }
}

export function groupTransformCommand(doc, c) {
    const g = (doc.area.groups ?? []).find(x => x.id === c.id);
    if (!g) throw new Error('Saved group no longer exists');
    const members = resolveGroupMembers(doc, c.members);
    if (
        !same(
            g.members,
            members.map(o => o.identity),
        )
    )
        throw new Error('Group membership changed; inspect and retry');
    if (!Number.isFinite(c.angle) || Math.abs(c.angle) > Math.PI * 2) throw new Error('Invalid group rotation');
    return { members: c.members, dx: c.dx, dy: c.dy, angle: c.angle, pivot: members[0],
        ...(c.baseCurveVersion !== undefined ? {baseCurveVersion:c.baseCurveVersion} : {}) };
}

// The human drag/coordinate controls capture at gesture start, not at commit.
// A concurrent change or missing member is then rejected by the host.
export function captureGroup(doc, identity) {
    const g = groupFor(doc.area, identity);
    if (!g) return null;
    const all = new Map(doc.objects().map(o => [o.identity, o]));
    const members = g.members.map(id => ({ identity: id, expected: all.has(id) ? groupPose(all.get(id)) : null }));
    resolveGroupMembers(doc, members);
    return { id: g.id, members, selected: members.find(m => m.identity === identity).expected };
}

export function translateCapturedGroup(capture, dx, dy) {
    return { type: 'group-transform', id: capture.id, members: capture.members, dx, dy, angle: 0 };
}
