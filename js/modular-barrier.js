// SPDX-License-Identifier: MIT

import * as dm from './dmath.js';
import { sampleCurve } from './paint-curve.js';
import { fitWattleSpline, WATTLE_SPLINE, WATTLE_SPLINE_SPAN } from './wattle-spline-fit.js';
import { POLYGON_STOCK } from './modular-polygon-stock.js';

// Wattle R05 native catalogue, straight level socket-to-socket layout.
// Left and right panels carry the terminal overhang. A single panel has no
// two-ended variant. Phase alternates independently of shared grade posts.
const WATTLE = Object.freeze({
    label: 'Woven wattle',
    spans: [0.4, 0.6, 0.8],
    minBays: 2,
    maxBays: 64,
    edge: 0.085,
    halfWidth: 0.085,
    height: 1.62,
    panel(span, index, count) {
        return 'fx_wt' + Math.round(span * 100) + (index % 2) + (index === 0 ? 'l' : index === count - 1 ? 'r' : 'm');
    },
    post: 'fx_wtpost0',
});
// PR72 source courses and PR72 native readback: ten logs per 3 m bay,
// with the front/rear supports and braces owned by each shared station.
const CRIB = Object.freeze({
    label: 'Horizontal crib-log',
    spans: [3],
    minBays: 1,
    maxBays: 32,
    edge: 0.46,
    halfWidth: 1.567,
    height: 3.09,
    panel(_span, index, count) {
        return 'fx_crbqa' + (count === 1 ? 'b' : index === 0 ? 'l' : index === count - 1 ? 'r' : 'm');
    },
    post: 'fx_crbqas',
});
// Isolated articulated-stock receipt: signed 10° variants with exact
// role/phase sockets. Limit this two-handle arc to a half circle so its
// chord selects one bay count and each physical panel keeps its 0.60 m span.
const leftArc = Object.freeze({
    ...WATTLE, label: 'Wattle curve left', spans: [0.6], maxBays: 18, turn: Math.PI / 18,
    panel(_span, index, count) { return 'fx_awq' + (index % 2) + role(index, count); },
    post: 'fx_awqp',
});
const rightArc = Object.freeze({ ...leftArc, label: 'Wattle curve right', turn: -leftArc.turn });
const TIED = Object.freeze({
    label: 'Tied upright picket', spans: [3.3], minBays: 2, maxBays: 32,
    edge: 0.36, halfWidth: 0.34, height: 3.42,
});
const cornerKits = { wattle: WATTLE, crib: CRIB, tied: TIED };
const polygonTurns = { octagon: 45, hexagon: 60, pentagon: 72, triangle: 120 };
export function modularRegularShape(profile, shape) {
    const angle = polygonTurns[shape];
    const turns = POLYGON_STOCK[profile?.style];
    return !!angle && !!turns?.[angle] && !!turns?.[-angle];
}

export function modularCornerShape(profile, shape) {
    if (!profile || !Object.hasOwn(cornerKits, profile.style)) return false;
    return (profile.style === 'wattle' && shape === WATTLE_SPLINE) || modularRegularShape(profile, shape)
        || ['rectangle', 'square', 'open-rectangle', 'open-polyline', 'open-zigzag'].includes(shape)
        || (profile.style === 'tied' && shape === 'road')
        || (profile.style === 'wattle' && shape === 'circle');
}

// A regular polygon has equally long sides. Snap uniformly about its centre,
// preserving its orientation. Each vertex owns its two adjoining corner bays.
export function modularAngularTurn(profile, minimum) {
    if (!profile) return minimum;
    const turn = [45, 60, 72, 90, 120].find(angle => angle >= minimum &&
        (angle === 90 || !!POLYGON_STOCK[profile.style]?.[angle] && !!POLYGON_STOCK[profile.style]?.[-angle]));
    if (turn === undefined) throw new Error('This fence kit has no fitted turn at that minimum angle.');
    return turn;
}

