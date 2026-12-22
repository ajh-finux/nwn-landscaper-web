// SPDX-License-Identifier: MIT
import './browser.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const {Area,SPACING}=await import('../js/area.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
const {DRY_STONE,dryStoneRequest,dryStoneSettings}=await import('../js/dry-stone-profile.js');
const {attachedWallFeatures,featurePolicy,wallFeatureGroupIds}=await import('../js/dry-stone-features.js');
const {verifyDryStoneGate}=await import('../js/wall-accessories.js');
const {prepareDryStoneNative}=await import('../js/dry-stone-native.js');
const {palisadeSpineFor}=await import('../js/select-spines.js');
const anchors=[{x:5,y:20},{x:35,y:20}];
const gates=[{id:'legacy',choice:'wall-field',fraction:.2},{id:'second',choice:'wall-field',fraction:.5},{id:'third',choice:'wall-iron',fraction:.8}];
const state=a=>JSON.parse(JSON.stringify(a.toJSON({exactObjects:true})));
function fixture(){
    const a=Area.create('multiqa',5,'flat',5),d=new CanvasDocument(a);
    const save=(profile,version,base,points=anchors)=>d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{id:'multi',base,version,anchors:points,featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile:{dryStone:{...DRY_STONE,...profile}}}});
    const record=()=>a.paintCurves[0];
    return {a,d,save,record};
}
const fakeFit=req=>({status:'preview-ready',vertices:new Float32Array(req.courses.length*30),courseSpans:req.courses.map((p,i)=>({first:i*3,count:3,points:p.points}))});
test('legacy gate upgrades without changing its member IDs, repeated and mixed choices remain independent',async()=>{
    const {a,d,save,record}=fixture();
    save({gate:{choice:'wall-field',fraction:.2}},'v1',null);
    const oldIds=a.things.map(t=>t.id),oldGroup=a.groups[0].id;
    const legacy=state(a);
    save({features:gates},'v2','v1');
    assert.deepEqual(a.things.slice(0,2).map(t=>t.id),oldIds);
    assert.equal(a.groups[0].id,oldGroup);assert.equal(a.groups.length,3);assert.equal(a.things.length,6);
    assert.deepEqual(wallFeatureGroupIds(record()),a.groups.map(g=>g.id));
    for(const t of a.things)assert.equal(palisadeSpineFor(a,'thing:'+t.id),'road:multi');
    const after=state(a);d.apply({type:'undo'});assert.deepEqual(state(a),{...legacy,nextThingId:after.nextThingId});
    d.apply({type:'redo'});assert.deepEqual(state(a),after);
    const b=Area.fromJSON(after);assert.deepEqual(attachedWallFeatures(b.paintCurves[0].profile.dryStone),gates);
    assert.equal(verifyDryStoneGate(b,b.paintCurves[0]).length,6);
    const packet=await prepareDryStoneNative(b,fakeFit);assert.equal(packet.revision,2);assert.equal(packet.walls[0].courses.length,4);
    const oldSecond=a.groups[1].members.slice(), oldThird=a.groups[2].members.slice();
    save({features:[gates[2],{...gates[1],fraction:.55}]},'v3','v2');
    assert.equal(a.things.length,4);assert.equal(a.groups.length,2);
    assert.deepEqual(a.groups.find(g=>g.id.endsWith('-second')).members,oldSecond);
    assert.deepEqual(a.groups.find(g=>g.id.endsWith('-third')).members,oldThird);
    assert(Math.abs(a.things.find(t=>'thing:'+t.id===oldSecond[0]).x-21.5)<1e-9);
    const req=dryStoneRequest(a,anchors,false,record().profile.dryStone,'multi',SPACING);assert.equal(req.courses.length,3);
    assert(req.courses[0].points[2][0]<req.courses[1].points[0][0]);
});
test('overlap, insufficient masonry, duplicate IDs, unqualified features, independent editing and stale pose fail closed',async()=>{
    const {a,d,save}=fixture();save({features:gates},'v1',null);
    const before=state(a),steps=a.undoStack.length;
    for(const [features,match] of [
        [[gates[0],{...gates[1],fraction:.25}],/overlap|insufficient/],
        [[gates[0],{...gates[1],fraction:.31}],/overlap|insufficient/],
        [[gates[0],{...gates[1],id:'legacy'}],/Invalid/],
        [[{...gates[0],choice:'wall-collapse'}],/unqualified/],
    ]){assert.throws(()=>save({features},'v2','v1'),match);assert.deepEqual(state(a),before);assert.equal(a.undoStack.length,steps);}
    assert.throws(()=>d.apply({type:'remove',identity:'thing:'+a.things[2].id}),/saved wall spline/);
    assert.throws(()=>d.apply({type:'group',action:'ungroup',id:a.groups[2].id,expectedMembers:a.groups[2].members}),/saved wall spline/);
    assert.throws(()=>save({features:gates},'v2','v1',[{x:10,y:20},{x:21,y:20}]),/fit|overlap|away/);
    assert.deepEqual(state(a),before);
    a.things[2].x+=1;await assert.rejects(prepareDryStoneNative(a,fakeFit),/pose does not match/);
    a.things[2].x-=1;assert.deepEqual(state(a),before);
    assert.throws(()=>dryStoneSettings({...DRY_STONE,gate:{choice:'wall-field',fraction:.2},features:gates}),/one wall feature/);
});
test('metadata distinguishes endpoint, overlay and collapse; unqualified attachments cannot be exported',()=>{
    assert.equal(featurePolicy('wall-taper').location,'endpoint');
    assert.equal(featurePolicy('wall-ladder').attachment,'overlay');
    assert.equal(featurePolicy('wall-collapse').variableLength,true);
    assert.equal(featurePolicy('wall-collapse').native,false);
});
test('real E04 worker fits repeated and mixed gates as four separate courses with empty aperture strips',{timeout:120000},async()=>{
    const {a,save}=fixture();save({features:gates},'v1',null);
    const worker=new URL('../js/dry-stone-worker.js',import.meta.url);
    const fit=request=>{
        let result; const self={postMessage:v=>{result=v;}};
        const context=vm.createContext({self,performance,importScripts:p=>vm.runInContext(readFileSync(new URL(p,worker),'utf8'),context)});
        vm.runInContext(readFileSync(worker,'utf8'),context);self.onmessage({data:{requestId:1,...request}});return result;
    };
    const packet=await prepareDryStoneNative(a,fit);assert.equal(packet.walls[0].courses.length,4);
    let corners=0;
    for(const [i,c] of packet.walls[0].courses.entries()){
        const bytes=Buffer.from(c.vertices,'base64');corners+=bytes.length/15;
        for(let j=0;j<bytes.length;j+=15){const x=bytes.readFloatLE(j);assert(Number.isFinite(x));for(const g of gates)assert(Math.abs(x-(5+30*g.fraction))>=1.149,`course ${i} invades gate ${g.id}: ${x}`);}
    }
    console.log(`Real multi-gate E04: ${packet.walls[0].courses.length} courses; ${corners/3} triangles.`);
});

