// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { api } from './api.js';
import { SPACING } from './area.js';
import { planDryStoneFeatures } from './dry-stone-gate-insert.js';
import { featurePolicy, attachedWallFeatures, wallFeatureGroupId, wallFeatureGroupIds } from './dry-stone-features.js';

// Private level 4-ft accessory catalogue. These rows come from the measured
// combined QA overlay, not the earlier standalone prototype's numeric rows.
// Frame and door are co-located grade roots. +X along wall, +Y swing/approach.
const prop = (ref, row) => ({ kind: 'placeable', ref, row });
const leaf = (ref, row) => ({ kind: 'door', ref, row });
const arch = prop('fx_dwga_arch', 17335), jambs = prop('fx_dwga_jambs', 17336), piers = prop('fx_dwga_piers', 17337);
export const WALL_FLANK = prop('fx_dwga_wall4', 17338);
const visual = (label, icon, part, bounds, note) => ({ label, icon, parts: [part], bounds, note, use: 'visual' });
const gate = (label, icon, frame, door, hingeY) => ({
    label, icon, parts: [frame, door], bounds: [-1.40, -.45, 1.40, hingeY + 1.66],
    hinge: [-.81026, hingeY], supportsFlanks: true, use: 'gate',
    note: 'Frame and native door. Opens 90° toward the left of the drawn direction. Right-click the gate to preview its swing.',
});
export const WALL_ACCESSORIES = Object.freeze({
    'wall-taper': visual('Tapered end', 'wall-taper', prop('fx_dst_taper02', 17333), [0, -.34, 1.56, .34],
        'A 1.56 m descending end, tapering along the drawn direction. Visual only; no wall is attached.'),
    'wall-squeeze': visual('Squeeze stile', 'wall-squeeze', prop('fx_dst_squeeze', 17331), [-.559, -.46, .559, .46],
        'Cuts a 1.118 m opening for the stile. The narrowest gap between its stones is 0.374 m; creature clearance is unverified.'),
    'wall-ladder': visual('Timber ladder stile', 'wall-ladder', prop('fx_dst_timber', 17334), [-.437, -1.258, .437, 1.258],
        'Visual only. Native climbing and traversal are not supported; intact wall not added.'),
    'wall-steps': visual('Stone step stile', 'wall-steps', prop('fx_dst_stonestep', 17332), [-.744, -1.053, .744, 1.051],
        'Visual only. The deck is 0.72 m wide; native step traversal is not verified.'),
    'wall-field': gate('Wooden field gate', 'wall-gate-wood', jambs, leaf('fx_dwga_oak', 3215), .135),
    'wall-garden': gate('Wooden garden gate', 'wall-gate-picket', jambs, leaf('fx_dwga_slats', 3216), .135),
    'wall-iron': gate('Iron gate on stone piers', 'wall-gate-iron', piers, leaf('fx_dwga_iron', 3214), 0),
    'wall-arch-timber': gate('Arched timber gate', 'wall-gate-arch-wood', arch, leaf('fx_dwga_ad', 3212), .375),
    'wall-arch-iron': gate('Arched iron gate', 'wall-gate-arch-iron', arch, leaf('fx_dwga_ai', 3213), .375),
    'wall-open-arch': { label: 'Open stone arch', icon: 'wall-open-arch', parts: [arch], bounds: [-1.40, -.44, 1.40, .45], use: 'frame',
        note: 'Replaces a wall section with a native stone arch and an open passage.' },
});
const refByBlueprint = new Map([...Object.values(WALL_ACCESSORIES).flatMap(spec => spec.parts), WALL_FLANK].map(part => [part.ref, part]));
export const isWallAccessoryBlueprint = ref => refByBlueprint.has(ref);
const gateLeaves = new Map(Object.values(WALL_ACCESSORIES).filter(spec=>spec.use==='gate')
    .map(spec=>[spec.parts.find(p=>p.kind==='door').ref,spec.hinge]));
const gateFrames = new Set(Object.values(WALL_ACCESSORIES).filter(spec=>spec.use==='gate')
    .flatMap(spec=>spec.parts.filter(p=>p.kind==='placeable').map(p=>p.ref)));
export const wallGateHinge = model => gateLeaves.get(model);
export const isWallGateFrame = model => gateFrames.has(model);
export const wallAccessoryChoices = Object.entries(WALL_ACCESSORIES).map(([id, type]) => [id, type.label, type.icon]);
export function wallAccessory(id) {
    return Object.hasOwn(WALL_ACCESSORIES, id) ? WALL_ACCESSORIES[id] : null;
}

