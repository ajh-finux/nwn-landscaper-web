// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const rq=createRequire(import.meta.url);
const {measureRubbleSeat,rubbleBearingIndex}=rq('../vendor/dry-stone-e04/demo.js');
const {buildWall}=rq('../vendor/dry-stone-e04/landscaper_adapter.js');
const slug={schema:'finux.dry-stone-wall/v1',featureId:'copingReview',points:[[0,0],[1.3,.72],[2.6,.91],[4,.56],[5.04,.06]],closed:false,heightAnchor:[0,0],version:'finux-wall-e04.1',exposedHeightFt:4,sloppyBuilding:12,deterioration:(75-33)*100/67,seed:4217,copingStyle:'thin-pointed',degradationModel:'weather-first'};
function height(d,k,x,y){
 const [u,v]=[d[k]-d[k+10],d[k+1]-d[k+11]], [a,b]=[d[k]-d[k+20],d[k+1]-d[k+21]], e=u*b-v*a;
 if(Math.abs(e)<1e-9)return null;
 const X=d[k]-x,Y=d[k+1]-y, s=(X*b-Y*a)/e,t=(u*Y-v*X)/e;
 if(s<-.00002||t<-.00002||s+t>1.00002)return null;
 return d[k+2]*(1-s-t)+d[k+12]*s+d[k+22]*t;
}
test('exact 75% pointed breach keeps only fragments in contact with emitted supporting triangles',()=>{
 const result=buildWall(slug,()=>5),mesh=result.wallMesh.data;
 assert.equal(result.status,'preview-ready');
 assert.equal(result.metrics.overlapPairs,0);
 const rubble=result.instances.filter(i=>i.kind==='rubble');
 assert.ok(result.metrics.rubbleRejected>0);
 assert.ok(result.metrics.rubbleCandidates>0);
 const bodyEnd=result.core[0].first*10;
 for(const r of result.rubbleSeats){
   const stone=rubble.find(i=>i.sourceId===r.sourceId);
   assert.equal(Boolean(stone),r.supported);
   if(!stone)continue;
   const contacts=[];
   for(const p of r.samples){
     const within=[];
     for(let k=stone.first*10;k<(stone.first+stone.count)*10;k+=30){
       const v=height(mesh,k,p.x,p.y); if(v!==null)within.push(v);
     }
     const bottom=Math.min(...within),top=Math.max(...within);
     let supporting=5;
     for(let k=0;k<bodyEnd;k+=30)if(mesh[k+5]>.06){
       const z=height(mesh,k,p.x,p.y);if(z!==null&&z<=top-.00798)supporting=Math.max(supporting,z);
     }
     contacts.push(Number.isFinite(bottom)&&top-bottom>.0119&&supporting>=bottom-.000075);
   }
   assert.equal(contacts[0],true,stone.sourceId);
   assert.ok(contacts.filter(Boolean).length>=4,stone.sourceId);
 }
 assert.ok(['rubble-19--1','rubble-19-0'].some(id=>!rubble.some(i=>i.sourceId===id)),'expected centreline floating fragment removal');
 assert.equal(result.metrics.crestZ,6.2192);
 assert.ok(result.instances.every(i=>result.prototypes.some(p=>p.key===i.prototypeKey)));
 console.log(JSON.stringify({candidates:result.metrics.rubbleCandidates,rejected:result.metrics.rubbleRejected,retained:rubble.map(i=>i.sourceId)}));
});

test('triangle intersections accept a real body/ground bed and reject a display-only or distant floor',()=>{
 const tri=(d,a,b,c)=>{for(const p of [a,b,c])d.push(...p,0,0,1,.3,.3,.3,0);};
 const plane=(d,z)=>{tri(d,[0,0,z],[1,0,z],[1,1,z]);tri(d,[0,0,z],[1,1,z],[0,1,z]);};
 const model=[];plane(model,1);plane(model,1.08);
 const piece={a:[0,0],t:[1,0],inward:[0,1],w:1,depth:1};
 const fittedBody=[];plane(fittedBody,1.006);
 assert.ok(measureRubbleSeat(model,0,12,piece,rubbleBearingIndex(fittedBody,6,()=>0)).supported);
 assert.ok(measureRubbleSeat(model,0,12,piece,rubbleBearingIndex([],0,()=>1.008)).supported);
 // Even a contact plane perfectly in place is ignored if it lies outside fitted body (e.g. display hearting).
 assert.equal(measureRubbleSeat(model,0,12,piece,rubbleBearingIndex(fittedBody,0,()=>.80)).supported,false);
 assert.equal(measureRubbleSeat(model,0,12,piece,rubbleBearingIndex([],0,()=>.998)).supported,false);
});
