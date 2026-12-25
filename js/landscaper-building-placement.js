// SPDX-License-Identifier: MIT
import {buildingBundleLimit,readBuildingBundle} from './architect-construction-interchange.js';
import {buildingPointToArea} from './building-placement-workflow.js';
import {partGeometry} from './architect-assembly-model.js';

// Area metadata, not a native placeable, walkmesh or transition. Keep every
// source part (including floor and stair metadata) in its original frame.
export const buildingPlacementKey='finuxArchitectPlacements';
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(id);
const finite=Number.isFinite;

export function makeBuildingPlacement(raw,{id,east,north,elevation,bearing=0},{width,height}){
    if(!validId(id)||![east,north,elevation,bearing,width,height].every(finite)||Math.abs(bearing)>2*Math.PI||width<=0||height<=0)
        throw Error('A named building placement and finite area coordinates are required.');
    if(east<0||north<0||east>width||north>height)throw Error('The building origin is outside the area.');
    const parts=readBuildingBundle(raw);
    if(!parts.length)throw Error('An empty construction cannot be placed.');
    for(const part of parts){
        const g=partGeometry(part);
        if(!g)throw Error('The construction contains an unsupported part.');
        const [x,,z]=g.center,[rx,,rz]=g.half;
        for(const dx of [-rx,rx])for(const dz of [-rz,rz]){
            const p=placedBuildingPoint([x+dx,0,z+dz],{east,north,elevation,bearing});
            if(p.x< -1e-9||p.x>width+1e-9||p.y< -1e-9||p.y>height+1e-9)
                throw Error('The whole building must fit within the target area.');
        }
    }
    return {version:1,id,origin:{east,north,elevation,bearing},building:JSON.parse(raw)};
}

export function readBuildingPlacements(extra,areaSize){
    const saved=extra?.[buildingPlacementKey];
    if(saved===undefined)return [];
    if(!Array.isArray(saved)||saved.length>32)throw Error('Invalid building placements.');
    // Validate persisted metadata, not just the first view of a source file.
    if(new TextEncoder().encode(JSON.stringify(saved)).byteLength>buildingBundleLimit)
        throw Error('Building placements exceed this area’s 512 KiB limit.');
    const ids=new Set();
    return saved.map(row=>{
        if(row?.version!==1||ids.has(row.id))throw Error('Unsupported or duplicate building placement.');
        const result=makeBuildingPlacement(JSON.stringify(row.building),{...row.origin,id:row.id},areaSize);
        ids.add(result.id);
        return result;
    });
}

export function addBuildingPlacement(extra,source,origin,areaSize){
    const existing=readBuildingPlacements(extra,areaSize),next=makeBuildingPlacement(source,origin,areaSize);
    const candidate={...extra,[buildingPlacementKey]:[...existing,next]};
    readBuildingPlacements(candidate,areaSize);
    return candidate;
}

export function placedBuildingPoint(sourcePoint,{east,north,elevation,bearing=0}){
    if(!Array.isArray(sourcePoint)||sourcePoint.length!==3||![...sourcePoint,east,north,elevation,bearing].every(finite))
        throw Error('Invalid building point.');
    return buildingPointToArea({x:sourcePoint[0],y:sourcePoint[1],z:sourcePoint[2]},
        {x:east,y:north,z:elevation,bearing});
}

export function placedBuildingBundle(placement){
    const raw=JSON.stringify(placement.building);
    readBuildingBundle(raw);
    return raw;
}

// Validate before CanvasDocument opens the undo boundary. No scene or storage side effects here.
export function prepareBuildingCommand(area,command){
    if(area.canvas||area.kind!=='surface')throw Error('Building placement requires one surface area.');
    const size={width:area.sizeX,height:area.sizeY},extra={[buildingPlacementKey]:area[buildingPlacementKey]};
    let next;
    if(command.type==='building-place')next=addBuildingPlacement(extra,command.source,command.origin,size)[buildingPlacementKey];
    else if(command.type==='building-remove'){
        const rows=readBuildingPlacements(extra,size);
        if(!rows.some(r=>r.id===command.id))throw Error('Building placement not found.');
        next=rows.filter(r=>r.id!==command.id);
    }else throw Error('Unsupported building command.');
    return ()=>{area[buildingPlacementKey]=next;};
}

export function guardBuildingExport(area){
    if(area[buildingPlacementKey]?.length)throw Error('Native export and path checking are unavailable for Architect constructions: geometry and collision are not compiled yet. Save the editable area instead, or remove the placements.');
}