test('field gate and squeeze stile cut independent courses after save and reopen', async () => {
    const {a, d, save, record} = fixture();
    const features = [gates[0], {id:'stile', choice:'wall-squeeze', fraction:.7}];
    save({features}, 'v1', null);
    assert.deepEqual(a.things.map(t => t.blueprint), ['fx_dwga_jambs','fx_dwga_oak','fx_dst_squeeze']);
    const saved = state(a);
    d.apply({type:'undo'});
    assert.equal(a.things.length, 0);
    d.apply({type:'redo'});
    const reopened = Area.fromJSON(saved);
    assert.equal(verifyDryStoneGate(reopened, record()).length, 3);
    assert.equal(palisadeSpineFor(reopened, 'thing:'+a.things[2].id), 'road:multi');
    const worker = new URL('../js/dry-stone-worker.js', import.meta.url);
    const packet = await prepareDryStoneNative(reopened, request => {
        let result;
        const self = {postMessage: message => { result = message; }};
        const context = vm.createContext({self, performance, importScripts: path =>
            vm.runInContext(readFileSync(new URL(path, worker), 'utf8'), context)});
        vm.runInContext(readFileSync(worker,'utf8'), context);
        self.onmessage({data:{requestId:1,...request}});
        return result;
    });
    const courses = packet.walls[0].courses;
    assert.equal(courses.length, 3);
    assert(Math.abs(courses[1].points[0][0] - courses[0].points.at(-1)[0] - 2.670) < .001);
    assert(Math.abs(courses[2].points[0][0] - courses[1].points.at(-1)[0] - 1.118) < .001);
    if (process.env.FINUX_DRY_STONE_FEATURE_HEADER) {
        const {writeFileSync} = await import('node:fs');
        writeFileSync(process.env.FINUX_DRY_STONE_FEATURE_HEADER, JSON.stringify({
            paintCurves: saved.paintCurves, groups: saved.groups, things: saved.things, dryStoneNative: packet
        }));
    }
});

test('open arch stays wall-owned when switching between a gate and a single-piece fitting', async () => {
    const {a, save, record} = fixture();
    const apply = (choice, version, base) => save({gate:{choice,fraction:.5}},version,base);
    apply('wall-arch-iron','v1',null);
    const frame = a.things[0].id;
    apply('wall-open-arch','v2','v1');
    const {tidy} = await import('../js/groups.js');
    assert.equal(tidy(a),false,'ordinary editor command cleanup preserves single-piece wall fittings');
    assert.equal(a.groups.length,1);
    assert.deepEqual(a.groups[0].members,['thing:'+frame]);
    assert.equal(verifyDryStoneGate(Area.fromJSON(state(a)),record())[0].id,frame);
    apply('wall-arch-timber','v3','v2');
    assert.deepEqual(a.things.map(t=>t.blueprint),['fx_dwga_arch','fx_dwga_ad']);
    assert.equal(a.groups.length,1);
    assert.equal(a.things[0].id,frame);
});