// Check the active workspace afresh for placement and Apply. Thumbnail lookup
// is cached and cannot distinguish an unavailable workspace from missing stock.
export async function checkWallFeatureModels(choices) {
    const parts = new Map();
    for (const choice of choices)
        for (const part of wallAccessory(choice).parts) parts.set(part.ref, part);
    await Promise.all([...parts.values()].map(async ({kind, ref}) => {
        const response = await api('/api/blueprint-model?kind=' + kind + '&resref=' + encodeURIComponent(ref));
        if (!response.ok) throw new Error(`Cannot resolve ${kind} ${ref} in this workspace (HTTP ${response.status}).`);
        const {model} = await response.json();
        if (model !== ref) throw new Error(`${ref} resolves to ${model || 'no model'}; this attachment requires the measured ${ref} model.`);
    }));
}

export function wallAccessoryFootprint(spec, flanks = false) {
    const [x0, y0, x1, y1] = spec.bounds;
    // Fitted flanks are a matched pair only. These bounds enclose the
    // baked ±3.735 m roots and their measured 4.8 m controls without scaling.
    return flanks ? [-6.18, Math.min(-.43, y0), 6.18, Math.max(.43, y1)] : [x0, y0, x1, y1];
}
const EPS = 0.001;
export function wallAccessoryPlacement(area, id, x, y, bearing, flanks = false, allowUneven = false, attachedInterior = false) {
    const spec = wallAccessory(id);
    if (!spec || (flanks && !spec.supportsFlanks)) throw new Error('This Wall accessory has no verified matching native wall sections.');
    if (area.canvas || (area.enclosed() && !(attachedInterior && area.kind === 'interior')) || ![x,y,bearing].every(Number.isFinite) || Math.abs(bearing) > 2 * Math.PI)
        throw new Error('Wall accessories require a level, outdoor single area and a valid direction.');
    const c = dm.cos(bearing), s = dm.sin(bearing);
    const [x0, y0, x1, y1] = wallAccessoryFootprint(spec, flanks);
    const toWorld = (u,v) => ({ x: x+c*u-s*v, y: y+s*u+c*v });
    if (x < 0 || y < 0 || x > area.sizeX || y > area.sizeY)
        throw new Error('The Wall accessory centre is outside this area.');
    const grade = area.floorAt(x,y), tolerance=featurePolicy(id)?.levelTolerance??EPS;
    let relief = 0;
    const nx = Math.ceil((x1-x0)/(SPACING/2)), ny = Math.ceil((y1-y0)/(SPACING/2));
    for (let j=0;j<=ny;j++) for (let i=0;i<=nx;i++) {
        const p = toWorld(x0+(x1-x0)*i/nx,y0+(y1-y0)*j/ny);
        if (p.x < 0 || p.y < 0 || p.x > area.sizeX || p.y > area.sizeY)
            throw new Error('The accessory, swing or matching wall exceeds the area boundary.');
        const sample = area.floorAt(p.x,p.y);
        if ((!allowUneven && !area.firmAt(p.x,p.y)) || !Number.isFinite(sample))
            throw new Error('The accessory and its approaches need firm, surveyed terrain.');
        relief = Math.max(relief, Math.abs(sample-grade));
        if (!allowUneven && relief > tolerance)
            throw new Error('Use flat, dry ground (level to 1 mm) for this 4-ft Wall accessory and its approaches.');
    }
    const pieces = spec.parts.map(part => ({ ...part, x, y, bearing }));
    if (flanks) for (const u of [-3.735,3.735]) pieces.push({ ...WALL_FLANK, ...toWorld(u,0), bearing });
    return { grade, relief, pieces, contains(p) {
        const dx=p.x-x, dy=p.y-y, u=c*dx+s*dy, v=-s*dx+c*dy;
        return u>x0 && u<x1 && v>y0 && v<y1;
    } };
}

