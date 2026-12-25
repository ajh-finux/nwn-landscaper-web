/* Finux masonry research demonstrator E04. Portable deterministic solver; no native/editor integration. */
'use strict';
const H=1.8288,BODY=1.56,W0=.85,W1=.48,BAT=(W0-W1)/(2*BODY),DEPTH=.145;
const BANDS=[[.20,.16],[.15,.19],[.21,.15],[.18,.15],[.09,.08]]; // sums 1.56; final shallow bedding courses
const WIDTHS=[.09,.12,.15,.18,.21,.24,.27,.30,.36,.42,.48,.54];
const TAPERS=[-.065,-.05,-.035,-.025,-.015,-.008,0,.008,.015,.025,.035,.05,.065];
const CAPWIDTHS=[.09,.12,.15,.18,.21,.24];
const POINTED_CAPWIDTHS=[.06,.075,.09,.105,.12,.135,.15];
const EPS=1e-7, clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a+(b-a)*t;
const add=(a,b)=>[a[0]+b[0],a[1]+b[1]], sub=(a,b)=>[a[0]-b[0],a[1]-b[1]], mul=(a,s)=>[a[0]*s,a[1]*s],dot=(a,b)=>a[0]*b[0]+a[1]*b[1],norm=a=>Math.hypot(a[0],a[1]),unit=a=>mul(a,1/(norm(a)||1)),left=a=>[-a[1],a[0]], dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function hash(s){let h=2166136261;for(const ch of String(s)){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
function rnd(s){let a=hash(s);a^=a>>>16;a=Math.imul(a,0x7feb352d);a^=a>>>15;a=Math.imul(a,0x846ca68b);a^=a>>>16;return (a>>>0)/4294967296}
const jitter=(s,a)=>a*(rnd(s)*2-1);
const presets={straight:{points:[[-3.6,0],[-1.2,0],[1.2,0],[3.6,0]],closed:false},curve:{points:[[-4,-1.6],[-2.7,.5],[-.5,1.1],[1.6,.3],[3.8,1.3]],closed:false},reverse:{points:[[-4,1.6],[-2.7,-.5],[-.5,-1.1],[1.6,-.3],[3.8,-1.3]],closed:false},ring:{points:[[0,-2.4],[2.4,0],[0,2.4],[-2.4,0]],closed:true},tight:{points:[[-2,-1],[-.7,-1],[.1,-.65],[.35,.15],[.35,1.7]],closed:false}};
const defaultState=()=>({schema:1,points:presets.curve.points.map(p=>p.slice()),closed:false,seed:4217,height:4,slope:.4,sloppy:12,damage:0});
function spline(points,closed){let p=[];const n=points.length,get=i=>closed?points[(i+n)%n]:points[clamp(i,0,n-1)];for(let i=0;i<(closed?n:n-1);i++){let a=get(i-1),b=get(i),c=get(i+1),d=get(i+2);let steps=Math.max(20,Math.ceil(dist(b,c)/.025));for(let k=0;k<steps;k++){let t=k/steps,t2=t*t,t3=t2*t;p.push([0,1].map(j=>.5*((2*b[j])+(-a[j]+c[j])*t+(2*a[j]-5*b[j]+4*c[j]-d[j])*t2+(-a[j]+3*b[j]-3*c[j]+d[j])*t3)))} }p.push(closed?p[0].slice():points[n-1].slice());return p}
function path(p,closed){const s=[0],t=[];for(let i=1;i<p.length;i++)s.push(s[i-1]+dist(p[i],p[i-1]));for(let i=0;i<p.length;i++){const a=closed&&i===0?p[p.length-2]:p[Math.max(i-1,0)],b=closed&&i===p.length-1?p[1]:p[Math.min(i+1,p.length-1)];t.push(unit(sub(b,a)))}if(closed)t[t.length-1]=t[0].slice();return {p,s,t,L:s[s.length-1],closed}}
function sample(P,s){s=clamp(s,0,P.L);let lo=0,hi=P.s.length-1;while(hi-lo>1){let m=(hi+lo)>>1;if(P.s[m]<=s)lo=m;else hi=m}let q=(s-P.s[lo])/(P.s[hi]-P.s[lo]||1);return {p:add(P.p[lo],mul(sub(P.p[hi],P.p[lo]),q)),t:unit(add(mul(P.t[lo],1-q),mul(P.t[hi],q)))}}
function offset(P,d){return path(P.p.map((p,i)=>add(p,mul(left(P.t[i]),d))),P.closed)}
function project(P,p){let best={d:Infinity,s:0};for(let i=0;i<P.p.length-1;i++){let a=P.p[i],b=P.p[i+1],v=sub(b,a),u=clamp(dot(sub(p,a),v)/(dot(v,v)||1),0,1),d=dist(p,add(a,mul(v,u)));if(d<best.d)best={d,s:mix(P.s[i],P.s[i+1],u)}}return best.s}
function orient(a,b,c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])}
function crossings(P){let n=P.p.length-1;for(let i=0;i<n;i++)for(let j=i+2;j<n;j++){if(P.closed&&i===0&&j===n-1)continue;const a=P.p[i],b=P.p[i+1],c=P.p[j],d=P.p[j+1];if(Math.max(a[0],b[0])+EPS<Math.min(c[0],d[0])||Math.max(c[0],d[0])+EPS<Math.min(a[0],b[0])||Math.max(a[1],b[1])+EPS<Math.min(c[1],d[1])||Math.max(c[1],d[1])+EPS<Math.min(a[1],b[1]))continue;if(orient(a,b,c)*orient(a,b,d)<-1e-12&&orient(c,d,a)*orient(c,d,b)<-1e-12)return true}return false}
// Find a true fixed-width chord on the sampled offset arc, never scale a piece.
// The chord search only reads positions. Interpolate the identical sampled arc
// without constructing and normalizing a tangent for each bisection probe.
function pointAt(P,s){s=clamp(s,0,P.L);let lo=0,hi=P.s.length-1;while(hi-lo>1){let m=(hi+lo)>>1;if(P.s[m]<=s)lo=m;else hi=m}let q=(s-P.s[lo])/(P.s[hi]-P.s[lo]||1),a=P.p[lo],b=P.p[hi];return [a[0]+(b[0]-a[0])*q,a[1]+(b[1]-a[1])*q]}
function chord(P,s,w,maxS){const a=pointAt(P,s);let lo=s+w*.999999,hi=Math.min(maxS,s+w*1.22+.002);if(hi<lo-EPS||dist(a,pointAt(P,hi))<w-1e-7)return null;for(let k=0;k<15;k++){let m=(lo+hi)/2;if(dist(a,pointAt(P,m))<w)lo=m;else hi=m}const e=(hi+lo)/2,b=pointAt(P,e),t=unit(sub(b,a)),mid=mul(add(a,b),.5),sag=dist(pointAt(P,(s+e)/2),mid);if(sag>.025)return null;return {s,e,w,a,b,mid,t,sag}}
function penaltyNear(s,avoid){let m=1;for(const q of avoid){let d=Math.abs(q-s);if(d<m)m=d}return m<.065?(.065-m)*38:0}
// Dynamic search with true chord endpoints, a common joint budget, and a cost for joints aligned with the lower course.
// States retain an exact arc position in 8 mm buckets; this is a bounded heuristic, not exhaustive packing proof.
function fit(P,start,end,opt={}){
 const width=opt.widths||WIDTHS, gap0=.005+(opt.sloppy||0)*.000075,gaps=[.002,.004,.006,.008,.010,.012,.016,.020].filter(x=>x<=.011+(opt.sloppy||0)*.0001),pad=.5*gap0;
 if(end-start<width[0]+2*pad-.02)return {ok:false,parts:[],reason:'span too short'};
 const step=.008,N=Math.ceil((end-start)/step)+3,states=new Array(N);states[0]={s:start+pad,cost:0,prev:null,w:0};let best=null,avoid=opt.avoid||[];
 for(let i=0;i<N;i++){let st=states[i];if(!st)continue;for(let w of width){let c=chord(P,st.s,w,end);if(!c)continue;let rest=end-c.e;let local=.15+Math.pow((w-.30)/.22,2)*.16+(w<.15?1.5:0)+(w===st.w?.30:0)+rnd(opt.seed+'|'+i+'|'+w)*.40+penaltyNear(c.e,avoid)+c.sag*2;
   if(rest>=.001&&rest<=.010+(opt.sloppy||0)*.00007){const score=st.cost+local+Math.abs(rest-pad)*70;if(!best||score<best.cost)best={cost:score,prev:st,c,endGap:rest}}
   for(let g of gaps){const ns=c.e+g;if(ns+width[0]+.002>end+EPS)continue;const k=Math.round((ns-start-pad)/step);if(k<=i||k>=N)continue;let score=st.cost+local+Math.abs(g-gap0)*30;if(!states[k]||score<states[k].cost)states[k]={s:ns,cost:score,prev:st,c,w,g};}
 }}
 if(!best)return {ok:false,parts:[],reason:'no rigid chord sequence within joint budget'};
 let parts=[best.c],p=best.prev;while(p&&p.c){parts.push(p.c);p=p.prev}parts.reverse();return {ok:true,parts,endGap:best.endGap,score:best.cost}
}
function sat(a,b){for(const p of [a,b])for(let i=0;i<p.length;i++){let n=unit(left(sub(p[(i+1)%p.length],p[i]))),aa=a.map(x=>dot(x,n)),bb=b.map(x=>dot(x,n));if(Math.min(Math.max(...aa),Math.max(...bb))-Math.max(Math.min(...aa),Math.min(...bb))<1e-6)return false}return true}
function footprint(m,z){let cap=m.kind==='coping',q=(cap||m.kind==='head')?0:BAT*(z-m.midZ)+m.nudge;let f=cap?(m.frontAdd||0):0;let inset=Math.min(.004,m.w*.035);let a=add(m.a,mul(m.inward,q)),b=add(m.b,mul(m.inward,q));let frontInset=inset-f*(1-2*inset/m.w),backInset=inset-m.taper*(1-2*inset/m.w);return [add(a,mul(m.t,frontInset)),add(b,mul(m.t,-frontInset)),add(add(b,mul(m.t,-backInset)),mul(m.inward,m.depth)),add(add(a,mul(m.t,backInset)),mul(m.inward,m.depth))]}

