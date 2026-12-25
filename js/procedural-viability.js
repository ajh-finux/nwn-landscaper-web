// SPDX-License-Identifier: MIT
import { placementBounds, sampleElevationLocal } from './region-editor.js';
import { segmentInterval } from './region-loader.js';
import { routeControls, sampleRoute } from '../procedural/route-spline.js';

const EPS = 1e-7, TOL = .05, MAX = 16384;
const fmt = n => n.toFixed(2) + ' m';
const point = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const near = (a,b) => Math.abs(a-b) <= EPS;
const boxAt = p => ({west:p[0], east:p[0], south:p[1], north:p[1]});
const inside = (b,p) => p[0] >= b.west-EPS && p[0] <= b.east+EPS && p[1] >= b.south-EPS && p[1] <= b.north+EPS;
const finding = (code,severity,areaIds,text,where,advice,extra={}) =>
    ({code,severity,areaIds,text,where,advice,...extra});

export function makeViabilityIndex(doc) {
    const areas = new Map(doc.areas.map(a => [a.id,a]));
    const entries = doc.region.areaIndex.map(e => ({...e,b:placementBounds(e),a:areas.get(e.areaId)}));
    const byId = new Map(entries.map(e => [e.areaId,e]));
    const edges = [];
    for (let i=0;i<entries.length;i++) for (let j=i+1;j<entries.length;j++) {
        const a=entries[i], b=entries[j];
        for (const vertical of [true,false]) {
            const [lo,hi,start,end,axis] = vertical ? ['west','east','south','north',0] : ['south','north','west','east',1];
            const from=Math.max(a.b[start],b.b[start]), to=Math.min(a.b[end],b.b[end]);
            if (to-from <= EPS) continue;
            const first=a.b[lo] < b.b[lo] ? a : b, second=first===a ? b : a;
            const l=first.b[hi], r=second.b[lo];
            // A non-touching boundary is a gap only where the manifest explicitly
            // places the rectangles in successive cells along this axis.
            if (!near(l,r) && !(r>l && second.coord[axis]-first.coord[axis]===1 &&
                    second.coord[1-axis]===first.coord[1-axis])) continue;
            edges.push({a:first,b:second,vertical,from,to,l,r});
        }
    }
    return {entries, byId, edges};
}

const waterKinds=new Set(['lake','water','waterbody','water-body','water-footprint','lake-footprint']);
const routeWater=new Set(['river','stream']);
const gridFor=(e,grids)=>grids.get(e.areaId) ?? e.a?.elevation;
function height(e,g,p) {
    if (!g || !Number.isFinite(e.placement.z)) return null;
    const h=sampleElevationLocal(g,p[0]-e.placement.x,p[1]-e.placement.y);
    return h===null ? null : h+e.placement.z;
}

function checkEdge(edge,grids) {
    const {a,b,vertical,from,to,l,r}=edge, areas=[a.areaId,b.areaId];
    const where=vertical ? {west:l,east:r,south:from,north:to} : {west:from,east:to,south:l,north:r};
    const names=a.name+' / '+b.name;
    if (!near(l,r)) return finding('seam-gap','warning',areas,names+': '+fmt(r-l)+' gap along '+fmt(to-from)+' of facing edges.',where,
        'Inspect the registered area extents and regional placement. No height change can close an XY gap.');
    const ga=gridFor(a,grids), gb=gridFor(b,grids);
    if (!ga || !gb || !Number.isFinite(a.placement.z) || !Number.isFinite(b.placement.z))
        return finding('seam-unknown','unknown',areas,names+': shared edge lacks a grid or physical datum.',where,
            'Load both measured grids and verify their vertical datums.');
    const stations=[from,to], axis=vertical?1:0, pos=vertical?'y':'x';
    // The difference between two piecewise-linear edges is itself piecewise
    // linear. Its extrema lie at endpoints or either grid's knot stations.
    for (const [e,g] of [[a,ga],[b,gb]]) {
        const origin=e.placement[pos]+g.origin[axis], n=vertical?g.height:g.width, spacing=g.spacing;
        const start=Math.max(0,Math.ceil((from-origin)/spacing)), end=Math.min(n-1,Math.floor((to-origin)/spacing));
        if (end-start>=MAX) return finding('seam-unknown','unknown',areas,names+': sample budget exceeded.',where,'Inspect the edge in smaller surveyed spans.');
        for(let k=start;k<=end;k++) stations.push(origin+k*spacing);
    }
    let max=0, unknown=0, known=0;
    for(const t of [...new Set(stations)]) {
        const p=vertical?[l,t]:[t,l], u=height(a,ga,p), v=height(b,gb,p);
        if (u===null || v===null) unknown++;
        else {known++; max=Math.max(max,Math.abs(u-v));}
    }
    const out=[];
    if (max>TOL) out.push(finding('seam-mismatch','warning',areas,names+': maximum shared-edge height difference '+fmt(max)+
        ' across '+fmt(to-from)+' (physical metres).',where,
        'Inspect the span and decide which measured edge is authoritative before matching elevations. No automatic repair.'));
    if (unknown || !known) out.push(finding('seam-unknown','unknown',areas,names+': '+unknown+' edge station(s) lack coverage.',where,
        'Inspect terrain grid origins and coverage before editing the edge.'));
    return out;
}

