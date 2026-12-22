// SPDX-License-Identifier: MIT
import './importmap.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {dryStoneNativeRestriction,prepareDryStoneNative,supportsWallExport} from '../js/dry-stone-native.js';

const wall = (id,x,y,u,v) => ({id,shapePreset:'open-polyline',anchors:[{x,y},{x:u,y:v}],profile:{dryStone:{}}});
const host = wall('host',14,2,0,2), target = wall('target',0,7,14,7);
const arm = {...wall('arm',7,2,12,7),junctionStubOf:'host',junctionStation:.5};
const paired = {...arm,junctionTargetOf:'target',junctionTargetStation:12/14};
const area = (...paintCurves) => ({paintCurves,heights:new Float32Array(4)});
test('straight linked walls require explicit engine opt-in and a valid host graph', () => {
    assert.equal(supportsWallExport(4,[host]),true);
    for (const flag of [undefined,false,1,'true']) assert.equal(supportsWallExport(4,[host,arm],flag),false);
    assert.equal(supportsWallExport(4,[host,arm],true),true);
    assert.equal(dryStoneNativeRestriction(arm,area(arm,host)),'');
    assert.equal(dryStoneNativeRestriction(paired,area(target,host,paired)),'');
    assert.match(dryStoneNativeRestriction(paired,area(host,arm)),/host/);
});
test('invalid linked designs stop before fitting or writing any files',async () => {
    for (const walls of [[arm],[host,host,arm],[host,{...arm,junctionStation:.4}],
        [host,{...arm,junctionStubOf:'arm'}],[host,{...arm,junctionTargetStation:.2}],
        [host,arm,{...arm,id:'duplicate'}],[{...host,closed:true},arm],
        [{...host,profile:{dryStone:{features:[{}]}}},arm],
        [host,{...arm,shapePreset:'open-spline'}],[host,{...arm,...wall('arm',7,2,13,7)}]]) {
        let calls=0;
        await assert.rejects(prepareDryStoneNative(area(...walls),async()=>{calls++;}),/junction|host|wall|station/i);
        assert.equal(calls,0);
    }
});

test('multiple branches on either host require clearance at every seat', async () => {
    const peer = {...wall('second',3.5,2,3.5,-4),junctionStubOf:'host',junctionStation:.75};
    const third = {...wall('third',4,7,4,13),junctionStubOf:'target',junctionStation:4/14};
    assert.equal(dryStoneNativeRestriction(peer,area(host,arm,peer)),'');
    assert.equal(dryStoneNativeRestriction(paired,area(third,host,peer,target,paired)),'');
    for (const [id,x,y,v,t] of [['host',6,2,-4,8/14],['target',11,7,13,11/14]]) {
        const close = {...wall('close',x,y,x,v),junctionStubOf:id,junctionStation:t};
        let calls = 0;
        await assert.rejects(prepareDryStoneNative(area(host,target,paired,close),async()=>{calls++;}),/1\.2 m/);
        assert.equal(calls,0);
    }
});
