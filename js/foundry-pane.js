// SPDX-License-Identifier: MIT
// Reuse the suite pane and dock controllers, not independent Foundry gestures.
import {bindChromeCollapse} from './suite-chrome.js';
import {mountDockZones} from './dock-zones.js';
const el=(tag,cls)=>{const n=document.createElement(tag);if(cls)n.className=cls;return n};
export function foundryPane(title,content,id,hidden=false){
 const p=el('section','texture-foundry-panel'),header=el('div','pane-heading'),h=el('h3');h.textContent=title;p.id='foundry-'+id;p.hidden=hidden;p.setAttribute('aria-label',title);header.append(h);p.append(header,content);
 const shade=bindChromeCollapse(p,{keep:[header],label:title,key:'finux.foundry.shade.'+id});header.append(shade.button);return {pane:p,open:()=>shade.set(false)};
}
export function foundryDock(root,view,panes,key,signal){
 root.classList.add('foundry-dock');const names=['Upper Left','Lower Left','Upper Right','Lower Right'];
 const columns=[el('div','foundry-dock-column'),el('div','foundry-dock-column')];
 const zones=names.map((n,i)=>{const z=el('div','foundry-dock-zone');z.id='foundry-'+key+'-'+i;columns[i>>1].append(z);return z});
 root.replaceChildren(columns[0],view,columns[1]);for(const [pane,index] of panes)zones[index].append(pane);
 mountDockZones(root,zones,names,'finux.foundry.dock.'+key,signal,root,{headerDrag:true});
}
export function pendingFoundry(onApply,id){
 const body=el('div','foundry-pending-body'),list=el('div'),apply=el('button');apply.type='button';apply.textContent='Apply';apply.onclick=onApply;body.append(list,apply);
 const dock=foundryPane('Pending changes',body,id,true);
 return {pane:dock.pane,show(changes){list.textContent=changes.join(' · ');dock.pane.hidden=false;dock.open()},hide(){dock.pane.hidden=true}};
}