export function fitRegularStockPolygon(profile, anchors) {
    const { style, span } = modularBarrierSettings(profile);
    const sides = anchors.length;
    const edge = dm.hypot(anchors[1].x - anchors[0].x, anchors[1].y - anchors[0].y);
    const step = style === 'wattle' && sides % 2 ? 2 : 1;
    const minimum = 2;
    const max = Math.floor(MODULAR_BARRIERS[style].maxBays / sides / step) * step;
    const count = Math.min(max, Math.max(minimum, Math.round(edge / span / step) * step));
    const factor = count * span / edge;
    const x = anchors.reduce((sum, p) => sum + p.x, 0) / sides;
    const y = anchors.reduce((sum, p) => sum + p.y, 0) / sides;
    return anchors.map(p => ({ ...p, x: x + (p.x - x) * factor, y: y + (p.y - y) * factor }));
}

// Only measured signed turns are offered. Prepending traverses the
// geometry backwards and must reverse the signs, not mirror the stock.
export function modularOpenTurns(profile, reverse = false) {
    const degrees = [0, -10, 10, -90, 90, ...Object.keys(POLYGON_STOCK[profile?.style] ?? {}).map(Number)];
    return degrees.map(angle => reverse ? -angle : angle);
}

export function snapBarrierLeg(origin, point, length, previous, minimum = 1, turns = [0, -90, 90]) {
    const dx = point.x - origin.x, dy = point.y - origin.y, distance = dm.hypot(dx, dy);
    if (distance < 1e-7) return point;
    let bearing = dm.atan2(dy, dx);
    if (previous) {
        const prior = dm.atan2(origin.y - previous.y, origin.x - previous.x);
        const delta = signedAngle(bearing - prior);
        const distanceTo = turn => Math.abs(signedAngle(delta - turn * Math.PI / 180));
        const turn = turns.reduce((best, option) => distanceTo(option) < distanceTo(best) ? option : best);
        bearing = prior + turn * Math.PI / 180;
    }
    const projected = dx * dm.cos(bearing) + dy * dm.sin(bearing);
    const span = Math.max(minimum, Math.round(projected / length)) * length;
    return { x: origin.x + span * dm.cos(bearing), y: origin.y + span * dm.sin(bearing) };
}

const WATTLE_CIRCLE_BAYS = 36;
const WATTLE_CIRCLE_TURN = Math.PI / 18;
const WATTLE_CIRCLE_RADIUS = 0.6 / (2 * dm.sin(WATTLE_CIRCLE_TURN / 2));
export const WATTLE_CIRCLE_DIAMETER = 2 * WATTLE_CIRCLE_RADIUS;

function wattleCircle(area, anchors) {
    // The first and third quadrants start at opposite cardinal anchors.
    // Recover the centre and seam bearing even after a rigid group rotation.
    const quarters = Math.floor(anchors.length / 4), extra = anchors.length % 4;
    const first = anchors[0], opposite = anchors[2 * quarters + Math.min(2, extra)];
    const x = (first.x + opposite.x) / 2, y = (first.y + opposite.y) / 2;
    const heading = dm.atan2(first.y - y, first.x - x);
    if (anchors.some(p => Math.abs(dm.hypot(p.x - x, p.y - y) - WATTLE_CIRCLE_RADIUS) > 0.001))
        throw new Error('The stock Wattle circle has a fixed ' + WATTLE_CIRCLE_DIAMETER.toFixed(2) + ' m diameter.');
    const count = WATTLE_CIRCLE_BAYS;
    const stations = Array.from({ length: count }, (_, i) => ({
        x: x + WATTLE_CIRCLE_RADIUS * dm.cos(heading + i * WATTLE_CIRCLE_TURN),
        y: y + WATTLE_CIRCLE_RADIUS * dm.sin(heading + i * WATTLE_CIRCLE_TURN),
    }));
    stations.push(stations[0]);
    const grade = area.floorAt(stations[0].x, stations[0].y);
    const poses = [];
    for (let i = 0; i < count; i++) {
        const start = stations[i], end = stations[i + 1], phase = i % 2;
        const bearing = dm.atan2(end.y - start.y, end.x - start.x);
        checkLevelStrip(area, WATTLE, start, bearing, 0.6, grade);
        poses.push({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, bearing, blueprint: 'fx_awq' + phase + 'm' });
        poses.push({ ...end, bearing: bearing + WATTLE_CIRCLE_TURN / 2, blueprint: 'fx_awqj' + phase + 'mml' });
    }
    return { poses, count, label: WATTLE.label, height: WATTLE.height, stations };
}

