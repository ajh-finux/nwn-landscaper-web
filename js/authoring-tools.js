// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { createAuthoringLayers, validateAuthoringLayers, layerFor, applyLayerOperation } from './authoring-layers.js';
import { validateAnchors, filledOutline } from './paint-curve.js';
import { areaLayerFrame, validateCopyTarget } from './layer-interchange.js';
import {
    isTerrainKind,
    isWaterKind,
    TERRAIN_LAYER,
    validPaintMaterial,
    validPlacement,
    validWaterMode,
    validDepthPoints,
    depthPointsFor,
    validLakePreset,
    isAnalyticLakePreset,
    validCapDepth,
    validSeaSide,
    validDrawProfile,
} from './draw-tools.js';
import { prepareAuthoringGeneration } from './authoring-generation.js';

export const featureKinds = ['road', 'stream', 'lake', 'coastline', 'forest-edge', 'cliff', 'custom'];
export const featureColors = {
    road: 0xf4b76b,
    stream: 0x5bc8ff,
    lake: 0x5bc8ff,
    coastline: 0x5bc8ff,
    'forest-edge': 0x76dc85,
    cliff: 0xe390f0,
    custom: 0xffffff,
};
export const stateOf = a => a.authoringLayers ?? createAuthoringLayers();
export const curveLayer = (a, c) =>
    layerFor(stateOf(a), 'paintCurves', c.id, undefined, c.authoringOnly ? (isWaterKind(c.featureKind) ? 'water' : 'roads') : 'base');
