// SPDX-License-Identifier: MIT
import * as dm from './dmath.js';
import { attachedWallFeatures, featurePolicy } from './dry-stone-features.js';
import { dryStonePath } from './dry-stone-path.js';
import { dryStoneStubTip, MIN_T_STUB_LENGTH, T_STUB_LENGTH, validateDryStoneStubDirection } from './dry-stone-loop-break.js';

export function splineJunctionSeat(host, fraction) {
    if(!host?.profile?.dryStone||!Number.isFinite(fraction)||fraction<0||fraction>1)
        throw new Error('Choose a station on a saved dry-stone wall.');
    const profile=host.profile.dryStone;
    const path=dryStonePath(host.anchors,!!host.closed,host.shapePreset,profile.cornerRadius);
    const station=fraction*path.length, delta=.28;
    if(!path.closed && (station<.55 || path.length-station<.55))
        throw new Error('A T needs wall on both sides; move inward from the endpoint.');
    const root=path.at(station), previous=path.at(station-delta), next=path.at(station+delta);
    const left=dm.hypot(root.x-previous.x,root.y-previous.y),right=dm.hypot(next.x-root.x,next.y-root.y);
    if(Math.min(left,right)<1e-6||((root.x-previous.x)*(next.x-root.x)+(root.y-previous.y)*(next.y-root.y))/(left*right)<.55)
        throw new Error('An abrupt corner has no single T direction; adjust slightly along the wall.');
    for(const f of attachedWallFeatures(profile)){
        const d=Math.abs(f.fraction*path.length-station);
        if((path.closed?Math.min(d,path.length-d):d)<featurePolicy(f.choice).halfLength+.8)
            throw new Error('Place the T clear of the existing opening.');
    }
    const normalBearing=dm.atan2(next.x-previous.x,-(next.y-previous.y));
    return {path,root,previous,normalBearing};
}
export function planDryStoneSplineJunction(area, host, fraction, id, {bearing,length=undefined,checkNearby=true,targetId,targetFraction}={}) {
    const seat=splineJunctionSeat(host,fraction);
    let landing=null;
    if(targetId!==undefined||targetFraction!==undefined){
        const target=(area.paintCurves??[]).find(w=>w.id===targetId&&w.id!==host.id);
        if(!target?.profile?.dryStone||!Number.isFinite(targetFraction)||bearing!==undefined||length!==undefined)
            throw new Error('Choose a different saved dry-stone wall and station, without an explicit angle or length.');
        const targetSeat=splineJunctionSeat(target,targetFraction);
        const dx=targetSeat.root.x-seat.root.x,dy=targetSeat.root.y-seat.root.y;
        bearing=dm.atan2(dy,dx);length=dm.hypot(dx,dy);
        const approach=Math.abs(dm.cos(bearing-targetSeat.normalBearing));
        if(approach<Math.SQRT1_2-1e-9)throw new Error('Approach the destination wall at 45° or steeper.');
        landing={id:target.id,clearance:.85/approach+.025,tip:targetSeat.root};
    }
    length??=T_STUB_LENGTH;
    if(!Number.isFinite(length)||length<MIN_T_STUB_LENGTH)throw new Error('The T stub must be at least 1.2 m long.');
    const tip=landing?.tip??dryStoneStubTip(seat.root,length,bearing??seat.normalBearing);
    // The clearance is normal to the host. On a diagonal the first metre
    // of the arm can still be in the seat, just as at the destination.
    const projection=Math.abs(dm.cos((bearing??seat.normalBearing)-seat.normalBearing));
    const departure=projection>=Math.SQRT1_2-1e-9 ? Math.max(1,.85/projection+.025) : 1;
    if(checkNearby)validateDryStoneStubDirection(area,[seat.root,tip],id,host.id,seat.path,landing,departure);
    const {gate,features,terminations,...dryStone}=host.profile.dryStone;
    return {id,anchors:[seat.root,tip],shapePreset:'open-polyline',profile:{...host.profile,dryStone:{...dryStone,cornerRadius:0}},
        junctionStubOf:host.id,junctionStation:fraction,
        ...(landing&&{junctionTargetOf:landing.id,junctionTargetStation:targetFraction})};
}
