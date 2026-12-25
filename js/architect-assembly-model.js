// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import {assemblyRegistry,readAssemblyRecord,writeAssemblyRecord} from './assembly-components.js';

export const snapDefaults=Object.freeze({resize:.25,hotspot:.25,join:1});
export const primitives=Object.freeze({
    block:{label:'Block',width:4,depth:3,height:2.5,fields:['width','depth','height']},
    cube:{label:'Cube',width:2,depth:2,height:2,fields:['height']},
    wedge:{label:'Wedge',width:4,depth:3,height:2,fields:['width','depth','height']},
    cylinder:{label:'Cylinder',width:2,depth:2,height:2.5,fields:['radius','height']},
    cone:{label:'Cone',width:2,depth:2,height:2.5,fields:['radius','height']},
    pyramid:{label:'Pyramid',width:3,depth:3,height:2.5,fields:['width','depth','height']},
    prism:{label:'Triangular Prism',width:4,depth:4,height:2,fields:['width','depth','height']},
    sphere:{label:'Sphere',width:2,depth:2,height:2,fields:['radius']},
});
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const eps=1e-6;
const axes=['X','Y','Z'];
const classId=kind=>'finux.geometry.'+kind;
const registry=assemblyRegistry();
export function roundStep(value,step){return Math.round(value/step)*step;}
export function snapSettings(value={}) {
    return Object.fromEntries(Object.entries(snapDefaults).map(([k,v])=>[k,finite(value?.[k],.05,4)?value[k]:v]));
}
export function partGeometry(part) {return registry.inspect(part);}
for(const [kind,spec] of Object.entries(primitives))registry.register(classId(kind),1,part=>{
    const {width,depth,height}=part.geometry??{}, at=part.pose;
    if(![width,depth,height].every(v=>finite(v,.05,100))||!Array.isArray(at)||at.length!==3||
        !at.every(v=>finite(v,-500,500))||(at[1]<0&&part.belowGrade!==true)||at[1]+height>500||
        (['cube','cone','cylinder','sphere'].includes(kind)&&Math.abs(width-depth)>eps)||
        (['cube','sphere'].includes(kind)&&Math.abs(width-height)>eps))return null;
    const half=[width/2,height/2,depth/2],center=[at[0],at[1]+height/2,at[2]];
    const disk=['cylinder','cone'].includes(kind);
    const supported=kind==='block'||kind==='cube'?['X-','X+','Y-','Y+','Z-','Z+']:
        kind==='cylinder'?['Y-','Y+']:kind==='wedge'?['Y-','Z+']:kind==='sphere'?[]:['Y-'];
    const ports=supported.map(id=>{
        const axis=axes.indexOf(id[0]),sign=id[1]==='+'?1:-1,tangents=[0,1,2].filter(a=>a!==axis);
        const point=[...center];point[axis]+=sign*half[axis];
        return {id,axis,sign,tangents,point,radii:tangents.map(i=>half[i]),disk};
    });
    return {kind,label:spec.label,fields:spec.fields,half,center,ports};
});
export function createPrimitive(kind,pose,id=crypto.randomUUID(),{belowGrade=false}={}){
    if(!Object.hasOwn(primitives,kind))throw Error('Choose a supported primitive.');
    const {width,depth,height}=primitives[kind];
    const result={envelopeVersion:1,id,classId:classId(kind),version:1,geometry:{width,depth,height},pose:[...pose],...(belowGrade&&pose[1]<0?{belowGrade:true}:{})};
    if(!partGeometry(result))throw Error('Place within the assembly grid.');
    return result;
}
export function resizedPrimitive(part,field,value,step){
    if(part?.locked)throw Error('Unlock this piece to resize it.');
    const spec=partGeometry(part);
    if(!spec||(!spec.fields.includes(field)&&field!=='scale')||!finite(value,.05,100))throw Error('Enter a positive dimension.');
    const next=structuredClone(part), g=next.geometry;
    if(field==='scale') for(const key of ['width','depth','height'])g[key]*=value;
    else if(field==='radius'){
        g.width=g.depth=2*Math.max(step,roundStep(value,step));
        if(spec.kind==='sphere')g.height=g.width;
    }
    else {
        g[field]=Math.max(step,roundStep(value,step));
        if(spec.kind==='cube')g.width=g.depth=g.height;
    }
    if(!partGeometry(next))throw Error('The dimensions are outside the supported range.');
    return next;
}
export function overlaps(a,b){
    const ga=partGeometry(a),gb=partGeometry(b);
    return ga&&gb&&ga.center.every((v,i)=>Math.abs(v-gb.center[i])<ga.half[i]+gb.half[i]-eps);
}
const opposite=(port,target)=>port.axis===target.axis&&port.sign===-target.sign;
export function facePoint(port,point,step){
    const out=[...port.point];
    for(const [i,t] of port.tangents.entries()){
        const max=step*Math.floor((port.radii[i]+eps)/step);
        out[t]+=Math.min(max,Math.max(-max,roundStep(point[t]-port.point[t],step)));
    }
    if(port.disk&&dm.hypot(...port.tangents.map(t=>out[t]-port.point[t]))>port.radii[0]+eps)return [...port.point];
    return out;
}
// A hovered face supplies intent. A free ghost can otherwise magnetically
// join nearby side faces. Circles and rectangular caps use the same surface rule.
export function fitPrimitive(part,parts,settings,targetHint=null){
    const moving=partGeometry(part); if(!moving)return null;
    const neighbors=parts.filter(p=>p.id!==part.id);
    let best=null, score=Infinity;
    for(const host of neighbors)for(const target of partGeometry(host)?.ports??[]){
        if(!targetHint&&settings.excludeHost===host.id)continue;
        if(targetHint&&(targetHint.host!==host.id||targetHint.port!==target.id))continue;
        if(!targetHint&&target.axis===1)continue;
        for(const port of moving.ports.filter(p=>opposite(p,target))){
            const distance=Math.abs(port.point[target.axis]-target.point[target.axis]);
            if(distance>=settings.join-eps)continue;
            const point=targetHint?.point??port.point;
            if(!targetHint&&target.tangents.some((t,i)=>Math.abs(point[t]-target.point[t])>=target.radii[i]+port.radii[i]-eps))continue;
            const hot=facePoint(target,point,settings.hotspot);
            if(target.disk&&port.disk&&dm.hypot(...target.tangents.map(t=>hot[t]-target.point[t]))+port.radii[0]>target.radii[0]+eps&&target.axis===1){
                for(const t of target.tangents)hot[t]=target.point[t];
            }
            const delta=port.point.map((v,i)=>hot[i]-v);
            // Upright sides keep the chosen plane rather than lifting the part.
            if(target.axis!==1&&(!targetHint||settings.keepElevation)){
                const i=target.tangents.indexOf(1);
                if(Math.abs(port.point[1]-target.point[1])>=target.radii[i]+port.radii[i]-eps)continue;
                delta[1]=0;
            }
            const next={...part,pose:part.pose.map((v,i)=>v+delta[i])};
            const rank=dm.hypot(...delta);
            if(rank<score&&partGeometry(next)&&(settings.intersections||!neighbors.some(n=>overlaps(next,n)))){
                score=rank;best={part:next,anchor:{host:host.id,hostFace:target.id,face:port.id},hotspot:hot,port:target};
            }
        }
    }
    if(best)return best;
    if(targetHint||(!settings.intersections&&neighbors.some(n=>overlaps(part,n))))return null;
    return {part:{...part,anchor:null},anchor:null};
}
export function keepJoinedContacts(parts){
    return parts.map(part=>{
        const a=part.anchor;
        if(!a)return part;
        const host=partGeometry(parts.find(p=>p.id===a.host))?.ports.find(p=>p.id===a.hostFace);
        const own=partGeometry(part)?.ports.find(p=>p.id===a.face);
        const valid=host&&own&&opposite(host,own)&&
            Math.abs(host.point[host.axis]-own.point[host.axis])<eps&&
            host.tangents.every((axis,i)=>Math.abs(host.point[axis]-own.point[axis])<host.radii[i]+own.radii[i]-eps);
        return valid?part:{...part,anchor:null};
    });
}
export function writeGeometryDraft(parts) {
    return writeAssemblyRecord({schema:'finux.geometry-assembly/v1',parts});
}
export function readGeometryDraft(raw){
    const value=readAssemblyRecord(raw);
    if(value?.schema!=='finux.geometry-assembly/v1'||!Array.isArray(value.parts)||value.parts.length>300||
        new Set(value.parts.map(p=>p?.id)).size!==value.parts.length)
        throw Error('Unsupported or duplicate assembly records.');
    return value.parts;
}

