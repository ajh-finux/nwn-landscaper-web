// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {snapDryStonePoint,snapDryStoneTranslation} from '../js/dry-stone-placement-snap.js';
const grid={grid:true,spacing:2.4,origin:{x:6,y:6},bounds:{sizeX:60,sizeY:60},screen:p=>({x:p.x*40,y:p.y*40})};
test('snap stays on the chosen origin and rejects out-of-bounds lattice points',()=>{
 const a=snapDryStonePoint({x:8.61,y:6.04},grid);
 assert.deepEqual([a.x,a.y,a.kind],[8.4,6,'grid']);
 assert.equal(snapDryStonePoint({x:0,y:0},{...grid,origin:{x:2.3,y:2.3}}),null);
 assert.equal(snapDryStonePoint({x:8.6,y:6.0},{...grid,spacing:0}),null);
});
test('a visible nearby endpoint wins over grid, using screen distance',()=>{
 const a=snapDryStonePoint({x:8.55,y:6.05},{...grid,join:[{x:8.66,y:6.11},{x:8.7,y:6.12}]});
 assert.deepEqual([a.x,a.y,a.kind],[8.66,6.11,'join']);
 assert.equal(snapDryStonePoint({x:9,y:6.05},{...grid,join:[{x:8.66,y:6.11}]}).kind,'grid');
});
test('dragging a piece translates atomically and does not shorten it',()=>{
 const anchors=[{x:6,y:6},{x:8.4,y:6},{x:8.4,y:8.4}];
 const move=snapDryStoneTranslation(anchors,{x:2.51,y:0.1},{...grid,join:[{x:10.91,y:8.59}]});
 assert.equal(move.hit.kind,'join');
 assert(Math.abs(anchors[2].x+move.x-10.91)<1e-9);
 assert(Math.abs(anchors[2].y+move.y-8.59)<1e-9);
 assert.deepEqual(anchors[2],{x:8.4,y:8.4});
});
