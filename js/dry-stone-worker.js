// SPDX-License-Identifier: MIT
// Classic worker adapter for E04, including the reviewed sampled-course extension.
globalThis.module = { exports: {} };
importScripts('../vendor/dry-stone-e04/demo.js');
const solver = globalThis.module.exports;
globalThis.module = { exports: {} };
globalThis.require = path => {
    if (path !== './demo.js') throw new Error('Unexpected dry-stone dependency.');
    return solver;
};
importScripts('../vendor/dry-stone-e04/landscaper_adapter.js');
const {buildWall:build,placeMeshOnTerrain:placeTerrain} = globalThis.module.exports;
importScripts('./dry-stone-clearance.js');
importScripts('./dry-stone-mitres.js');
importScripts('./dry-stone-taper-mesh.js');
importScripts('./dry-stone-post-mesh.js');
function sampleTerrain({ nx,ny,spacing,lowX,lowY,sizeX,sizeY,values }, x,y) {
    if (x < 0 || y < 0 || x > sizeX || y > sizeY) return NaN;
    const fx = x/spacing-lowX, fy = y/spacing-lowY;
    if (fx<0 || fy<0 || fx>nx-1 || fy>ny-1) return NaN;
    const i=Math.min(nx-2,Math.floor(fx)), j=Math.min(ny-2,Math.floor(fy));
    const u=fx-i,w=fy-j;
    const a=values[j*nx+i]+(values[j*nx+i+1]-values[j*nx+i])*u;
    const b=values[(j+1)*nx+i]+(values[(j+1)*nx+i+1]-values[(j+1)*nx+i])*u;
    return a+(b-a)*w;
}
self.onmessage = ({data: { requestId, spec, origin, terrain, appearance, overgrowth, courses, openings, tapers=[], posts=[] }}) => {
    try {
        const at=(x,y)=>sampleTerrain(terrain,x+origin[0],y+origin[1]);
        const parts=courses ?? [spec];
        const results=[], courseSpans=[];
        let spanOffset=0;
        for (const part of parts) {
            const cache=new Map();
            const fitted=part.sharpJoints ? dryStoneMitres(part).map(leg=>fitDryStoneLeg(part,leg,at,cache)) : [build(part,at)];
            results.push(...fitted);
            const count=fitted.reduce((sum,r)=>sum+(r.wallMesh?.data?.length ?? 0)/10,0);
            const guide=part.pathPoints ?? part.points;
            courseSpans.push({first:spanOffset,count,points:part.closed && part.pathPoints ? guide.slice(0,-1) : guide,featureId:part.featureId});
            spanOffset+=count;
        }
        const fail=results.find(r=>r.status!=='preview-ready');
        if(fail){self.postMessage({requestId,status:fail.status,findings:fail.findings});return;}
        const {status}=results[0];
        const findings=results.flatMap(r=>r.findings);
        if (spec.sharpJoints) {
            for (let i=findings.length-1;i>0;i--)
                if (findings.slice(0,i).some(f=>f.code===findings[i].code && f.message===findings[i].message)) findings.splice(i,1);
        }
        const metrics={...results[0].metrics,lengthM:results.reduce((n,r)=>n+r.metrics.lengthM,0),
            units:results.reduce((n,r)=>n+r.metrics.units,0),
            overlapPairs:results.reduce((n,r)=>n+r.metrics.overlapPairs,0)};
        if (spec.sharpJoints) {
            metrics.terrainFollow=results.some(r=>r.metrics.terrainFollow);
            metrics.terrainMinZ=Math.min(...results.map(r=>r.metrics.terrainMinZ));
            metrics.terrainMaxZ=Math.max(...results.map(r=>r.metrics.terrainMaxZ));
        }
        let vertices=results.length===1?results[0].wallMesh.data:
            new Float32Array(results.reduce((n,r)=>n+r.wallMesh.data.length,0));
        const instances=[];
        // Partition exactly where the solver produced separate courses. Do not infer
        // a partition from triangle positions or bridge the gate opening.
        let offset=0;
        for(const r of results){
            if(results.length>1)vertices.set(r.wallMesh.data,offset);
            for(const x of r.instances)instances.push({...x,first:x.first+offset/10});
            offset+=r.wallMesh.data.length;
        }
        applyDryStoneTapers(vertices,courseSpans,tapers,at);
        if(posts.length){
            const post=dryStonePostMesh(posts,at,vertices.length/10);
            const combined=new Float32Array(vertices.length+post.packed.length);
            combined.set(vertices);combined.set(post.packed,vertices.length);vertices=combined;
            instances.push(...post.instances);metrics.units+=post.instances.length;
        }
        dryStoneVerifyOpenings(vertices,openings);
        const ground=vertices && (appearance>0 || overgrowth>0) ? new Float32Array(vertices.length/10) : null;
        if(ground)for(let i=0,j=0;i<vertices.length;i+=10,j++)ground[j]=sampleTerrain(terrain,vertices[i]+origin[0],vertices[i+1]+origin[1]);
        self.postMessage({requestId,status,findings,metrics,vertices,ground,courseSpans,taperIds:tapers.map(t=>t.id),postIds:posts.map(t=>t.id),instances:instances?.map(({first,count,origin,yawRad,sourceId,kind,fit,leanDegrees}) => ({first,count,origin,yawRad,sourceId,kind,hand:fit.hand,leanDegrees}))},vertices?[vertices.buffer,...(ground?[ground.buffer]:[])]:[]);
    } catch(error) {
        self.postMessage({requestId,status:'blocked',findings:[{message:error.message}]});
    }
};
