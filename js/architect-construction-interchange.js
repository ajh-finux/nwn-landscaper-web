// SPDX-License-Identifier: MIT
import {readGeometryDraft,writeGeometryDraft} from './architect-assembly-model.js';
import {loadConstruction,newConstructionId,saveConstruction} from './architect-construction-drafts.js';

export const buildingBundleLimit=512*1024;
const schema='finux-building', axes='x-east-y-up-z-south';
const record=(v)=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const sameKeys=(v,keys)=>record(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));

export function writeBuildingBundle(parts){
    const draft=JSON.parse(writeGeometryDraft(parts));
    const raw=JSON.stringify({format:schema,version:1,frame:{units:'metres',axes},draft});
    readBuildingBundle(raw);
    return raw;
}

export function readBuildingBundle(raw){
    if(typeof raw!=='string'||raw.length>buildingBundleLimit||
        new TextEncoder().encode(raw).byteLength>buildingBundleLimit)
        throw Error('Building file exceeds the 512 KiB limit.');
    let value;
    try{value=JSON.parse(raw);}catch{throw Error('Not a valid building JSON file.');}
    if(!sameKeys(value,['format','version','frame','draft'])||value.format!==schema||value.version!==1||
        !sameKeys(value.frame,['units','axes'])||value.frame.units!=='metres'||value.frame.axes!==axes)
        throw Error('Unsupported building file or coordinate frame.');
    if(!sameKeys(value.draft,['schema','parts']))throw Error('Unsupported building draft envelope.');
    return readGeometryDraft(JSON.stringify(value.draft));
}

export function exportConstructionBundle(storage,id){
    const {raw,parts}=loadConstruction(storage,id);
    if(raw===null)throw Error('This construction has not been saved yet.');
    return writeBuildingBundle(parts);
}

export function importConstructionCopy(storage,raw,makeId=newConstructionId){
    // Complete validation before allocating or modifying a local construction.
    const parts=readBuildingBundle(raw),id=makeId();
    saveConstruction(storage,id,parts,null);
    return {id,count:parts.length};
}
