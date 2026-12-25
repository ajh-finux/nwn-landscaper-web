// SPDX-License-Identifier: MIT
import {readGeometryDraft,writeGeometryDraft} from './architect-assembly-model.js';
export const legacyConstruction='legacy';
export const constructionDraftRoot='finux.architect.geometry.v1';
const prefix=constructionDraftRoot+'.draft.';
const pattern=/^\d{13}-[a-f0-9-]{36}$/;
export function newConstructionId(now=Date.now(),uuid=crypto.randomUUID()){
    const id=now+'-'+uuid;
    if(!pattern.test(id))throw Error('Could not allocate a construction draft.');
    return id;
}
export function constructionDraftKey(id){
    if(id===legacyConstruction)return constructionDraftRoot;
    if(!pattern.test(id))throw Error('Invalid construction draft ID.');
    return prefix+id;
}
export function loadConstruction(storage,id){
    const raw=storage.getItem(constructionDraftKey(id));
    return {raw,parts:raw===null?[]:readGeometryDraft(raw)};
}
export function saveConstruction(storage,id,parts,before){
    const key=constructionDraftKey(id);
    if(storage.getItem(key)!==before)throw Error('This draft changed in another tab. Those edits were not overwritten.');
    const raw=writeGeometryDraft(parts);storage.setItem(key,raw);return raw;
}
export function listConstructions(storage){
    const ids=new Set();
    for(let i=0;i<storage.length;i++){
        const key=storage.key(i);
        if(key===constructionDraftRoot)ids.add(legacyConstruction);
        else if(key?.startsWith(prefix)&&pattern.test(key.slice(prefix.length)))ids.add(key.slice(prefix.length));
    }
    return [...ids].sort((a,b)=>a===legacyConstruction?1:b===legacyConstruction?-1:b.localeCompare(a)).flatMap(id=>{
        try{
            const {parts}=loadConstruction(storage,id);
            return [{id,label:id===legacyConstruction?'Original assembly draft':'Construction · '+new Date(Number(id.slice(0,13))).toLocaleString(),
                count:parts.length}];
        }catch{return [];}
    });
}
