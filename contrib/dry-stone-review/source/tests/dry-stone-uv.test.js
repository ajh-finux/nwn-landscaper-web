// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {dryStoneUV,stoneFaceIndex,ATLAS_CELL_SIZE,ATLAS_COLUMNS,ATLAS_GUTTER} from '../js/dry-stone-uv.js';

const {buildWall}=createRequire(import.meta.url)('../vendor/dry-stone-e04/landscaper_adapter.js');

const inside=(u,v,tile)=>{
    const size=ATLAS_CELL_SIZE*ATLAS_COLUMNS;
    const x=u*size-tile%3*ATLAS_CELL_SIZE, y=(1-v)*size-Math.floor(tile/3)*ATLAS_CELL_SIZE;
    return [x,y].every(c=>c>=ATLAS_GUTTER && c<=ATLAS_CELL_SIZE-ATLAS_GUTTER);
};
test('one reproducible padded face tile per stone, dark hearting, unchanged input triangles',()=>{
    const verts=[], ranges=[];
    const p=([x,y,z],n,colour=[.47,.45,.44])=>[x,y,z,...n,...colour,.5];
    const valid=new Set();
    for(let i=0;i<100;i++){
        const sourceId='left-stone-'+i, o=[i*1.1,5,6];
        const a=o,b=[o[0]+.56,o[1],o[2]],c=[o[0],o[1],o[2]+.28],d=[o[0],o[1]+.4,o[2]];
        ranges.push({first:verts.length/10,count:6,origin:o,yawRad:0,sourceId});
        verts.push(...[a,b,c].flatMap(v=>p(v,[0,-1,0])),...[a,d,b].flatMap(v=>p(v,[0,0,1])));
        valid.add(stoneFaceIndex(sourceId));
    }
    // Packed hearting from E04 uses its own subdued colour, not face-stone grey.
    verts.push(...[[0,0,0],[.2,0,0],[0,.2,0]].flatMap(v=>p(v,[0,0,1],[.205,.211,.195])));
    const v=Float32Array.from(verts), original=v.slice(), output=dryStoneUV(v,ranges);
    assert.deepEqual(v,original);
    assert.equal(valid.size,8);
    assert.deepEqual(output,dryStoneUV(v,ranges));
    assert.equal(output.uv.length,v.length/5);
    for(const r of ranges){
        const tile=stoneFaceIndex(r.sourceId);
        for(let j=r.first;j<r.first+r.count;j++)assert.ok(inside(output.uv[j*2],output.uv[j*2+1],tile));
        assert.ok(output.tint[(r.first+3)*3]>output.tint[r.first*3],'lit top brighter than face');
    }
    assert.ok(inside(...output.uv.slice(-2),8));
    assert.ok(output.tint.at(-1)<output.tint[0]);
});


test('actual fitted backing remains dark and uses its dedicated atlas tile',()=>{
    const r=buildWall({schema:'finux.dry-stone-wall/v1', featureId:'uv-backing',
        points:[[0,0],[2.4,0],[4.8,0]], closed:false, heightAnchor:[0,0],
        exposedHeightFt:4, sloppyBuilding:12, deterioration:0, seed:4217,
        copingStyle:'broad', degradationModel:'weather-first'},()=>5);
    assert.equal(r.status,'preview-ready',JSON.stringify(r.findings));
    const output=dryStoneUV(r.wallMesh.data,r.instances);
    for(const {first,count} of r.core){
        assert.ok(count>0);
        for(let j=first;j<first+count;j++){
            assert.ok(inside(output.uv[j*2],output.uv[j*2+1],8));
            const k=j*10;
            const sun=Math.max(0,-.37*r.wallMesh.data[k+3]-.47*r.wallMesh.data[k+4]+.80*r.wallMesh.data[k+5]);
            assert.ok(output.tint[j*3]<(.50+.44*sun)*.62,'core remains darker under the same light');
        }
    }
    assert.ok(r.core.length>0);
});
