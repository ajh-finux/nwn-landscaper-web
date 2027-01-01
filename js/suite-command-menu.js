// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// Shared command presentation. Existing controls remain command authority.
// No external invocation, selector supplied by data, duplicated history, or hidden frame action.
import {initMenus} from './menus.js';
export const ROOTS=['File','Edit','View','Tools','Help'];
const row=(group,label,selector,reason,key)=>({group,label,selector,reason,key});
const toggle=(label,selector,reason)=>({...row('View',label,selector,reason),kind:'checkbox'});
const marker=id=>'[data-suite-menu-control="'+id+'"]';
const native=[
 row('File','New area','#btnNew','New area is unavailable here','new'),row('File','Open…','#btnOpen','Area chooser unavailable','open'),row('File','Save version','#btnVersion','Team history unavailable'),row('File','Export to NWN','#btnExport','Requires an editable area and engine'),
 row('Edit','Undo','#btnUndo','No undo operation available','undo'),row('Edit','Redo','#btnRedo','No redo operation available','redo'),row('Edit','History…','#btnHistory','Area history unavailable'),
 row('View','Walkable','#btnWalk','No area available','walk'),row('View','Markers','#btnMarkers','No area available','markers'),toggle('Grid','#showNativeGrid','Grid unavailable'),row('View','Grid appearance…','#btnNativeGridAppearance','Grid appearance unavailable'),
 row('Tools','Check paths','#btnCheck','Requires current area and engine'),row('Tools','Area settings','#btnSettings','Requires editable area'),
 row('Help','Keyboard shortcuts','#btnKeys','Shortcut dialog unavailable'),row('Help','Appearance','#btnAppearance','Appearance dialog unavailable')
];
const atlas=[
 row('View','Fit all',marker('atlas-fit-all'),'Atlas not ready'),row('View','Fit width',marker('atlas-fit-width'),'Atlas not ready'),row('View','Fit height',marker('atlas-fit-height'),'Atlas not ready'),
 row('View','Zoom in',marker('atlas-zoom-in'),'Atlas not ready'),row('View','Zoom out',marker('atlas-zoom-out'),'Atlas not ready')
];
const architect=[row('Tools','Inspect in Library',marker('architect-library'),'Choose a registered synthetic component')];
const placeables=[row('Edit','Clear search and tags',marker('library-clear'),'Library not ready'),row('Tools','Show in Architect',marker('library-architect'),'Choose a registered synthetic component')];
const foundry=[row('Tools','Regenerate material',marker('foundry-regenerate'),'Material study unavailable')];
// GIS is a read-only region inspection in this upstream-compatible slice. No fabricated editing commands.
const LIST={landscaper:native,atlas,worldview:[],architect,'texture-foundry':foundry,placeables};
function inspectControl(root,selector,command={}){
 if(!root)return null;
 const nodes=root.querySelectorAll(selector);
 if(nodes.length!==1)return null;
 const el=nodes[0],kind=command.kind;
 const correct=kind==='checkbox'?el.tagName==='INPUT'&&el.type==='checkbox':el.tagName==='BUTTON';
 if(!correct||!el.isConnected||el.hidden||el.closest('[inert]'))return null;
 for(let p=el.parentElement;p&&p!==root;p=p.parentElement)
  if(p.hidden&&!p.classList.contains('menu-list'))return null;
 return el;
}
export function findControl(root,selector,command={}){
 const el=inspectControl(root,selector,command);
 if(!el||el.disabled||el.matches(':disabled')||el.getAttribute('aria-disabled')==='true')return null;
 return el;
}
function controlChecked(el,c){
 if(!el)return null;
 if(c.kind==='checkbox')return el.checked;
 return el.hasAttribute('aria-pressed')?el.getAttribute('aria-pressed')==='true':null;
}
// Stable opaque command keys, shared real controls and capability checks.
// The left palette can later consume the same IDs; presentation order is separate.
export const commandId=(tool,c)=>c.id??[tool,c.selector,c.kind??'button',c.value??''].join(':');
export function mountMenuSurface(host,{module,root,keyLabel=null}){
 const wrap=document.createElement('nav');wrap.className='suite-command-menu suite-chrome-keep';wrap.setAttribute('aria-label','Application menu');
 const buttons=[];
 for(const group of ROOTS){
  const menu=document.createElement('div'),button=document.createElement('button'),list=document.createElement('div');
  menu.className='menu';button.className='top-btn menu-btn';button.type='button';button.textContent=group;button.setAttribute('aria-haspopup','true');button.setAttribute('aria-expanded','false');list.className='menu-list';list.hidden=true;
  const refresh=()=>{
   list.replaceChildren();const id=module(),scope=root(),commands=(LIST[id]??[]).filter(x=>x.group===group);
   for(const c of commands){
    const control=inspectControl(scope,c.selector,c),original=findControl(scope,c.selector,c),item=document.createElement('button');item.type='button';item.className='menu-item';item.dataset.commandId=commandId(id,c);item.disabled=!original;
    const checked=controlChecked(control,c);
    if(checked!==null){
     item.setAttribute('aria-pressed',String(checked));
     const mark=document.createElement('span');mark.className='suite-command-check';mark.setAttribute('aria-hidden','true');mark.textContent=checked?'✓':'';item.append(mark);
    }
    const label=document.createElement('span');label.textContent=c.label;item.append(label);
    if(c.key&&id==='landscaper'&&typeof keyLabel==='function'){const k=document.createElement('kbd');k.textContent=keyLabel(c.key);item.append(k);}
    if(c.shortcut){const k=document.createElement('kbd');k.textContent=c.shortcut;item.append(k);}
    if(!original){const note=document.createElement('small');note.className='suite-command-reason';note.textContent=c.reason;item.append(note);item.title=c.reason;}
    item.addEventListener('click',()=>{
     // Fresh identity and exact same connected owner control; stale dropdown cannot act on newly opened view.
     if(module()!==id||root()!==scope||findControl(scope,c.selector,c)!==original||!original)return;
     original.click(); // Existing control owns state and effects; never invoke from an inactive frame.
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
// The modal owns its current mounted view; native commands are unavailable while it is open.
export function mountSuiteCommandMenus({nativeHost,companionHost,content,active,dialog,keyLabel}){
 const nativeMenu=mountMenuSurface(nativeHost,{module:()=>!dialog.open?'landscaper':null,root:()=>!dialog.open?nativeHost:null,keyLabel});
 const companionMenu=mountMenuSurface(companionHost,{module:()=>dialog.open?active():null,root:()=>dialog.open?content.firstElementChild:null});
 return {nativeMenu,companionMenu};
}
