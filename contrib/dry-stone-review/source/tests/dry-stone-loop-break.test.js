// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { dryStoneStubApproachSide, dryStoneStubNormal, prepareDryStoneTJoin, previewDryStoneLoopBreak, pullDryStoneCutEnd } = await import('../js/dry-stone-loop-break.js');
const { dryStonePath } = await import('../js/dry-stone-path.js');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a+' != '+b);
const points = [[0,0],[16,0],[16,16],[0,16]].map(([x,y]) => ({x,y}));
const wall = (features = []) => ({
    id: 'room', anchors: structuredClone(points), closed: true, shapePreset: 'square',
    profile: { dryStone: { cornerRadius: 0, features } },
});
test('a side break opens the square without trimming, capping, or moving the wall', () => {
    const before = wall(), copy = structuredClone(before);
    const after = previewDryStoneLoopBreak(before, {x:8,y:.1});
    assert.equal(after.closed, false);
    assert.equal(after.needsJunctionFit, true);
    assert.deepEqual(after.ends, [0,5]);
    assert.deepEqual(after.anchors, [{x:8,y:0},...points.slice(1),points[0],{x:8,y:0}]);
    assert.notEqual(after.anchors[0], after.anchors.at(-1));
    near(dryStonePath(after.anchors,false,after.shapePreset,0).length,64);
    assert.deepEqual(before,copy);
});
test('approach chooses either side, with a stable centreline at snap', () => {
    const root={x:3,y:12}, inside={x:5.4,y:12};
    assert.equal(dryStoneStubApproachSide(root,inside,{x:2.7,y:11}),-1);
    assert.equal(dryStoneStubApproachSide(root,inside,{x:3.4,y:13},-1),1);
    assert.equal(dryStoneStubApproachSide(root,inside,{x:3.02,y:11},-1),-1);
    assert.equal(dryStoneStubApproachSide(root,inside,{x:2.98,y:13},1),1);
    assert.equal(dryStoneStubApproachSide(root,inside,{x:3,y:11}),1);
});
test('the coincident grip follows either pull without moving the opposite end', () => {
    for (const radius of [0,1.5]) {
        const host=wall();host.profile.dryStone.cornerRadius=radius;
        const split=previewDryStoneLoopBreak(host,{x:8,y:0});
        const forward=pullDryStoneCutEnd(split,{x:1,y:3});
        const backward=pullDryStoneCutEnd(split,{x:-1,y:-3});
        assert.equal(forward.first,true);near(forward.point.x,9);near(forward.point.y,0);
        assert.equal(backward.first,false);near(backward.point.x,7);near(backward.point.y,0);
        assert.deepEqual(split.anchors[0],split.anchors.at(-1));
    }
});
test('T prepares its own five-centimetre cut and retains its branch root and gates', () => {
    for (const cornerRadius of [0,1.5]) {
        const host=wall();host.profile.dryStone.cornerRadius=cornerRadius;
        const original=dryStonePath(host.anchors,true,host.shapePreset,cornerRadius);
        const centre={x:16,y:8};
        host.profile.dryStone.features=[{id:'door',choice:'wall-field',fraction:original.project(centre).fraction}];
        const split=prepareDryStoneTJoin(previewDryStoneLoopBreak(host,{x:8,y:0}));
        assert.deepEqual(split.anchors.at(-1),split.cut);
        near(split.anchors[0].x-split.cut.x,.05);
        const guide=dryStonePath(split.anchors,false,split.shapePreset,cornerRadius);
        const fitted=guide.at(guide.length*split.profile.dryStone.features[0].fraction);
        near(fitted.x,centre.x);near(fitted.y,centre.y);
        assert.equal(split.profile.dryStone.features[0].id,'door');
    }
    assert.throws(()=>prepareDryStoneTJoin(previewDryStoneLoopBreak(wall(),{x:16,y:0})),/away from a corner/);
});
test('Shift selects the same-side normal of an oblique host run', () => {
    const root={x:10,y:10},previous={x:7,y:6};
    const positive=dryStoneStubNormal(root,previous,{x:8,y:13});
    const negative=dryStoneStubNormal(root,previous,{x:12,y:7});
    near(positive.x,-.8);near(positive.y,.6);
    near(negative.x,.8);near(negative.y,-.6);
    near(positive.x*3+positive.y*4,0);
    assert.equal(dryStoneStubNormal(root,root,{x:8,y:13}),null);
});
test('a corner break does not insert a zero-length leg', () => {
    const result = previewDryStoneLoopBreak(wall(), {x:16,y:.01});
    assert.deepEqual(result.anchors, [points[1],points[2],points[3],points[0],points[1]]);
    near(dryStonePath(result.anchors,false,result.shapePreset,0).length,64);
});
test('the original door keeps its ID and centre after the station is rotated', () => {
    const f = {id:'door-a',choice:'wall-field',fraction:24/64};
    const result = previewDryStoneLoopBreak(wall([f]), {x:8,y:0});
    const next = result.profile.dryStone.features[0];
    assert.equal(next.id,f.id);
    assert.equal(next.choice,f.choice);
    near(next.fraction,16/64);
    const guide = dryStonePath(result.anchors,false,result.shapePreset,0), centre = guide.at(next.fraction*guide.length);
    near(centre.x,16);
    near(centre.y,8);
});
test('break refuses overlaps and invalid picks without changing the wall', () => {
    const before = wall([{id:'door-a',choice:'wall-field',fraction:8/64}]);
    const copy = structuredClone(before);
    assert.throws(() => previewDryStoneLoopBreak(before, {x:8,y:0}), /existing opening/);
    assert.throws(() => previewDryStoneLoopBreak(before, {x:8,y:8}), /closer/);
    assert.deepEqual(before,copy);
});

