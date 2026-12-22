// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import './browser.js';
const {Area, SPACING}=await import('../js/area.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
import {DRY_STONE,dryStoneRequest,dryStoneSettings} from '../js/dry-stone-profile.js';
import {applyDryStoneWeather,degradationAmounts,dryStoneWeedCards,seamMoss,dryStoneContactMask} from '../js/dry-stone-weather.js';
import {sampleOvergrowth} from '../js/ground-overgrowth.js';
import {dryStoneUV} from '../js/dry-stone-uv.js';
const {buildWall}=createRequire(import.meta.url)('../vendor/dry-stone-e04/landscaper_adapter.js');
const fixtures=[ [{x:5,y:8},{x:7,y:8},{x:9,y:8}], [{x:5,y:8},{x:7,y:9},{x:9,y:8.2}] ];
test('weather-only threshold, retained full structural range and explicit legacy behavior',()=>{
 for(const d of [0,16,33])assert.equal(degradationAmounts(d,'weather-first').structural,0);
 assert.equal(degradationAmounts(33,'weather-first').appearance,1);
 assert.ok(degradationAmounts(34,'weather-first').structural>0);
 assert.deepEqual(degradationAmounts(100,'weather-first'),{appearance:1,structural:100});
 const old={exposedHeightFt:4,seed:2,deterioration:42};
 assert.equal(dryStoneSettings(old).degradationModel,'legacy-structure');
 assert.deepEqual(degradationAmounts(42,'legacy-structure'),{appearance:0,structural:42});
});
for(const [i,anchors] of fixtures.entries())test((i?'pointed curved':'broad straight')+' appearance does not move stones, then maximum permits removal',()=>{
 const area=Area.create('dryweather',3,'flat',5), copingStyle=i?'thin-pointed':'broad';
 const request=d=>dryStoneRequest(area,anchors,false,{...DRY_STONE,deterioration:d,copingStyle},'weather01',SPACING);
 const [zero,half,full,last]=[0,16,33,100].map(request);
 assert.deepEqual(zero.spec,half.spec);assert.deepEqual(zero.spec,full.spec);
 const base=buildWall(zero.spec,()=>5), broken=buildWall(last.spec,()=>5);
 assert.equal(base.status,'preview-ready',JSON.stringify(base.findings));
 assert.equal(broken.status,'preview-ready',JSON.stringify(broken.findings));
 assert.ok(broken.metrics.units<base.metrics.units);
 const vertices=base.wallMesh.data, original=vertices.slice(),instances=base.instances, ground=new Float32Array(vertices.length/10).fill(5);
 const make=(amount,overgrowth=0)=>{const {tint}=dryStoneUV(vertices,instances);const weeds=applyDryStoneWeather({vertices,instances,ground,tint,appearance:amount.appearance,overgrowth,terrainAt:()=>5,seed:amount.spec.seed});return {tint,weeds};};
 const before=make(zero), mid=make(half), end=make(full);
 assert.equal(before.weeds.length,0);assert.equal(end.weeds.length,0);
 assert.notDeepEqual(mid.tint,before.tint);assert.notDeepEqual(end.tint,mid.tint);
 assert.deepEqual(end,make(full));assert.deepEqual(vertices,original);
 const cleanWeeds=make(zero,1), dirtyWeeds=make(full,1);
 assert.ok(cleanWeeds.weeds.length>0);assert.deepEqual(cleanWeeds.weeds,dirtyWeeds.weeds);assert.deepEqual(cleanWeeds.tint,before.tint);
 assert.ok(cleanWeeds.weeds.every(w=>w.z===5&&w.size<=.215));
 assert.equal(dryStoneWeedCards(cleanWeeds.weeds).position.length/9,4*cleanWeeds.weeds.length);
});
test('legacy weather model and new slope-independent options survive persistence/undo',()=>{
 const area=Area.create('dryweather',3,'flat',5), doc=new CanvasDocument(area), cmd={type:'brush',tool:'paint',radius:.5,strength:1};
 const saved={id:'weather01',base:null,version:'v1',anchors:fixtures[0],featureKind:'palisade',layerId:'palisades',authoringOnly:true,profile:{dryStone:{deterioration:42}}};
 assert.equal(doc.apply({...cmd,curve:saved}).changed,true);
 assert.equal(area.paintCurves[0].profile.dryStone.degradationModel,'legacy-structure');
 assert.equal(doc.apply({...cmd,curve:{...saved,version:'v2',base:'v1',profile:{dryStone:{...DRY_STONE,deterioration:33,copingStyle:'thin-pointed',overgrowth:62}}}}).changed,true);
 const reopen=Area.fromJSON(JSON.parse(JSON.stringify(area.toJSON({exactObjects:true}))));
 assert.equal(reopen.paintCurves[0].profile.dryStone.degradationModel,'weather-first');
 assert.equal(reopen.paintCurves[0].profile.dryStone.copingStyle,'thin-pointed');
 assert.equal(reopen.paintCurves[0].profile.dryStone.overgrowth,62);
 assert.equal(doc.apply({type:'undo'}).changed,true);
 assert.equal(area.paintCurves[0].profile.dryStone.degradationModel,'legacy-structure');
 assert.equal(area.paintCurves[0].profile.dryStone.overgrowth,0);
});

test('moss starts in seeded seams, grows toward faces without painting empty core or isolated edges',()=>{
 const v=(x,y,z)=>[x,y,z,0,-1,0,.5,.5,.5,.5];
 const vertices=Float32Array.from([v(0,0,.1),v(.2,0,.1),v(.2,0,.18),v(.22,0,.1),v(.42,0,.1),v(.22,0,.18)].flat());
 const d=dryStoneContactMask(vertices,[{first:0,count:3,kind:'body'},{first:3,count:3,kind:'body'}],new Float32Array(6));
 assert.ok(d[1]<.001 && d[3]<.001 && d[0]>.15 && d[4]>.15);
 const early=8/33, mid=16/33;
 assert.ok(seamMoss(0,early,.78,.16)>0);
 assert.equal(seamMoss(.05,early,.78,.16),0);
 assert.ok(seamMoss(.05,1,.78,.16)>0);
 for(const x of [0,.008,.02,.05,.09,.15]){ const f=a=>seamMoss(x,a,.78,.16);assert.ok(f(early)<=f(mid)&&f(mid)<=f(1)); }
 assert.equal(seamMoss(.001,1,.21,.16),0);
});

test('weed roots sample outside both footing edges on curved sloping buried wall, no-data omitted',()=>{
 const anchors=fixtures[1],area=Area.create('dryweather',3,'flat',5);
 const slope=(x,y)=>5-.025*Math.max(0,x)-.018*Math.abs(y);
 const req=dryStoneRequest(area,anchors,false,{...DRY_STONE,exposedHeightFt:2,overgrowth:100,copingStyle:'thin-pointed'},'slope01',SPACING);
 const actual=buildWall(req.spec,slope);
 assert.equal(actual.status,'preview-ready',JSON.stringify(actual.findings));
 const vertices=actual.wallMesh.data,ground=Float32Array.from({length:vertices.length/10},(_,j)=>slope(vertices[j*10],vertices[j*10+1]));
 const args={vertices,instances:actual.instances,ground,tint:dryStoneUV(vertices,actual.instances).tint,appearance:0,overgrowth:1,seed:4217};
 const outputs=applyDryStoneWeather({...args,terrainAt:slope});
 assert.ok(outputs.some(p=>p.y<0)&&outputs.some(p=>p.y>1));
 assert.ok(outputs.every(p=>p.z===slope(p.x,p.y)&&p.z<=5));
 assert.deepEqual(applyDryStoneWeather({...args,terrainAt:()=>NaN}),[]);
 const cand=Array.from({length:14},(_,i)=>({id:'root'+i,x:i*2,y:0,outX:0,outY:i%2?1:-1}));
 assert.ok(sampleOvergrowth(cand,1,(_x,y)=>y,4217).every(p=>Math.abs(p.y)===.058&&p.z===p.y));
});
