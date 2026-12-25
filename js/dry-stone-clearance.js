// SPDX-License-Identifier: MIT
// Classic-worker compatible geometry check. The rectangle is in gate-local XY.
// SAT excludes crossing triangles, including those with all vertices outside.
function dryStoneOpeningIntersects(tri, opening) {
    const {centre:[x,y],bearing,half,back,front}=opening;
    const c=Math.cos(bearing),s=Math.sin(bearing), h=half-.001;
    const p=tri.map(([u,v])=>[(u-x)*c+(v-y)*s,-(u-x)*s+(v-y)*c]);
    const r=[[-h,back],[h,back],[h,front],[-h,front]];
    const axes=[[1,0],[0,1],...p.map((a,i)=>{const b=p[(i+1)%3];return [a[1]-b[1],b[0]-a[0]];})];
    return axes.every(([u,v])=>{
        if(Math.hypot(u,v)<1e-12)return true;
        const a=p.map(q=>u*q[0]+v*q[1]),b=r.map(q=>u*q[0]+v*q[1]);
        return Math.max(...a)>Math.min(...b)+1e-10&&Math.max(...b)>Math.min(...a)+1e-10;
    });
}
function dryStoneVerifyOpenings(vertices, openings) {
    if(!openings?.length)return;
    // Broad phase in world XY, then a conservative triangle/rectangle test.
    const bounds=openings.map(o=>{const [x,y]=o.centre,c=Math.cos(o.bearing),s=Math.sin(o.bearing);
        const p=[[-o.half,o.back],[o.half,o.back],[o.half,o.front],[-o.half,o.front]].map(([u,v])=>[x+c*u-s*v,y+s*u+c*v]);
        return {o,x0:Math.min(...p.map(q=>q[0])),x1:Math.max(...p.map(q=>q[0])),y0:Math.min(...p.map(q=>q[1])),y1:Math.max(...p.map(q=>q[1]))};});
    for(let i=0;i<vertices.length;i+=30){
        const x0=Math.min(vertices[i],vertices[i+10],vertices[i+20]),x1=Math.max(vertices[i],vertices[i+10],vertices[i+20]);
        const y0=Math.min(vertices[i+1],vertices[i+11],vertices[i+21]),y1=Math.max(vertices[i+1],vertices[i+11],vertices[i+21]);
        for(const b of bounds)if(x1>=b.x0&&x0<=b.x1&&y1>=b.y0&&y0<=b.y1&&
            dryStoneOpeningIntersects([[vertices[i],vertices[i+1]],[vertices[i+10],vertices[i+11]],[vertices[i+20],vertices[i+21]]],b.o))
            throw new Error('Fitted masonry intrudes into a gate opening or swing area. Move the feature or change the fit.');
    }
}
// Worker importScripts and Node tests use the same implementation.
if(typeof module!=='undefined'&&module.exports)module.exports={dryStoneOpeningIntersects,dryStoneVerifyOpenings};
