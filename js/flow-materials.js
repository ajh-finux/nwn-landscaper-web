// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// An opt-in directional flow preview. Coordinates, width and depth are in metres,
// grade is rise/run, and speed/rate are preview m/s and m³/s, not native effects.
// These presets are art direction, not claims about real fluid properties.
import * as dm from './dmath.js';
export const FLOW_MATERIALS = Object.freeze({
    water: Object.freeze({ minGrade: 0.001, speedScale: 10, maxSpeed: 6,
        rapidsGrade: 0.045, rapidsSpeed: 2, rapidsMaxDepth: 0.8 }),
    mud: Object.freeze({ minGrade: 0.035, speedScale: 2, maxSpeed: 1.4 }),
    lava: Object.freeze({ minGrade: 0.025, speedScale: 3, maxSpeed: 2.4 }),
});

const MAX_ELEMENTS = 16384, MAX_ABS_COORD = 1e7, EPS = 1e-9;
const compareIds = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const inRange = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128;

function materialProfile(material, overrides) {
    if (!Object.hasOwn(FLOW_MATERIALS, material)) throw new RangeError('Unknown flow material.');
    const defaults = FLOW_MATERIALS[material];
    if (overrides !== undefined && (!overrides || typeof overrides !== 'object' || Array.isArray(overrides) ||
        Object.keys(overrides).some(key => !Object.hasOwn(defaults, key)))) {
        throw new TypeError('Invalid material flow settings.');
    }
    const profile = { ...defaults, ...overrides };
    if (!inRange(profile.minGrade, 0, 4) || !inRange(profile.speedScale, 0.01, 50) ||
        !inRange(profile.maxSpeed, 0.01, 30) || (material === 'water' &&
            (!inRange(profile.rapidsGrade, 0, 4) || !inRange(profile.rapidsSpeed, 0.01, 30) ||
                !inRange(profile.rapidsMaxDepth, 0.01, 20)))) {
        throw new RangeError('Material flow settings are outside preview bounds.');
    }
    return profile;
}

function checkInput(plan) {
    if (!plan || typeof plan !== 'object') throw new TypeError('Invalid flow plan.');
    const { nodes, reaches, sources } = plan;
    if (![nodes, reaches, sources].every(Array.isArray) || !nodes.length || !reaches.length || !sources.length ||
        nodes.length + reaches.length + sources.length > MAX_ELEMENTS) {
        throw new RangeError('Flow preview requires a bounded network with a source.');
    }
}

function makeReach(edge, nodesById, profile) {
    if (!validId(edge?.id) || !nodesById.has(edge.from) || !nodesById.has(edge.to)) {
        throw new TypeError('Flow reach requires two existing nodes.');
    }
    const { id, from, to, width = 1, depth = 1 } = edge;
    if (!inRange(width, 0.01, 200) || !inRange(depth, 0.01, 20)) {
        throw new RangeError('Flow width or depth is outside preview bounds.');
    }
    const a = nodesById.get(from), b = nodesById.get(to);
    const length = dm.hypot(b.x - a.x, b.y - a.y);
    if (!(length > 1e-6)) throw new RangeError('Flow reach needs horizontal run.');
    const drop = a.z - b.z, grade = drop / length;
    const excessGrade = grade - profile.minGrade;
    const limit = drop < 0 ? 'uphill' : drop <= EPS || excessGrade <= EPS ? 'below-minimum' : null;
    const speed = limit ? 0 : Math.min(profile.maxSpeed, profile.speedScale * Math.sqrt(excessGrade));
    return { id, from, to, width, depth, length, grade, speed, capacity: speed * width * depth,
        travelSeconds: speed ? dm.hypot(length, drop) / speed : null, limit, rate: 0, state: 'dry' };
}

/**
 * Build ordered, source-fed reaches. Adjacent pieces share a node ID; callers
 * sample the authored channel in one world coordinate space and explicitly
 * connect the samples. All inputs are immutable. A null/undefined plan is
 * legacy water: callers should leave its existing rendering and export alone.
 *
 * Where capacity is insufficient, the untransported discharge becomes a
 * pool marker (no time-varying volume, lateral spread, or spill simulation).
 * A terminal node with sinkhole "basin" pools, one with "drain" captures all
 * supplied discharge and any ordinary leaf is an outlet. Mixing materials and
 * generating tiles/collision/native water are outside this model.
 */
export function planMaterialFlow(plan) {
    if (plan == null) return null;
    checkInput(plan);
    const { material, nodes, reaches, sources } = plan;
    const profile = materialProfile(material, plan.profile);
    const nodesById = new Map();
    for (const node of nodes) {
        if (!validId(node?.id) || nodesById.has(node.id) ||
            (node.sinkhole !== undefined && !['basin', 'drain'].includes(node.sinkhole)) ||
            ![node.x, node.y, node.z].every(v => inRange(v, -MAX_ABS_COORD, MAX_ABS_COORD))) {
            throw new TypeError('Invalid or duplicate flow node.');
        }
        nodesById.set(node.id, { ...node, incoming: 0, edges: [], rate: 0 });
    }
    const edges = [], edgeIds = new Set();
    for (const edge of reaches) {
        const piece = makeReach(edge, nodesById, profile);
        if (edgeIds.has(piece.id)) throw new TypeError('Duplicate flow reach.');
        edgeIds.add(piece.id);
        edges.push(piece);
        nodesById.get(piece.from).edges.push(piece);
        nodesById.get(piece.to).incoming++;
    }
    const ordered = [...nodesById.values()].sort(compareIds), sourced = new Set();
    for (const source of sources) {
        const node = nodesById.get(source?.node);
        if (!node || sourced.has(node.id) || !inRange(source.rate, 0.001, 10000)) {
            throw new TypeError('Invalid or duplicate flow source.');
        }
        sourced.add(node.id);
        node.rate = source.rate;
    }
    for (const node of ordered) {
        if (node.sinkhole && node.edges.length) throw new RangeError('A sinkhole must end its flow path.');
        node.edges.sort(compareIds);
    }

    const sinks = [], queue = ordered.filter(node => node.incoming === 0);
    for (let i = 0; i < queue.length; i++) {
        const node = queue[i];
        const capacity = node.edges.reduce((sum, edge) => sum + edge.capacity, 0);
        const fraction = capacity ? Math.min(1, node.rate / capacity) : 0;
        const retained = Math.max(0, node.rate - Math.min(capacity, node.rate));
        if (retained > 0) sinks.push({ id: node.id, x: node.x, y: node.y, z: node.z,
            rate: retained, state: node.sinkhole === 'drain' ? 'captured' : node.edges.length || node.sinkhole === 'basin' ? 'pool' : 'outlet',
            ...(node.sinkhole ? { sinkhole: node.sinkhole } : {}) });
        for (const edge of node.edges) {
            edge.rate = fraction * edge.capacity;
            if (node.rate) {
                edge.state = edge.limit ?? (material === 'water' &&
                    edge.grade >= profile.rapidsGrade && edge.speed >= profile.rapidsSpeed &&
                    edge.depth <= profile.rapidsMaxDepth ? 'rapids' : 'flowing');
            }
            const next = nodesById.get(edge.to);
            next.rate += edge.rate;
            if (--next.incoming === 0) queue.push(next);
        }
    }
    if (queue.length !== ordered.length) throw new RangeError('Flow preview requires a network without directed cycles.');
    return { material, profile, reaches: edges.sort(compareIds), sinks: sinks.sort(compareIds) };
}
