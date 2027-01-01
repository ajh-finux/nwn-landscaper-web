import { watchDraftExit, draftExitLabels } from './draft-exit.js';
import { ask } from './ask.js';
import { makeTextureMosaic } from './texture-mosaic.js';
import { mountCatalogHierarchy } from './texture-catalog-hierarchy.js';
import { readDerivatives, mountDraftTransfers, derivativeActions, cleanupAdvice } from './texture-derivative-drafts.js';
import { localAssetTags,writeAssetTags,mergeTags,parseAssetQuery,matchesAssetTags,sourceAssetTags,observedUsage,mountTagEditor,queryURL } from './asset-semantic-metadata.js';
// SPDX-License-Identifier: MIT
import {api} from './api.js';
import {bindChromeCollapse} from './suite-chrome.js';
import {ICONS} from './icons.js';
import {foundryPane,foundryDock,pendingFoundry} from './foundry-pane.js';
import {DEFAULT_MATERIAL,MATERIAL_VERSION,materialSettings,createMaterialTileFoundry} from './texture-foundry-material.js';
const el=(tag,attrs={},text='')=>{const e=document.createElement(tag);for(const [key,value] of Object.entries(attrs))e.setAttribute(key,String(value));e.textContent=text;return e};
const label=(name,input)=>{const l=el('label',{},name);l.append(input);return l};
const btn=(name,aria=name)=>el('button',{type:'button','aria-label':aria},name);
const safePath=p=>typeof p==='string'&&p.length<256&&/^[A-Za-z0-9._/-]+$/.test(p)&&!p.startsWith('/')&&!p.split('/').includes('..');
const draftKey='finux.textureFoundry.catalogDraft.v1';
const pretty=x=>JSON.stringify(x,null,2);
function download(blob,name){const url=URL.createObjectURL(blob),a=el('a',{href:url,download:name});a.click();setTimeout(()=>URL.revokeObjectURL(url),5000)}
function canvasFor(x,channel){
 const c=el('canvas',{width:x.size,height:x.size});c.getContext('2d').putImageData(new ImageData(x[channel],x.size,x.size),0,0);return c
}
const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not encode PNG')),'image/png'));
async function digest(blob){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')}
function makeStudy(signal){
 const root=el('section',{class:'texture-foundry-study'}),pane=el('aside',{class:'texture-foundry-panel'}),h=el('h3',{},'Paving recipe'),controls=el('div',{class:'texture-foundry-controls'}),view=el('div',{class:'texture-foundry-surface'});
 const status=el('output',{role:'status','aria-live':'polite'},'Original material preview — not an installed texture'),cv=el('canvas',{width:1024,height:1024,'aria-label':'Four distinct, coordinate-continuous 512 pixel cobblestone patches'}),bar=el('div',{class:'texture-foundry-bar'}),channel=el('select',{'aria-label':'Preview channel'}),target=el('input',{type:'text',maxlength:80,placeholder:'e.g. Sample town square paving','aria-label':'Author target name'}),brief=el('textarea',{rows:3,maxlength:600,'aria-label':'Author target notes',placeholder:'Desired finish, scale, culture, condition'}),cell=el('select',{'aria-label':'Export patch'}),pngButton=btn('Export 512 PNG'),recipeButton=btn('Export recipe'),newSeed=btn('New seed');
 for(const [v,n] of [['lit','Lit preview'],['albedo','Albedo'],['normal','Normal map']])channel.append(el('option',{value:v},n));
 for(let i=0;i<4;i++)cell.append(el('option',{value:i},'Patch '+(i+1)));
 const materialFrame=el('select',{'aria-label':'Material coordinate frame'});materialFrame.append(el('option',{value:'world'},'World fixed'),el('option',{value:'shape'},'Shape centred'));
 const centre=btn('Centre on preview');
 const conditionPreset=el('select',{'aria-label':'Condition preset'});for(const [key,label] of [['custom','Custom'],['new','New royal square'],['maintained','Maintained paving'],['neglected','Neglected'],['ruin','Ancient ruin']])conditionPreset.append(el('option',{value:key},label));
 const environment=el('select',{'aria-label':'Material environment'});environment.append(el('option',{value:'surface'},'Surface world'),el('option',{value:'underdark'},'Underdark'));
 const foundry=createMaterialTileFoundry();
 const fields={},params=[['seed','Seed',0,2147483647,1],['angle','Orientation °',0,360,1],['stone','Stone width (m)',.15,.75,.01],['aspect','Length : width (ratio, ×)',.65,2.4,.05],['jitter','Stone irregularity',0,.48,.01],['mortar','Mortar width (m)',.004,.07,.001],['wear','Wear',0,1,.05],['moss','Moss',0,1,.05],['tileMetres','Patch width (m)',1,16,1],['anchorX','Shape centre X (m)',-100000,100000,.1],['anchorY','Shape centre Y (m)',-100000,100000,.1],['deterioration','Deterioration %',0,100,5],['vegetation','Colonization',0,1,.05]];
 for(const [key,title,min,max,step] of params){const input=el('input',{type:'number',min,max,step,value:DEFAULT_MATERIAL[key],'aria-label':title});fields[key]=input;controls.append(label(title,input));}
 const render=btn('Generate preview');pane.append(h,label('Coordinate frame',materialFrame),centre,label('Condition preset',conditionPreset),label('Environment',environment),controls,newSeed,render,label('Author target',target),label('Notes',brief));
 const note=el('p',{class:'texture-foundry-note'},'2 × 2 neighboring patches share one coordinate-addressed super-texture. Shape centred starts at the specified centre; generate again to reuse the preview-local cache. Lit preview is illustrative; albedo and normal do not bake lighting. Native texture approval and export are not part of this review.');
 bar.append(channel,cell,pngButton,recipeButton);view.append(bar,cv,status,note);root.append(pane,view);
 const paneBody=el('div');while(pane.children.length>1)paneBody.append(pane.children[1]);
 const recipePane=foundryPane('Paving recipe',paneBody,'paving-recipe');
 const pending=pendingFoundry(()=>void regenerate(),'paving-pending');
 foundryDock(root,view,[[recipePane.pane,0],[pending.pane,1]],'paving',signal);
 let applied=null,generation=0,tiles=[],displayed=[],timer,settings=DEFAULT_MATERIAL,lastHits=0;
 const mosaic=()=>{const ctx=cv.getContext('2d');for(const t of displayed)if(t)ctx.putImageData(new ImageData(t[channel.value],t.size,t.size),t.tx*512,t.ty*512);};
 const recipeSignature=()=>JSON.stringify([materialFrame.value,environment.value,Object.values(fields).map(e=>e.value),target.value,brief.value]);
 let exportedRecipe=recipeSignature();watchDraftExit({label:'Texture Foundry material recipe not exported',signal,dirty:()=>recipeSignature()!==exportedRecipe});
 const values=()=>materialSettings({...Object.fromEntries(Object.entries(fields).map(([k,e])=>[k,e.valueAsNumber])),frame:materialFrame.value,environment:environment.value});
 const syncFrame=()=>{const local=materialFrame.value==='shape';fields.anchorX.disabled=fields.anchorY.disabled=centre.disabled=!local;};
 syncFrame();materialFrame.onchange=()=>{syncFrame();dirty()};centre.onclick=()=>{fields.anchorX.value=fields.anchorY.value=fields.tileMetres.value;dirty()};
 environment.onchange=()=>dirty();conditionPreset.onchange=()=>{const presets={new:[0,.08,.01,.35],maintained:[15,.25,.08,.45],neglected:[55,.55,.3,.7],ruin:[95,.85,.65,.85]};const v=presets[conditionPreset.value];if(v){[fields.deterioration.value,fields.wear.value,fields.moss.value,fields.vegetation.value]=v;dirty()}};
 async function regenerate(){
  const n=++generation;pending.hide();clearTimeout(timer);const requested=fieldState();pngButton.disabled=recipeButton.disabled=true;tiles=[];lastHits=0;const ctx=cv.getContext('2d');if(!displayed.length){ctx.fillStyle='#75746b';ctx.fillRect(0,0,1024,1024);}
  try{settings=values();for(let i=0;i<4;i++){if(n!==generation||signal.aborted)return;status.textContent=(displayed.length?'Previous bake retained · ':'Temporary swatch · ')+'generating '+(i+1)+' / 4…';await new Promise(r=>requestAnimationFrame(r));if(n!==generation||signal.aborted)return;const result=foundry.request(settings,i%2,Math.floor(i/2),512);lastHits+=Number(result.cached);tiles.push(result.tile);}
   if(n===generation){applied=requested;displayed=tiles.slice();mosaic();status.textContent='4 distinct 512px patches · '+(settings.tileMetres*2)+' × '+(settings.tileMetres*2)+' m · seed '+settings.seed+' · '+(settings.frame==='shape'?'shape-centred at '+settings.anchorX+', '+settings.anchorY:'world-fixed')+' · '+settings.environment+' · '+settings.deterioration+'% decay · '+lastHits+'/4 cached · draft';pngButton.disabled=recipeButton.disabled=false;}
  }catch(e){if(n===generation)status.textContent=e.message}
 }
 const fieldState=()=>Object.fromEntries([...Object.values(fields).map(f=>[f.getAttribute('aria-label'),f.value]),['Coordinate frame',materialFrame.value],['Environment',environment.value]]);
 function dirty(){generation++;pngButton.disabled=recipeButton.disabled=true;clearTimeout(timer);status.textContent='Previous bake retained · changes pending';const changes=Object.entries(fieldState()).filter(([k,v])=>!applied||applied[k]!==v).map(([k])=>k);pending.show(changes.length?changes:['Rebuild requested'])}
 for(const field of Object.values(fields))field.addEventListener('input',()=>{conditionPreset.value='custom';dirty()});
 
 for(const [b,id] of [[render,'foundry-regenerate'],[newSeed,'foundry-seed'],[pngButton,'foundry-png'],[recipeButton,'foundry-recipe']])b.dataset.suiteMenuControl=id;
 render.onclick=regenerate;newSeed.onclick=()=>{fields.seed.value=String(crypto.getRandomValues(new Uint32Array(1))[0]>>>1);dirty()};
 channel.onchange=mosaic;
 pngButton.onclick=async()=>{try{const patch=tiles[+cell.value],name=target.value.trim().replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,40)||'cobble',kind=channel.value==='normal'?'normal':'albedo';if(!patch)return;const b=await png(canvasFor(patch,kind));download(b,name+'_'+patch.tx+'_'+patch.ty+'_'+kind+'.png');status.textContent='Draft 512 PNG exported: '+(await digest(b)).slice(0,16)+'… (not installed)'}catch(e){status.textContent=e.message}}
 recipeButton.onclick=()=>{const data={format:'finux-texture-recipe/v1',algorithm:MATERIAL_VERSION,status:'draft',target:target.value.trim(),notes:brief.value,settings,patches:tiles.map(({tx,ty,size})=>({tx,ty,size,worldBounds:[tx*settings.tileMetres,ty*settings.tileMetres,(tx+1)*settings.tileMetres,(ty+1)*settings.tileMetres]}))};download(new Blob([pretty(data)+'\n'],{type:'application/json'}),'finux-texture-recipe.json');exportedRecipe=recipeSignature()};
 signal.addEventListener('abort',()=>{generation++;clearTimeout(timer)},{once:true});requestAnimationFrame(regenerate);return root
}
function makeLibrary(signal){
 const root=el('section',{class:'texture-foundry-library'}),filters=el('div',{class:'texture-foundry-bar'}),search=el('input',{type:'search',placeholder:'Search ID, name, category, source…','aria-label':'Search textures'}),source=el('select',{'aria-label':'Texture source'}),category=el('select',{'aria-label':'Texture category'}),status=el('output',{role:'status','aria-live':'polite'},'Loading the actual catalogs…'),list=el('div',{class:'texture-foundry-catalog'}),details=el('aside',{class:'texture-foundry-panel texture-foundry-detail'}),grid=el('div',{class:'texture-foundry-library-grid'}),save=btn('Export draft selection'),reload=btn('Reload catalog'),packNote=el('p',{class:'texture-foundry-note'},'Draft curation only. Exclude/Include operate on this local shortlist, never delete or change a source pack. Export a reviewable selection, not a runtime pack.');
 const liveLink=el('a',{href:queryURL('texture','')},'Live guide query');
 if(new URLSearchParams(location.search).get('finuxCatalog')==='texture')search.value=new URLSearchParams(location.search).get('query')??'';
 search.placeholder='e.g. material:slate use:roof culture:hill-dwarf';
 filters.append(search,source,category,liveLink,save,reload);grid.className='texture-foundry-study';details.classList.remove('texture-foundry-panel');
 const detailsPane=foundryPane('Material details',details,'library-details');
 const hierarchy=mountCatalogHierarchy({onChange:()=>draw()});
 const hierarchyPane=foundryPane('Catalog hierarchy',hierarchy.root,'library-hierarchy');
 foundryDock(grid,list,[[hierarchyPane.pane,0],[detailsPane.pane,2]],'library',signal);root.append(filters,mountDraftTransfers({signal,read:()=>load()}),status,grid,packNote);
 let items=[],selected=null,chosen={},refs=[],catalogHash='',packs=[],ownedURLs=[];let tags=localAssetTags();const missingSwatches=new Set();let thumbnailEpoch=0,thumbnailId=0,runtimeError='',visibleCount=0;const tagFor=i=>mergeTags(sourceAssetTags(i),i.derivative?.record.tags,tags['texture:'+i.key]);
 signal.addEventListener('abort',()=>{for(const url of ownedURLs)URL.revokeObjectURL(url);ownedURLs=[]},{once:true});
 try{const d=JSON.parse(localStorage.getItem(draftKey));if(d?.format==='finux-texture-catalog-selection/v1'&&d.entries&&typeof d.entries==='object')chosen=d.entries}catch{}
 const note=(item)=>chosen[item.key]??'unreviewed';
 const selectionSignature=()=>JSON.stringify([Object.entries(chosen).sort(([a],[b])=>a.localeCompare(b)),Object.entries(tags).filter(([k])=>k.startsWith('texture:')).sort(([a],[b])=>a.localeCompare(b))]);
 let exportedSelection=selectionSignature();watchDraftExit({label:'Texture catalog selection not exported',signal,dirty:()=>selectionSignature()!==exportedSelection});
 function persist(){try{localStorage.setItem(draftKey,JSON.stringify({format:'finux-texture-catalog-selection/v1',entries:chosen}))}catch{}}
 function choose(item,state){chosen[item.key]=state;persist();showDetails(item);draw()}
 // A listed but unavailable thumbnail is not reference-only metadata, and
 // neither proves whether the actual texture bytes are installed. Keep the
 // existing card/selection/focus; retry a failed URL only on deliberate Reload.
 function unavailable(i,card,reference=false){
  const message=reference?'Reference metadata only; no thumbnail supplied.':'Thumbnail unavailable; actual texture not verified.';
  const badge=el('span',{class:'texture-foundry-reference'+(reference?'':' texture-foundry-missing'),role:'img','aria-label':message,title:message,id:'foundry-thumbnail-status-'+(++thumbnailId)},reference?'REF':'MISSING');
  if(card)card.setAttribute('aria-describedby',badge.id);
  return badge
 }
 function missing(i){return !i.key.startsWith('reference:')&&(!i.swatch||missingSwatches.has(i.swatch))}
 function thumbnail(i,card=null){
  if(i.key.startsWith('reference:'))return unavailable(i,card,true);
  if(missing(i))return unavailable(i,card);
  const image=el('img',{alt:card?'':i.name,loading:card?'lazy':'eager','data-catalog-thumb':i.swatch});
  const epoch=thumbnailEpoch;
  image.addEventListener('error',()=>{
   if(signal.aborted||epoch!==thumbnailEpoch)return;
   missingSwatches.add(i.swatch);
   for(const node of root.querySelectorAll('img[data-catalog-thumb]'))if(node.dataset.catalogThumb===i.swatch)
    node.replaceWith(unavailable(i,node.closest('.texture-foundry-card')));
   updateStatus()
  },{once:true});
  image.src=i.swatch;
  return image
 }
 function updateStatus(){
  const missingCount=items.filter(missing).length;
  status.textContent=visibleCount+' / '+items.length+' assets · '+items.filter(i=>note(i)==='include').length+' included, '+items.filter(i=>note(i)==='exclude').length+' excluded · '+packs.length+' available packs (not installed by Foundry)'+(missingCount?' · '+missingCount+' thumbnail'+(missingCount===1?'':'s')+' unavailable':'')+(runtimeError?' · Runtime catalog unavailable: '+runtimeError:'');
 }
 function showDetails(i){selected=i?.key??null;details.replaceChildren();if(!i){details.append(el('p',{},'Select a material to inspect provenance and curate.'));return;}
  details.append(el('h3',{},i.name),el('p',{},i.id+' · '+i.category),el('p',{},i.status));
  details.append(thumbnail(i));
  const dl=el('dl');for(const [k,v] of Object.entries(i.facts)){if(v==null||v==='')continue;dl.append(el('dt',{},k),el('dd',{},Array.isArray(v)?v.join(' × '):String(v)))}details.append(dl,mountTagEditor({source:sourceAssetTags(i),draft:mergeTags(i.derivative?.record.tags,tags['texture:'+i.key]),usage:observedUsage(i),save:value=>{const key='texture:'+i.key;if(Object.keys(value).length)tags[key]=value;else delete tags[key];writeAssetTags(tags,'texture:');draw()}}));
  const controls=el('div',{class:'texture-foundry-bar'}),incl=btn('Include in draft'),excl=btn('Exclude from draft'),clear=btn('Unreviewed');incl.onclick=()=>choose(i,'include');excl.onclick=()=>choose(i,'exclude');clear.onclick=()=>{delete chosen[i.key];persist();showDetails(i);draw()};controls.append(incl,excl,clear);details.append(controls,el('p',{class:'texture-foundry-note'},'Draft selection: '+note(i)));
  if(i.derivative){const row=i.derivative,r=row.record,parent=btn('Browse parent lineage');parent.onclick=()=>hierarchy.chooseLineage(r.parent.assetSHA256);const recipe=el('details'),sum=el('summary',{},'Saved recipe (JSON)'),pre=el('pre',{},pretty(r.recipe));recipe.append(sum,pre);details.append(parent,el('p',{class:'texture-foundry-note'},row.sourceStored?'Exact selected source bytes retained once in browser storage. Re-editing is not wired yet.':'Parent digest known; source bytes are not stored here. To re-edit supply the exact source.'),el('p',{class:'texture-foundry-note'},cleanupAdvice(row)),derivativeActions(row,{changed:()=>load()}),recipe);}
  if(i.link)details.append(el('a',{href:i.link,target:'_blank',rel:'noopener'},'Open source manifest'));
 }
 function draw(){const query=parseAssetQuery(search.value),q=query.text;liveLink.href=queryURL('texture',search.value);const base=items.filter(i=>(source.value==='all'||source.value===i.source)&&(category.value==='all'||category.value===i.category)&&matchesAssetTags(tagFor(i),query)&&(!q||[i.id,i.name,i.category,i.source,i.status,...Object.values(i.facts)].join(' ').toLowerCase().includes(q)));
  hierarchy.update(base,tagFor);const filtered=base.filter(i=>hierarchy.matches(i));list.replaceChildren();for(const i of filtered){const b=btn('',i.name+' · '+i.source);b.className='texture-foundry-card';b.setAttribute('aria-pressed',String(i.key===selected));b.append(thumbnail(i,b));b.append(el('strong',{},i.name),el('small',{},i.category+' · '+note(i)));b.onclick=()=>{showDetails(i);for(const card of list.children)card.setAttribute('aria-pressed',String(card===b))};list.append(b)}
  visibleCount=filtered.length;updateStatus();
 }
 function options(e,values){const old=e.value;e.replaceChildren(el('option',{value:'all'},'All'));for(const v of [...new Set(values)].sort())e.append(el('option',{value:v},v));e.value=[...e.options].some(o=>o.value===old)?old:'all'}
 async function load(retry=false){if(retry){thumbnailEpoch++;missingSwatches.clear()}status.textContent='Loading source catalogs…';let merged=[];runtimeError='';
  try{const r=await api('textures/catalog.json',{signal});if(!r.ok)throw Error('Runtime catalog '+r.status);const raw=await r.blob();catalogHash=await digest(raw);const d=JSON.parse(await raw.text());for(const x of d.textures??[]){if(!x.id||!x.name)continue;merged.push({key:'runtime:'+x.id,id:x.id,name:x.name,category:x.category??'Other',classification:x.source==='Neverwinter Nights'&&String(x.original??'').startsWith('game:')?'core':'unknown',source:'Runtime catalog',swatch:safePath(x.swatch)?'textures/'+x.swatch:null,status:String(x.original??'').startsWith('synthetic:')?'Synthetic review fixture only; not installed or native-approved':'Installed/available in current editor catalog; not individual version proof',facts:{Classification:x.source==='Neverwinter Nights'&&String(x.original??'').startsWith('game:')?'Core (shipped game resource)':'Unknown',ExternalReferences:'Unknown',Source:x.source,Original:x.original,Pack:x.pack,Dimensions:x.size,Render:x.render,Normal:x.normal,RegistryDigest:catalogHash}})}}catch(e){if(!signal.aborted){catalogHash='';runtimeError=String(e.message??e)}}
  try{const r=await fetch(new URL('../texture-foundry/references.json',import.meta.url),{signal,cache:'no-store',credentials:'same-origin'});if(!r.ok)throw Error('Reference metadata unavailable');const d=await r.json();refs=d.sources??[];for(const c of refs)for(const x of c.entries){const path=c.collection.includes('Building')?'buildings/2026-12-03/manifest.json':'ground-surfaces/v1/manifest.json';merged.push({key:'reference:'+c.collection+':'+c.version+':'+x.id,id:x.id,name:x.name,category:x.category,source:c.collection,status:'Reference metadata only; not installed or approved for runtime',facts:{Classification:'Unknown',ExternalReferences:'Unknown',Version:c.version,Blob:c.blob,Checksum:x.sha256,Dimensions:x.pixels,Orientation:x.orientation,RepeatMetres:x.repeat,Source:x.reference,Usage:x.usage}})}}catch{if(!signal.aborted)packNote.textContent+=' Reference catalog unavailable.'}
  try{const r=await api('/api/textures/packs',{signal});if(r.ok){const d=await r.json();packs=(d.available??[]).map(p=>({id:p.id,name:p.name,version:p.version,sha256:p.sha256,licence:p.licence,textures:p.textures,installed:p.installed??null}));const names=packs.map(p=>p.name+' '+p.version+' ('+p.textures+' assets)').join('; ');if(names)packNote.textContent+=' Discoverable packs: '+names+'.'}}
  catch{}
  try{const local=await readDerivatives();if(!signal.aborted){for(const url of ownedURLs)URL.revokeObjectURL(url);ownedURLs=[];for(const row of local){const r=row.record,url=URL.createObjectURL(row.png);ownedURLs.push(url);merged.push({key:'local:'+r.key,id:r.id,name:r.name,category:'Derived texture',classification:row.classification,source:'Local derivative drafts',swatch:url,status:'Local saved draft only; not canonical, installed or approved',derivative:row,facts:{Classification:row.classification,LocalReferences:row.localReferences+' direct digest matches (browser drafts only)',ExternalReferences:'Unknown',Version:r.version,Checksum:r.output.sha256,ParentSHA256:r.parent.assetSHA256,MasterSHA256:r.parent.sourceSHA256,Parent:r.parent.label,Dimensions:r.output.pixels,SourceBytes:row.sourceStored?'Selected source stored locally':'Unstored / external parent only',Rights:r.parent.usage,Review:r.review.issues.join(' · ')}})}}}catch(e){if(!signal.aborted)packNote.textContent+=' Local derivative storage unavailable: '+String(e.message??e);}
  if(signal.aborted)return;items=merged;const currentSwatches=new Set(items.map(i=>i.swatch));for(const unavailableURL of missingSwatches)if(!currentSwatches.has(unavailableURL))missingSwatches.delete(unavailableURL);options(source,items.map(i=>i.source));options(category,items.map(i=>i.category));showDetails(items.find(i=>i.key===selected)??null);draw()
 }
 save.dataset.suiteMenuControl='foundry-export';reload.dataset.suiteMenuControl='foundry-reload';
 search.oninput=source.onchange=category.onchange=draw;reload.onclick=()=>void load(true);
 save.onclick=()=>{const entries=items.filter(i=>['include','exclude'].includes(note(i))||tags['texture:'+i.key]).map(i=>({id:i.id,source:i.source,key:i.key,decision:note(i),provenance:i.facts,sourceTags:sourceAssetTags(i),draftTags:mergeTags(i.derivative?.record.tags,tags['texture:'+i.key]),usageEvidence:observedUsage(i)}));download(new Blob([pretty({format:'finux-texture-catalog-selection/v1',status:'draft_not_authoritative',runtimeCatalogDigest:catalogHash,referenceManifests:refs.map(({collection,version,blob})=>({collection,version,blob})),entries})+'\n'],{type:'application/json'}),'finux-texture-selection-draft.json');exportedSelection=selectionSignature()};
 void load();return root
}
// Keep the existing action button and its event handler; icon and label are
// presentation only. Native button keyboard behavior and aria-label survive.
function foundryRailButton(button,icon,label=button.textContent){
 const glyph=el('span',{class:'suite-rail-icon','aria-hidden':'true'});glyph.innerHTML=ICONS[icon]??ICONS.select;
 const text=el('span',{class:'suite-rail-label'},label);button.replaceChildren(glyph,text);button.setAttribute('aria-label',label);
 if(!button.title)button.title=label;return button;
}

