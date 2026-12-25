// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as dm from './dmath.js';
import { curvePoint, filledOutline, sampleCurve, validateAnchors } from './paint-curve.js';
import { lintelLengthVars, lintelPitchVars, stoneAgeVars, stoneScale, stoneScaleSettings, stoneScaleVars } from './stone-age-pose.js';

export const MONOLITH_UPRIGHTS = [
    [16920, 'fx_mnb01', 'Cut bluestone · 0.94 m', 0.94, 0.66, 3.25],
    [16921, 'fx_mnb02', 'Cut bluestone · 1.23 m', 1.23, 0.88, 3.9],
    [16922, 'fx_mnb03', 'Cut bluestone · 1.60 m', 1.60, 1.10, 4.65],
    [16923, 'fx_mno01', 'Menhir · 1.04 m', 1.04, 0.80, 3.10],
    [16924, 'fx_mno02', 'Menhir · 1.42 m', 1.42, 1.06, 3.82],
    [16925, 'fx_mno03', 'Menhir · 1.78 m', 1.78, 1.28, 4.45],
    [16926, 'fx_mns01', 'Flat-top bluestone · 1.23 m', 1.23, 0.88, 3.90],
].map(([row, ref, label, length, width, height]) => Object.freeze({ row, ref, label, length, width, height }));
export const MENHIR_UPRIGHTS = MONOLITH_UPRIGHTS.filter(stone => stone.ref.startsWith('fx_mno'));
export const MONOLITH_ASSETS = [
    ...MONOLITH_UPRIGHTS,
    ...[
        ['fx_mnl01', 2.05, 0.67, 0.435],
        ['fx_mnl02', 2.65, 0.82, 0.521],
        ['fx_mnl03', 3.25, 0.96, 0.623],
    ].map(([ref, length, width, height], i) => ({ row: 16927 + i, ref, length, width, height })),
];

// Layouts are scaled for play with the installed R03 stones.
const TAU = 2 * Math.PI;
// The R03 walk-through pair uses the longest lintel and 2.43 m support centres.
const STONEHENGE_SPAN = 2.43;
const SARSEN_COUNT = 30;
const INNER_TRILITHONS = 5;
const STONEHENGE_BASE_STONES = SARSEN_COUNT + INNER_TRILITHONS * 2 + 1;
// Square-ended stock lintels need clearance at the shared posts of a circle.
const OUTER_JOINT_ANGLE = Math.PI / SARSEN_COUNT;
const SEAT_HEIGHT = 3.90;
// R03's bearing rectangle extends 0.27 m along X on either side of its local centre.
const SEAT_CENTRE_X = 0.0430837;
const SEAT_HALF_LENGTH = 0.27;
const natural = 'fx_mno01';
const buried = [1.0, 1.04, 1.16, 1.0, 1.13, 1.23, 1.04];
const FALL_DIRECTIONS = [0, 1, -1, 2, -2, 3, -3, 4].map(i => i * Math.PI / 4);
const clampUnit = value => Math.max(0, Math.min(1, value));

function weatherStones(area, stones, age, random, claimed = []) {
    if (!age) return stones;
    const order = stones.map((_, i) => i).sort((a, b) => random(a, 9) - random(b, 9));
    const weather = (p, index) => {
        const fate = random(index, 1);
        if (p.landmark || fate >= 0.57) return p;
        const falls = fate < 0.29;
        const settledBy = falls ? 65 + random(index, 8) * 35 : 100;
        const onset = 3 + random(index, 5) * (settledBy - 18);
        const directionSeed = random(index, 6) * TAU;
        const extent = falls ? 90 : 8 + random(index, 7) * 25;
        // Reserve the full potential fall area so increasing Age keeps the same
        // stone identities and directions. A cramped stone can still lean.
        const half = Math.min(p.spec.length, p.spec.width) / 2;
        const fits = (direction, end) => {
            const reach = dm.sin(end * Math.PI / 180);
            const start = -p.buried * reach, finish = p.spec.height * reach;
            const steps = Math.ceil((finish - start) / 0.2);
            const samples = Array.from({ length: steps + 1 }, (_, i) => {
                const distance = start + (i / steps) * (finish - start);
                return { x: p.x + dm.cos(direction) * distance, y: p.y + dm.sin(direction) * distance };
            });
            const grounded = samples.every(q => {
                if (q.x < half || q.y < half || q.x + half > area.sizeX || q.y + half > area.sizeY) return false;
                const { i, j } = area.sampleAt(q.x, q.y);
                return !area.isChasm(i, j) && (end < 80 || Math.abs(area.floorAt(q.x, q.y) - p.z) <= 0.35);
            });
            if (!grounded || samples.some(q => stones.some(s => s !== p && dm.hypot(s.x - q.x, s.y - q.y) < s.reach + half) ||
                claimed.some(s => dm.hypot(s.x - q.x, s.y - q.y) < s.half + half))) return null;
            return samples.map(q => ({ ...q, half }));
        };
        for (const end of [extent, 11]) {
            for (const offset of FALL_DIRECTIONS) {
                const direction = directionSeed + offset;
                const samples = fits(direction, end);
                if (!samples) continue;
                claimed.push(...samples);
                const progress = clampUnit((age - onset) / (settledBy - onset));
                const tilted = end * dm.pow(progress, 1.35);
                const angle = Math.round(1000 * tilted);
                const lift = Math.round(500 * p.spec.width * clampUnit((tilted - 45) / 45));
                return angle ? { ...p, bearing: direction - Math.PI / 2, angle, vars: [...p.vars, ...stoneAgeVars(angle, lift)] } : p;
            }
        }
        return p;
    };
    const result = stones.slice();
    for (const index of order) result[index] = weather(stones[index], index);
    return result;
}
function ring(n, radius, { x = 0, y = 0, entrances = [], phase = 0, oval = 1, ref = natural } = {}) {
    return Array.from({ length: n }, (_, i) => {
        if (entrances.includes(i)) return null;
        const a = (i / n) * TAU + phase;
        const r = radius * (1 + 0.025 * dm.sin(3 * a));
        return { x: x + r * dm.sin(a), y: y + oval * r * dm.cos(a), bearing: -a, ref, landmark: entrances.some(g => Math.min((i - g + n) % n, (g - i + n) % n) === 1) };
    }).filter(Boolean);
}
const landmark = (x, y, ref = natural, bearing = 0) => ({ x, y, ref, bearing, landmark: true });

