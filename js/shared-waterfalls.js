// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The relay already authorizes and sequences properties commands. This reserved
// envelope only edits an upstream waterfall record; never run the terrain stack.
import { CURVES_MAX, ANCHORS_MAX, checkAnchors, handlesOf } from './roads.js';
import { waterfallRecord, validWaterfall } from './waterfalls.js';
import { canonical } from './revert.js';

const idOK = id => Number.isSafeInteger(id) && id > 0 && id < Number.MAX_SAFE_INTEGER;
const keysOnly = (v, keys) =>
    v && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
    Object.keys(v).every(k => keys.includes(k));
const bounded = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;

export const isWaterfallCommand = c => !!c && Object.hasOwn(c, 'waterfall');
export const waterfallVersion = c => canonical(c);
export function requireWaterfallRevision(c, revision) {
    if (!Number.isSafeInteger(c.revision) || c.revision < 0 || c.revision !== revision)
        throw new Error('The map changed; reopen the waterfall draft and retry.');
}

function requireArea(a) {
    if (!a || a.canvas) throw new Error('Waterfall editing requires a single area.');
}
function anchorsFor(a, anchors) {
    if (!Array.isArray(anchors) || anchors.length < 2 || anchors.length > ANCHORS_MAX)
        throw new Error('Invalid waterfall anchors.');
    for (const p of anchors) {
        if (!keysOnly(p, ['x', 'y', 'in', 'out']) || !bounded(p.x, 0, a.sizeX) || !bounded(p.y, 0, a.sizeY))
            throw new Error('Invalid waterfall anchor.');
        for (const k of ['in', 'out'])
            if (Object.hasOwn(p, k) &&
                (!keysOnly(p[k], ['x', 'y']) || !bounded(p[k].x, -a.sizeX, a.sizeX) || !bounded(p[k].y, -a.sizeY, a.sizeY)))
                throw new Error('Invalid waterfall handle.');
    }
    const points = checkAnchors(anchors);
    let length = 0;
    for (let i = 1; i < points.length; i++) {
        const p = points[i - 1], q = points[i];
        const h = handlesOf(points, i - 1).out, j = handlesOf(points, i).in;
        for (const [u, v] of [[p, h], [h, j], [j, q]])
            length += Math.hypot(v.x - u.x, v.y - u.y);
    }
    // Bound work before the upstream sampler allocates its path.
    if (length > 2048) throw new Error('Waterfall lip is too long.');
    return points;
}
function safeRecord(a, c, id) {
    if (!keysOnly(c, ['id', 'featureKind', 'anchors', 'lip', 'height', 'sound']) ||
        c.id !== id || !validWaterfall(c) ||
        c.lip.some(([x, y]) => !bounded(x, 0, a.sizeX) || !bounded(y, 0, a.sizeY)))
        throw new Error('Invalid or unsupported saved waterfall record.');
    anchorsFor(a, c.anchors);
}
function matching(a, id) {
    const matches = a.curves.filter(c => c.id === id);
    if (matches.length > 1) throw new Error('Ambiguous waterfall identity.');
    return matches[0] ?? null;
}
function counter(a) {
    if (!idOK(a.nextCurveId) || a.curves.some(c => !idOK(c.id))) throw new Error('Invalid curve identity counter.');
    const next = Math.max(a.nextCurveId, ...a.curves.map(c => c.id + 1));
    if (!idOK(next)) throw new Error('Curve identity counter exhausted.');
    return next;
}

export function prepareWaterfall(a, c) {
    requireArea(a);
    if (!keysOnly(c, ['type', 'revision', 'waterfall']) || c.type !== 'properties' ||
        !Number.isSafeInteger(c.revision) || c.revision < 0)
        throw new Error('Invalid waterfall command envelope.');
    const w = c.waterfall;
    if (!w || !['create', 'update', 'remove'].includes(w.action)) throw new Error('Invalid waterfall action.');
    const creating = w.action === 'create', removing = w.action === 'remove';
    const allowed = ['action', ...(creating ? [] : ['id', 'expected']), ...(removing ? [] : ['anchors', 'height', 'sound'])];
    if (!keysOnly(w, allowed)) throw new Error('Invalid waterfall fields.');
    const id = creating ? counter(a) : w.id;
    if (!idOK(id)) throw new Error('Invalid waterfall identity.');
    const before = matching(a, id);
    if (!creating) {
        if (!before || before.featureKind !== 'waterfall' ||
            typeof w.expected !== 'string' || w.expected.length > 262144 ||
            waterfallVersion(before) !== w.expected)
            throw new Error('Waterfall changed or was removed; reopen it first.');
        safeRecord(a, before, id);
    } else if (before || a.curves.length >= CURVES_MAX) throw new Error('No room for another waterfall.');
    let after = null;
    if (!removing) {
        if (Object.hasOwn(w, 'height') && !bounded(w.height, 0, 200)) throw new Error('Invalid waterfall height.');
        if (Object.hasOwn(w, 'sound') && typeof w.sound !== 'boolean') throw new Error('Invalid waterfall sound.');
        after = waterfallRecord(a, { anchors: anchorsFor(a, w.anchors), height: w.height, sound: w.sound }, id);
        safeRecord(a, after, id);
    }
    return { id, before, after, index: before ? a.curves.indexOf(before) : a.curves.length };
}

// Host plans and guest replay both use exact before-images. No mutation until
// the caller has also checked permissions and acknowledgement size.
export function planWaterfallChange(a, change, replay = false) {
    requireArea(a);
    const { id, before, after, index } = change;
    if (!idOK(id) || !Number.isSafeInteger(index) || index < 0 || index > CURVES_MAX || (!before && !after))
        throw new Error('Invalid waterfall change.');
    if (before) safeRecord(a, before, id);
    if (after) safeRecord(a, after, id);
    const current = matching(a, id);
    const nextCurveId = Math.max(counter(a), id + 1);
    if (!idOK(nextCurveId)) throw new Error('Curve identity counter exhausted.');
    if (waterfallVersion(current) !== waterfallVersion(before)) {
        if (replay && waterfallVersion(current) === waterfallVersion(after))
            return { curves: a.curves, nextCurveId, changed: false };
        throw new Error('Waterfall changed; nothing was restored.');
    }
    if (!before && a.curves.length >= CURVES_MAX) throw new Error('No room to restore waterfall.');
    const curves = [...a.curves];
    if (current) {
        const at = curves.indexOf(current);
        if (after) curves[at] = structuredClone(after);
        else curves.splice(at, 1);
    } else curves.splice(Math.min(index, curves.length), 0, structuredClone(after));
    return { curves, nextCurveId, changed: waterfallVersion(before) !== waterfallVersion(after) };
}

export const flipWaterfall = change => ({ ...change, before: change.after, after: change.before });