function inRing(p,ring) {
    let yes=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
        const [x,y]=ring[i],[u,v]=ring[j];
        if ((y>p[1])!==(v>p[1]) && p[0]<(u-x)*(p[1]-y)/(v-y)+x) yes=!yes;
    }
    return yes;
}
function rasterValue(r,x,y) {
    const i=Math.round((x-r.origin[0])/r.spacing), j=Math.round((y-r.origin[1])/r.spacing);
    return i>=0 && j>=0 && i<r.width && j<r.height ? r.values[j*r.width+i] : null;
}

// Infer away from one contiguous highest reach. Equal highs separated by a
// valley, an effectively flat profile, or an unsurveyed course are ambiguous.
function flowBranches(samples) {
    if (samples.length<2 || samples.some(s=>!Number.isFinite(s.z))) return null;
    let high=-Infinity, low=Infinity;
    for(const s of samples) {high=Math.max(high,s.z);low=Math.min(low,s.z);}
    if(high-low<=TOL) return null;
    const first=samples.findIndex(s=>high-s.z<=TOL);
    let last=first;
    while(last+1<samples.length&&high-samples[last+1].z<=TOL) last++;
    if(samples.slice(last+1).some(s=>high-s.z<=TOL)) return null;
    return {branches:[samples.slice(0,first+1).reverse(),samples.slice(last)],first,last,
        split:first>0&&last<samples.length-1};
}

function risingStretches(branches, transitions=new Set()) {
    const reaches=[];
    let missing=0;
    for(const branch of branches) {
        let active=null;
        const finish=()=>{if(active?.rise>TOL) reaches.push(active);active=null;};
        for(let i=1;i<branch.length;i++) {
            const a=branch[i-1],b=branch[i];
            const edge=b.index>a.index?b.edge:a.edge;
            if(transitions.has(edge)) {finish();continue;}
            if(!Number.isFinite(a.z)||!Number.isFinite(b.z)) {missing++;finish();continue;}
            const rise=b.z-a.z, proxy=a.proxy||b.proxy;
            if(rise<=EPS) {finish();continue;}
            if(active?.proxy!==proxy) finish();
            active??={rise:0,proxy,points:[a.p.slice(0,2)]};
            active.rise+=rise;
            active.points.push(b.p.slice(0,2));
        }
        finish();
    }
    return {reaches,missing};
}

