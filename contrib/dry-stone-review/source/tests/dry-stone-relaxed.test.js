// SPDX-License-Identifier: MIT
import './browser.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const {Area,SPACING}=await import('../js/area.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
const {DRY_STONE,dryStoneRequest}=await import('../js/dry-stone-profile.js');
const {dryStonePath,validateDryStoneGuide}=await import('../js/dry-stone-path.js');
const {dryStoneFeaturePlacement,verifyDryStoneGate}=await import('../js/wall-accessories.js');
const {prepareDryStoneNative,dryStoneNativeRestriction}=await import('../js/dry-stone-native.js');
const pts=(...p)=>p.map(([x,y])=>({x,y}));
const straight=pts([10,20],[25,20]);
const curve=pts([5,19.3],[8,20],[12,20],[17,20],[22,20],[26,20],[29,20.7]);
const loop=pts([15,12],[17,12],[19,12],[22,13.5],[23.5,16],[22,18.5],[19,20],[17,20],[15,20],[13,20],[11,20],[8,18.5],[6.5,16],[8,13.5],[11,12],[13,12]);
const station=(anchors,p,closed=false)=>dryStonePath(anchors,closed).project(p).fraction;
const gate=(fraction=.5,choice='wall-field')=>({choice,fraction});
const area=()=>Area.create('relaxed',5,'flat',5);
const profile=(g=gate(),overrides={})=>({...DRY_STONE,gate:g,...overrides});
const record=(anchors,p,closed=false)=>({id:'relaxed',anchors,closed,profile:{dryStone:p}});
function save(a,r,version='v1',base=null,d=new CanvasDocument(a)){
    const {closed,...design}=r;
    return d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{...design,...(closed&&{closed:true}),base,version,featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile:r.profile}});
}
const worker=new URL('../js/dry-stone-worker.js',import.meta.url);
function fit(req){let result;const self={postMessage:r=>result=r};const context=vm.createContext({self,performance,importScripts:p=>vm.runInContext(readFileSync(new URL(p,worker),'utf8'),context)});vm.runInContext(readFileSync(worker,'utf8'),context);self.onmessage({data:{requestId:1,...req}});return result;}
function realPreview(a,r){
    const req=dryStoneRequest(a,r.anchors,r.closed,r.profile.dryStone,r.id,SPACING),out=fit(req);
    assert.equal(out.status,'preview-ready',JSON.stringify(out.findings));
    assert.equal(out.courseSpans.length,req.courses.length);
    assert(out.vertices.every(Number.isFinite));
    console.log('Real E04',r.closed?'closed':r.anchors.length>2?'curved':'straight',r.profile.dryStone.exposedHeightFt+'ft',req.courses.length+' courses',out.vertices.length/30+' triangles',out.metrics.crestZ+' m crest');
    return {req,out};
}
test('different seed, precision and coping style pass the real worker and native packet preparation',{timeout:120000},async()=>{
    const a=area(),r=record(straight,profile(gate(),{seed:1337,sloppyBuilding:25,copingStyle:'thin-pointed'}));
    save(a,r);const p=await prepareDryStoneNative(a,fit);assert.equal(p.walls[0].courses.length,2);
    console.log('Varied profile native packet:',p.walls[0].courses.map(c=>Buffer.from(c.vertices,'base64').length/45).reduce((n,m)=>n+m,0),'triangles');
});
test('sloping masonry away from a surveyed level gate works without changing terrain',{timeout:120000},async()=>{
    const a=area();for(let j=0;j<a.ny;j++)for(let i=0;i<a.nx;i++)a.heights[j*a.nx+i]=5+Math.max(0,15-i*SPACING)*.04;
    const before=a.heights.slice(),r=record(straight,profile());save(a,r);
    const p=await prepareDryStoneNative(a,fit);assert.equal(p.walls[0].courses.length,2);assert.deepEqual(a.heights,before);
    assert.equal(verifyDryStoneGate(a,a.paintCurves[0]).length,2);
    const req=dryStoneRequest(a,straight,false,r.profile.dryStone,'relaxed',SPACING);
    assert(req.courses.every(c=>c.followTerrain && c.crestDatum===undefined));
    console.log('Slope native packet:',p.walls[0].courses.map(c=>Buffer.from(c.vertices,'base64').length/45).reduce((n,m)=>n+m,0),'triangles');
    a.heights[a.sampleAt(17.5,20).j*a.nx+a.sampleAt(17.5,20).i]+=.1;
    assert.equal((await prepareDryStoneNative(a,fit)).walls[0].courses.length,2);
});
test('a new gate can be saved on sloped ground without flattening it', async()=>{
    const a=area(),r=record(straight,profile());
    for(let j=0;j<a.ny;j++)for(let i=0;i<a.nx;i++)a.heights[j*a.nx+i]=5+i*SPACING*.025;
    const before=a.heights.slice();
    save(a,r);
    assert.equal(verifyDryStoneGate(a,a.paintCurves[0]).length,2);
    assert.deepEqual(a.heights,before);
    const {out}=realPreview(a,r);
    assert.equal(out.courseSpans.length,2);
    assert.equal(dryStoneNativeRestriction(a.paintCurves[0],a),'');
});
test('curved guide retains original anchors and stable gate identities; actual fit has two courses',{timeout:120000},async()=>{
    const a=area(),fraction=station(curve,{x:17,y:20}),r=record(curve,profile(gate(fraction)));
    const d=new CanvasDocument(a);save(a,r,'v1',null,d);
    const ids=a.things.map(t=>t.id),before=structuredClone(a.toJSON({exactObjects:true}));
    const {req,out}=realPreview(a,r);assert(req.courses.every(c=>!c.closed&&c.pathPoints.length>3));assert.equal(out.courseSpans.length,2);
    assert.deepEqual(a.paintCurves[0].anchors,curve);
    assert.equal(dryStoneNativeRestriction(a.paintCurves[0],a).startsWith('Curved and closed'),true);
    await assert.rejects(prepareDryStoneNative(a,fit),/Curved and closed/);
    save(a,record(curve,profile(gate(fraction+.025))),'v2','v1',d);assert.deepEqual(a.things.map(t=>t.id),ids);
    d.apply({type:'undo'});assert.deepEqual(a.toJSON({exactObjects:true}),before);
    d.apply({type:'redo'});assert.deepEqual(a.things.map(t=>t.id),ids);
    const b=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));assert.equal(verifyDryStoneGate(b,b.paintCurves[0]).length,2);
});
test('closed seam is a valid station, circular courses sorted physically, no artificial seam gap',async()=>{
    const a=area(),p={...DRY_STONE,features:[{id:'seam',...gate(0)},{id:'far',...gate(station(loop,{x:15,y:20},true),'wall-iron')}]};
    const r=record(loop,p,true),plan=dryStoneFeaturePlacement(a,r);assert.equal(plan.courses.length,2);assert.equal(plan.features[0].fraction,0);
    assert.deepEqual(plan.courses[0][0],plan.features[0].gap[1]);assert.deepEqual(plan.courses[1].at(-1),plan.features[0].gap[0]);
    assert(plan.courses.every(c=>c.length>3));save(a,r);assert.equal(verifyDryStoneGate(a,a.paintCurves[0]).length,4);
    const req=dryStoneRequest(a,loop,true,p,'relaxed',SPACING);assert(req.courses.every(c=>!c.closed&&c.pathPoints.length>3));
    await assert.rejects(prepareDryStoneNative(a,fit),/Curved and closed/);
});
test('all supported wall heights, weather and overgrowth reach authoring without a stock-profile equality check',async()=>{
    for(const h of [2,3,4,6]){
        const a=area(),r=record(straight,profile(gate(),{exposedHeightFt:h,seed:8,sloppyBuilding:0,copingStyle:'thin-pointed'}));
        save(a,r);assert.equal(verifyDryStoneGate(a,a.paintCurves[0]).length,2);
        const req=dryStoneRequest(a,straight,false,r.profile.dryStone,'relaxed',SPACING);assert.equal(req.courses[0].exposedHeightFt,h);
        if(h!==4)await assert.rejects(prepareDryStoneNative(a,fit),/Non-stock gate/);
    }
    const a=area(),r=record(straight,profile(gate(),{deterioration:20,overgrowth:30}));save(a,r);
    const req=dryStoneRequest(a,straight,false,r.profile.dryStone,'relaxed',SPACING);assert(req.appearance>0);assert.equal(req.overgrowth,.3);
    await assert.rejects(prepareDryStoneNative(a,fit),/weathering and overgrowth/);
});
test('tight bend, short wall, and triangles crossing an aperture are refused',()=>{
    const a=area(),tight=pts([10,10],[20,20],[10,30]);
    assert.throws(()=>dryStoneFeaturePlacement(a,record(tight,profile())),/seat|bend/);
    assert.throws(()=>dryStoneFeaturePlacement(a,record(pts([10,20],[14,20]),profile())),/enough masonry/);
    const ctx=vm.createContext({});vm.runInContext(readFileSync(new URL('../js/dry-stone-clearance.js',import.meta.url),'utf8'),ctx);
    assert(vm.runInContext('dryStoneOpeningIntersects([[-2,-1],[2,-1],[0,3]],{centre:[0,0],bearing:0,half:1.15,back:-.45,front:1.8})',ctx));
    assert(!vm.runInContext('dryStoneOpeningIntersects([[-3,-1],[-2,-1],[-2,3]],{centre:[0,0],bearing:0,half:1.15,back:-.45,front:1.8})',ctx));
});

