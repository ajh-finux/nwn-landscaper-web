// SPDX-License-Identifier: MIT
// Separately meshed, opaque low-relief wall colonies. Coordinates in metres.
// The carved wall and its material are never changed by this overlay.
import {sprinkleHash} from './ground-overgrowth.js';
import {dryStoneContactMask} from './dry-stone-weather.js';
const sub=(a,b)=>a.map((x,i)=>x-b[i]),add=(a,b)=>a.map((x,i)=>x+b[i]);
const scale=(v,f)=>v.map(x=>x*f),dot=(a,b)=>a.reduce((z,x,i)=>z+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const length=a=>Math.hypot(...a),unit=a=>scale(a,1/(length(a)||1));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const point=(data,k)=>Array.from(data.subarray(k*10,k*10+3));
const COLONY_LIMIT=28;

export function buildDryStoneMoss({vertices,instances,ground,appearance,seed=0}){
 const position=[],uv=[],tint=[],boundary=[],colonies=[];
 let matCount=0;
 if(!appearance||!ground)return {position,uv,tint,boundary,colonies};
 const nearJoint=dryStoneContactMask(vertices,instances,ground), viable=[];
 for(const stone of instances){
   if(!['anchor','body','head'].includes(stone.kind))continue;
   const hand=stone.hand??stone.fit?.hand??1,yaw=stone.yawRad;
   const outside=[Math.sin(yaw)*hand,-Math.cos(yaw)*hand,0];
   let best=null;
   for(let k=stone.first;k<stone.first+stone.count;k+=3){
     const A=point(vertices,k),B=point(vertices,k+1),C=point(vertices,k+2),raw=cross(sub(B,A),sub(C,A)),n=unit(raw);
     const area=length(raw)*.5;if(area<.00072)continue;
     const up=n[2]>.48, outward=dot(n,outside)>.55;
     if(!up&&!outward)continue;
     const ds=Array.from(nearJoint.subarray(k,k+3));
     const j=ds.indexOf(Math.min(...ds));if(ds[j]>.018)continue;
     const source=[A,B,C], root=source[j],g=ground[k+j],h=root[2]-g;
     if(!Number.isFinite(g)||h<.017)continue;
     // Select wet clusters rather than applying an equal-strength line to all joints.
     const sk=seed+'|'+stone.sourceId, hash=sprinkleHash(sk+'|'+k);
     const damp=.52+.32*Math.sin(root[0]*5.2+root[1]*3.9+sprinkleHash(seed)*5)+.08*Math.cos(root[0]*13);
     if(damp<.30)continue;
     const score=(outward?.35:.02)+(1-clamp(h/1.5,0,1))*.13+(1-ds[j]/.02)*.14+Math.min(.22,area*23)+hash*.30;
     if(!best||score>best.score)best={source,n,k,j,root,sk,score,damp,up,stone};
   }
   if(best)viable.push(best);
 }
 viable.sort((a,b)=>b.score-a.score||a.sk.localeCompare(b.sk));
 const selected=[];
 for(const c of viable){
   if(selected.length===COLONY_LIMIT)break;
   if(selected.some(p=>length(sub(p.root,c.root))<.205))continue;
   selected.push(c);
 }
 for(const c of selected){
   const origin=c.source[c.j], others=c.source.filter((_,j)=>j!==c.j);
   const u=unit(sub(others[0],origin)),v=unit(cross(c.n,u));
   const q=c.source.map(p=>[dot(sub(p,origin),u),dot(sub(p,origin),v)]);
   const w=q.map((_,k)=>Math.hypot(...sub(q[(k+1)%3],q[(k+2)%3])));
   const b=w.map(x=>.83*x/w.reduce((a,b)=>a+b,0));b[c.j]+=.17;
   const centre=q.reduce((r,p,k)=>[r[0]+p[0]*b[k],r[1]+p[1]*b[k]],[0,0]);
   if(matCount>=3)break;
   if(sprinkleHash(c.sk+'|mat-photo')>.8)continue;
   if(!connectedMat(c,vertices,u,v,centre,1,[],[],[],[]))continue;
   matCount++;
   // Start at the crack; the same location fills out as weathering rises.
   const life=clamp((appearance-.15-.20*sprinkleHash(c.sk+'|start'))/.70,0,1);
   if(!life)continue;
   const mat=connectedMat(c,vertices,u,v,centre,life,position,uv,tint,boundary,true);
   if(mat)colonies.push({id:c.sk,triangle:c.k,root:c.root,height:.0045,...mat});

 }
 return {position,uv,tint,boundary,colonies};
}

// Lay a single scalloped outline across a bounded connected set of real
// carrier triangles, not across neighboring stones or projected seams.
function connectedMat(c, vertices, u, v, centre, growth, position, uv, tint,boundary,allowOne=false){
 centre=scale(centre,.43);
 const origin=c.root, proj=p=>[dot(sub(p,origin),u),dot(sub(p,origin),v)];
 const key=p=>p.map(x=>Math.round(x*1e5)).join(',');
 const edges=new Map(), faces=new Map(), cross2=(a,b)=>a[0]*b[1]-a[1]*b[0];
 for(let k=c.stone.first;k<c.stone.first+c.stone.count;k+=3){
   const w=[0,1,2].map(i=>point(vertices,k+i)), normal=unit(cross(sub(w[1],w[0]),sub(w[2],w[0])));
   if(dot(normal,c.n)<.91)continue;
   const keys=w.map(key), e=keys.map((p,i)=>[p,keys[(i+1)%3]].sort().join('|'));
   const q=w.map(proj);
   if(cross2(sub(q[1],q[0]),sub(q[2],q[0]))<1e-6)continue;
   faces.set(k,{k,w,q,normal,e});
   for(const s of e){if(!edges.has(s))edges.set(s,[]);edges.get(s).push(k);}
 }
 if(!faces.has(c.k))return null;
 const graph=[c.k], visited=new Set(graph);
 for(let i=0;i<graph.length&&graph.length<5;i++){
  for(const e of faces.get(graph[i]).e)for(const k of edges.get(e)){
    if(visited.has(k)||graph.length>=5||dot(faces.get(k).normal,faces.get(graph[i]).normal)<.95)continue;
    visited.add(k); graph.push(k);
  }
 }
 if(graph.length<2)return null;
 const width=.043+.147*growth;
 const tangent=unit(cross([0,0,1],c.n));
 const phase=Math.atan2(dot(tangent,v),dot(tangent,u))+(sprinkleHash(c.sk+'|mat-phase')-.5)*.72;
 const h=.57, xAxis=[Math.cos(phase),Math.sin(phase)], yAxis=[-xAxis[1],xAxis[0]];
 const projectUv=p=>{const d=sub(p,centre);return [.5+dot(d,xAxis)/width*.37,.5+dot(d,yAxis)/(width*h)*.37];};
 const corner=(x,y)=>add(centre,add(scale(xAxis,x*width*1.38),scale(yAxis,y*width*h*1.38)));
 const outline=[corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1)];
 const clip=(poly,a,b)=>{
  const edge=sub(b,a), side=p=>cross2(edge,sub(p,a)), next=[];
  for(let i=0;i<poly.length;i++){
   const p=poly[i],q=poly[(i+1)%poly.length],fp=side(p),fq=side(q);
   if(fp>=0)next.push(p);
   if((fp>=0)!==(fq>=0))next.push(add(p,scale(sub(q,p),fp/(fp-fq))));
  }
  return next;
 };
 const runs=[], first=position.length/3, joined=new Set(graph);
 let area=0;
 // Clip each lobe individually. A fan wedge is convex, so disconnected
 // fragments cannot be spuriously joined by polygon triangulation.
 for(const k of graph){
  const f=faces.get(k), [A,B,C]=f.q, d=cross2(sub(B,A),sub(C,A));
  const start=position.length/3;
  const emit=p=>{
    const b=cross2(sub(p,A),sub(C,A))/d,c2=cross2(sub(B,A),sub(p,A))/d;
    const w=add(f.w[0],add(scale(sub(f.w[1],f.w[0]),b),scale(sub(f.w[2],f.w[0]),c2)));
    position.push(...add(w,scale(f.normal,.002+Math.max(0,1-length(sub(p,centre))/width)*.0025)));
    uv.push(...projectUv(p));
    const gaps=f.q.map((a,i)=>{
      if(edges.get(f.e[i]).some(n=>n!==k&&joined.has(n)))return .15;
      const e=sub(f.q[(i+1)%3],a);
      return Math.max(0,cross2(e,sub(p,a))/length(e));
    });
    boundary.push(...gaps);
    const t=.86+.09*sprinkleHash(c.sk+'|mat-shade|'+Math.round(p[0]*70)+'|'+Math.round(p[1]*70));
    tint.push(t,t,t);
  };
  for(let l=0;l<outline.length;l++){
    let poly=[centre,outline[l],outline[(l+1)%outline.length]];
    for(let i=0;i<3;i++)poly=clip(poly,f.q[i],f.q[(i+1)%3]);
    for(let n=1;n+1<poly.length;n++){
      const a=cross2(sub(poly[n],poly[0]),sub(poly[n+1],poly[0]))*.5;
      if(a<1e-9)continue;
      area+=a;
      emit(poly[0]);emit(poly[n]);emit(poly[n+1]);
    }
  }
  if(position.length/3>start)runs.push({first:start,count:position.length/3-start,host:f.w,normal:f.normal,triangle:k});
 }
 const count=position.length/3-first;
 if(!runs.length||(!allowOne&&runs.length<2)||area<.00025||count>342){
  position.length=first*3;uv.length=first*2;tint.length=first*3;boundary.length=first*3;return null;
 }
 return {first,count,runs,area};
}

// Preserve one continuous moss texture at internal carrier edges. At true
// exposed edges recede 1–8 mm with randomized leaf-shaped fringe, so the
// rigid triangle silhouette can never appear as a straight green cut-out.
export function softenMossBoundaries(material){
 material.onBeforeCompile=shader=>{
  shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
   attribute vec3 mossBoundary;
   varying vec3 vMossBoundary;
  `).replace('#include <begin_vertex>',`#include <begin_vertex>
   vMossBoundary=mossBoundary;
  `);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
   varying vec3 vMossBoundary;
  `).replace('#include <alphatest_fragment>',`
   vec2 seed=vMapUv*vec2(96.,72.);
   vec2 cell=floor(seed);
   float jitter=fract(sin(dot(cell,vec2(12.9898,78.233)))*43758.5453);
   float d=min(vMossBoundary.x,min(vMossBoundary.y,vMossBoundary.z));
   float edge=.0016+.0068*jitter+.0015*sin(seed.x*.18+seed.y*.23);
   diffuseColor.a*=smoothstep(edge,edge+.0015,d);
   #include <alphatest_fragment>
  `);
 };
 material.customProgramCacheKey=()=> 'dry-stone-opaque-leaf-boundary-v1';
 return material;
}
