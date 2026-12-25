// SPDX-License-Identifier: MIT
// Read-only route-station sampling. Native terrain snapshots are not native
// walk surfaces; route Z is authored alignment, not evidence of a bridge deck.
import { sampleRoute } from '../procedural/route-spline.js';
import { placementBounds, sampleElevationLocal } from './region-editor.js';

const finite = Number.isFinite, EPS=1e-7;
const traces=['sourceGround','designGround','alignment','bed','water','nativeWalk','bridgeDeck'];
export const PROFILE_TRACES=[
 ['sourceGround','Retained source terrain','#edb95a'],
 ['designGround','Draft / generated terrain','#68db99'],
 ['alignment','Authored route Z','#eee6fb'],
 ['bed','Generated stream bed','#d5a578'],
 ['water','Route-owned water raster','#5ac7fc'],
 ['nativeWalk','Independently sampled native walk surface','#ccc'],
 ['bridgeDeck','Independently sampled bridge deck','#aaa']
];
const known=(value,reason,source)=>({value:finite(value)?value:null,reason,source});
const absent=reason=>known(null,reason,null);
const areaContains=(b,x,y)=>x>=b.west-EPS&&x<=b.east+EPS&&y>=b.south-EPS&&y<=b.north+EPS;
function rasterAt(r,x,y){
    const i=Math.round((x-r.origin[0])/r.spacing),j=Math.round((y-r.origin[1])/r.spacing);
    return i>=0&&j>=0&&i<r.width&&j<r.height?r.values[j*r.width+i]:null;
}
function index(doc){
    const byId=new Map(doc?.areas?.map(a=>[a.id,a])??[]);
    return (doc?.region?.areaIndex??[]).map(e=>({e,b:placementBounds(e),a:byId.get(e.areaId)}));
}
function sourceText(entry,doc,grid,kind){
    const {e,a}=entry;
    return [kind,e.areaId,e.frame?.source??'recorded area datum', 'offset '+e.placement.z+' m',
        a?.extensions?.proceduralDetail?.level??'retained grid',grid?.spacing!==undefined?'grid '+grid.spacing+' m':'',
        doc.region.sourceHashes?.[e.areaId]?'source SHA-256 '+doc.region.sourceHashes[e.areaId]:'source hash unavailable'].filter(Boolean).join(' · ');
}
function atGround(doc,entries,x,y,grids,kind){
    const candidates=entries.filter(({b})=>areaContains(b,x,y));
    if(!candidates.length)return absent('Outside indexed area coverage');
    const sampled=candidates.map(entry=>{
        const {e,a}=entry,g=grids?.get(e.areaId)??a?.elevation;
        if(!finite(e.placement.z))return absent('Unknown datum in '+e.areaId);
        if(!g)return absent('No loaded elevation grid in '+e.areaId);
        const z=sampleElevationLocal(g,x-e.placement.x,y-e.placement.y);
        return finite(z)?known(z+e.placement.z,'',sourceText(entry,doc,g,kind)):absent('No covered grid sample in '+e.areaId);
    });
    if(sampled.some(v=>v.value===null))return absent(sampled.filter(v=>v.value===null).map(v=>v.reason).join('; '));
    if(sampled.some(v=>Math.abs(v.value-sampled[0].value)>.05))return absent('Shared-edge elevations disagree by more than 0.05 m; resolve seam');
    // At a reconciled seam retain both sources, do not average distinct elevations.
    return known(sampled[0].value,'',sampled.map(v=>v.source).join(' | '));
}
function routeWaterAt(doc,entries,route,x,y,kind){
    const candidates=entries.filter(({b})=>areaContains(b,x,y));
    if(!candidates.length)return absent('Outside indexed area coverage');
    const results=[];
    for(const entry of candidates){
        const {e,a}=entry;
        if(!finite(e.placement.z))return absent('Unknown datum in '+e.areaId);
        const matches=a?.rasters?.filter(r=>r.kind===kind&&r.provenance?.parentRouteId===route.id&&r.provenance?.owner==='procedural-generation')??[];
        for(const r of matches){
            const v=rasterAt(r,x-e.placement.x,y-e.placement.y);
            if(kind==='water-bed-coverage'){
                if(!(finite(v)&&v>0)||!a.elevation)continue;
                // Use exact raster grid correspondence when sampling the generated bed.
                // Nearest coverage cell and bilinear height are distinct; never extrapolate.
                const z=sampleElevationLocal(a.elevation,x-e.placement.x,y-e.placement.y);
                if(finite(z))results.push(known(z+e.placement.z,'',sourceText(entry,doc,a.elevation,'Generated bed; parent '+route.id+' · coverage '+r.id)));
            } else if(finite(v))results.push(known(v+e.placement.z,'',sourceText(entry,doc,r,'Nearest route-owned water cell · '+r.id)));
        }
    }
    if(!results.length)return absent('No route-owned '+(kind==='water'?'wet surface':'bed coverage')+' sample');
    if(results.some(v=>Math.abs(v.value-results[0].value)>.05))return absent('Shared-edge route evidence disagrees');
    return known(results[0].value,'',results.map(v=>v.source).join(' | '));
}
// Upper bound prevents a long regional route from locking the UI. Station gap
// is explicit; each station uses arc length of the existing bounded spline approximation.
export function routeStations(route,requestedStep=2,maxSamples=1025){
    if(!finite(requestedStep)||requestedStep<=0||!Number.isSafeInteger(maxSamples)||maxSamples<2||maxSamples>4097)throw Error('Invalid profile resolution');
    const points=sampleRoute(route), legs=[];
    let length=0;
    for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],d=Math.hypot(b[0]-a[0],b[1]-a[1]);
        if(d>EPS){legs.push({a,b,start:length,d});length+=d;}
    }
    if(!finite(length)||length<=EPS)throw Error('Route has no horizontal length');
    const count=Math.max(1,Math.min(maxSamples-1,Math.ceil(length/requestedStep))),step=length/count;
    let leg=0;
    const stations=Array.from({length:count+1},(_,i)=>{
        const station=i===count?length:i*step;
        while(leg+1<legs.length&&station>legs[leg].start+legs[leg].d+EPS)leg++;
        const {a,b,start,d}=legs[leg],t=Math.max(0,Math.min(1,(station-start)/d));
        const z=finite(a[2])&&finite(b[2])?a[2]+(b[2]-a[2])*t:t<=EPS&&finite(a[2])?a[2]:t>=1-EPS&&finite(b[2])?b[2]:null;
        return {station,x:a[0]+(b[0]-a[0])*t,y:a[1]+(b[1]-a[1])*t,z};
    });
    return {length,step,stations};
}
export function routeProfile({route,source,current=source,grids=new Map(),draft=false,generated=false,requestedStep=2}){
    const profile=routeStations(route,requestedStep);
    const originalIndex=index(source),currentIndex=index(current);
    const samples=profile.stations.map(s=>{
        const sourceGround=atGround(source,originalIndex,s.x,s.y,null,'Retained source terrain');
        const designGround=draft||generated?atGround(current,currentIndex,s.x,s.y,grids,generated?'Unsaved generated terrain':'Authored elevation draft'):absent('No separate draft / generated terrain');
        const alignment=finite(s.z)?known(s.z,'','Explicit physical Z in selected route geometry; not a deck or water observation'):absent('No authored physical Z at this station');
        const river=['river','stream'].includes(route.kind);
        const bed=river?routeWaterAt(current,currentIndex,route,s.x,s.y,'water-bed-coverage'):absent('Not a stream route');
        const water=river?routeWaterAt(current,currentIndex,route,s.x,s.y,'water'):absent('Not a stream route');
        return {...s,values:{sourceGround,designGround,alignment,bed,water,nativeWalk:absent('No independent native walk-surface samples available'),bridgeDeck:absent('No independent bridge-deck samples available')},slope:null};
    });
    for(let i=1;i<samples.length;i++){
        const a=samples[i-1],b=samples[i],z0=a.values.sourceGround.value,z1=b.values.sourceGround.value;
        if(finite(z0)&&finite(z1))b.slope=100*(z1-z0)/(b.station-a.station);
    }
    return {...profile,routeId:route.id,samples};
}
export function nearestProfileStation(profile,x,y){
    let best=-1,d=Infinity;
    for(const [i,s] of (profile?.samples??[]).entries()){
        const q=Math.hypot(s.x-x,s.y-y);if(q<d){d=q;best=i;}
    }
    return {index:best,distance:d};
}
export function profilePath(samples,key,x,y){
    let path='',started=false;
    for(const s of samples){
        const v=s.values[key].value;
        if(!finite(v)){started=false;continue;}
        path+=(started?'L':'M')+x(s.station).toFixed(2)+' '+y(v).toFixed(2)+' ';
        started=true;
    }
    return path.trim();
}
