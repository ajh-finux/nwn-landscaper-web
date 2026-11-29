// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { Vector2, CubicBezierCurve } from 'three';
import { SPACING } from './area.js';
import { paintRadius, visitPaintSamples } from './tools.js';

export const MAX_ANCHORS = 48;
const vec = p => new Vector2(p.x, p.y);
const clamp = (v, max) => Math.max(0, Math.min(max, v));

// Automatic handles follow the centripetal Catmull–Rom tangent at each anchor.
// Manually positioned handles are offsets, so moving an anchor carries its handles.
export function handles(anchors, i) {
    const p = vec(anchors[i]),
        prev = vec(anchors[Math.max(0, i - 1)]),
        next = vec(anchors[Math.min(i + 1, anchors.length - 1)]);
    const a = Math.sqrt(prev.distanceTo(p)),
        b = Math.sqrt(next.distanceTo(p));
    const tangent = new Vector2();
    if (a) tangent.addScaledVector(p.clone().sub(prev), b ? b / (a * (a + b)) : 1 / a);
    if (b) tangent.addScaledVector(next.clone().sub(p), a ? a / (b * (a + b)) : 1 / b);
    const offset = (name, scale) => p.clone().add(anchors[i][name] ? vec(anchors[i][name]) : tangent.clone().multiplyScalar(scale));
    return { incoming: offset('incoming', -a / 3), outgoing: offset('outgoing', b / 3) };
}

function segment(anchors, i) {
    return new CubicBezierCurve(vec(anchors[i]), handles(anchors, i).outgoing, handles(anchors, i + 1).incoming, vec(anchors[i + 1]));
}

export function sampleCurve(anchors, spacing, area) {
    if (!anchors.length) return [];
    const points = [{ x: anchors[0].x, y: anchors[0].y, segment: 0, t: 0 }];
    for (let i = 0; i < anchors.length - 1; i++) {
        const c = segment(anchors, i);
        // A cubic's derivative is a blend of three times its control-polygon edges.
        const longest = Math.max(c.v0.distanceTo(c.v1), c.v1.distanceTo(c.v2), c.v2.distanceTo(c.v3));
        const steps = Math.max(1, Math.ceil((3 * longest) / spacing));
        if (points.length + steps > 16384) throw new Error('Curve too long. Use a shorter section.');
        for (let j = 1; j <= steps; j++) {
            const p = c.getPoint(j / steps);
            points.push({ x: clamp(p.x, area.sizeX), y: clamp(p.y, area.sizeY), segment: i, t: j / steps });
        }
    }
    return points;
}

const offset = (p, origin) => ({ x: p.x - origin.x, y: p.y - origin.y });

// de Casteljau subdivision inserts an anchor without moving the existing path.
export function insertAnchor(anchors, i, t) {
    const c = segment(anchors, i);
    const fixed = anchors.map((p, k) => {
        const h = handles(anchors, k);
        return { x: p.x, y: p.y, incoming: offset(h.incoming, p), outgoing: offset(h.outgoing, p) };
    });
    const a = c.v0.clone().lerp(c.v1, t),
        b = c.v1.clone().lerp(c.v2, t),
        d = c.v2.clone().lerp(c.v3, t);
    const left = a.clone().lerp(b, t),
        right = b.lerp(d, t),
        p = left.clone().lerp(right, t);
    fixed[i].outgoing = offset(a, c.v0);
    fixed[i + 1].incoming = offset(d, c.v3);
    fixed.splice(i + 1, 0, { x: p.x, y: p.y, incoming: offset(left, p), outgoing: offset(right, p) });
    return fixed;
}

const identifier = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const between = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
export function validateAnchors(a, anchors) {
    if (!Array.isArray(anchors) || anchors.length < 2 || anchors.length > MAX_ANCHORS) throw new Error('A curve needs 2–48 anchors');
    return anchors.map(p => {
        if (!between(p?.x, 0, a.sizeX) || !between(p?.y, 0, a.sizeY)) throw new Error('Curve anchor outside the area');
        const out = { x: p.x, y: p.y };
        for (const key of ['incoming', 'outgoing']) {
            const h = p[key];
            if (h == null) continue;
            if (!between(h.x, -a.sizeX, a.sizeX) || !between(h.y, -a.sizeY, a.sizeY)) throw new Error('Curve handle outside its range');
            out[key] = { x: h.x, y: h.y };
        }
        return out;
    });
}

