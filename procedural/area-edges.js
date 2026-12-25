// SPDX-License-Identifier: MIT
// Read-only versioned edge metadata projection; no grid writes or native claims.
const SIDES=['west','east','south','north'], OPPOSITE={west:'east',east:'west',south:'north',north:'south'};
const NORMAL={west:[-1,0],east:[1,0],south:[0,-1],north:[0,1]};
const EPS=1e-7,finite=Number.isFinite,near=(a,b)=>Math.abs(a-b)<=EPS;
const compare=(a,b)=>a<b?-1:a>b?1:0;
const isConverted=e=>e.availability==='loaded';
export const edgeId=(areaId,side)=>JSON.stringify([areaId,side]);
const rect=(e,nominal=null)=>({west:e.placement.x,south:e.placement.y,east:e.placement.x+(nominal?.[0]??e.width),north:e.placement.y+(nominal?.[1]??e.height)});
function extent(r,side){const vertical=side==='west'||side==='east';return {fixedAxis:vertical?'east':'north',stationAxis:vertical?'north':'east',fixedWorldM:r[side],startWorldM:r[vertical?'south':'west'],endWorldM:r[vertical?'north':'east']};}
function overlap(a,b){if(!near(a.fixedWorldM,b.fixedWorldM))return null;const from=Math.max(a.startWorldM,b.startWorldM),to=Math.min(a.endWorldM,b.endWorldM);return to-from>EPS?{fromWorldM:from,toWorldM:to}:null;}
const localSpan=(e,span)=>({fromStationM:span.fromWorldM-e.startWorldM,toStationM:span.toWorldM-e.startWorldM,...span});
function evidence(doc,e){const area=doc.areas.find(a=>a.id===e.areaId);const status=!isConverted(e)?'unconverted':!area?.elevation?'unloaded':area.extensions?.proceduralDetail?.level==='overview'?'overview-only':'retained-source-grid';return {status,sourceSha256:doc.region.sourceHashes?.[e.areaId]??e.sha256??null,gridSpacingM:status==='retained-source-grid'?area.elevation.spacing:null,nativeEvidence:'not-independently-verified'};}
function datum(e){return {baseOffsetM:finite(e.placement.z)?e.placement.z:null,source:e.frame?.source??(finite(e.placement.z)?'recorded-placement':'unassigned'),confidence:e.frame?.confidence??(finite(e.placement.z)?'provisional':'unassigned'),observedNativeDatumM:finite(e.frame?.nativeDatum)?e.frame.nativeDatum:null};}
// For an unconverted placeholder, the manifest cell rectangle is only a search hint.
// Never emit a measured interval or local/native station for it.
function nominalRelation(a,b,side,cellSize){
    const ac=isConverted(a),bc=isConverted(b);
    const x=extent(rect(a,ac?null:cellSize),side), y=extent(rect(b,bc?null:cellSize),OPPOSITE[side]);
    if(overlap(x,y))return 'nominal-rectangle-adjacency';
    const [dx,dy]=side==='west'?[-1,0]:side==='east'?[1,0]:side==='south'?[0,-1]:[0,1];
    if(b.coord[0]===a.coord[0]+dx&&b.coord[1]===a.coord[1]+dy)return 'manifest-cardinal-cell';
    return null;
}
/** Four stable side IDs for one indexed area. Actual rectangle topology (not
 * manifest neighbor index) establishes known contacts. A nominal reference to
 * an unconverted area is only a candidate with no asserted span. O(index) for
 * one area, no duplicated grids or persisted stale seam cache. */
