// SPDX-License-Identifier: MIT
// Classic worker: deform the already fitted stone triangles without changing
// their XY guide, colours, triangle partition, or below-grade vertices.
// The full-width native nonwalkable footprint is intentional: this is a wall
// termination, not a walkable ramp. Tip height remains 8% to avoid collapse.
function applyDryStoneTapers(vertices, spans, tapers, terrainAt) {
    const deformed=new Set();
    for(const taper of tapers){
        const span=spans[taper.end==='start'?0:spans.length-1];
        if(!span || !Number.isInteger(span.first)||!Number.isInteger(span.count)||span.count<=0||
            (span.first+span.count)*10>vertices.length||!Number.isFinite(taper.length)||taper.length<.6-1e-7||taper.length>1.56+1e-7||
            ![...taper.tip,...taper.axis].every(Number.isFinite))throw new Error('Invalid fitted taper course.');
        let changed=0;
        for(let i=span.first*10;i<(span.first+span.count)*10;i+=10){
            const dx=vertices[i]-taper.tip[0],dy=vertices[i+1]-taper.tip[1];
            const s=dx*taper.axis[0]+dy*taper.axis[1], lateral=dx*taper.axis[1]-dy*taper.axis[0];
            if(s>=taper.length||s<-.9||Math.abs(lateral)>.9)continue;
            const ground=terrainAt(vertices[i],vertices[i+1]);
            if(!Number.isFinite(ground))throw new Error('Tapered masonry needs surveyed terrain.');
            if(vertices[i+2]<=ground)continue;
            const factor=.08+.92*Math.max(0,s/taper.length);
            vertices[i+2]=ground+(vertices[i+2]-ground)*factor;
            deformed.add(Math.floor(i/30)*30);
            changed++;
        }
        if(!changed)throw new Error('Fitted wall has no masonry at the tapered end.');
    }
    // Regenerate face normals for the deformed course. The stock stream is
    // non-indexed triangles with XYZ, normal XYZ, RGB and one extra channel.
    for(const i of deformed){
        const ax=vertices[i+10]-vertices[i],ay=vertices[i+11]-vertices[i+1],az=vertices[i+12]-vertices[i+2];
        const bx=vertices[i+20]-vertices[i],by=vertices[i+21]-vertices[i+1],bz=vertices[i+22]-vertices[i+2];
        const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx,n=Math.hypot(nx,ny,nz);
        if(n>1e-10)for(let j=0;j<3;j++){vertices[i+j*10+3]=nx/n;vertices[i+j*10+4]=ny/n;vertices[i+j*10+5]=nz/n;}
    }
}
