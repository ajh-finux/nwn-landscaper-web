// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildDryStoneMoss} from '../js/dry-stone-moss.js';
import {applyDryStoneWeather} from '../js/dry-stone-weather.js';
import {dryStoneUV} from '../js/dry-stone-uv.js';
const {buildWall}=createRequire(import.meta.url)('../vendor/dry-stone-e04/landscaper_adapter.js');
const vec=(a,b)=>a.map((x,i)=>x-b[i]);const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const lerp=(a,s,n)=>a.map((x,i)=>x-s*n[i]);
for(const [name,points,copingStyle] of [
 ['straight',[[0,0],[2.47,0],[4.94,0]],'broad'],
 ['bend',[[0,0],[1.3,.72],[2.6,.91],[4,.56],[5.04,.06]],'thin-pointed'],
])test(name+' moss colonies grow without stone tint, preserve contact, and stay under a bounded triangle budget',()=>{
 const wall=buildWall({schema:'finux.dry-stone-wall/v1',featureId:'copingReview',points,closed:false,heightAnchor:[0,0],version:'finux-wall-e04.1',exposedHeightFt:4,sloppyBuilding:12,deterioration:0,seed:4217,copingStyle,degradationModel:'weather-first'},()=>5);
 assert.equal(wall.status,'preview-ready',JSON.stringify(wall.findings));
 const {instances}=wall, vertices=wall.wallMesh.data, old=vertices.slice(), ground=new Float32Array(vertices.length/10).fill(5);
 const f=appearance=>buildDryStoneMoss({vertices,instances,ground,appearance,seed:4217});
 const [bare,some,mature]=[0,12/33,1].map(f);
 assert.equal(bare.position.length,0);assert.ok(some.colonies.length>0&&mature.colonies.length>=some.colonies.length);
 assert.deepEqual(vertices,old); assert.deepEqual(mature,f(1));
 for(const level of [18,22,26,30]){
  const middle=f(level/33);
  for(const m of middle.colonies){
   const final=mature.colonies.find(c=>c.id===m.id);
   assert.ok(final&&final.area>=m.area-1e-9);
   if(m.runs)assert.ok(final.runs);
  }
 }
 const near=new Map(some.colonies.map(c=>[c.id,c]));
 assert.ok(mature.colonies.some(c=>near.has(c.id)&&c.area>near.get(c.id).area*1.1));
 const mats=mature.colonies.filter(c=>c.runs);
 assert.ok(mats.length>=2&&mats.length<=3);
 assert.ok(some.colonies.every(c=>c.runs));
 assert.equal(mature.boundary.length,mature.position.length);
 assert.ok(mature.boundary.every(x=>Number.isFinite(x)&&x>=0));
 for(const m of mats){
  assert.ok(m.runs.length>=2&&m.runs.length<=5);
  const incident=(a,b)=>a.host.filter(p=>b.host.some(q=>Math.hypot(...vec(p,q))<1e-5)).length>=2;
  const reached=new Set([m.runs[0]]);
  for(let i=0;i<5;i++)for(const a of [...reached])for(const b of m.runs)if(incident(a,b))reached.add(b);
  assert.equal(reached.size,m.runs.length);
 }
 for(const c of mature.colonies){
  if(near.has(c.id))assert.ok(c.area>=near.get(c.id).area-1e-10);
  assert.ok(c.height<.005);
  for(const r of c.runs||[c]){
  const [A,B,C]=r.host,u=vec(B,A),v=vec(C,A),aa=dot(u,u),ab=dot(u,v),bb=dot(v,v),d=aa*bb-ab*ab;
  for(let i=r.first;i<r.first+r.count;i++){
   const P=mature.position.slice(i*3,i*3+3), h=dot(vec(P,A),r.normal);
   assert.ok(h>=.00074&&h<=.00451);
   const w=vec(lerp(P,h,r.normal),A),au=dot(w,u),av=dot(w,v);
   const a=(bb*au-ab*av)/d,b=(aa*av-ab*au)/d;
   assert.ok(a>=-1e-8&&b>=-1e-8&&a+b<=1.00000001);
  }
  }
 }
 assert.ok(mature.position.length/9<=342);
 assert.ok(mature.position.length/9<wall.metrics.triangles*.015);
 const colors=dryStoneUV(vertices,instances).tint, orig=colors.slice();
 applyDryStoneWeather({vertices,instances,ground,tint:colors,appearance:1,seed:4217});
 for(let i=0;i<vertices.length/10;i++)if(vertices[i*10+2]>5.27){assert.deepEqual(colors.slice(i*3,i*3+3),orig.slice(i*3,i*3+3));}
 console.log(name,'0/12/33 colonies',bare.colonies.length,some.colonies.length,mature.colonies.length,'connected mats',mats.length,'triangles',mature.position.length/9,'vs',wall.metrics.triangles,'area',mature.colonies.reduce((s,c)=>s+c.area,0).toFixed(4));
});
