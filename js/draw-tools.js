// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { defaultPalisade, palisadeSettings } from './palisade-catalogue.js';
export const DEFAULT_ROAD_MATERIAL = 'floorCobble';
export const PALISADE_LAYER = { id: 'palisades', name: 'Barriers', kind: 'vector' };
export const DRAW_TOOLS = [
    { id: 'road', label: 'Road', shortLabel: 'Road', icon: 'draw-road', layer: 'roads', name: 'Roads' },
    { id: 'stream', label: 'Stream', shortLabel: 'Stream', icon: 'draw-stream', layer: 'water', name: 'Streams' },
    { id: 'lake', label: 'Lake', shortLabel: 'Lake', icon: 'draw-lake', layer: 'water', name: 'Streams' },
    { id: 'coastline', label: 'Coastline', shortLabel: 'Coast', icon: 'draw-stream', layer: 'water', name: 'Streams' },
    { id: 'waterfall', label: 'Waterfall', shortLabel: 'Falls', icon: 'draw-stream', layer: 'water', name: 'Streams' },
    {
        id: 'forest-edge',
        label: 'Forest edge',
        shortLabel: 'Forest',
        icon: 'draw-forest',
        layer: 'terrain-features',
        name: 'Terrain features',
    },
    { id: 'cliff', label: 'Cliff', shortLabel: 'Cliff', icon: 'draw-cliff', layer: 'terrain-features', name: 'Terrain features' },
    { id: 'palisade', label: 'Barrier', shortLabel: 'Barrier', icon: 'draw-barrier', layer: PALISADE_LAYER.id, name: PALISADE_LAYER.name },
    { id: 'structure', label: 'Megalith', shortLabel: 'Megalith', icon: 'draw-megalith', layer: PALISADE_LAYER.id, name: PALISADE_LAYER.name },
    { id: 'shape', label: 'Shape', shortLabel: 'Shape', icon: 'draw-shape', layer: 'base', name: 'Base terrain' },
];
export const drawChoice = kind => DRAW_TOOLS.find(x => x.id === kind);
export const placeableDraw = kind => kind === 'palisade' || kind === 'structure';
// Stone groups and fences share the existing saved generation format.
export const curveDrawKind = curve =>
    curve.featureKind === 'palisade' && curve.profile?.monolith && !curve.profile.monolith.barrier ? 'structure' : curve.featureKind;
export const isTerrainKind = kind => ['forest-edge', 'cliff', 'custom'].includes(kind);
export const isWaterKind = kind => ['stream', 'lake', 'coastline'].includes(kind);
export const drawGenerates = kind => kind === 'road' || kind === 'palisade' || isWaterKind(kind);
export const TERRAIN_LAYER = { id: 'terrain-features', name: 'Terrain features', kind: 'vector' };
export const DEPTH_PROFILES = {
    bowl: [
        [0, 0],
        [0.25, 0.15625],
        [0.5, 0.5],
        [0.75, 0.84375],
        [1, 1],
    ],
    shelf: [
        [0, 0],
        [0.2, 0.2],
        [0.55, 0.2],
        [1, 1],
    ],
    flat: [
        [0, 0],
        [0.2, 1],
        [1, 1],
    ],
};
// Legacy identifiers and their explicit control points remain authoritative.
// New identifiers select versioned analytic functions, not replacement points.
export const ANALYTIC_LAKE_PRESETS = ['steep-bank-v1', 'bell-v1', 'capped-bell-v1'];
export const isAnalyticLakePreset = preset => ANALYTIC_LAKE_PRESETS.includes(preset);
export const validLakePreset = preset =>
    typeof preset === 'string' && (isAnalyticLakePreset(preset) || Object.hasOwn(DEPTH_PROFILES, preset));
