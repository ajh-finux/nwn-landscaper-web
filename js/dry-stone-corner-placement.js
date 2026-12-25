// SPDX-License-Identifier: MIT
import { dryStonePath, validateDryStoneGuide } from './dry-stone-path.js';
import { attachedWallFeatures, withWallFeatures } from './dry-stone-features.js';
import { planDryStoneTapers, setDryStoneTermination } from './dry-stone-tapers.js';

export const WALL_CORNER_ANGLES=Object.freeze({'wall-corner-90':90,'wall-corner-45':45});
const cornerLength=2.4;

export function planDryStoneCorner({ anchors, closed, shapePreset, profile, junctionStubOf },
    end, angle, pointer, flip = false) {
    const p=profile.dryStone;
    if(closed || anchors.length<2 || anchors.length>=20 || !['start','end'].includes(end) ||
        ![45,90].includes(angle) || !p)
        throw new Error('Choose a free endpoint on an open dry-stone wall with room for another node.');
    if(junctionStubOf && end==='start')throw new Error('The T branch stays joined at this end. Pick its free tip.');

    if(anchors.length>2 && (p.cornerRadius>0 || !['open-polyline','open-rectangle','open-zigzag'].includes(shapePreset)))
        throw new Error('Use an open wall with straight legs to add a sharp corner.');
    const first=end==='start', tip=anchors[first?0:anchors.length-1], inner=anchors[first?1:anchors.length-2];
    const dx=tip.x-inner.x, dy=tip.y-inner.y, leg=Math.hypot(dx,dy);
    if(leg<.15)throw new Error('This endpoint needs a longer straight leg before the corner.');
    const cross=dx*(pointer.y-tip.y)-dy*(pointer.x-tip.x);
    const side=(cross<0?-1:1)*(flip?-1:1), bearing=Math.atan2(dy,dx)+side*angle*Math.PI/180;
    const next={x:tip.x+cornerLength*Math.cos(bearing),y:tip.y+cornerLength*Math.sin(bearing)};
    const straight=anchors.map(({x,y})=>({x,y}));
    const points=first?[next,...straight]:[...straight,next];
    const old=dryStonePath(anchors,false,shapePreset,p.cornerRadius);
    const guide=dryStonePath(points,false,'open-polyline',0);
    validateDryStoneGuide(guide);
    const features=attachedWallFeatures(p).map(f=>({...f,fraction:(f.fraction*old.length+(first?cornerLength:0))/guide.length}));
    // The clicked tip becomes an interior joint. Its terminal fitting
    // cannot follow it onto the new free end. Keep the opposite tip intact.
    const profileWithoutEnd={...setDryStoneTermination(p,end,null),cornerRadius:0};
    const dryStone=features.length?withWallFeatures(profileWithoutEnd,features):profileWithoutEnd;
    planDryStoneTapers(points,false,'open-polyline',dryStone,{compact:!!junctionStubOf});
    return {anchors:points,shapePreset:'open-polyline',dryStone,tip,next,angle};
}
