// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { attachedWallFeatures, featurePolicy, withWallFeatures } from './dry-stone-features.js';
import { dryStonePath, validateDryStoneGuide } from './dry-stone-path.js';
import { DRY_STONE_CORNER_RADIUS } from './dry-stone-shapes.js';

const MIN_LEG = .04;
// Default for new junctions only. Saved branches keep their authored anchors.
export const T_STUB_LENGTH = 3.6454;
export const MIN_T_STUB_LENGTH = 1.2;
const T_SIDE_DEADBAND = .06;

// Measure the un-snapped pointer against the inward normal. Hold the
// previous side on the centreline so snap jitter cannot flip the preview.
export function dryStoneStubApproachSide(root, inwardTip, cursor, previous = 1) {
    const dx=inwardTip.x-root.x, dy=inwardTip.y-root.y;
    const offset=((cursor.x-root.x)*dx+(cursor.y-root.y)*dy)/dm.hypot(dx,dy);
    return Math.abs(offset)>T_SIDE_DEADBAND ? Math.sign(offset) : previous;
}
const point = ({ x, y }) => ({ x, y });
const distance = (a, b) => dm.hypot(b.x - a.x, b.y - a.y);
export const canBreakDryStoneLoop = record =>
    !!record.profile?.dryStone && record.closed && ['square','rectangle'].includes(record.shapePreset) && record.anchors?.length === 4;

function roundedLegAt(anchors, radius, cut) {
    const trim = i => {
        const a=anchors[(i+3)%4], b=anchors[i], c=anchors[(i+1)%4];
        const cosine=((b.x-a.x)*(c.x-b.x)+(b.y-a.y)*(c.y-b.y))/(distance(a,b)*distance(b,c));
        return radius*dm.tan(dm.acos(Math.max(-1,Math.min(1,cosine)))/2);
    };
    for(let i=0;i<4;i++){
        const a=anchors[i], b=anchors[(i+1)%4], n=distance(a,b);
        const dx=(b.x-a.x)/n,dy=(b.y-a.y)/n, s=(cut.x-a.x)*dx+(cut.y-a.y)*dy;
        const lo=trim(i)+MIN_LEG, hi=n-trim((i+1)%4)-MIN_LEG;
        if(s>=lo-1e-7 && s<=hi+1e-7 && Math.abs((cut.x-a.x)*dy-(cut.y-a.y)*dx)<1e-7)
            return {i,x:a.x,y:a.y,dx,dy,lo,hi};
    }
    throw new Error('Choose a straight section between rounded corners.');
}
const alongLeg = (leg,p) => (p.x-leg.x)*leg.dx+(p.y-leg.y)*leg.dy;
const onLeg = (leg,s) => ({x:leg.x+leg.dx*s,y:leg.y+leg.dy*s});
// A coincident cut has just one visible grip. The signed pull chooses which
// end moves; the other stays at the original cut, even when the drag reverses.
export function pullDryStoneCutEnd(split, delta) {
    const root=split.anchors[0], next=split.anchors[1], previous=split.anchors.at(-2);
    const dx=next.x-root.x,dy=next.y-root.y, norm=dm.hypot(dx,dy);
    const ux=dx/norm,uy=dy/norm, along=delta.x*ux+delta.y*uy;
    const first=along>=0;
    const point={x:root.x+ux*along,y:root.y+uy*along};
    if (split.roundedLeg) return {first,point:constrainRoundedBreakEnd(split,point,first,root)};
    const limit=Math.max(0,distance(root,first?next:previous)-MIN_LEG);
    const shift=Math.sign(along)*Math.min(limit,Math.abs(along));
    return {first,point:{x:root.x+ux*shift,y:root.y+uy*shift}};
}

// Pick the host normal that keeps the branch on the side it started on.
export function dryStoneStubNormal(root, previous, tip) {
    if (!previous) return null;
    const dx=root.x-previous.x,dy=root.y-previous.y,length=dm.hypot(dx,dy);
    if (length<MIN_LEG) return null;
    const x=-dy/length,y=dx/length;
    const sign=(tip.x-root.x)*x+(tip.y-root.y)*y<0 ? -1 : 1;
    return {x:x*sign,y:y*sign};
}

