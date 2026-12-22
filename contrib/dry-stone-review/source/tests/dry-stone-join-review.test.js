// SPDX-License-Identifier: MIT
import './importmap.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Area} from '../js/area.js';
import {CanvasDocument} from '../js/canvas-document.js';
import {DRY_STONE} from '../js/dry-stone-profile.js';
import {planWallJoinRepair,wallJoinReview} from '../js/dry-stone-join-review.js';
import {dryStoneNativeRestriction} from '../js/dry-stone-native.js';
function fixture(definitions){
    const area=Area.create('maze',4,'flat',4),doc=new CanvasDocument(area);
    const run=curve=>doc.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve});
    for(const [id,anchors] of definitions)run({id,version:id+'-v1',base:null,anchors:anchors.map(([x,y])=>({x,y})),
        shapePreset:'open-polyline',authoringOnly:true,featureKind:'palisade',layerId:'palisades',profile:{dryStone:{...DRY_STONE}}});
    const wall=id=>area.paintCurves.find(w=>w.id===id);
    return {area,doc,run,wall};
}
const adjacent=[['host',[[5,10],[30,10]]],['branch',[[15,10.13],[15,16]]]];
function command(wall,plan,end,target,branch){
    return {id:branch,base:wall(branch).version,version:branch+'-joined',action:'repair-wall-join',end,hostId:target,
        hosts:[[plan.junctionStubOf,plan.junctionStation],[plan.junctionTargetOf,plan.junctionTargetStation]].filter(([id])=>id)
            .map(([id,station])=>({id,station,version:wall(id).version}))};
}
test('one touching end is amber, a purposeful open end is plain, and repair is one persisted operation',()=>{
    const {area,doc,run,wall}=fixture(adjacent),branch=wall('branch'),host=wall('host');
    assert.deepEqual(wallJoinReview(area.paintCurves,branch).endpoints.map(e=>e.state),['missed','open']);
    const plan=planWallJoinRepair(area,branch,0,'host'),cmd=command(wall,plan,0,'host','branch');
    assert.equal(wall('branch'),branch);
    assert.throws(()=>run({...cmd,hosts:[{...cmd.hosts[0],version:'wrong'}]}),/host changed/);
    run(cmd);
    assert.equal(wall('host'),host);
    assert.equal(wall('branch').anchors[0].y,10);
    assert.equal(wall('branch').anchors[1].y,16);
    assert.deepEqual([...wallJoinReview(area.paintCurves,host).group],['host','branch']);
    assert.deepEqual(wallJoinReview(area.paintCurves,wall('branch')).endpoints.map(e=>e.state),['linked','open']);
    assert.match(dryStoneNativeRestriction(wall('branch')),/native junction collision/);
    doc.apply({type:'undo'});assert.equal(wall('branch').junctionStubOf,undefined);
    doc.apply({type:'redo'});assert.equal(wall('branch').junctionStubOf,'host');
    const saved=Area.fromJSON(JSON.parse(JSON.stringify(area.toJSON({exactObjects:true}))));
    assert.deepEqual(saved.paintCurves,area.paintCurves);
});
test('two near endpoints are joined in one operation with both host IDs',()=>{
    const {area,wall,run}=fixture([...adjacent.slice(0,1),['upper',[[5,16],[30,16]]],['branch',[[15,10.13],[15,15.9]]]]);
    const plan=planWallJoinRepair(area,wall('branch'),0,'host');
    run(command(wall,plan,0,'host','branch'));
    assert.equal(wall('branch').junctionTargetOf,'upper');
    assert.equal(wall('branch').junctionStubOf,'host');
    assert.deepEqual(wallJoinReview(area.paintCurves,wall('branch')).endpoints.map(e=>e.state),['linked','linked']);
    assert.equal(wallJoinReview(area.paintCurves,wall('upper')).group.size,3);
});
test('candidate cannot guess between near hosts or silently join at another endpoint',()=>{
    const {area,wall}=fixture([...adjacent,['other',[[5,10.25],[30,10.25]]]]);
    assert.equal(wallJoinReview(area.paintCurves,wall('branch')).endpoints[0].ambiguous,true);
    assert.throws(()=>planWallJoinRepair(area,wall('branch'),0,'host'),/unambiguous|single nearby/);
    assert.throws(()=>planWallJoinRepair(area,wall('branch'),1,'host'),/single nearby/);
});

