// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { createAuthoringLayers, validateAuthoringLayers, layerFor, applyLayerOperation } from './authoring-layers.js';
import { validateAnchors, filledOutline, savedCurveShape, validatedCurvePreset } from './paint-curve.js';
import { dryStoneSettings } from './dry-stone-profile.js';
import { planDryStoneTapers } from './dry-stone-tapers.js';
import { attachedWallFeatures, hasWallFeatures, wallFeatureGroupIds } from './dry-stone-features.js';
import { prepareDryStoneGateAttachment } from './wall-accessories.js';
import { planDryStoneTStub, prepareDryStoneTJoin, previewDryStoneLoopBreak, resolveRoundedBreakProfile } from './dry-stone-loop-break.js';
import { planDryStoneSplineJunction } from './dry-stone-spline-junction.js';
import { planWallJoinRepair } from './dry-stone-join-review.js';
import { planDryStoneCircleCut } from './dry-stone-circle-cut.js';
import { dryStoneShapeGuide } from './dry-stone-shapes.js';
import { dryStonePath } from './dry-stone-path.js';
import { areaLayerFrame, validateCopyTarget } from './layer-interchange.js';
import {
    isTerrainKind,
    isWaterKind,
    TERRAIN_LAYER,
    PALISADE_LAYER,
    validPaintMaterial,
    validPlacement,
    validWaterMode,
    validDepthPoints,
    depthPointsFor,
    validLakePreset,
    isAnalyticLakePreset,
    validCapDepth,
    validSeaSide,
    DEFAULT_ROAD_MATERIAL,
    validDrawProfile,
} from './draw-tools.js';
import { stoneScaleSettings } from './stone-age-pose.js';
import { barrierStoneSettings, historicalStoneSettings, MENHIR_UPRIGHTS } from './monolith-circle.js';
import { prepareAuthoringGeneration } from './authoring-generation.js';
import { modularBarrierSettings } from './modular-barrier.js';
import { preparePalisade, ownedPalisade, palisadeConstruction, palisadeSettings } from './palisade.js';

// Large fitted layouts need their own bounded authoring budget.
const DRY_STONE_GUIDE_LIMIT = 512;
const dryStoneGuideCount=a=>a.paintCurves.filter(w=>w.profile?.dryStone).length;

