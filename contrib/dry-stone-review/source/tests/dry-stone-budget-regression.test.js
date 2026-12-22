// SPDX-License-Identifier: MIT
// Run from the pinned web tree: node --test tests/dry-stone-budget-regression.test.js
import './browser.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const {Area}=await import('../js/area.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
const {DRY_STONE}=await import('../js/dry-stone-profile.js');
const {prepareDryStoneNative}=await import('../js/dry-stone-native.js');
const {areaRequest,initExport}=await import('../js/export.js');
const worker=new URL('../js/dry-stone-worker.js',import.meta.url);
const LIMIT=40*2**20, REQUEST=64*2**20;
const choices=['wall-field','wall-garden','wall-iron','wall-arch-timber','wall-arch-iron'];
const realFit=request=>{
    let result;
    const self={postMessage:v=>{result=v;}};
    const context=vm.createContext({self,performance,importScripts:p=>vm.runInContext(readFileSync(new URL(p,worker),'utf8'),context)});
    vm.runInContext(readFileSync(worker,'utf8'),context);
    self.onmessage({data:{requestId:1,...request}});
    assert.equal(result.status,'preview-ready',JSON.stringify(result.findings));
    return result;
};
const fixture=(n=1)=>{
    const a=Area.create('lgateqa',8,'flat',8),doc=new CanvasDocument(a);
    for(let i=0;i<n;i++){
        const y=12+i*12;
        const r=doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{id:`longgate-${i}`,base:null,version:'v1',
            anchors:[{x:15,y},{x:45,y}],featureKind:'palisade',authoringOnly:true,layerId:'palisades',
            profile:{dryStone:{...DRY_STONE,gate:{choice:choices[i],fraction:.5}}}}});
        assert(r.changed);
    }
    assert.equal(a.things.length,n*2);
    return a;
};
let open;
initExport({area:()=>open,readOnly:()=>false});
const bodyOf=(a,p)=>{
    open=a;
    const {query,body}=areaRequest({dryStoneNative:p});
    assert.equal(new URLSearchParams(query).get('fittedWalls'), p === undefined ? null : '1');
    assert.equal(new URLSearchParams(areaRequest().query).has('fittedWalls'), false);
    assert.match(new URLSearchParams(query).get('name'),/^[a-z0-9_]{1,9}$/);
    return body;
};
const bytesOf=w=>w.courses.reduce((n,c)=>n+Buffer.from(c.vertices,'base64').length,0);
test('five real 30 m gate walls fit the aggregate budget and ordinary UI body',async()=>{
    const a=fixture(5), p=await prepareDryStoneNative(a,realFit);
    assert.equal(p.walls.length,5);
    const sizes=p.walls.map(bytesOf);
    assert(sizes.every(n=>n>5*2**20),'each exceeds the old raw cap');
    assert(sizes.reduce((x,y)=>x+y,0)<=LIMIT);
    for(const w of p.walls){
        assert.equal(w.courses.length,2);
        for(const [side,c] of w.courses.entries()){
            const b=Buffer.from(c.vertices,'base64');
            for(let j=0;j<b.length;j+=15){const x=b.readFloatLE(j);assert(side?x>=31.15-0.001:x<=28.85+0.001);}
        }
    }
    const full=bodyOf(a,p), empty=bodyOf(a,undefined);
    assert(full.byteLength>8*2**20 && full.byteLength<=REQUEST);
    console.log(JSON.stringify({sizes,raw:sizes.reduce((x,y)=>x+y,0),request:full.byteLength,nonNative:empty.byteLength,choices}));
    // Same actual worker and serializer, separate one-wall export using the first gate.
    const single=fixture(), one=await prepareDryStoneNative(single,realFit);
    const singleBody=bodyOf(single,one);
    assert(bytesOf(one.walls[0])>5*2**20 && singleBody.byteLength>8*2**20 && singleBody.byteLength<=REQUEST);
    console.log(JSON.stringify({singleRaw:bytesOf(one.walls[0]),singleRequest:singleBody.byteLength}));
});
test('aggregate overflow is rejected before encoding the offending wall',async()=>{
    const a=fixture(2);
    // Both individual fits are under the cap. The second would exceed the
    // aggregate cap after the first (90 bytes). It must fail before encoding.
    let calls=0, read=false;
    const count=Math.floor(LIMIT/45)*3;
    assert(count*15<=LIMIT && count*15+90>LIMIT);
    await assert.rejects(prepareDryStoneNative(a,()=>{
        if(++calls===1)return {status:'preview-ready',vertices:new Float32Array(60),
            courseSpans:[{first:0,count:3,points:[[0,0],[1,0]]},{first:3,count:3,points:[[2,0],[3,0]]}]};
        return {status:'preview-ready',vertices:new Proxy({length:count*10},{get(t,k){if(k==='length')return t.length;read=true;throw Error('encoded oversized geometry');}}),
            courseSpans:[{first:0,count:3,points:[[0,0],[1,0]]},{first:3,count:count-3,points:[[2,0],[3,0]]}]};
    }),/exceed the export request budget/);
    assert.equal(calls,2);assert.equal(read,false);
});