function tapered(m,prev){let t=0; // rear taper derived from adjacent chord angle and joint normals; checked against polygon footprints below.
 if(prev){let cosine=clamp(dot(m.t,prev.t),-1,1);let bend=Math.acos(cosine);let sign=dot(sub(m.t,prev.t),m.inward);t=-Math.sign(sign)*m.depth*Math.tan(bend/2)}
 const candidates=TAPERS.filter(x=>m.w/2+x>.028).sort((a,b)=>Math.abs(a-t)-Math.abs(b-t));for(const v of candidates){m.taper=v;if(!prev||!([Math.max(m.z0,prev.z0)+.0001,Math.min(m.z1,prev.z1)-.0001].some(z=>sat(footprint(m,z),footprint(prev,z)))))return true}return false}
function makePiece(c,side,z0,z1,bandMid,seed,kind='body',depth=DEPTH){const inward=mul(left(c.t),-side),shift=BAT*((z0+z1)/2-bandMid);let a=add(c.a,mul(inward,shift)),b=add(c.b,mul(inward,shift));return {...c,a,b,mid:mul(add(a,b),.5),inward,side,z0,z1,midZ:(z0+z1)/2,depth,kind,variant:Math.floor(rnd(seed+'v')*8),taper:0,nudge:0,id:seed}}
// Every piece is contained in a convex, affine-swept trapezoid envelope. The SAT below
// checks the entire vertical interval using 3D face normals and edge cross products.
// Core/hearting contact is deliberate and excluded. Conservative envelope overlap blocks handoff.
const envelopeFaces=[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
const envelopeEdges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
function envelope(m){let z0=m.z0,z1=m.z1;return [...footprint(m,z0).map(p=>[...p,z0]),...footprint(m,z1).map(p=>[...p,z1])]}
function convexOverlap(A,B){const dot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],span=(V,n)=>{let lo=Infinity,hi=-Infinity;for(let v of V){let d=dot3(v,n);lo=Math.min(lo,d);hi=Math.max(hi,d)}return[lo,hi]},sep=n=>{let len=Math.hypot(...n);if(len<1e-10)return false;n=n.map(x=>x/len);let a=span(A,n),b=span(B,n);return Math.min(a[1],b[1])-Math.max(a[0],b[0])<1e-6};
 for(const V of [A,B])for(const f of envelopeFaces)if(sep(cross(vsub(V[f[1]],V[f[0]]),vsub(V[f[2]],V[f[0]]))))return false;
 for(const e of envelopeEdges)for(const f of envelopeEdges)if(sep(cross(vsub(A[e[1]],A[e[0]]),vsub(B[f[1]],B[f[0]]))))return false;return true}
