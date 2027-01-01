import { previewRequestClock, previewScope, bindPreviewVisibility } from '../js/preview-request-clock.js';
import { createAreaPreviewOverlay } from '../js/area-preview-overlay.js';
import { watchDraftExit } from '../js/draft-exit.js';
import { ICONS } from '../js/icons.js';
import { validateTiledLayer,loadCompactTiles } from '../js/atlas-tiled-layer.js';
import { bindChromeCollapse } from '../js/suite-chrome.js';
import { mountDockZones } from '../js/dock-zones.js';
import { revealPane,togglePane,setPaneClosed,paneIsOpen } from '../js/suite-pane.js';
import { atlasAreaAt } from '../js/atlas-handoff.js';
// SPDX-License-Identifier: MIT
// Shared HTML5 local-metre map viewer, with no Builder, Landscaper or Procedural dependencies.
// Data is a read-only presentation of immutable source revisions, never an edit command.
export const FORMAT='finux-atlas-layers/v1';
const finite=Number.isFinite;
const bounds=b=>Array.isArray(b)&&b.length===4&&b.every(finite)&&b[0]<b[2]&&b[1]<b[3];
const sha=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const safeId=s=>typeof s==='string'&&/^[a-zA-Z0-9:_-]{1,128}$/.test(s);
const check=(c,m)=>{if(!c)throw Error(m)};
export function validateManifest(m){
 check(m?.format===FORMAT&&Array.isArray(m.frames)&&Array.isArray(m.layers),'Invalid atlas manifest');
 const frames=new Map();
 for(const f of m.frames){check(safeId(f.id)&&!frames.has(f.id)&&bounds(f.bounds)&&['metres','image'].includes(f.units),'Invalid atlas frame');frames.set(f.id,f)}
 for(const f of m.frames)if(f.authoringBase!==undefined){const b=f.authoringBase;check(f.units==='metres'&&safeId(b?.regionId)&&sha(b.sha256)&&b.kind==='retained-procedural-document','Invalid authoring base binding')}
 const ids=new Set();
 for(const l of m.layers){
  check(safeId(l.id)&&!ids.has(l.id)&&frames.has(l.frame)&&bounds(l.bounds)&&sha(l.sha256)&&typeof l.title==='string','Invalid layer identity/registration');ids.add(l.id);
  check(l.opacity===undefined||(finite(l.opacity)&&l.opacity>=0&&l.opacity<=1),'Invalid opacity');
  if(l.type==='raster'){
   if(l.tiles)validateTiledLayer(l);
   check(typeof l.url==='string'&&l.url.length>0&&Array.isArray(l.imageSize)&&l.imageSize.length===2&&l.imageSize.every(n=>Number.isInteger(n)&&n>0),'Invalid raster');
   const c=l.crop??[0,0,...l.imageSize];check(bounds(c)&&c[0]>=0&&c[1]>=0&&c[2]<=l.imageSize[0]&&c[3]<=l.imageSize[1],'Invalid raster crop');
  }else if(l.type==='vector'){
   check(Array.isArray(l.features)&&l.features.length<=50000,'Invalid vector features');
   for(const f of l.features){check(['LineString','Polygon'].includes(f.type)&&Array.isArray(f.points)&&f.points.length<=16384&&f.points.length>=2&&f.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(finite)), 'Invalid vector geometry');}
  }else throw Error('Invalid layer type');
 }
 atlasDisplayLayers(m);
 return m;
}
// Presentation-only partition: preserve original evidence IDs/hashes and proposal basis.
// No inferred or historical course is a certified native route.
export function atlasDisplayLayers(manifest){
 const p=manifest.routePresentation;if(p===undefined)return manifest.layers;
 check(p?.version===1&&p.sourceLayerId==='procedural-routes'&&sha(p.sourceLayerSha256)&&sha(p.sourceOverviewSha256),'Invalid route presentation provenance');
 const source=manifest.layers.find(l=>l.id===p.sourceLayerId);
 check(source?.type==='vector'&&source.sha256===p.sourceLayerSha256&&!manifest.layers.some(l=>l.id==='procedural-plan-routes'),'Route presentation source mismatch');
 const members=new Map();for(const f of source.features){check(safeId(f.id)&&!members.has(f.id)&&f.kind==='road','Invalid historical route member');members.set(f.id,f)}
 const seen=new Set();const select=ids=>{check(Array.isArray(ids)&&ids.length>0&&ids.length<=members.size,'Invalid route presentation group');return ids.map(id=>{check(members.has(id)&&!seen.has(id),'Unknown or duplicate route presentation member');seen.add(id);return members.get(id)})};
 const historical=select(p.historicalIds),planning=select(p.planningIds);check(seen.size===members.size,'Incomplete route presentation partition');
 return manifest.layers.flatMap(l=>l!==source?[l]:[
  {...source,title:'Historic road courses',role:'historical',status:'Recovered recorded courses ('+historical.length+' roads); not a native survey or certification.',visible:false,features:historical},
  {...source,id:'procedural-plan-routes',title:'Proposed roads',role:'proposal',status:'Inferred historic schematic routes ('+planning.length+' roads); not current edits or native evidence. Dashed when shown.',visible:false,features:planning,routeLineDash:true}
 ]);
}
export function atlasPresentationOrder(natural,saved){
 if(!Array.isArray(saved)||new Set(saved).size!==saved.length)return natural;
 let ids=saved;
 if(natural.includes('procedural-plan-routes')&&!saved.includes('procedural-plan-routes')&&saved.includes('procedural-routes')&&saved.length+1===natural.length){ids=[...saved];ids.splice(ids.indexOf('procedural-routes'),0,'procedural-plan-routes')}
 return ids.length===natural.length&&ids.every(id=>natural.includes(id))?ids:natural;
}
// Exported sketch is evidence-bound, never an authority write. Binding to an
// actual region document is a separate explicit precondition.
export const PROPOSAL_FORMAT='finux-atlas-zone-proposals/v1';
const zoneKinds=['forest','meadow','wetland','district','graveyard'];
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function frameBasis(manifest,frameId){
 const f=manifest.frames.find(f=>f.id===frameId);
 check(f?.units==='metres','Proposals require a registered metre frame');
 return {frame:f.id,bounds:[...f.bounds],layers:manifest.layers.filter(l=>l.frame===f.id).map(l=>({id:l.id,sha256:l.sha256})).sort((a,b)=>a.id.localeCompare(b.id)),
 ...(f.authoringBase?{authoringBase:structuredClone(f.authoringBase)}:{})};
}
export function validateOutline(points,b){
 check(Array.isArray(points)&&points.length>=3&&points.length<=256,'Outline requires 3–256 corners');
 for(const p of points)check(Array.isArray(p)&&p.length===2&&p.every(finite)&&p[0]>=b[0]&&p[0]<=b[2]&&p[1]>=b[1]&&p[1]<=b[3],'Outline point outside registered frame');
 check(new Set(points.map(p=>p.join(','))).size===points.length,'Repeated outline corner');
 const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const edges=points.map((a,i)=>[a,points[(i+1)%points.length]]);
 let area=0;
 for(const [i,[a,b]] of edges.entries()){
  area+=cross(points[0],a,b);
  for(let j=i+2;j<edges.length;j++){
   if(!i&&j===edges.length-1)continue;
   const [c,d]=edges[j];
   const boxes=Math.max(a[0],b[0])>=Math.min(c[0],d[0])&&Math.max(c[0],d[0])>=Math.min(a[0],b[0])&&Math.max(a[1],b[1])>=Math.min(c[1],d[1])&&Math.max(c[1],d[1])>=Math.min(a[1],b[1]);
   check(!boxes||cross(a,b,c)*cross(a,b,d)>0||cross(c,d,a)*cross(c,d,b)>0,'Outline crosses or touches itself');
  }
 }
 check(Math.abs(area)>1e-6,'Outline has no area');return points;
}
export function createZoneProposal(manifest,{id,kind,frame,points}){
 const basis=frameBasis(manifest,frame);
 check(safeId(id)&&zoneKinds.includes(kind),'Invalid proposal identity or kind');
 validateOutline(points,basis.bounds);
 return {id,kind,frame,points:structuredClone(points),status:'proposal',type:'Polygon',basis};
}
export function exportZoneProposals(manifest,proposals){
 validateManifest(manifest);check(Array.isArray(proposals)&&proposals.length<=256,'Invalid proposal count');
 const ids=new Set();const checked=proposals.map(p=>{
  const current=createZoneProposal(manifest,p);
  check(!ids.has(p.id)&&p.type==='Polygon'&&p.status==='proposal'&&exact(p.basis,current.basis),'Duplicate or stale proposal evidence');
  ids.add(p.id);return current;
 });
 return {format:PROPOSAL_FORMAT,proposals:checked};
}
export function importZoneProposals(manifest,document){
 check(document?.format===PROPOSAL_FORMAT,'Unsupported proposal format');
 return exportZoneProposals(manifest,document.proposals).proposals;
}
// The registered area-cut extent comes from actual polygon coordinates, not the
// layer/frame metadata box (which includes decorative imagery).
export function areaCutFeatures(manifest,frameId){const frame=manifest.frames.find(f=>f.id===frameId),layers=manifest.layers.filter(l=>l.id==='area-grid'&&l.frame===frameId&&l.type==='vector');if(frame?.units!=='metres'||layers.length!==1)return [];const fs=layers[0].features;const ids=new Set();if(!fs.length||fs.some(f=>{if(f.kind!=='area'||f.type!=='Polygon'||!safeId(f.id)||ids.has(f.id)||f.points.length!==4)return true;ids.add(f.id);const xs=f.points.map(p=>p[0]),ys=f.points.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);return !(x0<x1&&y0<y1&&new Set(f.points.map(p=>p.join(','))).size===4&&f.points.every(p=>(p[0]===x0||p[0]===x1)&&(p[1]===y0||p[1]===y1)))}))return [];return fs;}
export function areaCutBounds(manifest,frameId){const fs=areaCutFeatures(manifest,frameId);if(!fs.length)return null;const b=[Infinity,Infinity,-Infinity,-Infinity];for(const f of fs)for(const [x,y] of f.points){b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y)}return b;}
export function fitBounds(b,width,height,mode='all'){const sx=width/(b[2]-b[0]),sy=height/(b[3]-b[1]);const scale=mode==='width'?sx:mode==='height'?sy:Math.min(sx,sy);return {x:(b[0]+b[2])/2,y:(b[1]+b[3])/2,scale}}
export const screenToWorld=(v,p,w,h)=>[v.x+(p[0]-w/2)/v.scale,v.y-(p[1]-h/2)/v.scale];
export const worldToScreen=(v,p,w,h)=>[w/2+(p[0]-v.x)*v.scale,h/2-(p[1]-v.y)*v.scale];
export function zoomAt(v,p,w,h,factor,min,max){const q=screenToWorld(v,p,w,h);const s=Math.max(min,Math.min(max,v.scale*factor));return {x:q[0]-(p[0]-w/2)/s,y:q[1]+(p[1]-h/2)/s,scale:s}}
const el=(tag,attrs={},content='')=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);e.textContent=content;return e};
export function mountAtlas(root,input,opts={}){
 const manifest=validateManifest(input),displayLayers=atlasDisplayLayers(manifest);
 const cutsByFrame=new Map(manifest.frames.map(f=>[f.id,areaCutBounds(manifest,f.id)]));
 const cellsByFrame=new Map(manifest.frames.map(f=>[f.id,areaCutFeatures(manifest,f.id)]));
 root.classList.add('atlas-html5');
 const toolbar=el('div',{class:'atlas-toolbar'}),sidebar=el('aside',{class:'atlas-layers'}),viewport=el('div',{class:'atlas-viewport'}),canvas=el('canvas',{tabindex:'0','aria-label':'Interactive atlas. Arrow keys pan, plus/minus zoom.'}),status=el('output',{class:'atlas-coords','aria-live':'polite'}),layerList=el('div',{class:'atlas-layer-list'});
 const selector=el('select',{'aria-label':'Map frame'});manifest.frames.forEach(f=>selector.append(el('option',{value:f.id},f.title??f.id)));
 const fit=el('button',{type:'button'},'Fit'),plus=el('button',{type:'button','aria-label':'Zoom in'},'+'),minus=el('button',{type:'button','aria-label':'Zoom out'},'−'),legend=el('div',{class:'atlas-legend'},manifest.routePresentation?'Independent evidence layers · historic roads off by default':'Independent evidence layers · opacity does not alter source');
 const layerPane=el('section',{id:'atlasLayersPane',class:'atlas-layer-pane','aria-label':'Layers'}),layerHeading=el('h3',{},'Layers'),layerHeader=el('div',{class:'pane-heading'});layerHeader.append(layerHeading);layerPane.append(layerHeader,legend,layerList);toolbar.append(selector,fit,plus,minus);viewport.append(canvas,status);root.replaceChildren(toolbar,sidebar,viewport);
 const dockRoot=el('div',{class:'atlas-dock-layout'}),dockAbort=new AbortController();
 const zones=['Upper Left','Lower Left','Upper Right','Lower Right'].map(n=>el('div',{id:'atlasDock'+n.replace(/ /g,''),class:'atlas-dock-zone'}));
 const leftDock=el('div',{class:'atlas-dock-column atlas-dock-left'}),rightDock=el('div',{class:'atlas-dock-column atlas-dock-right'});leftDock.append(zones[0],zones[1]);rightDock.append(zones[2],zones[3]);dockRoot.append(leftDock,rightDock);zones[2].append(layerPane);viewport.append(dockRoot);
 const g=canvas.getContext('2d');let frame=manifest.frames[0],view={x:0,y:0,scale:1},w=1,h=1,raf=0,fitMode='cuts';
 const areaSelect=el('select',{'aria-label':'Selected registered area'}),openArea=el('button',{type:'button'},'Open in NWN GIS'),openStatus=el('output',{'aria-live':'polite',class:'atlas-area-open-status'}),openNative=el('button',{type:'button'},'Open in Landscaper');
 const previewDirect=el('button',{type:'button'},'Generate Preview');
 for(const [b,id] of [[fit,'atlas-fit'],[plus,'atlas-zoom-in'],[minus,'atlas-zoom-out'],[openArea,'atlas-open-gis'],[openNative,'atlas-open-native'],[previewDirect,'atlas-preview']])b.dataset.suiteMenuControl=id;
 const areaControl=el('div',{class:'atlas-area-open'});areaControl.append(areaSelect,openArea);if(opts.getPreviewDoc)areaControl.append(previewDirect);if(opts.resolveNative)areaControl.append(openNative);areaControl.append(openStatus);if(opts.onOpenArea)toolbar.append(areaControl);
 let chosen=null,openingArea=false,areaGesture=null,nativeURL=null,nativeRequest=0;
 const areaMenu=el('div',{class:'atlas-area-menu',role:'menu',hidden:'','aria-label':'Area actions'}),zoomArea=el('button',{type:'button',role:'menuitem'},'Zoom to Area'),contextOpen=el('button',{type:'button',role:'menuitem','aria-disabled':String(!opts.onOpenArea)},'Open in NWN GIS'),nativeOpen=el('button',{type:'button',role:'menuitem','aria-disabled':'true'},'Open in Landscaper');
 const previewArea=el('button',{type:'button',role:'menuitem'},'Generate area preview');
 areaMenu.append(zoomArea,contextOpen,nativeOpen);if(opts.getPreviewDoc)areaMenu.append(previewArea);viewport.append(areaMenu);
 const draftStatus=el('output',{'aria-live':'polite'},'Draft previews');const previewToggle=el('input',{type:'checkbox','aria-label':'Show draft area previews',checked:''});const previewLabel=el('label',{},' Draft area previews (schematic)');previewLabel.prepend(previewToggle);if(opts.getPreviewDoc)layerPane.append(previewLabel,draftStatus);
 const previewClock=opts.getPreviewDoc?previewRequestClock(areaControl):null;
 const previewVisibility=opts.getPreviewDoc?bindPreviewVisibility(previewToggle,invalidate):null;
 const previewOverlay=opts.getPreviewDoc?createAreaPreviewOverlay(({status,pending})=>{draftStatus.textContent=status+' · '+pending.size+' area(s) with draft work';invalidate()}):null;
 if(previewOverlay)void opts.getPreviewDoc().then(d=>{previewOverlay.setDocument(d);const scope=previewScope(d);previewClock.setScope(scope);previewVisibility.setScope(scope)}).catch(e=>{draftStatus.textContent=e.message});
 const generateSelectedPreview=()=>{if(!chosen||frame.id!=='region')return;const id=chosen;closeAreaMenu(false);previewVisibility.set(true);void previewClock.run(id,async()=>{previewOverlay.setDocument(await opts.getPreviewDoc());await previewOverlay.enable(id);return {preview:previewOverlay.tiles.has(id),error:previewOverlay.status.startsWith('Draft previews unavailable:')?previewOverlay.status:null}})};
 previewArea.onclick=generateSelectedPreview;previewDirect.onclick=generateSelectedPreview;
 const cellBounds=f=>[Math.min(...f.points.map(p=>p[0])),Math.min(...f.points.map(p=>p[1])),Math.max(...f.points.map(p=>p[0])),Math.max(...f.points.map(p=>p[1]))];
 const selectedCell=()=>cellsByFrame.get(frame.id)?.find(f=>f.id===chosen)??null;
 function closeAreaMenu(focus=true){if(areaMenu.hidden)return;areaMenu.hidden=true;if(focus)canvas.focus({preventScroll:true})}
 function showAreaMenu(x,y){if(!selectedCell())return;areaMenu.hidden=false;areaMenu.style.left=Math.max(0,Math.min(x,viewport.clientWidth-areaMenu.offsetWidth))+'px';areaMenu.style.top=Math.max(0,Math.min(y,viewport.clientHeight-areaMenu.offsetHeight))+'px';zoomArea.focus({preventScroll:true})}
 zoomArea.onclick=()=>{const f=selectedCell();if(!f)return;fitMode=null;view=fitBounds(cellBounds(f),w,h);closeAreaMenu();invalidate()};
 contextOpen.onclick=()=>{if(!opts.onOpenArea||!chosen||openingArea)return;closeAreaMenu(false);void openSelectedArea()};
 let nativeOpening=false;
 async function nativeClick(){if(!nativeURL||nativeOpening)return;const ticket=nativeRequest,url=nativeURL;closeAreaMenu(false);nativeOpening=true;openNative.disabled=true;
 openStatus.textContent='Opening retained area in this World Builder window…';
 try{if(!opts.openNative)throw Error('Same-window native handoff unavailable');const opened=await opts.openNative(url);
 if(ticket===nativeRequest)openStatus.textContent=opened?'Opened retained native area in this window. Return to Atlas to resume.':'Native area not opened; current Atlas is unchanged.';}
 catch(e){if(ticket===nativeRequest)openStatus.textContent=e.message??'Native handoff failed';}
 finally{nativeOpening=false;if(ticket===nativeRequest)openNative.disabled=!nativeURL;}}

 nativeOpen.onclick=nativeClick;openNative.onclick=nativeClick;
 areaMenu.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();closeAreaMenu()}else if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();const buttons=[...areaMenu.querySelectorAll('button')],i=buttons.indexOf(document.activeElement);buttons[(i+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length].focus()}});
 const menuKey=e=>{if((e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey)&&selectedCell()){e.preventDefault();showAreaMenu(w/2,h/2)}};canvas.addEventListener('keydown',menuKey);areaSelect.addEventListener('keydown',menuKey);
 function chooseArea(id){const found=(cellsByFrame.get(frame.id)??[]).filter(f=>f.id===id);chosen=found.length===1?id:null;previewClock?.select(chosen);previewDirect.disabled=!chosen;areaSelect.value=chosen??'';openArea.disabled=!chosen||openingArea;const ticket=++nativeRequest;nativeURL=null;openNative.disabled=true;nativeOpen.setAttribute('aria-disabled','true');openStatus.textContent='Retained registered GIS source.';
 if(chosen&&opts.resolveNative){openStatus.textContent='Checking retained native area…';void opts.resolveNative({frame:frame.id,areaId:chosen}).then(url=>{if(ticket!==nativeRequest)return;nativeURL=url;openNative.disabled=false;nativeOpen.setAttribute('aria-disabled','false');openStatus.textContent='Retained native import available (not live module).'}).catch(error=>{if(ticket===nativeRequest)openStatus.textContent=error.message});}
 opts.onSelectArea?.({frame:frame.id,areaId:chosen});invalidate()}
 function refreshAreaChoices(){areaSelect.replaceChildren(el('option',{value:''},'Choose area…'),...(cellsByFrame.get(frame.id)??[]).map(f=>el('option',{value:f.id},f.id)));areaSelect.disabled=!(cellsByFrame.get(frame.id)??[]).length;chooseArea(null);closeAreaMenu(false)}
 areaSelect.onchange=()=>chooseArea(areaSelect.value);
 async function openSelectedArea(){if(!chosen||openingArea||!opts.onOpenArea)return;openingArea=true;openArea.disabled=true;openStatus.textContent='Checking exact retained GIS source…';try{await opts.onOpenArea({frame:frame.id,areaId:chosen})}catch(e){openStatus.textContent=e.message}finally{openingArea=false;openArea.disabled=!chosen}}
 openArea.onclick=openSelectedArea;
 const gelColors={forest:'#5bd184',meadow:'#f2d36d',wetland:'#46b6e2',district:'#d78de8',graveyard:'#c5b8a8'};
 let sketch=null, proposals=[], exportedProposals='[]';
 const proposalSignature=()=>JSON.stringify(proposals);
 watchDraftExit({label:'Atlas proposal sketches not exported',signal:dockAbort.signal,dirty:()=>!!sketch || proposalSignature()!==exportedProposals});
 const sketchKind=el('select',{'aria-label':'Proposed zone kind'}),sketchStart=el('button',{type:'button'},'Sketch zone'),sketchFinish=el('button',{type:'button'},'Finish outline'),sketchCancel=el('button',{type:'button'},'Cancel sketch'),proposalStatus=el('output',{class:'atlas-proposal-status','aria-live':'polite'}),scopeLabel=el('span',{class:'atlas-scope-label',title:'World-design lightbox: proposal gel only; map geometry is unchanged.','aria-label':'Proposal only: map geometry is unchanged.'},'Proposal only');
 Object.keys(gelColors).forEach(k=>sketchKind.append(el('option',{value:k},k)));
 const saveProposal=el('button',{type:'button'},'Export proposals'),loadProposal=el('button',{type:'button'},'Import proposals'),file=el('input',{type:'file',accept:'.json,application/json',hidden:''});
 for(const [b,id] of [[saveProposal,'atlas-export'],[loadProposal,'atlas-import'],[sketchStart,'atlas-sketch'],[sketchFinish,'atlas-finish'],[sketchCancel,'atlas-cancel']])b.dataset.suiteMenuControl=id;
 const rail=el('nav',{class:'suite-tool-rail','aria-label':'Atlas Explorer tools'}), pending=el('section',{id:'atlasSketchPane',class:'atlas-pending','aria-label':'Proposed zone',hidden:''});
 const railButton=(b,icon,label)=>{const i=el('span',{class:'suite-rail-icon'});i.innerHTML=ICONS[icon]??ICONS.select;const t=el('span',{class:'suite-rail-label'},label);b.replaceChildren(i,t);b.setAttribute('aria-label',label);b.title=label;rail.append(b)};
 railButton(fit,'select','Fit all');const fitCuts=el('button',{type:'button'});railButton(fitCuts,'select','Fit area cuts');const fitWidth=el('button',{type:'button'}),fitHeight=el('button',{type:'button'});railButton(fitWidth,'select','Fit width');railButton(fitHeight,'select','Fit height');fitWidth.firstChild.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 3v18M21 3v18M5 12h14M5 12l4 -4M5 12l4 4M19 12l-4 -4M19 12l-4 4"/></svg>';fitHeight.firstChild.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 3h18M3 21h18M12 5v14M12 5l-4 4M12 5l4 4M12 19l-4 -4M12 19l4 -4"/></svg>';
 const zoomLadder=el('div',{class:'atlas-zoom-ladder','aria-label':'Map zoom'}),zoomRange=el('input',{type:'range',min:'-3',max:'7',step:'.25',value:'0','aria-label':'Map zoom level'}),zoomTicks=el('div',{class:'atlas-zoom-ticks','aria-hidden':'true'});plus.textContent='+';minus.textContent='−';zoomLadder.append(plus,zoomTicks,zoomRange,minus);
 const layerButton=el('button',{type:'button'},'Layers');railButton(layerButton,'select','Layers');layerButton.dataset.suiteMenuControl='atlas-layers';
 const layerShade=bindChromeCollapse(layerPane,{keep:[layerHeader],label:'Layers',key:'finux.atlas.layersShaded.v1'});layerHeader.append(layerShade.button);
 // Independent presentation toggle; no change to sketch, camera or source-layer state.
 const layerVisibilityKey='finux.atlas.layersVisible.v1';
 let layerVisible=true;try{const stored=localStorage.getItem(layerVisibilityKey);if(stored!==null)layerVisible=stored==='true'}catch{}
 setPaneClosed(layerPane,!layerVisible);
 const syncLayers=()=>{const open=paneIsOpen(layerPane);layerButton.setAttribute('aria-controls',layerPane.id);layerButton.setAttribute('aria-pressed',String(open));layerButton.setAttribute('aria-expanded',String(open&&!layerPane.classList.contains('suite-chrome-collapsed')));try{localStorage.setItem(layerVisibilityKey,String(open))}catch{}};
 const layerObserver=new MutationObserver(syncLayers);layerObserver.observe(layerPane,{attributes:true,attributeFilter:['hidden','data-suite-pane-closed','class']});dockAbort.signal.addEventListener('abort',()=>layerObserver.disconnect(),{once:true});
 layerButton.onclick=()=>{togglePane(layerPane,{focus:false});syncLayers()};syncLayers();
 sidebar.prepend(rail);
 const camera=el('div',{class:'atlas-map-camera','aria-label':'Map controls'}), cameraFits=el('div',{class:'atlas-map-fits'}),north=el('span',{class:'atlas-map-north',title:'North is up'},'↑ N'),scale=el('div',{class:'atlas-map-scale','aria-label':'Map scale'}),scaleLine=el('span',{class:'atlas-map-scale-line'}),scaleText=el('span',{class:'atlas-map-scale-text'});
 fit.firstChild.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/><rect x="8" y="8" width="8" height="8"/></svg>';
 scale.append(scaleLine,scaleText);cameraFits.append(fit,fitWidth,fitHeight);camera.append(north,cameraFits,zoomLadder,scale);viewport.append(camera);
 function positionCamera(){const v=viewport.getBoundingClientRect(),c=camera.getBoundingClientRect();if(!v.width||!v.height)return;const ideal={left:v.right-8-c.width,right:v.right-8,top:v.bottom-8-c.height,bottom:v.bottom-8};const blockers=[...rightDock.querySelectorAll('[data-dock-pane]:not([hidden])')].map(p=>p.getBoundingClientRect()).filter(p=>p.width&&p.height&&p.left<ideal.right&&p.right>ideal.left&&p.top<ideal.bottom&&p.bottom>ideal.top);const inset=blockers.length?Math.min(Math.max(8,v.width-c.width-8),Math.max(8,...blockers.map(p=>v.right-p.left+8))):8;camera.style.right=inset+'px';}
 function syncScale(){if(!(view.scale>0))return;const desired=86/view.scale,decade=10**Math.floor(Math.log10(desired)),step=[1,2,5].filter(n=>n*decade<=desired).at(-1)*decade;scaleLine.style.width=Math.max(1,step*view.scale)+'px';scaleText.textContent=frame.units==='metres'?(step>=1000?step/1000+' km':step+' m'):step+' px';}
 const cameraObserver=new ResizeObserver(positionCamera);[viewport,camera,layerPane,pending,...zones].forEach(e=>cameraObserver.observe(e));
 let sideFold;
 if(opts.authoring){
  railButton(sketchStart,'draw-forest','Sketch zone');
  sidebar.append(sketchKind);
  const sketchHeader=el('div',{class:'pane-heading'});sketchHeader.append(el('h3',{},'Proposed zone'));pending.append(sketchHeader,sketchFinish,sketchCancel);zones[1].append(pending);const shade=bindChromeCollapse(pending,{keep:[sketchHeader],label:'Proposed zone',key:'finux.atlas.sketchShaded.v1'});sketchHeader.append(shade.button);sketchStart.addEventListener('click',()=>revealPane(pending,{focus:false}));
  toolbar.append(saveProposal,loadProposal,file,scopeLabel,proposalStatus);
 }
 sideFold=bindChromeCollapse(sidebar,{keep:[rail],label:'sidebar',collapsedClass:'suite-side-collapsed',key:'finux.atlas.sideCollapsed.v1',edgeHost:root,onChange:folded=>root.classList.toggle('atlas-side-compact',folded)});
 mountDockZones(dockRoot,zones,['Upper Left','Lower Left','Upper Right','Lower Right'],'finux.atlas.docks.v1',dockAbort.signal,viewport,{headerDrag:true});
 saveProposal.onclick=()=>{try{const data=exportZoneProposals(manifest,proposals),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));const a=el('a',{href:url,download:'finux-atlas-zone-proposals.json'});a.click();exportedProposals=proposalSignature();setTimeout(()=>URL.revokeObjectURL(url),10000);proposalStatus.textContent='Exported '+proposals.length+' proposal(s); nothing applied'}catch(e){proposalStatus.textContent=e.message}};
 loadProposal.onclick=()=>file.click();
 file.onchange=async()=>{try{const f=file.files[0];if(!f)return;check(f.size<=4*1024*1024,'Proposal document exceeds 4 MiB');const imported=importZoneProposals(manifest,JSON.parse(await f.text())); const byId=new Map(proposals.map(p=>[p.id,p]));for(const p of imported){check(!byId.has(p.id)||exact(byId.get(p.id),p),'Conflicting proposal ID');byId.set(p.id,p)} const merged=exportZoneProposals(manifest,[...byId.values()]);proposals=merged.proposals;sketchUI();invalidate();proposalStatus.textContent='Imported '+imported.length+' proposal(s); nothing applied'}catch(e){proposalStatus.textContent=e.message}finally{file.value=''}};
 function sketchUI(){pending.hidden=!sketch;sketchStart.setAttribute('aria-pressed',String(!!sketch));saveProposal.disabled=!proposals.length;sketchStart.disabled=!!sketch||frame.units!=='metres';sketchFinish.disabled=!sketch||sketch.points.length<3;sketchCancel.disabled=!sketch;proposalStatus.textContent=sketch?'Sketch: '+sketch.points.length+' corners · click map':proposals.length+' proposal(s); not applied'}
 function startSketch(){if(frame.units!=='metres')return;if(changedAlignment()){proposalStatus.textContent='Reset shifted reference before sketching; alignment is preview only.';return}sketch={kind:sketchKind.value,frame:frame.id,points:[]};sketchUI();invalidate()}
 sketchStart.onclick=startSketch;
 sketchFinish.onclick=()=>{if(!sketch||sketch.points.length<3)return;try{const draft=createZoneProposal(manifest,{...sketch,id:crypto.randomUUID()});proposals=exportZoneProposals(manifest,[...proposals,draft]).proposals;sketch=null;opts.onProposal?.(structuredClone(draft));sketchUI();invalidate()}catch(e){proposalStatus.textContent=e.message}};
 sketchCancel.onclick=()=>{sketch=null;sketchUI();invalidate()};

 bindChromeCollapse(toolbar,{keep:[selector,scopeLabel,proposalStatus,areaControl],label:'Explorer controls',key:'finux.atlas.topCollapsed.v1'});
 const tiled=new Map(),tileAbort=new AbortController();
 const images=new Map(),states=new Map(displayLayers.map(l=>[l.id,{visible:l.visible!==false,opacity:l.opacity??1,dx:0,dy:0,unlocked:false}])),pointers=new Map();
 const layerById=new Map(displayLayers.map(l=>[l.id,l])),orderKey='finux.atlas.layerStack.v1';let savedOrder={};try{savedOrder=JSON.parse(localStorage.getItem(orderKey))??{}}catch{};let focusedLayer=null;
 const canAlign=l=>opts.authoring&&l.type==='raster'&&!l.tiles&&['concept','reference'].includes(l.role);
 function orderedLayers(){const natural=displayLayers.filter(l=>l.frame===frame.id).map(l=>l.id).reverse(),saved=savedOrder[frame.id];return atlasPresentationOrder(natural,saved).map(id=>layerById.get(id));}
 function changedAlignment(){return displayLayers.some(l=>l.frame===frame.id&&(states.get(l.id).dx!==0||states.get(l.id).dy!==0));}
 function reorder(id,target,after=false){const ids=orderedLayers().map(l=>l.id);if(id===target||!ids.includes(id)||!ids.includes(target))return;ids.splice(ids.indexOf(id),1);ids.splice(ids.indexOf(target)+(after?1:0),0,id);savedOrder[frame.id]=ids;try{localStorage.setItem(orderKey,JSON.stringify(savedOrder))}catch{};layers();layerList.querySelector('[data-layer-id="'+CSS.escape(id)+'"] .atlas-reorder')?.focus({preventScroll:true});invalidate();}
 function syncZoom(){const base=initialFit().scale;if(base>0&&Number.isFinite(view.scale)){zoomRange.value=String(Math.max(-3,Math.min(7,Math.log2(view.scale/base))));zoomRange.setAttribute('aria-valuetext',Math.round(view.scale/base*100)+'% of '+(cutsByFrame.get(frame.id)?'area cut':'frame')+' fit');}}

 const initialFit=()=>fitBounds(cutsByFrame.get(frame.id)??frame.bounds,w,h);
 const refit=()=>view=fitMode==='cuts'?initialFit():fitBounds(frame.bounds,w,h,fitMode??'all');
 function invalidate(){syncZoom();syncScale();positionCamera();if(!raf)raf=requestAnimationFrame(draw)}
 function image(l){if(!images.has(l.id)){const im=new Image();im.onload=()=>{if(im.naturalWidth===l.imageSize[0]&&im.naturalHeight===l.imageSize[1])images.set(l.id,im);else images.set(l.id,null);invalidate()};im.onerror=()=>{images.set(l.id,null);invalidate()};images.set(l.id,null);im.src=l.url}return images.get(l.id)}
 function draw(){raf=0;const ratio=canvas.width/w;g.setTransform(ratio,0,0,ratio,0,0);g.fillStyle='#20262b';g.fillRect(0,0,w,h);for(const l of orderedLayers().slice().reverse()){
  const state=states.get(l.id);if(!state.visible||!state.opacity)continue;g.save();g.globalAlpha=state.opacity;if(canAlign(l))g.translate(state.dx*view.scale,-state.dy*view.scale);
  if(l.type==='raster'&&l.tiles&&opts.manifestURL){
   if(!tiled.has(l.id)){tiled.set(l.id,null);loadCompactTiles(l,opts.manifestURL,tileAbort.signal,opts.tileURL).then(ts=>{if(tileAbort.signal.aborted){ts.forEach(t=>t.bitmap.close());return}tiled.set(l.id,ts);invalidate()}).catch(e=>{if(!tileAbort.signal.aborted)status.textContent='Compact view unavailable: '+e.message})}
   for(const t of tiled.get(l.id)??[]){const a=worldToScreen(view,[t.bounds[0],t.bounds[3]],w,h),b=worldToScreen(view,[t.bounds[2],t.bounds[1]],w,h);g.drawImage(t.bitmap,a[0],a[1],b[0]-a[0],b[1]-a[1])}
  }else if(l.type==='raster'){const im=image(l);if(im){const a=worldToScreen(view,[l.bounds[0],l.bounds[3]],w,h),b=worldToScreen(view,[l.bounds[2],l.bounds[1]],w,h),c=l.crop??[0,0,...l.imageSize];g.drawImage(im,c[0],c[1],c[2]-c[0],c[3]-c[1],a[0],a[1],b[0]-a[0],b[1]-a[1])}}
  else for(const f of l.features){if(l.routeLineDash)g.setLineDash([6,4]);g.beginPath();f.points.forEach((p,i)=>{const q=worldToScreen(view,p,w,h);i?g.lineTo(...q):g.moveTo(...q)});const color={road:'#e2c38a',river:'#37b8e7','forest-edge':'#4ebd72',cliff:'#b18ac1',area:'#b4d4e7'}[f.kind]??'#f4da75';g.strokeStyle=color;g.lineWidth=Math.max(1.3,Math.min(12,(f.width??1)*view.scale));if(f.type==='Polygon'){g.closePath();g.fillStyle=color;g.globalAlpha=state.opacity*.14;g.fill();g.globalAlpha=state.opacity}g.stroke()}
  g.restore();
 }
 if(frame.id==='region'&&previewOverlay){
  if(previewToggle.checked)for(const t of previewOverlay.tiles.values()){const a=worldToScreen(view,[t.bounds[0],t.bounds[3]],w,h),b=worldToScreen(view,[t.bounds[2],t.bounds[1]],w,h);g.drawImage(t.image,a[0],a[1],b[0]-a[0],b[1]-a[1]);}
  for(const f of cellsByFrame.get(frame.id)??[]){if(!previewOverlay.pending.has(f.id))continue;const b=cellBounds(f),a=worldToScreen(view,[b[0],b[3]],w,h),z=worldToScreen(view,[b[2],b[1]],w,h);g.save();g.strokeStyle='#e7a63b';g.lineWidth=3;g.strokeRect(a[0],a[1],z[0]-a[0],z[1]-a[1]);g.restore();}
 }
 if(chosen){const feature=selectedCell();if(feature){g.save();g.beginPath();feature.points.forEach((p,i)=>{const q=worldToScreen(view,p,w,h);i?g.lineTo(...q):g.moveTo(...q)});g.closePath();g.strokeStyle='#fff4aa';g.lineWidth=3;g.stroke();g.restore()}}
 // A lightbox gel is a proposal-only translucent backer. It survives view
 // changes but never mutates the map or the underlying evidence manifest.
 for(const p of [...proposals,...(sketch?[sketch]:[])].filter(p=>p.frame===frame.id)){
  if(!p.points.length)continue;g.save();g.beginPath();p.points.forEach((pt,i)=>{const q=worldToScreen(view,pt,w,h);i?g.lineTo(...q):g.moveTo(...q)});const color=gelColors[p.kind]??'#eff';if(p.points.length>2){g.closePath();g.globalAlpha=.27;g.fillStyle=color;g.fill()}g.globalAlpha=1;g.strokeStyle=color;g.lineWidth=2;g.setLineDash(p===sketch?[5,5]:[]);g.stroke();for(const pt of p.points){const q=worldToScreen(view,pt,w,h);g.fillStyle=color;g.fillRect(q[0]-2,q[1]-2,4,4)}g.restore()
 }
 }
 function shortLayerTitle(l){return l.id==='procedural-routes'&&l.role!=='historical'?'Procedural routes':l.id==='archived-regional-paint'?'Regional concept':l.id==='area-grid'?'Area grid':l.title}
 function layers(){const scroll=layerList.scrollTop;layerList.replaceChildren();for(const l of orderedLayers()){
 const st=states.get(l.id),row=el('section',{class:'atlas-layer atlas-compact-row','data-layer-id':l.id}),line=el('div',{class:'atlas-layer-line'}),checkBox=el('input',{type:'checkbox',role:'switch','aria-label':'Show '+l.title}),title=el('button',{type:'button',class:'atlas-layer-title','aria-label':l.title,title:l.title+' · '+l.role+' · '+(l.status??l.sha256.slice(0,12)),'aria-expanded':String(focusedLayer===l.id)},shortLayerTitle(l)),opacity=el('input',{type:'number',min:'0',max:'100',step:'1',value:String(Math.round(st.opacity*100)),'aria-label':'Opacity '+l.title}),opacityToggle=el('button',{type:'button',class:'atlas-opacity-value','aria-label':'Adjust opacity '+l.title,'aria-expanded':'false',title:'Adjust opacity (0–100%)'},Math.round(st.opacity*100)+'%'),opacityRange=el('input',{type:'range',min:'0',max:'100',step:'1',value:String(Math.round(st.opacity*100)),'aria-label':'Opacity slider '+l.title}),opacityEditor=el('div',{class:'atlas-opacity-editor',hidden:''}),grip=el('button',{type:'button',class:'atlas-reorder','aria-label':'Reorder '+l.title,title:'Drag or use Up/Down to reorder'},'⠿'),lock=el('button',{type:'button',class:'atlas-align-lock','aria-label':(canAlign(l)?(st.unlocked?'Lock alignment ':'Unlock alignment '):'Registration locked ')+l.title,title:canAlign(l)?'Toggle preview alignment (source registration does not change)':'Native, vector or other source registration is fixed'},'');lock.innerHTML='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="7" rx="1"/><path d="'+(st.unlocked?'M6 7V4a3 3 0 0 1 6 0':'M5 7V4a3 3 0 0 1 6 0v3')+'"/></svg>';
 checkBox.checked=st.visible;checkBox.onchange=()=>{st.visible=checkBox.checked;invalidate()};const setOpacity=n=>{if(!Number.isFinite(n))return;st.opacity=Math.round(Math.max(0,Math.min(100,n)))/100;const v=String(Math.round(st.opacity*100));opacityRange.value=v;opacityToggle.textContent=v+'%';invalidate()};opacity.oninput=()=>{if(opacity.value!==''&&opacity.validity.valid)setOpacity(opacity.valueAsNumber)};opacity.onchange=()=>{if(opacity.value!==''&&Number.isFinite(opacity.valueAsNumber))setOpacity(opacity.valueAsNumber);opacity.value=String(Math.round(st.opacity*100))};opacityRange.oninput=()=>{setOpacity(opacityRange.valueAsNumber);opacity.value=String(Math.round(st.opacity*100))};
 const closeOpacity=()=>{opacityEditor.hidden=true;opacityToggle.setAttribute('aria-expanded','false')};opacityToggle.onclick=()=>{const opening=opacityEditor.hidden;for(const open of layerList.querySelectorAll('.atlas-opacity-editor:not([hidden])')){open.hidden=true;open.closest('.atlas-layer').querySelector('.atlas-opacity-value')?.setAttribute('aria-expanded','false')};if(opening){opacityEditor.hidden=false;opacityToggle.setAttribute('aria-expanded','true');opacity.value=String(Math.round(st.opacity*100));opacity.focus({preventScroll:true});opacity.select()}};opacityEditor.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeOpacity();opacityToggle.focus({preventScroll:true})}else if(event.key==='Enter'&&event.target===opacity){event.preventDefault();opacity.onchange();closeOpacity();opacityToggle.focus({preventScroll:true})}});

 row.classList.toggle('atlas-shifted',!!(st.dx||st.dy));row.classList.toggle('atlas-layer-selected',focusedLayer===l.id);opacity.title='Opacity (0–100%)';lock.disabled=!canAlign(l);lock.setAttribute('aria-pressed',String(st.unlocked));
 const pct=el('label',{class:'atlas-opacity-edit-value'},'%');pct.prepend(opacity);opacityEditor.append(opacityRange,pct);line.append(checkBox,title,opacityToggle,grip,lock);row.append(line,opacityEditor);layerList.append(row);
 title.onclick=()=>{focusedLayer=focusedLayer===l.id?null:l.id;layers();layerList.querySelector('[data-layer-id="'+CSS.escape(l.id)+'"] .atlas-layer-title')?.focus({preventScroll:true})};
 lock.onclick=()=>{if(!canAlign(l))return;if(sketch){proposalStatus.textContent='Finish or cancel the current sketch before aligning a reference.';return}st.unlocked=!st.unlocked;focusedLayer=l.id;layers();layerList.querySelector('[data-layer-id="'+CSS.escape(l.id)+'"] .atlas-align-lock')?.focus({preventScroll:true})};
 grip.onkeydown=e=>{if(!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();e.stopPropagation();const ids=orderedLayers().map(l=>l.id),i=ids.indexOf(l.id),delta=e.key==='ArrowUp'?-1:1;if(ids[i+delta])reorder(l.id,ids[i+delta],delta>0)};
 let moving=false,target=null,after=false,start=null;
 grip.onpointerdown=e=>{if(e.button!==0)return;start=[e.clientX,e.clientY];grip.setPointerCapture(e.pointerId);e.preventDefault()};
 grip.onpointermove=e=>{if(!start)return;if(!moving&&Math.hypot(e.clientX-start[0],e.clientY-start[1])<4)return;moving=true;const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-layer-id]');if(target)target.classList.remove('atlas-drop-before','atlas-drop-after');target=hit&&layerList.contains(hit)&&hit!==row?hit:null;if(target){const r=target.getBoundingClientRect();after=e.clientY>r.top+r.height/2;target.classList.add(after?'atlas-drop-after':'atlas-drop-before')}};
 const clearDrag=()=>{if(target)target.classList.remove('atlas-drop-before','atlas-drop-after');moving=false;target=null;start=null};grip.onpointerup=e=>{const dest=target?.dataset.layerId,placeAfter=after;clearDrag();if(grip.hasPointerCapture(e.pointerId))grip.releasePointerCapture(e.pointerId);if(dest)reorder(l.id,dest,placeAfter)};grip.onpointercancel=clearDrag;grip.onlostpointercapture=clearDrag;
 if(focusedLayer===l.id){const details=el('div',{class:'atlas-layer-detail'}),info=el('small',{},l.role+' · '+(l.status??l.sha256.slice(0,12))),fit=el('button',{type:'button','aria-label':'Fit '+l.title},'Fit layer');fit.onclick=()=>{const exact=l.id==='area-grid'?cutsByFrame.get(frame.id):null;if(l.id==='area-grid'&&!exact){status.textContent='Registered area cuts unavailable';return}fitMode=exact?'cuts':null;const b=exact??l.bounds.map((n,i)=>n+(i%2?st.dy:st.dx));view=fitBounds(b,w,h);invalidate()};details.append(info,fit);
 if(canAlign(l)){const offset=el('output',{class:'atlas-offset'},''),reset=el('button',{type:'button','aria-label':'Reset alignment '+l.title},'Reset');details.append(offset,reset);
 const step=frame.units==='metres'?.1:1,cap=Math.max(frame.bounds[2]-frame.bounds[0],frame.bounds[3]-frame.bounds[1]);let xi,yi;function updateOffset(){offset.textContent=(st.dx||st.dy?'Preview shift · ':'Original registration · ')+st.dx.toFixed(frame.units==='metres'?2:0)+', '+st.dy.toFixed(frame.units==='metres'?2:0)+(frame.units==='metres'?' m':' px');row.classList.toggle('atlas-shifted',!!(st.dx||st.dy));if(xi){xi.value=String(st.dx);yi.value=String(st.dy)}}
 function setOffset(x,y){if(sketch||!Number.isFinite(x)||!Number.isFinite(y))return;st.dx=Math.round(Math.max(-cap,Math.min(cap,x))*1000)/1000;st.dy=Math.round(Math.max(-cap,Math.min(cap,y))*1000)/1000;updateOffset();invalidate()};reset.disabled=!!sketch;reset.onclick=()=>setOffset(0,0);
 if(st.unlocked){const grid=el('div',{class:'atlas-align-controls'}),move=el('button',{type:'button',class:'atlas-align-grip','aria-label':'Drag positioning handle '+l.title,title:'Drag for approximate placement. Coordinates and arrows for fine adjustment.'},'↔ Move'),xl=el('label',{},'X'),yl=el('label',{},'Y');xi=el('input',{type:'number',min:String(-cap),max:String(cap),step:String(step),'aria-label':'Preview X offset '+l.title});yi=el('input',{type:'number',min:String(-cap),max:String(cap),step:String(step),'aria-label':'Preview Y offset '+l.title});xl.append(xi);yl.append(yi);xi.onchange=()=>setOffset(+xi.value,st.dy);yi.onchange=()=>setOffset(st.dx,+yi.value);grid.append(move,xl,yl);
 for(const [glyph,dx,dy,name] of [['←',-1,0,'west'],['→',1,0,'east'],['↑',0,1,'north'],['↓',0,-1,'south']]){const b=el('button',{type:'button','aria-label':'Nudge '+name+' '+l.title,title:step+(frame.units==='metres'?' m':' px')+'; Shift = 10×'},glyph);b.onclick=e=>setOffset(st.dx+dx*step*(e.shiftKey?10:1),st.dy+dy*step*(e.shiftKey?10:1));grid.append(b)}
 let origin=null;move.onpointerdown=e=>{if(e.button!==0)return;origin=[e.clientX,e.clientY,st.dx,st.dy];move.setPointerCapture(e.pointerId);e.preventDefault()};move.onpointermove=e=>{if(origin)setOffset(origin[2]+(e.clientX-origin[0])/view.scale,origin[3]-(e.clientY-origin[1])/view.scale)};move.onpointerup=()=>{origin=null};move.onpointercancel=()=>{if(origin)setOffset(origin[2],origin[3]);origin=null};move.onlostpointercapture=()=>{origin=null};details.append(grid,el('small',{},'Preview only; reset before sketching. Native registration is unchanged.'));}updateOffset();}row.append(details);}
 }layerList.scrollTop=scroll}

 function resize(){const rect=viewport.getBoundingClientRect();if(rect.width<=1||rect.height<=1)return;const first=w<=1||h<=1||((w<300||h<200)&&rect.width>=300&&rect.height>=200);w=Math.max(1,rect.width);h=Math.max(1,rect.height);const d=Math.min(2,devicePixelRatio||1);canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);if(fitMode||first)refit();invalidate()}
 function setFrame(id){const found=manifest.frames.find(f=>f.id===id);if(!found)return;frame=found;selector.value=id;status.textContent='';sketch=null;fitMode=cutsByFrame.get(frame.id)?'cuts':'all';fitCuts.disabled=fitMode!=='cuts';refit();layers();sketchUI();refreshAreaChoices();invalidate()}
 function zoom(p,f){fitMode=null;const base=initialFit().scale;view=zoomAt(view,p,w,h,f,base/8,base*128);invalidate()}
 const pf=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(pf(e),Math.exp(-Math.max(-250,Math.min(250,e.deltaY))*.003))},{passive:false});
 canvas.addEventListener('pointerdown',e=>{closeAreaMenu(false);if(e.button===2)return;if(sketch&&e.button===0){if(sketch.points.length<256)sketch.points.push(screenToWorld(view,pf(e),w,h).map(n=>Math.round(n*1000)/1000));sketchUI();invalidate();return}if(e.button===0&&pointers.size===0)areaGesture={id:e.pointerId,start:pf(e),moved:false};else areaGesture=null;canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,pf(e));canvas.focus()});
 canvas.addEventListener('pointermove',e=>{const p=pf(e);const world=screenToWorld(view,p,w,h);status.textContent=frame.units==='metres'?world.map(n=>n.toFixed(1)).join(', ')+' m · '+view.scale.toFixed(2)+' px/m':world.map(n=>n.toFixed(0)).join(', ')+' image units';
  if(areaGesture&&areaGesture.id===e.pointerId&&Math.hypot(p[0]-areaGesture.start[0],p[1]-areaGesture.start[1])>4)areaGesture.moved=true;
  if(!pointers.has(e.pointerId))return;const prior=pointers.get(e.pointerId),others=[...pointers].filter(([id])=>id!==e.pointerId);
  if(others.length){const q=others[0][1];const dist=Math.hypot(prior[0]-q[0],prior[1]-q[1]);if(dist>5){const mid=[(p[0]+q[0])/2,(p[1]+q[1])/2];zoom(mid,Math.hypot(p[0]-q[0],p[1]-q[1])/dist)}}
  else {fitMode=null;view.x-=(p[0]-prior[0])/view.scale;view.y+=(p[1]-prior[1])/view.scale}
  pointers.set(e.pointerId,p);invalidate()
 });
 canvas.addEventListener('pointerup',e=>{if(areaGesture?.id===e.pointerId&&!areaGesture.moved&&!sketch&&pointers.size===1&&Math.hypot(pf(e)[0]-areaGesture.start[0],pf(e)[1]-areaGesture.start[1])<=4)chooseArea(atlasAreaAt(cellsByFrame.get(frame.id)??[],screenToWorld(view,pf(e),w,h)));areaGesture=null;pointers.delete(e.pointerId)});
 for(const ev of ['pointercancel','lostpointercapture'])canvas.addEventListener(ev,e=>{areaGesture=null;pointers.delete(e.pointerId)});
 canvas.addEventListener('contextmenu',e=>{if(sketch)return;const id=atlasAreaAt(cellsByFrame.get(frame.id)??[],screenToWorld(view,pf(e),w,h));if(!id)return;e.preventDefault();chooseArea(id);const [x,y]=pf(e);showAreaMenu(x,y)});
 viewport.addEventListener('pointerdown',e=>{if(!areaMenu.hidden&&!areaMenu.contains(e.target))closeAreaMenu(false)});
 canvas.addEventListener('keydown',e=>{const moves={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]};if(moves[e.key]){fitMode=null;const [x,y]=moves[e.key];view.x+=x*60/view.scale;view.y+=y*60/view.scale;invalidate();e.preventDefault()}else if(['+','=','-'].includes(e.key)){zoom([w/2,h/2],e.key==='-'?0.8:1.25);e.preventDefault()}});
 selector.onchange=()=>setFrame(selector.value);const chooseFit=mode=>{fitMode=mode;refit();invalidate()};fit.onclick=()=>chooseFit('all');fitCuts.onclick=()=>{if(cutsByFrame.get(frame.id))chooseFit('cuts')};fitWidth.onclick=()=>chooseFit('width');fitHeight.onclick=()=>chooseFit('height');plus.onclick=()=>zoom([w/2,h/2],2);minus.onclick=()=>zoom([w/2,h/2],.5);zoomRange.oninput=()=>zoom([w/2,h/2],initialFit().scale*2**(+zoomRange.value)/view.scale);
 const observer=new ResizeObserver(resize);observer.observe(viewport);resize();setFrame(opts.initialArea?.frame??opts.initialFrame??frame.id);if(opts.onOpenArea&&opts.initialArea?.areaId)chooseArea(opts.initialArea.areaId);
 return {getView:()=>({...view,frame:frame.id}),getProposals:()=>structuredClone(proposals),setFrame,screenToWorld:p=>screenToWorld(view,p,w,h),getLayers:()=>Object.fromEntries([...states].map(([k,v])=>[k,{...v}])),setLayer(id,change){const st=states.get(id);if(!st)throw Error('Unknown layer');if(typeof change.visible==='boolean')st.visible=change.visible;if(finite(change.opacity))st.opacity=Math.max(0,Math.min(1,change.opacity));layers();invalidate()},destroy(){previewOverlay?.close();previewClock?.close();previewVisibility?.close();dockAbort.abort();tileAbort.abort();for(const ts of tiled.values())for(const t of ts??[])t.bitmap.close();observer.disconnect();cameraObserver.disconnect();cancelAnimationFrame(raf);root.replaceChildren()}};
}