const signedAngle = angle => dm.atan2(dm.sin(angle), dm.cos(angle));
function cornerPanel(style, phase, role, start, end) {
    // The measured 10-degree joints seat the ordinary articulated bays.
    // Only dedicated larger corners substitute one or both bay ends.
    if (Math.abs(end) === 10) end = 0;
    if (Math.abs(start) === 10) start = 0;
    const incoming = POLYGON_STOCK[style]?.[end]?.ends?.incoming;
    const outgoing = POLYGON_STOCK[style]?.[start]?.ends?.outgoing;
    const key = phase + role;
    const selected = incoming?.[key] ?? incoming?.[role] ?? incoming?.default ?? outgoing?.[key] ?? outgoing?.[role] ?? outgoing?.default;
    if (selected) return selected;
    if (style === 'tied') return start ? 'fx_90tbs' : end ? 'fx_90tbe' : 'fx_atqb';
    if (style === 'crib') return 'fx_acq' + role;
    if (!start && !end) return 'fx_awq' + phase + role;
    return 'fx_90w' + phase + role + (start ? 's' : 'e');
}

function cornerJoint(style, phase, incoming, outgoing, turn) {
    const joints = POLYGON_STOCK[style]?.[turn]?.joints;
    if (joints) {
        const ref = joints[phase + incoming + outgoing] ?? joints[incoming + outgoing] ?? joints.default;
        if (!ref) throw new Error('The selected stock has no connector for this bay pair.');
        return ref;
    }
    const side = turn > 0 ? 'l' : turn < 0 ? 'r' : 's', rightAngle = Math.abs(turn) === 90;
    if (style === 'tied') return (rightAngle ? 'fx_90tj' : 'fx_atqj') + side;
    if (style === 'crib') return (rightAngle ? 'fx_90cj' : 'fx_acqj') + incoming + outgoing + side;
    return (rightAngle ? 'fx_90wj' : 'fx_awqj') + phase + incoming + outgoing + side;
}

