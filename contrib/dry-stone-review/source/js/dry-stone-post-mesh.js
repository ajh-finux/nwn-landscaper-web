// SPDX-License-Identifier: MIT
// An end post is keyed into the wall's free tip. Fit the bearing first;
// then emit staggered, separately textured masonry blocks and one capstone.
function dryStonePostMesh(posts, terrainAt, firstVertex) {
    const packed=[], instances=[];
    for(const {id,tip:[x,y],axis:[u,v],height,length} of posts){
        if(![x,y,u,v,height,length].every(Number.isFinite)||
            Math.abs(Math.hypot(u,v)-1)>1e-6||height<.60||height>1.84||Math.abs(length-.46)>1e-7)
            throw new Error('Invalid fitted end post.');
        const place=(s,t,z)=>[x+u*s-v*t,y+v*s+u*t,z];
        const grade=[place(0,0,0),...[-.48,.48].flatMap(s=>[-.53,.53].map(t=>place(s,t,0)))].map(([a,b])=>terrainAt(a,b));
        if(!grade.every(Number.isFinite))throw new Error('The end post needs surveyed footing inside the map.');
        if(Math.max(...grade)-Math.min(...grade)>.35)throw new Error('The end post footing is too uneven.');
        const floor=Math.min(...grade)-.09, crown=grade[0]+height+.16;
        const block=(s0,s1,t0,t1,z0,z1,sourceId)=>{
            const first=firstVertex+packed.length/10;
            const p=[[s0,t0,z0],[s1,t0,z0],[s1,t1,z0],[s0,t1,z0],[s0,t0,z1],[s1,t0,z1],[s1,t1,z1],[s0,t1,z1]].map(q=>place(...q));
            for(const [a,b,c,d,n] of [[3,2,1,0,[0,0,-1]],[4,5,6,7,[0,0,1]],
                [0,1,5,4,[v,-u,0]],[1,2,6,5,[u,v,0]],[2,3,7,6,[-v,u,0]],[3,0,4,7,[-u,-v,0]]]){
                for(const i of [a,b,c,a,c,d])packed.push(...p[i],...n,.51,.49,.46,0);
            }
            instances.push({first,count:36,origin:place((s0+s1)/2,(t0+t1)/2,z0),yawRad:Math.atan2(v,u),sourceId,kind:'face',fit:{hand:false},leanDegrees:0});
        };
        const cap=.16, courses=Math.max(2,Math.ceil((crown-floor-cap)/.28)), h=(crown-floor-cap)/courses;
        for(let k=0;k<courses;k++){
            const a=floor+k*h, b=a+h, inset=(k/(courses-1))*.035;
            const edge=.47-inset, along=.43-inset, cut=(k%4-1.5)*.055, seam=.009;
            if(k%2) {
                block(-along,along,-edge,cut-seam,a,b,id+':'+k+'a');
                block(-along,along,cut+seam,edge,a,b,id+':'+k+'b');
            } else {
                block(-along,cut-seam,-edge,edge,a,b,id+':'+k+'a');
                block(cut+seam,along,-edge,edge,a,b,id+':'+k+'b');
            }
        }
        block(-.48,.48,-.53,.53,crown-cap,crown,id+':cap');
    }
    return {packed,instances};
}
