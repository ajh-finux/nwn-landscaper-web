// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';
const { Area, SPACING } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { createAuthoringLayers } = await import('../js/authoring-layers.js');
const { WALL_ACCESSORIES, wallAccessoryPlacement } = await import('../js/wall-accessories.js');

const area = () => Area.create('wallqa', 4, 'flat', 5);
const command = (choice, flanks = false, overrides = {}) => ({
    type: 'create', kind: 'thing', wallAccessory: {
        id: 'wallqa-00112233-4455-6677-8899-aabbccddeeff', choice,
        x: 20, y: 20, bearing: 0, flanks, ...overrides,
    },
});
const snapshot = a => JSON.parse(JSON.stringify(a.toJSON({ exactObjects:true })));
function refuse(a,c,reason) {
    const b = snapshot(a), n=a.undoStack.length;
    assert.throws(() => new CanvasDocument(a).apply(c),reason);
    assert.deepEqual(snapshot(a),b);
    assert.equal(a.undoStack.length,n);
}

test('all ten Wall accessories place only their registered assets without altering terrain', () => {
    assert.equal(Object.keys(WALL_ACCESSORIES).length,10);
    for (const [choice,spec] of Object.entries(WALL_ACCESSORIES)) {
        const a=area(), doc=new CanvasDocument(a), b=snapshot(a);
        const result=doc.apply(command(choice));
        assert.equal(result.changed,true,choice);
        assert.deepEqual(a.things.map(t=>[t.kind,t.blueprint,t.x,t.y,t.bearing]),
            spec.parts.map(p=>[p.kind,p.ref,20,20,0]));
        assert.equal(a.groups.length,spec.parts.length>1?1:0);
        assert.deepEqual(snapshot(a).heights,b.heights);
        assert.deepEqual(snapshot(a).materials,b.materials);
        assert.equal(a.paintCurves.length,0);
        assert.deepEqual(snapshot(Area.fromJSON(snapshot(a))),snapshot(a));
    }
});

test('all measured gates optionally place both exact rotated wall flanks, in one Undo/Redo group', () => {
    const choices=Object.entries(WALL_ACCESSORIES).filter(([,spec])=>spec.use==='gate');
    assert.equal(choices.length,5);
    for (const [choice] of choices) {
        const a=area(), doc=new CanvasDocument(a), c=command(choice,true,{bearing:Math.PI/2}), before=snapshot(a);
        doc.apply(c);
        const after=snapshot(a), g=a.groups[0];
        assert.equal(a.undoStack.length,1);
        assert.equal(g.id,c.wallAccessory.id);
        assert.deepEqual(g.members,a.things.map(t=>'thing:'+t.id));
        assert.deepEqual(a.things.map(t=>t.x),[20,20,20,20]);
        assert.deepEqual(a.things.map(t=>t.y),[20,20,16.265,23.735]);
        assert.deepEqual(a.things.map(t=>t.bearing),Array(4).fill(Math.PI/2));
        assert.deepEqual(a.things.slice(2).map(t=>t.blueprint),['fx_dwga_wall4','fx_dwga_wall4']);
        assert.deepEqual(snapshot(Area.fromJSON(after)),after);
        doc.apply({type:'undo'});
        assert.deepEqual(snapshot(a),{...before,nextThingId:after.nextThingId});
        doc.apply({type:'redo'});
        assert.deepEqual(snapshot(a),after);
    }
});

test('slope, edge, unsupported flank, overlapping placements and foreign commands fail before any edit', () => {
    const a=area();
    for (let j=0;j<a.ny;j++) for (let i=0;i<a.nx;i++) a.heights[j*a.nx+i]+= .1*i*SPACING;
    refuse(a,command('wall-field',true),/level to 1 mm/);
    refuse(area(),command('wall-field',true,{x:4}),/exceeds the area boundary/);
    refuse(area(),command('wall-field',false,{y:39.8}),/exceeds the area boundary/);
    refuse(area(),command('wall-squeeze',true),/no verified matching native wall sections/);
    refuse(area(),command('wall-taper',false,{role:'unverified'}),/Invalid Wall accessory/);
    const b=area();
    new CanvasDocument(b).apply(command('wall-field'));
    refuse(b,command('wall-field',false,{id:'wallqa-00112233-4455-6677-8899-111111111111'}),/Clear existing objects/);
    const c=area();
    c.authoringLayers=createAuthoringLayers();
    c.authoringLayers.layers.find(l=>l.id==='objects').locked=true;
    refuse(c,command('wall-ladder'),/hidden or locked/);
});

test('qualified gate footing is checked ahead of the closed leaf where the door swings', () => {
    const a=area(), y=21.875, x=19.375;
    const {i,j}=a.sampleAt(x,y);
    a.heights[j*a.nx+i]+= .012;
    assert.throws(()=>wallAccessoryPlacement(a,'wall-arch-iron',20,20,0),/level to 1 mm/);
});
