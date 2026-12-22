// SPDX-License-Identifier: MIT
// Generated terminal fittings are host-local, not gate openings or native Things.
import * as dm from './dmath.js';
import { attachedWallFeatures, featurePolicy } from './dry-stone-features.js';

export const TAPER_LENGTH = 1.56;
const MIN_BODY = 1.2;
export const END_POST_CHOICE = 'wall-end-post';
const POST_SEAT = .46;
const validChoice = choice => choice === 'wall-taper' || choice === END_POST_CHOICE;
const ends = ['start','end'];
const dist = (a,b) => dm.hypot(b.x-a.x,b.y-a.y);

export function validateDryStoneTerminations(value) {
    if (!Array.isArray(value) || value.length > 2) throw new Error('Invalid dry-stone terminations.');
    const ids = new Set(), used = new Set();
    return value.map(t => {
        if (!t || typeof t !== 'object' || Array.isArray(t) || Object.keys(t).some(k=>!['id','choice','end'].includes(k)) ||
            typeof t.id !== 'string' || !/^[a-zA-Z0-9_-]{1,16}$/.test(t.id) || ids.has(t.id) ||
            !validChoice(t.choice) || !ends.includes(t.end) || used.has(t.end))
            throw new Error('Invalid or duplicated dry-stone termination.');
        ids.add(t.id); used.add(t.end);
        return {id:t.id,choice:t.choice,end:t.end};
    }).sort((a,b)=>ends.indexOf(a.end)-ends.indexOf(b.end));
}

// Re-selecting an occupied end preserves its identity. Removing one leaves all
// other terminations, gate records and legacy gate representation untouched.
export function setDryStoneTermination(profile,end,id,choice='wall-taper') {
    if (!ends.includes(end)) throw new Error('Choose a wall endpoint.');
    const old=validateDryStoneTerminations(profile.terminations??[]), existing=old.find(t=>t.end===end);
    const next=old.filter(t=>t.end!==end);
    if (id) next.push({id:existing?.id??id,choice,end});
    const result={...profile};
    if(next.length)result.terminations=validateDryStoneTerminations(next);else delete result.terminations;
    return result;
}

function pointSegment(p,a,b) {
    const dx=b.x-a.x,dy=b.y-a.y, l=dx*dx+dy*dy;
    const t=l?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l)):0;
    return dm.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
function segmentDistance(a,b,c,d) {
    const cross=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
    const [u,v,w,z]=[cross(a,b,c),cross(a,b,d),cross(c,d,a),cross(c,d,b)];
    if(u*v<0 && w*z<0)return 0;
    return Math.min(pointSegment(a,c,d),pointSegment(b,c,d),pointSegment(c,a,b),pointSegment(d,a,b));
}

export function planDryStoneTapers(anchors,closed,shape,profile,{compact=false}={}) {
    const fittings=validateDryStoneTerminations(profile.terminations??[]);
    if(!fittings.length)return [];
    if(closed || anchors.length<2 || (anchors.length>2 && profile.cornerRadius!==0) ||
        !(shape==='open-polyline' || (anchors.length===2 && (shape==='road'||shape==null))))
        throw new Error('End fittings require a sharp open wall.');
    const lengths=anchors.slice(1).map((p,i)=>dist(anchors[i],p));
    if(lengths.some(l=>!Number.isFinite(l)||l<.04))throw new Error('Invalid tapered wall guide.');
    const total=lengths.reduce((a,b)=>a+b,0);
    if(compact && fittings.some(f=>f.end==='start'))throw new Error('The attached end of a T branch must stay full height.');
    if(total < fittings.reduce((sum,f)=>sum+(f.choice===END_POST_CHOICE?POST_SEAT:(compact ? .6 : TAPER_LENGTH)),MIN_BODY)-1e-7)throw new Error('Leave a full-height wall body between tapered ends.');
    const gates=attachedWallFeatures(profile);
    const gateIds=new Set(gates.map(g=>g.id));
    return fittings.map(f=>{
        if(gateIds.has(f.id))throw new Error('Duplicate wall feature identity.');
        const start=f.end==='start', tip=anchors[start?0:anchors.length-1], inner=anchors[start?1:anchors.length-2];
        const firstLength=dist(tip,inner);
        const axis=[(inner.x-tip.x)/firstLength,(inner.y-tip.y)/firstLength];
        // Split guides can contain extra nodes on the same straight course.
        // Count the usable straight seat, not just the first control span.
        let length=0;
        const seatLegs=new Set();
        for(let step=0;step<lengths.length;step++){
            const i=start?step:lengths.length-1-step;
            const a=anchors[start?i:i+1], b=anchors[start?i+1:i];
            const dx=b.x-a.x,dy=b.y-a.y;
            if(dx*axis[0]+dy*axis[1]<=0 ||
               Math.abs((b.x-tip.x)*axis[1]-(b.y-tip.y)*axis[0])>1e-6)break;
            seatLegs.add(i);
            length+=lengths[i];
        }
        // A preview-only T branch uses a 2.4 m stock stem. Shorten the
        // taper on its free tip rather than move the clicked endpoint or
        // eat into the full-height seat beside the junction.
        const post=f.choice===END_POST_CHOICE;
        const taperLength=post?POST_SEAT:compact ? Math.min(TAPER_LENGTH,length-MIN_BODY) : TAPER_LENGTH;
        if(post && length<POST_SEAT+MIN_BODY-1e-7)throw new Error('The end post needs a straight seat clear of the next corner.');
        if(!post && (taperLength<.6-1e-7 || length<taperLength+MIN_BODY-1e-7))throw new Error('The tapered end needs a straight full-height seat clear of the next corner.');
        for(const g of gates){
            const policy=featurePolicy(g.choice), distance=(start?g.fraction:1-g.fraction)*total;
            if(!policy || !Number.isFinite(distance)||distance-policy.halfLength<taperLength+MIN_BODY-1e-7)
                throw new Error((post?'End post':'Tapered end')+' overlaps an attached opening or leaves too little full-height masonry.');
        }
        const root={x:tip.x+axis[0]*taperLength,y:tip.y+axis[1]*taperLength};
        // The worker deforms only its own course near the endpoint. Refuse a
        // different arm close enough to be captured by that terminal band.
        for(let i=0;i<lengths.length;i++){
            if(seatLegs.has(i))continue;
            if(segmentDistance(tip,root,anchors[i],anchors[i+1])<1.6-1e-7)
                throw new Error((post?'End post':'Tapered end')+' is too close to another wall leg.');
        }
        return {...f,tip:[tip.x,tip.y],axis,length:taperLength,...(post?{height:(profile.exposedHeightFt??4)*.3048}:{})};
    });
}
