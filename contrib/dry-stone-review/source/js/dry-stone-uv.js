// SPDX-License-Identifier: MIT
// Local stone-space box UVs, using one padded tile per stone for all its facets.
export const ATLAS_COLUMNS = 3, ATLAS_CELL_SIZE = 128, ATLAS_GUTTER = 16;
const ATLAS_SIZE = ATLAS_COLUMNS * ATLAS_CELL_SIZE;
const tileCoord = (cell, t) => (cell*ATLAS_CELL_SIZE + ATLAS_GUTTER + .5 +
    Math.max(0,Math.min(1,t))*(ATLAS_CELL_SIZE-2*ATLAS_GUTTER-1))/ATLAS_SIZE;
const localPoint = (v,k,o,c,s) => {
    const x = v[k]-o[0], y = v[k+1]-o[1];
    return [c*x+s*y, -s*x+c*y, v[k+2]-o[2]];
};
export function stoneFaceIndex(sourceId) {
    if (sourceId == null) return 8; // dedicated subdued hearting
    let hash=2166136261;
    for (const ch of sourceId) hash=Math.imul(hash ^ ch.charCodeAt(0),16777619);
    return ((hash ^ (hash>>>16)) >>> 0) % 8;
}
export function dryStoneUV(vertices, instances) {
    const uv=new Float32Array(vertices.length / 5), tint=new Float32Array(vertices.length * .3);
    let piece=0, rangeStart=-1, part, c, s, o, low, span, tile;
    for (let i=0; i<vertices.length/10; i+=3) {
        if (i===0 || i===rangeStart) {
            while (piece<instances.length && i>=instances[piece].first + instances[piece].count) piece++;
            part=instances[piece]?.first<=i ? instances[piece] : null;
            rangeStart=part ? part.first+part.count : (instances[piece]?.first ?? vertices.length/10);
            o=part?.origin ?? [0,0,0];
            c=Math.cos(part?.yawRad??0); s=Math.sin(part?.yawRad??0);
            tile=stoneFaceIndex(part?.sourceId);
            low=[0,0,0]; span=[1,1,1];
            if (part) {
                low.fill(Infinity); const high=[-Infinity,-Infinity,-Infinity];
                for(let j=part.first;j<rangeStart;j++) {
                    const p=localPoint(vertices,j*10,o,c,s);
                    for(let a=0;a<3;a++){low[a]=Math.min(low[a],p[a]);high[a]=Math.max(high[a],p[a]);}
                }
                span=high.map((x,a)=>Math.max(x-low[a],.045));
            }
        }
        const k=i*10, wx=vertices[k+3], wy=vertices[k+4], wz=vertices[k+5];
        const nx=c*wx+s*wy, ny=-s*wx+c*wy;
        const axis=Math.abs(wz)>=Math.max(Math.abs(nx),Math.abs(ny))?2:Math.abs(nx)>=Math.abs(ny)?0:1;
        const uAxis=axis===0?1:0, vAxis=axis===2?1:2;
        const scale=Math.max(span[uAxis],span[vAxis], .23);
        const sun=Math.max(0,-.37*wx-.47*wy+.80*wz);
        // .62 in linear space keeps stone faces darker without changing their lighting or texture.
        const packedTone = .22 + .12*sun + (vertices[k+6]-.205)*.65;
        const tone=part?.sourceId ? (.50+.44*sun)*.62 : packedTone;
        // Hearting is a single continuous closed mesh, not a single stone.
        // Project each real patch at a stone scale instead of clamping every
        // metre beyond world origin onto the last texel of the hearting tile.
        const heartingAnchor=!part ? [uAxis,vAxis].map(axis=>(vertices[k+axis]+vertices[k+10+axis]+vertices[k+20+axis])/3) : null;
        for(let j=i;j<i+3;j++) {
            const p=localPoint(vertices,j*10,o,c,s);
            const u=heartingAnchor ? .5+(p[uAxis]-heartingAnchor[0])/.48 : .5+(p[uAxis]-low[uAxis]-span[uAxis]*.5)/scale;
            const v=heartingAnchor ? .5+(p[vAxis]-heartingAnchor[1])/.56 : .5+(p[vAxis]-low[vAxis]-span[vAxis]*.5)/scale;
            uv[j*2]=tileCoord(tile%3,u);
            uv[j*2+1]=1-tileCoord(Math.floor(tile/3),1-v);
            tint.fill(tone,j*3,j*3+3);
        }
    }
    return {uv,tint};
}