export function placementOnGrid(point,elevation,spacing,{belowGrade=false}={}) {
    if(!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite)||
        !finite(elevation,belowGrade?-120:0,120)||!finite(spacing,.05,4))return null;
    const at=[roundStep(point[0],spacing),Math.max(-120,Math.min(120,roundStep(elevation,spacing))),roundStep(point[2],spacing)];
    return at.every(v=>Math.abs(v)<=120)?at:null;
}

// Cardinal positions are world-space: north is -Z. Aligning only changes X/Z.
export const alignmentLabels=Object.freeze({
    center:'Center on target',north:'North edge',south:'South edge',west:'West edge',east:'East edge',
});
const overlapXZ=(a,b)=>[0,2].reduce((area,i)=>area*Math.max(0,Math.min(
    a.center[i]+a.half[i],b.center[i]+b.half[i])-Math.max(a.center[i]-a.half[i],b.center[i]-b.half[i])),1);
export function supportingPrimitive(part,parts){
    const g=partGeometry(part);
    if(!g)return null;
    const supports=parts.filter(p=>p.id!==part.id).flatMap(p=>{
        const below=partGeometry(p);
        if(!below||!below.ports.some(f=>f.id==='Y+')||Math.abs(below.center[1]+below.half[1]-part.pose[1])>eps)return [];
        const area=overlapXZ(g,below);
        return area>eps?[{p,area}]:[];
    }).sort((a,b)=>b.area-a.area||a.p.id.localeCompare(b.p.id));
    return supports[0]?.p??null;
}
export function alignPrimitive(part,host,mode,parts,{intersections=false}={}){
    if(part?.locked)throw Error('Unlock this piece to align it.');
    const a=partGeometry(part),b=partGeometry(host);
    if(!a||!b||part.id===host.id||!Object.hasOwn(alignmentLabels,mode))throw Error('Choose a different placed piece to align to.');
    const pos=[...part.pose];
    if(mode==='center'){pos[0]=b.center[0];pos[2]=b.center[2];}
    else{
        const axis=mode==='north'||mode==='south'?2:0, sign=mode==='north'||mode==='west'?-1:1;
        pos[axis]=b.center[axis]+sign*(b.half[axis]-a.half[axis]);
    }
    const next={...part,pose:pos,anchor:part.anchor??null};
    if(!partGeometry(next)||(!intersections&&parts.some(other=>other.id!==part.id&&overlaps(next,other))))throw Error('That alignment would overlap another piece.');
    const below=supportingPrimitive(next,parts);
    if(below?.id===host.id&&a.ports.some(f=>f.id==='Y-'))next.anchor={host:host.id,hostFace:'Y+',face:'Y-'};
    return next;
}