export const STONE_CIRCLE_TEMPLATES = Object.freeze({
    stonehenge: {
        label: 'Stonehenge',
        build: (radius, scale, lintels, full) => [
            ...(full && lintels ? Array.from({ length: SARSEN_COUNT }, (_, i) => {
                const a = i * TAU / SARSEN_COUNT;
                return landmark(0.94 * dm.sin(a), 0.94 * dm.cos(a), 'fx_mns01', -a);
            }) : ring(SARSEN_COUNT, 0.94, { ref: 'fx_mnb02' })),
            ...[0, 1, 2, 3, 4].flatMap(i => {
                const a = Math.PI / 2 + i * Math.PI / 4;
                const x = 0.57 * dm.sin(a), y = 0.57 * dm.cos(a);
                const offset = lintels ? STONEHENGE_SPAN * scale / (2 * radius) : 0.068;
                const dx = offset * dm.cos(a), dy = -offset * dm.sin(a);
                return [
                    { ...landmark(x - dx, y - dy, 'fx_mns01', -a), pair: i },
                    { ...landmark(x + dx, y + dy, 'fx_mns01', -a), pair: i },
                ];
            }),
            landmark(0, -0.08, 'fx_mnl03'),
            ...(full ? [
                ...ring(34, 0.75, { phase: 0.04, ref: 'fx_mnb01' }),
                ...ring(12, 0.30, { oval: 1.24, phase: 0.15, ref: 'fx_mnb01' }),
            ] : []),
        ],
    },
    avebury: {
        label: 'Avebury',
        build: () => [
            ...ring(36, 0.96, { entrances: [0, 9, 18, 27] }),
            ...ring(12, 0.27, { y: 0.43, phase: 0.1 }),
            ...ring(13, 0.30, { y: -0.40 }),
            landmark(0, -0.40, 'fx_mno03'),
            landmark(-0.09, 0.43), landmark(0.09, 0.43), landmark(0, 0.32),
        ],
    },
    calanais: {
        label: 'Calanais',
        build: () => [
            ...ring(13, 0.41, { oval: 0.93, phase: 0.11 }),
            landmark(0, 0, 'fx_mno03'),
            ...[0.50, 0.64, 0.78, 0.94].flatMap(y => [
                landmark(-0.095 - 0.10 * (y - 0.5), y, natural, Math.PI / 2),
                landmark(0.095 + 0.10 * (y - 0.5), y, natural, Math.PI / 2),
            ]),
            ...[0.55, 0.70, 0.85].flatMap(d => [landmark(-d, 0), landmark(d, 0), landmark(0, -d)]),
        ],
    },
    castlerigg: {
        label: 'Castlerigg',
        build: () => [
            ...ring(39, 0.95, { oval: 0.93, entrances: [0], phase: 0.04 }),
            ...[0.09, 0.24, 0.39, 0.54].flatMap(x => [landmark(x, -0.43), landmark(x, -0.14)]),
            landmark(0.09, -0.285, natural, Math.PI / 2), landmark(0.54, -0.285, natural, Math.PI / 2),
        ],
    },
});

export function historicalStoneSettings(raw) {
    if (!Object.hasOwn(STONE_CIRCLE_TEMPLATES, raw.template) ||
        Object.keys(raw).some(k => !['template', 'ref', 'age', 'imperfection', 'seed', 'scale', 'layoutScale', 'linkScale', 'lintels', 'full'].includes(k)))
        throw new Error('Choose a valid stone circle template.');
    const { template, ref, age = 0, imperfection = 0, seed = 0 } = raw;
    if (ref !== undefined && !MONOLITH_UPRIGHTS.some(stone => stone.ref === ref))
        throw new Error('Choose a verified stone type.');
    if (![age, imperfection].every(n => Number.isInteger(n) && n >= 0 && n <= 100) ||
        !Number.isInteger(seed) || seed < 0 || seed > 65535)
        throw new Error('Degradation and Imperfection need 0–100, and Seed needs 0–65535.');
    if (raw.lintels !== undefined && (template !== 'stonehenge' || typeof raw.lintels !== 'boolean'))
        throw new Error('Raised lintels are a Stonehenge option.');
    if (raw.full !== undefined && (template !== 'stonehenge' || typeof raw.full !== 'boolean'))
        throw new Error('The complete stone setting is a Stonehenge option.');
    return { template, age, imperfection, seed, ...stoneScaleSettings(raw), ...(ref ? { ref } : {}),
        ...(raw.lintels ? { lintels: true } : {}), ...(raw.full ? { full: true } : {}) };
}