test('a stale seat cannot claim group membership after the same host object moves',()=>{
    const {area,wall,run}=fixture(adjacent);
    const plan=planWallJoinRepair(area,wall('branch'),0,'host');
    run(command(wall,plan,0,'host','branch'));
    const review=()=>wallJoinReview(area.paintCurves,wall('branch'));
    assert.equal(review().group.size,2);
    wall('host').anchors[0].y+=1;
    assert.equal(review().endpoints[0].state,'stale');
    assert.equal(review().group.size,1);
});
test('an elbow cannot be mistaken for a through junction',()=>{
    const {area,wall}=fixture([adjacent[0],['branch',[[30,10.1],[30,16]]]]);
    assert.equal(wallJoinReview(area.paintCurves,wall('branch')).endpoints[0].candidate.atEnd,true);
    assert.throws(()=>planWallJoinRepair(area,wall('branch'),0,'host'),/end-to-end/);
});
for(const sign of [-1,1])for(const end of [0,1])test(`seat from side ${sign}, end ${end}, replacing only its cap and restoring both on Undo`,()=>{
    const pts=[[15,10+.13*sign],[15,10+6*sign]];
    const {area,wall,run,doc}=fixture([adjacent[0],['branch',end?pts.reverse():pts]]);
    const fittings=['start','end'].map((side,i)=>({id:'f'+i,end:side,choice:i?'wall-taper':'wall-end-post'}));
    wall('branch').profile.dryStone.terminations=structuredClone(fittings);
    const plan=planWallJoinRepair(area,wall('branch'),end,'host');
    run(command(wall,plan,end,'host','branch'));
    assert.deepEqual(wall('branch').profile.dryStone.terminations,[{...fittings[1-end],end:'end'}]);
    assert.equal(wall('branch').anchors.at(-1).y,10+6*sign);
    doc.apply({type:'undo'});
    assert.deepEqual(wall('branch').profile.dryStone.terminations,fittings);
});

test('target-only links cannot bypass the native T guard',async()=>{
 const native=await import('../js/dry-stone-native.js');
 assert.match(native.dryStoneNativeRestriction({profile:{dryStone:{}},junctionTargetOf:'host'}),/junction/i);
});

// Check both host orders. A turn and its supplementary angle must behave alike.
for(const degrees of [30,45,60,90,120,135,150]) for(const side of [-1,1]){
    test('repair '+degrees+' degrees on side '+side,()=>{
        const x=18, y=18, dx=6/Math.tan(degrees*Math.PI/180);
        const {area,wall,run}=fixture([['host',[[3,y],[36,y]]],['upper',[[3,y+6*side],[36,y+6*side]]],
          ['branch',[[x,y+.1*side],[x+dx,y+5.9*side]]]]);
        const repair=()=>planWallJoinRepair(area,wall('branch'),0,'host');
        if(degrees<45||degrees>135){ assert.throws(repair,/45°/);return; }
        const plan=repair();
        run(command(wall,plan,0,'host','branch'));
        const result=wall('branch');
        assert.equal(result.junctionStubOf,'host');
        assert.equal(result.junctionTargetOf,'upper');
        assert.ok(Math.abs(result.anchors[1].x-x-dx)<1e-5);
        assert.equal(Math.sign(result.anchors[1].y-result.anchors[0].y),side);
    });
}
test('the angled seat allowance must not hide an unrelated close wall',()=>{
    const {area,wall}=fixture([['host',[[3,10],[35,10]]],['other',[[16,11.2],[27,11.2]]],['branch',[[15,10.13],[21,16]]]]);
    assert.throws(()=>planWallJoinRepair(area,wall('branch'),0,'host'),/overlaps another wall/);
});
