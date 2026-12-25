// SPDX-License-Identifier: MIT
// Original deterministic coordinate-addressed paving study, not native asset approval.
export const MATERIAL_VERSION='finux-cobble-v4';
export const DEFAULT_MATERIAL=Object.freeze({seed:20261224,angle:0,stone:.32,aspect:1.35,jitter:.32,mortar:.025,wear:.35,moss:.15,tileMetres:4,frame:'world',anchorX:4,anchorY:4,deterioration:0,vegetation:.65,environment:'surface'});
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};
export function materialSettings(input={}){
 const d={...DEFAULT_MATERIAL,...input}, lim={angle:[0,360],stone:[.15,.75],aspect:[.65,2.4],jitter:[0,.48],mortar:[.004,.07],wear:[0,1],moss:[0,1],tileMetres:[1,16],anchorX:[-100000000,100000000],anchorY:[-100000000,100000000],deterioration:[0,100],vegetation:[0,1]};
 if(!['surface','underdark'].includes(d.environment))throw Error('Invalid material environment');
 if(!['world','shape'].includes(d.frame))throw Error('Invalid material frame');
 if(!Number.isInteger(d.seed)||d.seed<0||d.seed>2147483647)throw Error('Seed must be an integer from 0 to 2147483647');
 for(const [k,[a,b]] of Object.entries(lim))if(!Number.isFinite(d[k])||d[k]<a||d[k]>b)throw Error('Invalid '+k);
 if(d.mortar>d.stone*.3)throw Error('Mortar gap exceeds 30% of stone size');
 return Object.freeze(Object.fromEntries(Object.keys(DEFAULT_MATERIAL).map(k=>[k,d[k]])));
}
function hash(x,y,seed,salt){let n=Math.imul(x|0,374761393)^Math.imul(y|0,668265263)^Math.imul(seed|0,1274126177)^Math.imul(salt,1597334677);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296}
// Continuous seeded value noise for material weathering. Cross-grid samples
// interpolate rather than introducing conspicuous square soil or grass patches.
function noise2(x,y,seed,salt){
 const i=Math.floor(x),j=Math.floor(y),u=smooth(x-i),v=smooth(y-j);
 const a=hash(i,j,seed,salt),b=hash(i+1,j,seed,salt),c=hash(i,j+1,seed,salt),d=hash(i+1,j+1,seed,salt);
 return (a+(b-a)*u)*(1-v)+(c+(d-c)*u)*v;
}
export function makeSurface(input){
 const p=materialSettings(input),theta=p.angle*Math.PI/180,co=Math.cos(theta),si=Math.sin(theta),sx=p.stone*p.aspect,sy=p.stone;
 return (x,y)=>{
  // Same global sample positions yield the same stone identity at any tile edge.
  const local=p.frame==='shape', dx0=local?x-p.anchorX:x,dy0=local?y-p.anchorY:y;
  const lx=co*dx0+si*dy0,ly=-si*dx0+co*dy0;
  // The shape frame starts with a stone centre at its anchor, not a grout junction.
  const u=lx/sx+(local?.5:0),v=ly/sy+(local?.5:0),iy=Math.floor(v),ix=Math.floor(u);
  const nx=local?lx:x,ny=local?ly:y;
  let d1=Infinity,d2=Infinity,ax=0,ay=0,bx=0,by=0,ci=0,cj=0;
  for(let j=iy-2;j<=iy+2;j++)for(let i=ix-2;i<=ix+2;i++){
   const centre=local&&i===0&&j===0;
   const cx=centre?.5:i+.5+.5*(j&1)+(hash(i,j,p.seed,1)-.5)*2*p.jitter,cy=centre?.5:j+.5+(hash(i,j,p.seed,2)-.5)*2*p.jitter;
   const dx=(u-cx)*sx,dy=(v-cy)*sy,d=dx*dx+dy*dy;
   if(d<d1){d2=d1;bx=ax;by=ay;d1=d;ax=dx;ay=dy;ci=i;cj=j}else if(d<d2){d2=d;bx=dx;by=dy}
  }
  const edge=(d2-d1)/(2*Math.max(.001,Math.hypot(ax-bx,ay-by)));
  const age=p.deterioration/100,cellDamage=.58*hash(ci,cj,p.seed,8)+.42*noise2(ci*.23,cj*.23,p.seed,12),missing=cellDamage<age*age*.74;
  const widened=p.mortar/2+age*.014*hash(ci,cj,p.seed,9);
  const stoneMask=missing?0:smooth((edge-widened)/Math.max(.003,p.mortar*.5));
  const dome=smooth((edge-widened)/(.055*(1-p.wear*.6)+age*.012));
  const shade=hash(ci,cj,p.seed,3),warm=hash(ci,cj,p.seed,4);
  const fine=(hash(Math.floor(nx*310),Math.floor(ny*310),p.seed,5)-.5)*13;
  const fleck=(hash(Math.floor(nx*47),Math.floor(ny*47),p.seed,6)-.5)*9;
  const moss=p.moss>0?smooth((p.moss-noise2(nx*4.3,ny*4.3,p.seed,7)+.12)/.24):0;
  const base=94+66*shade+fine+fleck-age*(6+14*cellDamage),grout=40+fine*.55;
  const r=grout*(1-stoneMask)+(base+12*warm)*stoneMask;
  const g=grout*(1-stoneMask)+(base+4*warm)*stoneMask;
  const b=grout*(1-stoneMask)+(base-9*warm)*stoneMask;
  const surface=p.environment==='surface';
  const patina=moss*((1-stoneMask)*.82+stoneMask*.22);
  const patinaColor=surface?[58,70,39]:[73,76,74];
  let rgb=[r,g,b].map((x,i)=>x*(1-patina)+patinaColor[i]*patina);
  // Stable low-frequency colonization patches, restricted to cracks and missing cells.
  // Underground never grows ordinary grass: mineral stains and sparse fungi instead.
  const colonization=.67*noise2(nx*1.65,ny*1.65,p.seed,10)+.33*noise2(nx*5.2,ny*5.2,p.seed,13);
  const exposed=1-stoneMask;
  const growthThreshold=age*p.vegetation*(surface?.79:.53);
  const growth=age>0?exposed*smooth((growthThreshold-colonization+.15)/.3)*Math.min(1,age*2):0;
  const grain=.6*noise2(nx*55,ny*13,p.seed,11)+.4*hash(Math.floor(nx*90),Math.floor(ny*37),p.seed,14);
  const earthNoise=noise2(nx*2.2,ny*2.2,p.seed,15)*22+fine;
  const earth=surface?[67+earthNoise,53+earthNoise,34+earthNoise]:[52+earthNoise,50+earthNoise,47+earthNoise];
  if(missing)rgb=earth;
  const growthColor=surface?[54+30*grain,69+37*grain,35+23*grain]:[80+24*grain,78+20*grain,68+22*grain];
  rgb=rgb.map((x,i)=>clamp(x*(1-growth)+growthColor[i]*growth,0,255));
  const height=stoneMask*(.25+.75*dome)*(.65+.35*shade)*(1-p.wear*.7)*(1-age*.35)+growth*.07;
  return {rgb,height,stone:[ci,cj],missing,growth: surface?'grass':'fungal-mineral',growthWeight:growth};
 }
}
export function renderMaterialTile(settings,tx=0,ty=0,size=512){
 const p=materialSettings(settings);
 if(!Number.isInteger(size)||size<8||size>512||!Number.isInteger(tx)||!Number.isInteger(ty))throw Error('Invalid patch');
 const surface=makeSurface(p),step=p.tileMetres/size,side=size+2,heights=new Float32Array(side*side),albedo=new Uint8ClampedArray(size*size*4),normal=new Uint8ClampedArray(albedo.length),lit=new Uint8ClampedArray(albedo.length);
 const originX=tx*p.tileMetres,originY=ty*p.tileMetres;
 for(let y=-1;y<=size;y++)for(let x=-1;x<=size;x++){
  const q=surface(originX+(x+.5)*step,originY+(y+.5)*step),i=(y+1)*side+x+1;
  heights[i]=q.height;
  if(x>=0&&x<size&&y>=0&&y<size){const k=(y*size+x)*4;albedo.set([...q.rgb,255],k)}
 }
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const i=(y+1)*side+x+1,k=(y*size+x)*4;
  const dx=(heights[i+1]-heights[i-1])*.035/(2*step),dy=(heights[i+side]-heights[i-side])*.035/(2*step),len=Math.hypot(dx,dy,1),nx=-dx/len,ny=-dy/len,nz=1/len;
  normal.set([128+127*nx,128-127*ny,128+127*nz,255],k);
  const light=.55+.45*clamp(nx*(-.45)+ny*(-.5)+nz*.74,0,1);
  lit.set([albedo[k]*light,albedo[k+1]*light,albedo[k+2]*light,255],k);
 }
 return {albedo,normal,lit,size,tx,ty};
}

// Review-local on-demand super-texture cache. The recipe and patch coordinates
// are the identity; no nondeterministic regeneration or installed-asset write.
export function createMaterialTileFoundry({limit=8,render=renderMaterialTile}={}){
 if(!Number.isInteger(limit)||limit<1||limit>64)throw Error('Invalid cache limit');
 const cache=new Map();
 return Object.freeze({request(settings,tx=0,ty=0,size=512){
  const recipe=materialSettings(settings);
  const key=JSON.stringify([MATERIAL_VERSION,recipe,tx,ty,size]);
  if(cache.has(key)){const tile=cache.get(key);cache.delete(key);cache.set(key,tile);return {key,tile,cached:true}}
  const tile=render(recipe,tx,ty,size);cache.set(key,tile);
  if(cache.size>limit)cache.delete(cache.keys().next().value);
  return {key,tile,cached:false};
 },get size(){return cache.size}});
}