const stoneRandom = seed => (index, channel) => {
    let n = Math.imul(index + 1, 0x9e3779b9) ^ Math.imul(seed + 1, 0x85ebca6b) ^ Math.imul(channel, 0xc2b2ae35);
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    return ((n ^ (n >>> 15)) >>> 0) / 0x100000000;
};

export function barrierStoneSettings(raw) {
    const { spacingVariance = 0, age = 0, imperfection = 0, seed = 0 } = raw;
    if (!Number.isInteger(spacingVariance) || spacingVariance < 0 || spacingVariance > 12)
        throw new Error('Spacing variance needs 0–12 inches.');
    if (![age, imperfection].every(n => Number.isInteger(n) && n >= 0 && n <= 100) ||
        !Number.isInteger(seed) || seed < 0 || seed > 65535)
        throw new Error('Degradation and Imperfection need 0–100, and Seed needs 0–65535.');
    // Preserve the serialized shape of legacy and explicitly zero courses.
    return { ...(spacingVariance && { spacingVariance }), ...(age && { age }),
        ...(imperfection && { imperfection }), ...(seed && { seed }) };
}

function templatePlan(area, anchors, closed, settings) {
    const { template, ref, age, imperfection, seed, scale = 1, lintels, full } = historicalStoneSettings(settings);
    if (!closed) throw new Error('Historical templates need a closed outline.');
    const outline = filledOutline(area, anchors);
    const xs = outline.map(p => p.x), ys = outline.map(p => p.y);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const radius = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
    const rotation = dm.atan2(anchors[0].x - x, y - anchors[0].y);
    const cos = dm.cos(rotation), sin = dm.sin(rotation);
    const random = stoneRandom(seed);
    const layout = STONE_CIRCLE_TEMPLATES[template];
    const original = layout.build(radius, scale, lintels, full);
    const stones = original.map((p, i) => {
        const variance = p.landmark ? 0 : (imperfection / 100) * 0.025;
        const u = radius * (p.x + (2 * random(i, 2) - 1) * variance);
        const v = radius * (p.y + (2 * random(i, 3) - 1) * variance);
        const px = x + u * cos - v * sin, py = y + u * sin + v * cos;
        const bearing = p.bearing + rotation + (2 * random(i, 4) - 1) * variance * 8;
        // The altar and load-bearing lintel seats use their measured stock.
        const fixed = p.ref === 'fx_mnl03' || (lintels && p.ref === 'fx_mns01');
        const blueprint = fixed ? p.ref : ref ?? p.ref;
        const index = MONOLITH_ASSETS.findIndex(s => s.ref === blueprint);
        const { length, width, height } = MONOLITH_ASSETS[index];
        const spec = { length: length * scale, width: width * scale, height: height * scale };
        return {
            x: px, y: py, z: area.floorAt(px, py), bearing, blueprint, landmark: p.landmark, pair: p.pair,
            spec, buried: (buried[index] ?? 0) * scale, reach: dm.hypot(spec.length, spec.width) / 2,
            vars: stoneScaleVars(scale),
        };
    });
    for (let i = 0; i < stones.length; i++) {
        const p = stones[i];
        if (p.x - p.reach < 0 || p.x + p.reach > area.sizeX || p.y - p.reach < 0 || p.y + p.reach > area.sizeY)
            throw new Error('A template stone crosses the area edge. Move the outline inward.');
        const { i: col, j: row } = area.sampleAt(p.x, p.y);
        if (area.isChasm(col, row) || !Number.isFinite(p.z)) throw new Error('Choose solid ground for every template stone.');
        if (p.blueprint === 'fx_mnl03') {
            const ux = dm.cos(p.bearing), uy = dm.sin(p.bearing);
            for (const dx of [-p.spec.length / 2, p.spec.length / 2])
                for (const dy of [-p.spec.width / 2, p.spec.width / 2]) {
                    const x = p.x + dx * ux - dy * uy, y = p.y + dx * uy + dy * ux;
                    const { i, j } = area.sampleAt(x, y);
                    if (area.isChasm(i, j) || Math.abs(area.floorAt(x, y) - p.z) > 0.25)
                        throw new Error('The central altar needs level, solid ground.');
                }
        }
        for (let j = 0; j < i; j++) {
            const q = stones[j];
            if (dm.hypot(p.x - q.x, p.y - q.y) < p.reach + q.reach)
                throw new Error('Template stones are too close. Enlarge the outline or reduce Imperfection.');
        }
    }
    const innerCaps = lintels ? stonehengeLintels(area, stones, scale) : [];
    const ringCaps = full && lintels ? Array.from({ length: SARSEN_COUNT }, (_, i) =>
        fitLintel(area, stones, scale, stones[i], stones[(i + 1) % SARSEN_COUNT], true)) : [];
    const caps = weatherLintels(area, stones, [...innerCaps, ...ringCaps], age, scale, random, { x, y });
    const lintelFit = caps.map(cap => cap.fit);
    const weathered = weatherStones(area, stones, age, random, caps.filter(cap => cap.footprint).flatMap(cap => cap.footprint));
    const capped = new Set(caps.filter(cap => cap.fit.state === 'raised').flatMap(cap => cap.supports));
    for (const cap of caps) {
        const support = cap.fit.support;
        if (support === undefined || capped.has(stones[support])) continue;
        const stone = weathered[support];
        const extra = Math.round((1500 + random(support, 19) * 2000) * clampUnit((age - cap.onset + 6) / 25));
        if (extra > (stone.angle ?? 0))
            weathered[support] = { ...stone, angle: extra, bearing: cap.bearing - Math.PI / 2,
                vars: [...stones[support].vars, ...stoneAgeVars(extra, 0)] };
    }
    const fallen = weathered.filter(p => p.angle >= 80000).length;
    const leaning = weathered.filter(p => p.angle > 0 && p.angle < 80000).length;
    // Keep previously authored inner lintel IDs when adding the rest of the setting.
    const result = weathered.map(stonePose);
    result.splice(STONEHENGE_BASE_STONES, 0, ...caps.slice(0, innerCaps.length).map(stonePose));
    result.push(...caps.slice(innerCaps.length).map(stonePose));
    return {
        template: layout.label, leaning, fallen, lintels: lintelFit.length, lintelFit,
        altar: template === 'stonehenge',
        stones: result,
    };
}

