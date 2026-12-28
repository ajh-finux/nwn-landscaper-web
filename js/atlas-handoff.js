// SPDX-License-Identifier: MIT
// Atlas evidence selects only a pinned retained regional document. No native
// module identity is inferred from a resref, image, layer title or map geometry.
import { openPackage } from './region-loader.js';
import { overviewPackagePath } from './procedural-loader-link.js';
// Synthetic fixture is the only reviewed public default. Deployments may
// substitute their own reviewed pins; private maps and native bindings are not bundled.
export const retainedAtlasSource=Object.freeze({
    regionId:'perf-4',documentRegionId:'perf-4',frame:'region',path:'demo/region.json',
    overviewSha256:'1293c54c2917215c20507aedb0bad29fca0ac21632481765d89e9b0c2d482c77',
    gridSha256:'234b6bba01c11952954dbc49490475e2d6f2a51a6bf1ee9e261c248d3e0e1c4f',
    nativeBindingSha256:null,nativeSummaryRegistrationSha256:null,nativeSummarySourceHashes:Object.freeze({}),
});
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const areaId=s=>typeof s==='string'&&/^[a-z0-9_-]{1,64}$/.test(s);
const check=(condition,message)=>{if(!condition)throw Error(message);};
export function atlasAreaFeatures(manifest,frame){
    const f=manifest.frames.find(x=>x.id===frame);
    const grid=manifest.layers.filter(x=>x.id==='area-grid'&&x.frame===frame&&x.type==='vector');
    return f?.units==='metres'&&grid.length===1?grid[0].features.filter(x=>x.kind==='area'&&x.type==='Polygon'&&areaId(x.id)&&x.points.length===4):[];
}
export function atlasAreaAt(features,point){
    const matches=features.filter(f=>{const xs=f.points.map(p=>p[0]),ys=f.points.map(p=>p[1]);return point[0]>Math.min(...xs)&&point[0]<Math.max(...xs)&&point[1]>Math.min(...ys)&&point[1]<Math.max(...ys);});
    return matches.length===1?matches[0].id:null;
}
export function verifyAtlasArea(document,binding){
    check(binding?.type==='atlas-gis-handoff/v1'&&binding.regionId===retainedAtlasSource.regionId&&binding.overviewSha256===retainedAtlasSource.overviewSha256&&binding.gridSha256===retainedAtlasSource.gridSha256&&areaId(binding.areaId)&&hash(binding.areaSha256)&&binding.moduleId===null,'Invalid Atlas editor binding');
    const r=document?.region;check(r?.id===retainedAtlasSource.documentRegionId&&r.gridSha256===binding.gridSha256&&Array.isArray(r.areaIndex),'The GIS document does not match the registered Atlas region/grid');
    check(Object.entries(retainedAtlasSource.nativeSummarySourceHashes).every(([id,sha])=>r.sourceHashes?.[id]===sha),'Native summary converted source no longer matches the GIS authoring overview');
    const matches=r.areaIndex.filter(e=>e.areaId===binding.areaId);const entry=matches[0];
    check(matches.length===1&&entry.resref===binding.areaResref&&entry.availability==='loaded'&&entry.sha256===binding.areaSha256&&r.sourceHashes?.[binding.areaId]===binding.areaSha256&&document.areas.filter(a=>a.id===binding.areaId).length===1,'Selected area is absent, unconverted or stale in the pinned GIS source');
    return entry;
}
export async function resolveAtlasHandoff({manifest,frame,selected,configured,base,signal,fetcher}){
    const pin=retainedAtlasSource;
    check(frame===pin.frame&&manifest.frames.some(f=>f.id===frame&&f.regionId===pin.regionId&&f.units==='metres'),'This Atlas frame has no registered GIS source');
    const features=atlasAreaFeatures(manifest,frame).filter(f=>f.id===selected);
    check(features.length===1,'Select one unambiguous registered area');
    const evidence=manifest.layers.filter(l=>l.frame===frame&&l.evidence?.kind==='native-summary-png');
    if(pin.nativeSummaryRegistrationSha256)check(evidence.length>0&&evidence.every(l=>l.evidence.regionId===pin.regionId&&l.evidence.registrationSha256===pin.nativeSummaryRegistrationSha256&&l.evidence.registrationGridSha256===pin.gridSha256&&Object.hasOwn(pin.nativeSummarySourceHashes,l.areaId)),'Atlas source registration has changed; refresh its reviewed binding');
    else check(!evidence.length&&manifest.frames.some(f=>f.id===frame&&f.authoringBase?.regionId===pin.documentRegionId&&f.authoringBase?.sha256===pin.overviewSha256),'Synthetic source registration mismatch');
    const path=overviewPackagePath(configured||pin.path,base);check(path,'Invalid configured GIS source');
    const result=await openPackage(path,{origin:new URL(base).origin,relativeTo:base,signal,fetcher:fetcher??((url,opts)=>fetch(url,{...opts,cache:'no-store'})),expectedSha256:pin.overviewSha256});
    const r=result.document.region;const entry=r?.areaIndex.filter(e=>e.areaId===selected);check(entry?.length===1,'Selected area has no unique registered GIS entry');
    const e=entry[0],p=e.placement;
    check(e.availability==='loaded'&&hash(e.sha256),'Selected area is unconverted or has no retained GIS revision');
    check(p?.rotation===0&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(e.width)&&Number.isFinite(e.height),'Unsupported selected area placement');
    const corners=[[p.x,p.y],[p.x+e.width,p.y],[p.x+e.width,p.y+e.height],[p.x,p.y+e.height]].map(JSON.stringify).sort();
    check(JSON.stringify(features[0].points.map(JSON.stringify).sort())===JSON.stringify(corners),'Atlas area footprint differs from pinned GIS grid');
    const binding=Object.freeze({type:'atlas-gis-handoff/v1',region:path,regionId:pin.regionId,overviewSha256:pin.overviewSha256,gridSha256:pin.gridSha256,areaId:selected,areaResref:e.resref,areaSha256:e.sha256,moduleId:null});
    verifyAtlasArea(result.document,binding);return binding;
}
export function atlasHandoffParams(binding,base){
    const path=overviewPackagePath(binding?.region,base);
    check(binding?.type==='atlas-gis-handoff/v1'&&path===binding.region&&binding.regionId===retainedAtlasSource.regionId&&binding.overviewSha256===retainedAtlasSource.overviewSha256&&binding.gridSha256===retainedAtlasSource.gridSha256&&areaId(binding.areaId)&&areaId(binding.areaResref)&&hash(binding.areaSha256)&&binding.moduleId===null,'Invalid Atlas handoff');
    return new URLSearchParams({region:path,focusArea:binding.areaId,atlasRegion:binding.regionId,atlasOverviewSha:binding.overviewSha256,atlasGridSha:binding.gridSha256,atlasResref:binding.areaResref,atlasAreaSha:binding.areaSha256});
}
export function parseAtlasHandoff(params,base){
    if(![...params.keys()].some(k=>k.startsWith('atlas')))return null;
    const keys=['region','focusArea','atlasRegion','atlasOverviewSha','atlasGridSha','atlasResref','atlasAreaSha'];check(keys.every(k=>params.getAll(k).length===1),'Incomplete or ambiguous Atlas handoff');
    const binding={type:'atlas-gis-handoff/v1',region:params.get('region'),areaId:params.get('focusArea'),regionId:params.get('atlasRegion'),overviewSha256:params.get('atlasOverviewSha'),gridSha256:params.get('atlasGridSha'),areaResref:params.get('atlasResref'),areaSha256:params.get('atlasAreaSha'),moduleId:null};
    atlasHandoffParams(binding,base);return Object.freeze(binding);
}
