// SPDX-License-Identifier: MIT
// Synthetic public source-review presentation adapter. Existing controls remain command authority.
// No external invocation, selector supplied by data, duplicated history, or hidden frame action.
import {initMenus} from './menus.js';
export const ROOTS=['File','Edit','View','Tools','Help'];
const row=(group,label,selector,reason,key)=>({group,label,selector,reason,key});
const toggle=(label,selector,reason,layer=false)=>({...row('View',label,selector,reason),kind:'checkbox',layer});
const interval=(value,label)=>({...row('View','Contour interval: '+label,'#contourInterval','Enable contour lines first'),kind:'option',value,layer:true});
const marker=id=>'[data-suite-menu-control="'+id+'"]';
const native=[
 row('File','New area','#btnNew','New area is unavailable here','new'),row('File','Open…','#btnOpen','Area chooser unavailable','open'),row('File','Save version','#btnVersion','Team history unavailable'),row('File','Export to NWN','#btnExport','Requires an editable area and engine'),
 row('Edit','Undo','#btnUndo','No undo operation available','undo'),row('Edit','Redo','#btnRedo','No redo operation available','redo'),
 row('View','Walkable','#btnWalk','No area available','walk'),row('View','Markers','#btnMarkers','No area available','markers'),toggle('Grid','#showNativeGrid','Grid unavailable'),row('View','Grid appearance…','#btnNativeGridAppearance','Grid appearance unavailable'),
 row('Tools','Check paths','#btnCheck','Requires current area and engine'),row('Tools','Area settings','#btnSettings','Requires editable area'),
 row('Help','Keyboard shortcuts','#btnKeys','Shortcut dialog unavailable'),row('Help','Appearance','#btnAppearance','Appearance dialog unavailable')
];
const atlas=[
 row('File','Open in GIS',marker('atlas-open-gis'),'Choose a uniquely mapped registered area'),row('File','Open in Landscaper',marker('atlas-open-native'),'Requires a verified retained native binding'),row('File','Import proposals…',marker('atlas-import'),'Proposal import unavailable'),row('File','Export proposals',marker('atlas-export'),'No draft proposals'),
 row('Edit','Sketch zone',marker('atlas-sketch'),'Use metres and finish or cancel the current sketch'),row('Edit','Finish outline',marker('atlas-finish'),'Needs at least three points'),row('Edit','Cancel sketch',marker('atlas-cancel'),'No active sketch'),
 row('View','Fit all',marker('atlas-fit'),'Atlas not ready'),row('View','Zoom in',marker('atlas-zoom-in'),'Atlas not ready'),row('View','Zoom out',marker('atlas-zoom-out'),'Atlas not ready'),row('View','Layers',marker('atlas-layers'),'Layers unavailable'),
 row('Tools','Generate draft preview',marker('atlas-preview'),'Choose a loaded regional area')
];
const gis=[
 row('File','Export options…','#uiExport','Open an editable regional map first'),
 row('File','Export edits JSON','#exportEdits','No regional draft available'),
 row('Edit','Undo route/layer','#undoRoute','No route/layer undo'),row('Edit','Redo route/layer','#redoRoute','No route/layer redo'),row('Edit','Undo elevation','#undoElevation','No elevation brush undo'),row('Edit','Redo elevation','#redoElevation','No elevation brush redo'),
 row('View','Fit loaded / area','#fit','Open a map first'),row('View','Fit region','#fitRegion','Regional overview unavailable'),row('View','Zoom in','#zoomIn','Open a map first'),row('View','Zoom out','#zoomOut','Open a map first'),
 row('View','Layers','#uiLayers','Layers unavailable'),toggle('Grid','#showGrid','Grid unavailable'),toggle('Labels','#showLabels','Labels unavailable'),
 toggle('Elevation heat map','#showElevation','Terrain display unavailable',true),toggle('Contour lines','#showContours','Terrain display unavailable',true),
 ...[['auto','Automatic'],['2','2 m'],['5','5 m'],['10','10 m'],['25','25 m'],['50','50 m']].map(([value,label])=>interval(value,label)),
 toggle('Draft area previews (schematic)','#showDraftPreviews','Draft previews unavailable',true),toggle('Registered native summary','#showCompactArea','Compact view unavailable',true),
 {...row('Tools','Open in Landscaper','#openInLandscaper','Focus a verified retained native area'),kind:'retained-native-link'},
 row('Tools','Checks','#uiChecks','Geometry checks unavailable'),{...row('Tools','Run map checks','#viabilityCheck','Open a regional map to run checks'),issues:true},row('Tools','Generate draft preview','#generateSelectedPreview','Select a loaded regional area'),row('Tools','Preview regeneration','#previewRegion','Requires an available regional draft')
];
const architect=[
 row('File','New construction',marker('architect-new'),'Construction unavailable'),row('File','Resume draft',marker('architect-resume'),'Draft chooser unavailable'),row('File','Import building file',marker('architect-import'),'Import unavailable in this mode'),row('File','Export building file',marker('architect-export'),'Select a saved construction draft'),
 row('Tools','Open disposable wall assembly',marker('architect-wall'),'Close the current assembly first')
];
const foundry=[
 row('File','Export recipe',marker('foundry-recipe'),'Regenerate current material first'),row('File','Export patch PNG',marker('foundry-png'),'Regenerate current material first'),row('File','Export draft selection',marker('foundry-export'),'No current library draft'),
 row('Edit','New seed',marker('foundry-seed'),'Material study unavailable'),row('View','Material study',marker('foundry-study'),'Unavailable'),row('View','Library & catalog',marker('foundry-library'),'Unavailable'),row('View','Image → mosaic',marker('foundry-mosaic'),'Unavailable'),
 row('Tools','Regenerate material',marker('foundry-regenerate'),'Material study unavailable'),row('Tools','Reload catalog',marker('foundry-reload'),'Library mode unavailable')
];
const placeables=[
 row('File','Export selection JSON',marker('placeables-export'),'No draft decisions'),row('Edit','Clear draft',marker('placeables-reset'),'No draft decisions'),row('Edit','Shortlist',marker('placeables-shortlist'),'Select an asset with known source'),row('Edit','Exclude',marker('placeables-exclude'),'Select an asset not already excluded'),row('Edit','Clear decision',marker('placeables-clear'),'No selected decision'),
 row('View','Previous page',marker('placeables-prev'),'Already at first page'),row('View','Next page',marker('placeables-next'),'Already at final page')
];
const LIST={landscaper:native,atlas,worldview:gis,architect,'texture-foundry':foundry,placeables};
// Companion-only shell command targets the existing real floating-panel
// toggle; label follows its current actual state, not a second mode.
const companionDock={...row('View','Float view','#suiteViewDockToggle','Companion view not ready'),id:'suite.view.dock.toggle',scope:'host',labelFromControl:true};
function inspectControl(root,selector,command={}){
 if(!root)return null;
 const nodes=root.querySelectorAll(selector);
 if(nodes.length!==1)return null;
 const el=nodes[0],kind=command.kind;
 const retained=kind==='retained-native-link'&&selector==='#openInLandscaper'&&el.tagName==='A'&&el.target==='_self';
 const correct=kind==='checkbox'?el.tagName==='INPUT'&&el.type==='checkbox':kind==='option'?el.tagName==='SELECT'&&!el.multiple:kind==='retained-native-link'?retained:el.tagName==='BUTTON';
 if(retained){try{const url=new URL(el.href),base=new URL(el.ownerDocument.baseURI);if(url.origin!==base.origin||!['http:','https:'].includes(url.protocol)||url.username||url.password||url.searchParams.get('returnSuite')!=='worldview')return null;}catch{return null;}}
 if(!correct||!el.isConnected||el.hidden||el.closest('[inert]'))return null;
 // A closed menu-list, or the explicitly allowlisted GIS Layers pane, is presentation only.
 // Never allow arbitrary hidden ancestors, controls or inactive modes.
 for(let p=el.parentElement;p&&p!==root;p=p.parentElement)
  if(p.hidden&&!p.classList.contains('menu-list')&&!(command.layer&&p.id==='gisLayersPane')&&!(command.issues&&p.getAttribute('aria-label')==='Regional geometry issues'))return null;
 if(kind==='option'&&[...el.options].filter(o=>o.value===command.value).length!==1)return null;
 return el;
}
export function findControl(root,selector,command={}){
 const el=inspectControl(root,selector,command);
 if(!el||el.disabled||el.matches(':disabled')||el.getAttribute('aria-disabled')==='true')return null;
 if(command.kind==='option'&&[...el.options].find(o=>o.value===command.value).matches(':disabled'))return null;
 return el;
}
function controlChecked(el,c){
 if(!el)return null;
 if(c.kind==='checkbox')return el.checked;
 if(c.kind==='option')return el.value===c.value;
 return el.hasAttribute('aria-pressed')?el.getAttribute('aria-pressed')==='true':null;
}
function invokeControl(el,c){
 if(c.kind!=='option'){el.click();return;}
 if(el.value===c.value)return;
 el.value=c.value;
 // Dispatch in the control's own realm, exactly like a committed selection.
 el.dispatchEvent(new el.ownerDocument.defaultView.Event('input',{bubbles:true}));
 el.dispatchEvent(new el.ownerDocument.defaultView.Event('change',{bubbles:true}));
}
export function activeRoot(id,content){
 if(id==='landscaper')return document;
 if(id!=='worldview')return content;
 const frames=[...content.querySelectorAll('iframe.finux-suite-frame[srcdoc]')].filter(f=>
  f.isConnected&&!f.closest('[hidden],[inert]')&&f.getClientRects().length&&f.ownerDocument.defaultView.getComputedStyle(f).visibility==='visible');

 if(frames.length!==1)return null;
 try{return frames[0].contentDocument}catch{return null}
}
// Stable opaque command keys, shared real controls and capability checks.
// The left palette can later consume the same IDs; presentation order is separate.
export const commandId=(tool,c)=>c.id??[tool,c.selector,c.kind??'button',c.value??''].join(':');
export function mountMenuSurface(host,{module,root,keyLabel=null,hostRoot=null}){
 const wrap=document.createElement('nav');wrap.className='suite-command-menu suite-chrome-keep';wrap.setAttribute('aria-label','Application menu');
 const buttons=[];
 for(const group of ROOTS){
  const menu=document.createElement('div'),button=document.createElement('button'),list=document.createElement('div');
  menu.className='menu';button.className='top-btn menu-btn';button.type='button';button.textContent=group;button.setAttribute('aria-haspopup','true');button.setAttribute('aria-expanded','false');list.className='menu-list';list.hidden=true;
  const refresh=()=>{
   list.replaceChildren();const id=module(),activeScope=root(),commands=[...(LIST[id]??[]),...(id&&id!=='landscaper'&&hostRoot?[companionDock]:[])].filter(x=>x.group===group&&(x.scope!=='host'||hostRoot));
   for(const c of commands){
    const scope=c.scope==='host'?(activeScope?hostRoot():null):activeScope;
    const control=inspectControl(scope,c.selector,c),original=findControl(scope,c.selector,c),item=document.createElement('button');item.type='button';item.className='menu-item';item.dataset.commandId=commandId(id,c);item.disabled=!original;
    const checked=controlChecked(control,c);
    if(checked!==null){
     item.setAttribute('aria-pressed',String(checked));
     const mark=document.createElement('span');mark.className='suite-command-check';mark.setAttribute('aria-hidden','true');mark.textContent=checked?'✓':'';item.append(mark);
    }
    const label=document.createElement('span');label.textContent=c.labelFromControl&&control?.textContent?control.textContent:c.label;item.append(label);
    if(c.key&&id==='landscaper'&&typeof keyLabel==='function'){const k=document.createElement('kbd');k.textContent=keyLabel(c.key);item.append(k);}
    if(c.shortcut){const k=document.createElement('kbd');k.textContent=c.shortcut;item.append(k);}
    if(!original){const note=document.createElement('small');note.className='suite-command-reason';note.textContent=c.reason;item.append(note);item.title=c.reason;}
    item.addEventListener('click',()=>{
     // Fresh identity and exact same connected owner control; stale dropdown cannot act on newly opened view.
     if(module()!==id||root()!==activeScope||(c.scope==='host'&&hostRoot()!==scope)||findControl(scope,c.selector,c)!==original||!original)return;
     invokeControl(original,c); // Existing control owns state and effects; never invoke from an inactive frame.
    });
    list.append(item);
   }
   if(!commands.length){const note=document.createElement('p');note.className='menu-note';note.textContent='No commands available in this view.';list.append(note);}
  };
  button.addEventListener('focus',refresh);button.addEventListener('pointerdown',refresh);button.addEventListener('click',refresh);button.addEventListener('keydown',e=>{if(e.key==='ArrowDown'||e.key==='Enter'||e.key===' ')refresh();});
  menu.append(button,list);wrap.append(menu);buttons.push(button);
 }
 // A modal shell's Escape default cancels the whole dialog. When a menu
 // is open, close only that menu and return focus to its own root. Capture
 // before the shared list handler so the dialog never consumes this Escape.
 wrap.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  const open=buttons.find(b=>b.getAttribute('aria-expanded')==='true');
  if(!open)return;
  e.preventDefault();e.stopPropagation();open.click();open.focus();
 },true);
 wrap.addEventListener('keydown',e=>{
  if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
  const active=e.target.closest('.menu');const at=buttons.findIndex(b=>b.parentElement===active);if(at<0)return;
  e.preventDefault();e.stopPropagation();const next=buttons[(at+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length];
  const wasOpen=buttons[at].getAttribute('aria-expanded')==='true';next.focus();if(wasOpen)next.click();
 });
 // DOM order is keyboard order as well as visual order: application menu
 // precedes module controls and remains outside the collapsible left rail.
 host.prepend(wrap);initMenus(wrap);return wrap;
}
function loadMenuStyle(){
 const href=new URL('../css/suite-command-menu.css',import.meta.url).href;
 if([...document.querySelectorAll('link[rel="stylesheet"]')].some(l=>l.href===href))return;
 const link=document.createElement('link');link.rel='stylesheet';link.href=href;document.head.append(link);
}
export function mountStandaloneGISMenu(host){
 if(!host||window!==window.top)return null;
 loadMenuStyle();
 return mountMenuSurface(host,{module:()=> 'worldview',root:()=>document});
}
export function mountSuiteCommandMenus({nativeHost,companionHost,content,active,keyLabel}){
 if(!nativeHost||!companionHost)return null;
 loadMenuStyle();
 const nativeMenu=mountMenuSurface(nativeHost,{module:()=>active()==='landscaper'?'landscaper':null,root:()=>activeRoot(active(),content),keyLabel});
 const companionMenu=mountMenuSurface(companionHost,{module:active,root:()=>activeRoot(active(),content),hostRoot:()=>document});
 return {nativeMenu,companionMenu};
}