export const validCapDepth = value => Number.isFinite(value) && value >= 0.25 && value <= 10;
export const validSeaSide = value => value === 'left' || value === 'right';
export const depthPointsFor = preset => (Object.hasOwn(DEPTH_PROFILES, preset) ? DEPTH_PROFILES[preset].map(p => [...p]) : undefined);
export function validDepthPoints(points) {
    return (
        Array.isArray(points) &&
        points.length >= 2 &&
        points.length <= 16 &&
        points.every(
            (p, i) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every(v => Number.isFinite(v) && v >= 0 && v <= 1) &&
                (!i || (p[0] > points[i - 1][0] && p[1] >= points[i - 1][1])),
        ) &&
        points[0][0] === 0 &&
        points[0][1] === 0 &&
        points.at(-1)[0] === 1 &&
        points.at(-1)[1] === 1
    );
}
export const validPaintMaterial = v => v === null || (typeof v === 'string' && /^[a-zA-Z0-9_:@.-]{1,64}$/.test(v));
export const validPlacement = v => ['centre', 'left', 'right'].includes(v);
export const validWaterMode = v => ['dry', 'source'].includes(v);
export const defaultDrawProfile = kind => ({
    width: kind === 'coastline' ? 12 : kind === 'stream' ? 3 : 4,
    height: kind === 'road' ? 0 : 2,
    density: 0.5,
    side: 'both',
    blocking: false,
    ...(isTerrainKind(kind) ? { paintPlacement: 'centre', paintMaterial: null } : {}),
    ...(isWaterKind(kind) ? { waterMode: 'dry', waterLevel: null, bedMaterial: null } : {}),
    ...(kind === 'road' ? { levelGround: false } : {}),
    ...(kind === 'cliff' ? { cliffGeometry: false, rough: 1, falloff: null } : {}),
    ...(placeableDraw(kind) ? { palisade: defaultPalisade() } : {}),
    ...(kind === 'lake' ? { bankWidth: 4, depthPreset: 'bell-v1' } : {}),
    ...(kind === 'coastline' ? { bankWidth: 4, seaSide: 'left' } : {}),
    ...(kind === 'waterfall' ? { fallHeight: 0, fallSound: true } : {}),
});
export function validDrawProfile(p) {
    if (p.palisade !== undefined) {
        try {
            palisadeSettings(p.palisade);
        } catch {
            return false;
        }
    }
    return (
        Number.isFinite(p.width) &&
        p.width >= 0.1 &&
        p.width <= 100 &&
        Number.isFinite(p.height) &&
        p.height >= (p.cliffGeometry ? -50 : 0) &&
        p.height <= (p.cliffGeometry ? 50 : 100) &&
        (p.levelGround === undefined || typeof p.levelGround === 'boolean') &&
        (p.cliffGeometry === undefined || typeof p.cliffGeometry === 'boolean') &&
        (p.rough === undefined || (Number.isFinite(p.rough) && p.rough >= 0 && p.rough <= 1)) &&
        (p.falloff == null || (Number.isFinite(p.falloff) && p.falloff >= 0 && p.falloff <= 100)) &&
        Number.isFinite(p.density) &&
        p.density >= 0 &&
        p.density <= 1 &&
        ['left', 'right', 'both'].includes(p.side) &&
        typeof p.blocking === 'boolean' &&
        (p.paintPlacement === undefined || validPlacement(p.paintPlacement)) &&
        (p.paintMaterial === undefined || validPaintMaterial(p.paintMaterial)) &&
        (p.bedMaterial === undefined || validPaintMaterial(p.bedMaterial)) &&
        (p.waterMode === undefined || validWaterMode(p.waterMode)) &&
        (p.waterLevel == null || (Number.isFinite(p.waterLevel) && Math.abs(p.waterLevel) <= 1000)) &&
        (p.waterMode !== 'source' || Number.isFinite(p.waterLevel)) &&
        (p.bankWidth === undefined || (Number.isFinite(p.bankWidth) && p.bankWidth >= 0.1 && p.bankWidth <= 100)) &&
        (p.depthPreset === undefined || validLakePreset(p.depthPreset)) &&
        (p.depthPoints === undefined || validDepthPoints(p.depthPoints)) &&
        (p.capDepth === undefined || validCapDepth(p.capDepth)) &&
        (p.depthPreset !== 'capped-bell-v1' || validCapDepth(p.capDepth)) &&
        (p.seaSide === undefined || validSeaSide(p.seaSide)) &&
        (p.fallHeight === undefined || (Number.isFinite(p.fallHeight) && p.fallHeight >= 0 && p.fallHeight <= 200)) &&
        (p.fallSound === undefined || typeof p.fallSound === 'boolean')
    );
}
export function createDrawProfiles() {
    const values = new Map();
    return {
        get: (kind, fallback = defaultDrawProfile(kind)) => structuredClone(values.get(kind) ?? fallback),
        remember(kind, profile) {
            if (!validDrawProfile(profile)) throw new Error('Invalid design profile');
            const next = structuredClone(profile);
            // Gate stations and identities belong to a particular spline,
            // not the participant's settings for the next new fence.
            if (kind === 'palisade' && next.palisade) delete next.palisade.gates;
            values.set(kind, next);
        },
    };
}
// Waterfalls have no Finux layer assignment or terrain ownership. Keep
// the fixed destination and mirror the metadata relay's two-layer guard.
export const waterfallLayersWritable = layers => ['base', 'water'].every(id => {
    const l = layers.find(x => x.id === id);
    return l?.visible && !l.locked && l.enabled !== false;
});
export function drawDestination(layers, kind, selected) {
    const choice = drawChoice(kind);
    if (!choice) throw new Error('Unknown Draw function');
    if (kind === 'waterfall' && !waterfallLayersWritable(layers))
        throw new Error('Base terrain and Streams must be visible, enabled and unlocked.');
    const active = layers.find(l => l.id === selected);
    const custom = active?.kind === 'vector' && !DRAW_TOOLS.some(x => x.layer === active.id);
    const target = kind !== 'shape' && kind !== 'waterfall' && custom ? active : layers.find(l => l.id === choice.layer);
    if (target) {
        if (!target.visible) throw new Error(target.name + ' is hidden. Open Layers and enable Show.');
        if (target.locked) throw new Error(target.name + ' is locked. Open Layers and turn off Lock if editing is intended.');
        if (kind !== 'shape' && target.kind !== 'vector')
            throw new Error(target.name + ' is not a vector layer. Open Layers and select a visible, unlocked custom vector layer.');
        return { id: target.id, name: target.name };
    }
    if (placeableDraw(kind)) return { id: PALISADE_LAYER.id, name: PALISADE_LAYER.name };
    if (!isTerrainKind(kind))
        throw new Error('Missing destination layer: ' + choice.name + '. Open Layers and check the map’s layer configuration.');
    // The first Apply creates this layer atomically with the curve. Cancel does
    // not create an empty layer or a separate undo step.
    return { id: TERRAIN_LAYER.id, name: TERRAIN_LAYER.name };
}
