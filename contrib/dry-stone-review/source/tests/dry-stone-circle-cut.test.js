// SPDX-License-Identifier: MIT
import './importmap.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Area } from '../js/area.js';
import { CanvasDocument } from '../js/canvas-document.js';
import { dryStonePath } from '../js/dry-stone-path.js';
import { splineJunctionSeat } from '../js/dry-stone-spline-junction.js';

const tau=2*Math.PI;
const point=t=>({x:20+10*Math.cos(t),y:20+10*Math.sin(t)});
const create={id:'ring',base:null,version:'one',anchors:[0,.25,.5,.75].map(n=>point(n*tau)),closed:true,
    shapePreset:'circle',authoringOnly:true,featureKind:'palisade',layerId:'palisades',profile:{dryStone:{}}};
const cut={id:'ring',base:'one',version:'two',action:'cut-circle',authoringOnly:true,
    keep:[{id:'ring',from:5.5,sweep:1.2},{id:'ring-other',from:1.1,sweep:4.15}]};
const save=(d,curve)=>d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve});
test('a cut keeps exact circular arcs across zero, roundtrips and undoes atomically',()=>{
    const a=Area.create('arcproof',4,'flat',5),d=new CanvasDocument(a);
    save(d,create);
    const first=structuredClone(a.paintCurves);
    save(d,cut);
    assert.equal(a.paintCurves.length,2);
    for(const [i,w] of a.paintCurves.entries()){
        assert.equal(w.id,cut.keep[i].id);
        assert.equal(w.version,'two');assert(!w.closed);
        const guide=dryStonePath(w.anchors,false,w.shapePreset);
        assert.equal(w.shapePreset,'circle-arc');
        assert(Math.abs(guide.length-10*cut.keep[i].sweep)<.001);
        assert(guide.samples.every(p=>Math.abs(Math.hypot(p.x-20,p.y-20)-10)<1e-7));
    }
    const pieces=structuredClone(a.paintCurves);
    d.apply({type:'undo'});assert.deepEqual(a.paintCurves,first);
    d.apply({type:'redo'});assert.deepEqual(a.paintCurves,pieces);
    assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true})))).paintCurves,pieces);
});
test('overlapping arcs, active fittings and stale versions cannot accidentally cut a wall',()=>{
    const a=Area.create('arcproof',4,'flat',5),d=new CanvasDocument(a);
    save(d,create);
    const original=structuredClone(a.paintCurves);
    assert.throws(()=>save(d,{...cut,keep:[{id:'ring',from:5.5,sweep:1.5},{id:'ring-other',from:.2,sweep:4.1}]}),/overlap/);
    assert.throws(()=>save(d,{...cut,base:'stale'}),/stale/);
    assert.deepEqual(a.paintCurves,original);
});
test('a measured spoke seats on a second ring without crossing either host',()=>{
    const a=Area.create('arcproof',4,'flat',5),d=new CanvasDocument(a);
    save(d,create);
    save(d,{...create,id:'outer',version:'outer-v1',anchors:[0,.25,.5,.75].map(n=>({x:20+13.64*Math.cos(n*tau),y:20+13.64*Math.sin(n*tau)}))});
    const roots=structuredClone(a.paintCurves);
    const join={...create,base:'one',version:'seat-v1',
        attachDryStoneJunction:{fraction:.25,stubId:'spoke',targetId:'outer',targetFraction:.25}};
    assert.throws(()=>save(d,{...join,attachDryStoneJunction:{fraction:.25,stubId:'spoke',stubLength:3.64,stubBearing:Math.PI/2}}),/overlap/);
    save(d,join);
    assert.deepEqual(a.paintCurves.slice(0,2),roots);
    const spoke=a.paintCurves[2];
    assert.equal(spoke.junctionTargetOf,'outer');
    assert.deepEqual(spoke.anchors[1],splineJunctionSeat(roots[1],.25).root);
    assert(Math.abs(spoke.anchors[1].y-33.64)<.00002);
    assert.throws(()=>save(d,{id:'outer',base:'outer-v1',version:'remove',action:'delete'}),/attached branch/);
    d.apply({type:'undo'});assert.deepEqual(a.paintCurves,roots);
});
test('a dry-stone layout can exceed the old 128-guide limit without changing ordinary curve limits',()=>{
    const a=Area.create('arcproof',4,'flat',5),d=new CanvasDocument(a);
    for(let n=0;n<160;n++){
        const x=2+n%16*2.2,y=2+Math.floor(n/16)*2.2;
        save(d,{id:'bay-'+n,base:null,version:'v1',anchors:[{x,y},{x:x+1.8,y}],shapePreset:'open-polyline',
            authoringOnly:true,featureKind:'palisade',layerId:'palisades',profile:{dryStone:{}}});
    }
    assert.equal(a.paintCurves.length,160);
    assert.deepEqual(Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true})))).paintCurves,a.paintCurves);
});
test('moving a joined host reports a conflict, while a merely touching course does not gain a link',()=>{
    const a=Area.create('arcproof',4,'flat',5),d=new CanvasDocument(a);
    save(d,create);
    save(d,{...create,id:'outer',version:'outer-v1',anchors:[0,.25,.5,.75].map(n=>({x:20+13.64*Math.cos(n*tau),y:20+13.64*Math.sin(n*tau)}))});
    save(d,{...create,base:'one',version:'seat-v1',attachDryStoneJunction:{fraction:.25,stubId:'spoke',targetId:'outer',targetFraction:.25}});
    const straight={id:'unlinked',base:null,version:'u1',shapePreset:'open-polyline',authoringOnly:true,featureKind:'palisade',
        anchors:[{x:30,y:20},{x:33.64,y:20}],profile:{dryStone:{}}};
    save(d,straight);
    const wall=a.paintCurves.find(w=>w.id==='outer');
    const move={...create,id:'outer',base:'outer-v1',version:'outer-v2',anchors:wall.anchors.map(p=>({...p,x:p.x+.6}))};
    const before=structuredClone(a.paintCurves);
    assert.throws(()=>save(d,move),/disconnect an attached T/);
    assert.deepEqual(a.paintCurves,before);
    save(d,{id:'spoke',base:'seat-v1',version:'remove-spoke',action:'delete'});
    save(d,move);
    assert.deepEqual(a.paintCurves.find(w=>w.id==='unlinked'),before.find(w=>w.id==='unlinked'));
    d.apply({type:'undo'});d.apply({type:'undo'});
    assert.deepEqual(a.paintCurves,before);
});
