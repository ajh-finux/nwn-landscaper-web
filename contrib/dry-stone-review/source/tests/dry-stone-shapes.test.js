// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import './browser.js';
const { Area, SPACING } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { generateShape, angularFenceRun, savedCurveShape, SHAPE_PRESETS, OPEN_RECTANGLE, ANGULAR_CURVE } = await import('../js/paint-curve.js');
const { modularCornerShape } = await import('../js/modular-barrier.js');
const { WATTLE_SPLINE } = await import('../js/wattle-spline-fit.js');
const { DRY_STONE, dryStoneRequest } = await import('../js/dry-stone-profile.js');
const { DRY_STONE_SHAPES, dryStoneShapeGuide, rectangleAxisScale } = await import('../js/dry-stone-shapes.js');
const { wallDefaults } = await import('../js/wall-defaults.js');
const { prepareDryStoneNative } = await import('../js/dry-stone-native.js');
const shapes = ['open-polyline','open-rectangle','rectangle','square','circle','triangle','pentagon','hexagon','octagon','open-zigzag'];
const point = (x,y) => ({x,y,incoming:{x:0,y:0},outgoing:{x:0,y:0}});
const anchorFor = shape => shape==='road' ? [point(7,8),point(19,8)] : shape==='freeform' ? generateShape('circle',point(6,6),point(18,18),4) : shape==='open-polyline' ? [point(8,8),point(16,8),point(16,16)] : shape==='open-zigzag' ? angularFenceRun(point(5,25),point(21,25),45,0,19) : generateShape(shape,point(6,6),point(18,18),({circle:4,triangle:3,pentagon:5,hexagon:6,octagon:8})[shape]??4);
const isClosed = s => s!=='road' && !s.startsWith('open-');
const area = () => Area.create('wallshapes',4,'flat',5);
const cmd = (shape,anchors) => ({type:'brush',tool:'paint',radius:.5,strength:1,curve:{id:'wall-shape',base:null,version:'v1',anchors,...(shape==='road'?{}:{shapePreset:shape}),...(isClosed(shape)?{closed:true}:{}),featureKind:'palisade',layerId:'palisades',authoringOnly:true,profile:{dryStone:DRY_STONE}}});

test('Dry-stone offers all Woven wattle shape families and remembers each default',()=>{
    const ids=DRY_STONE_SHAPES.map(([s])=>s);
    for(const shape of shapes) assert(ids.includes(shape)&&modularCornerShape({style:'wattle',span:.6},shape));
    const wattleChoices=[...SHAPE_PRESETS,OPEN_RECTANGLE,ANGULAR_CURVE].map(p=>p.id).concat('open-polyline',WATTLE_SPLINE).filter(s=>modularCornerShape({style:'wattle',span:.6},s));
    assert.deepEqual(new Set(ids.filter(s=>s!=='freeform' && s!=='squircle')),new Set(wattleChoices.map(s=>s===WATTLE_SPLINE?'road':s)));
    assert(ids.includes('squircle'));
    assert(ids.includes('road')&&modularCornerShape({style:'wattle',span:.6},WATTLE_SPLINE));
    assert(dryStoneShapeGuide(generateShape('circle',point(6,6),point(18,18),5),true,'circle').length>4);
    assert.equal(savedCurveShape({anchors:anchorFor('circle'),closed:true,profile:{dryStone:DRY_STONE}}),'freeform','implicit legacy circles keep the legacy solver');
    const data=new Map(),storage={get:k=>data.get(k),set:(k,v)=>(data.set(k,v),true)};
    for(const shape of ids){wallDefaults(storage).set({shape,termination:'',profile:DRY_STONE});assert.equal(wallDefaults(storage).get().shape,shape);}
});
test('angular guide preserves long straight sides, explicit closure, and does not modify authored anchors',()=>{
    const a=anchorFor('open-polyline'),before=structuredClone(a),g=dryStoneShapeGuide(a,false,'open-polyline',1.5);
    assert.deepEqual(a,before);assert.deepEqual(g[0],[8,8]);assert.deepEqual(g.at(-1),[16,16]);
    assert(g.some(([x,y])=>x>12&&x<14&&y===8));
    assert(g.some(([x,y])=>x===16&&y>12&&y<14));
    assert(g.some(([x,y])=>x>14.5&&x<16&&y>8&&y<9.5));
    assert(!g.some(([x,y])=>x===16&&y===8),'not a mitred corner');
    for(const shape of shapes){const a=anchorFor(shape),g=dryStoneShapeGuide(a,isClosed(shape),shape);assert(g.length>3&&g.length<16000,shape);if(isClosed(shape)) assert.deepEqual(g[0],g.at(-1),shape);else assert.notDeepEqual(g[0],g.at(-1),shape);}
    assert.throws(()=>dryStoneShapeGuide([point(8,8),point(9,8),point(9,9)],false,'open-polyline',1.5),/too short/);
    assert.throws(()=>dryStoneShapeGuide([point(8,8),point(12,8),point(8,8)],false,'open-polyline'),/reverse/);
    assert.equal(dryStoneShapeGuide([point(8,8),point(16,8)],false,'open-polyline'),null);
});
test('all new shapes save, reopen and retain identity through undo and redo; short corner is rejected atomically',()=>{
    for(const shape of [...shapes,'squircle']){const a=area(),doc=new CanvasDocument(a),anchors=anchorFor(shape);assert(doc.apply(cmd(shape,anchors)).changed,shape);const record=structuredClone(a.paintCurves[0]);assert.equal(record.shapePreset,shape);assert.deepEqual(record.anchors,anchors);assert.equal(JSON.stringify(Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true})))).paintCurves[0]),JSON.stringify(record));assert(doc.apply({type:'undo'}).changed);assert.equal(a.paintCurves.length,0);assert(doc.apply({type:'redo'}).changed);assert.deepEqual(a.paintCurves[0],record);assert.deepEqual(a.things,[]);}
    const a=area(),doc=new CanvasDocument(a),before=a.toJSON();const short=cmd('open-polyline',[point(8,8),point(9,8),point(9,9)]);short.curve.profile.dryStone={...DRY_STONE,cornerRadius:1.5};assert.throws(()=>doc.apply(short),/too short/);assert.deepEqual(a.toJSON(),before);
});

