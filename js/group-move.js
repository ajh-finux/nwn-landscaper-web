// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

const finite = (value, lo, hi, name) => {
    if (!Number.isFinite(value) || value < lo || value > hi) throw new Error(`Invalid group move ${name}`);
    return value;
};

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
    return {
        identities: members.map(member => member.identity),
        noop: dx === 0 && dy === 0 && angle === 0,
        apply() {
            for (const transform of transforms) transform();
        },
    };
}