const stonePose = ({ x, y, z, zOffset, bearing, blueprint, vars }) => ({
    x, y, z, bearing, blueprint, ...(zOffset === undefined ? {} : { zOffset }), ...(vars ? { vars } : {}),
});

function weatherLintels(area, stones, caps, age, scale, random, centre) {
    if (!age || !caps.length) return caps;
    const spec = MONOLITH_ASSETS.find(s => s.ref === 'fx_mnl03');
    const width = spec.width * scale;
    // Same seeded order for each age. The overlapping ranges keep both rings eligible.
    const order = caps.map((cap, index) => ({
        index, onset: 35 + 109 * random(index, 11) - (cap.fit.outer ? 9 : 0),
    })).sort((a, b) => a.onset - b.onset);
    const timing = new Map(order.map(({ index, onset }) => [caps[index], onset]));
    const result = caps.slice();
    const claimed = [];
    const floor = (x, y) => {
        if (x < 0 || y < 0 || x > area.sizeX || y > area.sizeY) return NaN;
        const { i, j } = area.sampleAt(x, y);
        return area.isChasm(i, j) ? NaN : area.floorAt(x, y);
    };
    for (const { index, onset } of order) {
        if (onset > age) break;
        const cap = caps[index];
        // The existing raised placement contains the correct stock length for each bay.
        const length = spec.length * scale * cap.lengthScale;
        const groundPose = (x, y, bearing, tilt, support) => {
            const ux = dm.cos(bearing), uy = dm.sin(bearing);
            const xp = dm.cos(tilt), yp = dm.sin(tilt);
            const z = floor(x, y);
            if (!Number.isFinite(z)) return null;
            const footprint = [];
            let height = -Infinity;
            for (let t = -1; t <= 1.01; t += 0.25) {
                const d = t * length / 2;
                const cx = x + d * xp * ux, cy = y + d * xp * uy;
                const half = width / 2;
                if (claimed.some(q => dm.hypot(q.x - cx, q.y - cy) < q.half + half) ||
                    stones.some(s => s !== support && dm.hypot(s.x - cx, s.y - cy) < s.reach + half))
                    return null;
                footprint.push({ x: cx, y: cy, half });
                for (const f of [-half, 0, half]) {
                    const zAt = floor(cx - f * uy, cy + f * ux);
                    if (!Number.isFinite(zAt)) return null;
                    height = Math.max(height, zAt - d * yp);
                }
            }
            const lowerX = x - length / 2 * xp * ux, lowerY = y - length / 2 * xp * uy;
            const foot = floor(lowerX, lowerY) + length / 2 * yp;
            if (support && height - foot > 0.22 * scale) return null;
            if (height + Math.abs(yp) * length / 2 > cap.z + cap.zOffset) return null;
            const pitch = Math.round(tilt * 180000 / Math.PI);
            return {
                ...cap, x, y, z, zOffset: Number((height - z + 0.015 * scale).toFixed(6)), bearing, onset, footprint,
                vars: [...stoneScaleVars(scale), ...lintelPitchVars(pitch), ...lintelLengthVars(cap.lengthScale)],
                fit: { ...cap.fit, angle: pitch / 1000, state: support ? 'leaning' : 'grounded',
                    ...(support ? { support: stones.indexOf(support) } : {}) },
            };
        };
        const outward = dm.atan2(cap.y - centre.y, cap.x - centre.x);
        const jitter = (random(index, 13) - 0.5) * 0.42;
        let pose = null;
        if (random(index, 12) < 0.48) {
            const preferred = random(index, 15) < 0.5 ? cap.supports : [...cap.supports].reverse();
            for (const support of preferred) {
                if (caps.some(other => other !== cap && other.supports.includes(support) && timing.get(other) > onset)) continue;
                const tilt = (32 + 36 * random(index, 16)) * Math.PI / 180;
                for (const skew of [0, 0.48, -0.48]) {
                    const bearing = outward + Math.PI + jitter + skew;
                    const face = bearing - support.bearing;
                    const distance = Math.min(support.spec.length / (2 * Math.abs(dm.cos(face))),
                        support.spec.width / (2 * Math.abs(dm.sin(face)))) + length * dm.cos(tilt) / 2;
                    pose = groundPose(support.x - dm.cos(bearing) * distance, support.y - dm.sin(bearing) * distance,
                        bearing, tilt, support);
                    if (pose) break;
                }
                if (pose) break;
            }
        }
        if (!pose) {
            const bearingSeed = cap.bearing + (random(index, 14) - 0.5) * 2.2;
            for (const side of [0, 0.65, -0.65, Math.PI]) {
                const direction = outward + side + jitter;
                for (const offset of [1.4, 2.05, 2.8, 0.75]) {
                    const x = cap.x + dm.cos(direction) * offset * scale, y = cap.y + dm.sin(direction) * offset * scale;
                    const along = length * 0.4;
                    const dx = dm.cos(bearingSeed) * along, dy = dm.sin(bearingSeed) * along;
                    const tilt = dm.atan2(floor(x + dx, y + dy) - floor(x - dx, y - dy), 2 * along);
                    if (!Number.isFinite(tilt) || Math.abs(tilt) > 0.26) continue;
                    pose = groundPose(x, y, bearingSeed, tilt, null);
                    if (pose) break;
                }
                if (pose) break;
            }
        }
        if (pose) {
            result[index] = pose;
            claimed.push(...pose.footprint);
        }
    }
    return result;
}