test('real closed-wall mesh fits two gates on opposite straight portions including the seam',{timeout:180000},()=>{
    const a=area(),p={...DRY_STONE,features:[{id:'seam',...gate(0)},{id:'far',...gate(station(loop,{x:15,y:20},true),'wall-iron')}]};
    const r=record(loop,p,true);save(a,r);const {out}=realPreview(a,r);assert.equal(out.courseSpans.length,2);
});
test('non-stock heights produce actual previews with no model scaling',{timeout:120000},()=>{
    const a=area(),anchors=pts([10,20],[22.27,20]);
    for(const h of [2,3,6]){
        const r=record(anchors,profile(gate(),{exposedHeightFt:h})),{out}=realPreview(a,r);
        assert(Math.abs(out.metrics.crestZ-(5+h*.3048))<1e-7);
    }
});

test('splitting a wall into courses cannot conceal a crossing of the original guide',()=>{
    const cross=pts([6,6],[30,30],[6,30],[30,6]);
    assert.throws(()=>validateDryStoneGuide(dryStonePath(cross)),/crosses itself/);
    assert.doesNotThrow(()=>validateDryStoneGuide(dryStonePath(curve)));
    assert.doesNotThrow(()=>validateDryStoneGuide(dryStonePath(loop,true)));
});

test('wall guide line hits retain valid anchor indices for editor curvePoint', async () => {
    const {curvePoint} = await import('../js/paint-curve.js');
    for (const [anchors, closed] of [[straight,false],[curve,false],[loop,true]]) {
        const {samples} = dryStonePath(anchors,closed);
        for (let i = 1; i < samples.length; i++) {
            const end = samples[i], prev = samples[i-1];
            const start = end.segment === prev.segment ? prev.t : 0;
            const point = curvePoint(anchors,end.segment,(start+end.t)/2,closed);
            assert(Number.isFinite(point.x) && Number.isFinite(point.y));
        }
    }
});
