// SPDX-License-Identifier: MIT
// A retained import is a verified historical area, not the current live module.
import { loaderAreaLink } from './procedural-loader-link.js';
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
export async function retainedNativeLink(binding,base,{region}={}) {
    const [registry,catalog]=await Promise.all([manifest(),catalogue()]);
    const row=nativeTarget(registry,binding,catalog);
    const url=new URL(loaderAreaLink(row,catalog.workspace,base,{region:region??binding.region,areaId:binding.areaId}));
    url.searchParams.set('finuxTool','landscaper');
    return url.href;
}
