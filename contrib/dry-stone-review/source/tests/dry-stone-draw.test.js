// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import './browser.js';
const { DRY_STONE, dryStoneSettings, dryStoneRequest } = await import('../js/dry-stone-profile.js');
const { Area, SPACING } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const fixture = () => Area.create('drydraw', 3, 'flat', 5);
const anchors = [{x:7,y:9},{x:10,y:9},{x:13,y:9}];
const command = {type:'brush', tool:'paint', radius:0.5, strength:1,
    curve:{id:'wall01',base:null,version:'v1',anchors, featureKind:'palisade',layerId:'palisades',authoringOnly:true,profile:{dryStone:DRY_STONE}}};

test('exact E04 worker converts the real terrain window, Z-only burial preserves piece count', () => {
    const bridge = new URL('../js/dry-stone-worker.js',import.meta.url);
    const output=[];
    const self={postMessage:(o)=>output.push(o)};
    const context = vm.createContext({self, performance, importScripts:(path)=>vm.runInContext(readFileSync(new URL(path,bridge),'utf8'),context)});
    vm.runInContext(readFileSync(bridge,'utf8'),context);
    const a=fixture();
    for(const height of [6,4,3,2]){
        const req=dryStoneRequest(a,anchors,false,{...DRY_STONE,exposedHeightFt:height},'wall01',SPACING);
        assert.ok(req.terrain.values.every(x=>x===5));
        self.onmessage({data:{requestId:height,...req}});
        const got=output.at(-1);
        assert.equal(got.status,'preview-ready',JSON.stringify(got.findings));
        assert.equal(got.requestId,height);
        assert.ok(Math.abs(got.metrics.crestZ-(5+0.3048*height))<1e-7);
        assert.equal(got.metrics.units,output[0].metrics.units);
        assert.equal(got.vertices.length,output[0].vertices.length);
    }
    const straight=[anchors[0],anchors[2]];
    const two=dryStoneRequest(a,straight,false,DRY_STONE,'wall01',SPACING);
    assert.equal(straight.length,2);
    assert.deepEqual(two.spec.points,[[0,0],[3,0],[6,0]]);
    self.onmessage({data:{requestId:8,...two}});
    assert.equal(output.at(-1).status,'preview-ready');
    assert.equal(output.at(-1).metrics.lengthM,6);
    assert.throws(()=>dryStoneRequest(a,straight,true,DRY_STONE,'wall01',SPACING),/3–20/);
    const bad=dryStoneRequest(a,anchors,false,DRY_STONE,'wall01',SPACING);
    bad.spec.points[1]=[0.01,0];
    self.onmessage({data:{requestId:9,...bad}});
    assert.equal(output.at(-1).status,'blocked');
    assert.equal(output.at(-1).vertices,undefined);
});

test('dry-stone authoring transaction round-trips, can undo, and does not place Things for an ungated wall', () => {
    const a=fixture(), doc=new CanvasDocument(a);
    const heights=Array.from(a.heights);
    assert.throws(()=>doc.apply({...command,curve:{...command.curve,generate:true}}),/fitted export/);
    const straight={...command,curve:{...command.curve,anchors:[anchors[0],anchors[2]]}};
    assert.equal(doc.apply(straight).changed,true);
    assert.deepEqual(a.paintCurves[0].anchors,straight.curve.anchors);
    assert.deepEqual(a.paintCurves[0].profile.dryStone,DRY_STONE);
    assert.equal(a.paintCurves[0].generation,undefined);
    assert.deepEqual(a.things,[]);
    assert.deepEqual(Array.from(a.heights),heights);
    const reopened=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));
    assert.deepEqual(reopened.paintCurves[0].profile.dryStone,DRY_STONE);
    assert.equal(doc.apply({type:'undo'}).changed,true);
    assert.equal(a.paintCurves.length,0);
    assert.throws(()=>dryStoneSettings({...DRY_STONE,exposedHeightFt:5}),/Invalid/);
});