export function areaEdgeRecords(doc,areaId){
    const region=doc?.region, entries=region?.areaIndex;
    const a=entries?.find(e=>e.areaId===areaId);
    if(!a)throw Error('Unknown indexed area: '+areaId);
    const actual=isConverted(a), ownEvidence=evidence(doc,a), ownDatum=datum(a);
    const edges=SIDES.map(side=>{
        const id=edgeId(a.areaId,side), e=actual?extent(rect(a),side):null;
        const contacts=[],unknownNeighbors=[];
        for(const b of entries){
            if(b===a)continue;
            const peerId=edgeId(b.areaId,OPPOSITE[side]);
            if(actual&&isConverted(b)){
                const peer=extent(rect(b),OPPOSITE[side]), span=overlap(e,peer);
                if(!span)continue;
                contacts.push({id:JSON.stringify([id,peerId].sort(compare)),peerAreaId:b.areaId,peerEdgeId:peerId,peerSide:OPPOSITE[side],...localSpan(e,span),peerFromStationM:span.fromWorldM-peer.startWorldM,peerToStationM:span.toWorldM-peer.startWorldM,geometry:'actual-rectangle-contact',peerDatum:datum(b),peerEvidence:evidence(doc,b)});
            }else{
                const basis=nominalRelation(a,b,side,region.cellSize);
                if(basis)unknownNeighbors.push({peerAreaId:b.areaId,peerEdgeId:peerId,peerSide:OPPOSITE[side],basis,geometry:'unknown-native-extent',span:null,peerDatum:datum(b),peerEvidence:evidence(doc,b)});
            }
        }
        contacts.sort((x,y)=>x.fromStationM-y.fromStationM||x.toStationM-y.toStationM||compare(x.peerAreaId,y.peerAreaId));
        unknownNeighbors.sort((x,y)=>compare(x.peerAreaId,y.peerAreaId));
        const segments=[];
        if(e){let last=0;const length=e.endWorldM-e.startWorldM;const gap=(from,to)=>segments.push({kind:unknownNeighbors.length?'unknown-contact-coverage':'no-confirmed-contact',fromStationM:from,toStationM:to,fromWorldM:e.startWorldM+from,toWorldM:e.startWorldM+to});
            for(const c of contacts){if(c.fromStationM-last>EPS)gap(last,c.fromStationM);segments.push({kind:'contact',contactId:c.id,peerAreaId:c.peerAreaId,fromStationM:c.fromStationM,toStationM:c.toStationM,fromWorldM:c.fromWorldM,toWorldM:c.toWorldM});last=Math.max(last,c.toStationM);}if(length-last>EPS)gap(last,length);
        }
        return {id,areaId,side,outwardNormalEN:[...NORMAL[side]],stationDirectionEN:side==='west'||side==='east'?[0,1]:[1,0],extent:e&&{...e,lengthM:e.endWorldM-e.startWorldM},extentEvidence:actual?'converted-area-dimensions':'unknown-native-extent',contacts,unknownNeighbors,segments};
    });
    return {schema:'finux-area-edge-records/v1',regionId:region.id,areaId,datum:ownDatum,evidence:ownEvidence,edges};
}
/** Sample selected physical station along source edge only, with area-local Z
 * and assigned datum kept separate. Missing detail, unknown datum, and no
 * independent native readback are never replaced by zero or extrapolation. */
export function sampleAreaEdge(doc,areaId,side,stationM){
    const e=doc.region?.areaIndex.find(x=>x.areaId===areaId);
    if(!e||!SIDES.includes(side))throw Error('Unknown area edge');
    const d=datum(e), ev=evidence(doc,e), base={areaId,side,edgeId:edgeId(areaId,side),stationM,datum:d,evidence:ev,localElevationM:null,physicalElevationM:null,nativeElevationM:null};
    if(!isConverted(e))return {...base,worldPositionM:null,sampleStatus:'unknown-native-extent'};
    const ex=extent(rect(e),side), length=ex.endWorldM-ex.startWorldM;
    if(!finite(stationM)||stationM<0||stationM>length)throw Error('Station outside edge extent');
    const vertical=ex.fixedAxis==='east', w=ex.startWorldM+stationM, worldPositionM=vertical?[ex.fixedWorldM,w]:[w,ex.fixedWorldM];
    if(ev.status!=='retained-source-grid')return {...base,worldPositionM,sampleStatus:ev.status};
    const g=doc.areas.find(a=>a.id===areaId).elevation;
    const fixedLocal=vertical?(side==='west'?0:e.width):(side==='south'?0:e.height);
    const [x,y]=vertical?[fixedLocal,stationM]:[stationM,fixedLocal];
    const u=(x-g.origin[0])/g.spacing,v=(y-g.origin[1])/g.spacing;
    if(!finite(u)||!finite(v)||u < -EPS||v < -EPS||u>g.width-1+EPS||v>g.height-1+EPS)return {...base,worldPositionM,sampleStatus:'outside-source-grid'};
    const ix=Math.max(0,Math.min(g.width-1,u)),iy=Math.max(0,Math.min(g.height-1,v));
    const i=Math.floor(ix),j=Math.floor(iy),k=Math.min(i+1,g.width-1),l=Math.min(j+1,g.height-1),f=ix-i,h=iy-j;
    const vals=[g.values[j*g.width+i],g.values[j*g.width+k],g.values[l*g.width+i],g.values[l*g.width+k]];
    if(!vals.every(finite))return {...base,worldPositionM,sampleStatus:'missing-source-sample'};
    const local=(vals[0]*(1-f)+vals[1]*f)*(1-h)+(vals[2]*(1-f)+vals[3]*f)*h;
    const z=finite(d.baseOffsetM)?local+d.baseOffsetM:null;
    return {...base,worldPositionM,localElevationM:local,physicalElevationM:finite(z)?z:null,sampleStatus:finite(z)?'retained-source-estimate':'unknown-datum'};
}

