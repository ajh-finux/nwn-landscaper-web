// SPDX-License-Identifier: MIT
// Classic worker helper. The straight E04 fitter supplies both faces, backing
// and coping. The two end sections meet on the same angle-bisecting plane.
function dryStoneMitres(spec) {
    const points = spec.points.slice();
    const direction = (a,b) => {
        const x = b[0]-a[0], y = b[1]-a[1], length = Math.hypot(x,y);
        return {x:x/length,y:y/length,length};
    };
    const turn = (a,b) => Math.atan2(a.x*b.y-a.y*b.x, a.x*b.x+a.y*b.y);
    // Starting-node subdivision does not introduce a new stone course.
    for (let i=points.length-1; i>=0; i--) {
        if (!spec.closed && (i===0 || i===points.length-1)) continue;
        const n=points.length, p=points[i];
        if (Math.abs(turn(direction(points[(i+n-1)%n],p),direction(p,points[(i+1)%n])))<1e-8) points.splice(i,1);
    }
    const count=spec.closed ? points.length : points.length-1;
    const legs=points.slice(0,count).map((a,i) => {
        const b=points[(i+1)%points.length];
        return {a,...direction(a,b)};
    });
    for (const leg of legs) leg.span=Math.round(leg.length*1e8)/1e8;
    for (const [i,leg] of legs.entries()) {
        leg.reuse=legs.slice(i+1).some(next=>next.span===leg.span);
        const prev=legs[(i+count-1)%count], next=legs[(i+1)%count];
        leg.start=spec.closed || i>0 ? Math.tan(turn(prev,leg)/2) : 0;
        leg.end=spec.closed || i<count-1 ? -Math.tan(turn(leg,next)/2) : 0;
        // Reserve enough run to form each mitre without folding the inner face.
        leg.startRun=Math.abs(leg.start)*solver.W0;
        leg.endRun=Math.abs(leg.end)*solver.W0;
        if (leg.startRun+leg.endRun>leg.length)
            throw new Error('This leg is too short for its masonry joints. Lengthen it or reduce the turn.');
    }
    const envelopes=legs.map(leg=>{
        const half=solver.W0/2;
        const corners=[[0,half],[leg.length,half],[leg.length,-half],[0,-half]]
            .map(([station,across])=>legPosition(leg,station,across));
        return [0,1].flatMap(z=>corners.map(p=>[...p,z]));
    });
    for (let i=0;i<count;i++) for (let j=i+2;j<count;j++) {
        if (spec.closed && i===0 && j===count-1) continue;
        if (solver.convexOverlap(envelopes[i],envelopes[j]))
            throw new Error('Separate the overlapping dry-stone legs.');
    }
    return legs;
}

function legPosition(leg,station,across) {
    const {a,x,y,length,start,end,startRun,endRun}=leg;
    const startWeight=startRun ? Math.max(0,1-Math.max(0,station)/startRun) : 0;
    const endWeight=endRun ? Math.max(0,1-Math.max(0,length-station)/endRun) : 0;
    // Seat the projecting stock end cap on its internal joint plane.
    const cap = start && station<0 ? -station : end && station>length ? length-station : 0;
    const shift=cap+across*(start*startWeight+end*endWeight);
    return [a[0]+(station+shift)*x-across*y, a[1]+(station+shift)*y+across*x];
}

function fitDryStoneLeg(spec,leg,terrainAt,cache) {
    const {x,y,span}=leg;
    const mitre=(u,v)=>legPosition(leg,u,v);
    // Fit each distinct straight span once per wall, before ground placement.
    // Quantization only removes floating-point noise from equal polygon sides.
    let template=cache.get(span);
    if (!template) {
        const count=Math.ceil(span/.1);
        const pathPoints=Array.from({length:count+1},(_,i)=>[span*i/count,0]);
        const result=build({...spec,points:[[0,0],[span/2,0],[span,0]],heightAnchor:[0,0],closed:false,pathPoints},()=>0);
        if (result.status!=='preview-ready') return result;
        const {status,findings,metrics,wallMesh,instances,core}=result;
        template={status,findings,metrics,wallMesh,instances,coreRanges:core.map(({first,count})=>({first,count}))};
        if (leg.reuse) cache.set(span,template);
    }
    if (!leg.reuse) cache.delete(span);
    const data=leg.reuse ? template.wallMesh.data.slice() : template.wallMesh.data;
    const instances=template.instances.slice();
    let low=Infinity,high=-Infinity;
    function sample(u,v) {
        const z=terrainAt(...mitre(u,v));
        if (!Number.isFinite(z)) throw new Error('Wall footprint leaves surveyed terrain.');
        low=Math.min(low,z); high=Math.max(high,z);
        return z;
    }
    placeTerrain({data,instances,coreRanges:template.coreRanges},sample,0);
    // E04 retracts an exposed end's hearting by 4 cm. A mitred
    // interior joint is not an exposed end: carry that backing to
    // the shared plane, leaving the visible fitted stones untouched.
    const ranges=template.coreRanges;
    let range=0;
    for (let t=0;t<data.length;t+=30) {
        while (ranges[range] && t/10>=ranges[range].first+ranges[range].count)range++;
        const core=ranges[range] && t/10>=ranges[range].first;
        let changed=false;
        for (let k=t;k<t+30;k+=10) {
            let u=data[k],v=data[k+1];
            if(core&&leg.start&&Math.abs(u-.04)<1e-5)u=0;
            if(core&&leg.end&&Math.abs(u-(span-.04))<1e-5)u=span;
            const slope=u===0?leg.start:leg.end;
            if(core&&u!==data[k]&&Math.abs(Math.abs(slope)-1)<1e-7&&spec.deterioration===0){
                const grade0=sample(data[k],v);
                const rise=Math.max(0,Math.min(1,(data[k+2]-grade0-template.metrics.baseZ)/solver.BODY));
                const half=(solver.W0+(solver.W1-solver.W0)*rise)/2-.008;
                v=Math.sign(v)*Math.max(Math.abs(v),half);
                const grade1=sample(u,v);
                data[k+2]+=grade1-grade0;
            }
            const [px,py]=mitre(u,v);
            changed ||= px!==data[k] || py!==data[k+1];
            data[k]=px; data[k+1]=py;
        }
        if (!changed) continue;
        const ax=data[t+10]-data[t],ay=data[t+11]-data[t+1],az=data[t+12]-data[t+2];
        const bx=data[t+20]-data[t],by=data[t+21]-data[t+1],bz=data[t+22]-data[t+2];
        const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx,n=Math.hypot(nx,ny,nz);
        if (n) for (let k=t;k<t+30;k+=10) {data[k+3]=nx/n;data[k+4]=ny/n;data[k+5]=nz/n;}
    }
    for (const stone of instances) {
        const [px,py,z]=stone.origin;
        stone.origin=[...mitre(px,py),z];
        stone.yawRad+=Math.atan2(y,x);
    }
    const datum=sample(0,0), metrics={...template.metrics,
        baseZ:template.metrics.baseZ+datum,crestZ:template.metrics.crestZ+datum,
        terrainMinZ:low,terrainMaxZ:high,terrainFollow:high!==low};
    const findings=template.findings.slice();
    if (high!==low) findings.push({code:'TERRAIN_FOLLOW',message:'Wall follows the ground. Check footing at abrupt grade changes.'});
    return {status:template.status,findings,metrics,wallMesh:{data},instances};
}
