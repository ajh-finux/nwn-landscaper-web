// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { elevationEntries, validateElevationImport, reviewElevationSeams } from './elevation-import.js';

const check = (ok, why) => {
    if (!ok) throw new Error(why);
};
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const idOK = v => typeof v === 'string' && /^[a-z0-9_]{1,16}$/.test(v);
const aliasOK = v => typeof v === 'string' && /^[a-z0-9_]{1,9}$/.test(v);
const hashOK = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const near = (a, b) => Math.abs(a - b) <= 1e-7;
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function batchSelection(overview, recipe, plan) {
    check(
        plan?.format === 'finux-elevation-batch-plan' &&
            plan.version === 1 &&
            hashOK(plan.sourceModSha256) &&
            hashOK(plan.overviewSha256) &&
            Array.isArray(plan.areas) &&
            plan.areas.length > 0 &&
            Object.keys(plan).every(k => ['format', 'version', 'sourceModSha256', 'overviewSha256', 'areas', 'haks'].includes(k)),
        'Invalid elevation batch allowlist/provenance',
    );
    check(
        object(recipe.areaOffsets) && Object.keys(recipe.areaOffsets).length === 0,
        'Batch must not assign any unknown or change any existing area datum; use empty areaOffsets',
    );
    const entries = [...overview.region.areaIndex].sort((a, b) => order(a.areaId, b.areaId));
    const byId = new Map(entries.map(e => [e.areaId, e]));
    const allowed = new Map(),
        aliases = new Set();
    for (const a of plan.areas) {
        check(
            object(a) &&
                idOK(a.resref) &&
                aliasOK(a.alias) &&
                Number.isFinite(a.offsetM) &&
                (a.module === undefined || idOK(a.module)) &&
                Object.keys(a).every(k => ['resref', 'alias', 'offsetM', 'module'].includes(k)) &&
                !allowed.has(a.resref) &&
                !aliases.has(a.alias),
            'Invalid or duplicate explicit area binding',
        );
        const e = byId.get(a.resref);
        check(
            e && e.resref === a.resref && e.availability === 'loaded' && e.placement.z !== null && a.offsetM === e.placement.z,
            'Allowlist datum/identity does not match a recorded loaded area: ' + a.resref,
        );
        allowed.set(a.resref, a);
        aliases.add(a.alias);
    }
    const subset = { region: { areaIndex: entries.filter(e => allowed.has(e.areaId)) } };
    validateElevationImport(subset, recipe);
    const candidates = new Set(elevationEntries(subset, recipe).map(e => e.areaId));
    const rows = entries.map(e => {
        const a = allowed.get(e.areaId);
        const reason =
            e.availability !== 'loaded'
                ? 'unconverted'
                : e.placement.z === null
                  ? 'unresolved-datum'
                  : !a
                    ? 'not-allowlisted'
                    : !candidates.has(e.areaId)
                      ? 'outside-coverage'
                      : null;
        return {
            areaId: e.areaId,
            resref: e.resref,
            offsetM: e.placement.z,
            selected: !!a,
            ...(a ? { alias: a.alias } : {}),
            status: reason ? 'excluded' : 'pending',
            reason,
        };
    });
    return { entries, allowed, candidates, rows };
}

// Include interfaces even to unknown and unconverted neighbors. Neither may
// be turned into a zero-datum or fabricated surface by the seam reviewer.
export function batchInterfaces(entries, candidates) {
    const result = [];
    for (let i = 0; i < entries.length; i++) {
        const a = entries[i],
            p = a.placement;
        for (let j = i + 1; j < entries.length; j++) {
            const b = entries[j],
                q = b.placement;
            if (!candidates.has(a.areaId) && !candidates.has(b.areaId)) continue;
            const vertical =
                (near(p.x + a.width, q.x) || near(q.x + b.width, p.x)) && Math.min(p.y + a.height, q.y + b.height) > Math.max(p.y, q.y);
            const horizontal =
                (near(p.y + a.height, q.y) || near(q.y + b.height, p.y)) && Math.min(p.x + a.width, q.x + b.width) > Math.max(p.x, q.x);
            if (!vertical && !horizontal) continue;
            const reason =
                a.availability !== 'loaded' || b.availability !== 'loaded'
                    ? 'unconverted'
                    : p.z === null || q.z === null
                      ? 'unresolved-datum'
                      : null;
            result.push({ areaIds: [a.areaId, b.areaId], reason });
        }
    }
    return result;
}

// Monotone conservative rejection. All initially viable targets are compared
// to one another, not to stale original edges. If a stage fails later, rerun
// with that area's baseline; hold dependent passing candidates to a fixed point.
export function settleBatchSeams(interfaces, edges, activeIds) {
    const active = new Set(activeIds),
        held = new Map();
    const compare = pair => {
        const [a, b] = pair.areaIds;
        if (pair.reason) return { ...pair, comparable: false, worsened: false };
        const x = edges.get(a),
            y = edges.get(b);
        if (!x?.before || !y?.before || (active.has(a) && !x.after) || (active.has(b) && !y.after))
            return { ...pair, reason: 'missing-exact-edge-evidence', comparable: false, worsened: true };
        const [report] = reviewElevationSeams(
            [x.before, y.before],
            [active.has(a) ? x.after : x.before, active.has(b) ? y.after : y.before],
        );
        check(report && report.samples > 0, 'Expected comparable shared edge: ' + a + ' / ' + b);
        return { ...pair, ...report, areaIds: pair.areaIds, comparable: true };
    };
    const initial = interfaces.map(compare);
    let changed = true;
    while (changed) {
        changed = false;
        const rejects = new Map();
        for (const pair of interfaces) {
            if (!pair.areaIds.some(id => active.has(id))) continue;
            const r = compare(pair);
            if (!r.worsened) continue;
            for (const id of pair.areaIds) {
                if (active.has(id) && !rejects.has(id)) rejects.set(id, r);
            }
        }
        for (const [id, reason] of rejects) {
            active.delete(id);
            held.set(id, reason);
            changed = true;
        }
    }
    const final = interfaces.map(compare);
    return { active, held, initial, final };
}
