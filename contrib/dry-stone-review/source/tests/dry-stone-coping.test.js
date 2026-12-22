// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {dryStoneSettings, DRY_STONE} from '../js/dry-stone-profile.js';
const req=createRequire(import.meta.url), W=req('../vendor/dry-stone-e04/demo.js');
const {buildWall}=req('../vendor/dry-stone-e04/landscaper_adapter.js');
const common={schema:'finux.dry-stone-wall/v1',featureId:'wall-coping',
 heightAnchor:[0,0],exposedHeightFt:4,sloppyBuilding:12,deterioration:0,seed:4217};
const straight={points:[[0,0],[2.47,0],[4.94,0]],closed:false};
const curve={points:[[0,0],[1.30,.72],[2.60,.91],[4,.56],[5.04,.06]],closed:false};

test('legacy seed/settings default to broad caps; only known styles accepted',()=>{
 const {copingStyle,...legacy}=DRY_STONE;
 assert.equal(dryStoneSettings(legacy).copingStyle,'broad');
 assert.equal(dryStoneSettings({...legacy,copingStyle:'thin-pointed'}).copingStyle,'thin-pointed');
 assert.throws(()=>dryStoneSettings({...legacy,copingStyle:'spikes'}),/Invalid/);
});
for(const [label,path] of [['straight',straight],['curve',curve]])test(label+' cap style changes only coping; fit, grade and repeatability retained',()=>{
 const build=(style)=>buildWall({...common,...path,...(style?{copingStyle:style}:{})},()=>5);
 const broad=build(), pointed=build('thin-pointed');
 for(const m of [broad,pointed]){
  assert.equal(m.status,'preview-ready',JSON.stringify(m.findings));
  assert.equal(m.metrics.overlapPairs,0);
  assert.ok(Math.abs(m.metrics.crestZ-(5+.3048*4))<1e-9);
 }
 const caps=m=>m.instances.filter(i=>i.kind==='coping');
 assert.ok(caps(pointed).length>caps(broad).length);
 const body=m=>m.instances.filter(i=>i.kind!=='coping').map(i=>[i.sourceId,i.origin.slice(0,2),i.yawRad,i.fit.width]);
 assert.deepEqual(body(pointed),body(broad));
 assert.ok(caps(pointed).every(i=>i.fit.height>=caps(broad)[0].fit.height*4/3));
 assert.ok(Math.abs(caps(broad)[0].origin[2]-caps(pointed)[0].origin[2]-.105)<1e-8);
 for(const cap of caps(pointed)){
  assert.equal(cap.fit.depth,W.W1);
  assert.ok(cap.fit.width<=.15001);
  let zMin=Infinity,zMax=-Infinity,yMin=Infinity,yMax=-Infinity;
  const data=pointed.wallMesh.data,c=Math.cos(cap.yawRad),s=Math.sin(cap.yawRad);
  for(let k=cap.first*10;k<(cap.first+cap.count)*10;k+=10){
   const y=-s*(data[k]-cap.origin[0])+c*(data[k+1]-cap.origin[1]),z=data[k+2];
   zMin=Math.min(zMin,z);zMax=Math.max(zMax,z);yMin=Math.min(yMin,y);yMax=Math.max(yMax,y);
  }
  assert.ok(yMin<=.006 && yMax>=W.W1-.006);
  assert.ok(zMin-cap.origin[2]<.00145 && zMin>=cap.origin[2] && zMax<=pointed.metrics.crestZ+1e-6);
 }
 if(label==='straight'){
  assert.deepEqual(build('broad').wallMesh.data,broad.wallMesh.data);
  assert.deepEqual(build('thin-pointed').wallMesh.data,pointed.wallMesh.data);
 }
});
