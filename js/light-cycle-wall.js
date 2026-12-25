// SPDX-License-Identifier: MIT
import * as T from 'three';
import { sampleCurve } from './paint-curve.js';
const STEP=.5, FOOT=.78, TOP=.40, REPEAT=2.4;
const distance=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const direction=(a,b)=>{const d=distance(a,b)||1;return [(b[0]-a[0])/d,(b[1]-a[1])/d];};
function stations(points){
    const p=[points[0]];let accumulated=0;
    for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],d=distance(a,b);
        if(d<1e-8)continue;
        accumulated+=d;
        const before=direction(a,b),after=points[i+1]?direction(b,points[i+1]):before;
        const knot=before[0]*after[0]+before[1]*after[1]<.997;
        if(d>=STEP||accumulated>=STEP||i===points.length-1||knot){
            if(d>STEP){const n=Math.ceil(d/STEP);for(let j=1;j<n;j++)p.push(a.map((v,k)=>v+(b[k]-v)*j/n));}
            p.push(b);accumulated=0;
        }
    }
    return p;
}
function outline(p,i,closed){
    const q=p[i],n=p.length, prev=p[i===0?(closed?n-2:0):i-1], next=p[i===n-1?(closed?1:n-1):i+1];
    const a=direction(prev,q),b=direction(q,next),sx=a[0]+b[0],sy=a[1]+b[1],l=Math.hypot(sx,sy);
    if(l<1e-8)return [-b[1],b[0]];
    const mx=-sy/l,my=sx/l;
    const m=1/Math.max(.5,Math.abs(mx*(-b[1])+my*b[0])||1);
    return [mx*m,my*m];
}
export function lightCycleWall(area, record, req, {solid,painted}={}){
    const out=[],uv=[],ox=req?.origin?.[0]??0,oy=req?.origin?.[1]??0;
    const fallback=()=>sampleCurve(record.anchors,.28,area,!!record.closed).map(p=>[p.x-ox,p.y-oy]);
    function tri(a,b,c){for(const [p,u,v] of [a,b,c]){out.push(...p);uv.push(u,v);}}
    for(const course of (req?.courses??[req?.spec])){
        const points=course?.pathPoints??(req?.courses || record.shapePreset==='open-polyline' ? course?.points : fallback())??fallback();
        if(points.length<2)continue;
        const p=stations(points),closed=!!(course?.closed??record.closed);
        if(p.length<2)continue;
        if(closed&&distance(p.at(-1),p[0])>.001)p.push(p[0]);
        const rings=[],height=(course?.exposedHeightFt??record.profile.dryStone.exposedHeightFt??4)*.3048;let along=0;
        for(let i=0;i<p.length;i++){
            const q=p[i],[mx,my]=outline(p,i,closed);
            if(i)along+=distance(p[i-1],q);
            const x=q[0]+ox,y=q[1]+oy,z=area.floorAt(x,y);
            if(!Number.isFinite(z))throw new Error('No terrain beneath the wall preview.');
            rings.push({u:along/REPEAT,v:[[-FOOT/2,0],[FOOT/2,0],[TOP/2,height],[-TOP/2,height]]
                .map(([w,h])=>[x+w*mx,z+h,area.sizeY-(y+w*my)])});
        }
        for(let i=1;i<rings.length;i++){
            const a=rings[i-1],b=rings[i];
            for(const j of [1,2,3]){
                const k=(j+1)%4,lo=j===2?.13:0,hi=j===2?.55:height/1.2;
                tri([a.v[j],a.u,lo],[b.v[j],b.u,lo],[b.v[k],b.u,hi]);
                tri([a.v[j],a.u,lo],[b.v[k],b.u,hi],[a.v[k],a.u,hi]);
            }
        }
        if(!closed)for(const s of [rings[0],rings.at(-1)])if(s){
            const [a,b,c,d]=s.v;
            tri([a,0,0],[b,FOOT/REPEAT,0],[c,FOOT/REPEAT,height/1.2]);
            tri([a,0,0],[c,FOOT/REPEAT,height/1.2],[d,0,height/1.2]);
        }
    }
    if(!out.length)return null;
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(out,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeBoundingSphere();
    const m=new T.Mesh(g,solid??new T.MeshBasicMaterial({color:0x39bde2,side:T.DoubleSide}));m.name='light-cycle-wall';
    m.userData.painted=painted??null;return m;
}
