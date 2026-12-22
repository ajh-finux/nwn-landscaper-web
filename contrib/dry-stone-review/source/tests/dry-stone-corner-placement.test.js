// SPDX-License-Identifier: MIT
import "./importmap.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import { planDryStoneCorner } from '../js/dry-stone-corner-placement.js';
import { planDryStoneTapers, setDryStoneTermination } from '../js/dry-stone-tapers.js';
import { dryStonePath } from '../js/dry-stone-path.js';
import { attachedWallFeatures } from '../js/dry-stone-features.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7, `${a} != ${b}`);
const w={anchors:[{x:20,y:20},{x:28,y:20}],shapePreset:'road',profile:{dryStone:{cornerRadius:0,features:[{id:'gate',choice:'wall-field',fraction:.5}]}}};
test('both angle tiles add one exact sharp leg; Space mirrors the approach',()=>{
  for(const side of [1,-1])for(const angle of [45,90]){
    const q=planDryStoneCorner(w,'end',angle,{x:28,y:20+side});
    const flipped=planDryStoneCorner(w,'end',angle,{x:28,y:20+side},true);
    assert.equal(q.shapePreset,'open-polyline');assert.deepEqual(q.anchors.slice(0,-1),w.anchors);
    near(Math.hypot(q.next.x-28,q.next.y-20),2.4);
    near(Math.atan2(q.next.y-20,q.next.x-28)*180/Math.PI,side*angle);
    near(q.next.y+flipped.next.y,40);
  }
});
test('prepending and appending preserve the original physical gate station',()=>{
  for(const end of ['start','end']){
    const q=planDryStoneCorner(w,end,45,{x:20,y:19});
    const guide=dryStonePath(q.anchors,false,q.shapePreset,0),g=attachedWallFeatures(q.dryStone)[0];
    assert.equal(g.id,'gate');
    const at=guide.at(guide.length*g.fraction);
    near(at.x,24);near(at.y,20);
  }
});
test('reject joined root and replace only the clicked end fitting',()=>{
  const j={...w,junctionStubOf:'host'};
  assert.throws(()=>planDryStoneCorner(j,'start',90,{x:20,y:19}),/joined/);
  for(const choice of ['wall-taper','wall-end-post']){
    const start=setDryStoneTermination({cornerRadius:0,exposedHeightFt:4},'start','other','wall-end-post');
    const before=setDryStoneTermination(start,'end','tip',choice);
    const wall={...w,profile:{dryStone:before}};
    const result=planDryStoneCorner(wall,'end',90,{x:28,y:21});
    assert.deepEqual(result.dryStone.terminations,[{id:'other',choice:'wall-end-post',end:'start'}]);
    assert.equal(before.terminations.length,2);
    assert.deepEqual(result.anchors.slice(0,-1),w.anchors);
  }
});
test('taper accepts a straight seat split with collinear waypoints and a compact T tip',()=>{
  const p=setDryStoneTermination({cornerRadius:0},'end','tip');
  const collinear=[{x:0,y:0},{x:3,y:0},{x:4,y:0},{x:5,y:0}];
  assert.equal(planDryStoneTapers(collinear,false,'open-polyline',p)[0].length,1.56);
  const t=[{x:20,y:20},{x:22.4,y:20}];
  assert.throws(()=>planDryStoneTapers(t,false,'open-polyline',p),/full-height/);
  near(planDryStoneTapers(t,false,'open-polyline',p,{compact:true})[0].length,1.2);
});
