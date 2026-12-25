// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { wallComponents, orientPort, assemblyRegistry, registerWallComponents } from "./assembly-components.js";
const registry=assemblyRegistry();registerWallComponents(registry);
const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg',GRID=40;
const defs=Object.fromEntries(wallComponents.map(record=>[record.metadata.label,[record.metadata.symbol,registry.inspect(record).ports.map(p=>p.id)]]));
const dirs={N:[0,-1],E:[1,0],S:[0,1],W:[-1,0]};
const center=[400,120];let selected='Gate',mode='assemble',rot=0,preview=false,hover=null,cursor=center,start=null,history=[],pieces=[],spans=[];
function sample(){
 pieces=[];
 spans=[
 [120,120,360,120,'new'],[440,120,480,120,'new'],[480,120,480,80,'new'],[480,80,640,80,'new'],[640,80,640,320,'new'],[640,320,720,320,'new'],[720,320,720,440,'new'],[720,440,360,440,'new'],[360,440,360,480,'old'],[360,480,120,480,'old'],[120,480,120,120,'old']
 ].map(([x,y,X,Y,tag])=>({a:[x,y],b:[X,Y],tag}));cursor=center;start=null;preview=false;selected='Gate';mode='assemble';rot=0;history=[];hover=null;tip('Try the gap at the top: Gate is selected. Click between the two amber endpoints, then Build preview.');render();
}
function snapshot(){history.push(JSON.stringify([pieces,spans]));}
const rotateDir=orientPort;
function ports(item){
 const record=item.classId ? item : wallComponents.find(r=>r.metadata.label===item.kind);
 const caps=registry.inspect(record);
 return (caps?.ports??[]).map(port=>{
  const [x,y]=dirs[rotateDir(port.id,item.rot)];
  return [item.x+x*GRID,item.y+y*GRID];
 });
}
function key(point){return point.join(',')}
function node(x,y,r,fill,stroke,extra={}){return svg('circle',{cx:x,cy:y,r,fill,stroke,'stroke-width':1.8,...extra})}
function svg(tag,attrs){const e=document.createElementNS(NS,tag);for(const k of Object.keys(attrs))e.setAttribute(k,attrs[k]);return e}
function line(group,p,q,col,width,dash='',extra={}){const el=svg('line',{x1:p[0],y1:p[1],x2:q[0],y2:q[1],stroke:col,'stroke-width':width,'stroke-dasharray':dash,...extra});group.append(el);return el}
function laid(group,a,b,tag,ghost=false){
 if(ghost){line(group,a,b,'#77e0d5',7,'5 5');return}
 if(preview){line(group,a,b,'#10191c',24,'',{'stroke-linecap':'square'});line(group,a,b,tag==='old'?'url(#oldstone)':'url(#stone)',18,'',{'stroke-linecap':'square'});}
 else{line(group,a,b,tag==='old'?'#bc9e78':'#93a9ae',12);line(group,a,b,'#77e0d5',1.8,'4 4');}
}
function part(group,q,ghost=false){const o=[q.x,q.y],ends=ports(q);
 if(q.kind==='Gate'){
  const A=ends[0],B=ends[1],dx=(B[0]-A[0])/80,dy=(B[1]-A[1])/80,C=[-dy,dx];
  const f=(long,lat)=>[q.x+long*dx+lat*C[0],q.y+long*dy+lat*C[1]];
  laid(group,A,f(-25,0),q.tag,ghost);laid(group,f(25,0),B,q.tag,ghost);
  line(group,f(-25,0),f(25,0),'#fdc786',1.7,'4 4');
  for(const s of [-1,1]){line(group,f(s*25,-10),f(s*25,10),'#fdc786',3);line(group,f(s*25,0),f(s*5,17),'#fdc786',2);}
 } else {
  for(const p of ends)laid(group,o,p,q.tag,ghost);
  if(q.kind==='End'){const [x,y]=dirs[rotateDir('W',q.rot)];line(group,[q.x-8*y,q.y+8*x],[q.x+8*y,q.y-8*x],'#fdc786',3);}
 }
 if(!preview||ghost)group.append(node(...o,4,'#152a29','#77e0d5'));
}
function counts(){const ns=new Map();function add(p){ns.set(key(p),(ns.get(key(p))||0)+1)}for(const s of spans){add(s.a);add(s.b)}for(const q of pieces)for(const p of ports(q))add(p);return ns}
function tip(s){$('tip').textContent=s}
function render(){const g=$('layout'),h=$('ghost');g.replaceChildren();h.replaceChildren();
 for(const s of spans)laid(g,s.a,s.b,s.tag);
 for(const q of pieces)part(g,q);
 const c=counts();let joined=0,open=0;
 for(const [k,n] of c){const xy=k.split(',').map(Number);if(n>1)joined++;else open++;if(!preview)g.append(node(...xy,n>1?3.3:6,n>1?'#77e0d5':'#29362e',n>1?'#77e0d5':'#fdc786'));}
 if(hover&&!preview){if(mode==='assemble'){part(h,{x:hover[0],y:hover[1],kind:selected,rot,tag:$('condition').value},true);for(const p of ports({x:hover[0],y:hover[1],kind:selected,rot}))if(c.has(key(p)))h.append(node(...p,10,'none','#77e0d5'))}else{if(start)laid(h,start,hover,'new',true);h.append(node(...hover,5,'#152a29','#77e0d5'));}}
 $('status').innerHTML='<strong>'+(preview?'Masonry preview':'Editable plan')+'</strong><br>'+joined+' connected ports<br>'+open+' open ports';
 $('undo').disabled=!history.length;$('build').textContent=preview?'Back to layout':'Build preview';
 $('build').setAttribute('aria-pressed',preview);$('assemble').setAttribute('aria-pressed',mode==='assemble'&&!preview);$('draw').setAttribute('aria-pressed',mode==='draw'&&!preview);
 $('rotate').disabled=preview||mode==='draw';
 for(const e of $('palette').children)e.setAttribute('aria-pressed',e.dataset.kind===selected&&mode==='assemble'&&!preview);
}
function point(ev){const box=$('canvas').getBoundingClientRect();const snap=(v,min,max)=>Math.min(max,Math.max(min,Math.round(v/GRID)*GRID));return [snap((ev.clientX-box.left)*840/box.width,40,800),snap((ev.clientY-box.top)*540/box.height,40,480)];}
function place(p){if(preview)return;cursor=p;hover=p;
 if(mode==='draw'){if(!start){start=p;tip('Now click the end of the drawn span.');render();return}if(key(p)===key(start)){tip('Choose a different endpoint.');return;}snapshot();spans.push({a:start,b:p,tag:$('condition').value});start=null;tip('Drawn span added to the same plan as the dropped components.');render();return;}
 if(pieces.some(q=>q.x===p[0]&&q.y===p[1])){tip('A component already occupies that point. Undo to replace it.');return;}
 const definition=wallComponents.find(r=>r.metadata.label===selected);const q={...structuredClone(definition),id:crypto.randomUUID(),x:p[0],y:p[1],kind:selected,rot,tag:$('condition').value};const joins=ports(q).filter(a=>counts().has(key(a))).length;snapshot();pieces.push(q);tip(selected+' placed. '+(joins?joins+' port'+(joins===1?' snapped.':'s snapped.'):'No ports snapped; the piece remains editable.'));render();
}
function pick(k){selected=k;mode='assemble';preview=false;start=null;tip(k+' selected. Click the plan to place it. Rotate before dropping if needed.');render()}
for(const [name,value] of Object.entries(defs)){const b=document.createElement('button');b.dataset.kind=name;b.type='button';b.draggable=true;b.innerHTML='<b>'+value[0]+'</b> '+name;b.onclick=()=>pick(name);b.ondragstart=e=>{pick(name);e.dataTransfer.setData('text/plain','wall-piece')};$('palette').append(b)}
$('reset').onclick=sample;$('assemble').onclick=()=>pick(selected);
$('draw').onclick=()=>{mode='draw';preview=false;start=null;tip('Click two points to draw a span into this layout.');render()};
function turn(){if(preview||mode!=='assemble')return;rot=(rot+1)%4;tip(selected+' rotated to '+rot*90+'°.');render()}
$('rotate').onclick=turn;
$('undo').onclick=()=>{if(!history.length)return;[pieces,spans]=JSON.parse(history.pop());preview=false;start=null;tip('Last placement undone.');render()};
$('build').onclick=()=>{preview=!preview;start=null;tip(preview?'Preview generated from the editable plan. Choose Back to layout to keep editing.':'Back to the editable layout.');render()};
$('canvas').onpointermove=e=>{const q=point(e);if(hover&&key(hover)===key(q))return;hover=q;render()};
$('canvas').onpointerleave=()=>{hover=null;render()};
$('canvas').onclick=e=>place(point(e));
$('canvas').ondragover=e=>{e.preventDefault();hover=point(e);render()};
$('canvas').ondrop=e=>{e.preventDefault();if(e.dataTransfer.getData('text/plain')==='wall-piece')place(point(e))};
$('canvas').onkeydown=e=>{const k=e.key.toLowerCase();if(k==='enter'||k===' '){e.preventDefault();place(cursor)}else if(k==='r'){turn()}else if(k==='escape'){start=null;hover=null;tip('Placement cleared.');render()}else if(k.startsWith('arrow')){e.preventDefault();const d={arrowup:[0,-1],arrowright:[1,0],arrowdown:[0,1],arrowleft:[-1,0]}[k];cursor=[Math.max(40,Math.min(800,cursor[0]+40*d[0])),Math.max(40,Math.min(480,cursor[1]+40*d[1]))];hover=cursor;render()}};
$('condition').onchange=render;sample();
