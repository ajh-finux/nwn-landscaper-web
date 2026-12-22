// SPDX-License-Identifier: MIT
import './browser.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const THREE=await import('three');
const {buildWallDraftModels}=await import('../js/wall-draft-models.js');
const fixture=[{grade:5,pieces:[
    {kind:'placeable',ref:'frame',x:8,y:4,bearing:.5},
    {kind:'door',ref:'leaf',x:8,y:4,bearing:.5},
]}];
function model() {
    const source=new THREE.Group();
    source.add(new THREE.Object3D());
    return source;
}
test('draft shows both exact fitted models and does not change saved objects',async()=>{
    const area={sizeY:32,things:[{id:1}]}, calls=[], source=model();
    const cache={group:async()=>source};
    const draft=await buildWallDraftModels(cache,area,fixture,async(kind,ref)=>{
        calls.push([kind,ref]);return ref;
    });
    assert.deepEqual(calls,[['placeable','frame'],['door','leaf']]);
    assert.equal(draft.children.length,2);
    for(const child of draft.children) {
        assert.deepEqual(child.position.toArray(),[8,5,28]);
        assert.equal(child.rotation.y,.5);
    }
    assert.equal(source.parent,null);
    assert.deepEqual(area.things,[{id:1}]);
});
test('missing or wrong exact models cannot be reported as a fitted preview', async()=>{
    await assert.rejects(buildWallDraftModels({group:async()=>model()},{sizeY:32},fixture,
        async(kind,ref)=>kind==='door'?'substitute':ref), /exact wall feature model: leaf/);
    await assert.rejects(buildWallDraftModels({group:async()=>new THREE.Group()},{sizeY:32},fixture,
        async(_kind,ref)=>ref), /Could not render wall feature/);
});
