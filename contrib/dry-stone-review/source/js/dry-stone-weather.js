// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { sampleOvergrowth, sprinkleHash } from './ground-overgrowth.js';
// Weathering colours and vegetation are independent from the fitted stone geometry.
const clamp=(v)=>Math.max(0,Math.min(1,v));
const mix=(a,b,t)=>a+(b-a)*t;
const ramp=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};
export function degradationAmounts(value, model) {
    return model === 'legacy-structure' ? {appearance:0,structural:value} :
        {appearance:Math.min(1,value/33),structural:Math.max(0,(value-33)*100/67)};
}
// Actual fitted vertices determine edges that face a nearby, distinct stone.
const CONTACT=.043, BLOCK_VERTICES=216; // 12 traced ring edges × 6 triangles × 3 vertices.
const cell=v=>Math.floor(v/CONTACT), key=(x,y,z)=>x+':'+y+':'+z;
export function dryStoneContactMask(vertices, instances, ground) {
    const bins=new Map(), zones=[];
    for(const stone of instances){
        const stride=stone.kind==='coping' || stone.count%BLOCK_VERTICES ? stone.count:BLOCK_VERTICES;
        for(let first=stone.first;first<stone.first+stone.count;first+=stride){
            const points=new Map(), zone={first,last:first+stride,points,contacts:[]};
            for(let j=first;j<zone.last;j++){
                const i=j*10, x=vertices[i],y=vertices[i+1],z=vertices[i+2];
                if(!Number.isFinite(ground[j])||z<ground[j]-.025)continue;
                const k=key(Math.round(x*1000),Math.round(y*1000),Math.round(z*1000));
                if(!points.has(k))points.set(k,{x,y,z,zone});
            }
            zones.push(zone);
            for(const p of points.values()){
                const k=key(cell(p.x),cell(p.y),cell(p.z));
                if(!bins.has(k))bins.set(k,[]);
                bins.get(k).push(p);
            }
        }
    }
    for(const zone of zones)for(const p of zone.points.values()){
        const ix=cell(p.x),iy=cell(p.y),iz=cell(p.z);
        let gap=Infinity;
        for(let x=ix-1;x<=ix+1;x++)for(let y=iy-1;y<=iy+1;y++)for(let z=iz-1;z<=iz+1;z++){
            for(const q of bins.get(key(x,y,z))??[]){
                if(q.zone===zone)continue;
                const dx=p.x-q.x,dy=p.y-q.y,dz=p.z-q.z,d=dx*dx+dy*dy+dz*dz;
                if(d<gap)gap=d;
            }
        }
        if(gap<=CONTACT*CONTACT)zone.contacts.push(p);
    }
    const distance=new Float32Array(vertices.length/10).fill(Infinity);
    for(const z of zones)for(let j=z.first;j<z.last;j++){
        const i=j*10;
        let d=Infinity;
        for(const p of z.contacts){
            const dx=vertices[i]-p.x,dy=vertices[i+1]-p.y,dz=vertices[i+2]-p.z;
            d=Math.min(d,dx*dx+dy*dy+dz*dz);
        }
        distance[j]=Math.sqrt(d);
    }
    return distance;
}
export function seamMoss(distance,appearance,patch,h) {
    const spread=.003+.10*dm.pow(appearance,1.55);
    const damp=.90-.31*ramp(.12,1.24,h);
    const seeded=ramp(.40,.79,patch);
    return appearance*damp*seeded*(1-ramp(spread*.22,spread,distance));
}
export function applyDryStoneWeather({vertices,instances,ground,tint,appearance,overgrowth=0,terrainAt=()=>NaN,seed}) {
    if((!appearance&&!overgrowth)||!ground)return [];
    const candidates=[], phase=sprinkleHash(seed)*Math.PI*2;
    const fields=(x,y,z)=>.50+.26*dm.sin(x*5.1+y*2.7+phase+z*6)+.22*dm.cos(y*6.8-x*2.1+z*8+phase);
    for(const stone of instances){
        let candidate=null;
        const yaw=stone.yawRad, hand=stone.hand??stone.fit?.hand??1, inwardX=-dm.sin(yaw)*hand, inwardY=dm.cos(yaw)*hand;
        for(let j=stone.first;j<stone.first+stone.count;j++){
            const i=j*10, g=ground[j];
            if(!Number.isFinite(g))continue;
            const x=vertices[i],y=vertices[i+1],z=vertices[i+2],h=z-g;
            const patch=fields(x,y,h);
            const soil=appearance*(1-ramp(.015,.27,h))*(.52+.37*patch);
            const c=j*3;
            tint[c]*=mix(1,.67,soil);
            tint[c+1]*=mix(1,.48,soil);
            tint[c+2]*=mix(1,.34,soil);
            // Only a face that opens to the exterior, close to grade. No floating ledge weeds.
            const outward=-vertices[i+3]*inwardX-vertices[i+4]*inwardY;
            if(overgrowth>0 && ['body','anchor'].includes(stone.kind) &&
                outward>.72 && h>=-.022 && h<=.18 && (!candidate||Math.abs(h)<Math.abs(candidate.h))) {
                // Follow the wall's authored batter from this face down to the visible footing.
                candidate={id:stone.sourceId,x:x-.1186*h*inwardX,y:y-.1186*h*inwardY,outX:-inwardX,outY:-inwardY,h};
            }
        }
        if(candidate)candidates.push(candidate);
    }
    return sampleOvergrowth(candidates,overgrowth,terrainAt,seed);
}
// The plant artwork is drawn on two small alpha cards, not a solid mesh or game collision.
export function dryStoneWeedCards(weeds) {
    const position=[], uv=[], tint=[];
    for(const w of weeds)for(const a of [w.bearing,w.bearing+Math.PI/2]){
        const dx=dm.cos(a)*w.size*.44,dy=dm.sin(a)*w.size*.44,z=w.z-.009;
        const lo=[w.x-dx,w.y-dy,z],ro=[w.x+dx,w.y+dy,z];
        const hi=[w.x-dx,w.y-dy,z+w.size],rh=[w.x+dx,w.y+dy,z+w.size];
        position.push(...lo,...ro,...rh,...lo,...rh,...hi);
        uv.push(0,0,1,0,1,1,0,0,1,1,0,1);
        for(let i=0;i<6;i++)tint.push(w.tone,w.tone,w.tone);
    }
    return {position,uv,tint};
}
