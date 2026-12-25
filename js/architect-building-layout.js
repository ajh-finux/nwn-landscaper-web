// SPDX-License-Identifier: MIT
import {createPrimitive,partGeometry,roundStep} from './architect-assembly-model.js';

const EPS=1e-6, WALL=.5, SLAB=.25;
const box=(id,pose,geometry,metadata,kind='block')=>({
    ...createPrimitive(kind,pose,id,{belowGrade:pose[1]<0}),geometry,metadata,
});
const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const range=(a,b)=>[Math.min(a,b),Math.max(a,b)];
const positiveOverlap=(a,b)=>a[0]<b[1]-EPS&&a[1]>b[0]+EPS&&a[2]<b[3]-EPS&&a[3]>b[2]+EPS;
const contains=(r,x,z)=>x>r[0]-EPS&&x<r[1]+EPS&&z>r[2]-EPS&&z<r[3]+EPS;
const extents=p=>[p.pose[0]-p.geometry.width/2,p.pose[0]+p.geometry.width/2,p.pose[2]-p.geometry.depth/2,p.pose[2]+p.geometry.depth/2];
const stamp=p=>JSON.stringify([p.pose,p.geometry]);

export function generateShell({width,depth,height,storeys},makeId=()=>crypto.randomUUID()){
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
export function trustedShell(parts){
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
export function generateDecks(parts,{greatRoom=false}={},makeId=()=>crypto.randomUUID()){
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
export function roomOnDeck(parts,level,from,to,makeId=()=>crypto.randomUUID()){
    const r=[...range(from[0],to[0]),...range(from[2],to[2])];
    if(r[1]-r[0]<.5-EPS||r[3]-r[2]<.5-EPS)throw Error('Choose opposite corners at least 0.5 m apart.');
    const decks=parts.filter(p=>['ground-deck','upper-deck'].includes(p.metadata?.floorRole)&&Math.abs(p.pose[1]+p.geometry.height-level)<EPS);
    const coverage=decks.map(extents);
    if(!coverage.length||cells(r,coverage).some(q=>!coverage.some(d=>contains(d,(q[0]+q[1])/2,(q[2]+q[3])/2))))
        throw Error('The room must fit on this deck without covering an opening.');
    if(decks.some(p=>p.metadata?.reservedStair&&positiveOverlap(r,p.metadata.reservedStair)))throw Error('Leave the stair blockout clear.');
    const rooms=parts.filter(p=>p.metadata?.floorRole==='room'&&p.metadata.floorY===level);
    if(rooms.some(p=>positiveOverlap(r,extents(p))))throw Error('That room overlaps another room on this floor.');
    return box(makeId(),[(r[0]+r[1])/2,level+.015,(r[2]+r[3])/2],
        {width:r[1]-r[0],depth:r[3]-r[2],height:.08},{floorRole:'room',floorY:level,label:'Room '+(rooms.length+1)});
}

export function constructionDiagnostics(parts){
    const shell=trustedShell(parts),levels=deckLevels(parts);
    return {shell:shell?{width:shell.width,depth:shell.depth,storeys:shell.storeys}:null,
        levels,rooms:parts.filter(p=>p.metadata?.floorRole==='room').length,
        issues:[
            ...(!parts.length?['No assembly pieces yet.']:[]),
            ...(shell&&!levels.length?['Shell exists; generate the floor decks next.']:[]),
            ...(shell?.storeys===2&&levels.length>0&&levels.length!==2?['The two-storey shell does not have both decks.']:[]),
            ...(parts.some(p=>p.metadata?.floorRole==='room'&&!levels.includes(p.metadata.floorY))?['At least one room is missing its floor deck.']:[]),
        ]};
}
// Shared, typed only. The caller must pin the draft revision before commit.
// A future chat/MCP adapter uses this dispatcher rather than a second generator.
export function applyBuildingCommand(parts,command,makeId=()=>crypto.randomUUID()){
    switch(command?.type){
        case 'generate-shell':
            if(parts.length)throw Error('Start a blank construction to generate a shell.');
            return generateShell(command,makeId);
        case 'generate-decks':
            return [...parts,...generateDecks(parts,command,makeId)];
        case 'place-room':
            return [...parts,roomOnDeck(parts,command.level,command.from,command.to,makeId)];
        default:throw Error('Unknown construction command.');
    }
}