test('sharp rectangles and multi-bend runs pass through their authored corners', () => {
    const corners = generateShape('rectangle', point(4,5), point(13,9), 4);
    const guide = dryStoneShapeGuide(corners,true,'rectangle');
    for (const {x,y} of corners) assert(guide.some(([px,py]) => px===x && py===y));
    assert(guide.every(([x,y]) => (x===4 || x===13 || y===5 || y===9)));
    const perimeter=guide.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-guide[i][0],p[1]-guide[i][1]),0);
    assert(Math.abs(perimeter-26)<1e-9);
    const bends=[point(2,2),point(8,2),point(8,5),point(13,5),point(13,10)];
    const run=dryStoneShapeGuide(bends,false,'open-polyline');
    for (const {x,y} of bends) assert(run.some(([px,py])=>px===x && py===y));
    const squircle=generateShape('squircle',point(4,5),point(13,9),4);
    const smooth=dryStoneShapeGuide(squircle,true,'squircle');
    assert(smooth.some(([x,y])=>x>9.5 && y>5 && y<6));
    assert(!smooth.some(([x,y])=>x===4 && y===5));
    const rounded=dryStoneShapeGuide(corners,true,'rectangle',1);
    assert(rounded.some(([x,y])=>x===5 && y===5));
    assert(!rounded.some(([x,y])=>x===4 && y===5));
    const {cornerRadius,...legacy}=DRY_STONE;
    const req=dryStoneRequest(area(),corners,true,legacy,'legacy',SPACING,'rectangle');
    assert.equal(req.spec.cornerRadius,1.5);
    assert.equal(req.spec.sharpJoints,undefined);
    assert.equal(rectangleAxisScale(4.5,4.5,9,4,.5)*9,18);
    assert.equal(rectangleAxisScale(2,0,4,4,.5)*4,4);
    assert.equal(rectangleAxisScale(0,3,4,4,.5),1);
});

