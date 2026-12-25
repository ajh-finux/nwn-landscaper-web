// SPDX-License-Identifier: MIT
import {createPrimitive,partGeometry,facePoint} from './architect-assembly-model.js';
import {generateShell,generateDecks} from './architect-building-layout.js';

export const finishStyles=Object.freeze({
    tudor:{label:'Tudor timber & stone',description:'Warm plaster and stone with dark timber and brown roof tiles.',wall:0xc3ab8f,roof:0x936a57,detail:0x684938},
    civic:{label:'Cut-stone civic',description:'Cool stone walls and a slate-toned roof.',wall:0x9cabb0,roof:0x697d91,detail:0x596472},
    rustic:{label:'Weathered timber',description:'A warmer timber shell and muted thatch tones.',wall:0xa08766,roof:0xbb9e60,detail:0x755842},
});
export const adornments=[
    {id:'tudor-window',type:'Window',label:'Oak mullioned window',style:'tudor',width:1.25,height:1.4},
    {id:'tudor-door',type:'Door',label:'Planked oak door',style:'tudor',width:1.25,height:2.25},
    {id:'tudor-chimney',type:'Chimney',label:'Twin-pot chimney',style:'tudor',width:1.25,height:1.6},
    {id:'civic-window',type:'Window',label:'Stone-sill window',style:'civic',width:1.5,height:1.25},
    {id:'civic-door',type:'Door',label:'Recessed paneled door',style:'civic',width:1.25,height:2.25},
    {id:'civic-chimney',type:'Chimney',label:'Capped stone stack',style:'civic',width:1.5,height:1.7},
    {id:'rustic-window',type:'Window',label:'Shuttered window',style:'rustic',width:1.1,height:1.1},
    {id:'rustic-door',type:'Door',label:'Board-and-batten door',style:'rustic',width:1.0,height:2.0},
    {id:'rustic-chimney',type:'Chimney',label:'Fieldstone chimney',style:'rustic',width:1.5,height:1.5},
];
export const ages=['New','Weathered','Old'];
export const damages=['Intact','Worn','Damaged'];
export const categories=['Window','Door','Chimney'];
export function reviewDefaults(raw={}){
    return {style:Object.hasOwn(finishStyles,raw?.style)?raw.style:'tudor',filter:raw?.filter!==false,
        category:categories.includes(raw?.category)?raw.category:'Window'};
}
export function pickerAdornments(raw){
    const {style,filter,category}=reviewDefaults(raw);
    return adornments.filter(p=>p.type===category&&(!filter||p.style===style));
}
export function flatFinish(kind,role,style){
    const f=finishStyles[reviewDefaults({style}).style];
    return f[(['wall','roof','detail'].includes(role))?role:
        ['prism','wedge','pyramid'].includes(kind)?'roof':
            ['sphere','cone','cylinder'].includes(kind)?'detail':'wall'];
}
export function sampleConstruction(makeId=()=>crypto.randomUUID()){
    const specs=[
        ['block',[-2.25,0,0],1.5,6,3,'wall'],['block',[2.25,0,0],1.5,6,3,'wall'],
        ['block',[0,0,-2.75],3,.5,3,'wall'],
        ['block',[-1,0,2.75],1,.5,3,'wall'],['block',[1,0,2.75],1,.5,3,'wall'],
        ['block',[0,2.25,2.75],1,.5,.75,'wall'],
        ['prism',[0,3,0],6.5,6.5,2.5,'roof'],
        ['block',[2,2.6,-1.7],.9,.9,2.8,'detail'],
    ];
    return specs.map(([kind,pose,width,depth,height,role])=>({
        ...createPrimitive(kind,pose,makeId()),geometry:{width,depth,height},metadata:{finishRole:role},
    }));
}
export function sampleGreatRoom(makeId=()=>crypto.randomUUID()){
    const shell=generateShell({width:10,depth:12,height:3,storeys:2},makeId);
    return [...shell,...generateDecks(shell,{greatRoom:true},makeId)].map(p=>({
        ...p,metadata:{...p.metadata,sample:'great-room'},
    }));
}

// Decorative ghosts use only actual flat primitive faces. The preview does not cut
// openings, add collision, or pretend to use the final art asset.
export function adornmentMark(part,portId,impact,component,step){
    const p=partGeometry(part)?.ports.find(f=>f.id===portId);
    if(!p||!component||!Number.isFinite(step)||step<=0)return null;
    const chimney=component.type==='Chimney';
    if(chimney?(p.axis!==1||p.sign!==1):p.axis===1)return null;
    const pt=facePoint(p,impact,step), vertical=p.tangents.indexOf(1);
    if(chimney){
        const r=component.width/2;
        if(p.radii.some(v=>v<r))return null;
        for(const [i,t] of p.tangents.entries())pt[t]=Math.max(p.point[t]-p.radii[i]+r,Math.min(p.point[t]+p.radii[i]-r,pt[t]));
        if(p.disk&&Math.hypot(...p.tangents.map(t=>pt[t]-p.point[t]))+Math.SQRT2*r>p.radii[0])return null;
        pt[1]+=component.height/2;
    }else{
        const sizes=p.tangents.map(t=>(t===1?component.height:component.width)/2);
        if(sizes.some((s,i)=>s>p.radii[i]))return null;
        for(const [i,t] of p.tangents.entries()){
            const lo=p.point[t]-p.radii[i]+sizes[i],hi=p.point[t]+p.radii[i]-sizes[i];
            pt[t]=component.type==='Door'&&i===vertical?lo:Math.min(hi,Math.max(lo,pt[t]));
        }
        pt[p.axis]+=.035*p.sign;
    }
    const dims=chimney?[component.width,component.height,component.width]:
        p.axis===0?[.09,component.height,component.width]:[component.width,component.height,.09];
    return {center:pt,dims,hostId:part.id,portId,hostSignature:adornmentHostSignature(part)};
}

export function adornmentHostSignature(part){
    return partGeometry(part)?JSON.stringify([part.classId,part.pose,part.geometry.width,part.geometry.depth,part.geometry.height]):null;
}
export function adornmentNeedsReview(mark,parts){
    const revision=adornmentHostSignature(parts.find(p=>p.id===mark.hostId));
    return !revision||revision!==mark.hostSignature;
}

// Clipping is a derived viewport rule. Stored geometry is never altered.
export function clipPreviewAtGrade(part,step){
    return step>=6&&part?.showBelowGrade!==true;
}

export function floorAdjustment(parts,oldHeight,nextHeight){
    const result={extend:[],move:[],review:[]};
    if(!Number.isFinite(oldHeight)||!Number.isFinite(nextHeight)||nextHeight<=0||Math.abs(nextHeight-oldHeight)<1e-6)return result;
    const low=Math.min(oldHeight,nextHeight),high=Math.max(oldHeight,nextHeight),near=(a,b)=>Math.abs(a-b)<1e-6;
    for(const [i,p] of parts.entries()){
        const g=partGeometry(p);if(!g)continue;
        const bottom=p.pose[1],top=bottom+p.geometry.height,name=g.label+' '+(i+1);
        if(p.locked&&bottom<=high&&top>=low){result.review.push(name+' · locked');continue;}
        if(near(bottom,oldHeight)||(p.metadata?.floorRole==='upper-deck'&&near(top,oldHeight))||
            (p.metadata?.floorRole==='upper-roof'&&bottom>oldHeight))result.move.push(name);
        else if(g.kind==='block'&&near(top,oldHeight)&&bottom<low)result.extend.push(name);
        else if(bottom<high&&top>low)result.review.push(name);
    }
    return result;
}
