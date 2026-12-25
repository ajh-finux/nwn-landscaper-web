// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as dm from './dmath.js';
import { dryStoneArcPath } from './dry-stone-circle-cut.js';
import { sampleCurve } from './paint-curve.js';

// The same shape families as the Woven wattle tool, except its stock-specific
// spline ID is represented by the existing Dry-stone open spline. Preserve
// the historical spline/freeform fit exactly, including saved gate courses.
export const DRY_STONE_SHAPES = Object.freeze([
    ['road', 'Open spline'], ['open-polyline', 'Open angled run'],
    ['open-rectangle', 'Open rectangle'], ['rectangle', 'Rectangle'],
    ['square', 'Square'], ['squircle', 'Squircle'], ['circle', 'Circle'], ['triangle', 'Triangle'],
    ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon'], ['octagon', 'Octagon'],
    ['open-zigzag', 'Angular curve'], ['freeform', 'Closed freeform'],
].map(entry => Object.freeze(entry)));
const angled = new Set(['open-polyline', 'open-rectangle', 'rectangle', 'square', 'triangle', 'pentagon', 'hexagon', 'octagon', 'open-zigzag']);
export const dryStoneAngledShape = shape => angled.has(shape);
export const dryStoneUsesGuide = (shape, count) => shape === 'squircle' || shape === 'circle' || shape === 'circle-arc' || (angled.has(shape) && !(shape === 'open-polyline' && count === 2));
export const DRY_STONE_CORNER_RADIUS = 1.5; // E04 rigid stone fit, not a stock mitred joint.
// A grip on the centre of a side controls just its perpendicular dimension.
export function rectangleAxisScale(offset, motion, size, limit, minSize) {
    if (Math.abs(offset) < 1e-6) return 1;
    return Math.max(Math.min(1, minSize / size), Math.min(limit, 1 + motion / offset));
}

const STEP = .025, MAX_SAMPLES = 16000;
const steps = length => Math.ceil(length/STEP-1e-9);
const add = (a,b) => [a[0]+b[0],a[1]+b[1]], sub = (a,b) => [a[0]-b[0],a[1]-b[1]], mul = (a,n) => [a[0]*n,a[1]*n];
const norm = a => dm.hypot(...a), unit = a => mul(a,1/norm(a));
const left = a => [-a[1],a[0]], dot = (a,b) => a[0]*b[0]+a[1]*b[1];
const length = (a,b) => norm(sub(a,b));

/** Build the real fitted centreline in world metres, not new saved anchors.
 * Every straight leg remains straight. An optional tangent circular arc
 * joins consecutive legs; impossible short legs or reversals fail closed.
 * A separate exact circle avoids the old Catmull-Rom four-node approximation.
 * Legacy shapes deliberately return null and keep the original E04 path. */
