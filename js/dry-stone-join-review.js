// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { planDryStoneTapers } from './dry-stone-tapers.js';
import { dryStonePath } from './dry-stone-path.js';
import { attachedWallFeatures } from './dry-stone-features.js';
import { planDryStoneSplineJunction, splineJunctionSeat } from './dry-stone-spline-junction.js';

const range = .32, ambiguity = .04, cached = new WeakMap();
const distance = (a,b)=>dm.hypot(a.x-b.x,a.y-b.y);
export function wallJoinPath(wall) {
    if(!wall?.profile?.dryStone)return null;
    const signature=JSON.stringify([wall.anchors,wall.closed,wall.shapePreset,wall.profile.dryStone.cornerRadius]);
    const previous=cached.get(wall);
    if(previous?.signature===signature)return previous.entry;
    let entry = null;
    try {
        const path=dryStonePath(wall.anchors,!!wall.closed,wall.shapePreset,wall.profile.dryStone.cornerRadius);
        const xs=path.samples.map(p=>p.x),ys=path.samples.map(p=>p.y);
        entry={path,bounds:[Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)]};
    } catch { /* Broken or non-wall records do not advertise join candidates. */ }
    cached.set(wall,{signature,entry});
    return entry;
}
export function wallJoinReview(walls, selected) {
    const edges=new Map(walls.map(w=>[w.id,new Set()]));
    const byId=new Map(walls.map(w=>[w.id,w]));
    // Only count a persisted reference when its actual seat still agrees with
    // the guide. Older loop cuts have no station and must use the projection.
    const linked=(branch,end)=>{
        const host=byId.get(end?branch.junctionTargetOf:branch.junctionStubOf);
        if(!host||host.id===branch.id||branch.closed)return false;
        const path=wallJoinPath(host)?.path, tip=branch.anchors.at(end?-1:0);
        if(!path||!tip)return false;
        const station=end?branch.junctionTargetStation:branch.junctionStation;
        if(station===undefined)return path.project(tip).distance<.015;
        return Number.isFinite(station)&&station>=0&&station<=1&&distance(path.at(station*path.length),tip)<.015;
    };
    for(const w of walls)for(const end of [0,1]){
        if(!linked(w,end))continue;
        const host=end?w.junctionTargetOf:w.junctionStubOf;
        edges.get(w.id).add(host); edges.get(host).add(w.id);
    }
    const group=new Set([selected.id]), queue=[selected.id];
    for(let i=0;i<queue.length;i++)for(const next of edges.get(queue[i])??[]){
        if(!group.has(next)){group.add(next);queue.push(next);}
    }
    const endpoints=selected.closed||selected.anchors.length<2?[]:[0,1].map(end=>{
        const point=selected.anchors[end?selected.anchors.length-1:0],host=end?selected.junctionTargetOf:selected.junctionStubOf;
        if(linked(selected,end))return {end,point,state:'linked',host};
        if(host)return {end,point,state:'stale',host};
        const candidates=[];
        for(const wall of walls){
            if(wall.id===selected.id)continue;
            const entry=wallJoinPath(wall);
            if(!entry)continue;
            const [x0,x1,y0,y1]=entry.bounds;
            if(point.x<x0-range||point.x>x1+range||point.y<y0-range||point.y>y1+range)continue;
            const hit=entry.path.project(point);
            const atEnd=!entry.path.closed&&Math.min(hit.station,entry.path.length-hit.station)<.55;
            if(hit.distance<=range)candidates.push({id:wall.id,atEnd,fraction:hit.fraction,distance:hit.distance,point:entry.path.at(hit.station)});
        }
        candidates.sort((a,b)=>a.distance-b.distance);
        const [candidate,second]=candidates;
        return {end,point,state:candidate?'missed':'open',
            ...(candidate&&{candidate}),
            ...(second&&second.distance-candidate.distance<ambiguity&&{ambiguous:true})};
    });
    return {group,endpoints};
}
export function planWallJoinRepair(area,wall,end,hostId) {
    if(![0,1].includes(end)||wall.closed||wall.fill||wall.anchors.length!==2||
        wall.shapePreset!=='open-polyline'||attachedWallFeatures(wall.profile.dryStone).length)
        throw new Error('Repair is available for a straight two-point wall without openings.');
    if((area.paintCurves??[]).some(w=>w.junctionStubOf===wall.id||w.junctionTargetOf===wall.id))
        throw new Error('Repair the attached branches before joining their host.');
    const walls=area.paintCurves.filter(w=>w.profile?.dryStone);
    const ends=wallJoinReview(walls,wall).endpoints;
    const selected=ends[end], other=ends[1-end];
    if(!selected.candidate||selected.ambiguous||selected.candidate.id!==hostId||selected.state!=='missed')
        throw new Error('Choose a single nearby wall or move the end clear of the competing wall.');
    if(other.state==='stale')throw new Error('Resolve the detached connection before adding another.');
    if(selected.candidate.atEnd)throw new Error('This is an end-to-end contact. Continue the guide or use a corner, not a T.');
    const seat=(marker)=>{
        const id=marker.host??marker.candidate?.id;
        const host=walls.find(w=>w.id===id);
        if(!host||marker.ambiguous)throw new Error('The join needs one unambiguous host at each end.');
        const saved=marker.end?wall.junctionTargetStation:wall.junctionStation;
        const fraction=marker.host&&Number.isFinite(saved)?saved:
            marker.candidate?.fraction??wallJoinPath(host)?.path.project(marker.point).fraction;
        const fit=splineJunctionSeat(host,fraction);
        if(distance(fit.root,marker.point)>range)throw new Error('The endpoint moved outside the repair range.');
        return {host,fraction,...fit};
    };
    // Keep authored endpoint order whenever there are two seats. A one-ended
    // branch stores its root first; no fittings/dependants may be remapped.
    const paired=other.state==='linked'||(other.state==='missed'&&!other.candidate.atEnd);
    const root=seat(paired?ends[0]:selected);
    const tip=paired?seat(ends[1]):null;
    const free=other.point;
    const delta={x:free.x-root.root.x,y:free.y-root.root.y};
    const angle=dm.atan2(delta.y,delta.x);
    const toward=tip?dm.atan2(tip.root.y-root.root.y,tip.root.x-root.root.x):angle;
    if(Math.abs(dm.cos(toward-root.normalBearing))<Math.SQRT1_2-1e-9)
        throw new Error('Approach the host wall at 45° or steeper.');
    const shaped=planDryStoneSplineJunction(area,root.host,root.fraction,wall.id,tip?
        {targetId:tip.host.id,targetFraction:tip.fraction}:{bearing:angle,length:dm.hypot(delta.x,delta.y)});
    // A single far-end repair reverses the branch. Move the retained fitting
    // to the same physical tip, preserving its ID and unrelated profile fields.
    const dryStone={...wall.profile.dryStone};
    const freeEnd=end?'start':'end';
    const retained=paired?[]:(dryStone.terminations??[]).filter(t=>t.end===freeEnd);
    if(retained.length)dryStone.terminations=retained.map(t=>({...t,end:'end'}));
    else delete dryStone.terminations;
    planDryStoneTapers(shaped.anchors,false,wall.shapePreset,dryStone,{compact:true});
    return {...wall,profile:{...wall.profile,dryStone},anchors:shaped.anchors,junctionStubOf:shaped.junctionStubOf,junctionStation:shaped.junctionStation,
        ...(tip&&{junctionTargetOf:shaped.junctionTargetOf,junctionTargetStation:shaped.junctionTargetStation})};
}