function statsOverlap(pieces){let pairs=0,tests=0,details=[],bins=new Map();for(const m of pieces){const V=envelope(m),xs=V.map(p=>p[0]),ys=V.map(p=>p[1]),keys=[];for(let ix=Math.floor(Math.min(...xs)/.35);ix<=Math.floor(Math.max(...xs)/.35);ix++)for(let iy=Math.floor(Math.min(...ys)/.35);iy<=Math.floor(Math.max(...ys)/.35);iy++)keys.push(ix+':'+iy);let nearby=new Set();for(const k of keys)for(const q of bins.get(k)||[])nearby.add(q);for(const q of nearby){let lo=Math.max(m.z0,q.m.z0),hi=Math.min(m.z1,q.m.z1);if(hi-lo<1e-6)continue;tests++;if(convexOverlap(V,q.V)){pairs++;details.push([m.id,q.m.id])}}let rec={m,V};for(const k of keys){if(!bins.has(k))bins.set(k,[]);bins.get(k).push(rec)}}return {pairs,tests,details}}
function generateRaw(state,options={},fitSeed=state.seed){let t0=performance.now(),issues=[],P=path(options.pathPoints??spline(state.points,state.closed),state.closed),pieces=[],bands=[],gaps=[],courseJoins={},maxSag=0;let allPts=P.p;const minX=Math.min(...allPts.map(p=>p[0])),maxX=Math.max(...allPts.map(p=>p[0])),minY=Math.min(...allPts.map(p=>p[1])),maxY=Math.max(...allPts.map(p=>p[1]));let extent=Math.max(maxX-minX,maxY-minY,1),centre=[(minX+maxX)/2,(minY+maxY)/2];
 const terrain=options.terrainAt||((x,y)=>state.slope*(x-centre[0])/extent+Math.min(1,Math.abs(state.slope)/.4)*.035*Math.sin((x-centre[0])*.7)*Math.sin((y-centre[1])*.9));let tvals=allPts.flatMap((p,i)=>[-W0/2,-W0/4,0,W0/4,W0/2].map(d=>{let q=add(p,mul(left(P.t[i]),d));return terrain(...q)}));const anchor=options.heightAnchor||centre,crest=options.crestDatum??(state.height*.3048+terrain(...anchor)),base=crest-H;if(!Number.isFinite(crest)||!tvals.every(Number.isFinite))throw new Error('Terrain sampler returned nonfinite data');let gmin=Math.min(...tvals),gmax=Math.max(...tvals);if(base>gmin+.001)issues.push('Lowest terrain exposes the wall base; height preference is infeasible.');if(crest-gmax<.6096-.001)issues.push('High terrain leaves less than 2 ft exposed.');
 if(P.L<1.2||crossings(P)){issues.push('Wall path is shorter than 1.2 m or crosses itself.');return {P,issues,pieces,terrain,centre,extent,crest,base,gmin,gmax,gaps,bands,ms:performance.now()-t0}}
 let z=0;for(let bi=0;bi<BANDS.length;bi++){let [h0,h1]=BANDS[bi],mid=z+(h0+h1)/2;for(let side of [1,-1]){let F=offset(P,side*(W0/2-BAT*mid));if(crossings(F)){issues.push(`Offset folds at band ${bi+1}, face ${side}; increase turning radius.`);continue}let key=side+'|'+bi,prior=(courseJoins[side]||[]).map(x=>x*F.L);let first=fit(F,0,F.L,{seed:fitSeed+'|'+key,avoid:prior,sloppy:state.sloppy});if(!first.ok){issues.push('Lower course fitting failed: '+key);continue}
 // Use sparse wide cross-course anchors, then fit remaining upper intervals independently.
 let anchors=first.parts.filter((c,i)=>c.w>=.36&&bi<4&&i>1&&i<first.parts.length-2&&rnd(state.seed+'|anchor|'+key+'|'+i)<.25);anchors=anchors.filter((c,i)=>i===0||c.s-anchors[i-1].e>.45);
 let upper=[],ok=false;while(!ok){upper=[];ok=true;let bounds=[0,...anchors.flatMap(c=>[c.s,c.e]),F.L];for(let k=0;k<bounds.length;k+=2){let a=bounds[k],b=bounds[k+1];if(b-a<.035)continue;let u=fit(F,a,b,{seed:fitSeed+'|upper|'+key+'|'+k,avoid:first.parts.map(x=>x.e),sloppy:state.sloppy});if(!u.ok){ok=false;break}upper.push(...u.parts)}if(!ok){if(!anchors.length)break;anchors.pop()}}
 if(!ok){issues.push('Upper course fitting failed: '+key);continue}
 let row0=first.parts.map((c,i)=>makePiece(c,side,z,z+h0+(anchors.includes(c)?h1:0),mid,state.seed+'|'+key+'|0|'+i,anchors.includes(c)?'anchor':'body'));let row1=upper.map((c,i)=>makePiece(c,side,z+h0,z+h0+h1,mid,state.seed+'|'+key+'|1|'+i));let tall=row0.filter(m=>m.kind==='anchor');let rows=[row0,[...row1,...tall].sort((a,b)=>a.s-b.s)];
 // Neighbour constraints: adjust taper over both rows (shared anchors), not one isolated stone at a time.
 let jointPairs=rows.flatMap(row=>row.slice(1).map((p,i)=>[row[i],p]));if(state.closed)for(const row of rows)if(row.length>1)jointPairs.push([row.at(-1),row[0]]);
 const unique=[...row0,...row1];for(const m of unique){m.nudge=jitter(m.id+'depth',.001+state.sloppy*.00004);m.taper=TAPERS.filter(x=>m.w/2+x>.028).reduce((a,b)=>Math.abs(b)<Math.abs(a)?b:a)}
 // Joint-local taper descent, requiring rigid contained footprints. Narrowing trades hidden rear coverage for fit.
 for(let it=0;it<3;it++)for(const m of unique){let links=jointPairs.filter(a=>a.includes(m));let cand=TAPERS.filter(v=>m.w/2+v>.028),best=null;for(let v of cand){m.taper=v;let fail=0;for(const [a,b] of links){let lo=Math.max(a.z0,b.z0)+.0001,hi=Math.min(a.z1,b.z1)-.0001;if(lo<hi&&(sat(footprint(a,lo),footprint(b,lo))||sat(footprint(a,hi),footprint(b,hi))))fail++}let score=fail*1000+Math.abs(v)*10;if(!best||score<best.score)best={v,score}}m.taper=best.v}
 // Group fixed multi-stone units only inside their immutable footprint. Some large slabs get internal joints.
 for(let m of unique){m.cluster=(m.kind==='anchor'&&rnd(m.id+'cluster')<.42)?'offset-three':(m.w>=.27&&m.z1-m.z0>=.15&&rnd(m.id+'split')<.33?'layer-two':(m.w>=.36&&rnd(m.id+'cluster')<.30?'side-two':'single'));maxSag=Math.max(maxSag,m.sag);pieces.push(m)}
 for(const [a,b] of jointPairs){const f0=footprint(a,clamp((a.z1+a.z0)/2,b.z0,b.z1)),f1=footprint(b,clamp((a.z1+a.z0)/2,b.z0,b.z1));gaps.push(dist(f0[1],f1[0]));}
 courseJoins[side]=rows[1].map(c=>c.e/F.L);bands.push({band:bi,side,count:unique.length,anchors:tall.length});
 }z+=h0+h1}
 // Scratch finished wall heads: fit narrow transverse units between side faces; no stretched end panel.
 // End stones use narrower fit widths and slightly recessed lateral bounds to avoid crossing adjoining face units.
 if(!state.closed){for(let end of [0,1]){let anchor=P.p[end?P.p.length-1:0],axis=mul(P.t[end?P.t.length-1:0],end?-1:1),across=left(axis),z0=0;
 for(let h of BANDS.flat()){let z1=z0+h,half=W0/2-BAT*z1-DEPTH-.008,span=2*half,head=null;if(span>.065){let A=add(add(anchor,mul(axis,-.026)),mul(across,-half)),B=add(A,mul(across,span)),F=path([A,B],false);for(let trim of [0,.006,.012,.018]){head=fit(F,trim/2,F.L-trim/2,{seed:fitSeed+'|head|'+end+'|'+z0,widths:[.06,.09,.12,.15,.18,.21,.24,.27,.30,.36,.42,.48,.54],sloppy:state.sloppy});if(head.ok)break}if(head?.ok){for(let [i,c] of head.parts.entries()){let m={...c,side:0,inward:axis,z0,z1,midZ:(z0+z1)/2,depth:.09,kind:'head',variant:Math.floor(rnd(state.seed+'|headvar|'+end+'|'+z0+'|'+i)*8),taper:0,nudge:0,id:state.seed+'|head|'+end+'|'+z0+'|'+i,cluster:'single'}; // actual head envelope against side faces at both height extremes
 if(pieces.some(q=>{let lo=Math.max(m.z0,q.z0)+.0002,hi=Math.min(m.z1,q.z1)-.0002;if(hi<=lo||dist(m.mid,q.mid)>.8)return false;return sat(footprint(m,lo),footprint(q,lo))||sat(footprint(m,hi),footprint(q,hi))})){issues.push('Head piece did not fit at '+(end?'end':'start')+'; omitted instead of intersecting.');continue}pieces.push(m)}}else issues.push('Head course fit incomplete.');}z0=z1;}}}
 // Independent coping course on centreline: transverse slabs, tapered depth ends. Profile spans whole crown width.
 const pointed=state.copingStyle==='thin-pointed';
 let cap=fit(P,0,P.L,{seed:fitSeed+'|cap',widths:pointed?POINTED_CAPWIDTHS:CAPWIDTHS,sloppy:state.sloppy});if(!cap.ok)issues.push('Coping fit failed.');else{
 let caps=cap.parts.map((c,i)=>{let m=makePiece(c,-1,BODY,H,BODY,state.seed+'|cap|'+i,'coping',W1);m.a=add(c.a,mul(left(c.t),-W1/2));m.b=add(c.b,mul(left(c.t),-W1/2));m.mid=mul(add(m.a,m.b),.5);m.midZ=(BODY+H)/2;if(i===0)m.variant=0;m.taper=0;m.frontAdd=0;m.cluster=pointed?'thin-pointed':'single';return m});
 // Caps span the complete width, rather than duplicating inner and outer face stones. Narrow rear edges at bends.
 let links=caps.slice(1).map((p,i)=>[caps[i],p]);if(state.closed&&caps.length>1)links.push([caps.at(-1),caps[0]]);
 // Select independent discrete front and rear extensions of coping profiles. Each is a fixed catalogue dimension.
 for(let it=0;it<5;it++)for(const m of caps){let best=null;const local=links.filter(a=>a.includes(m));let valid=TAPERS.filter(v=>m.w/2+v>.024);for(let f of valid)for(let v of valid){m.taper=v;m.frontAdd=f;let fail=0,cost=0;for(let [a,b] of local){let A=footprint(a,BODY+.01),B=footprint(b,BODY+.01);if(sat(A,B))fail++;for(let g of [dist(A[1],B[0]),dist(A[2],B[3])])cost+=Math.abs(g-.013)*32+Math.max(0,g-.024)*65}let sc=fail*1000+cost+Math.abs(v+f)*3+(Math.abs(v)+Math.abs(f))*1; if(!best||sc<best.sc)best={v,f,sc}}m.taper=best.v;m.frontAdd=best.f}
 for(let [a,b] of links){let A=footprint(a,BODY+.01),B=footprint(b,BODY+.01);gaps.push(dist(A[1],B[0]),dist(A[2],B[3]))}pieces.push(...caps);
 }
 // Damage is a top-down notch, not arbitrary isolated deletion below an intact upper course.
 // New behavior lets intact coping lean through early structural wear.
 // By the top of the slider historical rubble/removal still reaches full strength.
 const damage=state.leanCoping?Math.max(0,(state.damage/100-.30)/.70):state.damage/100, notchCentre=.43*P.L,notchR=.65+1.4*damage;const topAt=s=>H-(damage>0?1.42*damage*Math.max(0,1-Math.abs(s-notchCentre)/notchR)**.72:0);
 for(const m of pieces){let s=project(P,m.mid);m.centreS=s;m.removed=damage>0&&(m.z1>topAt(s)+.015)&&(Math.abs(s-notchCentre)<notchR);}
 const active=pieces.filter(m=>!m.removed),over=statsOverlap(pieces.filter(m=>m.kind!=='coping'));if(over.pairs)issues.push(`${over.pairs} body swept-envelope overlaps detected; fitting requires refinement.`);let co=statsOverlap(pieces.filter(m=>m.kind==='coping'));if(co.pairs)issues.push(`${co.pairs} coping swept-envelope overlaps detected.`);
 let range=gaps.length?[Math.min(...gaps)*1000,Math.max(...gaps)*1000]:[0,0],inside=gaps.filter(x=>x>=.004&&x<=.032).length;let clusters=active.filter(m=>m.cluster!=='single').length;let within=gaps.filter(x=>x>=.006&&x<=.020).length;
 return {P,pieces,active,bands,issues,terrain,centre,extent,crest,base,gmin,gmax,topAt,gaps,range,inside,over,co,maxSag,clusters,within,ms:performance.now()-t0};
}
// Pure, bounded portable entry point. Retry only topology, never terrain, height or damage.
// The same seed and path select the same candidate across burial/deterioration changes.
function validateState(s){if(!s||s.schema!==1||!Array.isArray(s.points)||s.points.length<3||s.points.length>20||!s.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=8192))||typeof s.closed!=='boolean'||(s.copingStyle!==undefined&&!['broad','thin-pointed'].includes(s.copingStyle))||!Number.isInteger(s.seed)||s.seed<0||s.seed>4294967295||![2,3,4,6].includes(s.height)||!Number.isFinite(s.slope)||Math.abs(s.slope)>1.6||![s.sloppy,s.damage].every(x=>Number.isFinite(x)&&x>=0&&x<=100))throw Error('Invalid wall request');if(s.points.some((p,i)=>i&&dist(p,s.points[i-1])<.04)||s.closed&&dist(s.points[0],s.points.at(-1))<.04)throw Error('Coincident control points');
 const segments=s.closed?s.points.length:s.points.length-1;
 let samples=1;for(let i=0;i<segments;i++)samples+=Math.max(20,Math.ceil(dist(s.points[i],s.points[(i+1)%s.points.length])/.025));
 if(samples>16000)throw Error('This wall exceeds the preview mesh budget. Split it into courses.');}