// A raster does not declare drainage. Only infer along elongated, coherent
// wet patches with a measured along-channel gradient. Broad/flat/forked
// shapes and dry gaps are not converted into an assumed direction.
function rasterFlow(r,e) {
    const {width:w,height:h,values}=r, seen=new Uint8Array(values.length), out=[];
    for(let start=0;start<values.length;start++) {
        if(seen[start]||!Number.isFinite(values[start])) continue;
        const wet=[start];seen[start]=1;
        let sx=0,sy=0,min=Infinity,max=-Infinity;
        for(let k=0;k<wet.length;k++) {
            const i=wet[k],x=i%w,y=(i-x)/w;
            sx+=x;sy+=y;min=Math.min(min,values[i]);max=Math.max(max,values[i]);
            for(const j of [x?i-1:-1,x<w-1?i+1:-1,y?i-w:-1,y<h-1?i+w:-1])
                if(j>=0&&!seen[j]&&Number.isFinite(values[j])) {seen[j]=1;wet.push(j);}
        }
        if(wet.length<5||max-min<=TOL) continue;
        const mx=sx/wet.length,my=sy/wet.length;
        let xx=0,xy=0,yy=0;
        for(const i of wet) {
            const x=i%w-mx,y=Math.floor(i/w)-my;xx+=x*x;xy+=x*y;yy+=y*y;
        }
        const spread=Math.hypot(xx-yy,2*xy), minor=(xx+yy-spread)/2, major=(xx+yy+spread)/2;
        if(major<8*Math.max(minor,0.1)) continue;
        const theta=Math.atan2(2*xy,xx-yy)/2, u=Math.cos(theta),v=Math.sin(theta);
        const bins=new Map();
        for(const i of wet) {
            const x=i%w,y=Math.floor(i/w);
            const bin=Math.round(x*u+y*v), row=bins.get(bin)??{x:0,y:0,z:[],cells:[]};
            row.x+=x;row.y+=y;row.z.push(values[i]);row.cells.push(i);bins.set(bin,row);
        }
        const b=[...bins].sort(([a],[b])=>a-b);
        if(b.length<5||b.length!==b.at(-1)[0]-b[0][0]+1 ||
            b.some(([,row])=>row.cells.length>Math.min(16,b.length/2))) continue;
        const samples=b.map(([,row],index)=>{
            row.z.sort((a,b)=>a-b);
            const n=row.z.length, m=Math.floor(n/2);
            return {index,p:[e.b.west+r.origin[0]+r.spacing*row.x/n,e.b.south+r.origin[1]+r.spacing*row.y/n],
                z:n%2?row.z[m]:(row.z[m-1]+row.z[m])/2,proxy:false};
        });
        const flow=flowBranches(samples);
        if(!flow) continue;
        const {reaches}=risingStretches(flow.branches);
        const extra={featureId:r.id,layerId:r.layerId,issueId:String(start),inferred:true};
        const name=e.name+' / '+r.id;
        if(reaches.length) out.push(finding('raster-uphill','warning',[e.areaId],name+': possible uphill water in an inferred channel.',
            boxAt(reaches[0].points[0]),'Compare the sampled water surface and terrain. This is an inference, not a confirmed flow direction.',
            {...extra,uphillReaches:reaches}));
        if(flow.split) {
            const p=samples[Math.floor((flow.first+flow.last)/2)].p;
            out.push(finding('stream-divide','warning',[e.areaId],name+': the high point splits inferred flow.',
                boxAt(p),'Water appears to run away from the crest in both directions; this does not prove a continuous stream.',{...extra,dividePoint:p}));
        }
    }
    return out;
}

