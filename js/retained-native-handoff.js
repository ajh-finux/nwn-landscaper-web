// SPDX-License-Identifier: MIT
// A retained import is a verified historical area, not the current live module.
import { loaderAreaLink, parseLoaderArea } from './procedural-loader-link.js';
import { retainedAtlasSource } from './atlas-handoff.js';
const manifestSha = retainedAtlasSource.nativeBindingSha256;
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const check = (ok, message) => { if (!ok) throw new Error(message); };
let manifestPromise, catalogPromise, catalogAt=0;
async function manifest() {
    manifestPromise ??= (async()=>{
        check(hex(manifestSha),'No native registry installed for this synthetic review');
        const r=await fetch(new URL('../retained-native-bindings.json',import.meta.url),{credentials:'same-origin',redirect:'error',cache:'no-store'});
        check(r.ok,'No installed retained native registry');
        const bytes=await r.arrayBuffer();
        check(bytes.byteLength<512*1024,'Native registry exceeds size limit');
        const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
        check(sha===manifestSha,'Native registry digest mismatch');
        return JSON.parse(new TextDecoder().decode(bytes));
    })().catch(e=>{manifestPromise=null;throw e});
    return manifestPromise;
}
async function catalogue() {
    if(catalogPromise&&Date.now()-catalogAt<60000)return catalogPromise;
    catalogAt=Infinity;
    catalogPromise=(async()=>{
        const r=await fetch('/api/module-catalog',{headers:{'X-Landscaper':'1'},credentials:'same-origin',redirect:'error',cache:'no-store'});
        check(r.ok,'Native Landscaper catalogue unavailable in this review');
        const result=await r.json();catalogAt=Date.now();return result;
    })().catch(e=>{catalogPromise=null;throw e});
    return catalogPromise;
}
export function nativeTarget(registry,binding,catalog) {
    check(registry?.schema==='finux-retained-native-bindings/v1'&&registry.regionId===retainedAtlasSource.documentRegionId&&registry.gridSha256===retainedAtlasSource.gridSha256&&registry.overviewSha256===retainedAtlasSource.overviewSha256&&hex(registry.moduleSourceSha256),'Invalid retained native registry');
    const n=registry.areas?.[binding?.areaId];
    check(binding&&binding.gridSha256===registry.gridSha256&&binding.overviewSha256===registry.overviewSha256&&n&&n.resref===binding.areaResref&&n.convertedSha256===binding.areaSha256&&hex(n.nativeSourceSha256),'Selected GIS revision does not match a retained native area');
    check(catalog?.schema==='landscaper-module-catalog/v1'&&typeof catalog.workspace==='string'&&Array.isArray(catalog.areas),'Native Landscaper catalogue unavailable');
    const matches=catalog.areas.filter(a=>a.nativeSnapshot?.areaResref===n.resref);
    check(matches.length===1,'No unique retained native area in this workspace');
    const row=matches[0], snap=row.nativeSnapshot;
    check(row.name===n.alias&&hex(row.revision)&&hex(row.documentSha256)&&snap.recordSha256===n.recordSha256&&snap.areSha256===n.areSha256&&snap.gitSha256===n.gitSha256,'Native source revision differs from the retained GIS import');
    return row;
}
export async function retainedNativeLink(binding,base,{region,sourceTool}={}) {
    const registry=await manifest(),catalog=await catalogue();
    const row=nativeTarget(registry,binding,catalog);
    const url=new URL(loaderAreaLink(row,catalog.workspace,base,{region:region??binding.region,areaId:binding.areaId}));
    url.searchParams.set('finuxTool','landscaper');
    if(sourceTool==='atlas'||sourceTool==='worldview')url.searchParams.set('returnSuite',sourceTool);
    return url.href;
}

/** A retained suite handoff may focus only the original same-origin suite
 * window, never a different browser, external page, or mutable map source. */
export function suiteReturnTool(params) {
    const values=params.getAll('returnSuite');
    return values.length===1&&['atlas','worldview'].includes(values[0])?values[0]:null;
}
export function originalSuiteWindow(current,tool) {
    if(!['atlas','worldview'].includes(tool))return null;
    try {
        const opener=current.opener,source=opener?.top;
        if(!source||source===current||source.closed||opener.closed||source.location.origin!==current.location.origin||
            source.location.pathname!==new URL('./',current.location.href).pathname)return null;
        const doc=source.document,marker=doc.querySelectorAll('meta[name="finux-review-build"]');
        if(marker.length!==1||!/^suite-[a-z0-9][a-z0-9-]{1,110}$/.test(marker[0].content)||!doc.querySelector('#finuxToolView')||!doc.querySelector('#topbar'))return null;
        return source;
    }catch{return null}
}
export function openRetainedSuiteWindow(url,source=window) {
    try {
        const target=new URL(url,source.document.baseURI);
        if(target.origin!==new URL(source.document.baseURI).origin||target.searchParams.get('finuxTool')!=='landscaper'||!suiteReturnTool(target.searchParams)||!target.searchParams.get('loadArea')||!hex(target.searchParams.get('revision')))return false;
        const child=source.open(target.href,'_blank');
        if(!child)return false;
        try{child.focus()}catch{}
        return true;
    }catch{return false}
}

/** Independently revalidate a trusted suite frame's exact target against the
 * pinned registry/catalogue. A URL/name alone cannot grant native navigation. */
export async function validateRetainedSuiteLink(url,base,tool){
    const target=new URL(url,base),home=new URL('./',base),params=target.searchParams;
    const keys=['loadArea','workspace','revision','returnRegion','focusArea','finuxTool','returnSuite'];
    check(target.origin===home.origin&&target.pathname===home.pathname&&!target.username&&!target.password&&!target.hash&&
        [...params.keys()].length===keys.length&&keys.every(k=>params.getAll(k).length===1)&&
        suiteReturnTool(params)===tool&&params.get('finuxTool')==='landscaper','Invalid retained suite navigation');
    check(new URL(params.get('returnRegion'),base).href===new URL(retainedAtlasSource.path,base).href,'Retained region differs from pinned overview');
    const areaId=params.get('focusArea'),registry=await manifest(),catalog=await catalogue(),n=registry.areas?.[areaId];
    check(n,'No exact retained native area for this selection');
    const row=nativeTarget(registry,{areaId,areaResref:n.resref,areaSha256:n.convertedSha256,gridSha256:registry.gridSha256,overviewSha256:registry.overviewSha256},catalog);
    const requested=parseLoaderArea(params);
    check(requested.name===row.name&&requested.workspace===catalog.workspace&&requested.revision===row.revision,'Retained native revision changed; reselect the area');
    return {...requested,areaId};
}
