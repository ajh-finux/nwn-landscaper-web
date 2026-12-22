// SPDX-License-Identifier: MIT
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const dir=path.resolve(__dirname,'../js'),src=path.join(dir,'dry-stone-worker.js');
let result;
const c=vm.createContext({performance,console,self:{postMessage:r=>{result=r;}}});
c.importScripts=x=>vm.runInContext(fs.readFileSync(path.resolve(dir,x),'utf8'),c,{filename:x});
vm.runInContext(fs.readFileSync(src,'utf8'),c,{filename:src});
const terrain={lowX:0,lowY:0,nx:33,ny:33,spacing:.625,sizeX:20,sizeY:20,values:new Float32Array(1089).fill(5)};
const spec={schema:'finux.dry-stone-wall/v1', featureId:'masonry-corner',points:[[0,0],[5,0],[5,2.4]],heightAnchor:[0,0],
 sharpJoints:true, closed:false,followTerrain:true,version:'finux-wall-e04.1',exposedHeightFt:4,sloppyBuilding:12,deterioration:0,seed:4217,copingStyle:'broad',degradationModel:'weather-first',cornerRadius:0,overgrowth:0};
function section(data,samples,corner){
 const hits=Array.from({length:samples.length},()=>[]);
 for(let i=0;i<data.length;i+=30){
  const [ax,ay,az]=data.subarray(i,i+3),[bx,by,bz]=data.subarray(i+10,i+13),[cx,cy,cz]=data.subarray(i+20,i+23);
  const minx=Math.min(ax,bx,cx),maxx=Math.max(ax,bx,cx),miny=Math.min(ay,by,cy),maxy=Math.max(ay,by,cy);
  if(maxx<corner[0]-.7||minx>corner[0]+.7||maxy<corner[1]-.7||miny>corner[1]+.7)continue;
  const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(den)<1e-12)continue;
  for(const [[x,y],j] of samples.map((s,j)=>[s,j])){
   if(x<minx||x>maxx||y<miny||y>maxy)continue;
   const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/den,v=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/den;
   if(u>=0&&v>=0&&u+v<=1)hits[j].push(u*az+v*bz+(1-u-v)*cz);
  }
 }
 return hits.map(h=>h.length?+Math.max(...h).toFixed(3):null);
}
for(const slope of [0,.04])for(const sign of [1,-1]){
 terrain.values=terrain.values.map((_,i)=>5+slope*(i%33+Math.floor(i/33))*.625);
 spec.points=[[0,0],[5,0],[5,sign*2.4]];const start=performance.now();
 c.self.onmessage({data:{requestId:sign,spec,terrain,origin:[5,5],appearance:0,overgrowth:0}});
 if(result.status!=='preview-ready'){throw Error(JSON.stringify(result.findings));}
 const steps=[.04,.10,.16,.22,.28,.34,.40];
 const outer=steps.map(d=>[5+d,-d*sign]);
 const justLeft=steps.map(d=>[5+d-.03,-d*sign]);
 const justRight=steps.map(d=>[5+d,-(d-.03)*sign]);
 const inner=steps.map(d=>[5-d,d*sign]);
 for(const line of [outer,inner,justLeft,justRight])if(section(result.vertices,line,[5,0]).slice(0,6).some(z=>z==null||!Number.isFinite(z)))throw Error(JSON.stringify({sign,slope,line,hits:section(result.vertices,line,[5,0])}));
 console.log(JSON.stringify({slope,inner:section(result.vertices,inner,[5,0]),turn:sign*90,status:result.status,ms:performance.now()-start,triangles:result.vertices.length/30,outer:section(result.vertices,outer,[5,0]),justLeft:section(result.vertices,justLeft,[5,0]),justRight:section(result.vertices,justRight,[5,0])}));
}
