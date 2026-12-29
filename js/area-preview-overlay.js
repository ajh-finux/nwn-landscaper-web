// SPDX-License-Identifier: MIT
// Shared same-origin view of the existing, validated regional browser draft.
import {RouteHistory,validateRegionEdits,seamReport} from './region-editor.js';
import {projectProceduralLayers} from './authoring-layers.js';
import {validStroke,maxStrokes,qualifyElevationStroke} from './procedural-elevation-brush.js';
import {legacyMapState} from './procedural-legacy-map.js';
import {sha256,changedRouteAreaIds} from './region-loader.js';
import {fingerprintAreaPreview,openAreaPreviewCache,areaPreviewJob} from './area-preview.js';
const encoder=new TextEncoder();
export function regionalDraftKey(doc){
    const r=doc.region;
    return 'finux:regional-elevation:1:'+JSON.stringify([r.id,Object.entries(r.sourceHashes).sort(([a],[b])=>a.localeCompare(b)).map(([id,h])=>[id,h,r.areaIndex.find(e=>e.areaId===id).placement])]);
}
export async function readPreviewDraft(doc,storage=localStorage){
    const key=regionalDraftKey(doc),history=new RouteHistory(doc);
    const raw=storage.getItem(key+':routes'),brush=storage.getItem(key),legacy=storage.getItem(key+':legacy-map');
    const edits=raw?validateRegionEdits(doc,JSON.parse(raw)):null;
    if(edits)history.commit(edits.routes,edits.authoringLayers,'read-preview-draft');
    const pending=changedRouteAreaIds(doc,doc.region.routes,history.routes);
    const strokes=brush?JSON.parse(brush):[];
    if(!Array.isArray(strokes)||strokes.length>maxStrokes||!strokes.every(validStroke))throw Error('Cannot verify saved elevation draft');
    const seams=strokes.length?seamReport(doc):[],areas=new Map();
    for(const stroke of strokes)for(const id of qualifyElevationStroke(doc,stroke,seams)){
        pending.add(id);
        const q=areas.get(id)??[];q.push(stroke);areas.set(id,q);
    }
    if(legacy)for(const [id,state] of legacyMapState(JSON.parse(legacy),new Set(doc.region.areaIndex.map(e=>e.areaId)))){
        if(state.removed)pending.add(id);
        const q=areas.get(id)??[];q.push(state);areas.set(id,q);
    }
    if(edits?.elevationImport)for(const e of doc.region.areaIndex){const q=areas.get(e.areaId)??[];q.push(edits.elevationImport);areas.set(e.areaId,q);}
    const areaDrafts=new Map();
    for(const [id,data] of areas)areaDrafts.set(id,await sha256(encoder.encode(JSON.stringify(data))));
    const layers=new Map(projectProceduralLayers(history.authoringLayers).map(l=>[l.id,l]));
    return {routes:history.routes,layerStates:layers,areaDrafts,pending};
}
export function createAreaPreviewOverlay(onChange=()=>{},storage=localStorage){
    let doc,cache,jobs,epoch=0,enabledKey,dead=false,timer;
    const tiles=new Map(),pending=new Set();let status='Draft area previews · schematic';
    function changed(){onChange({tiles,pending,status})}
    function selection(){
        if(!enabledKey)return [];
        try{const v=JSON.parse(storage.getItem(enabledKey)??'[]');return Array.isArray(v)?[...new Set(v)].filter(id=>doc.region.areaIndex.some(e=>e.areaId===id)):[];}catch{return []}
    }
    async function refresh(){
        if(!doc||dead)return;
        const my=++epoch,d=doc;
        try{
            const source=await readPreviewDraft(d,storage);
            if(my!==epoch||dead)return;
            pending.clear();for(const id of source.pending)pending.add(id);
            const ids=selection();for(const id of tiles.keys())if(!ids.includes(id))tiles.delete(id);
            status=ids.length?'Checking '+ids.length+' draft area preview(s)…':'No generated draft area previews.';
            changed();
            cache??=openAreaPreviewCache();jobs??=areaPreviewJob(cache);
            const opts={workspace:'retained:'+d.region.id+':'+d.region.gridSha256,rendererPin:'area-preview-linework-v3',...source};
            // Sequential bounded per-area work; source or draft changes supersede outstanding results.
            for(const areaId of ids){
                if(my!==epoch||dead)return;
                const snap=await fingerprintAreaPreview(d,{...opts,areaId});
                if(my!==epoch||dead)return;
                if(tiles.get(areaId)?.key===snap.key)continue;
                tiles.delete(areaId);changed();
                const result=await jobs.generate(snap);
                if(my!==epoch||dead)return;
                if(!result.preview)continue;
                const svg=result.preview.svg.replace('<svg ','<svg width="256" height="256" ');
                const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
                const im=new Image();
                try{im.src=url;await im.decode()}finally{URL.revokeObjectURL(url)}
                if(my!==epoch||dead)return;
                tiles.set(areaId,{...result.preview,image:im});changed();
            }
            const empty=[...tiles.values()].filter(t=>t.pathCount===0).length;
            status=tiles.size+' current draft preview(s) · schematic overlay, not native'+(empty?' · '+empty+' without included road/stream paths':'');changed();
        }catch(e){if(my===epoch&&!dead){tiles.clear();pending.clear();status='Draft previews unavailable: '+e.message;changed()}}
    }
    function schedule(){clearTimeout(timer);timer=setTimeout(()=>void refresh(),75)}
    function storageChanged(e){if(doc&&(e.key===enabledKey||e.key?.startsWith(regionalDraftKey(doc))))schedule()}
    window.addEventListener('storage',storageChanged);
    return {tiles,pending,get status(){return status},setDocument(value){if(doc===value)return;epoch++;doc=value;tiles.clear();pending.clear();enabledKey=value?.region?'finux:area-preview-enabled:'+value.region.id+':'+value.region.gridSha256:null;changed();if(enabledKey)schedule()},
        async enable(id){if(!doc||!doc.region.areaIndex.some(e=>e.areaId===id&&e.availability==='loaded'))throw Error('Select a loaded registered area');const ids=selection();if(!ids.includes(id))storage.setItem(enabledKey,JSON.stringify([...ids,id]));await refresh();},
        refresh:schedule,close(){dead=true;epoch++;clearTimeout(timer);window.removeEventListener('storage',storageChanged);void cache?.close();tiles.clear();pending.clear()}};
}
