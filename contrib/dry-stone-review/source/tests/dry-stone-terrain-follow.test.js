// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import './browser.js';
const {Area,SPACING}=await import('../js/area.js');
const {DRY_STONE,dryStoneRequest}=await import('../js/dry-stone-profile.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
const url = new URL('../js/dry-stone-worker.js',import.meta.url);
function workerRunner() {
    let out;
    const self={postMessage:r=>{out=r;}};
    const ctx=vm.createContext({self,performance,importScripts:p=>vm.runInContext(readFileSync(new URL(p,url),'utf8'),ctx)});
    vm.runInContext(readFileSync(url,'utf8'),ctx);
    return req=>{self.onmessage({data:{requestId:1,...req}});return out;};
}

test('one wall follows end-to-end grade over several bends without scaling stones or moving terrain', {timeout:120000}, () => {
    const flat=Area.create('gradeflat',3,'flat',5), map=Area.create('gradebend',3,'flat',5);
    const anchors=[[7,12],[9,12.25],[11,12.2],[13,11.85],[15,12]].map(([x,y])=>({x,y}));
    const grade=(x,y)=>5+(x-7)*.22+(y-12)*.12+Math.sin((x-7)*.32)*.07;
    for (let j=0;j<map.ny;j++) for (let i=0;i<map.nx;i++) map.heights[j*map.nx+i]=grade(i*SPACING,j*SPACING);
    const before=map.heights.slice(), fit=workerRunner();
    const build=a=>fit(dryStoneRequest(a,anchors,false,DRY_STONE,'grade-wall',SPACING));
    const a=build(flat), b=build(map);
    assert.equal(a.status,'preview-ready',JSON.stringify(a.findings));
    assert.equal(b.status,'preview-ready',JSON.stringify(b.findings));
    assert.equal(b.metrics.terrainFollow,true);
    assert.ok(b.metrics.terrainMaxZ-b.metrics.terrainMinZ>1.5);
    assert.equal(b.courseSpans.length,1);
    assert.equal(a.instances.length,b.instances.length);
    assert.equal(b.vertices.length,a.vertices.length);
    let min=Infinity,max=-Infinity;
    for(let i=0;i<b.instances.length;i++){
        const stone=b.instances[i], control=a.instances[i];
        assert.equal(stone.sourceId,control.sourceId);
        assert.deepEqual(Array.from(stone.origin.slice(0,2)),Array.from(control.origin.slice(0,2)));
        const dz=stone.origin[2]-control.origin[2];
        min=Math.min(min,dz);max=Math.max(max,dz);
        for(let j=stone.first;j<stone.first+stone.count;j++){
            assert.equal(a.vertices[j*10],b.vertices[j*10]);
            assert.equal(a.vertices[j*10+1],b.vertices[j*10+1]);
            assert.ok(Math.abs((b.vertices[j*10+2]-a.vertices[j*10+2])-dz)<2e-6,'rigid Z translation');
        }
    }
    assert.ok(max-min>1.5);
    const doc=new CanvasDocument(map), cfg={type:'brush',tool:'paint',radius:.5,strength:1,
        curve:{id:'grade-wall',base:null,version:'first',authoringOnly:true,featureKind:'palisade',layerId:'palisades',profile:{dryStone:DRY_STONE},anchors}};
    assert.equal(doc.apply(cfg).changed,true);
    assert.deepEqual(map.heights,before);
    assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(map.toJSON()))).paintCurves[0].anchors,anchors);
    assert.equal(doc.apply({type:'undo'}).changed,true);
    assert.equal(map.paintCurves.length,0);
    console.log(`Real E04: ${b.metrics.lengthM.toFixed(2)} m guide, ${b.instances.length} rigid pieces, ${(max-min).toFixed(2)} m local vertical variation.`);
});