/** Explicit read-only target vs approach pair for a future grade-transition
 * operation. Signed delta is target area physical Z minus neighboring area
 * physical Z. No preview/generation or source edits are done here. */
export function sampleEdgeContact(doc,areaId,side,stationM,peerAreaId){
    const edge=areaEdgeRecords(doc,areaId).edges.find(e=>e.side===side);
    const contact=edge?.contacts.find(c=>c.peerAreaId===peerAreaId&&stationM>=c.fromStationM-EPS&&stationM<=c.toStationM+EPS);
    if(!contact)return null;
    const peerStation=Math.max(contact.peerFromStationM,Math.min(contact.peerToStationM,contact.peerFromStationM+stationM-contact.fromStationM));
    const target=sampleAreaEdge(doc,areaId,side,stationM),approach=sampleAreaEdge(doc,peerAreaId,contact.peerSide,peerStation);
    return {contactId:contact.id,target,approach,outwardNormalEN:edge.outwardNormalEN,stationDirectionEN:edge.stationDirectionEN,targetMinusApproachM:finite(target.physicalElevationM)&&finite(approach.physicalElevationM)?target.physicalElevationM-approach.physicalElevationM:null};
}

/** One-hop area zone: selected centre + known touching neighbors. Corner
 * contact is visible membership but never a seam or grade-transition span.
 * Unknown extents are separately listed as nominal candidates, not members. */
export function areaTouchZone(doc,areaId){
    const record=areaEdgeRecords(doc,areaId), entries=doc.region.areaIndex,a=entries.find(e=>e.areaId===areaId), known=new Map(), unknown=new Set();
    for(const edge of record.edges){
        for(const c of edge.contacts){const member=known.get(c.peerAreaId)??{areaId:c.peerAreaId,contactKinds:[],contactIds:[]};if(!member.contactKinds.includes('edge'))member.contactKinds.push('edge');member.contactIds.push(c.id);known.set(c.peerAreaId,member);}
        for(const u of edge.unknownNeighbors)unknown.add(u.peerAreaId);
    }
    const ar=rect(a,isConverted(a)?null:doc.region.cellSize);
    for(const b of entries){if(b===a||known.has(b.areaId))continue;const br=rect(b,isConverted(b)?null:doc.region.cellSize),dx=Math.min(ar.east,br.east)-Math.max(ar.west,br.west),dy=Math.min(ar.north,br.north)-Math.max(ar.south,br.south);
        if(near(dx,0)&&near(dy,0)){if(isConverted(a)&&isConverted(b))known.set(b.areaId,{areaId:b.areaId,contactKinds:['corner-only'],contactIds:[]});else unknown.add(b.areaId);}}
    return {schema:'finux-area-touch-zone/v1',regionId:record.regionId,centerAreaId:areaId,confirmedNeighbors:[...known.values()].sort((a,b)=>compare(a.areaId,b.areaId)),unknownNeighborCandidates:[...unknown].sort(compare),scope:'one-hop-touching-footprints'};
}
