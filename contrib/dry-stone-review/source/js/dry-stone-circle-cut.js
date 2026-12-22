// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
const tau=2*Math.PI;
const mod=a=>((a%tau)+tau)%tau;
export function dryStoneCircle(anchors){
    if(!Array.isArray(anchors)||anchors.length<3||anchors.some(p=>!Number.isFinite(p?.x)||!Number.isFinite(p?.y)))
        throw new Error('A circular wall needs three distinct anchors.');
    const [p,q,s]=anchors, ux=q.x-p.x,uy=q.y-p.y,vx=s.x-p.x,vy=s.y-p.y;
    const d=2*(ux*vy-uy*vx),u=ux*ux+uy*uy,v=vx*vx+vy*vy;
    if(Math.abs(d)<1e-9)throw new Error('A circular wall needs non-collinear anchors.');
    const x=p.x+(u*vy-v*uy)/d,y=p.y+(ux*v-vx*u)/d,r=dm.hypot(p.x-x,p.y-y);
    if(r<1.5||anchors.some(a=>Math.abs(dm.hypot(a.x-x,a.y-y)-r)>1e-5))
        throw new Error('Wall anchors must share one circle with a radius of at least 1.5 m.');
    return {r,x,y,angle:a=>dm.atan2(a.y-y,a.x-x),at:a=>({x:x+r*dm.cos(a),y:y+r*dm.sin(a)})};
}
export function dryStoneArcPath(anchors,closed){
    if(closed||anchors.length!==3)throw new Error('A circular arc needs start, middle, and end anchors.');
    const circle=dryStoneCircle(anchors);
    const a=circle.angle(anchors[0]), mid=mod(circle.angle(anchors[1])-a), end=mod(circle.angle(anchors[2])-a);
    const sweep=mid<end?end:end-tau;
    if(Math.abs(sweep)*circle.r<.04||Math.abs(sweep)>tau-1e-6)throw new Error('Invalid open circular arc.');
    const steps=Math.max(2,Math.ceil(Math.abs(sweep)*circle.r/.025-1e-9));
    if(steps>=16000)throw new Error('This wall exceeds the preview mesh budget. Split it into courses.');
    return Array.from({length:steps+1},(_,i)=>i===0?{...anchors[0]}:i===steps?{...anchors[2]}:circle.at(a+sweep*i/steps));
}
// Cuts are specified as the spans that survive. Use radians in world axes,
// counterclockwise from east. Multiple openings remain one undoable edit.
export function planDryStoneCircleCut(anchors, keep){
    const c=dryStoneCircle(anchors);
    if(!Array.isArray(keep)||!keep.length||keep.length>96)throw new Error('Supply between one and 96 retained arcs.');
    const intervals=[];
    const result=keep.map(({id,from,sweep}={})=>{
        if(typeof id!=='string'||!Number.isFinite(from)||from<0||from>=tau||
            !Number.isFinite(sweep)||sweep*c.r<.4||sweep>=tau||sweep<=0)
            throw new Error('Each retained arc needs a valid angle and at least 0.4 m of wall.');
        if(from+sweep<=tau)intervals.push([from,from+sweep]);
        else intervals.push([from,tau],[0,from+sweep-tau]);
        return {id,anchors:[c.at(from),c.at(from+sweep/2),c.at(from+sweep)]};
    });
    intervals.sort((a,b)=>a[0]-b[0]);
    if(intervals.some(([lo],i)=>i>0&&lo<intervals[i-1][1]-1e-8))
        throw new Error('Retained arcs overlap.');
    if(keep.reduce((sum,q)=>sum+q.sweep,0)>tau-.08/c.r)
        throw new Error('A cut needs a real opening.');
    return result;
}
