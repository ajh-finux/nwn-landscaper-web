// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { ownedPalisade, preparePalisade } from './palisade.js';
import { CEDAR_BLUEPRINTS, cedarSavedStockLines, legacyCedarStockOutline } from './cedar-rail-fence.js';
import { layerFor } from './authoring-layers.js';

const finite = (value, lo, hi, name) => {
    if (!Number.isFinite(value) || value < lo || value > hi) throw new Error(`Invalid group move ${name}`);
    return value;
};

// Saved stock, not a guide. Translate every rail and post by one common
// world displacement so socket spacing and rail pitch do not change.
export function legacyCedarTranslation(area, record, dx, dy) {
    const { members } = ownedPalisade(area, record);
    finite(dx, -area.sizeX, area.sizeX, 'east delta');
    finite(dy, -area.sizeY, area.sizeY, 'north delta');
    const stock = cedarSavedStockLines(area, record);
    if (stock.length !== members.length) throw new Error('The saved Cedar stock is incomplete.');
    const rise = (x, y) => {
        finite(x + dx, 0, area.sizeX, 'destination east');
        finite(y + dy, 0, area.sizeY, 'destination north');
        return finite(area.floorAt(x + dx, y + dy) - area.floorAt(x, y), -1e4, 1e4, 'floor change');
    };
    const reference = rise(members[0].x, members[0].y);
    // Match the native Cedar placeable offset contract. Select one uniform Z
    // shift valid for every stock member, rather than lifting individual posts.
    const offsets = members.map(m=>({ground:rise(m.x,m.y), offset:m.zOffset??0,
        min:-.30,max:m.blueprint===CEDAR_BLUEPRINTS.post?0:1.0414}));
    const lo=Math.max(...offsets.map(o=>o.ground+o.min-o.offset));
    const hi=Math.min(...offsets.map(o=>o.ground+o.max-o.offset));
    if(lo>hi+1e-10)throw new Error('No common Cedar height fits the destination ground and native stock.');
    const dz=Math.max(lo,Math.min(hi,reference));
    // Check along spans, not only the piece origins. The existing run can
    // move to matching ground but copying a rigid run onto a new grade
    // must not pull apart its sockets or bury/suspend individual posts.
    for (const {points:[a,b]} of stock) {
        for (let i=0; i<=4; i++) {
            const t=i/4, x=a.x+(b.x-a.x)*t, y=a.y+(b.y-a.y)*t;
            if (Math.abs(rise(x,y)-dz)>0.02)
                throw new Error('The destination changes the ground slope along this fence. Move to matching ground, or preview a replacement guide.');
        }
    }
    const anchors = record.anchors.map(a => ({...a, x:a.x+dx, y:a.y+dy}));
    const moved = members.map((m,i) => {
        const o=offsets[i], correction=dz-o.ground;
        return {...m,x:m.x+dx,y:m.y+dy,
            ...(Math.abs(correction)>1e-10 ? {zOffset:Math.max(o.min,Math.min(o.max,o.offset+correction))} : {}),
            ...(Number.isFinite(m.z)?{z:m.z+dz}:{})};
    });
    return {anchors,members:moved,stock,dz};
}

