// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {buildWall}=require('../vendor/dry-stone-e04/landscaper_adapter.js');
const {BODY}=require('../vendor/dry-stone-e04/demo.js');
const straight=[[0,0],[2.4,0],[4.8,0]], curve=[[0,0],[1.3,.66],[2.6,.87],[4,.57],[5.10,.07]];
function build(opts={}){
 const r=buildWall({schema:'finux.dry-stone-wall/v1',featureId:'backing',points:straight,closed:false,heightAnchor:[0,0],exposedHeightFt:4,sloppyBuilding:12,deterioration:0,seed:4217,copingStyle:'broad',degradationModel:'weather-first',...opts},()=>5);
 assert.equal(r.status,'preview-ready',JSON.stringify(r.findings));return r;
}
function ray(buffer,axis,p,q){
 const [j,k]=[0,1,2].filter(x=>x!==axis),hits=[];
 for(let i=0;i<buffer.length;i+=30){
  const [a,b,c]=[0,10,20].map(n=>[buffer[i+n+j],buffer[i+n+k],buffer[i+n+axis]]);
  const u=b.map((v,k)=>v-a[k]),w=c.map((v,k)=>v-a[k]),d=u[0]*w[1]-u[1]*w[0];if(Math.abs(d)<1e-10)continue;
  const s=((p-a[0])*w[1]-(q-a[1])*w[0])/d,t=(u[0]*(q-a[1])-u[1]*(p-a[0]))/d;
  if(s>=-1e-6&&t>=-1e-6&&s+t<=1+1e-6)hits.push(a[2]+s*u[2]+t*w[2]);
 }return hits;
}
for(const [ft,copingStyle,points] of [[2,'broad',straight],[6,'thin-pointed',curve]])test('hearting blocks both faces into the coping feet at '+ft+' ft',()=>{
 const r=build({exposedHeightFt:ft,copingStyle,points}), {baseZ,crestZ}=r.metrics, core=r.core[0].data;
 const seat=baseZ+BODY-(copingStyle==='thin-pointed'?.105:0);
 for(let i=1;i<=15;i++){
  const x=.16+i*.285,hits=ray(core,1,x,seat+.04);
  assert.ok(hits.length>=2,[x,seat,hits]);assert.ok(Math.max(...hits)-Math.min(...hits)>.27);
  assert.deepEqual(ray(core,1,x,crestZ-.020),[]);
 }
 assert.ok(core.length/30<1900);assert.equal(r.metrics.overlapPairs,0);
 assert.equal(r.native.collision,null);assert.equal(r.native.qualified,false);
});
test('open ends are sealed behind the face, and backing remains a separate dark mesh',()=>{
 const r=build(),z=r.metrics.baseZ+1.25,b=r.core[0].data;
 const end=ray(b,0,.021,z);assert.ok(end.length>=2);
 assert.ok(Math.min(...end)>.03&&Math.max(...end)<4.77);
 const side=ray(b,1,2.3,z);assert.ok(Math.min(...side)>-.235&&Math.max(...side)<.235);
 assert.ok(r.instances.every(i=>i.first+i.count<=r.core[0].first));
 assert.ok(r.instances.some(i=>i.kind==='head'));
 assert.ok(new Set(Array.from(b).filter((_,i)=>i%10===6)).size>12);
});
test('heavy degradation still leaves the breach open',()=>{
 const a=build({points:curve,copingStyle:'thin-pointed'}), b=build({points:curve,copingStyle:'thin-pointed',deterioration:100*(75-33)/67});
 assert.equal(b.metrics.crestZ,a.metrics.crestZ);const z=a.metrics.baseZ+BODY-.105+.045;
 assert.ok(ray(a.core[0].data,1,2.1,z).length>=2);
 assert.deepEqual(ray(b.core[0].data,1,2.1,z),[]);
 assert.ok(b.metrics.rubbleRejected>0);
});
