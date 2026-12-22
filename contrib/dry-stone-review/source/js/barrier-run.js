// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Saved fitted runs belong to their existing native Thing group. Imported or
// manually assembled groups never acquire a guessed generating path.
const number = x => Number.isFinite(x);
const point = p => p && number(p.x) && number(p.y) ? { x: p.x, y: p.y } : null;
const ref = value => typeof value === 'string' && /^[a-z0-9_]{1,16}$/i.test(value);
const basename = value => typeof value === 'string' && /^[a-z0-9-]{1,24}$/.test(value);
const own = keys => new Set(keys);

const FIELDS = ['start', 'corner', 'end', 'style', 'span', 'shape', 'catwalk', 'exposed', 'cedarGateBay', 'turn', 'wood', 'stone', 'berm'];
const POSE = own(['id', 'kind', 'blueprint', 'x', 'y', 'bearing', 'zOffset']);
const WOOD = own(['top', 'gap', 'spacing', 'seed', 'gate']);
const STONE = own(['mode', 'gap', 'count', 'spacingVariance', 'seed']);
const BERM = own(['mode','height','width','crest','bias','shift']);
const setting = v => number(v) || typeof v === 'boolean' || basename(v);

function readSettings(value, keys) {
    if (value == null) return undefined;
    if (typeof value !== 'object' || Array.isArray(value)) return null;
    const entries = Object.entries(value);
    if (entries.some(([k, v]) => !keys.has(k) || !setting(v))) return null;
    return Object.fromEntries(entries);
}

export const barrierPose = t => [t.id, t.kind, t.blueprint, t.x, t.y, t.bearing ?? 0, t.zOffset ?? 0];
export const extraBarrierProperties = native => Object.keys(native).some(k => !POSE.has(k));

export function barrierSpec(command) {
    const data = Object.fromEntries(FIELDS.filter(f => command[f] !== undefined).map(f => [f, command[f]]));
    if (!point(data.start) || !point(data.end) || !basename(data.style) || !number(data.span)) return null;
    if (data.corner !== undefined && !point(data.corner)) return null;
    if (data.shape !== undefined && !basename(data.shape)) return null;
    if (data.exposed !== undefined && !basename(data.exposed)) return null;
    if (data.catwalk !== undefined && typeof data.catwalk !== 'boolean') return null;
    if (data.cedarGateBay != null && !Number.isInteger(data.cedarGateBay)) return null;
    if (data.turn !== undefined && (data.shape !== 'open-polyline' || ![45, 60, 72, 90, 120].includes(data.turn))) return null;
    for (const [k, set] of [['wood', WOOD], ['stone', STONE], ['berm', BERM]]) {
        const typed = readSettings(data[k], set);
        if (typed === null) return null;
        if (typed !== undefined) data[k] = typed;
    }
    data.start = point(data.start);
    data.end = point(data.end);
    if (data.corner) data.corner = point(data.corner);
    return data;
}

export function readBarrierRun(raw) {
    const spec = raw?.version === 1 && raw.spec && barrierSpec(raw.spec);
    const poses = raw?.poses;
    if (!spec || !Array.isArray(poses) || poses.length < 2 || poses.length > 1024) return null;
    const valid = p => Array.isArray(p) && p.length === 7 && Number.isSafeInteger(p[0]) && p[0] > 0 &&
        (p[1] === 'placeable' || p[1] === 'door') && ref(p[2]) && p.slice(3).every(number);
    if (!poses.every(valid) || new Set(poses.map(p => p[0])).size !== poses.length) return null;
    const ground = raw.ground;
    if (ground !== undefined && (!Array.isArray(ground) || ground.length > 16384 ||
        ground.some(v=>!Array.isArray(v) || v.length !== 7 || !v.every(number) || !Number.isSafeInteger(v[0]) || v[0] < 0 ||
            v.slice(3).some((x,i)=>!Number.isInteger(x) || x < 0 || x > (i < 2 ? 255 : 65535))) ||
        new Set(ground.map(p=>p[0])).size !== ground.length)) return null;
    return { version: 1, spec, poses: poses.map(p => [...p]), ...(ground?.length && {ground: ground.map(p=>[...p])}) };
}

export function editableBarrierMembers(area, group) {
    if (!group?.barrier) throw new Error('This group has no saved Barrier layout.');
    const { poses } = group.barrier;
    const members = group.members;
    if (members.length !== poses.length || poses.some((p, i) => members[i] !== `thing:${p[0]}`))
        throw new Error('This group changed outside Draw; its original layout cannot replace the edited members.');
    const byId = new Map(area.things.map(t => [t.id, t]));
    const things = poses.map(p => byId.get(p[0]));
    if (things.some((t, i) => !t || barrierPose(t).some((v, j) => v !== poses[i][j])))
        throw new Error('A Barrier piece was moved or replaced outside Draw. Its changes are preserved.');
    return things;
}