// Open just enough of the continuation to make two valid, distinct wall
// ends. Keep the branch root exactly on the station the user clicked.
export function prepareDryStoneTJoin(split) {
    if (split.atCorner || !split.cutLeg)
        throw new Error('Place the T on a straight section, away from a corner.');
    const leg=split.cutLeg, station=alongLeg(leg,split.cut);
    const clearance=.05;
    if (leg.hi-station<clearance-1e-8)
        throw new Error('Move the T a little farther from the corner so the join can fit.');
    const anchors=[onLeg(leg,station+clearance),...split.anchors.slice(1)];
    const resolved={...split,anchors,roundedLeg:leg,roundedFeatures:split.featureCentres};
    return {...resolved,profile:{...split.profile,dryStone:resolveRoundedBreakProfile(resolved,anchors)}};
}

export function constrainRoundedBreakEnd(split, point, first, other) {
    const leg=split.roundedLeg, otherStation=alongLeg(leg,other);
    const lo=first ? Math.max(otherStation,leg.lo) : leg.lo;
    const hi=first ? leg.hi : Math.min(otherStation,leg.hi);
    return onLeg(leg,Math.min(hi,Math.max(lo,alongLeg(leg,point))));
}

// Reproject old physical gate centres after editing the two ends. A fraction
// from the equal-length temporary split is no longer correct once a gap opens.
export function resolveRoundedBreakProfile(split, anchors) {
    const leg=split.roundedLeg, first=alongLeg(leg,anchors[0]), last=alongLeg(leg,anchors.at(-1));
    if(anchors.length!==split.anchors.length || anchors.slice(1,-1).some((p,i)=>distance(p,split.anchors[i+1])>1e-6) ||
        last<leg.lo-1e-6 || first>leg.hi+1e-6 || first-last<MIN_LEG-1e-8 ||
        distance(anchors[0],onLeg(leg,first))>1e-6 || distance(anchors.at(-1),onLeg(leg,last))>1e-6)
        throw new Error('Separate the ends along the cut leg without moving the rounded corners.');
    const profile=split.profile.dryStone, guide=dryStonePath(anchors,false,split.shapePreset,profile.cornerRadius);
    const features=split.roundedFeatures.map(({feature,centre})=>{
        const hit=guide.project(centre);
        if(hit.distance>1e-5 || hit.fraction>=1)
            throw new Error('Keep the new wall ends clear of existing gates.');
        return {...feature,fraction:hit.fraction};
    });
    return withWallFeatures(profile,features);
}

// Bearing is in map XY radians. Keep the branch's join and length independent
// of its bearing, including when its retained wall end moves later in the draft.
export function dryStoneStubTip(root, length, bearing) {
    if (!Number.isFinite(bearing) || Math.abs(bearing)>Math.PI)
        throw new Error('Invalid T stub direction.');
    return {x:root.x+dm.cos(bearing)*length,y:root.y+dm.sin(bearing)*length};
}

export function validateDryStoneStubDirection(area, anchors, id, hostId, hostGuide, landing=null, departure=1) {
    const [root,tip]=anchors;
    if([root,tip].some(p=>p.x<.5||p.y<.5||p.x>area.sizeX-.5||p.y>area.sizeY-.5))
        throw new Error('The T stub needs more room inside the map.');
    const length=distance(root,tip);
    for(const other of area.paintCurves??[]){
        if(!other.profile?.dryStone || other.id===id)continue;
        const related=other.id===hostId;
        let guide;
        try {
            guide=(related && hostGuide) || dryStonePath(other.anchors,!!other.closed,
                other.shapePreset,other.profile.dryStone.cornerRadius);
        } catch { if(related)throw new Error('Resolve the two wall ends before fitting the T stub.'); continue; }
        const start=related?Math.min(length,departure):0;
        const checks=Math.max(1,Math.ceil((length-start)/.1));
        if(length<start)continue;
        for(let i=0;i<=checks;i++){
            const f=(start+(length-start)*i/checks)/length;
            const p={x:root.x+(tip.x-root.x)*f,y:root.y+(tip.y-root.y)*f};
            if(other.id===landing?.id&&distance(p,tip)<=landing.clearance)continue;
            if(guide.project(p).distance<.85-1e-7)
                throw new Error('The T stub overlaps another wall or the far end of this wall.');
        }
    }
}