function stonehengeLintels(area, stones, scale) {
    return Array.from({ length: INNER_TRILITHONS }, (_, pair) => {
        const [left, right] = stones.filter(p => p.pair === pair);
        return fitLintel(area, stones, scale, left, right, false);
    });
}

function fitLintel(area, stones, scale, left, right, outer) {
    const spec = MONOLITH_ASSETS.find(s => s.ref === 'fx_mnl03');
    const x = (left.x + right.x) / 2, y = (left.y + right.y) / 2;
    const z = area.floorAt(x, y);
    if (!Number.isFinite(z)) throw new Error('The lintel position has no terrain height.');
    const span = dm.hypot(right.x - left.x, right.y - left.y);
    const slope = (right.z - left.z) / span;
    const pitch = dm.atan(slope);
    const millidegrees = Math.round(pitch * 180000 / Math.PI);
    // Seat the lintel on both bearing rectangles at their lower edge without sinking the
    // underside into their flat tops. Report contact beyond the slab span.
    const contactX = (SEAT_CENTRE_X - Math.sign(slope) * SEAT_HALF_LENGTH) * scale;
    const underside = SEAT_HEIGHT * scale + (left.z + right.z) / 2 - slope * contactX;
    const bearing = outer ? dm.atan2(right.y - left.y, right.x - left.x) : left.bearing;
    const joint = outer ? spec.width * scale * dm.tan(OUTER_JOINT_ANGLE) + 0.01 +
        2 * spec.height * scale * Math.abs(dm.sin(pitch)) : 0;
    const lengthScale = outer ? Math.round(1000 * (span - joint) / (spec.length * scale * dm.cos(pitch))) / 1000 : 1;
    const length = spec.length * scale * lengthScale;
    const halfProjectedSpan = length * dm.cos(pitch) / 2;
    const reach = dm.hypot(length, spec.width * scale) / 2;
    if (x - reach < 0 || y - reach < 0 || x + reach > area.sizeX || y + reach > area.sizeY ||
        stones.some(p => p !== left && p !== right && dm.hypot(p.x - x, p.y - y) < reach + p.reach &&
            p.z + p.spec.height > underside - Math.abs(slope) * halfProjectedSpan))
        throw new Error('A raised lintel is too close to another stone or the area edge. Enlarge the outline.');
    const unsupported = outer
        ? span / 2 - halfProjectedSpan > SEAT_HALF_LENGTH * scale
        : halfProjectedSpan < span / 2 + Math.abs(contactX);
    const halfOpening = (span - left.spec.length) / 2;
    const ux = dm.cos(bearing), uy = dm.sin(bearing);
    let clearance = Infinity, chasm = false;
    for (const along of [-halfOpening, 0, halfOpening]) {
        for (const across of [-spec.width * scale / 2, 0, spec.width * scale / 2]) {
            const px = x + along * ux - across * uy, py = y + along * uy + across * ux;
            const { i, j } = area.sampleAt(px, py);
            chasm ||= area.isChasm(i, j);
            clearance = Math.min(clearance, underside + along * slope - area.floorAt(px, py));
        }
    }
    const zOffset = Number((underside - z).toFixed(6));
    return {
        x, y, z, zOffset, bearing, blueprint: spec.ref,
        vars: [...stoneScaleVars(scale), ...lintelPitchVars(millidegrees), ...lintelLengthVars(lengthScale)],
        supports: [left, right], lengthScale,
        fit: { angle: millidegrees / 1000, unsupported, clearance, chasm, outer, state: 'raised' },
    };
}