// The production classic worker bridge in a genuine independent worker thread.
const bootstrap=`const {parentPort,workerData}=require('node:worker_threads');const {readFileSync}=require('node:fs');const {runInThisContext}=require('node:vm');const source=new URL(workerData);globalThis.self=globalThis;self.postMessage=(...a)=>parentPort.postMessage(...a);globalThis.importScripts=p=>runInThisContext(readFileSync(new URL(p,source),'utf8'),{filename:p});runInThisContext(readFileSync(source,'utf8'),{filename:source.pathname});parentPort.on('message',data=>self.onmessage({data}));`;
function realFit(req){return new Promise((resolve,reject)=>{const w=new Worker(bootstrap,{eval:true,workerData:new URL('../js/dry-stone-worker.js',import.meta.url).href});const timer=setTimeout(()=>{void w.terminate();reject(Error('Real worker timeout'));},90000);w.once('message',r=>{clearTimeout(timer);void w.terminate();resolve(r);});w.once('error',e=>{clearTimeout(timer);void w.terminate();reject(e);});w.postMessage({requestId:1,...req});});}
for(const shape of ['road','freeform',...shapes,'squircle']){test('real E04 fit: '+shape,{timeout:100000},async()=>{
    const a=area(), anchors=shape==='rectangle' ? generateShape('rectangle',point(6,6),point(14,10),4)
        : shape==='open-polyline' ? [point(7,8),point(12,8),point(12,12),point(16,12)] : anchorFor(shape);
    if (shape==='rectangle') for (let i=0;i<a.heights.length;i++) a.heights[i]=5+.08*(i%a.nx)*SPACING;
    const req=dryStoneRequest(a,anchors,isClosed(shape),DRY_STONE,'wall-shape',SPACING,shape);
    const start=performance.now(),got=await realFit(req);
    assert.equal(got.status,'preview-ready',JSON.stringify(got.findings));assert.equal(got.metrics.overlapPairs,0);assert(got.vertices.every(Number.isFinite));assert.equal(got.courseSpans.length,1);
    if (shape==='rectangle') {
        assert.equal(got.metrics.lengthM,24);
        assert.equal(got.metrics.terrainFollow,true);
        const covered=new Set();
        for (let i=0;i<got.vertices.length;i+=10) {
            const x=got.vertices[i], y=got.vertices[i+1];
            assert(x>=-.65 && x<=8.65 && y>=-.65 && y<=4.65);
            assert(Math.min(Math.abs(x),Math.abs(x-8),Math.abs(y),Math.abs(y-4))<.65);
            for (const [cx,cy] of [[0,0],[8,0],[8,4],[0,4]])
                if (Math.hypot(x-cx,y-cy)<.35) covered.add(cx+','+cy);
        }
        assert.equal(covered.size,4,'masonry reaches all four authored corners');
    }
    const expected=req.spec.pathPoints?(isClosed(shape)?req.spec.pathPoints.slice(0,-1):req.spec.pathPoints):req.spec.points;assert.deepEqual(got.courseSpans[0].points,expected);
    console.log(shape,got.metrics.lengthM.toFixed(3)+'m',got.metrics.units+' pieces',((performance.now()-start)/1000).toFixed(2)+'s');
    if(shape==='open-polyline' || process.env.FINUX_DRY_STONE_SHAPE_HEADERS){
        const doc=new CanvasDocument(a);doc.apply(cmd(shape,anchors));
        // Exercise the actual serialization but not the engine: its deployment
        // may have a different byte limit and collision-point count contract.
        let observed;const out=await prepareDryStoneNative(a,r=>{observed=r;return got;});assert.deepEqual(observed.spec.pathPoints,req.spec.pathPoints);assert.deepEqual(out.walls[0].courses[0].points,expected.map(([x,y])=>[x+req.origin[0],y+req.origin[1]]));
        assert.equal(out.revision,req.spec.pathPoints?3:1);
        if (process.env.FINUX_DRY_STONE_SHAPE_HEADERS) {
            const {writeFileSync} = await import('node:fs');
            writeFileSync(process.env.FINUX_DRY_STONE_SHAPE_HEADERS+'/'+shape+'.json',JSON.stringify({paintCurves:a.paintCurves,dryStoneNative:out}));
        }
        if (req.spec.pathPoints) await assert.rejects(prepareDryStoneNative(a,()=>({...got,courseSpans:[{...got.courseSpans[0],points:[[0,0],[1,1]]}]})),/different collision guide/);
    }
});}

test('an explicit radius keeps the rounded masonry fit', {timeout:100000}, async () => {
    const a=area(), corners=generateShape('rectangle',point(6,6),point(12,11),4);
    const req=dryStoneRequest(a,corners,true,{...DRY_STONE,cornerRadius:1.5},'roundwall',SPACING,'rectangle');
    const result=await realFit(req);
    assert.equal(result.status,'preview-ready',JSON.stringify(result.findings));
    assert(Math.abs(result.metrics.lengthM-(22-12+3*Math.PI))<.002);
    assert.equal(result.metrics.overlapPairs,0);
});