// The stem is saved as a separate ordinary wall after Apply.
export function planDryStoneTStub(area, host, split, ends, id, checkNearby = true, bearing, length = T_STUB_LENGTH) {
    if(split.atCorner) throw new Error('Place the T stub on a straight section, not on the corner itself.');
    const root=ends.at(-1), previous=ends.at(-2), n=distance(previous,root);
    if(n<MIN_LEG) throw new Error('Leave room for the T stub on the retained wall end.');
    if (bearing===undefined) {
        const signedArea=host.anchors.reduce((v,p,i)=>{
            const q=host.anchors[(i+1)%host.anchors.length];return v+p.x*q.y-q.x*p.y;
        },0);
        if(Math.abs(signedArea)<1e-7) throw new Error('The wall has no inside for the T stub.');
        const sign=Math.sign(signedArea);
        bearing=dm.atan2((root.x-previous.x)*sign,-(root.y-previous.y)*sign);
    }
    if (!Number.isFinite(length) || length<MIN_T_STUB_LENGTH)
        throw new Error('The T stub must be at least 1.2 m long.');
    const tip=dryStoneStubTip(root,length,bearing);
    if(checkNearby){
        let guide;
        try { guide=dryStonePath(ends,false,split.shapePreset,split.profile.dryStone.cornerRadius); }
        catch { throw new Error('Resolve the two wall ends before fitting the T stub.'); }
        validateDryStoneStubDirection(area,[root,tip],id,host.id,guide);
    }
    const dryStone={...split.profile.dryStone,cornerRadius:0};
    delete dryStone.gate;delete dryStone.features;delete dryStone.terminations;
    return {id,anchors:[point(root),tip],shapePreset:'open-polyline',profile:{...host.profile,dryStone},junctionStubOf:host.id};
}

// Draft only: two independent handles start at the same point. Neither end is
// capped, and no masonry length is removed. The caller must resolve the mouths
// of the junction in the preview before attempting to fit or save the run.
export function previewDryStoneLoopBreak(record, picked) {
    const { anchors, closed, shapePreset } = record;
    const saved = record.profile?.dryStone;
    const profile = { ...saved, cornerRadius: saved?.cornerRadius ?? DRY_STONE_CORNER_RADIUS };
    if (!canBreakDryStoneLoop(record))
        throw new Error('Choose a closed square or rectangle.');
    if (![picked?.x, picked?.y].every(Number.isFinite)) throw new Error('Choose a point on the wall.');
    const guide = dryStonePath(anchors, true, shapePreset, profile.cornerRadius);
    validateDryStoneGuide(guide);
    const hit = guide.project(picked);
    if (hit.distance > .75) throw new Error('Choose a point closer to the wall guide.');
    const roundedLeg=profile.cornerRadius>0 ? roundedLegAt(anchors,profile.cornerRadius,hit.point) : null;
    let station = hit.station, atCorner = false, i = roundedLeg?.i??0, traversed = 0;
    if (!roundedLeg) for (; i < anchors.length; i++) {
        const leg = distance(anchors[i], anchors[(i + 1) % anchors.length]);
        if (station <= traversed + leg + 1e-7) {
            if (station - traversed < MIN_LEG) { station = traversed; atCorner = true; }
            else if (traversed + leg - station < MIN_LEG) {
                station = traversed + leg;
                i = (i + 1) % anchors.length;
                atCorner = true;
            }
            break;
        }
        traversed += leg;
    }
    if (i >= anchors.length) throw new Error('The wall station could not be resolved.');
    const cut = atCorner ? point(anchors[i]) : guide.at(station);
    const count = atCorner ? anchors.length - 1 : anchors.length;
    const next = [point(cut), ...Array.from({ length: count }, (_, k) => point(anchors[(i + k + 1) % anchors.length])), point(cut)];
    const features = attachedWallFeatures(profile).map(feature => {
        const offset = ((feature.fraction * guide.length - station) % guide.length + guide.length) % guide.length;
        const { halfLength, minCourse } = featurePolicy(feature.choice);
        if (Math.min(offset, guide.length - offset) < halfLength + minCourse - 1e-7)
            throw new Error('The break would touch an existing opening or leave too little masonry beside it.');
        return { ...feature, fraction: offset / guide.length };
    });
    return {
        anchors: next, closed: false, shapePreset: 'open-polyline',
        profile: { ...record.profile, dryStone: withWallFeatures(profile, features) },
        cut: point(cut), ends: [0, next.length - 1], needsJunctionFit: true, atCorner, sourceLeg: i,
        cutLeg: atCorner ? null : roundedLeg ?? roundedLegAt(anchors,0,cut),
        featureCentres: attachedWallFeatures(profile).map(feature=>({feature,centre:guide.at(feature.fraction*guide.length)})),
        ...(roundedLeg && {roundedLeg, roundedFeatures: attachedWallFeatures(profile).map(feature=>({feature,centre:guide.at(feature.fraction*guide.length)}))}),
    };
}