function checkWater(e,grids) {
    if(!e.a?.elevation || !Number.isFinite(e.placement.z)) return [finding("area-data-unknown","unknown",[e.areaId],e.name+": missing loaded terrain or a measured datum.",e.b,"Load terrain and verify the physical datum.")];
    const land=gridFor(e,grids), out=[];
    const rasters=(e.a.rasters??[]).filter(r=>r?.kind==='water'&&r.values);
    for (const f of e.a.features??[]) {
        if(!waterKinds.has(f.kind) || f.geometry.type!=='Polygon') continue;
        const [outer,...holes]=f.geometry.coordinates, properties=f.properties??{};
        const level=properties.surfaceElevationM;
        const [minX,maxX,minY,maxY]=outer.reduce(([a,b,c,d],[x,y])=>
            [Math.min(a,x),Math.max(b,x),Math.min(c,y),Math.max(d,y)],[Infinity,-Infinity,Infinity,-Infinity]);
        const where={west:e.placement.x+minX,east:e.placement.x+maxX,south:e.placement.y+minY,north:e.placement.y+maxY};
        const values=[];
        const plane=Number.isFinite(level)?level:null; // explicitly regional metres
        if (land && Number.isFinite(e.placement.z) && outer.length*holes.length<MAX) {
            const c0=Math.max(0,Math.ceil((minX-land.origin[0])/land.spacing)), c1=Math.min(land.width-1,Math.floor((maxX-land.origin[0])/land.spacing));
            const r0=Math.max(0,Math.ceil((minY-land.origin[1])/land.spacing)), r1=Math.min(land.height-1,Math.floor((maxY-land.origin[1])/land.spacing));
            const budget=(c1-c0+1)*(r1-r0+1);
            if(budget>0 && budget*(outer.length+holes.reduce((n,r)=>n+r.length,0))<=2e6) {
                for(let j=r0;j<=r1;j++) for(let i=c0;i<=c1;i++) {
                    const p=[land.origin[0]+i*land.spacing,land.origin[1]+j*land.spacing];
                    if(inRing(p,outer)&&!holes.some(r=>inRing(p,r))) values.push(land.values[j*land.width+i]+e.placement.z);
                }
            }
        }
        const confirmed=properties.confirmedWater===true;
        if(!values.length || plane===null) out.push(finding(confirmed?'water-unknown':'lake-reference-unknown','unknown',[e.areaId],
            e.name+' / '+f.id+': '+(!values.length?'insufficient terrain within the footprint.':'no measured surface level; outline alone cannot prove a shoreline.'),where,
            'Inspect the reference and record its physical surface elevation and provenance.',{featureId:f.id}));
        else {
            const above=values.filter(v=>v>plane+TOL).length;
            if(above) out.push(finding(confirmed?'water-terrain-conflict':'lake-reference-conflict','warning',[e.areaId],e.name+' / '+f.id+': '+above+' of '+
                values.length+' interior samples exceed the '+(confirmed?'confirmed':'reference')+' surface at '+fmt(plane)+'.',where,
                'Verify the footprint and measured level together before changing terrain or water.',{featureId:f.id}));
        }
    }
    for(const r of rasters) {
        let known=0, missing=0, covered=0, max=0, where=boxAt([e.b.west,e.b.south]);
        const runs=[];
        if(r.values.length>MAX*8) {
            out.push(finding('water-unknown','unknown',[e.areaId],e.name+' / '+r.id+': water sample budget exceeded.',where,'Inspect an individual water reach.'));
            continue;
        }
        for(let j=0;j<r.height;j++) for(let i=0;i<r.width;i++) {
            const x=r.origin[0]+i*r.spacing,y=r.origin[1]+j*r.spacing,v=rasterValue(r,x,y);
            if(!Number.isFinite(v)) continue;
            const p=[e.b.west+x,e.b.south+y], g=height(e,land,p);
            if(g===null){missing++;continue;}
            known++;
            const d=g-v-e.placement.z;
            if(d>TOL) {
                covered++; if(d>max){max=d;where=boxAt(p);}
                const tail=runs.at(-1);
                if(tail && tail[0]===j && tail[2]===i-1) tail[2]=i;
                else runs.push([j,i,i]);
            }
        }
        out.push(...rasterFlow(r,e));
        if(covered) out.push(finding('water-terrain-conflict','warning',[e.areaId],e.name+' / '+r.id+': '+covered+' of '+known+
            ' measured water samples lie below current ground (maximum '+fmt(max)+').',where,'Inspect the water surface and ground datum together.',
            {featureId:r.id,layerId:r.layerId,waterConflict:{origin:[e.b.west+r.origin[0],e.b.south+r.origin[1]],spacing:r.spacing,runs}}));
        if(missing) out.push(finding('water-unknown','unknown',[e.areaId],e.name+' / '+r.id+': '+missing+' water samples lack comparable terrain.',where,'Load terrain coverage and assign datum.',{featureId:r.id}));
    }
    return out;
}

