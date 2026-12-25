// SPDX-License-Identifier: MIT
// Local-only indexed material palette + physical tesserae. Source image is
// never painted across a tessera, and export is flat colour, not lighting.
import { MOSAIC_VERSION,MOSAIC_DEFAULT,mosaicSettings,tesseraPlan,refineTesserae } from './mosaic-tesserae.js';
import { DRAFT_PALETTES,sourcePalette,classifyPixels,cellDominant,parsePalette,toHex } from './mosaic-palette.js';
import {previewBudget,yieldPreviewTask} from './preview-scheduler.js';
import {foundryPane,foundryDock,pendingFoundry} from './foundry-pane.js';
import { watchDraftExit } from './draft-exit.js';
import { mountDerivativeSave } from './texture-derivative-drafts.js';
import { mountSourceImageTools } from './source-image-tools.js';
import { identityImageTransform,isIdentityImageTransform,imageTransformPixels } from './source-image-transform.js';
const e=(tag,txt='')=>{const n=document.createElement(tag);n.textContent=txt;return n};
const btn=title=>{const b=e('button',title);b.type='button';return b};
const field=(label,input)=>{const l=e('label',label);input.setAttribute('aria-label',label);l.append(input);return l};
const select=values=>{const s=e('select');for(const [v,t] of values)s.append(new Option(t,v));return s};
const input=(type,value,attrs={})=>{const i=e('input');i.type=type;Object.assign(i,attrs);i.value=value;return i};
// One logarithmic range gives small physical pieces useful dragging space. Exact
// numeric inputs keep centimetres, and only valid ordered values reach the recipe.
function makePitchRange(){
 const lower=.4,upper=50,step=.05,logSpan=Math.log(upper/lower);
 const quantize=v=>Math.round(Math.max(lower,Math.min(upper,v))/step)*step;
 const precise=v=>Number(v.toFixed(2)),format=v=>String(precise(v));
 const fraction=v=>Math.log(v/lower)/logSpan;
 const fromFraction=f=>precise(quantize(lower*Math.exp(Math.max(0,Math.min(1,f))*logSpan)));
 const wrap=e('fieldset');wrap.className='mosaic-pitch-range';wrap.append(e('legend','Tessera pitch range (cm)'));
 const nums=e('div');nums.className='mosaic-pitch-values';
 const labels=['Min tessera pitch (cm)','Max tessera pitch (cm)'];
 const boxes=[input('number',MOSAIC_DEFAULT.minTesseraCm,{min:lower,max:upper,step}),input('number',MOSAIC_DEFAULT.tesseraCm,{min:lower,max:upper,step})];
 boxes.forEach((box,i)=>nums.append(field(labels[i],box)));
 const track=e('div');track.className='mosaic-pitch-track';
 const rail=e('div');rail.className='mosaic-pitch-rail';const selected=e('div');selected.className='mosaic-pitch-selected';rail.append(selected);track.append(rail);
 const handles=boxes.map((_,i)=>{const h=e('div');h.className='mosaic-pitch-handle';h.tabIndex=0;h.setAttribute('role','slider');h.setAttribute('aria-label',labels[i]+' slider');track.append(h);return h;});
 const scale=e('div','0.4 cm                 50 cm · logarithmic');scale.className='mosaic-pitch-scale';
 const note=e('output','');note.className='mosaic-pitch-note';note.setAttribute('aria-live','polite');wrap.append(nums,track,scale,note);
 const current=[MOSAIC_DEFAULT.minTesseraCm,MOSAIC_DEFAULT.tesseraCm];
 const limits=i=>i===0?[lower,current[1]]:[current[0],upper];
 function sync(){
   boxes.forEach((box,i)=>{const [min,max]=limits(i);box.min=min;box.max=max;const h=handles[i];h.style.left=fraction(current[i])*100+'%';h.setAttribute('aria-valuemin',String(min));h.setAttribute('aria-valuemax',String(max));h.setAttribute('aria-valuenow',format(current[i]));h.setAttribute('aria-valuetext',format(current[i])+' cm');});
   selected.style.left=fraction(current[0])*100+'%';selected.style.width=(fraction(current[1])-fraction(current[0]))*100+'%';
 }
 let synthetic=false;
 function commit(i,value,notify=true){
   const [min,max]=limits(i),v=Number.isFinite(value)?precise(Math.max(min,Math.min(max,quantize(value)))):current[i],changed=current[i]!==v;
   current[i]=v;boxes[i].value=format(v);boxes[i].removeAttribute('aria-invalid');
   note.textContent=Number.isFinite(value)&&Math.abs(v-value)>.00001?'Limited to '+format(v)+' cm to keep the range ordered.':'';
   sync();
   if(changed&&notify){synthetic=true;boxes[i].dispatchEvent(new Event('input',{bubbles:true}));synthetic=false;}
 }
 boxes.forEach((box,i)=>{
   box.addEventListener('input',event=>{
     if(synthetic)return;
     const raw=box.valueAsNumber,[min,max]=limits(i);
     if(!Number.isFinite(raw)||raw<min||raw>max){box.setAttribute('aria-invalid','true');note.textContent='Enter '+format(min)+'–'+format(max)+' cm; the range will be kept ordered.';event.stopImmediatePropagation();return;}
     // Preserve normal typing; commit on blur/Enter. Exact valid step values
     // update both handles immediately and follow the existing dirty listener.
     const v=precise(quantize(raw));
     if(Math.abs(v-raw)>.00001){box.setAttribute('aria-invalid','true');event.stopImmediatePropagation();return;}
     current[i]=v;box.removeAttribute('aria-invalid');note.textContent='';sync();
   });
   const finish=()=>commit(i,box.valueAsNumber);
   box.addEventListener('change',finish);box.addEventListener('blur',finish);
   box.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();finish();box.blur();}});
 });
 let drag=null;
 function valueAt(event){const r=track.getBoundingClientRect();return fromFraction((event.clientX-r.left)/Math.max(1,r.width));}
 function bring(i){handles.forEach((h,j)=>h.style.zIndex=i===j?'3':'2');handles[i].focus();}
 track.addEventListener('pointerdown',event=>{
   if(event.button!==0)return;
   const v=valueAt(event),clicked=handles.indexOf(event.target);
   const i=current[0]===current[1]?(v<current[0]?0:v>current[1]?1:(clicked<0?0:clicked)):clicked>=0?clicked:Math.abs(fraction(v)-fraction(current[0]))<=Math.abs(fraction(v)-fraction(current[1]))?0:1;
   drag={i,id:event.pointerId};event.preventDefault();bring(i);track.setPointerCapture(event.pointerId);
   // A thumb press begins a drag, not a numeric jump due to pointer offset.
   if(clicked<0)commit(i,v);
 });
 track.addEventListener('pointermove',event=>{if(drag?.id===event.pointerId)commit(drag.i,valueAt(event));});
 for(const event of ['pointerup','pointercancel','lostpointercapture'])track.addEventListener(event,()=>{drag=null;});
 handles.forEach((h,i)=>h.addEventListener('keydown',event=>{
   const [min,max]=limits(i);const key=event.key,v=key==='Home'?min:key==='End'?max:key==='ArrowLeft'||key==='ArrowDown'?current[i]-step:key==='ArrowRight'||key==='ArrowUp'?current[i]+step:key==='PageDown'?current[i]-step*10:key==='PageUp'?current[i]+step*10:null;
   if(v===null)return;event.preventDefault();commit(i,v);
 }));
 sync();return {wrap,min:boxes[0],max:boxes[1]};
}
const sha=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
const download=(blob,name)=>{const u=URL.createObjectURL(blob),a=e('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),10000)};
export function makeTextureMosaic(signal){
 const root=e('section');root.className='texture-foundry-study texture-mosaic-study';
 const pane=e('aside');pane.className='texture-foundry-panel';pane.append(e('h3','Image → mosaic'));
 const view=e('section');view.className='texture-mosaic-view';root.append(pane,view);
 const sourceChoice=select([['flat','Synthetic full image'],['crop','Synthetic crop']]),file=input('file','');file.accept='image/png,image/jpeg,image/webp';pane.append(field('Study source',sourceChoice),field('Local source image',file));
 const shape=select([['irregular','Irregular tesserae'],['square','Square'],['rectangular','Rectangular'],['brick','Staggered brick'],['hex','Hexagonal'],['round','Round pebble / cabochon'],['ovoid','Ovoid pebble / cabochon']]),finish=select([['stone','Matte stone'],['glass','Glass'],['ceramic','Glazed ceramic'],['gem','Gemstone colour (flat study)']]);
 const paletteMode=select([['source','Source-derived material colours'],['elven','Elven-inspired palette · proposal'],['goblin','Goblin-inspired palette · proposal'],['custom','Custom material colours']]);
 const custom=e('textarea');custom.placeholder='#593e2a, #dcc183, ...';custom.rows=2;custom.hidden=true;
 pane.append(field('Material palette',paletteMode),custom,field('Tessera shape',shape),field('Finish',finish));
 const fields={shape,finish},rangeKeys=new Set(['targetPx','paletteSize','tesseraCm','minTesseraCm','detail','crudeness','grout']);const params=[['targetPx','Output resolution (long edge, px)',256,2048,256],['paletteSize','Palette colours',8,128,8],['widthMetres','Finished width (m)',.2,30,.1],['tesseraCm','Max tessera pitch (cm)',.4,50,.05],['minTesseraCm','Min tessera pitch (cm)',.4,50,.05],['detail','Detail sensitivity %',0,100,5],['crudeness','Crudeness',0,.35,.01],['aspect','Length : width (ratio, ×)',.5,3,.1],['rotation','Orientation (°)',0,360,1],['jitter','Irregularity',0,.35,.01],['grout','Grout width (%)',0,25,1],['seed','Seed',0,2147483647,1]];
 for(const [k,l,min,max,step] of params){if(k==='minTesseraCm')continue;if(k==='tesseraCm'){const pair=makePitchRange();fields.tesseraCm=pair.max;fields.minTesseraCm=pair.min;pane.append(pair.wrap);continue;}const box=input('number',MOSAIC_DEFAULT[k],{min,max,step});fields[k]=box;pane.append(field(l,box));if(rangeKeys.has(k)){const range=input('range',MOSAIC_DEFAULT[k],{min,max,step});range.setAttribute('aria-label',l+' slider');range.className='mosaic-slider';range.oninput=()=>{box.value=range.value;box.dispatchEvent(new Event('input'))};box.addEventListener('input',()=>range.value=box.value);pane.append(range)}}
 fields.groutColor=input('color',MOSAIC_DEFAULT.groutColor);pane.append(field('Grout colour',fields.groutColor));
 const regen=btn('Build mosaic'),png=btn('Export flat PNG'),recipe=btn('Export mosaic recipe');png.disabled=recipe.disabled=true;pane.append(regen,png,recipe);
 const stagebar=e('div');stagebar.className='texture-foundry-bar foundry-stages';
 const stageNote=e('span','Review stage 1: source & scale');
 const stages=[['original','1 Source & scale'],['palette','2 Palette'],['layout','3 Tessera layout'],['result','4 Material & grout'],['wear','5 Wear & edges · proposed'],['export','6 Export']];
 const buttons=stages.map(([key,label])=>{const b=btn(label);b.disabled=key==='wear';b.title=key==='wear'?'Proposed: not implemented':'';return b});
 stagebar.append(...buttons,stageNote);view.append(stagebar);
 const toolbar=e('div');toolbar.className='texture-foundry-bar';const sourceView=select([['palette','Colour-classification map'],['original','Original at target size'],['layout','Tessera layout (neutral material)']]),zoomIn=btn('+'),zoomOut=btn('−'),fit=btn('Fit'),pixel=btn('1:1 pixels'),zoomText=e('span','Fit');zoomIn.title='Zoom both views in';zoomOut.title='Zoom both views out';const link=input('checkbox','on');link.checked=false;toolbar.append(field('Source view',sourceView),field('Link views',link),zoomOut,zoomText,zoomIn,fit,pixel);
 const status=e('output','Loading synthetic geometric source…');status.setAttribute('role','status');const legend=e('div');legend.className='mosaic-palette-legend';view.append(toolbar,status,legend);
 const sourceEdit=btn('✎');sourceEdit.className='mosaic-source-edit';sourceEdit.setAttribute('aria-label','Edit source image');sourceEdit.title='Edit source image · crop, rotate and scale';sourceEdit.disabled=true;
 const pair=e('div');pair.className='mosaic-pair';let sourceCaption;const original=e('canvas'),output=e('canvas'),frames=[];original.setAttribute('aria-label','Colour classification or original at target pixels');output.setAttribute('aria-label','Generated flat single-colour tesserae');
 for(const [label,c] of [['SOURCE · target resolution / palette',original],['RESULT · one palette colour per tessera',output]]){const f=e('figure'),frame=e('div');frame.className='mosaic-frame';frame.append(c);frames.push(frame);const cap=e('figcaption',label);if(c===original){sourceCaption=cap;const wrap=e('div');wrap.className='mosaic-source-frame-wrap';wrap.append(frame,sourceEdit);f.append(cap,wrap)}else f.append(cap,frame);pair.append(f)}
 view.append(pair,e('p','Flat colour export: each tessera receives one palette swatch and grout is a separate solid material. At the chosen export resolution, anti-aliased boundary texels can mix the two colours when a joint is subpixel. Aim for about two texels across distinct grout: the displayed nominal gap is a guide before shape or irregularity, not a guarantee for rotated or uneven joints. The designer may use narrower joints; nothing is clamped. Stage 3 Tessera layout shows the same plan in neutral colours for inspection; zoom only magnifies existing texels, and never increases export size. Changing output resolution explicitly may reclassify and refine adaptive pieces. Hex, round and ovoid tiles stay fixed-size; gem lighting is not baked into flat colour. Draft cultural palettes are editable proposals, not catalogued material approvals.'));
 let meta=null,sourceBlob=null,master=null,source=null,classification=null,layoutImage=null,generation=0,settings=MOSAIC_DEFAULT,completed=0,exported=null,zooms=[1,1],syncing=false,selectedPalette=[],applied=null,sourceRecipe=null,sourceUndo=null;
 const signature=()=>JSON.stringify([meta?.cropSHA256??meta?.sourceSHA256,Object.values(fields).map(x=>x.value),paletteMode.value,custom.value,sourceRecipe]);
 watchDraftExit({label:'Mosaic recipe not exported',signal,dirty:()=>exported!==null&&signature()!==exported||sourceTools.dirty()});
 const values=()=>mosaicSettings({...Object.fromEntries(Object.entries(fields).map(([key,i])=>[key,i.type==='number'?i.valueAsNumber:i.value])),variation:0});
 const scaleFit=i=>source?Math.max(.05,Math.min(frames[i].clientWidth/source.width,frames[i].clientHeight/source.height)):1;
 function applyZoom(i,next,reset=false,anchor=null){
   zooms[i]=Math.max(.2,Math.min(20,next));if(!source)return;
   const f=frames[i],c=[original,output][i],cr=c.getBoundingClientRect(),fr=f.getBoundingClientRect(),hx=anchor?anchor.clientX:fr.left+f.clientWidth/2,hy=anchor?anchor.clientY:fr.top+f.clientHeight/2;
   const rx=reset?.5:Math.max(0,Math.min(1,(hx-cr.left)/Math.max(1,cr.width))),ry=reset?.5:Math.max(0,Math.min(1,(hy-cr.top)/Math.max(1,cr.height)));
   const scale=scaleFit(i)*zooms[i];c.style.width=source.width*scale+'px';c.style.height=source.height*scale+'px';c.style.imageRendering=scale>1?'pixelated':'auto';
   const x=c.getBoundingClientRect();f.scrollLeft+=x.left+rx*x.width-hx;f.scrollTop+=x.top+ry*x.height-hy;
   zoomText.textContent='Input '+Math.round(scaleFit(0)*zooms[0]*100)+'% · output '+Math.round(scaleFit(1)*zooms[1]*100)+'%';
 }
 const both=(fn,reset=false)=>{for(let i=0;i<2;i++)applyZoom(i,fn(i),reset)};
 zoomIn.onclick=()=>both(i=>zooms[i]*1.45);zoomOut.onclick=()=>both(i=>zooms[i]/1.45);fit.onclick=()=>both(()=>1,true);pixel.onclick=()=>both(i=>1/scaleFit(i),true);
 link.onchange=()=>{if(link.checked){applyZoom(1,zooms[0],true);frames[1].scrollLeft=frames[0].scrollLeft;frames[1].scrollTop=frames[0].scrollTop}};
 for(const [i,f] of frames.entries()){
   f.addEventListener('wheel',event=>{event.preventDefault();const factor=Math.exp(-Math.max(-400,Math.min(400,event.deltaY))*.0025);applyZoom(i,zooms[i]*factor,false,event);if(link.checked){applyZoom(1-i,zooms[i]);}}, {passive:false});
   f.addEventListener('scroll',()=>{if(!link.checked||syncing)return;syncing=true;const t=frames[1-i];t.scrollLeft=f.scrollLeft;t.scrollTop=f.scrollTop;requestAnimationFrame(()=>syncing=false)});
 }
 const resize=new ResizeObserver(()=>both(i=>zooms[i]));for(const f of frames)resize.observe(f);
  function updateSource(){if(sourceCaption)sourceCaption.textContent=sourceView.value==='layout'?'TESSELLATION · neutral piece layout':sourceView.value==='palette'?'PALETTE · indexed colour map':'SOURCE · original at target resolution';if(!source)return;const c=original.getContext('2d');c.clearRect(0,0,source.width,source.height);if(sourceView.value==='layout'&&layoutImage)c.drawImage(layoutImage,0,0);else if(classification&&sourceView.value==='palette')c.putImageData(new ImageData(classification.rgba,source.width,source.height),0,0);else c.putImageData(source,0,0)}
 sourceView.onchange=updateSource;
 function currentRecipe(){return {format:'finux-image-mosaic-recipe/v2',algorithm:MOSAIC_VERSION,settings,source:meta,sourceTransform:{...(sourceRecipe??identityImageTransform(master.width,master.height)),sourceSHA256:meta.cropSHA256??meta.sourceSHA256},materialPalette:selectedPalette,materialPaletteMode:paletteMode.value,visibleTesserae:completed,pixels:[output.width,output.height],status:'draft'}}
 const derivativeUI=mountDerivativeSave({signal,ready:()=>!png.disabled&&!!meta&&!!sourceBlob,capture:async()=>{const n=generation,recipe=currentRecipe(),parent=sourceBlob;const pngBlob=await new Promise((resolve,reject)=>output.toBlob(b=>b?resolve(b):reject(Error('Could not encode output PNG')),'image/png'));if(n!==generation||png.disabled||signal.aborted)throw Error('Recipe changed while encoding');return {recipe,png:pngBlob,sourceBlob:parent}},onSaved:()=>{exported=signature()}});
 pane.append(derivativeUI);
 function stage(key){derivativeUI.hidden=key!=='export';for(const [i,[k]] of stages.entries())buttons[i].setAttribute('aria-pressed',String(k===key));stageNote.textContent='Review: '+stages.find(x=>x[0]===key)[1];if(['original','palette','layout'].includes(key)){sourceView.value=key;updateSource()}else if(['result','export'].includes(key)){sourceView.value='palette';updateSource();if(key==='export')png.focus()}}
 stages.forEach(([key],i)=>buttons[i].onclick=()=>stage(key));stage('original');
 const content=e('div');while(pane.children.length>1)content.append(pane.children[1]);
 const controls=foundryPane('Mosaic recipe',content,'mosaic-recipe');
 const pending=pendingFoundry(()=>void regenerate(),'mosaic-pending');
 const sourceTools=mountSourceImageTools({signal,getSource:()=>master?{master,recipe:sourceRecipe,previous:sourceUndo}:null,
  onApply(next){
   const value=isIdentityImageTransform(next,master.width,master.height)?null:next;
   if(JSON.stringify(value)===JSON.stringify(sourceRecipe))return;
   sourceUndo=sourceRecipe??identityImageTransform(master.width,master.height);sourceRecipe=value;void regenerate();
  }});
 sourceEdit.onclick=()=>void sourceTools.open();
 foundryDock(root,view,[[controls.pane,0],[pending.pane,1],[sourceTools.pane,2]],'mosaic',signal);
 const fieldState=()=>Object.fromEntries([...Object.entries(fields).map(([k,v])=>[v.getAttribute('aria-label')||k,v.value]),['Material palette',paletteMode.value],['Custom palette',custom.value],['Source image geometry',JSON.stringify(sourceRecipe)]]);
 
 function readMaster(p){if(sourceRecipe)return imageTransformPixels(master,sourceRecipe,p.targetPx);const w=master.width,h=master.height,ratio=p.targetPx/Math.max(w,h),cw=Math.max(1,Math.round(w*ratio)),ch=Math.max(1,Math.round(h*ratio));const c=e('canvas');c.width=cw;c.height=ch;const x=c.getContext('2d');x.drawImage(master,0,0,cw,ch);return x.getImageData(0,0,cw,ch)}
 async function load(blob,info,existing=false){const image=await createImageBitmap(blob);if(signal.aborted){image.close();return}if(image.width>8192||image.height>8192){image.close();throw Error('Source image too large for local preview')}sourceTools.invalidate();sourceRecipe=null;sourceUndo=null;master=e('canvas');master.width=image.width;master.height=image.height;master.getContext('2d').drawImage(image,0,0);image.close();meta=info;sourceBlob=blob;sourceEdit.disabled=false;exported=existing?signature():'';await regenerate()}
 function annotatePalette(palette){legend.replaceChildren(e('span',palette.length+' material swatches · '));for(const color of palette){const sw=e('span');sw.title=toHex(color);sw.style.background=toHex(color);sw.className='mosaic-swatch';legend.append(sw)}}
 async function regenerate(){if(!master)return;const n=++generation;pending.hide();png.disabled=recipe.disabled=true;const requested=fieldState();
  try{const p=values();if(p.minTesseraCm>p.tesseraCm)throw Error('Minimum tessera must not exceed maximum');status.textContent='Building indexed colour map at '+p.targetPx+' pixels…';await yieldPreviewTask();if(n!==generation||signal.aborted)return;
   const nextSource=readMaster(p);const palette=paletteMode.value==='source'?sourcePalette(nextSource.data,nextSource.width,nextSource.height,p.paletteSize):parsePalette(paletteMode.value==='custom'?custom.value:DRAFT_PALETTES[paletteMode.value]);if(!palette.length)throw Error('Enter hex colour swatches for a custom palette');
   const map=classifyPixels(nextSource.data,nextSource.width,nextSource.height,palette);const plan=tesseraPlan(nextSource.width,nextSource.height,p),cells=refineTesserae(plan,cell=>cellDominant(map,cell));const draft=e('canvas');draft.width=nextSource.width;draft.height=nextSource.height;const c=draft.getContext('2d'), neutral=e('canvas');neutral.width=draft.width;neutral.height=draft.height;const nc=neutral.getContext('2d');nc.fillStyle='#35373b';nc.fillRect(0,0,neutral.width,neutral.height);c.fillStyle=p.groutColor;c.fillRect(0,0,draft.width,draft.height);let visible=0,minVisiblePitchCm=p.tesseraCm;const budget=previewBudget();let lastStatus=performance.now();
   for(let i=0;i<cells.length;i++){if(n!==generation||signal.aborted)return;if(i%64===0&&budget.due()){if(performance.now()-lastStatus>=50){status.textContent=(completed?'Previous mosaic retained · ':'Building ')+'tesserae '+(i+1)+' / '+cells.length;lastStatus=performance.now()}await budget.yield();if(n!==generation||signal.aborted)return}const cell=cells[i],id=cellDominant(map,cell).id;if(id<0)continue;visible++;minVisiblePitchCm=Math.min(minVisiblePitchCm,cell.nominalCm??p.tesseraCm);
    c.beginPath();cell.polygon.forEach(([x,y],idx)=>{if(idx)c.lineTo(x,y);else c.moveTo(x,y)});c.closePath();c.fillStyle=toHex(palette[id]);c.fill();nc.beginPath();cell.polygon.forEach(([x,y],idx)=>idx?nc.lineTo(x,y):nc.moveTo(x,y));nc.closePath();nc.fillStyle='#c1b9a8';nc.fill();
   }
   if(n!==generation||signal.aborted)return;const mask=e('canvas');mask.width=nextSource.width;mask.height=nextSource.height;mask.getContext('2d').putImageData(nextSource,0,0);c.globalCompositeOperation='destination-in';c.drawImage(mask,0,0);c.globalCompositeOperation='source-over';
   source=nextSource;classification=map;layoutImage=neutral;selectedPalette=palette;applied=requested;original.width=output.width=source.width;original.height=output.height=source.height;updateSource();output.getContext('2d').drawImage(draft,0,0);settings=p;completed=visible;annotatePalette(palette);both(i=>zooms[i],true);
   const fixed=['hex','round','ovoid'].includes(p.shape),minPx=source.width*(fixed?p.tesseraCm:p.minTesseraCm)/100/p.widthMetres;
   // Estimate the nominal shortest joint from the smallest visible planned piece, not from zoom.
   // Shape and crudeness can change the local gap, so this is a setting-based guide, not a measured minimum.
   const shortAspect=['square','hex','irregular','round'].includes(p.shape)?1:Math.min(1,p.aspect);
   const groutPx=source.width*minVisiblePitchCm/100/p.widthMetres*shortAspect*p.grout/100;
   const texelMm=p.widthMetres*1000/source.width;
   const groutGuide='nominal grout ≈ '+groutPx.toFixed(2)+' px ('+(groutPx*texelMm).toFixed(2)+' mm)'+(p.grout>0&&groutPx<1?' (subpixel; blended edges expected)':p.grout>0&&groutPx<2?' (below 2 px guide for distinct grout)':'')+' · 1 px ≈ '+texelMm.toFixed(2)+' mm; 2 px ≈ '+(2*texelMm).toFixed(2)+' mm · ';
   let coverage=0;for(let i=3;i<source.data.length;i+=4)coverage+=source.data[i]/255;
   const physicalArea=p.widthMetres*p.widthMetres*source.height/source.width*coverage/(source.width*source.height), density=visible/(physicalArea*10.7639104);
   const dims=p.widthMetres.toFixed(2)+' × '+(p.widthMetres*source.height/source.width).toFixed(2)+' m';
   
   status.textContent=visible.toLocaleString()+' tesserae · '+Math.round(density).toLocaleString()+' pieces/ft² · '+dims+' · '+source.width+'×'+source.height+' px · '+palette.length+' colours · '+(fixed?p.tesseraCm+' cm fixed pitch':p.minTesseraCm+'–'+p.tesseraCm+' cm pitch')+' · '+groutGuide+(minPx<3?'fine detail below 3 px at target · ':'')+'draft';png.disabled=recipe.disabled=false;
  }catch(err){if(n===generation){status.textContent=err.message;pending.show(['Review recipe values'])}}
 }
 regen.onclick=regenerate;const dirty=()=>{generation++;png.disabled=recipe.disabled=true;status.textContent='Recipe changed; previous mosaic retained.';const changed=Object.entries(fieldState()).filter(([k,v])=>!applied||applied[k]!==v).map(([k])=>k);pending.show(changed.length?changed:['Rebuild requested'])};for(const i of Object.values(fields))i.addEventListener('input',dirty);
 paletteMode.onchange=()=>{custom.hidden=paletteMode.value!=='custom';if(paletteMode.value==='custom'&&!custom.value&&selectedPalette.length)custom.value=selectedPalette.map(toHex).join(', ');dirty()};custom.oninput=dirty;
 file.onchange=async()=>{try{const f=file.files?.[0];if(!f)return;if(f.size>20*1024*1024)throw Error('Source image exceeds 20 MiB');const digest=await sha(f);await load(f,{label:f.name,sourceSHA256:digest,usage:'Local user-provided source; no redistribution or approval claim'})}catch(err){{status.textContent=err.message;pending.show(['Review recipe values'])}}};
 png.onclick=()=>output.toBlob(b=>{if(b)download(b,'mosaic-flat-'+settings.targetPx+'.png')},'image/png');
 recipe.onclick=()=>{download(new Blob([JSON.stringify(currentRecipe(),null,2)+'\n'],{type:'application/json'}),'mosaic-recipe.json');exported=signature()};
 async function chooseSource(existing=false){try{const basename=sourceChoice.value==='flat'?'demo-flat-master':'demo-window-crop';const [r,m]=await Promise.all([fetch(new URL('../texture-foundry/'+basename+'.png',import.meta.url),{signal,cache:'no-store'}),fetch(new URL('../texture-foundry/'+basename+'.json',import.meta.url),{signal,cache:'no-store'})]);if(!r.ok||!m.ok)throw Error('Study source unavailable');const blob=await r.blob(),info=await m.json();if(await sha(blob)!==(info.cropSHA256??info.sourceSHA256))throw Error('Source checksum mismatch');if(!signal.aborted)await load(blob,info,existing)}catch(err){if(!signal.aborted)status.textContent=err.message+'; choose a local image.'}}
 sourceChoice.onchange=()=>void chooseSource(false);void chooseSource(true);
 signal.addEventListener('abort',()=>{generation++;resize.disconnect()},{once:true});return root;
}
