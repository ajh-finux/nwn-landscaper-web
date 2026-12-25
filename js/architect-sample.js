// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Pure excerpts from the public Architect review. Only the sample and inspection API leave this module.

// assembly-components.js
// Only installed application code registers handlers. Saved records are JSON data.
function assemblyRegistry() {
    const handlers = new Map();
    return {
        register(classId, version, describe) {
            const key = JSON.stringify([classId, version]);
            if (handlers.has(key) || typeof describe !== 'function') throw new Error('Invalid class registration');
            handlers.set(key, describe);
        },
        inspect(record) {
            if (record?.envelopeVersion !== 1) return null;
            const handler = handlers.get(JSON.stringify([record?.classId, record?.version]));
            if (!handler || typeof record.id !== 'string' || !record.id) return null;
            return handler(structuredClone(record));
        },
    };
}

// architect-assembly-model.js
const primitives=Object.freeze({
    block:{label:'Block',width:4,depth:3,height:2.5,fields:['width','depth','height']},
    cube:{label:'Cube',width:2,depth:2,height:2,fields:['height']},
    wedge:{label:'Wedge',width:4,depth:3,height:2,fields:['width','depth','height']},
    cylinder:{label:'Cylinder',width:2,depth:2,height:2.5,fields:['radius','height']},
    cone:{label:'Cone',width:2,depth:2,height:2.5,fields:['radius','height']},
    pyramid:{label:'Pyramid',width:3,depth:3,height:2.5,fields:['width','depth','height']},
    prism:{label:'Triangular Prism',width:4,depth:4,height:2,fields:['width','depth','height']},
    sphere:{label:'Sphere',width:2,depth:2,height:2,fields:['radius']},
});
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const eps=1e-6;
const axes=['X','Y','Z'];
const classId=kind=>'finux.geometry.'+kind;
const registry=assemblyRegistry();
function roundStep(value,step){return Math.round(value/step)*step;}
export function partGeometry(part) {return registry.inspect(part);}
for(const [kind,spec] of Object.entries(primitives))registry.register(classId(kind),1,part=>{
    const {width,depth,height}=part.geometry??{}, at=part.pose;
    if(![width,depth,height].every(v=>finite(v,.05,100))||!Array.isArray(at)||at.length!==3||
        !at.every(v=>finite(v,-500,500))||(at[1]<0&&part.belowGrade!==true)||at[1]+height>500||
        (['cube','cone','cylinder','sphere'].includes(kind)&&Math.abs(width-depth)>eps)||
        (['cube','sphere'].includes(kind)&&Math.abs(width-height)>eps))return null;
    const half=[width/2,height/2,depth/2],center=[at[0],at[1]+height/2,at[2]];
    const disk=['cylinder','cone'].includes(kind);
    const supported=kind==='block'||kind==='cube'?['X-','X+','Y-','Y+','Z-','Z+']:
        kind==='cylinder'?['Y-','Y+']:kind==='wedge'?['Y-','Z+']:kind==='sphere'?[]:['Y-'];
    const ports=supported.map(id=>{
        const axis=axes.indexOf(id[0]),sign=id[1]==='+'?1:-1,tangents=[0,1,2].filter(a=>a!==axis);
        const point=[...center];point[axis]+=sign*half[axis];
        return {id,axis,sign,tangents,point,radii:tangents.map(i=>half[i]),disk};
    });
    return {kind,label:spec.label,fields:spec.fields,half,center,ports};
});
function createPrimitive(kind,pose,id=crypto.randomUUID(),{belowGrade=false}={}){
    if(!Object.hasOwn(primitives,kind))throw Error('Choose a supported primitive.');
    const {width,depth,height}=primitives[kind];
    const result={envelopeVersion:1,id,classId:classId(kind),version:1,geometry:{width,depth,height},pose:[...pose],...(belowGrade&&pose[1]<0?{belowGrade:true}:{})};
    if(!partGeometry(result))throw Error('Place within the assembly grid.');
    return result;
}

// architect-building-layout.js
const EPS=1e-6, WALL=.5, SLAB=.25;
const box=(id,pose,geometry,metadata,kind='block')=>({
    ...createPrimitive(kind,pose,id,{belowGrade:pose[1]<0}),geometry,metadata,
});
const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const contains=(r,x,z)=>x>r[0]-EPS&&x<r[1]+EPS&&z>r[2]-EPS&&z<r[3]+EPS;
const stamp=p=>JSON.stringify([p.pose,p.geometry]);