function firstUncovered(points,entries) {
    for(let i=1;i<points.length;i++) {
        const a=points[i-1], b=points[i];
        const hits=entries.flatMap(e=>{const u=segmentInterval(a,b,e.b); return u?[u]:[];}).sort((x,y)=>x[0]-y[0]);
        let covered=0;
        for(const [lo,hi] of hits) {
            if(lo>covered+EPS) return point(a,b,(covered+lo)/2);
            covered=Math.max(covered,hi);
        }
        if(covered<1-EPS) return point(a,b,(covered+1)/2);
    }
    return null;
}
const which=(name,n)=>name==='start'?0:name==='end'?n-1:-1;
const endPoint=(r,end)=>{const p=routeControls(r); return p[which(end,p.length)];};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const isBoundary=(p,b)=>inside(b,p)&&[Math.abs(p[0]-b.west),Math.abs(p[0]-b.east),Math.abs(p[1]-b.south),Math.abs(p[1]-b.north)].some(x=>x<=1);
const links=r=>Array.isArray(r.properties?.edgeConnections)?r.properties.edgeConnections:[];

function checkRoute(route,routes,entries,grids) {
    const out=[], loaded=entries.filter(e=>e.availability==='loaded' && e.a?.elevation);
    const routeId=route.id, extras={routeId};
    let points;
    const sampleEdges=routeWater.has(route.kind)?[]:undefined;
    try{points=sampleRoute(route,sampleEdges);}catch(error){
        return [finding('route-unknown','unknown',[],routeId+': '+error.message,null,'Simplify the route or inspect it manually.',extras)];
    }
    if(points.length*entries.length>2e6) return [finding('route-unknown','unknown',[],routeId+': route coverage budget exceeded.',null,'Inspect a shorter route.',extras)];
    const ids=entries.filter(e=>points.some((p,i)=>inside(e.b,p)||(i&&segmentInterval(points[i-1],p,e.b)))).map(e=>e.areaId);
    const landMissing=firstUncovered(points,loaded);
    if(landMissing) {
        const missing=entries.filter(e=>inside(e.b,landMissing)).map(e=>e.areaId);
        out.push(finding(missing.length?'route-terrain-unknown':'route-outside',missing.length?'unknown':'warning',missing.length?missing:ids,
            routeId+': '+(missing.length?'crosses an area without loaded terrain.':'leaves indexed terrain coverage.'),boxAt(landMissing),
            'Load the missing area or reroute the reach onto surveyed terrain.',extras));
    }
    for(const link of links(route)) {
        if(!link||!['start','end'].includes(link.end)||!['start','end'].includes(link.targetEnd)) continue;
        const p=endPoint(route,link.end), target=routes.get(link.targetRouteId), q=target&&endPoint(target,link.targetEnd);
        const affected=[...new Set([...ids,...entries.filter(e=>q&&inside(e.b,q)).map(e=>e.areaId)])];
        const d=q?distance(p,q):Infinity;
        if(d<=TOL) continue;
        let fix;
        if(q && d<=1 && d>TOL && target.id!==route.id && target.kind===route.kind &&
            links(route).filter(l=>l?.end===link.end).length===1 && !route.properties?.spline &&
            loaded.some(e=>isBoundary(q,e.b)) && loaded.some(e=>inside(e.b,p)) && !landMissing) {
            const index=which(link.end,points.length), replacement=points.map((v,i)=>i===index?q:v);
            if(!firstUncovered(replacement,loaded) && distance(q,points[index===0?1:index-1])>EPS)
                fix={type:'reconnect',routeId,index,from:[p[0],p[1]],to:[q[0],q[1]],targetRouteId:target.id,targetEnd:link.targetEnd};
        }
        out.push(finding('route-disconnected','warning',affected,routeId+' '+link.end+': '+(q?
            fmt(d)+' from declared connection '+target.id+' '+link.targetEnd+'.':'declared connection target is missing.'),boxAt(p),
            fix?'Preview snapping only this endpoint to its explicitly declared peer.':'Inspect the declared connection; choose the intended edge and endpoint manually.',{...extras,fix,issueId:link.end+':'+link.targetRouteId+':'+link.targetEnd}));
    }

    if(routeWater.has(route.kind)) {
        const props=route.properties??{}, direction=props.flowDirection;
        const explicit=direction==='start-to-end'||direction==='end-to-start';
        const inferred=!explicit, samples=[];
        const transitions=new Set(Array.isArray(props.flowTransitions)?props.flowTransitions:[]);
        const profileLimit=Math.min(MAX,Math.floor(2e6/Math.max(loaded.length,1)));
        function addSample(p,edge) {
            let z=Number.isFinite(p[2])?p[2]:null;
            const proxy=z===null;
            if(proxy) for(const e of loaded) if(inside(e.b,p)) {
                z=height(e,gridFor(e,grids),p); if(z!==null) break;
            }
            samples.push({p,z,proxy,edge,index:samples.length});
        }
        addSample(points[0]);
        for(let i=1;i<points.length;i++) {
            const a=points[i-1],b=points[i],edge=sampleEdges[i-1];
            const steps=Number.isFinite(a[2])&&Number.isFinite(b[2])?1:Math.max(1,Math.ceil(distance(a,b)/4));
            if(samples.length+steps>profileLimit) return [...out,finding('stream-unknown','unknown',ids,
                routeId+': flow sampling budget exceeded.',boxAt(points[0]),'Inspect a shorter reach to assess flow.',extras)];
            for(let j=1;j<=steps;j++) addSample(j===steps?b:point(a,b,j/steps),edge);
        }
        const flow=inferred?flowBranches(samples):null;
        if(inferred&&!flow) return [...out,finding('stream-unknown','unknown',ids,
            routeId+': no reliable high point from the available heights.',boxAt(points[0]),
            'Inspect missing heights, flat water, or tied crests; direction has not been assigned.',extras)];
        const {reaches,missing}=risingStretches(flow?.branches??[direction==='end-to-start'?[...samples].reverse():samples],transitions);
        if(reaches.length) {
            const steepest=reaches.reduce((a,b)=>a.rise>=b.rise?a:b);
            out.push(finding('stream-uphill','warning',ids,routeId+': '+(inferred?'inferred ':'' )+
                'downstream reach rises '+fmt(steepest.rise)+(steepest.proxy?' (terrain-height proxy).':' in authored heights.'),
                boxAt(steepest.points.at(-1)),'Check the flow or document an intentional transition; no water is changed.',
                {...extras,inferred,uphillReaches:reaches}));
        }
        if(flow?.split) {
            const p=samples[Math.floor((flow.first+flow.last)/2)].p;
            out.push(finding('stream-divide','warning',ids,routeId+': the high point splits inferred flow.',boxAt(p),
                'Both sides descend away from the crest. No continuous downhill direction is inferred across it.',
                {...extras,inferred,dividePoint:p.slice(0,2)}));
        }
        if(missing) out.push(finding('stream-unknown','unknown',ids,routeId+': '+missing+' reach(es) have no comparable height.',
            boxAt(points[0]),'Load or survey the affected cells.',extras));
    }
    return out;
}

