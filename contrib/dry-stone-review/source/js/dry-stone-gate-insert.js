// SPDX-License-Identifier: MIT
// The rigid gate uses a local seat; the rest of the wall retains its authored arc.
import * as dm from './dmath.js';
import { featurePolicy, attachedWallFeatures, validSwing } from './dry-stone-features.js';
import { dryStonePath, validateDryStoneGuide } from './dry-stone-path.js';
const delta=(a,b)=>({x:b.x-a.x,y:b.y-a.y});
const norm=v=>dm.hypot(v.x,v.y);
const dot=(a,b)=>a.x*b.x+a.y*b.y;
export function dryStoneGateSettings(gate) {
    if(!gate||typeof gate!=='object'||Array.isArray(gate)||
        Object.keys(gate).some(k=>!['choice','fraction','flipSwing'].includes(k))||!validSwing(gate)||!featurePolicy(gate.choice)?.native||
        !Number.isFinite(gate.fraction)||gate.fraction<0||gate.fraction>=1)
        throw new Error('Choose a gate and a station on the wall.');
    return {choice:gate.choice,fraction:gate.fraction,...(gate.flipSwing?{flipSwing:true}:{})};
}
function gatePlan(path,feature,surface){
    if(!validSwing(feature))throw new Error('Invalid swing for this gate.');
    const {choice,fraction,flipSwing}=feature;
    const policy=featurePolicy(choice);
    if(!policy?.native||policy.location!=='intermediate'||!Number.isFinite(fraction)||fraction<0||fraction>=1)
        throw new Error('Choose a gate and a station on the wall.');
    const {halfLength:seat,minCourse,seatLateralTolerance,maxSeatAngle}=policy;
    const {length,closed,at}=path,station=fraction*length,lower=station-seat,upper=station+seat;
    if(length<2*seat+minCourse*(closed?1:2))throw new Error('The wall needs enough masonry on both sides of the gate.');
    if(!closed&&(lower<minCourse-1e-9||length-upper<minCourse-1e-9))
        throw new Error('Move the gate away from the end so both wall pieces can fit.');
    const centre=at(station),before=at(lower),after=at(upper),chord=delta(before,after),chordLength=norm(chord);
    if(chordLength<1e-9)throw new Error('The gate seat folds back on itself.');
    const axis={x:chord.x/chordLength,y:chord.y/chordLength},normal={x:-axis.y,y:axis.x};
    const along=(s,lateral=0)=>({x:centre.x+axis.x*s+normal.x*lateral,y:centre.y+axis.y*s+normal.y*lateral});
    // A fixed-size frame cannot be bent. Restrict only the occupied seat,
    // allowing gentle arcs whose end adjustments remain within 4 cm/5 degrees.
    // These are provisional fit tolerances, not certified native collision limits.
    const gap=[along(-seat),along(seat)];
    if([before,after].some((p,i)=>norm(delta(p,gap[i]))>seatLateralTolerance)||
        Array.from({length:17},(_,i)=>at(lower+(upper-lower)*i/16)).some(p=>Math.abs(dot(delta(centre,p),normal))>seatLateralTolerance))
        throw new Error('This gate needs a locally straighter seat; the rest of the wall may curve.');
    for(const [s,dir] of [[lower,-1],[upper,1]]){
        const v=dir<0?delta(at(s-.10),at(s)):delta(at(s),at(s+.10));
        if(!norm(v)||dot(v,axis)/norm(v)<dm.cos(maxSeatAngle))throw new Error('Reduce the bend at the gate attachment face.');
    }
    const grade=surface(centre.x,centre.y);
    if(!Number.isFinite(grade))throw new Error('A gate needs surveyed terrain.');
    let relief=0;
    for(const s of [-seat,0,seat])for(const lateral of [-.5,0,.5]){
        const p=along(s,lateral),z=surface(p.x,p.y);
        if(!Number.isFinite(z)) throw new Error('Part of the gate footprint has no surveyed terrain.');
        relief=Math.max(relief,Math.abs(grade-z));
    }
    // Keep gap and course trimming in guide order, even for a reversed assembly.
    const bearing=flipSwing?dm.atan2(-axis.y,-axis.x):dm.atan2(axis.y,axis.x);
    return {choice,fraction,centre,bearing,grade,relief,gap,lower,upper};
}
export function planDryStoneGateInsertion(record,feature,surface){
    const path=dryStonePath(record.anchors,record.closed,record.shapePreset,record.profile.cornerRadius),plan=gatePlan(path,feature,surface);
    const courses=planDryStoneFeatures({...record,profile:{...record.profile,gate:feature,features:undefined}},surface).courses;
    return {...plan,courses};
}
// Preserve authoring order/IDs; sort only physical intervals. Closed walls
// are cut between adjacent gates cyclically; a gate can straddle the seam.
export function planDryStoneFeatures(record,surface){
    const features=attachedWallFeatures(record.profile);
    if(!features.length)return {features:[],courses:[record.anchors]};
    const path=dryStonePath(record.anchors,record.closed,record.shapePreset,record.profile.cornerRadius),{length,closed}=path;
    if(path.samples.length>2)validateDryStoneGuide(path);
    const plans=features.map(f=>({...gatePlan(path,f,surface),id:f.id})).sort((a,b)=>a.lower-b.lower);
    const courses=[],courseGates=[];
    function course(from,to,left,right){
        if(to-from<Math.max(left?featurePolicy(left.choice).minCourse:0,right?featurePolicy(right.choice).minCourse:0)-1e-9)
            throw new Error('Features overlap or leave insufficient masonry between them.');
        const pts=path.slice(from,to);
        if(left)pts[0]=left.gap[1];if(right)pts[pts.length-1]=right.gap[0];
        // Prevent a tiny final sample from reversing the fitted tangent when
        // the seat adjustment is larger than the 25 mm arc sample spacing.
        if(path.samples.length>2){
            const trim=(end,gate,sign)=>{
                if(!gate)return;
                const chord=delta(...gate.gap),length=norm(chord);
                const axis={x:chord.x/length,y:chord.y/length};
                while(pts.length>2){const i=end?pts.length-2:1,root=end?pts.at(-1):pts[0];
                    if(sign*dot(delta(root,pts[i]),axis)>.08)break;pts.splice(i,1);}
            };
            trim(false,left,1);trim(true,right,-1);
        }
        courses.push(pts);courseGates.push([left?.id??null,right?.id??null]);
    }
    if(closed){
        for(let i=0;i<plans.length;i++){
            const a=plans[i],b=plans[(i+1)%plans.length];
            course(a.upper,b.lower+(i===plans.length-1?length:0),a,b);
        }
    }else{
        course(0,plans[0].lower,null,plans[0]);
        for(let i=1;i<plans.length;i++)course(plans[i-1].upper,plans[i].lower,plans[i-1],plans[i]);
        course(plans.at(-1).upper,length,plans.at(-1),null);
    }
    return {features:plans,courses,courseGates,path};
}