export const featureKinds = ['road', 'stream', 'lake', 'coastline', 'forest-edge', 'cliff', 'custom', 'palisade'];
export const featureColors = {
    road: 0xf4b76b,
    stream: 0x5bc8ff,
    lake: 0x5bc8ff,
    coastline: 0x5bc8ff,
    'forest-edge': 0x76dc85,
    cliff: 0xe390f0,
    custom: 0xffffff,
    palisade: 0xb98d64,
};
export const stateOf = a => a.authoringLayers ?? createAuthoringLayers();
export const curveLayer = (a, c) =>
    layerFor(
        stateOf(a),
        'paintCurves',
        c.id,
        undefined,
        c.authoringOnly ? (c.featureKind === 'palisade' ? PALISADE_LAYER.id : isWaterKind(c.featureKind) ? 'water' : 'roads') : 'base',
    );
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
                    r.featureKind === 'palisade' ||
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
            if (
                curve?.featureKind === 'palisade' ||
                (op.collection === 'things' &&
                    a.paintCurves.some(c => (c.generation?.kind === 'palisade' && c.generation.members.some(t => t.id === op.id)) ||
                        (hasWallFeatures(c.profile?.dryStone) && a.groups.some(g=>wallFeatureGroupIds(c).includes(g.id)&&g.members.includes('thing:'+op.id)))))
            )
                throw new Error('Palisade curve and its owned Things must stay together; edit the spline instead.');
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
    if (q.replaceConstruction !== undefined && (q.replaceConstruction !== true || !old || q.action || q.generate !== true || q.featureKind !== 'palisade'))
        throw new Error('Construction changes require an explicit Apply on a saved palisade.');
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
    if(q.action==='repair-wall-join'){
        if(!old?.profile?.dryStone||q.generate!==undefined||!Array.isArray(q.hosts)||q.hosts.length<1||q.hosts.length>2)
            throw new Error('Preview a saved wall join first.');
        const plan=planWallJoinRepair(a,old,q.end,q.hostId);
        const hosts=[[plan.junctionStubOf,plan.junctionStation],[plan.junctionTargetOf,plan.junctionTargetStation]].filter(([id])=>id);
        if(q.hosts.length!==hosts.length||hosts.some(([id,station],i)=>{
            const wall=a.paintCurves.find(w=>w.id===id), supplied=q.hosts[i];
            if(!wall||!supplied||id!==supplied.id||station!==supplied.station||wall.version!==supplied.version)return true;
            writable(curveLayer(a,wall));
            return false;
        }))throw new Error('A proposed host changed. Preview the join again.');
        const anchors=validateAnchors(a,plan.anchors,false);
        return ()=>{a.paintCurves=a.paintCurves.map(w=>w===old?{...plan,anchors,version:q.version}:w);};
    }
    if (q.action === 'cut-circle') {
        if (!old?.profile?.dryStone || old.shapePreset!=='circle' || !old.closed || old.fill ||
            q.generate!==undefined || hasWallFeatures(old.profile.dryStone) ||
            old.profile.dryStone.terminations?.length || old.junctionStubOf ||
            a.paintCurves.some(c=>c.junctionStubOf===old.id||c.junctionTargetOf===old.id))
            throw new Error('Cut a saved circular dry-stone wall before adding junctions or fittings.');
        const pieces=planDryStoneCircleCut(old.anchors,q.keep);
        if(pieces[0].id!==old.id || new Set(pieces.map(p=>p.id)).size!==pieces.length ||
            pieces.some(p=>!validToken(p.id)||p.id!==old.id&&a.paintCurves.some(c=>c.id===p.id)) ||
            dryStoneGuideCount(a)+pieces.length-1>DRY_STONE_GUIDE_LIMIT)
            throw new Error('The first arc must keep the wall ID; other arc IDs must be unique and within the area curve limit.');
        const layer=curveLayer(a,old).id;
        let next=state;
        const records=pieces.map(p=>{
            const anchors=validateAnchors(a,p.anchors,false);
            dryStoneShapeGuide(anchors,false,'circle-arc',0);
            next=updateAssignment(next,'paintCurves',p.id,layer);
            const record={...old,id:p.id,version:q.version,anchors,shapePreset:'circle-arc'};
            delete record.closed;
            return record;
        });
        return ()=>{
            a.paintCurves=a.paintCurves.flatMap(r=>r===old?records:[r]);
            a.authoringLayers=next;
        };
    }
    if (q.action === 'delete') {
        if (!old) throw new Error('Unknown design curve');
        if(a.paintCurves.some(c=>c.junctionStubOf===old.id||c.junctionTargetOf===old.id))throw new Error('Remove the attached branch before deleting this wall.');
        const next = updateAssignment(state, 'paintCurves', q.id, null);
        if (q.generate !== undefined) throw new Error('Unexpected generation flag on deletion');
        if (old.featureKind === 'palisade' && !old.profile.dryStone) {
            if (old.generation?.heights) writable(state.layers.find(l => l.id === 'base'));
            const owned = ownedPalisade(a, old);
            for (const t of owned.members) writable(entityLayer(a, 'things', t.id));
            const plan = preparePalisade(a, old, null);
            let nextState = next;
            for (const t of owned.members) nextState = updateAssignment(nextState, 'things', t.id, null);
            return () => {
                plan.apply();
                a.paintCurves = a.paintCurves.filter(x => x !== old);
                a.authoringLayers = nextState;
            };
        }
        if(hasWallFeatures(old.profile.dryStone)) {
            const plan=prepareDryStoneGateAttachment(doc,old,null);
            let nextState=next;
            for(const t of plan.owned){writable(entityLayer(a,'things',t.id));nextState=updateAssignment(nextState,'things',t.id,null);}
            return ()=>{plan.apply();a.paintCurves=a.paintCurves.filter(x=>x!==old);a.authoringLayers=nextState;};
        }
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
    const palisade = q.featureKind === 'palisade';
    if ((palisade && fill) || (closed && !terrain && !palisade && q.featureKind !== 'lake') || (q.featureKind === 'lake' && !fill))
        throw new Error('Lake requires a filled closed outline; roads, streams and coastlines remain open.');
    // The dry-stone picker requests a specific topology edit. General
    // shape conversions still require a separate operation.
    const loopCut = q.breakDryStoneLoop;
    let openedLoop = null;
    if (loopCut !== undefined) {
        if (!old || old.fill || closed || !palisade || q.shapePreset !== 'open-polyline' ||
            q.generate !== undefined || q.replaceConstruction !== undefined ||
            !q.profile?.dryStone || !old.profile?.dryStone || q.profile.dryStone.cornerRadius !== dryStoneSettings(old.profile.dryStone).cornerRadius)
            throw new Error('Apply the loop break without changing its corner radius.');
        openedLoop = previewDryStoneLoopBreak(old, loopCut);
        if (loopCut.autoFit === true) {
            if (loopCut.stubId === undefined) throw new Error('Automatic joining requires a T branch.');
            openedLoop = prepareDryStoneTJoin(openedLoop);
        }
    }
    if (old && (!!old.fill !== fill || !!(old.fill || old.closed) !== closed) && !openedLoop)
        throw new Error('Cannot change a saved design between open, closed outline and filled region.');
    if (!old && (q.featureKind==='palisade'&&q.profile?.dryStone
        ? dryStoneGuideCount(a)>=DRY_STONE_GUIDE_LIMIT : a.paintCurves.length>=128)) throw new Error('Too many curves');
    const layerId = old
        ? curveLayer(a, old).id
        : (q.layerId ?? (palisade ? PALISADE_LAYER.id : terrain ? TERRAIN_LAYER.id : water ? 'water' : 'roads'));
    if (!old && terrain && layerId === TERRAIN_LAYER.id && !state.layers.some(l => l.id === layerId))
        state = applyLayerOperation(state, { type: 'add', layer: TERRAIN_LAYER }).state;
    if (!old && palisade && layerId === PALISADE_LAYER.id && !state.layers.some(l => l.id === layerId))
        state = applyLayerOperation(state, { type: 'add', layer: PALISADE_LAYER }).state;
    const target = state.layers.find(l => l.id === layerId);
    writable(target);
    if (layerId === 'base' || target.kind !== 'vector') throw new Error('Choose a vector authoring layer');
    if (old && (old.featureKind !== q.featureKind || (q.layerId !== undefined && q.layerId !== layerId)))
        throw new Error('Change membership through the layer panel, not a geometry edit');
    const anchors = validateAnchors(a, q.anchors, closed);
    if(q.attachDryStoneJunction!==undefined){
        const j=q.attachDryStoneJunction;
        if(!old?.profile?.dryStone || !palisade || loopCut!==undefined ||
            q.generate!==undefined || q.replaceConstruction!==undefined ||
            !j || typeof j!=='object' || Array.isArray(j) ||
            Object.keys(j).some(k=>!['fraction','stubId','stubBearing','stubLength','targetId','targetFraction'].includes(k)) ||
            !validToken(j.stubId) || a.paintCurves.some(c=>c.id===j.stubId) || dryStoneGuideCount(a)>=DRY_STONE_GUIDE_LIMIT ||
            JSON.stringify(anchors)!==JSON.stringify(validateAnchors(a,old.anchors,closed)))
            throw new Error('Add the T to an unchanged saved wall with room for another curve.');
        if(j.targetId!==undefined){
            const target=a.paintCurves.find(c=>c.id===j.targetId);
            if(!target)throw new Error('Unknown destination wall.');
            writable(curveLayer(a,target));
        }
        const b=planDryStoneSplineJunction(a,old,j.fraction,j.stubId,{bearing:j.stubBearing,length:j.stubLength,targetId:j.targetId,targetFraction:j.targetFraction});
        const branch={...b,anchors:validateAnchors(a,b.anchors,false),version:q.version,
            texture:old.texture??a.palette[0],radius:old.radius,strength:old.strength,runs:[],featureKind:'palisade',authoringOnly:true};
        const layers=updateAssignment(state,'paintCurves',branch.id,layerId);
        return ()=>{a.paintCurves.push(branch);a.authoringLayers=layers;};
    }
    if (openedLoop) {
        const expected = openedLoop.anchors;
        const near = (a,b) => dm.hypot(a.x-b.x,a.y-b.y) < 1e-6;
        if (anchors.length !== expected.length || anchors.slice(1,-1).some((anchor,i)=>!near(anchor,expected[i+1])) ||
            dm.hypot(anchors[0].x-anchors.at(-1).x,anchors[0].y-anchors.at(-1).y) < .04)
            throw new Error('Keep the existing corners and separate the two ends before applying the loop break.');
        const remapped = attachedWallFeatures(openedLoop.roundedLeg ? resolveRoundedBreakProfile(openedLoop,anchors) : openedLoop.profile.dryStone);
        const supplied = attachedWallFeatures(q.profile.dryStone);
        if (supplied.length !== remapped.length || remapped.some(e=>!supplied.some(f=>f.id===e.id&&f.choice===e.choice&&Math.abs(f.fraction-e.fraction)<1e-7)))
            throw new Error('Apply the loop break before changing its attached openings.');
    }
    if (closed) filledOutline(a, anchors);
    const radius = boundedNumber(c.radius, 0.5, 50, 'radius');
    const strength = boundedNumber(c.strength, 0, 1, 'strength');
    const p = q.profile === undefined ? {} : q.profile;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Invalid design profile');
    const value = (key, fallback) => (Object.hasOwn(p, key) ? p[key] : (old?.profile?.[key] ?? fallback));
    const profile = {
        width: boundedNumber(value('width', radius * 2), 0.1, 100, 'profile width'),
        height: boundedNumber(value('height', 0), q.featureKind === 'cliff' ? -50 : 0, 100, 'profile height'),
        side: value('side', 'both'),
        blocking: value('blocking', false),
        density: boundedNumber(value('density', 0.5), 0, 1, 'density'),
    };
    if (!['left', 'right', 'both'].includes(profile.side) || typeof profile.blocking !== 'boolean')
        throw new Error('Invalid design profile');
    if (q.featureKind === 'road') {
        profile.levelGround = value('levelGround', false);
        if (typeof profile.levelGround !== 'boolean') throw new Error('Invalid road grading option');
        profile.paintMaterial = value('paintMaterial', old?.generation ? old.texture : DEFAULT_ROAD_MATERIAL);
        if (typeof profile.paintMaterial !== 'string' || !validPaintMaterial(profile.paintMaterial))
            throw new Error('Choose a road material.');
    }
    if (q.featureKind === 'cliff') {
        profile.cliffGeometry = value('cliffGeometry', false);
        if (typeof profile.cliffGeometry !== 'boolean') throw new Error('Invalid cliff relief option');
        profile.rough = boundedNumber(value('rough', 1), 0, 1, 'cliff roughness');
        const falloff = value('falloff', null);
        profile.falloff = falloff === null ? null : boundedNumber(falloff, 0, 100, 'cliff falloff');
        if (!profile.cliffGeometry && profile.height < 0) throw new Error('Negative height requires cliff relief');
    }
    if (palisade) {
        const stone = p.monolith, cedar = p.cedarRail, dry = p.dryStone;
        if (p.cedarAngularTurn != null && (cedar !== true || closed || q.shapePreset !== 'open-zigzag'))
            throw new Error('The Cedar minimum turn requires a Cedar Angular curve.');
        if (p.cedarGateBay != null && cedar !== true)
            throw new Error('The Cedar gate requires a Cedar rail fence.');
        if (old && Boolean(old.profile.dryStone) !== (dry !== undefined)) throw new Error('Create a new spline to change this barrier style.');
        if (dry !== undefined && (stone !== undefined || cedar !== undefined || p.modularBarrier !== undefined ||
            p.palisade !== undefined || old?.generation || q.generate || anchors.length < (q.closed ? 3 : 2) || anchors.length > 20))
            throw new Error('Dry-stone walls use fitted export, not terrain generation: 2–20 points for open or 3–20 for closed walls.');
        const modular = p.modularBarrier === undefined ? undefined : modularBarrierSettings(p.modularBarrier);
        if (modular && (stone !== undefined || cedar !== undefined)) throw new Error('Choose one barrier style.');
        if (cedar !== undefined && (cedar !== true || stone !== undefined)) throw new Error('Invalid Cedar rail fence profile.');
        if (old && (old.profile.cedarRail === true) !== (cedar === true))
            throw new Error('Create a new spline to change the material of this placeable group.');
        if (stone !== undefined) {
            if (!stone || typeof stone !== 'object') throw new Error('Invalid standing-stone layout.');
            if (stone.template !== undefined) profile.monolith = historicalStoneSettings(stone);
            else {
                const allowed = ['ref', 'gap', 'count', 'scale', 'layoutScale', 'linkScale', 'barrier'];
                if (stone.barrier === true) allowed.push('spacingVariance', 'imperfection', 'age', 'seed');
                if (Object.keys(stone).some(k => !allowed.includes(k)))
                    throw new Error('Invalid standing-stone layout.');
                if (Object.hasOwn(stone, 'gap') === Object.hasOwn(stone, 'count')) throw new Error('Set either spacing or stone count.');
                if (stone.barrier !== undefined &&
                    (stone.barrier !== true || !MENHIR_UPRIGHTS.some(asset => asset.ref === stone.ref)))
                    throw new Error('Choose a Menhir for the stone palisade.');
                profile.monolith = {
                    ...(stone.barrier && { barrier: true, ...barrierStoneSettings(stone) }),
                    ref: stone.ref, ...(Object.hasOwn(stone, 'count') ? { count: stone.count } : { gap: stone.gap }),
                    ...stoneScaleSettings(stone),
                };
            }
        } else if (dry !== undefined) profile.dryStone = dryStoneSettings(dry);
        else if (modular) profile.modularBarrier = modular;
        else if (cedar) {
            profile.cedarRail = true;
            if (p.cedarAngularTurn != null) {
                if (!Number.isInteger(p.cedarAngularTurn) || p.cedarAngularTurn < 5 || p.cedarAngularTurn > 120)
                    throw new Error('Set a Cedar minimum turn of 5°–120°.');
                profile.cedarAngularTurn = p.cedarAngularTurn;
            }
            if (p.cedarGateBay != null) {
                if (!Number.isInteger(p.cedarGateBay) || p.cedarGateBay < 0 || p.cedarGateBay > 127)
                    throw new Error('Choose an interior Cedar gate bay, or 0 for the middle.');
                profile.cedarGateBay = p.cedarGateBay;
            }
        }
        else profile.palisade = palisadeSettings(p.palisade);
        const changing = old && (old.profile.modularBarrier?.style !== modular?.style || !!old.profile.monolith !== !!profile.monolith);
        if (changing || q.replaceConstruction) {
            const from = palisadeConstruction(old?.profile), to = palisadeConstruction(profile);
            if (!changing || !from || !to || from === to || q.replaceConstruction !== true)
                throw new Error('Change construction with explicit Apply between Wooden stakes, Tied Picket, Standing stones and Crib-log.');
            if (JSON.stringify(anchors) !== JSON.stringify(validateAnchors(a, old.anchors, closed)) ||
                (q.shapePreset ?? savedCurveShape(old)) !== savedCurveShape(old))
                throw new Error('Changing construction must keep the saved outline. Apply or cancel shape edits first.');
        }
    }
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
    // Omitted shapes retain the saved preset. Cedar explicitly clears Angular
    // placement with null when returning to its open spline; JSON must carry
    // that intent rather than silently retaining the previous preset.
    const clearShapePreset = q.shapePreset === null;
    if (clearShapePreset && (closed || !palisade || profile.cedarRail !== true))
        throw new Error('Only an open Cedar fence can clear its shape preset.');
    const shapePreset = validatedCurvePreset(clearShapePreset ? undefined : q.shapePreset ?? old?.shapePreset, closed);
    if (shapePreset==='circle-arc'&&!profile.dryStone)throw new Error('Circular arcs apply only to dry-stone walls.');
    if (profile.dryStone) dryStoneShapeGuide(anchors, closed, shapePreset, profile.dryStone.cornerRadius);
    const record = {
        ...(old ?? {}),
        id: q.id,
        version: q.version,
        anchors,
        ...(fill ? { fill: true } : closed ? { closed: true } : {}),
        ...(shapePreset ? { shapePreset } : {}),
        radius,
        strength,
        texture: old?.texture ?? a.palette[0],
        runs: [],
        featureKind: q.featureKind,
        authoringOnly: true,
        profile,
    };
    if (clearShapePreset) delete record.shapePreset;
    if (openedLoop) delete record.closed;
    if (old?.profile.dryStone && record.profile.dryStone) {
        const checkSeat = (host, candidate, tip, station) => {
            const exact=(wall)=>dryStonePath(wall.anchors,!!wall.closed,wall.shapePreset,wall.profile.dryStone.cornerRadius);
            const originalPath=exact(host),after=exact(candidate);
            // Legacy single-ring joints did not store a fraction. Keep the
            // connection on the new guide, but don't repair old unrelated gaps.
            if (Number.isFinite(station)) {
                const before=originalPath.at(station*originalPath.length),p=after.at(station*after.length);
                return dm.hypot(p.x-before.x,p.y-before.y) < .015 && dm.hypot(p.x-tip.x,p.y-tip.y) < .015;
            }
            return after.project(tip).distance < .015;
        };
        const changed = JSON.stringify([old.anchors,old.closed,old.shapePreset,old.profile.dryStone.cornerRadius]) !==
            JSON.stringify([record.anchors,record.closed,record.shapePreset,record.profile.dryStone.cornerRadius]);
        if(changed){
            for(const branch of a.paintCurves){
                const source=branch.junctionStubOf===old.id, destination=branch.junctionTargetOf===old.id;
                if(!source&&!destination)continue;
                const tip=source?branch.anchors[0]:branch.anchors.at(-1);
                const station=source?branch.junctionStation:branch.junctionTargetStation;
                if(!checkSeat(old,record,tip,station))throw new Error('This change would disconnect an attached T-junction. Remove the branch first.');
            }
            // A branch may be resized at a free end, not pulled out of a saved seat.
            for(const [hostId,tip,station] of [[old.junctionStubOf,record.anchors[0],old.junctionStation],
                [old.junctionTargetOf,record.anchors.at(-1),old.junctionTargetStation]]){
                if(!hostId)continue;
                const host=a.paintCurves.find(w=>w.id===hostId);
                if(!host?.profile?.dryStone||!checkSeat(host,host,tip,station))
                    throw new Error('This change would pull the T-junction out of its saved seat.');
            }
        }
    }
    // Use the saved branch identity, not an incoming command field.
    if (profile.dryStone) planDryStoneTapers(record.anchors,Boolean(record.closed),record.shapePreset,profile.dryStone,{compact:!!old?.junctionStubOf});
    let next = updateAssignment(state, 'paintCurves', q.id, layerId);
    let junctionStub;
    if (openedLoop && loopCut.stubId !== undefined) {
        const id=loopCut.stubId;
        if (!validToken(id) || a.paintCurves.some(c=>c.id===id) || dryStoneGuideCount(a)>=DRY_STONE_GUIDE_LIMIT)
            throw new Error('Could not reserve an editable wall for the T stub.');
        const stub=planDryStoneTStub(a,old,openedLoop,anchors,id,true,loopCut.stubBearing,loopCut.stubLength);
        junctionStub={...stub,anchors:validateAnchors(a,stub.anchors,false),version:q.version,texture:record.texture,
            radius,strength,runs:[],featureKind:'palisade',authoringOnly:true};
        next=updateAssignment(next,'paintCurves',id,layerId);
    }
    const writeWall = saved => {
        a.paintCurves = old ? a.paintCurves.map(x => x===old ? saved : x) : [...a.paintCurves,saved];
        if (junctionStub) a.paintCurves.push(junctionStub);
    };
    if (palisade && !profile.dryStone) {
        if (q.generate !== true) throw new Error('Palisade Apply must explicitly generate placeable Things');
        if (profile.palisade?.berm || old?.generation?.heights) writable(state.layers.find(l => l.id === 'base'));
        const owned = ownedPalisade(a, old);
        for (const t of owned.members) writable(entityLayer(a, 'things', t.id));
        const plan = preparePalisade(a, old, record, doc.originals, doc.leanOptions);
        // The target's stable tags must not collide with native originals.
        const nativeTags = new Set((doc.originals ?? []).map(t => String(t.tag ?? '').toLowerCase()));
        if (plan.members.some(t => nativeTags.has(t.tag))) throw new Error('Palisade tag collides with an imported original');
        // Previous semantics: remove the old members' assignments; upsert
        // the new IDs in order, then validate the complete state once. Avoid
        // hundreds of increasingly expensive full-state validations per fence.
        const removed = new Set(owned.members.map(t => t.id));
        const remaining = new Set(plan.members.map(t => t.id));
        const assignments = next.assignments.flatMap(x => {
            if (x.collection !== 'things' || x.areaId !== undefined) return [x];
            if (removed.has(x.id)) return [];
            return [remaining.delete(x.id) ? { ...x, layerId } : x];
        });
        for (const id of remaining) assignments.push({ collection: 'things', id, layerId });
        const nextState = validateAuthoringLayers({ ...next, assignments });
        return () => {
            plan.apply();
            a.paintCurves = old ? a.paintCurves.map(x => (x === old ? plan.record : x)) : [...a.paintCurves, plan.record];
            a.authoringLayers = nextState;
        };
    }
    if(hasWallFeatures(profile.dryStone)||hasWallFeatures(old?.profile.dryStone)) {
        const plan=prepareDryStoneGateAttachment(doc,old,record);
        let nextState=next;
        for(const t of plan.owned){writable(entityLayer(a,'things',t.id));nextState=updateAssignment(nextState,'things',t.id,null);}
        for(const t of plan.members)nextState=updateAssignment(nextState,'things',t.id,layerId);
        return ()=>{
            plan.apply();
            writeWall(record);
            a.authoringLayers=nextState;
        };
    }
    // No paint is explicit: restore still-owned underlay, but retain the design.
    // An old design is never baked just by opening or loading the map.
    const generate = terrain ? profile.paintMaterial !== null || profile.cliffGeometry === true : q.generate === true || !!old?.generation;
    if (terrain && q.generate === true && !generate) throw new Error('Select a terrain paint material before generation');
    if (generate || old?.generation) writable(state.layers.find(l => l.id === 'base'));
    delete record.generation;
    const generation = generate || old?.generation ? prepareAuthoringGeneration(a, old, generate ? record : null) : null;
    const saved = generation?.record ?? record;
    return () => {
        generation?.apply();
        writeWall(saved);
        a.authoringLayers = next;
    };
}
export function guardLayerCommand(doc, c) {
    const a = doc.area;
    if (c.type === 'properties' && Object.hasOwn(c, 'waterfall')) {
        for (const id of ['base', 'water']) {
            const layer = stateOf(a).layers.find(l => l.id === id);
            writable(layer);
            if (layer.enabled === false) throw new Error('Layer is disabled');
        }
        return;
    }
    if ((c.legacyPurge || c.conversion) && a.paintCurves.some(curve => curve.generation))
        throw new Error('Delete generated features before legacy purge or road conversion; their native underlay must be preserved.');
    // Group moves carry the spine via prepareGroupMove. Deletion/ungrouping
    // must go through the spline; property edits are detected on regeneration.
    if (
        ['remove', 'group'].includes(c.type) &&
        a.paintCurves.some(
            curve =>
                curve.generation?.kind === 'palisade' &&
                ((c.id === curve.generation.groupId && c.action !== 'rename') ||
                    curve.generation.members.some(
                        t =>
                            c.identity === 'thing:' + t.id ||
                            (Array.isArray(c.members) && c.members.some(m => m.identity === 'thing:' + t.id)),
                    )),
        )
    )
        throw new Error('Move or delete the owned palisade through its saved spline.');
    if (['move','edit','remove','group','group-transform'].includes(c.type)) {
        const ids=new Set([c.identity,...(Array.isArray(c.members)?c.members.map(m=>m?.identity):[]),
            ...(Array.isArray(c.expectedMembers)?c.expectedMembers:[])]);
        for(const curve of a.paintCurves.filter(x=>hasWallFeatures(x.profile?.dryStone))) {
            const groups=a.groups.filter(g=>wallFeatureGroupIds(curve).includes(g.id));
            if(groups.some(group=>c.id===group.id||group.members.some(key=>ids.has(key))))
                throw new Error('Move, change or remove an attached dry-stone gate through its saved wall spline.');
        }
    }
    if (!a.authoringLayers) return;
    if (c.type === 'properties' && Object.hasOwn(c, 'layerOperation')) return;
    if (c.legacyPurge && a.authoringLayers.layers.some(l => !l.visible || l.locked))
        throw new Error('Unlock and show all layers before legacy purge');
    if (c.type === 'brush' && (c.curve?.authoringOnly || a.paintCurves.some(x => x.id === c.curve?.id && x.authoringOnly))) return;
    if (['terrain', 'brush', 'water', 'room', 'ramp', 'descent', 'entrance'].includes(c.type))
        writable(stateOf(a).layers.find(l => l.id === 'base'));
    if (['create', 'scatter', 'building-place', 'building-remove'].includes(c.type)) {
        const layer = stateOf(a).layers.find(l => l.id === 'objects');
        writable(layer);
        if (['building-place', 'building-remove'].includes(c.type) && layer.enabled === false) throw new Error('Layer is disabled');
    }
    if (c.type === 'scatter' && ['remove', 'erase'].includes(c.action))
        for (const o of a.objects)
            if (
                dm.hypot(o.x - c.x, o.y - c.y) <= c.radius &&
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