test('cut a straight leg of a rounded square without changing the surviving arcs or gate pose', async () => {
    const { constrainRoundedBreakEnd, resolveRoundedBreakProfile } = await import('../js/dry-stone-loop-break.js');
    const {DRY_STONE} = await import('../js/dry-stone-profile.js');
    const {Area} = await import('../js/area.js');
    const {CanvasDocument} = await import('../js/canvas-document.js');
    const {dryStoneFeaturePlacement,dryStoneNativeRestriction} = {
        ...await import('../js/wall-accessories.js'), ...await import('../js/dry-stone-native.js'),
    };
    const area = Area.create('roundcut',4,'flat',4), doc = new CanvasDocument(area);
    const r = 1.5, p = points.map(({x,y})=>({x:x+5,y:y+5}));
    const base = {id:'round',base:null,version:'v1',anchors:p,closed:true,shapePreset:'square',
        featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile:{dryStone:{...DRY_STONE,cornerRadius:r}}};
    const path = dryStonePath(p,true,'square',r);
    base.profile.dryStone.features = [{id:'field',choice:'wall-field',fraction:path.project({x:21,y:13}).fraction}];
    const place=curve=>doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve});
    place(base);
    const old = area.paintCurves[0], gate = dryStoneFeaturePlacement(area,old).features[0];
    const oldParts=area.things.map(t=>t.id);
    const pick={x:12,y:5};
    const split = previewDryStoneLoopBreak(old,pick);
    assert.throws(()=>previewDryStoneLoopBreak(old,path.project({x:20.8,y:5.2}).point),/straight section/);
    assert.throws(()=>previewDryStoneLoopBreak(old,{x:21,y:13}),/existing opening/);
    assert.notEqual(split.anchors[0],split.anchors.at(-1));
    assert.equal(split.profile.dryStone.cornerRadius,r);
    assert.deepEqual(split.anchors.slice(1,-1),[...p.slice(1),p[0]]);
    const ends = [...split.anchors];
    ends[0]=constrainRoundedBreakEnd(split,{x:12.8,y:6},true,ends.at(-1));
    near(ends[0].x,12.8);near(ends[0].y,5);
    const next = resolveRoundedBreakProfile(split,ends);
    const record={...base,anchors:ends,base:'v1',version:'v2',closed:undefined,shapePreset:split.shapePreset,
        breakDryStoneLoop:pick,profile:{dryStone:next}};
    assert.throws(()=>place({...record,profile:split.profile}),/attached openings/);
    place(record);
    const restored=dryStoneFeaturePlacement(area,area.paintCurves[0]).features[0];
    near(restored.centre.x,gate.centre.x);near(restored.centre.y,gate.centre.y);near(restored.bearing,gate.bearing);
    assert.deepEqual(area.things.map(t=>t.id),oldParts);
    const guide=dryStonePath(area.paintCurves[0].anchors,false,'open-polyline',r);
    for(const q of guide.samples) near(path.project(q).distance,0);
    near(path.length-guide.length,.8);
    assert.match(dryStoneNativeRestriction(area.paintCurves[0]),/editable previews only/);
    const after=JSON.parse(JSON.stringify(area.toJSON({exactObjects:true})));
    doc.apply({type:'undo'});assert.equal(area.paintCurves[0].closed,true);
    doc.apply({type:'redo'});assert.equal(area.paintCurves[0].shapePreset,'open-polyline');
    assert.deepEqual(Area.fromJSON(after).paintCurves[0].profile.dryStone,next);
});