export function textureFoundryAdapter(){return {id:'texture-foundry',label:'NWN Texture Foundry',access:'read-only',objectTypes:[],
 async open({signal}){
 const host=el('section',{class:'texture-foundry'}),style=el('link',{rel:'stylesheet',href:new URL('../texture-foundry/foundry.css',import.meta.url).href}),header=el('header',{class:'texture-foundry-bar texture-foundry-header'}),badge=el('span',{class:'texture-foundry-badge'},'Draft study · no asset installation');
 const shell=el('div',{class:'foundry-tool-shell'}),aside=el('aside',{class:'foundry-tool-sidebar','aria-label':'Foundry tool rail'}),modeRail=el('nav',{class:'suite-tool-rail','aria-label':'Foundry tools'}),stageRail=el('nav',{class:'suite-tool-rail foundry-stage-rail','aria-label':'Mosaic stages',hidden:''}),body=el('div',{class:'foundry-tool-content'});
 const modes=[['study','Material study','paint'],['library','Library & catalog','things'],['mosaic','Image → mosaic','draw']];
 const buttons=new Map(modes.map(([id,label,icon])=>[id,foundryRailButton(btn(label),icon,label)]));
 for(const [id,b] of buttons){b.dataset.suiteMenuControl='foundry-'+id;modeRail.append(b);}
 aside.append(modeRail,stageRail);shell.append(aside,body);header.append(badge);host.append(style,header,shell);
 const fold=bindChromeCollapse(aside,{keep:[modeRail,stageRail],label:'Foundry tool rail',collapsedClass:'suite-side-collapsed',key:'finux.foundry.railCollapsed.v1',edgeHost:shell,onChange:folded=>shell.classList.toggle('foundry-rail-compact',folded)});
 let active=null,current=null;
 const modeKey='finux.foundry.activeMode.v1';
 const readMode=()=>{try{const mode=localStorage.getItem(modeKey);return buttons.has(mode)?mode:'study'}catch{return 'study'}};
 function stageControls(panel){
  stageRail.replaceChildren();const bar=panel.querySelector('.foundry-stages');stageRail.hidden=!bar;
  // Move, never duplicate, the actual stage buttons. Their closures, order,
  // disabled proposed state and keyboard semantics remain the mosaic's own.
  if(bar){const icons=['open','paint','draw','room','check','exportNwn'];for(const [i,b] of [...bar.querySelectorAll(':scope > button')].entries())stageRail.append(foundryRailButton(b,icons[i]??'select'));}
 }
 async function show(which){if(current===which)return;
  if(active){const risks=draftExitLabels(window);if(risks.length&&!await ask({title:'Unexported work',text:risks.join('\n')+'\n\nStay to export, or leave this panel. Saved catalog decisions are not deleted.',ok:'Leave anyway',cancel:'Stay and export',danger:true}))return;}
  active?.abort();active=new AbortController();const controller=active;signal.addEventListener('abort',()=>controller.abort(),{once:true});
  const panel=which==='study'?makeStudy(controller.signal):which==='mosaic'?makeTextureMosaic(controller.signal):makeLibrary(controller.signal);
  body.replaceChildren(panel);stageControls(panel);current=which;for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(id===which));try{localStorage.setItem(modeKey,which)}catch{}
 }
 for(const [id,b] of buttons)b.onclick=()=>show(id);
 show(new URLSearchParams(location.search).get('finuxCatalog')==='texture'?'library':readMode());return host}}}
