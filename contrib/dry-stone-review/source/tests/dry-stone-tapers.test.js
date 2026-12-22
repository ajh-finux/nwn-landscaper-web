// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {planDryStoneTapers,setDryStoneTermination,validateDryStoneTerminations} from '../js/dry-stone-tapers.js';
const a=[[15,22],[25,22],[25,34],[40,34]].map(([x,y])=>({x,y}));
const p={cornerRadius:0,features:[{id:'gate-a',choice:'wall-field',fraction:5/37},{id:'gate-b',choice:'wall-field',fraction:29.5/37}]};
const both=()=>setDryStoneTermination(setDryStoneTermination(p,'start','taper-a'),'end','taper-b');
const plan=(profile,points=a,closed=false,shape='open-polyline')=>planDryStoneTapers(points,closed,shape,profile);
test('independent IDs, unchanged gate stations and JSON roundtrip',()=>{
    const q=both();assert.deepEqual(q.features,p.features);assert.equal(p.terminations,undefined);
    assert.deepEqual(plan(JSON.parse(JSON.stringify(q))).map(t=>[t.id,t.tip,t.axis]),[['taper-a',[15,22],[1,0]],['taper-b',[40,34],[-1,0]]]);
    assert.equal(setDryStoneTermination(q,'start','different').terminations[0].id,'taper-a');
    assert.deepEqual(setDryStoneTermination(q,'end',null).terminations,[q.terminations[0]]);
    assert.deepEqual(q.terminations.map(t=>t.id),['taper-a','taper-b']);
});
test('reject closed, rounded, short leg, overlap and duplicate identities',()=>{
    const q=both();assert.throws(()=>plan(q,a,true),/sharp open/);
    assert.throws(()=>plan({...q,cornerRadius:1}),/sharp open/);
    assert.throws(()=>plan(q,[{x:15,y:22},{x:17,y:22},...a.slice(2)]),/straight full-height/);
    assert.throws(()=>plan({...q,features:[{id:'g',choice:'wall-field',fraction:2/37}]}),/overlaps/);
    assert.throws(()=>plan({...q,features:[{id:'taper-a',choice:'wall-field',fraction:.5}]}),/Duplicate/);
    assert.throws(()=>validateDryStoneTerminations([q.terminations[0],{...q.terminations[0],id:'other'}]),/duplicated/);
});
test('two tapered ends preserve a full-height middle and reject nearby return leg',()=>{
    const q={...both(),features:[]};assert.throws(()=>plan(q,[{x:0,y:0},{x:4,y:0}]),/full-height wall body/);
    assert.throws(()=>plan(q,[[0,0],[5,0],[5,.6],[0,.6]].map(([x,y])=>({x,y}))),/another wall leg/);
});
const ctx=vm.createContext({});vm.runInContext(readFileSync(new URL('../js/dry-stone-taper-mesh.js',import.meta.url),'utf8'),ctx);
const v=(x,y,z)=>[x,y,z,0,0,1,.4,.5,.6,7];
const tri=(x,z)=>[...v(x,0,z),...v(x,.2,z),...v(x+.1,0,z)];
test('actual worker deformation helper changes terminal z only, on slope and at both ends',()=>{
    const mesh=new Float32Array([...tri(0,4),...tri(1.56,4),...tri(4,4),...tri(9.8,4),...tri(10,2)]);
    const before=mesh.slice(),spans=[{first:0,count:6},{first:6,count:3},{first:9,count:6}];
    ctx.applyDryStoneTapers(mesh,spans,[{end:'start',tip:[0,0],axis:[1,0],length:1.56},{end:'end',tip:[10,0],axis:[-1,0],length:1.56}],(x)=>3+.02*x);
    assert.ok(mesh[2]<3.1);assert.equal(mesh[32],4);assert.equal(mesh[62],4);assert.ok(mesh[92]<3.5);assert.equal(mesh[122],2);
    for(let i=0;i<mesh.length;i+=10)for(const j of [0,1,6,7,8,9])assert.equal(mesh[i+j],before[i+j]);
    assert.ok(mesh.every(Number.isFinite));
});
test('reject absent terminal masonry or unsurveyed terrain',()=>{
    const spans=[{first:0,count:3}],tapers=[{end:'start',tip:[0,0],axis:[1,0],length:1.56}];
    assert.throws(()=>ctx.applyDryStoneTapers(new Float32Array(tri(4,4)),spans,tapers,()=>3),/no masonry/);
    assert.throws(()=>ctx.applyDryStoneTapers(new Float32Array(tri(0,4)),spans,tapers,()=>NaN),/surveyed/);
});