export function monolithCirclePlan(area, { anchors, closed = true, ...settings }) {
    if (settings.template !== undefined) return templatePlan(area, anchors, closed, settings);
    const { ref, gap, count: requestedCount } = settings;
    const scale = stoneScale(settings.scale);
    const asset = MONOLITH_UPRIGHTS.find(s => s.ref === ref);
    if (!asset || typeof closed !== 'boolean') throw new Error('Choose a verified upright and a valid spline.');
    if (settings.barrier && !MENHIR_UPRIGHTS.includes(asset)) throw new Error('Choose a Menhir for the stone palisade.');
    const { layoutScale = 1 } = stoneScaleSettings(settings);
    const { spacingVariance = 0, age = 0, imperfection = 0, seed = 0 } = settings.barrier ? barrierStoneSettings(settings) : {};
    const random = stoneRandom(seed);
    const inch = 0.0254;
    const layout = { length: asset.length * layoutScale, width: asset.width * layoutScale };
    const displayed = { length: asset.length * scale, width: asset.width * scale };
    if ((gap === undefined) === (requestedCount === undefined)) throw new Error('Set either spacing or stone count.');
    const minimum = closed ? 3 : 2;
    if (requestedCount !== undefined && (!Number.isInteger(requestedCount) || requestedCount < minimum || requestedCount > 512))
        throw new Error('Choose ' + minimum + '–512 stones.');
    if (gap !== undefined && (!Number.isFinite(gap) || gap < 0.14 || gap > 100))
        throw new Error('Choose a gap of 0.14–100 m.');
    const outline = closed
        ? filledOutline(area, anchors)
        : sampleCurve(validateAnchors(area, anchors), 0.15, area)
              .filter((p, i, all) => i === 0 || dm.hypot(p.x - all[i - 1].x, p.y - all[i - 1].y) > 1e-7);
    const cumulative = [0];
    for (let i = 1; i < outline.length; i++)
        cumulative.push(cumulative[i - 1] + dm.hypot(outline[i].x - outline[i - 1].x, outline[i].y - outline[i - 1].y));
    const perimeter = cumulative.at(-1);
    const requested = requestedCount ?? (Math.floor(perimeter / (layout.length + gap * layoutScale)) + (closed ? 0 : 1));
    if (perimeter <= 0 || requested < minimum || requested > 512)
        throw new Error('Adjust the spline length or gap to fit ' + minimum + '–512 stones.');
    function layOut(count, spacing = 0, irregularity = 0) {
        const pitch = perimeter / (closed ? count : count - 1);
        let segment = 1;
        const stones = Array.from({ length: count }, (_, i) => {
            const anchor = i === 0 || (!closed && i === count - 1);
            // Half-range offsets bound every gap change, including the closing gap.
            // The fixed seam phase and open endpoints never drift under Apply.
            const offset = anchor ? 0 : (random(i, 30) - 0.5) * spacing * inch;
            const distance = Math.min(i * pitch + offset, perimeter);
            while (segment < outline.length - 1 && cumulative[segment] <= distance + 1e-7) segment++;
            const p = outline[segment - 1],
                q = outline[segment],
                f = (distance - cumulative[segment - 1]) / (cumulative[segment] - cumulative[segment - 1]);
            const t0 = p.segment === q.segment ? p.t : 0;
            const t = Math.min(1, Math.max(0, t0 + (q.t - t0) * f));
            const position = curvePoint(anchors, q.segment, t, closed);
            const before = curvePoint(anchors, q.segment, Math.max(0, t - 1e-5), closed);
            const after = curvePoint(anchors, q.segment, Math.min(1, t + 1e-5), closed);
            const tangent = dm.atan2(after.y - before.y, after.x - before.x);
            const lateral = anchor ? 0 : (2 * random(i, 31) - 1) * irregularity * displayed.width * 0.1;
            const x = position.x - dm.sin(tangent) * lateral, y = position.y + dm.cos(tangent) * lateral;
            const bearing = tangent + (2 * random(i, 32) - 1) * irregularity * Math.PI / 18;
            const z = area.floorAt(x, y);
            const { i: col, j: row } = area.sampleAt(x, y);
            if (area.isChasm(col, row) || !Number.isFinite(z)) throw new Error('Choose solid ground for every stone.');
            return { x, y, z, bearing, ...(scale === 1 ? {} : { vars: stoneScaleVars(scale) }) };
        });
        return { stones, pitch };
    }
    function fits(stones, spec) {
        // Sampled tangents at a tight bend may put adjacent footprints closer than their arc distance suggests.
        const corners = stones.map(p => {
            const c = dm.cos(p.bearing), s = dm.sin(p.bearing);
            return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v]) => {
                const l = u * spec.length / 2, w = v * spec.width / 2;
                return [p.x + l * c - w * s, p.y + l * s + w * c];
            });
        });
        for (const poly of corners)
            if (poly.some(([x,y]) => x < 0 || y < 0 || x > area.sizeX || y > area.sizeY))
                throw new Error('The footprint of a stone crosses the area edge.');
        for (let i = 0; i < stones.length; i++) {
            for (let j = i + 1; j < stones.length; j++) {
                if (dm.hypot(stones[i].x - stones[j].x, stones[i].y - stones[j].y) >= dm.hypot(spec.length, spec.width)) continue;
                const separate = [stones[i].bearing, stones[j].bearing].some(angle => [angle, angle + Math.PI / 2].some(axis => {
                    const c = dm.cos(axis), s = dm.sin(axis);
                    const a = corners[i].map(([x,y]) => c*x + s*y);
                    const b = corners[j].map(([x,y]) => c*x + s*y);
                    return Math.max(...a) <= Math.min(...b) || Math.max(...b) <= Math.min(...a);
                }));
                if (!separate) return false;
            }
        }
        return true;
    }
    // A spacing target permits a smaller count around tight corners. An exact
    // count is a user constraint. Stop after a bounded search on complex paths.
    const fewest = requestedCount === undefined ? Math.max(minimum, requested - 12) : requested;
    for (let count = requested; count >= fewest; count--) {
        const base = layOut(count);
        if (!fits(base.stones, layout)) continue;
        if (scale !== layoutScale && !fits(base.stones, displayed))
            throw new Error('The scaled stones overlap. Reduce Stone scale, increase spacing or enlarge the outline.');
        const nominalGap = base.pitch - displayed.length;
        if (!spacingVariance && !imperfection && !age) return { stones: base.stones, gap: nominalGap };

        // Keep the chosen count. Reduce each variation independently when its
        // requested layout would overlap, leave solid ground or cross an edge.
        function tryLayout(spacing, irregularity) {
            try {
                const { stones } = layOut(count, spacing, irregularity);
                return fits(stones, layout) && (scale === layoutScale || fits(stones, displayed)) ? stones : null;
            } catch {
                return null; // The unvaried layout already passed these checks.
            }
        }
        let actual = Math.min(spacingVariance, Math.max(0, (base.pitch - Math.max(displayed.length, layout.length) - 0.14) / inch));
        let stones = base.stones;
        while (actual >= 0.01) {
            const varied = tryLayout(actual, 0);
            if (varied) { stones = varied; break; }
            actual /= 2;
        }
        if (actual < 0.01) actual = 0;
        let irregularity = imperfection / 100;
        while (irregularity >= 0.001) {
            const varied = tryLayout(actual, irregularity);
            if (varied) { stones = varied; break; }
            irregularity /= 2;
        }
        if (irregularity < 0.001) irregularity = 0;

        const spec = { ...displayed, height: asset.height * scale };
        const reach = dm.hypot(spec.length, spec.width) / 2;
        const stay = age ? Math.floor(random(count, 33) * count) : -1;
        const upright = stones.map((p, i) => ({ ...p, spec, reach, landmark: i === stay,
            buried: buried[MONOLITH_ASSETS.indexOf(asset)] * scale, vars: p.vars ?? [] }));
        const degraded = weatherStones(area, upright, age, random);
        const weathered = degraded.map((p, i) => {
            if (p.angle || i === stay || !irregularity) return p;
            const angle = Math.round((0.5 + random(i, 34) * 4) * irregularity * 1000);
            if (!angle) return p;
            // Reserve the reach of neighboring mild leans and actual downed
            // stones. The template degradation code handles full fall sweeps.
            const sway = dm.sin(angle * Math.PI / 180000) * spec.height;
            const bearing = p.bearing + (random(i, 35) < 0.5 ? Math.PI : 0);
            const x = p.x - dm.sin(bearing) * sway, y = p.y + dm.cos(bearing) * sway;
            if (x - reach < 0 || y - reach < 0 || x + reach > area.sizeX || y + reach > area.sizeY ||
                area.isChasm(area.sampleAt(x, y).i, area.sampleAt(x, y).j) ||
                degraded.some((q, j) => {
                    if (j === i) return false;
                    const maxLean = dm.sin(4.5 * irregularity * Math.PI / 180) * spec.height;
                    const radius = 2 * reach + sway;
                    if (!q.angle) return dm.hypot(p.x - q.x, p.y - q.y) < radius + maxLean;
                    const dx = -dm.sin(q.bearing), dy = dm.cos(q.bearing);
                    const tilt = dm.sin(q.angle * Math.PI / 180000);
                    const along = Math.max(-q.buried * tilt, Math.min(spec.height * tilt, (p.x - q.x) * dx + (p.y - q.y) * dy));
                    return dm.hypot(p.x - q.x - dx * along, p.y - q.y - dy * along) < radius;
                })) return p;
            return { ...p, bearing, angle, vars: [...p.vars, ...stoneAgeVars(angle, 0)] };
        });
        return {
            stones: weathered.map(({ x, y, z, bearing, vars }) => ({ x, y, z, bearing, ...(vars.length && { vars }) })),
            gap: nominalGap, spacingVariance: actual,
            leaning: weathered.filter(p => p.angle > 0 && p.angle < 80000).length,
            fallen: weathered.filter(p => p.angle >= 80000).length,
        };
    }
    throw new Error('Stone footprints overlap on this bend. Increase the gap or reshape the outline.');
}

