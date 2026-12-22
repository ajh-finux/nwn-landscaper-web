// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planDryStoneStraightBay } from '../js/dry-stone-placement-snap.js';

const bounds={sizeX:60,sizeY:60};
const screen=p=>({x:p.x*20,y:p.y*20});
const grid={grid:true,spacing:2.4,origin:{x:6,y:6},screen};
const points=p=>p?.anchors.map(a=>[+a.x.toFixed(8),+a.y.toFixed(8)]);

test('a sighted bay follows the nonzero grid at exact module spacing',()=>{
    assert.deepEqual(points(planDryStoneStraightBay({x:18.2,y:20.3},{bounds,snap:grid})),[[18,20.4],[20.4,20.4]]);
});
test('a matching endpoint beats the grid and does not stretch the piece',()=>{
    const plan=planDryStoneStraightBay({x:18.14,y:20.3},{bounds,snap:{...grid,join:[{x:18.26,y:20.51}]}});
    assert.equal(plan.hit.kind,'join');
    assert.deepEqual(points(plan),[[18.26,20.51],[20.66,20.51]]);
});
test('the far tip can attach without moving away from the chosen axis',()=>{
    const plan=planDryStoneStraightBay({x:20.4,y:20.4},{facing:1,bounds,snap:{...grid,join:[{x:20.51,y:22.77}]}});
    assert.deepEqual(points(plan),[[20.51,20.37],[20.51,22.77]]);
});
test('each quarter-turn stays straight, and an out-of-map or short bay is blocked',()=>{
    const p={x:18,y:18};
    assert.deepEqual(points(planDryStoneStraightBay(p,{bounds,facing:2})),[[18,18],[15.6,18]]);
    assert.deepEqual(points(planDryStoneStraightBay(p,{bounds,facing:3})),[[18,18],[18,15.6]]);
    assert.equal(planDryStoneStraightBay({x:59,y:10},{bounds}),null);
    assert.equal(planDryStoneStraightBay(p,{bounds,length:.55}),null);
});