function planCornerBarrier(area, record, kit, style, span) {
    if (style === 'wattle' && span !== 0.6) throw new Error('Wattle corners use the 60 cm bays.');
    const { anchors, closed } = record;
    const stations = [anchors[0]], bearings = [];
    for (let i = 0; i < anchors.length - (closed ? 0 : 1); i++) {
        const start = anchors[i], end = anchors[(i + 1) % anchors.length];
        const dx = end.x - start.x, dy = end.y - start.y, length = dm.hypot(dx, dy);
        const bays = Math.round(length / span);
        if (bays < 1 || Math.abs(length - bays * span) > 0.001)
            throw new Error('Side ' + (i + 1) + ' needs a whole number of ' + span + ' m bays.');
        if (bearings.length + bays > kit.maxBays)
            throw new Error('This barrier supports at most ' + kit.maxBays + ' bays.');
        const bearing = dm.atan2(dy, dx);
        for (let j = 1; j <= bays; j++) {
            bearings.push(bearing);
            stations.push(j === bays ? end : { x: start.x + dx * j / bays, y: start.y + dy * j / bays });
        }
    }
    const count = bearings.length;
    if (count < 2 || (closed && style === 'wattle' && count % 2 !== 0))
        throw new Error('Use at least two bays and an even bay count when closing Wattle.');
    const turns = bearings.map((bearing, i) => {
        if (!closed && i === 0) return 0;
        const turn = signedAngle(bearing - bearings[(i + count - 1) % count]);
        const snapped = Math.round(turn * 180 / Math.PI);
        const openStock = !closed && ['open-polyline', 'open-zigzag'].includes(record.shapePreset);
        if (Math.abs(turn - snapped * Math.PI / 180) > 1e-6 ||
            (![0, 90, -90].includes(snapped) &&
             ((!openStock && (!modularRegularShape(record.profile.modularBarrier, record.shapePreset) ||
                Math.abs(snapped) !== polygonTurns[record.shapePreset])) ||
                (Math.abs(snapped) !== 10 && !POLYGON_STOCK[style]?.[snapped]))))
            throw new Error('The selected shape has a turn without a qualified connector.');

        return snapped;
    });
    const roleAt = i => closed ? 'm' : role(i, count);
    const poses = [], z = area.floorAt(stations[0].x, stations[0].y);
    for (let i = 0; i < count; i++) {
        const point = stations[i], end = stations[i + 1], bearing = bearings[i];
        const startCorner = turns[i], endCorner = turns[(i + 1) % count];
        if (startCorner && endCorner && !(Math.abs(startCorner) === 10 && Math.abs(endCorner) === 10) &&
            (style !== 'crib' || Math.abs(startCorner) !== 90 || Math.abs(endCorner) !== 90))
            throw new Error('Use at least two bays between consecutive corners.');
        checkLevelStrip(area, kit, point, bearing, span, z);
        poses.push({ x: (point.x + end.x) / 2, y: (point.y + end.y) / 2, bearing,
            blueprint: cornerPanel(style, i % 2, roleAt(i), startCorner, endCorner) });
        if (i + 1 < count || closed) {
            const next = (i + 1) % count, turn = turns[next];
            poses.push({ x: end.x, y: end.y, bearing: bearing + turn * Math.PI / 360,
                blueprint: cornerJoint(style, i % 2, roleAt(i), roleAt(next), turn) });
        }
    }
    if (!closed) {
        const post = style === 'wattle' ? 'fx_awqp' : 'fx_acqp';
        const terminal = (point, bearing, blueprint) => ({ x: point.x, y: point.y, bearing, blueprint });
        poses.push(terminal(stations[0], bearings[0], style === 'tied' ? 'fx_atql' : post));
        poses.push(terminal(stations.at(-1), bearings.at(-1), style === 'tied' ? 'fx_atqr' : post));
    }
    return { poses, count, label: kit.label, height: kit.height, stations, turns };
}

export const MODULAR_BARRIERS = Object.freeze({ wattle: WATTLE, crib: CRIB, tied: TIED, 'wattle-left': leftArc, 'wattle-right': rightArc });

const role = (index, count) => index === 0 ? 'l' : index === count - 1 ? 'r' : 'm';
const jointRef = (kit, index, count) =>
    'fx_awqj' + (index % 2) + role(index, count) + role(index + 1, count) + (kit.turn > 0 ? 'l' : 'r');

function chord(span, count, turn) {
    return turn ? span * dm.sin(count * turn / 2) / dm.sin(turn / 2) : span * count;
}
function fittedCount(kit, span, distance) {
    let count = kit.minBays;
    while (count < kit.maxBays &&
        distance > (chord(span, count, kit.turn) + chord(span, count + 1, kit.turn)) / 2) count++;
    return count;
}
export function modularArcStations(profile, [a, b]) {
    const kit = MODULAR_BARRIERS[profile?.style];
    if (!kit?.turn || !a || !b) return null;
    const { span } = profile;
    const dx = b.x - a.x, dy = b.y - a.y;
    const count = fittedCount(kit, span, dm.hypot(dx, dy));
    const startBearing = dm.atan2(dy, dx) - (count - 1) * kit.turn / 2;
    const stations = [a];
    for (let i = 0; i < count; i++) {
        const angle = startBearing + i * kit.turn, last = stations.at(-1);
        stations.push({ x: last.x + span * dm.cos(angle), y: last.y + span * dm.sin(angle) });
    }
    return stations;
}