export const monolithGroupId = value => /^monolith-[a-f0-9-]{36}$/.test(value);

export function prepareMonolithCircle(doc, { groupId, mapCreated, anchors, ref, gap, count, closed }) {
    const area = doc.area;
    if (area.canvas || mapCreated !== area.created) throw new Error('Reopen the intended single area before applying a stone circle.');
    if (typeof groupId !== 'string' || !monolithGroupId(groupId) || area.groups.some(g => g.id === groupId))
        throw new Error('Invalid or already applied stone circle ID.');
    const { stones } = monolithCirclePlan(area, { anchors, ref, gap, count, closed });
    const start = area.nextThingId;
    if (!Number.isSafeInteger(start) || start < 1 || start + stones.length > 0xffffffff)
        throw new Error('Invalid stone circle ID range.');
    const entities = doc.objects();
    const tags = new Set(entities.map(t => (t.tag ?? '').toLowerCase()));
    const ids = new Set(area.things.map(t => t.id));
    const things = stones.map((p, i) => {
        const id = start + i, tag = 'fx_monolith_' + id;
        if (ids.has(id) || tags.has(tag)) throw new Error('A proposed stone ID or tag is already in use.');
        return { ...p, id, kind: 'placeable', blueprint: ref, tag, vars: [], fields: { Static: 0, Useable: 1 } };
    });
    return () => {
        area.things.push(...things);
        area.nextThingId = start + things.length;
        area.groups.push({ id: groupId, name: closed === false ? 'Standing stones' : 'Stone circle', members: things.map(t => 'thing:' + t.id) });
    };
}