export function dryStoneShapeGuide(anchors, closed, shape, radius = 0, editorSamples = false) {
    if (!dryStoneUsesGuide(shape, anchors.length)) return null;
    if (shape === 'circle-arc') return dryStoneArcPath(anchors,closed).map(({x,y},i)=>editorSamples?{x,y,segment:i,t:0}:[x,y]);
    const pts = anchors.map(({x,y}) => [x,y]);
    if (pts.length < (closed ? 3 : 2) || pts.length > 20 || pts.some(p=>!p.every(Number.isFinite)))
        throw new Error('Draw a complete dry-stone shape with no more than 20 anchors.');
    if (shape === 'squircle') {
        if (!closed || pts.length < 4) throw new Error('A squircle needs four or more closed anchors.');
        // The common cubic sampler bounds chord length from its derivative.
        // Ten-centimetre chords retain the smooth silhouette and match the
        // backing resolution used on straight legs.
        const samples=sampleCurve(anchors,.1,null,true);
        if (samples.length>MAX_SAMPLES) throw new Error('This wall exceeds the preview mesh budget. Split it into courses.');
        return editorSamples ? samples : samples.map(({x,y})=>[x,y]);
    }
    const out = [];
    let segment = 0;
    const push = (p,t=0) => {
        if (out.length >= MAX_SAMPLES) throw new Error('This wall exceeds the preview mesh budget. Split it into courses.');
        out.push(editorSamples ? {x:p[0], y:p[1], segment, t} : p);
    };
    if (shape === 'circle') {
        if (!closed || pts.length < 4) throw new Error('A dry-stone circle needs at least four points.');
        // The shared editor splits each quadrant separately, so an odd node
        // count is not evenly spaced. Recover the actual circle, not the centroid.
        const u=sub(pts[1],pts[0]), v=sub(pts[2],pts[0]);
        const det=2*(u[0]*v[1]-u[1]*v[0]);
        if (Math.abs(det)<1e-9) throw new Error('The dry-stone circle needs distinct non-collinear anchors.');
        const uu=dot(u,u), vv=dot(v,v);
        const [cx,cy]=add(pts[0],[(uu*v[1]-vv*u[1])/det,(u[0]*vv-v[0]*uu)/det]);
        const r=length(pts[0],[cx,cy]);
        if (r < DRY_STONE_CORNER_RADIUS || pts.some(p=>Math.abs(length(p,[cx,cy])-r)>1e-5))
            throw new Error('Draw a circular wall with a radius of at least 1.5 m.');
        const theta=dm.atan2(pts[0][1]-cy,pts[0][0]-cx), n=steps(2*Math.PI*r);
        if (n+1>MAX_SAMPLES) throw new Error('This wall exceeds the preview mesh budget. Split it into courses.');
        for(let j=0;j<n;j++) push([cx+r*dm.cos(theta+2*Math.PI*j/n),cy+r*dm.sin(theta+2*Math.PI*j/n)]);
        push([cx+r*dm.cos(theta),cy+r*dm.sin(theta)],1);
        return out;
    }
    const minimum = { rectangle: 4, square: 4, triangle: 3, pentagon: 5, hexagon: 6, octagon: 8 }[shape];
    if (minimum && (!closed || pts.length < minimum)) throw new Error(`This closed wall needs at least ${minimum} points.`);
    if (shape==='open-rectangle' && pts.length!==4) throw new Error('An open rectangle needs four corners.');
    if (shape==='open-zigzag' && pts.length<3) throw new Error('An angular curve needs at least three points.');
    if (!Number.isFinite(radius) || radius < 0) throw new Error('Corner radius must be a nonnegative distance.');
    const corners=pts.map((p,i)=>{
        if(!closed && (i===0||i===pts.length-1)) return {start:p,end:p,trim:0,arc:[p]};
        const prev=pts[(i+pts.length-1)%pts.length], next=pts[(i+1)%pts.length];
        if(length(prev,p)<.04||length(p,next)<.04) throw new Error('Coincident dry-stone control points.');
        const v=unit(sub(p,prev)), w=unit(sub(next,p));
        const angle=dm.atan2(v[0]*w[1]-v[1]*w[0],dot(v,w));
        if(Math.abs(angle)<1e-8) return {start:p,end:p,trim:0,arc:[p]};
        if(Math.abs(angle)>=Math.PI-1e-6) throw new Error('A dry-stone corner cannot reverse onto itself.');
        if (radius === 0) return {start:p,end:p,trim:0,arc:[p]};
        const trim=radius*dm.tan(Math.abs(angle)/2), start=sub(p,mul(v,trim)),end=add(p,mul(w,trim));
        const centre=add(start,mul(left(v),Math.sign(angle)*radius)), theta=dm.atan2(start[1]-centre[1],start[0]-centre[0]);
        const n=Math.max(2,steps(Math.abs(angle)*radius));
        if (!Number.isFinite(trim) || n >= MAX_SAMPLES) throw new Error('Corner radius exceeds the available wall length.');
        const arc=Array.from({length:n+1},(_,j)=>j===0?start:j===n?end:add(centre,mul([dm.cos(theta+angle*j/n),dm.sin(theta+angle*j/n)],radius)));
        return {start,end,trim,arc};
    });
    const count=closed?pts.length:pts.length-1;
    for(let i=0;i<count;i++){
        const k=(i+1)%pts.length;
        if(length(pts[i],pts[k])-corners[i].trim-corners[k].trim<.04)
            throw new Error(`Wall legs are too short for the selected ${radius} m corner radius.`);
    }
    for(const p of corners[0].arc) push(p);
    for(let i=0;i<count;i++){
        segment=i;
        const k=(i+1)%pts.length, a=corners[i].end,b=corners[k].start,n=steps(length(a,b));
        for(let j=1;j<n;j++) push(add(a,mul(sub(b,a),j/n)),j/n);
        for(const p of k===0?[corners[0].start]:corners[k].arc) push(p,1);
    }
    return out;
}
