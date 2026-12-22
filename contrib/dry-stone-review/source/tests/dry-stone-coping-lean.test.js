// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {degradationAmounts} from '../js/dry-stone-weather.js';
const {buildWall}=createRequire(import.meta.url)('../vendor/dry-stone-e04/landscaper_adapter.js');
const cases={
 'broad':[[0,0],[2.47,0],[4.94,0]],
 'thin-pointed':[[0,0],[1.3,.72],[2.6,.91],[4.0,.56],[5.04,.06]],
};
for(const [copingStyle,points] of Object.entries(cases))test(copingStyle+' fitted tilt retains its seating line, crest, and monotone surviving angles',()=>{
 const build=(amount,legacy=false)=>buildWall({schema:'finux.dry-stone-wall/v1',featureId:'wall-lean',heightAnchor:[0,0],exposedHeightFt:4,sloppyBuilding:12, seed:4217,closed:false,points,copingStyle,degradationModel:legacy?'legacy-structure':'weather-first',deterioration:legacy?Math.max(0,(degradationAmounts(amount,'weather-first').structural-30)/.70):degradationAmounts(amount,'weather-first').structural},()=>5);
 const [clean,weather,moderate,high,end]=[0,33,50,75,100].map(n=>build(n));
 assert.deepEqual(clean.wallMesh.data,weather.wallMesh.data);
 assert.equal(clean.instances.filter(i=>i.leanDegrees).length,0);
 assert.equal(moderate.metrics.units,clean.metrics.units);
 assert.ok(high.metrics.units<moderate.metrics.units);
 const angles=new Map();
 for(const [level,fit] of [[50,moderate],[75,high],[100,end]]){
  assert.equal(fit.status,'preview-ready',JSON.stringify(fit.findings));assert.equal(fit.metrics.overlapPairs,0);
  assert.equal(fit.metrics.crestZ,clean.metrics.crestZ);
  const caps=fit.instances.filter(i=>i.leanDegrees),mesh=fit.wallMesh.data;
  assert.ok(caps.length>0);
  for(const i of caps){
   assert.equal(i.kind,'coping');
   const old=angles.get(i.sourceId);
   if(old){assert.equal(Math.sign(i.leanDegrees),Math.sign(old));assert.ok(Math.abs(i.leanDegrees)>=Math.abs(old));}
   angles.set(i.sourceId,i.leanDegrees);
   const points=[];
   for(let j=i.first;j<i.first+i.count;j++)points.push([mesh[j*10],mesh[j*10+1],mesh[j*10+2]]);
   assert.ok(Math.abs(i.bearing[0][2]-i.bearing[1][2])<2e-5);
   for(const b of i.bearing)assert.ok(points.some(p=>Math.hypot(...p.map((x,k)=>x-b[k]))<5e-6));
   assert.ok(points.every(p=>p[2]>=i.bearing[0][2]-3e-5&&p[2]<=clean.metrics.crestZ+3e-5));
  }
  console.log(copingStyle,level,caps.length,Math.max(...caps.map(i=>Math.abs(i.leanDegrees))),fit.metrics.crestZ);
 }
 const legacy=build(75,true);
 assert.equal(legacy.instances.filter(i=>i.leanDegrees).length,0);
 assert.equal(legacy.instances.filter(i=>i.kind!=='rubble').length,high.instances.filter(i=>i.kind!=='rubble').length);
 assert.ok(end.metrics.units<clean.metrics.units);
 for(const i of high.instances.filter(i=>i.kind!=='coping'&&i.kind!=='rubble')){
  const other=legacy.instances.find(j=>j.id===i.id);
  assert.ok(other);
  const a=high.wallMesh.data.slice(i.first*10,(i.first+i.count)*10), b=legacy.wallMesh.data.slice(other.first*10,(other.first+other.count)*10);
  assert.deepEqual(a,b);
 }
 assert.deepEqual(build(75).wallMesh.data,high.wallMesh.data);
});
