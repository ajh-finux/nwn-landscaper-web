// SPDX-License-Identifier: MIT
import './browser.js';
import assert from 'node:assert/strict';
const {Area,SPACING}=await import('../js/area.js'),{CanvasDocument}=await import('../js/canvas-document.js');
const {dryStoneRequest,DRY_STONE}=await import('../js/dry-stone-profile.js');
const a=Area.create('attachgate',5,'flat',5),doc=new CanvasDocument(a);
const profile={dryStone:{...DRY_STONE,gate:{choice:'wall-field',fraction:.5}}};
const xy=(x,y)=>[{x,y},{x:x+12.27,y}];
const save=(anchors,base,version)=>doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,
    curve:{id:'dry40',base,version,anchors,featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile}});
const req=dryStoneRequest(a,xy(8,20),false,profile.dryStone,'gate',SPACING);
assert.equal(req.courses.length,2);
assert.equal(save(xy(8,20),null,'v1').changed,true);
assert.deepEqual(a.things.map(t=>[t.blueprint,t.y]),[['fx_dwga_jambs',20],['fx_dwga_oak',20]]);
const ids=a.things.map(t=>t.id);
assert.equal(save(xy(8,24),'v1','v2').changed,true);
assert.deepEqual(a.things.map(t=>t.y),[24,24]);
assert.deepEqual(a.things.map(t=>t.id),ids);
assert.equal(doc.apply({type:'undo'}).changed,true);
assert.deepEqual(a.things.map(t=>t.y),[20,20]);
const b=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));
assert.equal(b.paintCurves[0].profile.dryStone.gate.choice,'wall-field');
assert.deepEqual(b.things.map(t=>t.id),ids);
console.log('PASS: gate insertion generates frame and leaf, moves both with the spline, preserves identities, undoes and reopens.');

const {default: test}=await import('node:test');
const {dryStoneGateChoices,wallAccessory,verifyDryStoneGate,dryStoneGateGroupId}=await import('../js/wall-accessories.js');
const {palisadeSpineFor}=await import('../js/select-spines.js');
const {prepareDryStoneNative}=await import('../js/dry-stone-native.js');
const snapshot=a=>JSON.parse(JSON.stringify(a.toJSON({exactObjects:true})));
const run=(a,doc,choice,fraction,version,base,anchors=[{x:5,y:20},{x:35,y:20}],overrides={})=>doc.apply({
    type:'brush',tool:'paint',radius:.5,strength:1,curve:{id:'longwall',base,version,anchors,featureKind:'palisade',
        authoringOnly:true,layerId:'palisades',profile:{dryStone:{...DRY_STONE,...overrides,...(choice?{gate:{choice,fraction}}:{})}}}});
const fakeFit=req=>({status:'preview-ready',vertices:new Float32Array(60),courseSpans:req.courses.map((part,i)=>({first:3*i,count:3,points:part.points}))});

test('all five choices attach on a 30 m run, retain matching identities, move station, undo/redo and reopen',async()=>{
    const area=Area.create('gateopts',5,'flat',5),d=new CanvasDocument(area);
    d.apply({type:'create',kind:'thing',wallAccessory:{id:'wallqa-00112233-4455-6677-8899-aabbccddeeff',choice:'wall-taper',x:10,y:10,bearing:0,flanks:false}});
    const unrelated=structuredClone(area.things[0]), heights=area.heights.slice();
    assert.deepEqual(dryStoneGateChoices.filter(([id])=>wallAccessory(id).use==='gate').map(([id])=>id),['wall-field','wall-garden','wall-iron','wall-arch-timber','wall-arch-iron']);
    run(area,d,null,.5,'v0',null);
    let base='v0', prev=[];
    for(const [i,[choice]] of dryStoneGateChoices.filter(([id])=>wallAccessory(id).use==='gate').entries()){
        const version='v'+(i+1), before=snapshot(area);
        assert.equal(run(area,d,choice,.4,version,base).changed,true);
        const record=area.paintCurves[0], owned=verifyDryStoneGate(area,record);
        assert.deepEqual(owned.map(t=>t.blueprint),wallAccessory(choice).parts.map(p=>p.ref));
        for(const t of owned){
            assert.equal(t.x,17);
            assert.equal(t.y,20);
            const same=prev.find(p=>p.blueprint===t.blueprint);
            if(same)assert.equal(t.id,same.id);
            assert.equal(palisadeSpineFor(area,'thing:'+t.id),'road:longwall');
        }
        assert.deepEqual(area.things[0],unrelated);
        const after=snapshot(area);
        assert.equal(d.apply({type:'undo'}).changed,true);
        assert.deepEqual(snapshot(area),{...before,nextThingId:after.nextThingId});
        assert.equal(d.apply({type:'redo'}).changed,true);
        assert.deepEqual(snapshot(area),after);
        prev=owned;base=version;
    }
    const beforeMove=snapshot(area);
    assert.equal(run(area,d,'wall-arch-iron',.6125,'move',base).changed,true);
    const moved=verifyDryStoneGate(area,area.paintCurves[0]);
    assert.deepEqual(moved.map(t=>t.id),prev.map(t=>t.id));
    assert.deepEqual(moved.map(t=>t.x),[23.375,23.375]);
    const afterMove=snapshot(area);
    d.apply({type:'undo'});assert.deepEqual(snapshot(area),beforeMove);
    d.apply({type:'redo'});assert.deepEqual(snapshot(area),afterMove);
    const reopened=Area.fromJSON(afterMove);
    const req=dryStoneRequest(reopened,reopened.paintCurves[0].anchors,false,reopened.paintCurves[0].profile.dryStone,'longwall',SPACING);
    assert.equal(req.spec.points.at(-1)[0],30);
    assert.equal(req.courses.length,2);
    assert(Math.abs(req.courses[1].points.at(-1)[0]-req.courses[0].points[0][0]-30)<1e-9);
    assert.equal((await prepareDryStoneNative(reopened,fakeFit)).walls[0].courses.length,2);
    assert.deepEqual(area.heights,heights);
    assert.equal(run(area,d,null,.5,'detach','move').changed,true);
    assert.deepEqual(area.things,[unrelated]);
    assert.equal(area.groups.some(g=>g.id===dryStoneGateGroupId('longwall')),false);
    d.apply({type:'undo'});assert.deepEqual(snapshot(area),afterMove);
    d.apply({type:'redo'});assert.deepEqual(area.things,[unrelated]);
});

