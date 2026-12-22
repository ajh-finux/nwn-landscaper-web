/* Finux field-wall placement bridge — E04 candidate. No dependency on DOM or editor internals.
   See LANDSCAPER_HANDOFF.md. Interface fields below are proposed, NOT existing editor field names. */
'use strict';
const W=require('./demo.js');
const VERSION='finux-wall-e04.1';
function failure(code,message,details={}){return {version:VERSION,status:'blocked',canStagePreview:false,findings:[{code,message}],...details};}
function input(spec){if(!spec||spec.schema!=='finux.dry-stone-wall/v1')throw Error('Unsupported wall schema');if(typeof spec.featureId!=='string'||!/^[a-zA-Z0-9_.:-]{1,96}$/.test(spec.featureId))throw Error('A stable featureId is required');if(!Array.isArray(spec.heightAnchor)||spec.heightAnchor.length!==2||!spec.heightAnchor.every(Number.isFinite))throw Error('Explicit heightAnchor [x,y] is required');const s={schema:1,points:spec.points,closed:spec.closed,seed:spec.seed,height:spec.exposedHeightFt,slope:0,sloppy:spec.sloppyBuilding,damage:spec.deterioration,copingStyle:spec.copingStyle??'broad',leanCoping:spec.degradationModel==='weather-first'};W.validateState(s);return s}
function stableKey(featureId,i,base){ // Not an editor/NWN object ID. Height/damage independent identity for an unchanged fit.
  const q=x=>Math.round(x*1e6);return `${featureId}/stone/${i.sourceId}/${i.prototypeKey}/${q(i.origin[0])},${q(i.origin[1])},${q(i.origin[2]-base)},${q(i.yawRad)}`;
}
function placeMeshOnTerrain(m,sample,datum){
      // Each stone stays rigid. Shift its whole mesh at its own ground
      // sample. The continuous backing, unlike an individual stone, follows
      // the ground at its actual vertices so it does not tear between stones.
      const move=(first,count,amount)=>{for(let j=first;j<first+count;j++)m.data[j*10+2]+=amount;};
      for(let i=0;i<m.instances.length;i++){
        const piece=m.instances[i], dz=sample(piece.origin[0],piece.origin[1])-datum;
        move(piece.first,piece.count,dz);
        m.instances[i]={...piece,origin:[piece.origin[0],piece.origin[1],piece.origin[2]+dz],
          ...(piece.bearing&&{bearing:piece.bearing.map(([x,y,z])=>[x,y,z+dz])})};
      }
      for(const {first,count} of m.coreRanges){
        for(let j=first;j<first+count;j+=3){
          const i=j*10;
          for(let k=i;k<i+30;k+=10)m.data[k+2]+=sample(m.data[k],m.data[k+1])-datum;
          const ax=m.data[i+10]-m.data[i], ay=m.data[i+11]-m.data[i+1], az=m.data[i+12]-m.data[i+2];
          const bx=m.data[i+20]-m.data[i], by=m.data[i+21]-m.data[i+1], bz=m.data[i+22]-m.data[i+2];
          const nx=ay*bz-az*by, ny=az*bx-ax*bz, nz=ax*by-ay*bx, l=Math.hypot(nx,ny,nz);
          if(l)for(let k=i;k<i+30;k+=10){m.data[k+3]=nx/l;m.data[k+4]=ny/l;m.data[k+5]=nz/l;}
        }
      }
}
function buildWall(spec,terrainAt){let s;try{s=input(spec);if(typeof terrainAt!=='function')throw Error('A finite absolute-Z terrain sampler is required');}catch(e){return failure('INVALID_REQUEST',e.message)}
 const follow=spec.followTerrain===true&&spec.crestDatum===undefined;
 let M,datum,low=Infinity,high=-Infinity;
 const sample=(x,y)=>{
    const z=terrainAt(x,y);
    if(!Number.isFinite(z))throw Error('Wall footprint leaves surveyed terrain.');
    low=Math.min(low,z);high=Math.max(high,z);
    return z;
 };
 try {
    datum=sample(...spec.heightAnchor);
    // Fit the stone envelopes in local grade coordinates. A change of ground
    // level along the guide is not itself a failed masonry layout.
    const fitTerrain=follow?(x,y)=>{sample(x,y);return datum;}:sample;
    M=W.generate(s,{terrainAt:fitTerrain,heightAnchor:spec.heightAnchor,crestDatum:spec.crestDatum,pathPoints:spec.pathPoints});
 }catch(e){return failure('INVALID_TERRAIN_OR_FIT',e.message)}
 const metrics={lengthM:M.P.L,crestZ:M.crest,baseZ:M.base,terrainMinZ:M.gmin,terrainMaxZ:M.gmax,minExposedM:M.crest-M.gmax,maxExposedM:M.crest-M.gmin,fitAttempt:M.fitAttempt,overlapPairs:(M.over?.pairs||0)+(M.co?.pairs||0),sampledJoints:M.gaps.length,jointsIn6To20Mm:M.within||0,jointRangeMm:M.range||null,fitTries:M.fitTries};
 const findings=M.issues.map(message=>({code:message.includes('terrain')?'TERRAIN_CONSTRAINT':'FIT_CONSTRAINT',message}));
 if(!M.placementOk)return {version:VERSION,status:'blocked',canStagePreview:false,metrics,findings};
 // Preview only: a valid envelope result is not native collision, final art, or permission to export live.
 const m=W.meshWorld(M,s,{captureInstances:true,includeTerrain:false});
 if(follow&&high!==low){
    try{
      placeMeshOnTerrain(m,sample,datum);
      metrics.terrainMinZ=low;metrics.terrainMaxZ=high;
      metrics.terrainFollow=true;
      findings.push({code:'TERRAIN_FOLLOW',message:'Wall follows the ground. Check the footing and joints at abrupt grade changes.'});
    }catch(e){return failure('INVALID_TERRAIN_OR_FIT',e.message);}
 }
 if(!m.data.every(Number.isFinite))return failure('NONFINITE_MESH','Generated mesh has nonfinite coordinates',{metrics});
 const instances=m.instances.map(i=>({...i,id:stableKey(spec.featureId,i,M.base)}));if(new Set(instances.map(x=>x.id)).size!==instances.length)return failure('DUPLICATE_GENERATED_ID','Generated instance IDs are not unique',{metrics});
 if(M.within<M.gaps.length)findings.push({code:'JOINT_QUALITY',message:`${M.gaps.length-M.within} sampled plan-envelope gaps outside experimental 6–20 mm target.`});
 if(s.damage>0)findings.push({code:'DAMAGE_VISUAL_ONLY',message:'Collision and structural support of damaged wall remain native qualification tasks.'});
 const core=m.coreRanges.map((r,i)=>({id:`${spec.featureId}/core/${i}`,first:r.first,count:r.count,data:m.data.slice(r.first*10,(r.first+r.count)*10)}));
 return {version:VERSION,status:'preview-ready',canStagePreview:true,featureId:spec.featureId,featureState:JSON.parse(JSON.stringify(spec)),fitSeed:M.fitSeed,metrics:{...metrics,units:instances.length,prototypeCount:m.prototypes.size,triangles:m.triangles,stones:m.stones,rubbleCandidates:m.rubbleSeats.length,rubbleRejected:m.rubbleSeats.filter(r=>!r.supported).length},findings,instances,prototypes:[...m.prototypes.values()],core,wallMesh:{vertexStride:10,data:m.data,triangles:m.triangles},rubbleSeats:m.rubbleSeats,native:{qualified:false,collision:null,resources:null}};
}
function diffPreview(oldResult,newResult){if(!oldResult||oldResult.status!=='preview-ready'||!newResult||newResult.status!=='preview-ready'||oldResult.featureId!==newResult.featureId)throw Error('Diff requires two valid results for the same feature');let old=new Map(oldResult.instances.map(x=>[x.id,x])),next=new Map(newResult.instances.map(x=>[x.id,x]));return {featureId:newResult.featureId,remove:[...old.keys()].filter(k=>!next.has(k)),add:[...next.values()].filter(i=>!old.has(i.id)),retain:[...next.values()].filter(i=>old.has(i.id)),move:[...next.values()].filter(i=>old.has(i.id)&&JSON.stringify([i.origin,i.yawRad])!==JSON.stringify([old.get(i.id).origin,old.get(i.id).yawRad])),replaceCore:newResult.core};}
module.exports={VERSION,buildWall,diffPreview,placeMeshOnTerrain};