// Use the same curve/group ownership record as timber so selection, movement,
// save/reopen and Undo do not need a parallel edit path.
export function prepareMonolithCourse(area, record, originals, owned, kept, groups) {
    const { stones } = monolithCirclePlan(area, { ...record.profile.monolith, anchors: record.anchors, closed: !!record.closed });
    const profile = record.profile.monolith;
    const template = STONE_CIRCLE_TEMPLATES[profile.template];
    const name = template?.label ?? (profile.barrier ? 'Stone palisade' : record.closed ? 'Stone circle' : 'Standing stones');
    return prepareGeneratedPlaceableCourse(area, record, originals, owned, kept, groups,
        stones.map(p => ({ ...p, blueprint: p.blueprint ?? profile.ref })), 'monolith', name);
}

export function prepareGeneratedPlaceableCourse(area, record, originals, owned, kept, groups, poses, prefix, name) {
    const groupId = owned.group?.id ?? prefix + '-' + record.id;
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(groupId) || groups.some(g => g.id === groupId))
        throw new Error('Conflicting placeable group identity.');
    const tags = new Set([...kept, ...area.objects, ...originals].map(t => String(t.tag ?? '').toLowerCase()));
    const ids = new Set(kept.map(t => t.id));
    let next = area.nextThingId;
    if (!Number.isSafeInteger(next) || next < 1) throw new Error('Invalid placeable ID counter.');
    const priorIds = new Map();
    if (prefix === 'cedar') {
        // Preserve unchanged rails/posts when a gate replaces the local five
        // pieces; a geometrically translated run instead reuses its by-index IDs.
        const key = p => JSON.stringify([p.kind ?? 'placeable', p.blueprint, p.x, p.y, p.bearing, p.zOffset ?? 0]);
        const priorByPose = new Map(owned.members.map(p => [key(p), p.id]));
        const used = new Set();
        poses.forEach((pose, index) => {
            const id = priorByPose.get(key(pose));
            if (id != null && !used.has(id)) { priorIds.set(index, id); used.add(id); }
        });
        const sameStock = (p, pose) => p.blueprint === pose.blueprint && p.kind === (pose.kind ?? 'placeable');
        poses.forEach((pose, index) => {
            if (priorIds.has(index)) return;
            // Reopening an older sampled straight can differ by tenths
            // of a millimetre. Match that exact physical station, not the
            // shifted list index, before allocating any newly added stock.
            const p = owned.members.find(p => !used.has(p.id) && sameStock(p, pose) &&
                dm.hypot(p.x - pose.x, p.y - pose.y) <= 0.002 &&
                Math.abs(dm.sin((p.bearing - pose.bearing) / 2)) <= 1e-5 &&
                Math.abs((p.zOffset ?? 0) - (pose.zOffset ?? 0)) <= 1e-5);
            if (p) { priorIds.set(index, p.id); used.add(p.id); }
        });
        poses.forEach((pose, index) => {
            const p = owned.members[index];
            if (!priorIds.has(index) && p && !used.has(p.id) && sameStock(p, pose)) {
                priorIds.set(index, p.id);
                used.add(p.id);
            }
        });
    }
    const members = poses.map((pose, index) => {
        const id = (prefix === 'cedar' ? priorIds.get(index) : owned.members[index]?.id) ?? next++;
        const tag = 'fx_' + prefix + '_' + id;
        if (!Number.isSafeInteger(id) || id < 1 || id >= 0xffffffff || tags.has(tag) || ids.has(id))
            throw new Error('Placeable ID or tag already in use.');
        ids.add(id);
        tags.add(tag);
        const kind = pose.kind ?? 'placeable';
        if (kind !== 'placeable' && !(kind === 'door' && prefix === 'cedar'))
            throw new Error('Unsupported generated Barrier object type.');
        return {
            ...pose, id, tag, kind,
            vars: pose.vars ?? [], fields: kind === 'door' ? {} : { Static: 0, Useable: 1 },
        };
    });
    const group = { id: groupId, name: owned.group?.name ?? name, members: members.map(t => 'thing:' + t.id) };
    const saved = {
        ...record,
        generation: { version: 1, kind: 'palisade', groupId, members: structuredClone(members) },
    };
    return {
        members,
        record: saved,
        apply() {
            area.things = [...kept, ...members];
            area.groups = [...groups, group];
            area.nextThingId = next;
        },
    };
}