export const entityLayer = (a, collection, id) => layerFor(stateOf(a), collection, id);
export function identityLayer(a, identity) {
    const sep = identity.indexOf(':');
    const collection = { object: 'objects', thing: 'things', original: 'originals' }[identity.slice(0, sep)];
    const key = identity.slice(sep + 1);
    if (!collection) throw new Error('Unknown object identity');
    if (collection === 'originals') return entityLayer(a, collection, key);
    const matches = a[collection].filter(o => String(o.id) === key);
    if (matches.length !== 1) throw new Error('Missing or ambiguous object identity');
    return entityLayer(a, collection, matches[0].id);
}
export function identityEditable(a, identity) {
    if (!a.authoringLayers) return true;
    try {
        const group = (a.groups ?? []).find(g => g.members.includes(identity));
        return (group?.members ?? [identity]).every(id => {
            const l = identityLayer(a, id);
            return l.visible && !l.locked;
        });
    } catch {
        return false;
    }
}
function writable(l) {
    if (!l?.visible || l.locked) throw new Error('Layer is hidden or locked');
}
function boundedNumber(x, min, max, label) {
    if (!Number.isFinite(x) || x < min || x > max) throw new Error('Invalid ' + label);
    return x;
}
function validToken(x) {
    return typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(x);
}
function assignmentExists(doc, op) {
    const a = doc.area;
    if (op.areaId !== undefined) throw new Error('Main editor assignments are area-local');
    if (op.collection === 'originals') return doc.originals.some(o => o.key === op.id);
    return ['objects', 'things', 'paintCurves'].includes(op.collection) && a[op.collection].some(o => o.id === op.id);
}
function updateAssignment(state, collection, id, layerId) {
    const assignments = [...state.assignments];
    const i = assignments.findIndex(x => x.collection === collection && x.id === id && x.areaId === undefined);
    if (layerId === null) {
        if (i >= 0) assignments.splice(i, 1);
    } else if (i >= 0) assignments[i] = { ...assignments[i], layerId };
    else assignments.push({ collection, id, layerId });
    return validateAuthoringLayers({ ...state, assignments });
}
export function forgetLocalAssignment(a, collection, id) {
    if (a.authoringLayers) a.authoringLayers = updateAssignment(a.authoringLayers, collection, id, null);
}
export function prepareLayerEdit(doc, c) {
    const a = doc.area;
    let state = stateOf(a);
    if (c.type === 'properties' && Object.hasOwn(c, 'layerOperation')) {
        const op = c.layerOperation;
        if (Object.keys(c).some(k => !['type', 'layerOperation'].includes(k)) || !op || op.type === 'restore')
            throw new Error('Invalid layer command');
        let next;
        if (op.type === 'importLayerCopy') {
            if (doc.readOnly || a.readOnly || a.canvas) throw new Error('Import requires a writable single area');
            validateCopyTarget(op, areaLayerFrame(a), a.paintCurves);
            if (a.paintCurves.length + op.records.length > 128) throw new Error('Too many curves after layer import');
            next = applyLayerOperation(state, op).state;
            const imported = op.records.map(r => {
                if (
                    r.authoringOnly !== true ||
                    !validToken(r.version) ||
                    !featureKinds.includes(r.featureKind) ||
                    !Array.isArray(r.runs) ||
                    r.runs.length ||
                    r.generation !== undefined ||
                    (r.layerId !== undefined && r.layerId !== op.layer.id) ||
                    (r.fill !== undefined && r.fill !== true) ||
                    (r.closed !== undefined && r.closed !== true) ||
                    !r.profile ||
                    !validDrawProfile(r.profile) ||
                    typeof r.texture !== 'string' ||
                    !validPaintMaterial(r.texture)
                )
                    throw new Error('Invalid portable authoring curve');
                const closed = r.fill === true || r.closed === true;
                if ((closed && !isTerrainKind(r.featureKind) && r.featureKind !== 'lake') || (r.featureKind === 'lake' && !r.fill))
                    throw new Error('Invalid copied curve closure');
                if (
                    isTerrainKind(r.featureKind) &&
                    (!validPlacement(r.profile.paintPlacement) || !validPaintMaterial(r.profile.paintMaterial))
                )
                    throw new Error('Invalid copied terrain profile');
                if (
                    isWaterKind(r.featureKind) &&
                    (!validWaterMode(r.profile.waterMode) ||
                        !validPaintMaterial(r.profile.bedMaterial) ||
                        (r.profile.waterLevel !== null &&
                            (!Number.isFinite(r.profile.waterLevel) || Math.abs(r.profile.waterLevel) > 1000)))
                )
                    throw new Error('Invalid copied water profile');
                if (
                    r.featureKind === 'lake' &&
                    (!Number.isFinite(r.profile.bankWidth) ||
                        !validLakePreset(r.profile.depthPreset ?? 'bowl') ||
                        (!isAnalyticLakePreset(r.profile.depthPreset ?? 'bowl') &&
                            !validDepthPoints(r.profile.depthPoints ?? depthPointsFor(r.profile.depthPreset ?? 'bowl'))))
                )
                    throw new Error('Invalid copied lake profile');
                if (
                    r.featureKind === 'coastline' &&
                    (!validSeaSide(r.profile.seaSide) ||
                        r.profile.width < 1.25 ||
                        !Number.isFinite(r.profile.bankWidth) ||
                        r.profile.bankWidth > r.profile.width - 0.625 ||
                        r.profile.bankWidth < 0.625 ||
                        r.profile.height < 0.25 ||
                        r.profile.height > 10)
                )
                    throw new Error('Invalid copied coastline profile');
                boundedNumber(r.radius, 0.5, 50, 'radius');
                boundedNumber(r.strength, 0, 1, 'strength');
                const anchors = validateAnchors(a, r.anchors, closed);
                if (closed) filledOutline(a, anchors);
                // Keep compatible opaque metadata on the original controls.
                // Validation above checks the geometry used by the renderer.
                return structuredClone(r);
            });
            for (const i of op.images) {
                if (i.areaId !== undefined || i.source.name !== a.name || i.source.layer !== i.id)
                    throw new Error('Imported image must be local to the destination frame');
            }
            return () => {
                a.paintCurves = [...a.paintCurves, ...imported];
                a.authoringLayers = next;
            };
        }
        if (op.type === 'assign') {
            if (!assignmentExists(doc, op)) throw new Error('Unknown assignment entity');
            const curve = op.collection === 'paintCurves' ? a.paintCurves.find(x => x.id === op.id) : null;
            writable(curve ? curveLayer(a, curve) : entityLayer(a, op.collection, op.id));
            if (curve && !curve.authoringOnly && op.layerId !== 'base' && op.layerId !== null)
                throw new Error('Baked curves must stay on Base');
            const target =
                op.layerId ?? (curve ? (curve.authoringOnly ? (isWaterKind(curve.featureKind) ? 'water' : 'roads') : 'base') : 'objects');
            writable(state.layers.find(l => l.id === target));
            if (curve?.authoringOnly && state.layers.find(l => l.id === target)?.kind !== 'vector')
                throw new Error('Choose a vector layer for design curves');
            next = updateAssignment(state, op.collection, op.id, op.layerId);
        } else {
            if (op.type === 'putImage') {
                const i = op.image,
                    old = state.images.find(x => x.id === i?.id && x.areaId === undefined);
                if (
                    !i ||
                    i.areaId !== undefined ||
                    (old ? JSON.stringify(i.source) !== JSON.stringify(old.source) : i.source?.name !== a.name || i.source?.layer !== i.id)
                )
                    throw new Error('Image must keep its stable scoped source');
                if (JSON.stringify(i.asset) !== JSON.stringify(old?.asset))
                    throw new Error('Embedded image bytes are immutable; import a new layer copy');
                writable(state.layers.find(l => l.id === i.layerId));
                if (old) writable(state.layers.find(l => l.id === old.layerId));
            }
            if (op.type === 'removeImage') {
                const old = state.images.find(x => x.id === op.id && x.areaId === undefined);
                if (!old || op.areaId !== undefined) throw new Error('Unknown local image');
                writable(state.layers.find(l => l.id === old.layerId));
            }
            next = applyLayerOperation(state, op).state;
        }
        if (JSON.stringify(state) === JSON.stringify(next)) return Object.assign(() => {}, { noop: true });
        return () => {
            a.authoringLayers = next;
        };
    }
    if (c.type !== 'brush' || !c.curve) return null;
    const q = c.curve,
        matches = a.paintCurves.filter(x => x.id === q.id),
        old = matches[0];
    if (!q.authoringOnly && !old?.authoringOnly && q.generate === undefined) return null;
    if (doc.readOnly === true || a.readOnly === true) throw new Error('This map is read-only');
    if (q.generate !== undefined && q.generate !== true) throw new Error('Generation must be explicitly true');
    if (
        c.tool !== 'paint' ||
        matches.length > 1 ||
        !validToken(q.id) ||
        !validToken(q.version) ||
        q.version === q.base ||
        (old?.version ?? null) !== q.base ||
        (old && !old.authoringOnly)
    )
        throw new Error('Invalid or stale design curve');
    if (old) writable(curveLayer(a, old));
    if (q.action === 'delete') {
        if (!old) throw new Error('Unknown design curve');
        const next = updateAssignment(state, 'paintCurves', q.id, null);
        if (q.generate !== undefined) throw new Error('Unexpected generation flag on deletion');
        if (old.generation) writable(state.layers.find(l => l.id === 'base'));
        const generation = old.generation ? prepareAuthoringGeneration(a, old, null) : null;
        return () => {
            generation?.apply();
            a.paintCurves = a.paintCurves.filter(x => x !== old);
            a.authoringLayers = next;
        };
    }
    if (
        q.action !== undefined ||
        q.authoringOnly !== true ||
        !featureKinds.includes(q.featureKind) ||
        (q.fill !== undefined && q.fill !== true) ||
        (q.closed !== undefined && q.closed !== true)
    )
        throw new Error('Invalid design curve');
    const terrain = isTerrainKind(q.featureKind),
        water = isWaterKind(q.featureKind);
    const fill = q.fill === true,
        closed = fill || q.closed === true;
    if ((closed && !terrain && q.featureKind !== 'lake') || (q.featureKind === 'lake' && !fill))
        throw new Error('Lake requires a filled closed outline; roads, streams and coastlines remain open.');
    if (old && (!!old.fill !== fill || !!(old.fill || old.closed) !== closed))
        throw new Error('Cannot change a saved design between open, closed outline and filled region.');
    if (!old && a.paintCurves.length >= 128) throw new Error('Too many curves');
    const layerId = old ? curveLayer(a, old).id : (q.layerId ?? (terrain ? TERRAIN_LAYER.id : water ? 'water' : 'roads'));
    if (!old && terrain && layerId === TERRAIN_LAYER.id && !state.layers.some(l => l.id === layerId))
        state = applyLayerOperation(state, { type: 'add', layer: TERRAIN_LAYER }).state;
    const target = state.layers.find(l => l.id === layerId);
    writable(target);
    if (layerId === 'base' || target.kind !== 'vector') throw new Error('Choose a vector authoring layer');
    if (old && (old.featureKind !== q.featureKind || (q.layerId !== undefined && q.layerId !== layerId)))
        throw new Error('Change membership through the layer panel, not a geometry edit');
    const anchors = validateAnchors(a, q.anchors, closed);
    if (closed) filledOutline(a, anchors);
    const radius = boundedNumber(c.radius, 0.5, 50, 'radius');
    const strength = boundedNumber(c.strength, 0, 1, 'strength');
    const p = q.profile === undefined ? {} : q.profile;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid design profile');
    const value = (key, fallback) => (Object.hasOwn(p, key) ? p[key] : (old?.profile?.[key] ?? fallback));
    const profile = {
        width: boundedNumber(value('width', radius * 2), 0.1, 100, 'profile width'),
        height: boundedNumber(value('height', 0), 0, 100, 'profile height'),
        side: value('side', 'both'),
        blocking: value('blocking', false),
        density: boundedNumber(value('density', 0.5), 0, 1, 'density'),
    };
    if (!['left', 'right', 'both'].includes(profile.side) || typeof profile.blocking !== 'boolean')
        throw new Error('Invalid design profile');
    if (terrain) {
        profile.paintPlacement = p.paintPlacement === undefined ? (old?.profile?.paintPlacement ?? 'centre') : p.paintPlacement;
        profile.paintMaterial = p.paintMaterial === undefined ? (old?.profile?.paintMaterial ?? null) : p.paintMaterial;
        if (!validPlacement(profile.paintPlacement) || !validPaintMaterial(profile.paintMaterial))
            throw new Error('Invalid terrain paint placement or material');
    }
    if (water) {
        profile.waterMode = p.waterMode === undefined ? (old?.profile?.waterMode ?? 'dry') : p.waterMode;
        profile.waterLevel = p.waterLevel === undefined ? (old?.profile?.waterLevel ?? null) : p.waterLevel;
        profile.bedMaterial = p.bedMaterial === undefined ? (old?.profile?.bedMaterial ?? null) : p.bedMaterial;
        if (
            !validWaterMode(profile.waterMode) ||
            !validPaintMaterial(profile.bedMaterial) ||
            (profile.waterLevel !== null && (!Number.isFinite(profile.waterLevel) || Math.abs(profile.waterLevel) > 1000)) ||
            (profile.waterMode === 'source' && profile.waterLevel === null)
        )
            throw new Error('Invalid water mode, explicit source level or bed material');
    }
    if (q.featureKind === 'lake') {
        profile.bankWidth = boundedNumber(value('bankWidth', 4), 0.1, 100, 'bank width');
        profile.depthPreset = value('depthPreset', old || Object.hasOwn(p, 'depthPoints') ? 'bowl' : 'bell-v1');
        if (!validLakePreset(profile.depthPreset)) throw new Error('Invalid lake depth preset');
        if (Object.hasOwn(p, 'depthPoints') && !validDepthPoints(p.depthPoints)) throw new Error('Invalid lake depth control points');
        if (!isAnalyticLakePreset(profile.depthPreset)) {
            const points = Object.hasOwn(p, 'depthPoints')
                ? p.depthPoints
                : ((old && (old.profile?.depthPreset ?? 'bowl') === profile.depthPreset ? old.profile?.depthPoints : undefined) ??
                  depthPointsFor(profile.depthPreset));
            if (!validDepthPoints(points)) throw new Error('Invalid lake depth control points');
            profile.depthPoints = structuredClone(points);
        }
        if (profile.depthPreset === 'capped-bell-v1') {
            profile.capDepth = value('capDepth', Math.min(1, profile.height));
            if (!validCapDepth(profile.capDepth)) throw new Error('Invalid capped basin depth (0.25–10 m)');
        } else if (Object.hasOwn(p, 'capDepth') && !validCapDepth(p.capDepth)) {
            throw new Error('Invalid capped basin depth (0.25–10 m)');
        }
    }
    if (q.featureKind === 'coastline') {
        profile.seaSide = value('seaSide', 'left');
        profile.bankWidth = boundedNumber(value('bankWidth', 4), 0.625, 100, 'shelf width');
        if (!validSeaSide(profile.seaSide) || profile.width < 1.25 || profile.bankWidth > profile.width - 0.625)
            throw new Error('Coastline needs left/right sea side and a shelf at least 0.625 m narrower than seaward width.');
        boundedNumber(profile.height, 0.25, 10, 'seaward depth');
    }
    const record = {
        ...(old ?? {}),
        id: q.id,
        version: q.version,
        anchors,
        ...(fill ? { fill: true } : closed ? { closed: true } : {}),
        radius,
        strength,
        texture: old?.texture ?? a.palette[0],
        runs: [],
        featureKind: q.featureKind,
        authoringOnly: true,
        profile,
    };
    const next = updateAssignment(state, 'paintCurves', q.id, layerId);
    // No paint is explicit: restore still-owned underlay, but retain the design.
    // An old design is never baked just by opening or loading the map.
    const generate = terrain ? profile.paintMaterial !== null : q.generate === true || !!old?.generation;
    if (terrain && q.generate === true && !generate) throw new Error('Select a terrain paint material before generation');
    if (generate || old?.generation) writable(state.layers.find(l => l.id === 'base'));
    delete record.generation;
    const generation = generate || old?.generation ? prepareAuthoringGeneration(a, old, generate ? record : null) : null;
    const saved = generation?.record ?? record;
    return () => {
        generation?.apply();
        a.paintCurves = old ? a.paintCurves.map(x => (x === old ? saved : x)) : [...a.paintCurves, saved];
        a.authoringLayers = next;
    };
}
export function guardLayerCommand(doc, c) {
    const a = doc.area;
    if ((c.legacyPurge || c.conversion) && a.paintCurves.some(curve => curve.generation))
        throw new Error('Delete generated features before legacy purge or road conversion; their native underlay must be preserved.');
    if (!a.authoringLayers) return;
    if (c.type === 'properties' && Object.hasOwn(c, 'layerOperation')) return;
    if (c.legacyPurge && a.authoringLayers.layers.some(l => !l.visible || l.locked))
        throw new Error('Unlock and show all layers before legacy purge');
    if (c.type === 'brush' && (c.curve?.authoringOnly || a.paintCurves.some(x => x.id === c.curve?.id && x.authoringOnly))) return;
    if (['terrain', 'brush', 'water', 'room', 'ramp', 'descent', 'entrance'].includes(c.type))
        writable(stateOf(a).layers.find(l => l.id === 'base'));
    if (c.type === 'create' || c.type === 'scatter') writable(stateOf(a).layers.find(l => l.id === 'objects'));
    if (c.type === 'scatter' && ['remove', 'erase'].includes(c.action))
        for (const o of a.objects)
            if (
                Math.hypot(o.x - c.x, o.y - c.y) <= c.radius &&
                (!identityEditable(a, 'object:' + o.id) || a.groups.some(g => g.members.includes('object:' + o.id)))
            )
                throw new Error('Scatter intersects hidden or locked objects');
    if (['move', 'edit', 'remove', 'restore', 'revert', 'group', 'group-transform', 'select', 'focus'].includes(c.type)) {
        const ids = new Set([
            ...(Array.isArray(c.members) ? c.members.map(m => m.identity) : []),
            ...(Array.isArray(c.expectedMembers) ? c.expectedMembers : []),
            ...(c.identity ? [c.identity] : []),
        ]);
        for (const id of ids) {
            const identity = typeof id === 'string' && /^(object|thing|original):/.test(id) ? id : doc.find(id).identity;
            if (!identityEditable(a, identity)) throw new Error('Object or group is hidden or locked');
        }
    }
}
export function localToolBlocked(a, tool) {
    if (!a?.authoringLayers) return false;
    const s = stateOf(a);
    if (['place', 'things', 'scatter'].includes(tool))
        return s.layers.some(
            l =>
                (l.id === 'objects' ||
                    s.assignments.some(x => ['objects', 'things', 'originals'].includes(x.collection) && x.layerId === l.id)) &&
                (!l.visible || l.locked),
        );
    if (tool === 'select') return false;
    const base = s.layers.find(l => l.id === 'base');
    return base.locked || !base.visible;
}