test('a T adds an inward editable default-length stub atomically and rejects a crossing', async ()=>{
    const {Area,SPACING}=await import('../js/area.js');
    const {CanvasDocument}=await import('../js/canvas-document.js');
    const {DRY_STONE,dryStoneRequest,appendDryStonePreviewStub}=await import('../js/dry-stone-profile.js');
    const {resolveRoundedBreakProfile,planDryStoneTStub,T_STUB_LENGTH}=await import('../js/dry-stone-loop-break.js');
    const {dryStoneNativeRestriction}=await import('../js/dry-stone-native.js');
    const a=Area.create('tstub',4,'flat',4),d=new CanvasDocument(a);
    const base={id:'host',base:null,version:'v1',anchors:points.map(p=>({x:p.x+5,y:p.y+5})),closed:true,shapePreset:'square',
        authoringOnly:true,featureKind:'palisade',layerId:'palisades',profile:{dryStone:{...DRY_STONE,cornerRadius:1.5}}};
    const save=curve=>d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve});
    save(base);
    const cut={x:13,y:5}, old=a.paintCurves[0], split=previewDryStoneLoopBreak(old,cut);
    const ends=structuredClone(split.anchors);
    ends[0].x+=.6;
    const dryStone=resolveRoundedBreakProfile(split,ends);
    const cmd={...base,base:'v1',version:'v2',closed:undefined,anchors:ends,shapePreset:split.shapePreset,
        profile:{dryStone},breakDryStoneLoop:{...cut,stubId:'branch'}};
    const stub=planDryStoneTStub(a,old,split,ends,'branch');
    near(stub.anchors[0].x,13);near(stub.anchors[0].y,5);
    near(stub.anchors[1].x,13);near(stub.anchors[1].y,5+T_STUB_LENGTH);
    const angled=planDryStoneTStub(a,old,split,ends,'branch',true,-Math.PI/3);
    assert.deepEqual(angled.anchors[0],stub.anchors[0]);
    near(angled.anchors[1].x,13+T_STUB_LENGTH/2);near(angled.anchors[1].y,5-(T_STUB_LENGTH/2)*Math.sqrt(3));
    assert.throws(()=>planDryStoneTStub(a,old,split,ends,'branch',true,NaN),/Invalid T stub direction/);
    assert.throws(()=>planDryStoneTStub(a,old,split,ends,'branch',true,0),/overlaps another wall/);
    assert.deepEqual(ends,cmd.anchors);
    const req=appendDryStonePreviewStub(a,dryStoneRequest(a,ends,false,dryStone,'host',SPACING,split.shapePreset),stub,SPACING);
    assert.equal(req.courses.length,2);assert.equal(req.courses[1].featureId,'branch');
    const unrelated={id:'nearby',anchors:[{x:11,y:7},{x:16,y:7}],shapePreset:'open-polyline',profile:{dryStone:{...DRY_STONE}}};
    a.paintCurves.push(unrelated);
    const unchanged=structuredClone(a.paintCurves);
    assert.throws(()=>save(cmd),/overlaps another wall/);assert.deepEqual(a.paintCurves,unchanged);
    a.paintCurves.pop();
    assert.throws(()=>save({...cmd,breakDryStoneLoop:{...cmd.breakDryStoneLoop,stubBearing:6}}),/Invalid T stub direction/);
    assert.throws(()=>save({...cmd,breakDryStoneLoop:{...cmd.breakDryStoneLoop,stubLength:.2}}),/at least 1.2 m/);
    assert.equal(a.paintCurves[0].closed,true);
    const long=planDryStoneTStub(a,old,split,ends,'branch',true,-Math.PI/3,4);
    near(Math.hypot(long.anchors[1].x-13,long.anchors[1].y-5),4);
    save({...cmd,breakDryStoneLoop:{...cmd.breakDryStoneLoop,stubBearing:-Math.PI/3,stubLength:4}});
    assert.equal(a.paintCurves.length,2);
    assert.equal(a.paintCurves[1].junctionStubOf,'host');
    assert.match(dryStoneNativeRestriction(a.paintCurves[1]),/native junction collision/);
    d.apply({type:'undo'});assert.deepEqual(a.paintCurves.map(w=>w.id),['host']);assert.equal(a.paintCurves[0].closed,true);
    d.apply({type:'redo'});assert.deepEqual(a.paintCurves.map(w=>w.id),['host','branch']);
    const reopened=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));
    assert.deepEqual(reopened.paintCurves[1].anchors.map(({x,y})=>({x,y})),long.anchors);
    assert.equal(reopened.paintCurves[1].junctionStubOf,'host');
    const e=new CanvasDocument(reopened);
    e.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{
        ...reopened.paintCurves[1],anchors:[stub.anchors[0],{x:13,y:8}],base:'v2',version:'v3',texture:undefined,runs:undefined,
        junctionStubOf:undefined}});
    assert.equal(reopened.paintCurves[1].anchors[1].y,8);
    assert.equal(reopened.paintCurves[0].anchors.length,6);
});

