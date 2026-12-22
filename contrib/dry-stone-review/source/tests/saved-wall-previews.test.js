// SPDX-License-Identifier: MIT
import './browser.js';
import assert from 'node:assert/strict';
import test from 'node:test';
const {Area}=await import('../js/area.js');
const {CanvasDocument}=await import('../js/canvas-document.js');
const {DRY_STONE}=await import('../js/dry-stone-profile.js');
const {savedWallPreviews}=await import('../js/saved-wall-previews.js');
const THREE=await import('three');

test('saved wall preview queue preserves all visible walls and rejects stale revisions/area responses',async t=>{
    const a=Area.create('previews',5,'flat',5),d=new CanvasDocument(a),scene=new THREE.Scene(),workers=[];
    const save=(id,y,version='v1',base=null)=>d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{id,base,version,anchors:[{x:5,y},{x:20,y}],featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile:{dryStone:DRY_STONE}}});
    for(let i=0;i<3;i++)save('wall'+i,10+10*i);
    const reports=[];
    const previews=savedWallPreviews(scene,{loadTexture:()=>new THREE.Texture(),makeWorker:()=>{
        const w={postMessage(req){this.req=req;},terminate(){this.dead=true;},finish(){this.onmessage({data:{requestId:this.req.requestId,status:'preview-ready',vertices:new Float32Array(30)}});}};
        workers.push(w);return w;
    },makeMesh:()=>new THREE.Group(),report:x=>reports.push(x)});
    t.after(()=>previews.dispose());
    const flush=async()=>{await Promise.resolve();await Promise.resolve();};
    previews.sync(a);assert.equal(workers.length,1);
    for(let i=0;i<3;i++){workers[i].finish();await flush();}
    assert.equal(scene.children.filter(c=>c.visible).length,3);assert.equal(previews.stats().subsets.filter(s=>s.detail).length,3);
    previews.select('wall1',true);assert.equal(scene.children.filter(c=>c.visible).length,2);
    previews.select(null,false);assert.equal(scene.children.filter(c=>c.visible).length,3);
    previews.sync(a);assert.equal(workers.length,3);
    save('wall1',25,'v2','v1');previews.sync(a);assert.equal(scene.children.filter(c=>c.isGroup).length,2);assert.equal(workers.length,4);
    const stale=workers[3];save('wall1',26,'v3','v2');previews.sync(a);assert(stale.dead);assert.equal(workers.length,5);
    stale.finish();await flush();assert.equal(scene.children.filter(c=>c.isGroup).length,2);
    workers[4].finish();await flush();assert.equal(scene.children.filter(c=>c.isGroup).length,3);
    const b=Area.create('different',4,'flat',5);previews.sync(b);assert.equal(scene.children.length,0);assert.equal(reports.at(-1).total,0);
});

test('reopened rectangle requests the authored sharp course', t => {
    const a=Area.create('saved-sharp',4,'flat',5);
    new CanvasDocument(a).apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{
        id:'rect',base:null,version:'v1',anchors:[{x:4,y:5},{x:13,y:5},{x:13,y:9},{x:4,y:9}],
        shapePreset:'rectangle',closed:true,featureKind:'palisade',authoringOnly:true,layerId:'palisades',
        profile:{dryStone:DRY_STONE}}});
    let request;
    const previews=savedWallPreviews(new THREE.Scene(), {loadTexture:()=>new THREE.Texture(),makeWorker:()=>({
        postMessage(req){request=req;},terminate(){}
    })});
    t.after(()=>previews.dispose());
    previews.sync(Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON()))));
    assert.equal(request.spec.sharpJoints,true);
    assert(request.spec.pathPoints.every(([x,y])=>x===0 || x===9 || y===0 || y===4));
});


test('light previews leave the gap between separate gate courses pickable only as ground',async()=>{
    const {lightCycleWall}=await import('../js/light-cycle-wall.js');
    const a=Area.create('gate',4,'flat',5),record={anchors:[{x:5,y:10},{x:22,y:10}],profile:{dryStone:DRY_STONE}};
    const mesh=lightCycleWall(a,record,{origin:[5,10],courses:[{points:[[0,0],[3,0],[6,0]]},{points:[[10,0],[13,0],[17,0]]}]});
    const hit=x=>new THREE.Raycaster(new THREE.Vector3(x,30,a.sizeY-10),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length;
    assert(hit(8));assert.equal(hit(13),0);assert(hit(19));mesh.geometry.dispose();mesh.material.dispose();
});

test('an elevation edit rebuilds only the local wall; other meshes remain pickable through Undo',t=>{
    const a=Area.create('walls',6,'flat',5),scene=new THREE.Scene(),d=new CanvasDocument(a);
    for(const [id,y] of [['west',10],['east',40]]) d.apply({type:'brush',tool:'paint',radius:.5,strength:1,curve:{id,base:null,version:'one',anchors:[{x:5,y},{x:22,y}],featureKind:'palisade',authoringOnly:true,layerId:'palisades',profile:{dryStone:DRY_STONE}}});
    const p=savedWallPreviews(scene,{fitDetail:false,loadTexture:()=>new THREE.Texture(),makeWorker:()=>assert.fail('no background fit')});t.after(()=>p.dispose());p.sync(a);
    const get=id=>scene.children.find(o=>o.userData.wallId===id),old=get('west'),other=get('east');assert(old&&other);
    const index=16*a.nx+16,z=a.heights[index];a.heights[index]=z+1;p.sync(a);
    assert.notEqual(get('west'),old);assert.equal(other,get('east'));a.heights[index]=z;p.sync(a);assert.equal(other,get('east'));
    assert.equal(p.stats().localInvalidations,2);
    assert.equal(p.pick(new THREE.Raycaster(new THREE.Vector3(10,30,a.sizeY-40),new THREE.Vector3(0,-1,0))),'east');
});
