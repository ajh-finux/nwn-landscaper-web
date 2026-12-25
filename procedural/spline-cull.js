// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { handlePoint, sampleRoute, validateSpline } from './route-spline.js';
import { validateRouteSections } from './route-sections.js';

// Numerical equivalence, not a smoothing control. The sum of local control
// hull error bounds also bounds the full before/after curve deviation.
const EPS = 1e-7;
const BUDGET = 1e-5; // 0.01 mm combined world-coordinate error.
const keys = new Set(['x', 'y', 'z', 'id', 'incoming', 'outgoing']);
const point = p => [p.x, p.y];
const sub = (a,b) => [a[0]-b[0], a[1]-b[1]];
const dist = (a,b) => Math.hypot(...sub(a,b));
const mix = (a,b,t) => a.map((x,i)=>x+(b[i]-x)*t);
const offset = (a,b) => ({x:a[0]-b.x,y:a[1]-b.y});
const dot = (a,b) => a[0]*b[0]+a[1]*b[1];

function split([a,b,c,d], t) {
    const p=mix(a,b,t), q=mix(b,c,t), r=mix(c,d,t), s=mix(p,q,t), u=mix(q,r,t), m=mix(s,u,t);
    return [[a,p,s,m],[m,u,r,d]];
}

function mergedPair(left, right, z) {
    const [a,b,c,m]=left, [,e,f,g]=right;
    const h=dist(c,m), k=dist(m,e);
    if (h>EPS && k>EPS) {
        const t=h/(h+k);
        if (t>1e-4 && t<1-1e-4 && (!z || Math.abs(z[0]+(z[2]-z[0])*t-z[1])<=EPS)) {
            const candidate=[a,mix(a,b,1/t),mix(g,f,1/(1-t)),g];
            const rebuilt=split(candidate,t);
            const xyError=Math.max(...[left,right].flatMap((half,j)=>half.map((p,i)=>dist(p,rebuilt[j][i]))));
            const zError=z ? Math.abs(z[0]+(z[2]-z[0])*t-z[1]) : 0;
            const error=Math.hypot(xyError,zError);
            if (error<=EPS) return {candidate,error};
        }
    }
    // Collinear, ordered control hulls traverse the same line without
    // doubling back. Height is equivalent in this case only when constant.
    if (z && (z[0]!==z[1] || z[1]!==z[2])) return null;
    const v=sub(g,a), len=Math.hypot(...v);
    if(len<=EPS) return null;
    const axis=v.map(x=>x/len);
    let station=0, error=0;
    for(const p of [b,c,m,e,f,g]) {
        const w=sub(p,a), along=dot(w,axis);
        if(along<station-EPS || along>len+EPS) return null;
        station=along;
        error=Math.max(error,Math.abs(w[0]*axis[1]-w[1]*axis[0]));
    }
    return error<=EPS ? {candidate:[a,mix(a,g,1/3),mix(a,g,2/3),g],error:error+EPS} : null;
}

// Handles are offsets. The resolver returns absolute XY, e.g. route
// handlePoint or a 3D closed-curve adapter with wraparound auto handles.
// Only a preview is produced; callers own revision, topology and fit gates.
export function suggestSplineCull(anchors, {closed=false, protectedIndices=[], resolveHandle=handlePoint, accept}={}) {
    if(!Array.isArray(anchors) || anchors.length<2 || anchors.length>256 ||
        anchors.some(a=>!Number.isFinite(a?.x)||!Number.isFinite(a.y)||(a.z!==undefined&&!Number.isFinite(a.z))))
        throw new Error('Expected a valid spline with 2–256 anchors.');
    const duplicate=closed && dist(point(anchors[0]),point(anchors.at(-1)))<=EPS;
    const minimum=closed ? (duplicate ? 4 : 3) : 2;
    const protectedSet=new Set(protectedIndices);
    const originals=anchors.map((_,i)=>i);
    let working=anchors.slice(), removed=[], maxDeviationMetres=0;
    for(let i=1;i<working.length-1 && working.length>minimum;) {
        const [a,b,c]=working.slice(i-1,i+2), original=originals[i];
        if(protectedSet.has(original) || Object.keys(b).some(k=>!keys.has(k))) { i++; continue; }
        const heights=[a.z,b.z,c.z];
        if(heights.some(z=>z!==undefined) && !heights.every(Number.isFinite)) { i++; continue; }
        const handle=(j,key)=>resolveHandle(working,j,key);
        const left=[point(a),handle(i-1,'outgoing'),handle(i,'incoming'),point(b)];
        const right=[point(b),handle(i,'outgoing'),handle(i+1,'incoming'),point(c)];
        const fit=mergedPair(left,right,heights[0]===undefined ? null : heights);
        if(!fit || maxDeviationMetres+fit.error>BUDGET) { i++; continue; }
        const next=working.slice(), [,outgoing,incoming]=fit.candidate;
        // A removed anchor changes automatic tangents on its two immediate
        // neighbors only. Preserve the unchanged half of each neighbor.
        next[i-1]={...a,outgoing:offset(outgoing,a)};
        next[i+1]={...c,incoming:offset(incoming,c)};
        if(i>1 || (closed&&!duplicate)) next[i-1].incoming=offset(handle(i-1,'incoming'),a);
        if(i+1<working.length-1 || (closed&&!duplicate)) next[i+1].outgoing=offset(handle(i+1,'outgoing'),c);
        next.splice(i,1);
        if(accept && accept(next)!==true) { i++; continue; }
        working=next;
        originals.splice(i,1);
        removed.push(original);
        maxDeviationMetres+=fit.error;
        i=Math.max(1,i-1);
    }
    return {anchors:removed.length ? working : anchors,removed,maxDeviationMetres};
}

export function suggestRouteHandleCull(route, options={}) {
    const {spline,sections,flowTransitions,edgeConnections,terrainGeneration}=route.properties ?? {};
    const unchanged=reason=>({route,removed:[],maxDeviationMetres:0,reason});
    if(!spline) return unchanged('Convert the line to an editable spline first.');
    if(flowTransitions?.length) return unchanged('Keep stations on routes with explicit flow transitions.');
    validateSpline(spline);
    const byId=new Set([...(sections ?? []).flatMap(s=>[s.startAnchorId,s.endAnchorId]),
        ...(edgeConnections ?? []).flatMap(c=>Object.values(c))]);
    const protectedIndices=[...(options.protectedIndices ?? []),...spline.anchors.flatMap((a,i)=>
        byId.has(a.id) ? [i] : [])];
    const closed=options.closed ?? (terrainGeneration?.filled===true ||
        dist(point(spline.anchors[0]),point(spline.anchors.at(-1)))<=EPS);
    const result=suggestSplineCull(spline.anchors,{...options,closed,protectedIndices});
    if(!result.removed.length) return unchanged('No excess handles can be removed without changing the shape.');
    const next={...route,properties:{...route.properties,spline:{...spline,anchors:result.anchors}}};
    next.geometry={...route.geometry,type:'LineString',coordinates:sampleRoute(next)};
    validateRouteSections(next);
    const {removed,maxDeviationMetres}=result;
    return {route:next,removed,maxDeviationMetres};
}