for(const choice of ["wall-field","wall-squeeze"]) test("attached sharp sloped run: "+choice, async()=>{
    const a=Area.create("jointqa",6,"flat",5);
    for(let i=0;i<a.heights.length;i++) a.heights[i]=3+.08*(i%a.nx)*SPACING;
    const anchors=[point(15,22),point(25,22),point(25,34),point(40,34)];
    const settings={...DRY_STONE,features:[{id:"seat",choice,fraction:29.5/37}]};
    const req=dryStoneRequest(a,anchors,false,settings,"wall",SPACING,"open-polyline");
    assert.deepEqual(req.openings[0].centre.map(n=>Math.round(n*1000)/1000),[17.5,12]);
    const result=await realFit(req);
    assert.equal(result.status,"preview-ready",JSON.stringify(result.findings));
    assert.equal(result.courseSpans.length,2);
    assert(result.courseSpans[0].points.some(([x,y])=>x===10&&y===0));
    assert(result.courseSpans[0].points.some(([x,y])=>x===10&&y===12));
    assert(result.metrics.terrainFollow);
});

test('two-point angled walls keep the qualified straight attachment packet', () => {
    const a=area(), anchors=[point(5,20),point(35,20)];
    const profile={...DRY_STONE,gate:{choice:'wall-field',fraction:.5}};
    const request=shape=>dryStoneRequest(a,anchors,false,profile,'straight',SPACING,shape);
    assert.deepEqual(request('open-polyline'),request('road'));
});

// The preview-only test above is not a native packet test. Exercise the
// persisted command, its owned Things, the production worker and the encoder.
test('native sharp field gate exports both saved courses', {timeout:100000}, async()=>{
    const a=Area.create('jointqa',6,'flat',5), doc=new CanvasDocument(a);
    for(let i=0;i<a.heights.length;i++) a.heights[i]=3+.08*(i%a.nx)*SPACING;
    const anchors=[point(15,22),point(25,22),point(25,34),point(40,34)];
    const command=cmd('open-polyline',anchors);
    command.curve.profile.dryStone={...DRY_STONE,cornerRadius:0,
        gate:{choice:'wall-field',fraction:29.5/37}};
    assert(doc.apply(command).changed);
    const saved=JSON.parse(JSON.stringify(a.toJSON({exactObjects:true})));
    assert.deepEqual(a.things.map(t=>t.blueprint),['fx_dwga_jambs','fx_dwga_oak']);
    assert.equal(a.groups.length,1);
    assert(doc.apply({type:'undo'}).changed);
    assert.equal(a.things.length,0);
    assert(doc.apply({type:'redo'}).changed);
    const {verifyDryStoneGate}=await import('../js/wall-accessories.js');
    const reopened=Area.fromJSON(JSON.parse(JSON.stringify(a.toJSON({exactObjects:true}))));
    assert.deepEqual(reopened.paintCurves,saved.paintCurves);
    assert.deepEqual(reopened.groups,saved.groups);
    const owned=verifyDryStoneGate(reopened,reopened.paintCurves[0]);
    assert.equal(owned.length,2);
    for(const t of owned){
        assert(Math.abs(t.x-32.5)<.001 && Math.abs(t.y-34)<.001);
        assert(Math.abs(Math.sin(t.bearing))<.001 && Math.cos(t.bearing)>.999);
    }
    let fitted;
    const packet=await prepareDryStoneNative(reopened,async req=>{
        fitted=await realFit(req);
        return fitted;
    });
    assert.equal(packet.revision,3);
    const courses=packet.walls[0].courses;
    assert.equal(courses.length,2);
    for(const [x,y] of [[25,22],[25,34]])
        assert(courses[0].points.some(p=>Math.hypot(p[0]-x,p[1]-y)<.001));
    assert(Math.abs(courses[0].points.at(-1)[0]-31.165)<.001);
    assert(Math.abs(courses[1].points[0][0]-33.835)<.001);
    const wrong=structuredClone(fitted);
    wrong.courseSpans[1].points[0][0]+=.1;
    await assert.rejects(prepareDryStoneNative(reopened,()=>wrong),/different collision guide/);
    if(process.env.FINUX_DRY_STONE_SHARP_GATE_HEADER){
        const {writeFileSync}=await import('node:fs');
        writeFileSync(process.env.FINUX_DRY_STONE_SHARP_GATE_HEADER,JSON.stringify({
            paintCurves:saved.paintCurves,groups:saved.groups,things:saved.things,dryStoneNative:packet
        }));
    }
});
