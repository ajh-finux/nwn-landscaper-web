// SPDX-License-Identifier: MIT
// RFC-0003 local preview staging. No approved version, install, pack or publication.
import { TAG_FIELDS, normalizeTags, semanticImportRoute } from './asset-semantic-metadata.js';
export const FORMAT='finux-texture-derivative-draft/v1';
export const LIMIT=20*1024*1024;
const DB='finux.textureDerivatives.v1', HEX=/^[0-9a-f]{64}$/;
const draftStatus='draft_not_authoritative';
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
export const shaBlob=b=>b.arrayBuffer().then(digest);
export function stable(value) {
 if(value===null||typeof value==='string'||typeof value==='boolean'||(typeof value==='number'&&Number.isFinite(value)))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
 throw Error('Invalid recipe value');
}
const shaObject=o=>digest(new TextEncoder().encode(stable(o)));
const dataClone=x=>JSON.parse(JSON.stringify(x));
function assert(c,m){if(!c)throw Error(m)}
const slug=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-+|-+$/g,'').slice(0,48);
export function parentFromRecipe(recipe){
 const source=recipe?.source,sourceSHA256=source?.sourceSHA256,assetSHA256=source?.cropSHA256??sourceSHA256;
 assert(HEX.test(sourceSHA256??'')&&HEX.test(assetSHA256??''),'Completed recipe lacks a verified source digest.');
 return {sourceSHA256,assetSHA256,label:String(source.label??source.sourceFilename??'Source image').slice(0,200),
  sourcePixels:Array.isArray(source.sourcePixels)?source.sourcePixels.slice(0,2):null,
  usage:String(source.usage??'Source permissions not established; manual review required.').slice(0,400),
  relationship:source.cropSHA256?'source-crop':'source-image'};
}
async function pngDimensions(blob){
 assert(blob instanceof Blob&&blob.size>24&&blob.size<=LIMIT,'PNG missing or exceeds the 20 MiB local draft limit.');
 const b=new Uint8Array(await blob.slice(0,24).arrayBuffer());
 assert([137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v)&&String.fromCharCode(...b.slice(12,16))==='IHDR','Draft output is not a PNG.');
 const view=new DataView(b.buffer);const pixels=[view.getUint32(16),view.getUint32(20)];
 assert(pixels.every(n=>n>0&&n<=8192),'Invalid PNG dimensions.');
 // Decode the real image as well as inspect its header.
 if(typeof createImageBitmap==='function'){const im=await createImageBitmap(blob);try{assert(im.width===pixels[0]&&im.height===pixels[1],'Decoded PNG does not match header.')}finally{im.close()}}
 return pixels;
}
const versionPayload=({format,id,name,parent,recipe,tags,output})=>({format,id,name,parent,recipe,tags,output});
export async function prepareDerivative({name,tags,recipe,png,sourceBlob=null}){
 name=String(name??'').trim();const key=slug(name);
 assert(name.length>0&&name.length<=80&&key,'Enter a name (1–80 characters).');
 assert(recipe?.format==='finux-image-mosaic-recipe/v2'&&recipe.status==='draft','A completed mosaic recipe is required.');
 const parent=parentFromRecipe(recipe),pixels=await pngDimensions(png);
 assert(stable(pixels)===stable(recipe.pixels),'Applied recipe and PNG dimensions differ.');
 if(sourceBlob){assert(sourceBlob.size<=LIMIT,'Source exceeds the local storage limit.');assert(await shaBlob(sourceBlob)===parent.assetSHA256,'Retained source bytes do not match the recipe.')}
 const clean=normalizeTags(tags),route=semanticImportRoute(clean,['Rights review and native validation are not established; this is a local draft.']);
 const id='texture-derivative:'+parent.assetSHA256+':'+key;
 const output={sha256:await shaBlob(png),bytes:png.size,pixels,mime:'image/png'};
 const record={format:FORMAT,status:draftStatus,id,name,parent,recipe:dataClone(recipe),tags:clean,output,review:{route:route.route,issues:route.issues}};
 record.version=await shaObject(versionPayload(record));
 record.key=id+'@'+record.version;
 return {record,png,sourceBlob};
}
export async function verifyDerivative(record,png){
 assert(record?.format===FORMAT&&record.status===draftStatus,'Not a local derivative draft bundle.');
 const expected=await prepareDerivative({name:record.name,tags:record.tags,recipe:record.recipe,png});
 assert(stable(record.parent)===stable(expected.record.parent)&&stable(record.output)===stable(expected.record.output)&&record.id===expected.record.id&&record.version===expected.record.version&&record.key===expected.record.key&&stable(record.tags)===stable(expected.record.tags),'Draft checksum, provenance, recipe, tags or version mismatch.');
 return expected;
}
function database(){
 return new Promise((resolve,reject)=>{
  if(!globalThis.indexedDB){reject(Error('Local draft storage is unavailable.'));return;}
  const req=indexedDB.open(DB,2);
  req.onerror=()=>reject(req.error??Error('Cannot open local draft storage.'));
  req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('drafts'))db.createObjectStore('drafts',{keyPath:'key'});if(!db.objectStoreNames.contains('sources'))db.createObjectStore('sources',{keyPath:'sha256'});if(!db.objectStoreNames.contains('pins'))db.createObjectStore('pins',{keyPath:'key'});};
  req.onsuccess=()=>resolve(req.result);
 });
}
function request(req){return new Promise((ok,no)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)})}
function completion(tx){return new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=tx.onerror=()=>no(tx.error??Error('Local draft transaction failed.'))})}
export async function saveDerivative(draft) {
 // Treat every ingest, including a local generated result, as untrusted until verified.
 const checked=await verifyDerivative(draft.record,draft.png);
 const src=draft.sourceBlob;if(src){assert(src.size<=LIMIT&&await shaBlob(src)===checked.record.parent.assetSHA256,'Source does not match parent digest.')}
 const db=await database();
 try{
  const tx=db.transaction(['drafts','sources'],'readwrite'),done=completion(tx),store=tx.objectStore('drafts'),sources=tx.objectStore('sources');
  // Immutable records: identical version can be saved idempotently; no replacement.
  const existing=await request(store.get(checked.record.key));
  if(!existing)store.add({key:checked.record.key,record:checked.record,png:checked.png});
  if(src){const known=await request(sources.get(checked.record.parent.assetSHA256));if(!known)sources.add({sha256:checked.record.parent.assetSHA256,blob:src})}
  await done;
  return {record:checked.record,duplicate:!!existing};
 }finally{db.close()}
}
export function derivativeClassification(rows,pins=[]){
 const pinned=new Set(pins.map(p=>p.key)),counts=new Map();
 for(const r of rows){const sha=r.record.parent.assetSHA256;counts.set(sha,(counts.get(sha)??0)+1)}
 return rows.map(row=>({...row,classification:pinned.has(row.key)?'core':'transient',localReferences:counts.get(row.record.output.sha256)??0,externalReferences:'unknown'}));
}
export function cleanupAdvice(row){
 if(row.classification==='core')return 'Core: protected by explicit pin.';
 if(row.localReferences>0)return 'Transient: known local derivative references; retain.';
 return 'Transient: authoritative external usage unknown; no cleanup recommendation.';
}
export async function pinDerivative(key,core) {
 const db=await database();
 try{const tx=db.transaction(['drafts','pins'],'readwrite'),done=completion(tx),r=await request(tx.objectStore('drafts').get(key));assert(r,'Local derivative is missing.');if(core)tx.objectStore('pins').put({key});else tx.objectStore('pins').delete(key);await done;}finally{db.close()}
}
export async function readDerivatives(){
 const db=await database();
 try{
  const tx=db.transaction(['drafts','sources','pins'],'readonly'),done=completion(tx),p=request(tx.objectStore('drafts').getAll()),keys=request(tx.objectStore('sources').getAllKeys()),pin=request(tx.objectStore('pins').getAll());
  const [rows,sourceKeys,pins]=await Promise.all([p,keys,pin]);await done;const ancestry=new Set(sourceKeys);
  return derivativeClassification(rows,pins).map(row=>({...row,sourceStored:ancestry.has(row.record.parent.assetSHA256)}));
 }finally{db.close()}
}
function bytesToBase64(bytes){let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s)}
export async function exportDerivative(record,png){
 await verifyDerivative(record,png);
 const bundle={format:'finux-texture-derivative-bundle/v1',record,outputBase64:bytesToBase64(new Uint8Array(await png.arrayBuffer()))};
 return new Blob([JSON.stringify(bundle)],{type:'application/json'});
}
export async function importDerivative(file){
 assert(file?.size<=Math.ceil(LIMIT*4/3)+2*1024*1024,'Bundle exceeds local draft size limit.');
 let data;try{data=JSON.parse(await file.text())}catch{throw Error('Invalid draft JSON bundle.')}
 assert(data?.format==='finux-texture-derivative-bundle/v1'&&typeof data.outputBase64==='string'&&data.outputBase64.length<=Math.ceil(LIMIT*4/3)+4,'Invalid derivative bundle.');
 let binary;try{binary=atob(data.outputBase64)}catch{throw Error('Invalid PNG encoding.')}
 const png=new Blob([Uint8Array.from(binary,c=>c.charCodeAt(0))],{type:'image/png'});
 return verifyDerivative(data.record,png);
}
export function downloadLocal(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)}
const node=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n};
const button=text=>{const b=node('button',text);b.type='button';return b};
const labeled=(name,input)=>{const l=node('label',name+' ');input.setAttribute('aria-label',name);l.append(input);return l};
const fieldsLabel={culture:'Culture',material:'Material',colour:'Colour',use:'Use',climate:'Climate',condition:'Condition'};
// Contextual save panel; callers can use their actual applied recipe and image,
// and may explicitly retain the selected local source bytes once by content hash.
export function mountDerivativeSave({capture,ready,signal,onSaved=()=>{}}){
 const root=node('section');root.className='texture-derivative-save';const toggle=button('Save derivative…'),form=node('section'),status=node('output');form.hidden=true;status.setAttribute('role','status');toggle.setAttribute('aria-expanded','false');
 const name=node('input');name.type='text';name.maxLength=80;name.placeholder='Draft material name';
 form.append(labeled('Derivative name',name));
 const controls=node('div');controls.className='texture-derivative-fields';const fields={};
 for(const k of TAG_FIELDS){const i=node('input');i.type='text';i.placeholder='Comma separated';fields[k]=i;controls.append(labeled(fieldsLabel[k]+' tags',i))}
 const keep=node('input');keep.type='checkbox';const save=button('Save locally'),cancel=button('Cancel'),buttons=node('div');buttons.className='texture-foundry-bar';buttons.append(save,cancel);
 form.append(controls,labeled('Keep exact selected source bytes locally (optional)',keep),node('p','Browser-local draft only. No approval or installation. Source stays private; downloaded draft bundles exclude source bytes.'),buttons,status);root.append(toggle,form);
 const close=()=>{form.hidden=true;toggle.setAttribute('aria-expanded','false')};
 toggle.onclick=()=>{if(!ready()){status.textContent='Build the current recipe before saving.';form.hidden=false;toggle.setAttribute('aria-expanded','true');return}form.hidden=!form.hidden;toggle.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)name.focus()};
 cancel.onclick=()=>{close();toggle.focus()};
 save.onclick=async()=>{if(!ready()||signal?.aborted){status.textContent='Build the current recipe before saving.';return}save.disabled=true;
  try{const data=await capture();assert(ready()&&!signal?.aborted,'Recipe changed while encoding. Apply the current recipe and retry.');const draft=await prepareDerivative({...data,name:name.value,tags:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])),sourceBlob:keep.checked?data.sourceBlob:null});assert(!signal?.aborted&&ready(),'Recipe changed before saving.');const result=await saveDerivative(draft);status.textContent=(result.duplicate?'Already saved: ':'Saved locally: ')+result.record.name+' · version '+result.record.version.slice(0,12)+'… · '+(keep.checked?'selected source retained locally':'source bytes not stored')+' · draft only';onSaved(result.record);}
  catch(error){status.textContent=String(error.message??error)+' — not saved.'}finally{save.disabled=false}
 };
 return root;
}
export function mountDraftTransfers({read=()=>{},signal}={}){
 const root=node('div');root.className='texture-foundry-bar';
 const label=node('label','Import local derivative bundle '),file=node('input');file.type='file';file.accept='.json,application/json';file.setAttribute('aria-label','Import local derivative bundle');label.append(file);const result=node('output');result.setAttribute('role','status');
 file.onchange=async()=>{const f=file.files?.[0];if(!f||signal?.aborted)return;file.disabled=true;try{const draft=await importDerivative(f);assert(!signal?.aborted,'Import cancelled.');const r=await saveDerivative(draft);result.textContent=(r.duplicate?'Already in local drafts: ':'Imported local draft: ')+r.record.name;await read()}catch(e){result.textContent=String(e.message??e)+' — not imported.'}finally{file.value='';file.disabled=false}};
 root.append(label,result);return root;
}
export function derivativeActions(row,{changed=()=>{}}={}){
 const root=node('div');root.className='texture-foundry-bar';const png=button('Download saved PNG'),bundle=button('Download draft bundle'),status=node('output');status.setAttribute('role','status');const fname=slug(row.record.name)||'texture';
 png.onclick=async()=>{try{await verifyDerivative(row.record,row.png);downloadLocal(row.png,fname+'-'+row.record.version.slice(0,12)+'.png')}catch(e){status.textContent=e.message}};
 bundle.onclick=async()=>{try{downloadLocal(await exportDerivative(row.record,row.png),fname+'-'+row.record.version.slice(0,12)+'.finux-texture-draft.json')}catch(e){status.textContent=e.message}};
 const pin=button(row.classification==='core'?'Unpin core':'Pin as core');pin.onclick=async()=>{pin.disabled=true;try{await pinDerivative(row.key,row.classification!=='core');status.textContent='Local classification saved.';await changed()}catch(e){status.textContent=e.message}finally{pin.disabled=false}};
 root.append(png,bundle,pin,status);return root;
}