const terrainIssue=x=>x.includes('terrain exposes')||x.includes('terrain leaves');
function generate(state,options={}){validateState(state);if(options.pathPoints!==undefined){const p=options.pathPoints;if(!Array.isArray(p)||p.length<(state.closed?4:2)||p.length>16000||!p.every((v,i)=>Array.isArray(v)&&v.length===2&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=8192)&&(!i||dist(v,p[i-1])>1e-9)))throw Error('Invalid sampled open wall course');}if(options.pathPoints!==undefined&&state.closed){const p=options.pathPoints;if(dist(p[0],p.at(-1))>1e-6)throw Error('The closed fit guide must return to its start.');}if(options.heightAnchor&&(!Array.isArray(options.heightAnchor)||options.heightAnchor.length!==2||!options.heightAnchor.every(Number.isFinite)))throw Error('Invalid height anchor');if(options.crestDatum!==undefined&&!Number.isFinite(options.crestDatum))throw Error('Invalid crest datum');let start=performance.now(),best=null,tries=[];for(let attempt=0;attempt<4;attempt++){const seed=(state.seed+attempt)>>>0;let m=generateRaw(state,options,seed);let issues=m.issues.filter(x=>!terrainIssue(x));let n=(m.over?.pairs||0)+(m.co?.pairs||0),score=issues.length*1000+n*100+((m.gaps?.length||0)-(m.within||0));tries.push({fitSeed:seed,issues:issues.slice(),overlapPairs:n});m.fitSeed=seed;m.fitAttempt=attempt;m.fitTries=tries.slice();m.fitOk=!!m.active?.length&&!issues.length;m.placementOk=m.fitOk&&!m.issues.some(terrainIssue);if(!best||score<best.score)best={m,score};if(m.fitOk||!m.active?.length&&m.issues.some(x=>/crosses itself|shorter than 1.2/.test(x)))break;}let m=best.m;m.fitTries=tries;m.ms=performance.now()-start;return m}
// Geometry prototypes are generated once per discrete fit class. All instances are rigid poses.
const cache=new Map();
const palette=[[.52,.53,.50],[.60,.59,.55],[.43,.46,.44],[.58,.56,.53],[.48,.49,.47],[.64,.62,.57],[.53,.49,.45],[.49,.52,.53],[.61,.60,.59]];
function stoneGeometry(w,h,depth,taper,variant,kind,cluster,frontAdd=0){let key=[w.toFixed(5),h.toFixed(5),depth.toFixed(5),taper.toFixed(5),frontAdd.toFixed(5),variant,kind,cluster].join('|');if(cache.has(key))return cache.get(key);let out=[];let nstone=0;
 function slab(x0,x1,z0,z1,idx){let sw=x1-x0,sh=z1-z0,seed=key+'|'+idx;let gx=Math.min(.004,sw*.035),gz=.0035;x0+=gx;x1-=gx;z0+=gz;z1-=gz;sw=x1-x0;sh=z1-z0;let cx=(x0+x1)/2,cz=(z0+z1)/2,cutX=Math.min((rnd(seed+'fracture')<.20?.055:.027),sw*.24),cutZ=Math.min((rnd(seed+'fracture')<.20?.041:.021),sh*.29);let a=j=>.18+.82*rnd(seed+'c'+j);let shift=j=>jitter(seed+'j'+j,Math.min(.015,sh*.12));
   // Fractured corners and beds. Body outlines remain within a nominal fitting envelope; detail belongs to relief and shader.
   let ring=[[x0+cutX*a(0),z0],[mix(x0,x1,.22+.20*rnd(seed+'b1')),z0+Math.abs(shift(1))],[mix(x0,x1,.60+.15*rnd(seed+'b2')),z0+Math.abs(shift(11))],[x1-cutX*a(2),z0+Math.abs(shift(2))],[x1,z0+cutZ*a(3)],[x1-Math.min(sw*.10,Math.abs(shift(4))*2.2),z0+sh*(.42+.18*rnd(seed+'midR'))],[x1-cutX*a(5),z1],[x0+sw*(.62+.13*rnd(seed+'midT')),z1-Math.abs(shift(6))],[x0+sw*(.26+.11*rnd(seed+'midT2')),z1-Math.abs(shift(12))],[x0+cutX*a(7),z1-Math.abs(shift(7))],[x0,z1-cutZ*a(8)],[x0+Math.min(sw*.10,Math.abs(shift(9))*2),z0+sh*(.25+.18*rnd(seed+'midL'))]];
   let col=palette[Math.floor(rnd(seed+'col')*palette.length)],shade=jitter(seed+'shade',.025);col=col.map(x=>clamp(x+shade,.2,.8));let shoulder=Math.min(.026,sh*.22,sw*.16),inner=ring.map(([x,z],i)=>[mix(x,cx,.10+.14*rnd(seed+'shoulder'+i)),mix(z,cz,.12+.12*rnd(seed+'shoulderz'+i))]);let front=ring.map(([x,z],i)=>[x,Math.max(.002,.005+shoulder*.55+jitter(seed+'outer'+i,.008)),z]);let inset=inner.map(([x,z],i)=>[x,Math.max(.001,.007+jitter(seed+'inner'+i,.004)),z]);let back=ring.map(([x,z])=>[x+taper*(2*x/w-1),depth,z]);let center=[cx,.006+jitter(seed+'flat',.003),cz];
   function tri(a,b,c,t){out.push({a,b,c,col:col.map(x=>clamp(x*t,.1,.9)),seed:rnd(seed+'material')})}
   for(let i=0;i<ring.length;i++){let j=(i+1)%ring.length;tri(center,inset[j],inset[i],1+jitter(seed+'f'+i,.014));tri(inset[i],inset[j],front[j],.97);tri(inset[i],front[j],front[i],.97);tri(front[i],front[j],back[j],.87);tri(front[i],back[j],back[i],.87);tri([cx+taper*(2*cx/w-1),depth,cz],back[i],back[j],.84)}nstone++;
 }
 if(cluster==='offset-three'&&w>.24&&h>.20){const x=w*(.58+.07*jitter(key,1)),z=h*(.46+.06*jitter(key+'z',1));slab(0,x,0,h,0);slab(x,w,0,z,1);slab(x,w,z,h,2)}else if(cluster==='layer-two'){let z=h*(.29+.19*rnd(key+'bed'));slab(0,w,0,z,0);slab(0,w,z,h,1)}else if(cluster==='side-two'){let x=w*(.35+.25*rnd(key+'split'));slab(0,x,0,h,0);slab(x,w,0,h,1)}else if(kind==='coping'){
 // Upright irregular transverse flagstone coping; end profile is broken at the crown and full-depth across the wall.
 const pointed=cluster==='thin-pointed';
 const top=h*(variant===0?1:(pointed?.67+.32*rnd(key+'top'):.71+.28*rnd(key+'top'))),q0=.004,q1=w-.004,cut=Math.min(.035,w*.28);
 // Each transverse slab has a lopsided fractured crest, not a symmetrical pitched cap.
 const frontTop=top*(variant===0?1:(.86+.14*rnd(key+'ft'))),rearTop=top*(.83+.17*rnd(key+'rt'));
 function section(height,suffix){
 if(pointed){
   const seeded=k=>rnd(key+suffix+k), lean=(.12+.76*rnd(key+'slate-lean'))*w;
   const tip=clamp(lean+jitter(key+suffix+'fracture',.10)*w,q0+.09*w,q1-.09*w);
   const slant=tip>w*.50?1:-1, lo=.28+.17*seeded('low'), hi=.48+.22*seeded('high');
   const chipped=variant!==0&&rnd(key+'crest-fracture')<.29;
   return [[q0,.001],[q1,.001],
       [q1-Math.min(.009,w*.09),height*(slant>0?hi:lo)],
       [clamp(mix(tip,q1,.48),q0,q1),height*(.61+.19*seeded('right-chip'))],
       [tip,height],
       [clamp(mix(tip,q0,chipped?.26:.44),q0,q1),height*(chipped?.955+.025*seeded('break'):.63+.19*seeded('left-chip'))],
       [q0+Math.min(.009,w*.08),height*(slant>0?lo:hi)]];
 }
 let lean=jitter(key+suffix+'lean',.16)*w;let ax=clamp(w*(.25+.50*rnd(key+suffix+'apex'))+lean,q0+cut*.45,q1-cut*.45);return [[q0,.004],[q1,.004],[q1-Math.min(.008,w*.06),height*(.65+.20*rnd(key+suffix+'r'))],[q1-cut*.45,height*(.83+.12*rnd(key+suffix+'r2'))],[ax,height],[q0+cut*.4,height*(.80+.14*rnd(key+suffix+'l2'))],[q0+Math.min(.008,w*.06),height*(.63+.23*rnd(key+suffix+'l'))]]}
 let f=section(frontTop,'front').map(([x,z])=>[x+frontAdd*(2*x/w-1),.005,z]),b=section(rearTop,'rear').map(([x,z])=>[x+taper*(2*x/w-1),depth-.005,z]);
 let col=palette[(variant+2)%palette.length];let cf=[w/2,.003,frontTop*.51],cb=[w/2,depth-.003,rearTop*.52];
 // A second irregular section makes long depth surfaces less uniformly extruded.
 let mid=section(top*(variant===0?1:.91+.09*rnd(key+'midTop')),'mid').map(([x,z],i)=>[x+(frontAdd+taper)/2*(2*x/w-1),depth*.5+jitter(key+'depth'+i,.027),z]);
 function tri(a,b,c,t){out.push({a,b,c,col:col.map(x=>clamp(x*t,.1,.9)),seed:rnd(key+'cap')})}
 for(let i=0;i<f.length;i++){let j=(i+1)%f.length;tri(cf,f[j],f[i],1);tri(cb,b[i],b[j],.95);tri(f[i],f[j],mid[j],.96);tri(f[i],mid[j],mid[i],.96);tri(mid[i],mid[j],b[j],.95);tri(mid[i],b[j],b[i],.95)}nstone=1;
 }else slab(0,w,0,h,0);
 // Enforce the local trapezoidal envelope at every generated vertex, including corner relief.
 const margin=Math.min(.004,w*.035);for(const f of out)for(const k of ['a','b','c']){let q=f[k],t=clamp(q[1]/depth,0,1),ext=mix(frontAdd,taper,t),edge=margin-ext*(1-2*margin/w);q[0]=clamp(q[0],edge,w-edge);}
 const val={tris:out,nstone,key};if(cache.size>=2400)cache.delete(cache.keys().next().value);cache.set(key,val);return val}