test('patched classic worker emits fitted taper IDs and preserves independent course spans (stub solver)',()=>{
    let result;
    const source=new URL('../js/dry-stone-worker.js',import.meta.url);
    const c=vm.createContext({self:{postMessage:r=>{result=r;}}});
    c.importScripts=path=>{
        if(path.endsWith('/demo.js'))c.module.exports={};
        else if(path.endsWith('/landscaper_adapter.js'))c.module.exports={buildWall:part=>({status:'preview-ready',findings:[],metrics:{lengthM:4,units:1,overlapPairs:0},wallMesh:{data:new Float32Array(tri(part.points[0][0],4))},instances:[]})};
        else if(path.endsWith('dry-stone-clearance.js'))c.dryStoneVerifyOpenings=()=>{};
        else if(path.endsWith('dry-stone-mitres.js')){}
        else vm.runInContext(readFileSync(new URL(path,source),'utf8'),c);
    };
    vm.runInContext(readFileSync(source,'utf8'),c);
    const terrain={nx:21,ny:3,spacing:1,lowX:0,lowY:0,sizeX:20,sizeY:2,values:new Float32Array(63).fill(3)};
    const courses=[{points:[[0,0],[4,0]],featureId:'wall:part0'},{points:[[10,0],[14,0]],featureId:'wall:part1'}];
    c.self.onmessage({data:{requestId:19,spec:{},origin:[0,0],terrain,appearance:0,overgrowth:0,courses,tapers:[{id:'start-a',end:'start',tip:[0,0],axis:[1,0],length:1.56}]}});
    assert.equal(result.status,'preview-ready',JSON.stringify(result.findings));
    assert.deepEqual(Array.from(result.taperIds),['start-a']);
    assert.deepEqual(Array.from(result.courseSpans,s=>[s.first,s.count]),[[0,3],[3,3]]);
    assert.ok(result.vertices[2]<3.1);assert.equal(result.vertices[32],4);
});

test('an end post replaces a taper in the same slot and keeps identity through JSON', async ()=>{
    const {dryStoneNativeRestriction}=await import('../js/dry-stone-native.js');
    const pts=[{x:1,y:2},{x:3.4,y:2}];
    const taper=setDryStoneTermination({cornerRadius:0,exposedHeightFt:4},'end','first');
    const profile=setDryStoneTermination(taper,'end','second','wall-end-post');
    assert.deepEqual(validateDryStoneTerminations(JSON.parse(JSON.stringify(profile.terminations))),[{id:'first',choice:'wall-end-post',end:'end'}]);
    const [post]=planDryStoneTapers(pts,false,'open-polyline',profile,{compact:true});
    assert.deepEqual(post.tip,[3.4,2]); assert.deepEqual(post.axis,[-1,0]);
    assert.throws(()=>planDryStoneTapers(pts,false,'open-polyline',setDryStoneTermination(profile,'start','attached','wall-end-post'),{compact:true}),/attached end/);
    assert.match(dryStoneNativeRestriction({profile:{dryStone:profile}}),/native post collision/);
});
vm.runInContext(readFileSync(new URL('../js/dry-stone-post-mesh.js',import.meta.url),'utf8'),ctx);
test('post mesh has a full-width raised stone cap, a buried footing and bounded terrain checks',()=>{
    const post={id:'post',tip:[4,6],axis:[0,1],length:.46,height:1.2192};
    const {packed,instances}=ctx.dryStonePostMesh([post],x=>3+(x-4)*.1,9);
    assert.ok(packed.every(Number.isFinite));
    assert.ok(instances.length>5);
    assert.equal(instances[0].first,9);
    assert.equal(instances.at(-1).sourceId,'post:cap');
    const cap=packed.slice(-360), xs=cap.filter((v,i)=>i%10===0);
    assert.ok(Math.max(...xs)-Math.min(...xs)>1);
    assert.ok(Math.max(...cap.filter((v,i)=>i%10===2))>4.37);
    assert.ok(Math.min(...packed.filter((v,i)=>i%10===2))<2.95);
    assert.throws(()=>ctx.dryStonePostMesh([post],()=>NaN,0),/surveyed footing/);
    assert.throws(()=>ctx.dryStonePostMesh([post],x=>x,0),/too uneven/);
});
