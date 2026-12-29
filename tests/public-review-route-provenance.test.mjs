// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {validateManifest,atlasDisplayLayers,atlasPresentationOrder,createZoneProposal,importZoneProposals,exportZoneProposals} from '../atlas/atlas-layer-viewer.js';
const manifest=JSON.parse(fs.readFileSync(new URL('../atlas/viewer-manifest.json',import.meta.url))),ev=fs.readFileSync(new URL('../demo/atlas-route-evidence.json',import.meta.url));
test('synthetic evidence partition preserves authored road and river separately',()=>{
 const layers=atlasDisplayLayers(validateManifest(manifest)),h=layers.find(l=>l.id==='procedural-routes'),p=layers.find(l=>l.id==='procedural-plan-routes'),auth=layers.find(l=>l.id==='authored-routes');
 assert.equal(h.visible,false);assert.equal(p.visible,false);assert.equal(p.routeLineDash,true);assert.deepEqual(h.features.map(f=>f.id),['demo-historic-road']);assert.deepEqual(p.features.map(f=>f.id),['demo-proposed-road']);
 assert.deepEqual(auth,manifest.layers.find(l=>l.id==='authored-routes'));assert.notEqual(auth.visible,false);assert(auth.features.some(f=>f.kind==='river'));assert.equal(manifest.routePresentation.sourceOverviewSha256,crypto.createHash('sha256').update(ev).digest('hex'));
 assert.deepEqual([...h.features,...p.features],JSON.parse(ev).features.map(x=>x.feature));
});
test('absent metadata leaves original evidence unchanged; same evidence proposal basis survives presentation',()=>{
 const original=structuredClone(manifest);delete original.routePresentation;
 assert.deepEqual(atlasDisplayLayers(validateManifest(original)),original.layers);
 const proposal=createZoneProposal(original,{id:'synthetic-zone',kind:'forest',frame:'region',points:[[2,2],[4,2],[4,4]]});
 assert.deepEqual(importZoneProposals(manifest,exportZoneProposals(original,[proposal])),[proposal]);
 const prior=original.layers.filter(l=>l.frame==='region').map(l=>l.id),natural=atlasDisplayLayers(manifest).filter(l=>l.frame==='region').map(l=>l.id).reverse(),next=atlasPresentationOrder(natural,prior);assert.deepEqual(next.filter(x=>x!=='procedural-plan-routes'),prior);
});
test('invalid synthetic provenance fails closed instead of relabeling water',()=>{
 for(const mutate of [
  x=>x.routePresentation.planningIds.push('demo-historic-road'),
  x=>x.routePresentation.historicalIds=[],
  x=>x.routePresentation.sourceLayerSha256='0'.repeat(64),
  x=>x.layers.find(l=>l.id==='procedural-routes').features[0].kind='river'
 ]){const a=structuredClone(manifest);mutate(a);assert.throws(()=>validateManifest(a));}
});