function vsub(a,b){return a.map((x,i)=>x-b[i])}function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]}function n3(a){let l=Math.hypot(...a)||1;return a.map(x=>x/l)}
// Candidate tilt pivots around a measured lower transverse seating edge.
// Rotated vertices may not leave their already non-overlapping fit envelope.
function safeCopingLean(m,geo,sign,shapePoint,maxHeight,severity){
 const want=rnd(m.id+'|lean-pick');
 if(!severity||want>.20+.57*severity)return null;
 const hand=rnd(m.id+'|lean-direction')<.5?-1:1;
 const all=geo.tris.flatMap(f=>[f.a,f.b,f.c]).map(shapePoint);
 const bed=Math.min(...all.map(p=>p[2])), lowest=all.filter(p=>p[2]<=bed+4e-6);
 const edge=side=>lowest.filter(p=>side===0?sign*p[1]<m.depth*.30:sign*p[1]>m.depth*.70)
     .sort((a,b)=>hand*(b[0]-a[0]))[0];
 const a=edge(0),b=edge(1);
 if(!a||!b||Math.abs(b[1]-a[1])<m.depth*.70)return null;
 const axis=n3(vsub(b,a)), dot3=(A,B)=>A.reduce((v,x,i)=>v+x*B[i],0);
 const margin=Math.min(.004,m.w*.035);
 const fits=p=>{
   const t=sign*p[1]/m.depth, e=mix(m.frontAdd||0,m.taper,t), side=margin-e*(1-2*margin/m.w);
   return t>=0&&t<=1&&p[0]>=side-.00002&&p[0]<=m.w-side+.00002&&p[2]>=bed-.00002&&p[2]<=maxHeight+.00002;
 };
 const wanted=(4.3+5*rnd(m.id+'|lean-size'))*severity;
 let accepted=null;
 for(let step=.25;step<=wanted;step+=.25){
   const deg=hand*sign*step;
   const angle=deg*Math.PI/180, c=Math.cos(angle),s=Math.sin(angle);
   const turn=p=>{
     const d=vsub(p,a),X=cross(axis,d),k=dot3(axis,d)*(1-c);
     return a.map((x,i)=>x+d[i]*c+X[i]*s+axis[i]*k);
   };
   if(!all.every(p=>fits(turn(p))))break;
   accepted={degrees:deg*sign,turn,bearing:[a,b],bed};
 }
 return accepted;
}
// Vertical contact is checked on emitted triangle skins, not on nominal prisms.
// Index the immutable fitted body once. Neither loose debris nor the display-only hearting counts as bearing.
function rubbleBearingIndex(data,last,ground){
 const bins=new Map(),cell=.20,key=(x,y)=>x+':'+y;
 for(let i=0;i<last*10;i+=30){
     if(data[i+5]<=.06)continue; // underside/vertical backs cannot act as a bed
     const x=[data[i],data[i+10],data[i+20]],y=[data[i+1],data[i+11],data[i+21]];
     if(Math.abs((x[1]-x[0])*(y[2]-y[0])-(x[2]-x[0])*(y[1]-y[0]))<1e-10)continue;
     for(let a=Math.floor(Math.min(...x)/cell);a<=Math.floor(Math.max(...x)/cell);a++)
       for(let b=Math.floor(Math.min(...y)/cell);b<=Math.floor(Math.max(...y)/cell);b++){
         const k=key(a,b); if(!bins.has(k))bins.set(k,[]);bins.get(k).push(i);
       }
 }
 return (x,y,ceiling)=>{
    const z=ground?.(x,y);let top=Number.isFinite(z)&&z<=ceiling?z:-Infinity;
    for(const i of bins.get(key(Math.floor(x/cell),Math.floor(y/cell)))??[]){
       const hit=verticalHit(data,i,x,y);if(hit!==null&&hit<=ceiling)top=Math.max(top,hit);
    }
    return top;
 };
}
function verticalHit(a,i,x,y){
 const ax=a[i]-a[i+20],ay=a[i+1]-a[i+21],bx=a[i+10]-a[i+20],by=a[i+11]-a[i+21],det=ax*by-ay*bx;
 if(Math.abs(det)<1e-10)return null;
 const px=x-a[i+20],py=y-a[i+21],u=(px*by-py*bx)/det,v=(ax*py-ay*px)/det;
 if(u< -1e-6||v< -1e-6||u+v>1.000001)return null;
 return u*a[i+2]+v*a[i+12]+(1-u-v)*a[i+22];
}
function measureRubbleSeat(data,first,end,m, support){
 const samples=[];
 for(const [u,v] of [[.5,.5],[.29,.31],[.71,.31],[.29,.69],[.71,.69]]){
    const [x,y]=add(add(m.a,mul(m.t,m.w*u)),mul(m.inward,m.depth*v));
    let bottom=Infinity,top=-Infinity;
    for(let j=first*10;j<end*10;j+=30){
       const z=verticalHit(data,j,x,y);if(z!==null){bottom=Math.min(bottom,z);top=Math.max(top,z);}
    }
    // Permit bedding/partial embedding, not a visible air gap or a hidden buried fragment.
    const seating=Number.isFinite(bottom)&&top-bottom>.012?support(x,y,top-.008):-Infinity;
    const valid=Number.isFinite(seating)&&seating>=bottom-.00005;
    samples.push({x,y,bottom,top,seating,valid});
 }
 return {supported:samples[0].valid&&samples.filter(s=>s.valid).length>=4,samples};
}
function meshWorld(M,state,options={}){let vertices=[],groups=[],stones=0,used=new Set(),instances=[],prototypes=new Map(),coreRanges=[],rubbleSeats=[];
 // Pointed slate gains 105 mm above its bearing; only the upper bedding intervals
 // are redistributed. Monotone common Z transform preserves the fitted intersections,
 // the terrain line, and the fixed upper crest envelope (including curved caps).
 const pointed=state.copingStyle==='thin-pointed', gain=.105, upperBand=BODY-.40;
 const warp=z=>!pointed||z<=upperBand||z>=H?z:
     z<=BODY?z-gain*(z-upperBand)/(BODY-upperBand):z-gain*(H-z)/(H-BODY);
 const warpWorld=([x,y,z])=>[x,y,M.base+warp(z-M.base)];
 function tri(a,b,c,col,seed,normal=null,terrain=false,preWarped=false){if(pointed&&!terrain&&!preWarped){a=warpWorld(a);b=warpWorld(b);c=warpWorld(c);normal=null}let n=normal||n3(cross(vsub(b,a),vsub(c,a)));for(let p of [a,b,c])vertices.push(...p,...n,...col,seed)}
 function put(m){const h=m.z1-m.z0,geo=stoneGeometry(m.w,h,m.depth,m.taper,m.variant,m.kind,m.cluster,m.frontAdd||0);used.add(geo.key);stones+=geo.nstone;const sign=dot(left(m.t),m.inward)>0?1:-1,body=m.kind!=='coping'&&m.kind!=='head',q=body?m.nudge:0,origin=[...add(m.a,mul(m.inward,q)),M.base+m.z0];const yaw=Math.atan2(m.t[1],m.t[0]);
 const local=([x,y,z])=>[x,sign*(y+(body?BAT*(z-h/2):0)),z];const world=([x,y,z])=>[origin[0]+m.t[0]*x-m.t[1]*y,origin[1]+m.t[1]*x+m.t[0]*y,origin[2]+z];let start=vertices.length/10,prototypeKey=geo.key+'|hand:'+sign+(pointed?'|pointedBand:'+m.z0.toFixed(6):'');
 const vertical=([x,y,z])=>pointed?[x,y,warp(m.z0+z)-warp(m.z0)]:[x,y,z];
 const fitted=p=>vertical(local(p));
 const lean=m.kind==='coping'&&state.leanCoping?safeCopingLean(m,geo,sign,fitted,warp(m.z1)-warp(m.z0),state.damage/100):null;
 if(lean)prototypeKey+='|bearing-lean:'+lean.degrees.toPrecision(12);
 const posed=p=>lean?lean.turn(fitted(p)):fitted(p);
 const worldPosed=([x,y,z])=>[origin[0]+m.t[0]*x-m.t[1]*y,origin[1]+m.t[1]*x+m.t[0]*y,M.base+warp(m.z0)+z];
 let proto=options.captureInstances?prototypes.get(prototypeKey):null;
 if(options.captureInstances&&!proto){let data=[];for(let f of geo.tris){let a=posed(f.a),b=posed(sign>0?f.c:f.b),c=posed(sign>0?f.b:f.c);let n=n3(cross(vsub(b,a),vsub(c,a)));for(let v of[a,b,c])data.push(...v,...n,...f.col,f.seed)}proto={key:prototypeKey,vertexStride:10,triangles:data.length/30,data:new Float32Array(data)};prototypes.set(prototypeKey,proto)}
 for(let f of geo.tris){
    if(lean){let a=worldPosed(posed(f.a)),b=worldPosed(posed(sign>0?f.c:f.b)),c=worldPosed(posed(sign>0?f.b:f.c));tri(a,b,c,f.col,f.seed,null,false,true)}
    else {let a=world(local(f.a)),b=world(local(sign>0?f.c:f.b)),c=world(local(sign>0?f.b:f.c));tri(a,b,c,f.col,f.seed)}
 }
 groups.push({id:m.id,prototype:geo.key,first:start,count:vertices.length/10-start,kind:m.kind});if(options.captureInstances)instances.push({sourceId:m.id,prototypeKey,origin:pointed?warpWorld(origin):origin,yawRad:yaw,kind:m.kind,...(lean&&{leanDegrees:lean.degrees,bearing:lean.bearing.map(worldPosed)}),bandZ:[warp(m.z0),warp(m.z1)],centreS:m.centreS??null,fit:{width:m.w,height:pointed?warp(m.z1)-warp(m.z0):h,depth:m.depth,frontAdd:m.frontAdd||0,rearTaper:m.taper,hand:sign},first:start,count:vertices.length/10-start});}

 for(let m of M.active||[])put(m);
 // Continuous packed hearting stays inside the visible courses. Facets
 // roughen the recess without making holes or painting over the facing.
 if((M.active||[]).length){
 const coreStart=vertices.length/10,P=M.P,caps=M.active.filter(p=>p.kind==='coping');
 const mapped=warp;
 const heartingRoof=s=>{
   const exposed=M.topAt(s),seat=mapped(BODY);
   // Only tuck up between surviving coping feet above the intact wall.
   // Where a structural breach removes coping, follow it down, never bridge it.
   const supported=caps.some(p=>{
     let d=Math.abs(p.centreS-s);if(P.closed)d=Math.min(d,P.L-d);
     return d<=p.w*.5+.021;
   });
   const band=seat+(supported?.103:0);
   return Math.max(.025,Math.min(band,mapped(exposed)-.057));
 };
 const n=P.p.length-1, columns=[];
 for(let i=0;i<n;i+=4)columns.push(i);columns.push(n);
 const roof=new Map(columns.map(i=>[i,heartingRoof(P.s[i])]));
 const bands=[0,.28,.52,.76,1], pAt=(i,side,k)=>{
   const id=P.closed&&i===n?0:i,s=P.s[i],t=P.t[i],seed=state.seed+'|heart|'+id+'|'+side+'|'+k;
   const H0=roof.get(i),f=bands[k],z=H0*f+(k>0&&k<4?jitter(seed+'z',.019)*Math.min(1,H0/.55):0);
   const shoulder=Math.max(.105,W0/2-BAT*Math.min(z,mapped(BODY))-.082);
   // At the upper shoulder draw the core further inward than the coping faces.
   const half=Math.max(.09,Math.min(shoulder,k===4&&z>=mapped(BODY)-.06?.184:shoulder)+jitter(seed+'y',.010));
   let p=add(P.p[i],mul(left(t),side*half));
   if(!P.closed){
     if(i===0)p=add(p,mul(t,.04));
     if(i===n)p=add(p,mul(t,-.04));
   }
   return [p[0],p[1],M.base+z];
 };
 function quad(q,reverse,key){
   const shade=jitter(state.seed+'|heartTone|'+key,.013),col=[.205+shade,.211+shade,.195+shade];
   if(reverse){tri(q[0],q[2],q[1],col,.4,null,false,true);tri(q[0],q[3],q[2],col,.4,null,false,true);}
   else{tri(q[0],q[1],q[2],col,.4,null,false,true);tri(q[0],q[2],q[3],col,.4,null,false,true);}
 }
 for(let i=1;i<columns.length;i++){
   const a=columns[i-1],b=columns[i];
   for(const side of [-1,1])for(let k=1;k<5;k++)
      quad([pAt(a,side,k-1),pAt(b,side,k-1),pAt(b,side,k),pAt(a,side,k)],side!==-1,'side|'+a+'|'+side+'|'+k);
   quad([pAt(a,-1,4),pAt(b,-1,4),pAt(b,1,4),pAt(a,1,4)],false,'top|'+a);
   quad([pAt(a,-1,0),pAt(a,1,0),pAt(b,1,0),pAt(b,-1,0)],false,'base|'+a);
 }
 if(!P.closed)for(const i of [0,n])for(let k=1;k<5;k++)
   quad([pAt(i,-1,k-1),pAt(i,1,k-1),pAt(i,1,k),pAt(i,-1,k)],i===0,'end|'+i+'|'+k);
 coreRanges.push({first:coreStart,count:vertices.length/10-coreStart});
 // A small exposed rubble cap only inside the damaged region. Visual demonstration, not a fracture simulation.
 if(state.damage>0){let settled=[];const support=state.leanCoping?rubbleBearingIndex(vertices,coreStart,M.terrain):null;for(let kS=0,s=.055;s<P.L;s+=.115,kS++){let top=M.topAt(s);if(top>BODY-.02)continue;let a=sample(P,s),u=left(a.t),coreTop=Math.min(BODY-.014,Math.max(.05,top-.10));for(let k of [-1,0,1]){let pos=add(a.p,mul(u,k*.082+jitter(state.seed+'r'+kS+k,.012))),w=.075,z0=Math.max(.004,coreTop-.045),z1=z0+.085,start=add(pos,mul(a.t,-w/2)),end=add(start,mul(a.t,w));let q={w,a:start,b:end,mid:mul(add(start,end),.5),t:a.t,inward:u,z0,z1,midZ:(z0+z1)/2,depth:.066,taper:0,variant:Math.floor(rnd(state.seed+'r'+kS+k)*8),cluster:'single',kind:'rubble',nudge:0,id:'rubble-'+kS+'-'+k,centreS:s};let V=envelope(q);if([...M.active,...settled].some(m=>Math.min(m.z1,z1)-Math.max(m.z0,z0)>1e-6&&dist(m.mid,q.mid)<.8&&convexOverlap(envelope(m),V)))continue;if(support){
   const first=vertices.length/10,oldGroups=groups.length,oldInstances=instances.length,oldStones=stones;
   put(q);
   const end=vertices.length/10,receipt=measureRubbleSeat(vertices,first,end,q,support);
   rubbleSeats.push({sourceId:q.id,...receipt});
   if(!receipt.supported){
      const rejectedGroup=groups.at(-1), rejectedInstance=instances.length>oldInstances?instances.at(-1):null;
      vertices.length=first*10;groups.length=oldGroups;instances.length=oldInstances;stones=oldStones;
      if(!groups.some(g=>g.prototype===rejectedGroup.prototype))used.delete(rejectedGroup.prototype);
      if(rejectedInstance&&!instances.some(i=>i.prototypeKey===rejectedInstance.prototypeKey))prototypes.delete(rejectedInstance.prototypeKey);
      continue;
   }
 } else put(q);
 settled.push(q)}}}

 }
 let wallVertexCount=vertices.length/10;
 // Actual depth-tested terrain geometry (not a clipping or paint operation).
 let span=M.extent+4,c=M.centre,steps=40;function g(i,j){let x=c[0]+(i/steps-.5)*span,y=c[1]+(j/steps-.5)*span;return [x,y,M.terrain(x,y)]}
 if(options.includeTerrain!==false)for(let i=0;i<steps;i++)for(let j=0;j<steps;j++){let a=g(i,j),b=g(i+1,j),c=g(i+1,j+1),d=g(i,j+1);let q=.015*jitter('terrain'+i+j,1),col=[.36+q,.40+q,.29+q];tri(a,b,c,col,-1,null,true);tri(a,c,d,col,-1,null,true)}
 return {data:new Float32Array(vertices),groups,stones,types:used.size,wallVertexCount,triangles:wallVertexCount/3,instances,prototypes,coreRanges,rubbleSeats};}
if(typeof module!=='undefined')module.exports={generate,meshWorld,defaultState,presets,fit,cache,footprint,envelope,convexOverlap,statsOverlap,stoneGeometry,validateState,H,BODY,W0,W1,BAT,measureRubbleSeat,rubbleBearingIndex};