// Existing scaled saves retain their pose. New height edits use the grade offset.
const PANEL_HEIGHT = 'FX_LS_WATTLE_HEIGHT_IN';
export const WATTLE_EXPOSED_HEIGHT_MAX = Math.floor(WATTLE.height / 0.0254);
export const TIED_CATWALK = Object.freeze({ blueprint: 'fx_tpkcatr01', depth: 1.57, deck: 1.64 });

export function readWattleHeightScale(thing) {
    const markers = (thing.vars ?? []).filter(v => v.name === PANEL_HEIGHT);
    const inches = markers[0]?.value;
    return thing.kind === 'placeable' && markers.length === 1 && markers[0].type === 'int' &&
        Number.isInteger(inches) && inches >= 36 && inches <= 72 ? inches * 0.0254 / WATTLE.height : 1;
}

export function modularBarrierSettings(value) {
    if (!value || !Object.hasOwn(MODULAR_BARRIERS, value.style) ||
        !MODULAR_BARRIERS[value.style].spans.includes(value.span))
        throw new Error('Choose a registered modular barrier and bay width.');
    const { style, span, heightIn, exposedHeightIn, catwalk } = value;
    if (heightIn !== undefined && (!style.startsWith('wattle') || !Number.isInteger(heightIn) || heightIn < 36 || heightIn > 72))
        throw new Error('Choose a Wattle height between 36 and 72 inches.');
    if (exposedHeightIn !== undefined && (heightIn !== undefined || !style.startsWith('wattle') ||
        !Number.isInteger(exposedHeightIn) || exposedHeightIn < 36 || exposedHeightIn > WATTLE_EXPOSED_HEIGHT_MAX))
        throw new Error('Choose an exposed Wattle height between 36 and ' + WATTLE_EXPOSED_HEIGHT_MAX + ' inches.');
    if (catwalk !== undefined && (style !== 'tied' || catwalk !== true))
        throw new Error('Visual catwalks use Tied Upright stock.');
    return {
        style, span, ...(heightIn === undefined ? {} : { heightIn }),
        ...(exposedHeightIn === undefined ? {} : { exposedHeightIn }), ...(catwalk ? { catwalk } : {}),
    };
}

export function modularBarrierBlueprints(profile, shape) {
    const { style, span } = modularBarrierSettings(profile);
    const kit = MODULAR_BARRIERS[style];
    if (style === 'wattle' && shape === 'circle') return new Set(['fx_awq0m', 'fx_awq1m', 'fx_awqj0mml', 'fx_awqj1mml']);
    if (modularCornerShape(profile, shape)) {
        if (shape === WATTLE_SPLINE)
            return modularBarrierBlueprints({ ...profile, span: WATTLE_SPLINE_SPAN }, 'open-polyline');
        const angle = modularRegularShape(profile, shape) ? polygonTurns[shape] : 0;
        const refs = new Set(style === 'tied'
            ? ['fx_atqb', 'fx_atql', 'fx_atqr', 'fx_atqjs', 'fx_atqjl', 'fx_atqjr', 'fx_90tbs', 'fx_90tbe', 'fx_90tjl', 'fx_90tjr']
            : [style === 'wattle' ? 'fx_awqp' : 'fx_acqp']);
        const angles = ['open-zigzag', 'open-polyline'].includes(shape) ? modularOpenTurns(profile) : [-angle, angle];
        for (const turn of angles) {
            const stock = POLYGON_STOCK[style]?.[turn];
            if (!stock) continue;
            for (const set of [stock.joints, stock.ends?.incoming, stock.ends?.outgoing])
                Object.values(set ?? {}).forEach(ref => refs.add(ref));
        }
        if (style === 'tied') {
            if (profile.catwalk) refs.add(TIED_CATWALK.blueprint);
            return refs;
        }
        const turns = ['open-zigzag', 'open-polyline'].includes(shape) ? [-90, -10, 0, 10, 90] : [-90, 0, 90];
        for (const phase of style === 'wattle' ? [0, 1] : [0]) {
            for (const role of ['l', 'm', 'r']) {
                refs.add(cornerPanel(style, phase, role, 0, 0));
                if (role !== 'l') refs.add(cornerPanel(style, phase, role, 90, 0));
                if (role !== 'r') refs.add(cornerPanel(style, phase, role, 0, 90));
            }
            for (const [incoming, outgoing] of [['l', 'm'], ['l', 'r'], ['m', 'm'], ['m', 'r']])
                for (const turn of turns) refs.add(cornerJoint(style, phase, incoming, outgoing, turn));
        }
        return refs;
    }
    if (style === 'tied') return new Set(['fx_atqb', 'fx_atql', 'fx_atqr', 'fx_atqjs',
        ...(profile.catwalk ? [TIED_CATWALK.blueprint] : [])]);
    const refs = new Set(kit.post ? [kit.post] : []);
    for (let count = kit.minBays; count <= kit.minBays + (kit.turn ? 3 : 2); count++) {
        for (let i = 0; i < count; i++) {
            refs.add(kit.panel(span, i, count));
            if (kit.turn && i + 1 < count) refs.add(jointRef(kit, i, count));
        }
    }
    return refs;
}