export function prepareWallAccessory(doc, c) {
    const a = doc.area, q = c.wallAccessory;
    if (doc.readOnly || a.readOnly || Object.keys(c).some(k => !['type','kind','wallAccessory'].includes(k)) ||
        !q || typeof q !== 'object' || Object.keys(q).some(k => !['id','choice','x','y','bearing','flanks'].includes(k)) ||
        !/^wallqa-[a-f0-9-]{36}$/.test(q.id) || typeof q.flanks !== 'boolean')
        throw new Error('Invalid Wall accessory command');
    const { pieces, contains } = wallAccessoryPlacement(a,q.choice,q.x,q.y,q.bearing,q.flanks);
    if (a.groups.some(g => g.id === q.id)) throw new Error('This Wall accessory was already placed.');
    if (doc.objects().some(o => contains(o))) throw new Error('Clear existing objects from the accessory and its swing area first.');
    const start = a.nextThingId;
    if (!Number.isSafeInteger(start) || start < 1 || start + pieces.length > 0xffffffff || a.things.some(t => t.id >= start))
        throw new Error('Invalid Wall accessory allocation.');
    const tags = new Set(doc.objects().map(t => String(t.tag ?? '').toLowerCase()));
    const members = pieces.map((part,i) => {
        const id = start+i, tag = 'fx_wallqa_'+id;
        if (tags.has(tag)) throw new Error('A Wall accessory tag is already in use.');
        return { id, tag, kind:part.kind, blueprint:part.ref, x:part.x, y:part.y, bearing:part.bearing, vars:[], fields:{} };
    });
    return () => {
        a.things = [...a.things,...members];
        a.nextThingId = start+members.length;
        if (members.length > 1) {
            a.groupPolicy = 'finux-guarded';
            a.groups = [...a.groups,{ id:q.id, name:wallAccessory(q.choice).label+(q.flanks?' with 4-ft walls':''), members:members.map(t=>'thing:'+t.id) }];
        }
    };
}


export const dryStoneGateChoices = wallAccessoryChoices.filter(([id]) => featurePolicy(id)?.native);
export const dryStoneGateGroupId = wallFeatureGroupId;
export { wallFeatureGroupIds };

