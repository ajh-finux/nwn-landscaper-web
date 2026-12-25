// SPDX-License-Identifier: MIT
// Opt-in ground-contact preview. Footing-edge XY + outward vector + stable ID
// define a generic feature adapter; exact terrain sampling and rendering are injected.
import * as dm from './dmath.js';
export function sprinkleHash(s) {
    let h=2166136261;
    for(const ch of String(s))h=Math.imul(h ^ ch.charCodeAt(0),16777619);
    return ((h^(h>>>16))>>>0)/4294967296;
}
export function sampleOvergrowth(candidates, amount, terrainAt, seed, {limit=96, clearance=.058, spacing=.29}={}) {
    const out=[];
    if(!(amount>0))return out;
    for(const p of candidates){
        if(out.length===limit)break;
        if(!p)continue;
        const salt=seed+'|'+p.id, pick=sprinkleHash(salt+'|size');
        if(sprinkleHash(salt+'|density')>=amount*.55)continue;
        const length=dm.hypot(p.outX,p.outY);
        if(!(length>.001))continue;
        const x=p.x+clearance*p.outX/length,y=p.y+clearance*p.outY/length;
        if(out.some(q=>dm.hypot(q.x-x,q.y-y)<spacing))continue;
        const z=terrainAt(x,y);
        if(!Number.isFinite(z))continue;
        out.push({x,y,z,size:.085+.13*pick,bearing:sprinkleHash(salt+'|bearing')*Math.PI,tone:.62+.29*pick});
    }
    return out;
}
export function samplePreviewTerrain(grid,x,y) {
    const {nx,ny,spacing,lowX,lowY,sizeX,sizeY,values}=grid;
    if(x<0||y<0||x>sizeX||y>sizeY)return NaN;
    const fx=x/spacing-lowX,fy=y/spacing-lowY;
    if(fx<0||fy<0||fx>nx-1||fy>ny-1)return NaN;
    const i=Math.min(nx-2,Math.floor(fx)),j=Math.min(ny-2,Math.floor(fy));
    const u=fx-i,w=fy-j,k=j*nx+i;
    return (values[k]*(1-u)+values[k+1]*u)*(1-w)+(values[k+nx]*(1-u)+values[k+nx+1]*u)*w;
}
