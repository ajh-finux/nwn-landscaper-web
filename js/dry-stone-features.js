// SPDX-License-Identifier: MIT
// Versioned attachment policy. A feature definition, not the placement UI,
// specifies the host, station, reserved length, and qualification boundary.
const gate = Object.freeze({ host:'dry-stone', location:'intermediate', attachment:'replace',
    halfLength:1.335, clearHalf:1.15, minCourse:1.2, levelTolerance:.001, seatLateralTolerance:.04,
    maxSeatAngle:Math.PI/36, native:true, nativeWallHeightFt:4 });
const pending = (location,attachment,extra={})=>Object.freeze({host:'dry-stone',location,attachment,native:false,...extra});
export const WALL_FEATURE_PLACEMENT = Object.freeze({
    'wall-field':gate,'wall-garden':gate,'wall-iron':gate,'wall-arch-timber':gate,'wall-arch-iron':gate,
    'wall-taper':pending('endpoint','terminate',{length:1.56}),
    'wall-round-end':pending('endpoint','cap'), 'wall-stepped-end':pending('endpoint','replace'),
    'wall-square-pillar':pending('endpoint','terminate'), 'wall-boulder-end':pending('endpoint','terminate'),
    'wall-squeeze':Object.freeze({...gate,halfLength:.559,clearHalf:.187}), 'wall-ladder':pending('intermediate','overlay'),
    'wall-steps':pending('intermediate','overlay'), 'wall-open-arch':gate,
    'wall-collapse':pending('intermediate-or-endpoint','replace',{variableLength:true}),
});
export const featurePolicy = choice=>Object.hasOwn(WALL_FEATURE_PLACEMENT,choice)?WALL_FEATURE_PLACEMENT[choice]:null;
export const canFlipSwing = choice => choice === 'wall-field' || choice === 'wall-garden';
export const validSwing = f => !Object.hasOwn(f,'flipSwing') || (canFlipSwing(f.choice) && typeof f.flipSwing === 'boolean');
export const attachedWallFeatures = profile=>profile?.features??(profile?.gate?[{id:'legacy',...profile.gate}]:[]);
export const hasWallFeatures = profile=>attachedWallFeatures(profile).length>0;
export function validateWallFeatures(features){
    if(!Array.isArray(features))throw new Error('Invalid wall feature collection.');
    const seen=new Set();
    return features.map(f=>{
        if(!f||typeof f!=='object'||Array.isArray(f)||Object.keys(f).some(k=>!['id','choice','fraction','flipSwing'].includes(k))||!validSwing(f)||
            typeof f.id!=='string'||!/^([a-zA-Z0-9_-]{1,16})$/.test(f.id)||seen.has(f.id)||
            !featurePolicy(f.choice)?.native||!Number.isFinite(f.fraction)||f.fraction<0||f.fraction>=1)
            throw new Error('Invalid or unqualified attached wall feature.');
        seen.add(f.id);return {id:f.id,choice:f.choice,fraction:f.fraction,...(f.flipSwing?{flipSwing:true}:{})};
    });
}
export function withWallFeatures(profile, features){
    const next={...profile}; delete next.gate;delete next.features;
    const validated=validateWallFeatures(features);
    // Preserve the original group ID and wire format for a legacy single gate.
    if(validated.length===1&&validated[0].id==='legacy') {
        const {id,...gate}=validated[0];next.gate=gate;
    }else if(validated.length)next.features=validated;
    return next;
}
export function wallFeatureGroupId(wallId,featureId='legacy',choice){
    return ((choice==='wall-squeeze'||choice==='wall-open-arch')?'dry-stone-fitting-':'dry-stone-gate-')+wallId+(featureId==='legacy'?'':'-'+featureId);
}
export const wallFeatureGroupIds = record=>attachedWallFeatures(record?.profile?.dryStone).map(f=>wallFeatureGroupId(record.id,f.id,f.choice));