export function checkViability(index,grids,routes,scope=null,routeScope=null) {
    const byRoute=new Map(routes.map(r=>[r.id,r])), results=[];
    const scoped=scope&&new Set(scope), routeIds=routeScope&&new Set(routeScope);
    for(const edge of index.edges) if(!scoped||scoped.has(edge.a.areaId)||scoped.has(edge.b.areaId)) {
        const warnings=checkEdge(edge,grids);
        results.push(['edge:'+edge.a.areaId+':'+edge.b.areaId,[warnings].flat().filter(Boolean)]);
    }
    for(const e of index.entries) if(!scoped||scoped.has(e.areaId)) results.push(['area:'+e.areaId,checkWater(e,grids)]);
    for(const r of routes) {
        if(scoped&&!routeIds?.has(r.id)&&!links(r).some(l=>routeIds?.has(l?.targetRouteId))) {
            let p;
            try{p=sampleRoute(r);}catch{continue;}
            if(!scope.some(id=>{const b=index.byId.get(id)?.b;
                return b&&p.some((a,i)=>inside(b,a)||(i&&segmentInterval(p[i-1],a,b)));})) continue;
        }
        results.push(['route:'+r.id,checkRoute(r,byRoute,index.entries,grids)]);
    }
    if(scoped) for(const id of routeIds??[]) if(!byRoute.has(id)) results.push(['route:'+id,[]]);
    return results;
}

export function makeViabilityRevision() {
    let rev=0, pending=null;
    return {
        get current(){return rev;},
        invalidate(){pending=null;return ++rev;},
        started(){pending=rev;return rev;},
        accept(candidate){if(candidate!==rev||pending!==rev)return false;pending=null;return true;},
    };
}