// One compact shared brush command produces one global undo step. All work and
// validation finish before touching the host's palette, material grid or records.
export function prepareCurve(a, c, textureIndex) {
    const { id, base, version, action } = c.curve;
    const deleting = action === 'delete',
        repainting = action === 'repaint';
    if (action !== undefined && !deleting && !repainting) throw new Error('Invalid curve action');
    if (!identifier(id) || !identifier(version) || version === base) throw new Error('Invalid curve identity');
    const matches = a.paintCurves.filter(s => s.id === id);
    if (matches.length > 1) throw new Error('Ambiguous saved curve identity');
    const old = matches[0];
    if ((old?.version ?? null) !== base || ((deleting || repainting) && (!old || !identifier(base))))
        throw new Error('This curve changed. Reopen it to edit the current version.');
    if (!old && a.paintCurves.length >= 128) throw new Error('This area already has 128 editable curves');
    const anchors = deleting || repainting ? [] : validateAnchors(a, c.curve.anchors);
    if (
        !deleting &&
        !repainting &&
        old &&
        old.texture === c.texture &&
        old.radius === c.radius &&
        old.strength === c.strength &&
        JSON.stringify(old.anchors) === JSON.stringify(anchors)
    )
        return Object.assign(() => {}, { noop: true });
    const covered = new Set();
    if (!deleting && !repainting) {
        const core = paintRadius(c.radius, c.strength);
        const points = sampleCurve(anchors, Math.min(2.5, core), a);
        if (points.length * ((2 * core) / SPACING + 3) ** 2 > 4000000)
            throw new Error('Curve too large. Use a shorter or narrower section.');
        for (const p of points) visitPaintSamples(a, p.x, p.y, core, k => covered.add(k));
        if (covered.size > 100000) throw new Error('Curve covers too much ground. Use a shorter section.');
    }
    if (old && !Array.isArray(old.runs)) throw new Error('Invalid saved curve footprint');
    const affected = new Set(covered),
        previous = new Map(),
        oldIndex = a.palette.indexOf(old?.texture);
    let end = 0,
        length = 0;
    for (const [start, count, under, owned = oldIndex] of old?.runs ?? []) {
        length += count;
        if (
            !Number.isInteger(start) ||
            !Number.isInteger(count) ||
            !Number.isInteger(under) ||
            under < -1 ||
            under >= a.palette.length ||
            !Number.isInteger(owned) ||
            owned < 0 ||
            owned >= a.palette.length ||
            start < end ||
            count < 1 ||
            start + count > a.materials.length ||
            length > 100000
        )
            throw new Error('Invalid saved curve footprint');
        end = start + count;
        for (let k = start; k < start + count; k++) {
            affected.add(k);
            previous.set(k, { under, owned });
        }
    }
    // Curve layers retain independent ownership at crossings. Ordinary brushes
    // still relinquish every touched curve via protectPaintCurves(). The latest
    // curve is on top; restoring an older footprint reveals a still-present road
    // or its clean underlay, never a captured baked road from a departed branch.
    const layers = new Map(),
        above = new Map();
    let afterSelected = false;
    for (const curve of a.paintCurves) {
        if (curve.id === id) {
            afterSelected = true;
            continue;
        }
        if (!Array.isArray(curve.runs)) throw new Error('Invalid saved curve footprint');
        let last = 0,
            total = 0;
        for (const [start, count, under, owned = a.palette.indexOf(curve.texture)] of curve.runs) {
            total += count;
            if (
                !Number.isInteger(start) ||
                !Number.isInteger(count) ||
                start < last ||
                count < 1 ||
                start + count > a.materials.length ||
                total > 100000 ||
                !Number.isInteger(under) ||
                under < -1 ||
                under >= a.palette.length ||
                !Number.isInteger(owned) ||
                owned < 0 ||
                owned >= a.palette.length
            )
                throw new Error('Invalid saved curve footprint');
            last = start + count;
            if (under < 0) continue;
            for (let k = start; k < last; k++) {
                if (!affected.has(k)) continue;
                layers.set(k, { under, owned });
                if (repainting && afterSelected) above.set(k, owned);
            }
        }
    }
    if (repainting) {
        // The saved runs are the exact footprint, including adopted roads with
        // mixed materials and manual-paint holes. Do not sample a new footprint
        // or promote this curve above its crossing roads.
        if (!previous.size) throw new Error('This road has no saved paint footprint');
        const runs = [],
            materials = [];
        for (const [k, { under, owned }] of previous) {
            const current = a.materials[k],
                other = layers.get(k);
            if (!Number.isInteger(current) || current < 0 || current >= a.palette.length) throw new Error('Invalid current road material');
            // Preserve a clean underlay that is still owned. A relinquished
            // sample takes its current manual paint as the new underlay, unless
            // it is already covered by a surviving curve (use its clean ground).
            const clean =
                under >= 0 && (current === owned || current === other?.owned) ? under : current === other?.owned ? other.under : current;
            const tail = runs.at(-1);
            if (tail && tail[0] + tail[1] === k && tail[2] === clean && tail[3] === owned) tail[1]++;
            else runs.push([k, 1, clean, owned]);
            materials.push([k, above.get(k) ?? owned]);
        }
        return () => {
            for (const [k, owned] of materials) a.materials[k] = owned;
            a.paintCurves = a.paintCurves.map(curve => (curve === old ? { ...old, version, runs } : curve));
        };
    }
    for (const [k, { under, owned }] of previous)
        previous.set(k, a.materials[k] === owned || a.materials[k] === layers.get(k)?.owned ? under : -1);
    const runs = [],
        writable = new Set();
    for (const k of Array.from(covered).sort((x, y) => x - y)) {
        const other = layers.get(k);
        const under = previous.get(k) ?? (other?.owned === a.materials[k] ? other.under : a.materials[k]);
        const tail = runs.at(-1);
        if (tail && k === tail[0] + tail[1] && tail[2] === under) tail[1]++;
        else runs.push([k, 1, under]);
        if (under >= 0) writable.add(k);
    }
    return () => {
        // Deletion is a move to an empty footprint, with no new palette entry.
        const index = deleting ? null : textureIndex();
        for (const [k, under] of previous) if (!covered.has(k) && under >= 0) a.materials[k] = layers.get(k)?.owned ?? under;
        if (deleting) {
            a.paintCurves = a.paintCurves.filter(s => s.id !== id);
            return;
        }
        for (const k of writable) a.materials[k] = index;
        const updated = {
            id,
            version,
            ...(old?.name ? { name: old.name } : {}),
            anchors,
            radius: c.radius,
            strength: c.strength,
            texture: c.texture,
            runs,
        };
        a.paintCurves = [...a.paintCurves.filter(s => s.id !== id), updated];
    };
}
