// SPDX-License-Identifier: MIT
import './browser.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const THREE=await import('three');
import { GateAnimationPreviews, gatePreviewAngle } from '../js/gate-animation-preview.js';
const {ThingsTool}=await import('../js/things.js');
import { selectContextItems } from '../js/select-context.js';

test('preview reproduces the native clip keys and keeps the flattened model hinge fixed', () => {
    const previews=new GateAnimationPreviews(),leaf=new THREE.Group(),mesh=new THREE.Mesh();
    leaf.add(mesh);
    const hx=-.81026, hy=.135;
    const closedTip=new THREE.Vector3(hx+1,0,-hy), fixed=new THREE.Vector3(hx,0,-hy);
    previews.play(leaf,[hx,hy],0);
    assert.equal(previews.wantsOpen(leaf),false);
    previews.frame(.18);
    assert.equal(mesh.rotation.y,.16);
    previews.frame(.75);
    assert.equal(mesh.rotation.y,Math.PI/2);
    assert(mesh.localToWorld(fixed.clone()).distanceTo(fixed)<1e-9);
    assert(mesh.localToWorld(closedTip.clone()).distanceTo(new THREE.Vector3(hx,0,-hy-1))<1e-9);
    previews.play(leaf,[hx,hy],1);
    previews.frame(1.25);
    assert.equal(mesh.rotation.y,1.2);
    previews.frame(1.75);
    assert.equal(mesh.rotation.y,0);
    assert.equal(previews.wantsOpen(leaf),true);
});

test('reversing a preview does not snap, and area reset restores the rest pose', () => {
    const previews=new GateAnimationPreviews(),leaf=new THREE.Group(),mesh=new THREE.Mesh();
    leaf.add(mesh);
    previews.play(leaf,[-.81,0],0);
    previews.frame(.5);
    previews.play(leaf,[-.81,0],.5);
    previews.frame(.5);
    assert.equal(mesh.rotation.y,gatePreviewAngle(true,.5));
    previews.reset();
    assert.equal(mesh.rotation.y,0);
    assert.equal(previews.frame(10),false);
});

test('right-clicking a grouped frame previews its one registered leaf before spline edits', () => {
    const frame={id:1,kind:'placeable',blueprint:'fx_dwga_jambs'};
    const leaf={id:2,kind:'door',blueprint:'fx_dwga_oak'};
    const a={things:[frame,leaf],groups:[{members:['thing:1','thing:2']}]};
    let area=a;const played=[];
    const view={pickThing:()=>1,gatePreviewOpen:(id,model)=>id===2 && model==='fx_dwga_oak'?true:null,
        playGatePreview:(...args)=>played.push(args)};
    const tool={ctx:{view},area:()=>area,modelOf:t=>t.blueprint,animationMenuFor:ThingsTool.prototype.animationMenuFor};
    const ctx={view,tool:()=> 'select',thingsTool:tool};
    const shared={selectObjectMenu:()=>[],selectOwnedSplineMenu:()=>[{label:'Edit spline'}]};
    const before=JSON.stringify(a);
    const items=selectContextItems(ctx,shared,0,0);
    assert.deepEqual(items.map(x=>x.label),['Preview gate opening','Edit spline']);
    assert.equal(items[0].previewOnly,true);
    items[0].run();
    assert.deepEqual(played,[[2,'fx_dwga_oak',[-.81026,.135]]]);
    assert.equal(JSON.stringify(a),before);
    area={things:a.things,groups:a.groups};
    items[0].run();
    assert.equal(played.length,1);
    area=a;
    a.groups[0].members=['thing:1'];
    assert.deepEqual(tool.animationMenuFor(1),[]);
    assert.deepEqual(tool.animationMenuFor(500),[]);
});