// Resolve and prepare every selected transform before the document takes its
// single undo snapshot. Membership is explicit; links and nearby doors are not
// inferred. Native originals keep their movement overrides and export identity.
export function prepareGroupMove(doc, command, rotation = null) {
    const a = doc.area,
        { members, dx, dy } = command;
    if (!Array.isArray(members) || members.length < 1 || members.length > 1024) throw new Error('Group move needs 1–1024 members');
    if (['identity', 'x', 'y', 'bearing'].some(key => Object.hasOwn(command, key))) throw new Error('Group move accepts one XY delta');
    finite(dx, -a.sizeX, a.sizeX, 'east delta');
    finite(dy, -a.sizeY, a.sizeY, 'north delta');
    // Exact cardinal rotations avoid tiny off-map coordinates at boundaries.
    // A full turn is the same transform as zero, with no pose drift or undo.
    const angle = (rotation?.angle ?? 0) % (Math.PI * 2),
        pivot = rotation?.pivot;
    const quarter = angle / (Math.PI / 2),
        cardinal = Number.isInteger(quarter) ? ((quarter % 4) + 4) % 4 : -1,
        cos = cardinal < 0 ? Math.cos(angle) : [1, 0, -1, 0][cardinal],
        sin = cardinal < 0 ? Math.sin(angle) : [0, 1, 0, -1][cardinal];
    const rotate = (x, y) =>
        angle === 0
            ? [x + dx, y + dy]
            : [pivot.x + cos * (x - pivot.x) - sin * (y - pivot.y) + dx, pivot.y + sin * (x - pivot.x) + cos * (y - pivot.y) + dy];
    const objects = new Map(),
        seen = new Set();
    for (const object of doc.objects()) {
        if (objects.has(object.identity)) throw new Error('Ambiguous stable identity in this area');
        objects.set(object.identity, object);
    }
    const transforms = Array.from(members, member => {
        const identity = member?.identity,
            expected = member?.expected;
        if (typeof identity !== 'string' || !/^(?:(?:object|thing):(?:0|[1-9]\d*)|original:.+)$/.test(identity))
            throw new Error('Group move requires stable identities');
        if (seen.has(identity)) throw new Error('Duplicate group move member');
        seen.add(identity);
        const object = objects.get(identity);
        if (!object) throw new Error('Group move member no longer exists');
        if (!expected || typeof expected !== 'object' || Array.isArray(expected)) throw new Error('Group move needs expected poses');
        finite(expected.x, 0, a.sizeX, 'expected east');
        finite(expected.y, 0, a.sizeY, 'expected north');
        if (object.x !== expected.x || object.y !== expected.y) throw new Error('Group selection changed; select it again');
        for (const key of ['bearing', 'z']) {
            if (!Object.hasOwn(expected, key)) continue;
            if (!Number.isFinite(expected[key])) throw new Error(`Invalid expected ${key}`);
            const actual = key === 'bearing' ? (object.bearing ?? 0) : object.z;
            if (actual !== expected[key]) throw new Error('Group selection changed; select it again');
        }
        // An explicit offset participates in the stale-pose guard even
        // when an old caller omitted it from its expected pose.
        if (Number.isFinite(object.zOffset) ? expected.zOffset !== object.zOffset : Object.hasOwn(expected, 'zOffset'))
            throw new Error('Group selection changed; select it again');
        const [nx, ny] = rotate(object.x, object.y),
            x = finite(nx, 0, a.sizeX, 'destination east'),
            y = finite(ny, 0, a.sizeY, 'destination north');
        const oldBearing = object.bearing ?? 0;
        const bearing = angle === 0 ? oldBearing : Math.atan2(Math.sin(oldBearing + angle), Math.cos(oldBearing + angle));
        if (!Number.isFinite(bearing)) throw new Error('Invalid selected bearing');
        let outline;
        if (object.outline) {
            if (!Array.isArray(object.outline)) throw new Error('Invalid selected outline');
            outline = Array.from(object.outline, point => {
                if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))
                    throw new Error('Invalid selected outline');
                const next = rotate(point[0], point[1]);
                if (!next.every(Number.isFinite)) throw new Error('Invalid moved outline');
                return next;
            });
        }
        if (identity.startsWith('original:')) {
            const old = a.originals.moved[object.key] ?? {};
            return () => {
                a.originals.moved[object.key] = { ...old, x, y, bearing, ...(outline ? { outline } : {}) };
            };
        }
        const list = identity.startsWith('object:') ? a.objects : a.things,
            target = list.find(o => o.id === object.id);
        if (!target) throw new Error('Group move member no longer exists');
        let z = target.z;
        if (Number.isFinite(z)) {
            z += a.heightAt(x, y) - a.heightAt(target.x, target.y);
            if (!Number.isFinite(z)) throw new Error('Invalid destination elevation');
        }
        return () => {
            Object.assign(target, { x, y, bearing, ...(outline ? { outline } : {}), ...(Number.isFinite(z) ? { z } : {}) });
        };
    });
    const fences = (a.paintCurves ?? []).filter(
        c => c.generation?.kind === 'palisade' && c.generation.members.some(t => seen.has('thing:' + t.id)),
    );
    const noop = dx === 0 && dy === 0 && angle === 0;
    if (fences.length && !noop) {
        // A persistent fence is one coupled edit: moving just its Things
        // would make the next spline regeneration jump to the old location.
        if (
            fences.length !== 1 ||
            fences[0].generation.members.length !== members.length ||
            !fences[0].generation.members.every(t => seen.has('thing:' + t.id))
        )
            throw new Error('Move a palisade as one complete saved group or through its spline.');
        const old = fences[0];
        const layer = layerFor(a.authoringLayers, 'paintCurves', old.id, undefined, 'palisades');
        if (!layer?.visible || layer.locked) throw new Error('Palisade layer is hidden or locked');
        if (old.generation.heights) {
            const base = a.authoringLayers.layers.find(l => l.id === 'base');
            if (!base?.visible || base.locked) throw new Error('Base terrain layer is hidden or locked');
        }
        if (legacyCedarStockOutline(old)) {
            if (angle) throw new Error('This placement-only Cedar fence can be moved, not rotated.');
            if (command.baseCurveVersion !== undefined && command.baseCurveVersion !== old.version)
                throw new Error('The fence changed during the drag. Select it again.');
            const move = legacyCedarTranslation(a, old, dx, dy);
            const after = {...old, anchors:move.anchors, version:crypto.randomUUID(),
                generation:{...old.generation,members:structuredClone(move.members)}};
            const byId = new Map(move.members.map(m => [m.id,m]));
            return {identities:members.map(m=>m.identity),noop:false,apply() {
                a.things = a.things.map(t => byId.get(t.id) ?? t);
                a.paintCurves = a.paintCurves.map(c => c === old ? after : c);
            }};
        }
        if (command.baseCurveVersion !== undefined) throw new Error('The legacy fence changed during the drag. Select it again.');
        const anchors = old.anchors.map(p => {
            const [x, y] = rotate(p.x, p.y);
            const next = { ...p, x, y };
            for (const key of ['incoming', 'outgoing'])
                if (p[key]) next[key] = { x: cos * p[key].x - sin * p[key].y, y: sin * p[key].x + cos * p[key].y };
            return next;
        });
        const plan = preparePalisade(a, old, { ...old, anchors, version: crypto.randomUUID() }, doc.originals, doc.leanOptions);
        // A rigid transform must not change the stake count, sequence or
        // relative placement. Discrete spline stations can differ slightly
        // after resampling; reject a non-rigid result instead of moving it.
        if (
            plan.members.length !== old.generation.members.length ||
            plan.members.some((t, i) => {
                const was = old.generation.members[i],
                    [x, y] = rotate(was.x, was.y);
                const delta = t.bearing - was.bearing - angle;
                return (
                    t.id !== was.id ||
                    t.kind !== was.kind ||
                    t.blueprint !== was.blueprint ||
                    t.zOffset !== was.zOffset ||
                    JSON.stringify(t.vars ?? []) !== JSON.stringify(was.vars ?? []) ||
                    Math.hypot(t.x - x, t.y - y) > 0.002 ||
                    Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) > 0.02
                );
            })
        )
            throw new Error('Rigid palisade fit changed; move its spline and inspect the preview.');
        return {
            identities: members.map(member => member.identity),
            noop: false,
            apply() {
                plan.apply();
                a.paintCurves = a.paintCurves.map(c => (c === old ? plan.record : c));
            },
        };
    }
    return {
        identities: members.map(member => member.identity),
        noop,
        apply() {
            for (const transform of transforms) transform();
        },
    };
}