export function dryStoneFeaturePlacement(area, record) {
    const profile=record.profile.dryStone;
    const plan=planDryStoneFeatures({...record,profile},(x,y)=>area.floorAt(x,y));
    const features=plan.features.map(f=>({...f,...wallAccessoryPlacement(area,f.choice,f.centre.x,f.centre.y,f.bearing,false,true,area.kind==='interior'),
        bounds:wallAccessory(f.choice).bounds,clearHalf:featurePolicy(f.choice).clearHalf}));
    // Adjacent stations alone cannot detect a swing that overlaps another
    // feature on a returning curve. Check actual oriented footprints as well.
    const corners=f=>{const [x0,y0,x1,y1]=f.bounds,c=dm.cos(f.bearing),s=dm.sin(f.bearing);
        return [[x0,y0],[x1,y0],[x1,y1],[x0,y1]].map(([x,y])=>[f.centre.x+c*x-s*y,f.centre.y+s*x+c*y]);};
    const overlap=(a,b)=>[a,b].every(p=>[0,1].every(i=>{
        const u=p[i],v=p[i+1],axis=[u[1]-v[1],v[0]-u[0]];
        const range=q=>q.map(x=>x[0]*axis[0]+x[1]*axis[1]);
        const r=range(a),t=range(b);return Math.min(Math.max(...r),Math.max(...t))-Math.max(Math.min(...r),Math.min(...t))>1e-8;
    }));
    for(let i=0;i<features.length;i++)for(let j=0;j<i;j++)if(overlap(corners(features[i]),corners(features[j])))
        throw new Error('Gate footprints or swing areas overlap.');
    return {...plan,features};
}
// Single-gate compatibility for existing callers/tests.
export function dryStoneGatePlacement(area, record) {
    const plan=dryStoneFeaturePlacement(area,record);
    return {...plan.features[0],courses:plan.courses};
}
function ownedFeature(area, record, feature) {
    const matches=area.groups.filter(g=>g.id===wallFeatureGroupId(record.id,feature.id,feature.choice));
    if(matches.length!==1)throw new Error('The saved gate group and wall no longer agree.');
    const group=matches[0],owned=group.members.map(key=>area.things.find(t=>'thing:'+t.id===key));
    const parts=wallAccessory(feature.choice)?.parts;
    if(!parts||owned.length!==parts.length||new Set(group.members).size!==parts.length||
        parts.some(p=>!owned.some(t=>t?.blueprint===p.ref&&t.kind===p.kind))||
        area.groups.some(g=>g!==group&&g.members.some(key=>group.members.includes(key))))
        throw new Error('The saved gate frame or leaf is missing or does not match its wall.');
    return owned;
}
export function ownedDryStoneGate(area,record){
    const features=attachedWallFeatures(record.profile.dryStone);
    if(!features.length&&area.groups.some(g=>g.id===wallFeatureGroupId(record.id)))throw new Error('The saved gate group and wall no longer agree.');
    return features.flatMap(f=>ownedFeature(area,record,f));
}
export function verifyDryStoneGate(area, record) {
    const plan=dryStoneFeaturePlacement(area,record), features=attachedWallFeatures(record.profile.dryStone);
    return features.flatMap(f=>{
        const owned=ownedFeature(area,record,f),{pieces}=plan.features.find(p=>p.id===f.id);
        if(pieces.some(p=>!owned.some(t=>t.blueprint===p.ref&&t.kind===p.kind&&
            dm.hypot(t.x-p.x,t.y-p.y)<=.001&&Math.abs(dm.atan2(dm.sin(t.bearing-p.bearing),dm.cos(t.bearing-p.bearing)))<=.001&&
            (t.zOffset??0)===0&&t.z===undefined)))throw new Error('The saved gate pose does not match its wall. Apply the wall again before export.');
        return owned;
    });
}
export function prepareDryStoneGateAttachment(doc,old,record){
    const a=doc.area, prior=attachedWallFeatures(old?.profile?.dryStone), features=attachedWallFeatures(record?.profile?.dryStone);
    const oldGroups=new Set(wallFeatureGroupIds(old)), nextGroups=new Set(wallFeatureGroupIds(record));
    if([...nextGroups].some(id=>!/^[-a-zA-Z0-9_]{1,80}$/.test(id)||(!oldGroups.has(id)&&a.groups.some(g=>g.id===id))))
        throw new Error('Wall feature group identity is invalid or already used.');
    const previous=new Map(prior.map(f=>[f.id,ownedFeature(a,old,f)]));
    const owned=[...previous.values()].flat(),oldIds=new Set(owned.map(t=>t.id));
    const members=[], groups=[], tags=new Set(doc.objects().map(t=>String(t.tag??'').toLowerCase()));
    let next=a.nextThingId;
    const plan=features.length?dryStoneFeaturePlacement(a,record):{features:[]};
    for(const f of features){
        const {pieces,contains}=plan.features.find(p=>p.id===f.id);
        if(doc.objects().some(o=>contains(o)&&!(o.identity?.startsWith('thing:')&&oldIds.has(o.id))))
            throw new Error('Clear existing objects from the gate opening and swing area.');
        const reused=new Set(), parts=pieces.map(piece=>{
            const before=(previous.get(f.id)??[]).find(t=>!reused.has(t.id)&&t.blueprint===piece.ref&&t.kind===piece.kind);
            if(before){reused.add(before.id);return {...before,x:piece.x,y:piece.y,bearing:piece.bearing};}
            if(!Number.isSafeInteger(next)||next<1||next>=0xffffffff||a.things.some(t=>t.id===next))throw new Error('Invalid attached gate allocation.');
            const id=next++,tag='fx_wallqa_'+id;
            if(tags.has(tag))throw new Error('A gate tag is already in use.');tags.add(tag);
            return {id,tag,kind:piece.kind,blueprint:piece.ref,x:piece.x,y:piece.y,bearing:piece.bearing,vars:[],fields:{}};
        });
        members.push(...parts);groups.push({id:wallFeatureGroupId(record.id,f.id,f.choice),name:wallAccessory(f.choice).label+' · attached wall feature',members:parts.map(t=>'thing:'+t.id)});
    }
    return {owned,members,apply(){
        const byId=new Map(members.map(t=>[t.id,t]));
        a.things=a.things.flatMap(t=>oldIds.has(t.id)?(byId.has(t.id)?[byId.get(t.id)]:[]):[t]);
        a.things.push(...members.filter(t=>!oldIds.has(t.id)));a.nextThingId=next;
        const byGroup=new Map(groups.map(g=>[g.id,g]));
        a.groups=a.groups.flatMap(g=>oldGroups.has(g.id)?(byGroup.has(g.id)?[byGroup.get(g.id)]:[]):[g]);
        a.groups.push(...groups.filter(g=>!oldGroups.has(g.id)));
        if(groups.length)a.groupPolicy='finux-guarded';
    }};
}
