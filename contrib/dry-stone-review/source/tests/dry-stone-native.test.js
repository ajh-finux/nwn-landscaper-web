// SPDX-License-Identifier: MIT
import './browser.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync, writeFileSync} from 'node:fs';
const {Area}=await import('../js/area.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
const {DRY_STONE}=await import('../js/dry-stone-profile.js');
const {encodeCourse,prepareDryStoneNative}=await import('../js/dry-stone-native.js');

const worker=new URL('../js/dry-stone-worker.js',import.meta.url);
const realFit=request=>{
    let result;
    const self={postMessage:v=>{result=v;}};
    const context=vm.createContext({self,performance,importScripts:p=>vm.runInContext(readFileSync(new URL(p,worker),'utf8'),context)});
    vm.runInContext(readFileSync(worker,'utf8'),context);
    self.onmessage({data:{requestId:1,...request}});
    return result;
};
const fixture=()=>{
    const a=Area.create('agapqa',5,'flat',5), doc=new CanvasDocument(a);
    const anchors=[{x:13.865,y:19.865},{x:26.135,y:19.865}];
    doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{
        id:'agapqa-flat',base:null,version:'v1',anchors,featureKind:'palisade',authoringOnly:true,layerId:'palisades',
        profile:{dryStone:{...DRY_STONE,gate:{choice:'wall-field',fraction:.5}}}}});
    return a;
};
test('export uses the worker fit and leaves the physical gate opening empty',async()=>{
    const a=fixture();
    const p=await prepareDryStoneNative(a,realFit);
    assert.equal(p.revision,1);
    assert.equal(p.walls.length,1);
    assert.equal(p.walls[0].id,'agapqa-flat');
    assert.equal(p.walls[0].courses.length,2);
    assert.deepEqual(a.things.map(t=>t.blueprint),['fx_dwga_jambs','fx_dwga_oak']);
    for(const [i,c] of p.walls[0].courses.entries()){
        const b=Buffer.from(c.vertices,'base64');
        assert(b.length>1e6);
        for(let j=0;j<b.length;j+=15){
            const x=b.readFloatLE(j);
            assert(i ? x>21.15 : x<18.85);
        }
    }
    if(process.env.WALL_PROBE_OUT){
        const source=a.toJSON({exactObjects:true});
        const extra={palette:a.palette,things:a.things,groups:a.groups,paintCurves:a.paintCurves,dryStoneNative:p};
        const body=Buffer.concat([Buffer.from(a.heights.buffer),Buffer.from(a.materials.buffer),Buffer.from(JSON.stringify(extra))]);
        writeFileSync(process.env.WALL_PROBE_OUT+'/agapqa.request',body);
        writeFileSync(process.env.WALL_PROBE_OUT+'/agapqa.json',JSON.stringify(source));
    }
});
test('incomplete spans and edits made during fitting fail closed',async()=>{
    const a=fixture(), vertices=new Float32Array(30);
    assert.throws(()=>encodeCourse(vertices,{first:1,count:3,points:[[1,2],[3,4]]},[0,0]),/incomplete/);
    await assert.rejects(prepareDryStoneNative(a,()=>{
        a.heights[0]+=1;
        return {status:'preview-ready',vertices:new Float32Array(60),
            courseSpans:[{first:0,count:3,points:[[1,2],[2,2]]},{first:3,count:3,points:[[4,2],[5,2]]}]};
    }),/changed during fitting/);
});

test('a straight attached-gate wall longer than 23 m reaches the real E04 fitter without a length cap',()=>{
    const a=Area.create('longgate',5,'flat',5),doc=new CanvasDocument(a);
    const anchors=[{x:7.73,y:20},{x:32.27,y:20}];
    const profile={dryStone:{...DRY_STONE,gate:{choice:'wall-field',fraction:.5}}};
    doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{id:'long-gate',base:null,version:'v1',
        anchors,featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile}});
    // Same worker and pinned solver as the browser preview. The export has
    // an independent byte budget; do not turn that into a wall-length cap.
    return import('../js/dry-stone-profile.js').then(async({dryStoneRequest})=>{
        const {SPACING}=await import('../js/area.js');
        const req=dryStoneRequest(a,anchors,false,profile.dryStone,'long-gate',SPACING);
        assert(req.spec.points.at(-1)[0]>23);
        const result=realFit(req);
        assert.equal(result.status,'preview-ready',JSON.stringify(result.findings));
        assert.equal(result.courseSpans.length,2);
    });
});
