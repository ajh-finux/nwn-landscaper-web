// SPDX-License-Identifier: MIT
// Deterministic image-to-tesserae plan; shape, scale, seed and source alpha are
// explicit. This is a texture rendering recipe, never native geometry approval.
export const MOSAIC_VERSION='finux-image-tesserae-v3';
export const MOSAIC_DEFAULT=Object.freeze({shape:'irregular',widthMetres:2.4,tesseraCm:2.5,aspect:1,rotation:0,jitter:.18,grout:8,groutColor:'#51483a',levels:16,seed:20261224,variation:0,finish:'stone',targetPx:512,paletteSize:48,minTesseraCm:1.25,detail:65,crudeness:.12});
const cap=(n,a,b)=>Math.max(a,Math.min(b,n));
const hash=(x,y,seed,salt=0)=>{let n=Math.imul(x|0,374761393)^Math.imul(y|0,668265263)^Math.imul(seed|0,1274126177)^Math.imul(salt,1597334677);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296};
export function mosaicSettings(input={}){
 const o={...MOSAIC_DEFAULT,...input},lim={widthMetres:[.2,30],tesseraCm:[.4,50],aspect:[.5,3],rotation:[0,360],jitter:[0,.35],grout:[0,25],levels:[3,32],seed:[0,2147483647],variation:[0,.5],targetPx:[256,2048],paletteSize:[8,128],minTesseraCm:[.4,50],detail:[0,100],crudeness:[0,.35]};
 if(!['square','rectangular','brick','hex','irregular','round','ovoid'].includes(o.shape)||!['stone','glass','ceramic','gem'].includes(o.finish)||!/^#[\da-f]{6}$/i.test(o.groutColor))throw Error('Invalid mosaic style');
 for(const [k,[a,b]] of Object.entries(lim))if(!Number.isFinite(o[k])||o[k]<a||o[k]>b)throw Error('Invalid '+k);
 if(o.minTesseraCm>o.tesseraCm)throw Error('Minimum tessera must not exceed maximum');
 if(!Number.isInteger(o.seed)||!Number.isInteger(o.levels)||!Number.isInteger(o.targetPx)||!Number.isInteger(o.paletteSize))throw Error('Seed and colour levels must be whole numbers');
 return Object.freeze(Object.fromEntries(Object.keys(MOSAIC_DEFAULT).map(k=>[k,o[k]])));
}
export function tesseraPlan(width,height,input={}){
 const p=mosaicSettings(input);if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw Error('Invalid source dimensions');
 const tile=width*(p.tesseraCm/100)/p.widthMetres,aspect=['square','hex','irregular','round'].includes(p.shape)?1:p.aspect,tw=tile*aspect,th=tile;
 const t=p.rotation*Math.PI/180,co=Math.cos(t),si=Math.sin(t),cx=width/2,cy=height/2,rot=([x,y])=>[cx+co*x-si*y,cy+si*x+co*y];
 const corners=[[-cx,-cy],[cx,-cy],[cx,cy],[-cx,cy]].map(([x,y])=>[co*x+si*y,-si*x+co*y]);
 const x0=Math.min(...corners.map(x=>x[0])),x1=Math.max(...corners.map(x=>x[0])),y0=Math.min(...corners.map(x=>x[1])),y1=Math.max(...corners.map(x=>x[1]));
 const dx=p.shape==='hex'?tw*.75:tw,dy=p.shape==='hex'?th*Math.sqrt(3)/2:th;
 const loI=Math.floor(x0/dx)-2,hiI=Math.ceil(x1/dx)+2,loJ=Math.floor(y0/dy)-2,hiJ=Math.ceil(y1/dy)+2;
 if((hiI-loI+1)*(hiJ-loJ+1)>110000)throw Error('Too many tesserae for this preview; increase stone size or reduce physical width.');
 const cells=[];
 const vertex=(i,j)=>[i*tw+(p.shape==='irregular'?(hash(i,j,p.seed,1)-.5)*2*p.jitter*tw:0),j*th+(p.shape==='irregular'?(hash(i,j,p.seed,2)-.5)*2*p.jitter*th:0)];
 for(let j=loJ;j<=hiJ;j++)for(let i=loI;i<=hiI;i++){
  let points;
  if(p.shape==='hex'){
   const x=i*dx,y=(j+(i&1)*.5)*dy;points=Array.from({length:6},(_,k)=>[x+Math.cos(k*Math.PI/3)*tw/2,y+Math.sin(k*Math.PI/3)*th/2]);
  }else if(['round','ovoid'].includes(p.shape)){
   // Rounded pebble/cabochon plan, deliberately not a seamless cut-stone tessellation.
   const x=(i+(j&1)*.5)*tw,y=j*th;points=Array.from({length:20},(_,k)=>{
    const a=k*Math.PI/10, taper=p.shape==='ovoid'?1-.15*Math.sin(a):1;
    return [x+Math.cos(a)*tw/2*taper,y+Math.sin(a)*th/2];
   });
  }else if(p.shape==='brick'){
   const x=(i+(j&1)*.5)*tw,y=j*th;points=[[x,y],[x+tw,y],[x+tw,y+th],[x,y+th]];
  }else points=[vertex(i,j),vertex(i+1,j),vertex(i+1,j+1),vertex(i,j+1)];
  points=points.map(rot);const xs=points.map(x=>x[0]),ys=points.map(x=>x[1]);
  if(Math.max(...xs)<0||Math.min(...xs)>width||Math.max(...ys)<0||Math.min(...ys)>height)continue;
  const center=[points.reduce((s,v)=>s+v[0],0)/points.length,points.reduce((s,v)=>s+v[1],0)/points.length],inset=1-p.grout/100;
  const rough=inset*(1-hash(i,j,p.seed,5)*p.crudeness*.45);
  const polygon=points.map(([x,y],n)=>{const f=rough*(1-hash(i,j,p.seed,10+n)*p.crudeness*.25);return [center[0]+(x-center[0])*f,center[1]+(y-center[1])*f]});
  const samples=[center,...points.map(([x,y])=>[center[0]+(x-center[0])*.45,center[1]+(y-center[1])*.45])];
  cells.push({id:[i,j],center,outline:points,polygon,samples,shade:1+(hash(i,j,p.seed,3)-.5)*p.variation});
 }
 return {cells,p,tesseraeAcross:width/tile};
}
export function sampleTessera(pixels,w,h,cell,levels){
 let rgb=[0,0,0],n=0;
 for(const [x,y] of cell.samples){const nx=Math.floor(x),ny=Math.floor(y);if(nx<0||ny<0||nx>=w||ny>=h)continue;const i=(ny*w+nx)*4,a=pixels[i+3]/255;if(a<.1)continue;for(let k=0;k<3;k++)rgb[k]+=pixels[i+k]*a;n+=a}
 if(!n)return null;
 return rgb.map(v=>cap(Math.round(v/n/255*(levels-1))*255/(levels-1)*cell.shade,0,255)|0);
}

// Adaptive quadrilateral subdivisions follow indexed colour boundaries. Hex
// mode deliberately uses fixed cells; no hidden rectangular substitution.
export function refineTesserae(plan, classify){
 const {p}=plan;if(['hex','round','ovoid'].includes(p.shape)||!p.detail||p.minTesseraCm>=p.tesseraCm)return plan.cells;
 const out=[],threshold=.56-.48*p.detail/100;
 const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
 function child(parent,outline,id){const center=[outline.reduce((v,x)=>v+x[0],0)/4,outline.reduce((v,x)=>v+x[1],0)/4];const shrink=1-p.grout/100;return {id,outline,center,polygon:outline.map(([x,y])=>[center[0]+(x-center[0])*shrink,center[1]+(y-center[1])*shrink]),samples:[center,...outline.map(x=>mid(center,x))],shade:parent.shade};}
 function visit(cell,cm,depth){if(out.length>110000)throw Error('Too many adaptive tesserae; increase minimum size or lower detail.');const q=classify(cell);if(depth<3&&cm/2>=p.minTesseraCm&&q.heterogeneity>=threshold){const [a,b,c,d]=cell.outline,ab=mid(a,b),bc=mid(b,c),cd=mid(c,d),da=mid(d,a),m=mid(ab,cd);[[a,ab,m,da],[ab,b,bc,m],[m,bc,c,cd],[da,m,cd,d]].forEach((pts,i)=>visit(child(cell,pts,[...cell.id,i]),cm/2,depth+1));}else out.push({...cell,nominalCm:cm});}
 for(const cell of plan.cells)visit(cell,p.tesseraCm,0);return out;
}
