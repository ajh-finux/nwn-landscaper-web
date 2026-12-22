// SPDX-License-Identifier: MIT
import './importmap.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Area } from '../js/area.js';
import { CanvasDocument } from '../js/canvas-document.js';
import { DRY_STONE } from '../js/dry-stone-profile.js';
import { planDryStoneSplineJunction, splineJunctionSeat } from '../js/dry-stone-spline-junction.js';
import { dryStoneNativeRestriction } from '../js/dry-stone-native.js';
const host=(anchors,shapePreset)=>({
    id:'host',base:null,version:'h1',anchors:anchors.map(([x,y])=>({x,y})),shapePreset,
    authoringOnly:true,featureKind:'palisade',layerId:'palisades',profile:{dryStone:{...DRY_STONE}},
});
const save=(d,curve)=>d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve});
for(const [shape,anchors] of [['open-polyline',[[6,12],[28,12]]],[undefined,[[6,13],[12,10],[19,13],[27,10]]]]){
    test('attach a fitted T to '+(shape??'open spline')+' without modifying the host; Undo/Redo and reopen',()=>{
        const a=Area.create('maze',4,'flat',4),d=new CanvasDocument(a);
        save(d,host(anchors,shape));
        const original=structuredClone(a.paintCurves[0]), seat=splineJunctionSeat(original,.5);
        const id='new-branch';
        const j={fraction:.5,stubId:id,stubBearing:seat.normalBearing,stubLength:3.2};
        const curve={...host(anchors,shape),base:'h1',version:'j1',attachDryStoneJunction:j};
        assert.throws(()=>save(d,{...curve,anchors:curve.anchors.map(p=>({...p,x:p.x+.5}))}),/unchanged saved wall/);
        save(d,curve);
        assert.deepEqual(a.paintCurves[0],original);
        const branch=a.paintCurves.find(r=>r.id===id);
        assert.equal(branch.junctionStubOf,'host');
        assert.equal(branch.junctionStation,.5);
        assert.deepEqual({x:branch.anchors[0].x,y:branch.anchors[0].y},seat.root);
        assert.ok(Math.abs(Math.hypot(branch.anchors[1].x-seat.root.x,branch.anchors[1].y-seat.root.y)-3.2)<1e-7);
        assert.match(dryStoneNativeRestriction(branch),/native junction collision/);
        d.apply({type:'undo'});assert.deepEqual(a.paintCurves,[original]);
        d.apply({type:'redo'});assert.deepEqual(a.paintCurves,[original,branch]);
        const reopened=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));
        assert.deepEqual(reopened.paintCurves,[original,branch]);
    });
}
test('two nonoverlapping T branches can use one host; keep clear of ends, gates and other branches',()=>{
    const a=Area.create('maze',4,'flat',4),d=new CanvasDocument(a);
    const fixture=host([[7,20],[36,20]],'open-polyline');
    save(d,fixture);
    save(d,{...fixture,base:'h1',version:'j1',attachDryStoneJunction:{fraction:.2,stubId:'north'}});
    save(d,{...fixture,base:'h1',version:'j2',attachDryStoneJunction:{fraction:.65,stubId:'south',stubBearing:-Math.PI/2}});
    assert.deepEqual(a.paintCurves.map(r=>r.id),['host','north','south']);
    assert.throws(()=>planDryStoneSplineJunction(a,a.paintCurves[0],.2,'overlap'),/overlaps another wall/);
    assert.throws(()=>planDryStoneSplineJunction(a,a.paintCurves[0],.005,'wrong'),/both sides/);
    const configured={...a.paintCurves[0],profile:{dryStone:{...DRY_STONE,features:[{id:'gate',choice:'wall-field',fraction:.45}]}}};
    assert.throws(()=>splineJunctionSeat(configured,.45),/existing opening/);
});

test('new T guides use the repeated maze length while saved explicit lengths survive a reopen',()=>{
    const a=Area.create('maze',4,'flat',4),d=new CanvasDocument(a);
    const fixture=host([[7,20],[36,20]],'open-polyline');
    save(d,fixture);
    save(d,{...fixture,base:'h1',version:'old-short-v1',attachDryStoneJunction:{fraction:.2,stubId:'old-short',stubLength:2.4}});
    const reopened=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));
    const after=new CanvasDocument(reopened);
    save(after,{...fixture,base:'h1',version:'new-default-v1',attachDryStoneJunction:{fraction:.75,stubId:'new-default'}});
    const length=w=>Math.hypot(w.anchors[1].x-w.anchors[0].x,w.anchors[1].y-w.anchors[0].y);
    assert.ok(Math.abs(length(reopened.paintCurves[1])-2.4)<1e-7);
    assert.ok(Math.abs(length(reopened.paintCurves[2])-3.6454)<1e-7);
    assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(reopened.toJSON({exactObjects:true})))).paintCurves,reopened.paintCurves);
});
