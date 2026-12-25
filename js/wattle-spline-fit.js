// SPDX-License-Identifier: MIT

// This is the measured R05 60 cm articulated stock: one shared support at
// each joint, with 0/±10° connectors. The authored spline remains editable;
// this fitter returns the distinct world-space course for native placement.
import * as dm from './dmath.js';
export const WATTLE_SPLINE = 'open-wattle-spline';
export const WATTLE_SPLINE_SPAN = 0.6;
const TURN = Math.PI / 18, BEAM = 40, MAX_ERROR = 0.27;
const angleDistance = (a, b) => Math.abs(dm.atan2(dm.sin(a-b), dm.cos(a-b)));
const distance = (a, b) => dm.hypot(a.x-b.x, a.y-b.y);

export function fitWattleSpline(points, maximum = 64) {
    if (!Array.isArray(points) || points.length < 2 || points.length > 16384 ||
        points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))
        throw new Error('Draw a complete Wattle spline first.');
    const stations = [points[0]], distances = [0];
    for (const p of points.slice(1)) {
        const step = distance(p, stations.at(-1));
        if (step < 1e-8) continue;
        distances.push(distances.at(-1) + step);
        stations.push(p);
    }
    const length = distances.at(-1);
    if (length < 0.95 || length > (maximum + 0.5) * WATTLE_SPLINE_SPAN)
        throw new Error('A Wattle spline needs 2–' + maximum + ' measured 60 cm bays. Shorten or extend the course.');
    function samples(count) {
        const result=[], divided=count*4;
        for(let i=0,j=0;i<=divided;i++) {
            const d=length*i/divided;
            while(j+1<distances.length-1&&distances[j+1]<d) j++;
            const a=stations[j], b=stations[j+1];
            const t=(d-distances[j])/(distances[j+1]-distances[j]);
            result.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
        }
        return result;
    }
    function fit(count) {
        const at=samples(count), start=at[0], next=at[4];
        const heading=dm.atan2(next.y-start.y,next.x-start.x);
        let frontier=Array.from({length:9},(_,i)=>({x:start.x,y:start.y,b:heading+(i-4)*TURN/2,cost:0,parent:null}));
        for(let i=1;i<=count;i++) {
            const p=at[4*i], a=at[4*i-4], tangent=dm.atan2(p.y-a.y,p.x-a.x);
            const candidates=[];
            for(const prev of frontier) for(const turn of (i===1?[0]:[-1,0,1])) {
                const b=prev.b+turn*TURN, x=prev.x+WATTLE_SPLINE_SPAN*dm.cos(b), y=prev.y+WATTLE_SPLINE_SPAN*dm.sin(b);
                let error=0;
                for(let q=1;q<=4;q++) {
                    const t=q/4;
                    const ref=at[(i-1)*4+q];
                    error=Math.max(error,dm.hypot(prev.x+(x-prev.x)*t-ref.x,prev.y+(y-prev.y)*t-ref.y));
                }
                if(error>MAX_ERROR)continue;
                const d=angleDistance(b,tangent);
                const cost=prev.cost+dm.sq(error)+0.025*d*d+(turn?0.0003:0);
                candidates.push({x,y,b,cost,parent:prev});
            }
            candidates.sort((a,b)=>a.cost-b.cost);
            frontier=[];
            const used=new Set();
            for(const p of candidates) {
                const bucket=Math.round(p.x*75)+','+Math.round(p.y*75)+','+Math.round(p.b/TURN*2);
                if(used.has(bucket))continue;
                used.add(bucket);frontier.push(p);
                if(frontier.length===BEAM)break;
            }
            if(!frontier.length)return null;
        }
        let p=frontier[0]; const best=p.cost/count, positions=[];
        for (;p;p=p.parent) positions.push({x:p.x,y:p.y});
        return {positions:positions.reverse(),cost:best};
    }
    const count=Math.round(length/WATTLE_SPLINE_SPAN);
    const fits=[count,count-1,count+1].filter(n=>n>=2&&n<=maximum).map(fit).filter(Boolean);
    if(!fits.length) throw new Error('This curve is too tight for the current Wattle joints. Smooth the bend or use a measured open angled run.');
    return fits.sort((a,b)=>a.cost-b.cost)[0].positions;
}