function generateShell({width,depth,height,storeys},makeId=()=>crypto.randomUUID()){
    if(!valid(width,7,60)||!valid(depth,8,60)||!valid(height,2.5,6)||![1,2].includes(storeys))
        throw Error('Use a width of 7–60 m, depth of 8–60 m, and storey height of 2.5–6 m.');
    width=roundStep(width,.25);depth=roundStep(depth,.25);height=roundStep(height,.25);
    const shell={width,depth,height,storeys,totalWalls:storeys*4+2},out=[];
    function wall(x,y,z,w,d,h){
        const part=box(makeId(),[x,y,z],{width:w,depth:d,height:h},{floorRole:'wall',finishRole:'wall'});
        part.metadata.shellSpec=shell;part.metadata.shellStamp=stamp(part);out.push(part);
    }
    for(let i=0;i<storeys;i++){
        const y=i*height, half=width/2, end=(depth-WALL)/2;
        wall(-half+WALL/2,y,0,WALL,depth,height);wall(half-WALL/2,y,0,WALL,depth,height);
        wall(0,y,-end,width-2*WALL,WALL,height);
        if(i)wall(0,y,end,width-2*WALL,WALL,height);
        else{
            const span=(width-2*WALL-2)/2;
            wall(-1-span/2,0,end,span,WALL,height);wall(1+span/2,0,end,span,WALL,height);
            wall(0,2.25,end,2,WALL,height-2.25);
        }
    }
    out.push(box(makeId(),[0,storeys*height,0],{width:width+.5,depth:depth+.5,height:2},
        {floorRole:storeys===2?'upper-roof':'roof',finishRole:'roof'},'prism'));
    return out;
}
function trustedShell(parts){
    const walls=parts.filter(p=>p?.metadata?.shellSpec);
    const s=walls[0]?.metadata.shellSpec;
    if(!s||!valid(s.width,7,60)||!valid(s.depth,8,60)||!valid(s.height,2.5,6)||![1,2].includes(s.storeys)||
        s.totalWalls!==s.storeys*4+2||walls.length!==s.totalWalls||
        walls.some(p=>JSON.stringify(p.metadata.shellSpec)!==JSON.stringify(s)||p.metadata.shellStamp!==stamp(p)))return null;
    return s;
}
function cells(bounds,rects){
    const breaks=(lo,hi,a,b)=>[...new Set([bounds[lo],bounds[hi],...rects.flatMap(r=>[r[a],r[b]])
        .filter(v=>v>bounds[lo]+EPS&&v<bounds[hi]-EPS)])].sort((x,y)=>x-y);
    const xs=breaks(0,1,0,1),zs=breaks(2,3,2,3);
    return xs.slice(1).flatMap((x,i)=>zs.slice(1).map((z,j)=>[xs[i],x,zs[j],z]));
}
function generateDecks(parts,{greatRoom=false}={},makeId=()=>crypto.randomUUID()){
    const s=trustedShell(parts);
    if(!s)throw Error('Deck generation requires an unmodified generated shell.');
    if(parts.some(p=>p.metadata?.layoutDeck))throw Error('Decks already exist. Undo generation to try another layout.');
    const x=s.width/2-WALL,z=s.depth/2-WALL, bounds=[-x,x,-z,z];
    const stair=s.storeys===2?[x-1.75,x-.25,-z+.25,-z+2.75]:null;
    const voids=stair?[{role:'stair-opening',rect:stair}]:[];
    if(s.storeys===2&&greatRoom)voids.push({role:'great-room-void',rect:[-2,2,-2.5,2.5]});
    const deck=(r,y,role)=>box(makeId(),[(r[0]+r[1])/2,y-SLAB,(r[2]+r[3])/2],{width:r[1]-r[0],depth:r[3]-r[2],height:SLAB},
        {floorRole:role,finishRole:'wall',layoutDeck:true,floorY:y,...(role==='ground-deck'&&stair?{reservedStair:stair}:{})});
    // Subdivide only at boundaries of actual voids; do not mask an intact slab.
    const made=[deck(bounds,0,'ground-deck')];
    if(s.storeys===2){
        for(const r of cells(bounds,voids.map(v=>v.rect))){
            const x=(r[0]+r[1])/2,z=(r[2]+r[3])/2;
            if(!voids.some(v=>contains(v.rect,x,z)))made.push(deck(r,s.height,'upper-deck'));
        }
    }
    return made;
}
export function deckLevels(parts){
    return [...new Set(parts.filter(p=>['ground-deck','upper-deck'].includes(p.metadata?.floorRole))
        .map(p=>p.pose[1]+p.geometry.height).filter(Number.isFinite))].sort((a,b)=>a-b);
}

// architect-design-review.js
export function sampleGreatRoom(makeId=()=>crypto.randomUUID()){
    const shell=generateShell({width:10,depth:12,height:3,storeys:2},makeId);
    return [...shell,...generateDecks(shell,{greatRoom:true},makeId)].map(p=>({
        ...p,metadata:{...p.metadata,sample:'great-room'},
    }));
}