export function snapModularEnd(profile, origin, point) {
    const { style, span } = modularBarrierSettings(profile);
    const kit = MODULAR_BARRIERS[style];
    const dx = point.x - origin.x, dy = point.y - origin.y;
    const d = dm.hypot(dx, dy);
    if (d < 1e-7) return { x: point.x, y: point.y };
    const stockLength = chord(span, fittedCount(kit, span, d), kit.turn);
    return { x: origin.x + dx * stockLength / d, y: origin.y + dy * stockLength / d };
}

export function planModularBarrier(area, record) {
    const settings = modularBarrierSettings(record.profile.modularBarrier);
    const plan = planModularStock(area, record, settings);
    if (settings.catwalk) {
        const { stations } = plan;
        const first = stations[0], last = stations.at(-1);
        const bearing = dm.atan2(last.y - first.y, last.x - first.x);
        if (record.closed || stations.slice(1).some((end, i) =>
            Math.abs(signedAngle(dm.atan2(end.y - stations[i].y, end.x - stations[i].x) - bearing)) > 1e-6))
            throw new Error('Visual catwalks currently need a straight Tied Upright run.');
        checkLevelStrip(area, TIED, first, bearing, plan.count * settings.span, area.floorAt(first.x, first.y), TIED_CATWALK.depth);
        const decks = stations.slice(1).map((end, i) => ({
            x: (stations[i].x + end.x) / 2, y: (stations[i].y + end.y) / 2, bearing,
            blueprint: TIED_CATWALK.blueprint,
        }));
        return { ...plan, poses: [...plan.poses, ...decks], decks };
    }
    if (settings.exposedHeightIn !== undefined) {
        const height = settings.exposedHeightIn * 0.0254;
        const zOffset = Math.round((height - WATTLE.height) * 1e6) / 1e6;
        return { ...plan, height, poses: plan.poses.map(pose => ({ ...pose, zOffset })) };
    }
    if (settings.heightIn === undefined) return plan;
    const vars = [{ name: PANEL_HEIGHT, type: 'int', value: settings.heightIn }];
    return {
        ...plan,
        height: settings.heightIn * 0.0254,
        poses: plan.poses.map(pose => ({ ...pose, vars })),
    };
}

