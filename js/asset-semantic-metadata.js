// SPDX-License-Identifier: MIT
// Review-local classification and shared query contract. No pack approval or native install.
export const TAG_FIELDS=Object.freeze(['culture','material','colour','use','climate','condition']);
const aliases={color:'colour',role:'use',usage:'use'};
const bad=new Set(['unknown','unspecified','untagged','none','n-a','na','todo','tbd','null','placeholder']);
export function normalizeTag(raw){return typeof raw==='string'?raw.trim().toLowerCase().replace(/[\s_]+/g,'-').replace(/^-+|-+$/g,''):''}
export function normalizeTags(raw={}){
 const out={};
 for(const [key,values] of Object.entries(raw??{})){const field=aliases[key]??key;if(!TAG_FIELDS.includes(field))continue;
 const tags=(Array.isArray(values)?values:String(values??'').split(',')).map(normalizeTag).filter(x=>x&&!bad.has(x)&&/^[\p{L}\p{N}][\p{L}\p{N}-]{0,63}$/u.test(x));
 if(tags.length)out[field]=[...new Set([...(out[field]??[]),...tags])].sort();
 }
 return out;
}
export function mergeTags(...sets){const out={};for(const set of sets)for(const [k,v] of Object.entries(normalizeTags(set)))out[k]=[...new Set([...(out[k]??[]),...v])].sort();return out}
export function semanticImportRoute(raw,validation=[]){
 const tags=normalizeTags(raw),issues=[...validation];
 if(!Object.values(tags).some(v=>v.length))issues.unshift('At least one meaningful semantic tag is required.');
 return {route:issues.length?'manual-review':'automatic',tags,issues};
}
export function parseAssetQuery(raw){
 const parts=String(raw??'').slice(0,1000).matchAll(/([a-zA-Z]+):(?:"([^"]*)"|([^\s]+))|(?:"([^"]*)"|([^\s]+))/g);
 const fields={},words=[];
 for(const m of parts){const k=aliases[m[1]]??m[1];if(k&&TAG_FIELDS.includes(k)){const v=normalizeTag(m[2]??m[3]);if(v)(fields[k]??=[]).push(v)}else if(m[0])words.push((m[4]??m[5]??m[0]).toLowerCase());}
 return {tags:normalizeTags(fields),text:words.join(' ')};
}
export function matchesAssetTags(tags,query){const actual=normalizeTags(tags);return Object.entries(query.tags).every(([k,values])=>values.every(v=>(actual[k]??[]).includes(v)))}
// Source assertions limited to directly identified records, not inferred culture.
export function sourceAssetTags(item){
 if(item.id==='floorCobble'&&item.source==='Runtime catalog')return {material:['stone'],use:['cobblestone','paving']};
 if(item.id==='rk_roof'&&item.source==='Finux Building Textures')return {material:['slate'],colour:['dark-grey'],use:['roof']};
 return {};
}
export function observedUsage(item){
 return []; // Public review has no observed live-world usage.
}
const KEY='finux.assetTags.draft.v1';
export function localAssetTags(){try{return JSON.parse(localStorage.getItem(KEY)??'{}')??{}}catch{return {}}}
export function writeAssetTags(all,prefix){try{const latest=localAssetTags();for(const key of Object.keys(latest))if(key.startsWith(prefix))delete latest[key];for(const [key,value] of Object.entries(all))if(key.startsWith(prefix))latest[key]=value;localStorage.setItem(KEY,JSON.stringify(latest));return true}catch{return false}}
export function queryURL(kind,query){const url=new URL('/',location.href);url.searchParams.set('finuxCatalog',kind);url.searchParams.set('query',String(query??'').trim());return url.href}
export function mountTagEditor({source={},draft={},save,usage=[]}){
 const root=document.createElement('section');root.className='catalog-tag-editor';
 const h=document.createElement('h4');h.textContent='Semantic metadata';root.append(h);
 const paragraph=document.createElement('p');paragraph.textContent=Object.keys(source).length?'Source-supported tags: '+Object.entries(source).map(([k,v])=>k+': '+v.join(', ')).join(' · '):'No source-supported semantic tags reported.';root.append(paragraph);
 const fields={};for(const k of TAG_FIELDS){const l=document.createElement('label');l.textContent=k[0].toUpperCase()+k.slice(1)+' ';const i=document.createElement('input');i.type='text';i.setAttribute('aria-label','Draft '+k+' tags');i.placeholder='Comma separated';i.value=(draft[k]??[]).join(', ');fields[k]=i;l.append(i);root.append(l)}
 const b=document.createElement('button');b.type='button';b.textContent='Save draft tags';const status=document.createElement('p');status.setAttribute('role','status');
 const update=()=>{const r=semanticImportRoute(mergeTags(source,draft));status.textContent=r.route==='automatic'?'Semantic tag check passed · approval and remaining validations not verified.':'Manual-review route · '+r.issues.join(' ')};update();
 b.onclick=()=>{draft=normalizeTags(Object.fromEntries(Object.entries(fields).map(([k,i])=>[k,i.value])));save(draft);update()};root.append(b,status);
 const where=document.createElement('p');where.textContent=usage.length?'Observed usage: '+usage.map(x=>x.area+' / '+x.feature+' · '+x.evidence).join('; '):'Areas currently used in: not indexed; unknown.';root.append(where);return root;
}
