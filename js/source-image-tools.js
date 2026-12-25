// SPDX-License-Identifier: MIT
import {foundryPane} from './foundry-pane.js';
import {identityImageTransform,validateImageTransform,sourceViewBasis,viewToSource,sourceToView} from './source-image-transform.js';
const e=(name,label='')=>{const n=document.createElement(name);n.textContent=label;return n;};
const button=(label)=>{const b=e('button',label);b.type='button';return b;};
function field(label,value,min,max,step=1){
 const labelEl=e('label',label),n=e('input');n.type='number';n.value=value;n.min=min;n.max=max;n.step=step;n.setAttribute('aria-label',label);labelEl.append(n);return {labelEl,n};
}
const shaEq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const nextFrame=()=>new Promise(r=>requestAnimationFrame(r));
const blob=canvas=>new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not create local image preview')),'image/png'));
export function mountSourceImageTools({signal,getSource,onApply}){
 const body=e('div');body.className='foundry-source-tools';
 const pane=foundryPane('Source image tools',body,'mosaic-source-tools',true);
 const explanation=e('p','Edits are staged on the original image. Drag crop handles; the main preview zoom is separate. Apply rebuilds once.');
 const stage=e('div');stage.className='foundry-source-crop-stage';const status=e('output','');status.setAttribute('aria-live','polite');
 const coords=e('div');coords.className='foundry-source-coordinates';
 const fields={};for(const [key,label,min,max] of [['x','Crop X (px)',-65536,65536],['y','Crop Y (px)',-65536,65536],['width','Crop width (px)',1,8192],['height','Crop height (px)',1,8192]]){
  const f=field(label,0,min,max);fields[key]=f.n;coords.append(f.labelEl);
 }
 const lock=e('input');lock.type='checkbox';lock.setAttribute('aria-label','Lock crop aspect ratio');const lockLabel=e('label','Lock crop aspect ratio');lockLabel.append(lock);
 const controls=e('div');controls.className='foundry-source-actions';
 const left=button('↶ 90°'),right=button('↷ 90°'),flipH=button('Flip H'),flipV=button('Flip V'),fit=button('Fit crop to image');left.setAttribute('aria-label','Rotate source left 90 degrees');right.setAttribute('aria-label','Rotate source right 90 degrees');flipH.title='Flip source horizontally';flipV.title='Flip source vertically';
 controls.append(left,right,flipH,flipV,fit);
 const angle=field('Rotate by (°)',0,-360,360,.1),scale=field('Scale by (%)',125,25,400,.5),rotate=button('Rotate'),scaleIt=button('Scale');rotate.setAttribute('aria-label','Rotate source by angle');scaleIt.setAttribute('aria-label','Scale source by percentage');
 const transformActions=e('div');transformActions.className='foundry-source-transform-actions';transformActions.append(angle.labelEl,rotate,scale.labelEl,scaleIt);
 const actions=e('div');actions.className='foundry-source-actions foundry-source-footer';
 const reset=button('Reset'),undo=button('Undo'),cancel=button('Cancel'),apply=button('Apply source edit');reset.setAttribute('aria-label','Reset source');undo.setAttribute('aria-label','Undo previous source edit');actions.append(reset,undo,cancel,apply);
 body.append(explanation,stage,status,coords,lockLabel,controls,transformActions,actions);
 let cropper=null,selection=null,basis=null,original=null,initial=null,draft=null,previous=null,previewCache=null,objectURL=null,token=0,setting=false,scheduled=false,valid=false,resizeObserver=null;
 const dataControls=[...Object.values(fields),lock,left,right,flipH,flipV,fit,angle.n,scale.n,rotate,scaleIt,reset,undo,apply];
 function ready(ok){valid=ok;for(const c of dataControls)c.disabled=!ok;cancel.disabled=false;undo.disabled=!ok||!previous;apply.disabled=!ok;}
 function close(){
  token++;resizeObserver?.disconnect();resizeObserver=null;cropper=null;selection=null;basis=null;draft=null;initial=null;original=null;previous=null;scheduled=false;setting=false;
  stage.replaceChildren();if(objectURL){URL.revokeObjectURL(objectURL);objectURL=null;}
  pane.pane.hidden=true;ready(false);
 }
 function showValues(r){
  for(const [k,v] of Object.entries(r.crop))fields[k].value=String(Math.round(v*1000)/1000);
  const changed=!shaEq(initial,r);status.textContent=changed?'Staged · '+Math.round(r.crop.width)+' × '+Math.round(r.crop.height)+' source px':'No source changes · '+Math.round(r.crop.width)+' × '+Math.round(r.crop.height)+' source px';
  apply.disabled=false;
 }
 function readView(){
  if(!cropper||!selection||!basis)return null;
  return viewToSource(cropper.$getTransform(),{x:selection.x,y:selection.y,width:selection.width,height:selection.height},basis);
 }
 function readChanged(){
  if(setting||scheduled||!cropper)return;scheduled=true;
  queueMicrotask(()=>{scheduled=false;if(setting||!cropper)return;try{draft=readView();valid=true;showValues(draft);}catch(err){valid=false;apply.disabled=true;status.textContent=err.message;}});
 }
 function install(r){
  if(!cropper||!basis)return;
  const next=validateImageTransform(r,basis.w,basis.h),v=sourceToView(next,basis);
  setting=true;
  try{cropper.$setTransform(v.matrix);selection.$change(v.crop.x,v.crop.y,v.crop.width,v.crop.height);draft=readView();valid=true;showValues(draft);}
  finally{setting=false}
 }
 function act(fn){
  if(!cropper||!valid)return;try{fn();readChanged()}catch(err){status.textContent=err.message}
 }
 left.onclick=()=>act(()=>cropper.$rotate('-90deg'));right.onclick=()=>act(()=>cropper.$rotate('90deg'));
 rotate.onclick=()=>act(()=>{const v=angle.n.valueAsNumber;if(!Number.isFinite(v)||v<-360||v>360)throw Error('Enter an angle between -360 and 360 degrees');cropper.$rotate(v+'deg')});
 scaleIt.onclick=()=>act(()=>{const v=scale.n.valueAsNumber;if(!Number.isFinite(v)||v<25||v>400)throw Error('Enter a scale between 25 and 400 percent');cropper.$scale(v/100)});
 flipH.onclick=()=>act(()=>cropper.$scale(-1,1));flipV.onclick=()=>act(()=>cropper.$scale(1,-1));
 fit.onclick=()=>{
  if(!draft)return;try{const [a,b,c,d,x,y]=draft.matrix,w=basis.w,h=basis.h;
   const p=[[0,0],[w,0],[0,h],[w,h]].map(([u,v])=>[a*u+c*v+x,b*u+d*v+y]);
   const xs=p.map(q=>q[0]),ys=p.map(q=>q[1]);const minX=Math.min(...xs),minY=Math.min(...ys),r={...draft,crop:{x:minX,y:minY,width:Math.max(...xs)-minX,height:Math.max(...ys)-minY}};install(r);
  }catch(err){status.textContent=err.message}
 };
 let aspect=1;
 lock.onchange=()=>{if(!selection||!draft)return;aspect=draft.crop.width/draft.crop.height;selection.aspectRatio=lock.checked?aspect:NaN};
 for(const [key,n] of Object.entries(fields))n.addEventListener('change',()=>{
  if(!draft)return;
  try{const c={...draft.crop,[key]:n.valueAsNumber};
   if(lock.checked&&key==='width')c.height=c.width/aspect;if(lock.checked&&key==='height')c.width=c.height*aspect;
   install({...draft,crop:c});
  }catch(err){valid=false;apply.disabled=true;status.textContent=err.message;}
 });
 reset.onclick=()=>{lock.checked=false;if(selection)selection.aspectRatio=NaN;if(original)install(identityImageTransform(original.width,original.height));};
 undo.onclick=()=>{if(previous){lock.checked=false;if(selection)selection.aspectRatio=NaN;install(previous)}};
 cancel.onclick=close;
 apply.onclick=()=>{if(!valid||!draft)return;try{const next=validateImageTransform(draft,original.width,original.height);const current=getSource();if(current?.master!==original)throw Error('Source changed while editing');close();onApply(next)}catch(err){status.textContent=err.message}};
 async function open(){
  if(!pane.pane.hidden){pane.open();cancel.focus();return;}
  const s=getSource();if(!s?.master)return;
  const id=++token;original=s.master;initial=s.recipe??identityImageTransform(original.width,original.height);previous=s.previous??null;draft=initial;lock.checked=false;
  pane.pane.hidden=false;pane.open();ready(false);status.textContent='Loading local source tools…';
  try{
   // The library is only fetched when the user opens this pane.
   await import('../vendor/cropper-2.3.1/cropper.esm.min.js');
   if(id!==token||signal.aborted)return;
   if(previewCache?.master!==original){
    const ratio=Math.min(1,768/Math.max(original.width,original.height)),cv=e('canvas');cv.width=Math.max(1,Math.round(original.width*ratio));cv.height=Math.max(1,Math.round(original.height*ratio));cv.getContext('2d').drawImage(original,0,0,cv.width,cv.height);
    const png=await blob(cv);if(id!==token||signal.aborted)return;
    previewCache={master:original,png,w:cv.width,h:cv.height};
   }
   const cc=e('cropper-canvas');cc.setAttribute('background','');cc.setAttribute('aria-label','Source crop gesture view');
   const ci=e('cropper-image');ci.setAttribute('rotatable','');ci.setAttribute('scalable','');ci.setAttribute('translatable','');ci.setAttribute('alt','Original image crop preview');
   objectURL=URL.createObjectURL(previewCache.png);ci.setAttribute('src',objectURL);
   const shade=e('cropper-shade');shade.hidden=true;const selectHandle=e('cropper-handle');selectHandle.action='select';selectHandle.setAttribute('plain','');
   const sel=e('cropper-selection');sel.setAttribute('movable','');sel.setAttribute('resizable','');sel.setAttribute('precise','');sel.setAttribute('initial-coverage','0.75');
   const grid=e('cropper-grid');grid.setAttribute('bordered','');grid.setAttribute('covered','');sel.append(grid);
   for(const name of ['move','n-resize','e-resize','s-resize','w-resize','ne-resize','nw-resize','se-resize','sw-resize']){const h=e('cropper-handle');h.setAttribute('action',name);sel.append(h);}
   cc.append(ci,shade,selectHandle,sel);stage.replaceChildren(cc);
   // Wheel scrolling here must not silently change source scale. Explicit Scale controls do.
   cc.addEventListener('wheel',ev=>ev.stopImmediatePropagation(),{capture:true});
   await ci.$ready();await nextFrame();await nextFrame();
   if(id!==token||signal.aborted)return;
   cropper=ci;selection=sel;
   basis=sourceViewBasis(original.width,original.height,previewCache.w,previewCache.h,cc.clientWidth,cc.clientHeight);
   sel.addEventListener('change',readChanged);ci.addEventListener('transform',readChanged);
   install(initial);ready(true);cancel.focus();
   resizeObserver=new ResizeObserver(()=>{
    if(id!==token||!draft||!cropper||!cc.clientWidth||!cc.clientHeight)return;
    const next=sourceViewBasis(original.width,original.height,previewCache.w,previewCache.h,cc.clientWidth,cc.clientHeight);
    if(Math.abs(next.scale-basis.scale)<1e-8&&Math.abs(next.offsetX-basis.offsetX)<1e-8&&Math.abs(next.offsetY-basis.offsetY)<1e-8)return;
    const r=draft;basis=next;try{install(r)}catch(err){status.textContent=err.message;}
   });resizeObserver.observe(cc);
  }catch(err){if(id===token){ready(false);status.textContent='Source tools unavailable: '+err.message}}
 }
 signal.addEventListener('abort',()=>{close();previewCache=null;},{once:true});
 return {pane:pane.pane,open,close,dirty:()=>!pane.pane.hidden&&!!draft&&!shaEq(initial,draft),invalidate(){close();previewCache=null}};
}
