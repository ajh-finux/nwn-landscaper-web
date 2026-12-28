// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolveAtlasHandoff,verifyAtlasArea,retainedAtlasSource} from '../js/atlas-handoff.js';
import {validateManifest} from '../atlas/atlas-layer-viewer.js';
import {fingerprintAreaPreview,renderAreaPreview,areaPreviewInvalidation,areaPreviewJob} from '../js/area-preview.js';
import {readPreviewDraft,regionalDraftKey} from '../js/area-preview-overlay.js';
const bytes=fs.readFileSync(new URL('../demo/region.json',import.meta.url)),doc=JSON.parse(bytes);
const manifest=validateManifest(JSON.parse(fs.readFileSync(new URL('../atlas/viewer-manifest.json',import.meta.url))));
const base='http://127.0.0.1:8786/';
const fetcher=async()=>new Response(bytes,{headers:{'content-type':'application/json'}});
test('both unequal synthetic footprints open through real pinned context binding',async()=>{
 for(const id of doc.region.areaIndex.map(e=>e.areaId)){
  const b=await resolveAtlasHandoff({manifest,frame:'region',selected:id,base,fetcher});
  assert.equal(verifyAtlasArea(doc,b).areaId,id);
 }
 await assert.rejects(()=>resolveAtlasHandoff({manifest,frame:'region',selected:'not-registered',base,fetcher}),/unambiguous/);
});
test('draft cache uses immutable revision key and changed footprint',async()=>{
 const storage={getItem:()=>null};
 const draft=await readPreviewDraft(doc,storage);
 assert.equal(draft.pending.size,0);
 const id=doc.region.areaIndex[0].areaId;
 const args={workspace:'synthetic',areaId:id,...draft};
 const first=await fingerprintAreaPreview(doc,args);
 const result=await renderAreaPreview(first);assert.match(result.svg,/<svg/);assert.match(result.label,/schematic/);
 const routes=structuredClone(draft.routes);const route=routes.find(v=>v.kind==='road');route.geometry.coordinates[0][0]+=1;
 const next=await fingerprintAreaPreview(doc,{...args,routes});
 assert.notEqual(next.key,first.key);
 assert(areaPreviewInvalidation(doc,draft.routes,routes).includes(id));
 assert.match(regionalDraftKey(doc),/perf-4/);
 const store=new Map(),jobs=areaPreviewJob({get:async k=>store.get(k),put:async v=>store.set(v.key,v)});
 assert.equal((await jobs.generate(first)).state,'ready');assert.equal((await jobs.generate(first)).state,'cached');
 assert.equal((await jobs.generate(next)).state,'ready');
});