test('invalid fit and independent gate edits fail atomically; stale native gate export fails closed',async()=>{
    const area=Area.create('gatefail',5,'flat',5),d=new CanvasDocument(area);
    run(area,d,'wall-field',.5,'v1',null);
    const unchanged=(action,reason)=>{
        const before=snapshot(area), steps=area.undoStack.length;
        assert.throws(action,reason);
        assert.deepEqual(snapshot(area),before);
        assert.equal(area.undoStack.length,steps);
    };
    unchanged(()=>run(area,d,'wall-field',.01,'v2','v1'),/away from the end/);
    unchanged(()=>d.apply({type:'remove',identity:'thing:'+area.things[0].id}),/saved wall spline/);
    unchanged(()=>d.apply({type:'edit',identity:'thing:'+area.things[1].id,properties:{x:22}}),/saved wall spline/);
    unchanged(()=>d.apply({type:'group',action:'ungroup',id:area.groups[0].id,expectedMembers:area.groups[0].members}),/saved wall spline/);
    area.things[0].x+=1;
    await assert.rejects(prepareDryStoneNative(area,fakeFit),/pose does not match/);
    area.things[0].x-=1;
    area.heights[area.sampleAt(20,20).j*area.nx+area.sampleAt(20,20).i]+=.1;
    assert.equal((await prepareDryStoneNative(area,fakeFit)).walls[0].courses.length,2);
});

test('reversing a wooden gate preserves the seat, wall cuts and identity through history',async()=>{
    const area=Area.create('swing',5,'flat',5),d=new CanvasDocument(area);
    const gate={choice:'wall-field',fraction:.4};
    run(area,d,gate.choice,gate.fraction,'v1',null);
    const seats=()=>area.things.map(t=>[t.id,t.x,t.y,t.blueprint]);
    const before=seats();
    const courses=()=>dryStoneRequest(area,area.paintCurves[0].anchors,false,area.paintCurves[0].profile.dryStone,'gate',SPACING).courses.map(({points,pathPoints,heightAnchor})=>({points,pathPoints,heightAnchor}));
    const cuts=courses();
    const flip=extra=>run(area,d,null,.4,'v2','v1',undefined,{gate:{...gate,flipSwing:true,...extra}});
    assert.throws(()=>flip({choice:'wall-iron'}));
    assert.throws(()=>flip({flipSwing:'true'}));
    assert.equal(flip({}).changed,true);
    assert.deepEqual(seats(),before);
    assert.deepEqual(courses(),cuts);
    assert(area.things.every(t=>Math.cos(t.bearing)<-.99999));
    assert.equal(d.apply({type:'undo'}).changed,true);
    assert(area.things.every(t=>Math.cos(t.bearing)>.99999));
    assert.equal(d.apply({type:'redo'}).changed,true);
    const copy=Area.fromJSON(snapshot(area));
    assert.equal(copy.paintCurves[0].profile.dryStone.gate.flipSwing,true);
    assert.equal(verifyDryStoneGate(copy,copy.paintCurves[0]).length,2);
    await prepareDryStoneNative(copy,fakeFit);
});