function planModularStock(area, record, { style, span }) {
    const kit = MODULAR_BARRIERS[style];
    if (record.shapePreset === WATTLE_SPLINE) {
        if (style !== 'wattle' || span !== WATTLE_SPLINE_SPAN || record.closed || area.canvas || area.enclosed())
            throw new Error('Flexible Wattle uses open splines and 60 cm bays on solid outdoor ground.');
        for (const a of record.anchors) {
            if (a.x < 0 || a.y < 0 || a.x > area.sizeX || a.y > area.sizeY)
                throw new Error('Wattle spline goes outside the area.');
        }
        const anchors = fitWattleSpline(sampleCurve(record.anchors, 0.16, area), kit.maxBays);
        return planCornerBarrier(area, { ...record, anchors, shapePreset: 'open-polyline' }, kit, style, span);
    }
    if (style === 'wattle' && span === 0.6 && record.closed && record.shapePreset === 'circle' &&
        !area.canvas && !area.enclosed() && record.anchors.length >= 4) return wattleCircle(area, record.anchors);
    if (area.canvas || area.enclosed() || record.anchors.length < 2 ||
        record.anchors.some(a => ['incoming', 'outgoing'].some(k => a[k]?.x || a[k]?.y)))
        throw new Error('This modular barrier needs straight bays in one outdoor area.');
    if (modularCornerShape(record.profile.modularBarrier, record.shapePreset ?? 'road'))
        return planCornerBarrier(area, record, kit, style, span);
    if (record.closed || record.anchors.length !== 2)
        throw new Error('This modular barrier needs an open run with two anchors in one outdoor area.');
    const [a, b] = record.anchors;
    const dx = b.x - a.x, dy = b.y - a.y, length = dm.hypot(dx, dy);
    const count = fittedCount(kit, span, length);
    if (Math.abs(length - chord(span, count, kit.turn)) > 0.001)
        throw new Error('Drag an endpoint to fit a whole number of stock bays.');
    const bearing = dm.atan2(dy, dx);
    const stations = modularArcStations({ style, span }, record.anchors);
    const z = area.floorAt(a.x, a.y);
    if (stations) {
        const poses = [];
        for (let i = 0; i < count; i++) {
            const bearing = dm.atan2(dy, dx) + (i - (count - 1) / 2) * kit.turn;
            const point = stations[i], end = stations[i + 1];
            checkLevelStrip(area, kit, point, bearing, span, z);
            poses.push({ x: (point.x + end.x) / 2, y: (point.y + end.y) / 2, bearing, blueprint: kit.panel(span, i, count) });
            if (i + 1 < count) poses.push({ ...end, bearing: bearing + kit.turn / 2, blueprint: jointRef(kit, i, count) });
        }
        poses.push({ ...a, bearing: bearing - (count - 1) * kit.turn / 2, blueprint: kit.post });
        poses.push({ ...b, bearing: bearing + (count - 1) * kit.turn / 2, blueprint: kit.post });
        return { poses, count, label: kit.label, height: kit.height, stations };
    }
    checkLevelStrip(area, kit, a, bearing, length, z);
    const xy = x => ({ x: a.x + dm.cos(bearing) * x, y: a.y + dm.sin(bearing) * x });
    const pose = (station, blueprint) => ({ ...xy(station), blueprint, bearing });
    const poses = [];
    if (kit.post) for (let i = 0; i <= count; i++) poses.push(pose(i * span, kit.post));
    for (let i = 0; i < count; i++) poses.push(pose((i + 0.5) * span, kit.panel(span, i, count)));
    return { poses, count, label: kit.label, height: kit.height };
}


// Sample the occupied strip including end overhang and connector furniture.
function checkLevelStrip(area, kit, start, bearing, length, z, leftWidth = kit.halfWidth) {
    const ux = dm.cos(bearing), uy = dm.sin(bearing);
    const steps = Math.ceil((length + 2 * kit.edge) / 0.125);
    const strips = Math.ceil((kit.halfWidth + leftWidth) / 0.125);
    for (let i = 0; i <= steps; i++) {
        const along = -kit.edge + (length + 2 * kit.edge) * i / steps;
        for (let j = 0; j <= strips; j++) {
            const offset = -kit.halfWidth + (kit.halfWidth + leftWidth) * j / strips;
            const x = start.x + ux * along - uy * offset, y = start.y + uy * along + ux * offset;
            if (x < 0 || x > area.sizeX || y < 0 || y > area.sizeY)
                throw new Error('A modular barrier crosses the area edge.');
            const { i: col, j: row } = area.sampleAt(x, y);
            const floor = area.floorAt(x, y);
            if (!Number.isFinite(z) || !Number.isFinite(floor) || area.isChasm(col, row) || Math.abs(floor - z) > 0.001)
                throw new Error('This stock requires solid, level ground along the whole run.');
        }
    }
}