test('Apply saves a compact taper only at the free tip of an existing T branch', async () => {
    const {Area}=await import('../js/area.js');
    const {CanvasDocument}=await import('../js/canvas-document.js');
    const {DRY_STONE}=await import('../js/dry-stone-profile.js');
    const {setDryStoneTermination}=await import('../js/dry-stone-tapers.js');
    const a=Area.create('taperbranch',4,'flat',4), doc=new CanvasDocument(a);
    const wall={id:'host',base:null,version:'v1',anchors:points.map(p=>({x:p.x+5,y:p.y+5})),
        closed:true,shapePreset:'square',authoringOnly:true,featureKind:'palisade',layerId:'palisades',
        profile:{dryStone:{...DRY_STONE,cornerRadius:0}}};
    const save=curve=>doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve});
    save(wall);
    const cut={x:13,y:5}, split=prepareDryStoneTJoin(previewDryStoneLoopBreak(a.paintCurves[0],cut));
    save({...wall,base:'v1',version:'v2',closed:undefined,anchors:split.anchors,shapePreset:split.shapePreset,
        profile:split.profile,breakDryStoneLoop:{...cut,stubId:'branch',stubLength:2.4}});
    const [host,branch]=structuredClone(a.paintCurves);
    const edit=(end,id='branch',base='v2')=>save({
        id,base,version:'v3',shapePreset:branch.shapePreset,anchors:branch.anchors,
        authoringOnly:true,featureKind:'palisade',layerId:'palisades',
        profile:{dryStone:setDryStoneTermination(branch.profile.dryStone,end,'tapered')}
    });
    assert.throws(()=>edit('start'),/attached end/i);
    assert.throws(()=>edit('end','free',null),/full-height/i);
    edit('end');
    assert.deepEqual(a.paintCurves[0],host);
    assert.deepEqual(a.paintCurves[1].anchors,branch.anchors);
    assert.equal(a.paintCurves[1].junctionStubOf,'host');
    assert.equal(a.paintCurves[1].profile.dryStone.terminations[0].end,'end');
});
