// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import {retainedNativeLink,validateRetainedSuiteLink} from '../js/retained-native-handoff.js';
import {retainedAtlasSource} from '../js/atlas-handoff.js';
import {state} from '../js/finux-release-status.js';
import {apertureRange,selectElevationScale} from '../js/elevation-aperture.js';
test('synthetic public review has no native registry and refuses before native HTTP',async()=>{
    assert.equal(retainedAtlasSource.nativeBindingSha256,null);
    const before=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected fetch')};
    try{
        await assert.rejects(()=>retainedNativeLink({areaId:'wide-west',region:'demo/region.json'},'http://127.0.0.1:8769/',{sourceTool:'atlas'}),/No native registry installed/);
        const u=new URL('http://127.0.0.1:8769/');for(const [k,v] of Object.entries({loadArea:'synthetic',workspace:'local',revision:'a'.repeat(64),returnRegion:'demo/region.json',focusArea:'wide-west',finuxTool:'landscaper',returnSuite:'atlas'}))u.searchParams.set(k,v);
        await assert.rejects(()=>validateRetainedSuiteLink(u.href,'http://127.0.0.1:8769/','atlas'),/No native registry installed/);
        await assert.rejects(()=>validateRetainedSuiteLink(u.href.replace('127.0.0.1','example.test'),'http://127.0.0.1:8769/','atlas'),/Invalid retained suite navigation/);
        assert.equal(calls,0);
    }finally{globalThis.fetch=before}
});
test('public Build disclosure distinguishes actual marker and available mismatch',()=>{
    const marker='suite-first-look-synthetic-v4-same-window';
    assert.match(state(marker,marker).detail,/match/);assert.match(state(marker,'suite-other-review').detail,/Finish\/save/);
    assert.equal(state(marker,'bad').available,null);
});
