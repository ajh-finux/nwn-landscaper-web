// SPDX-License-Identifier: MIT
// Match the pinned E04 Catmull-Rom sampling, then use its actual arc length.
// A two-anchor wall remains exactly linear for legacy pose/packet compatibility.
import * as dm from './dmath.js';
import { dryStoneShapeGuide, DRY_STONE_CORNER_RADIUS } from './dry-stone-shapes.js';
const distance=(a,b)=>dm.hypot(b.x-a.x,b.y-a.y);
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
export function dryStonePath(anchors,closed=false,shapePreset,radius=DRY_STONE_CORNER_RADIUS){
    const n=anchors.length;
    if(n<(closed?3:2)||n>20||anchors.some(p=>![p.x,p.y].every(Number.isFinite)))throw new Error('Draw a valid wall guide first.');
    const get=i=>anchors[closed?(i+n)%n:Math.max(0,Math.min(n-1,i))];
    const samples=[], stations=[];
    const push=p=>{if(samples.length&&distance(samples.at(-1),p)<1e-9)return;stations.push(samples.length?stations.at(-1)+distance(samples.at(-1),p):0);samples.push(p);};
    const shaped=dryStoneShapeGuide(anchors,closed,shapePreset,radius,true);
    if(shaped) shaped.forEach(push);
    else if(!closed&&n===2){push({...anchors[0],segment:0,t:0});push({...anchors[1],segment:0,t:1});}
    else{
        for(let i=0;i<(closed?n:n-1);i++){
            const a=get(i-1),b=get(i),c=get(i+1),d=get(i+2),span=distance(b,c);
            if(span<.04)throw new Error('Coincident wall control points.');
            const steps=Math.max(20,Math.ceil(span/.025));
            if(samples.length+steps+1>16000)throw new Error('This wall exceeds the preview mesh budget. Split it into courses.');
            for(let k=0;k<steps;k++){
                const t=k/steps,t2=t*t,t3=t2*t;
                const coord=j=>.5*(2*b[j]+(-a[j]+c[j])*t+(2*a[j]-5*b[j]+4*c[j]-d[j])*t2+(-a[j]+3*b[j]-3*c[j]+d[j])*t3);
                push({x:coord('x'),y:coord('y'),segment:k===0 && i>0?i-1:i,t:k===0 && i>0?1:t});
            }
        }
        push({...get(closed?0:n-1),segment:closed?n-1:n-2,t:1});
    }
    const length=stations.at(-1);
    if(!(length>0.04))throw new Error('Wall guide has no usable length.');
    const normalize=s=>closed?((s%length)+length)%length:Math.max(0,Math.min(length,s));
    function at(s){
        s=normalize(s);let lo=0,hi=stations.length-1;
        while(hi-lo>1){const m=(hi+lo)>>1;if(stations[m]<=s)lo=m;else hi=m;}
        return mix(samples[lo],samples[hi],(s-stations[lo])/(stations[hi]-stations[lo]));
    }
    function project(p){
        let best={distance:Infinity,station:0,point:samples[0]};
        for(let i=0;i<samples.length-1;i++){
            const a=samples[i],b=samples[i+1],dx=b.x-a.x,dy=b.y-a.y;
            const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
            const point=mix(a,b,t),d=distance(p,point);
            if(d<best.distance)best={distance:d,station:stations[i]+t*(stations[i+1]-stations[i]),point};
        }
        return {...best,fraction:normalize(best.station)/length};
    }
    function slice(from,to){
        const result=[at(from)];
        const cycles=closed?[Math.floor(from/length),Math.floor(to/length)]:[0];
        for(const cycle of [...new Set(cycles)])for(let i=0;i<samples.length-(closed?1:0);i++){
            const s=stations[i]+cycle*length;
            if(s>from+1e-7&&s<to-1e-7)result.push({...samples[i]});
        }
        result.push(at(to));return result;
    }
    return {samples,stations,length,closed,at,project,slice};
}

// Splitting must not hide a self-intersection that the ordinary E04 whole-wall
// fitter would have rejected. Spatial bins keep the check proportional to the
// sampled guide rather than comparing every pair on each editor gesture.
export function validateDryStoneGuide(path){
    const p=path.samples,n=p.length-1,bins=new Map(),eps=1e-9;
    const orient=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
    const on=(a,b,c)=>Math.abs(orient(a,b,c))<=eps&&c.x>=Math.min(a.x,b.x)-eps&&c.x<=Math.max(a.x,b.x)+eps&&c.y>=Math.min(a.y,b.y)-eps&&c.y<=Math.max(a.y,b.y)+eps;
    const intersects=(a,b,c,d)=>{
        const u=orient(a,b,c),v=orient(a,b,d),w=orient(c,d,a),z=orient(c,d,b);
        return (u*v<0&&w*z<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);
    };
    for(let i=0;i<n;i++){
        const a=p[i],b=p[i+1],keys=[],near=new Set();
        for(let x=Math.floor(Math.min(a.x,b.x));x<=Math.floor(Math.max(a.x,b.x));x++)
            for(let y=Math.floor(Math.min(a.y,b.y));y<=Math.floor(Math.max(a.y,b.y));y++){
                const key=x+','+y;keys.push(key);for(const j of bins.get(key)??[])near.add(j);
            }
        for(const j of near)if(i-j>1&&!(path.closed&&j===0&&i===n-1)&&intersects(a,b,p[j],p[j+1]))
            throw new Error('The wall guide crosses itself; separate the courses before adding features.');
        for(const key of keys){if(!bins.has(key))bins.set(key,[]);bins.get(key).push(i);}
    }
}
